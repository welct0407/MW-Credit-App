import {createServer,type Server} from 'node:http';
import {test,expect,type Page} from './fixtures/test';
import {createPaymentCommandHandler} from '../../services/payment-command/handler.mjs';
import {notificationHandler} from '../../services/notifications/handler.mjs';
import {encodeDeltaChunk,readDeltaRequest} from '../../services/api/offline-dataset-delta.mjs';

// R196 (owner, 2 December 2026): the JSON data answers are gzip-compressed and a changed section arrives in one request
// (its values inline). The real command and notification handlers run on a local port with a synthetic store; the real
// offline-data coordinator downloads from them cross-origin, as the app does from the command service. A small answer
// stays uncompressed; the browser decompresses the rest and the sync completes.
const appOrigin='http://127.0.0.1:4173',asOf='2026-12-02T01:00:00.000Z',businessDate='2026-12-02';
const principal=async()=>({ok:true,subject:'synthetic-owner',email:'owner@example.invalid'});
let server:Server,origin='',generation=1;
const rows=()=>Array.from({length:80},(_,index)=>({id:'B-'+index,name:'SYNTHETIC borrower '+index+' g'+generation,notes:'x'.repeat(40)}));
const versionOf=(domain:string)=>(domain==='records'?String(generation):'a').repeat(64);
const chunkOf=(domain:string)=>({schemaVersion:2,domain,generation:'fixture-'+domain+'-'+generation,startedAt:asOf,asOf,businessDate,sourceVersion:versionOf(domain),patches:domain==='records'?[{key:'borrowerList',mode:'append',value:rows()}]:[],nextCursor:null,complete:true,progress:{completed:1,total:1}});
test.beforeAll(async()=>{
 const command=createPaymentCommandHandler({origins:[appOrigin],verifyPrincipal:principal,store:{offlineDataset:async(_principal:unknown,domain:string,_signal:unknown,options:{protocol:number;input?:unknown})=>{
  if(options.protocol===2)return {ok:true,status:200,...chunkOf(domain)};
  const input=readDeltaRequest(options.input);
  if(input.sourceVersion===versionOf(domain)&&!input.need.length)return {ok:true,status:200,schemaVersion:3,domain,asOf,businessDate,sourceVersion:versionOf(domain),unchanged:true,patches:[],values:{},complete:true,nextCursor:null,progress:{completed:1,total:1}};
  return {ok:true,status:200,...encodeDeltaChunk(chunkOf(domain),input.need,{inline:input.inlineValues})};
 }}});
 const handler=notificationHandler({next:command,enabled:true,offlineDataset:true,origins:[appOrigin],verifyPrincipal:principal,store:{offlineDataset:async(_principal:unknown,_signal:unknown,options:{protocol:number;input?:unknown})=>{
  const chunk={...chunkOf('notifications'),ok:true,sourceVersion:null};
  return options.protocol===3?encodeDeltaChunk(chunk,readDeltaRequest(options.input).need):chunk;
 }}});
 server=createServer((req,res)=>void handler(req,res));await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();if(!address||typeof address==='string')throw Error('missing test port');origin='http://127.0.0.1:'+address.port;
});
test.afterAll(async()=>{await new Promise(resolve=>server.close(resolve))});
async function fixture(page:Page){
 // A real document from the dev server (fixtures/dataset-gzip.html): Chromium's local network access check refuses a
 // fetch to another loopback port from a routed (fulfilled) document, and a fulfilled answer is not decompressed.
 await page.goto('/tests/e2e/fixtures/dataset-gzip.html');
 await page.evaluate(async origin=>{const w=window as any,repo=w.__offlineTest.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'r196-gzip'},'synthetic');await repo.authorize();w.__syncRepo=repo;w.__syncAccess={origin,offline:repo,token:async()=>'synthetic-only',authFailure:()=>{}}},origin);
}
const preparation=(page:Page)=>page.evaluate(()=>{const w=window as any,state=w.__datasetTest.getOfflinePreparation(w.__syncRepo.scopeName);return [state.state,state.failedDomains,state.updating]});
const storedNames=(page:Page)=>page.evaluate(async()=>((await(window as any).__syncRepo.readDataset('records'))?.data?.borrowerList??[]).map((row:any)=>row.name));
test('R196 dataset answers arrive gzip-compressed, a changed section in one request, and the sync completes',async({page})=>{
 generation=1;
 const answers:{domain:string;method:string;status:number;encoding:string|undefined;vary:string|undefined;need:number}[]=[];
 page.on('response',response=>{const url=new URL(response.url());if(url.origin!==origin||!url.pathname.endsWith('offline-dataset')||response.request().method()==='OPTIONS')return;const headers=response.headers(),body=response.request().postDataJSON()??{};answers.push({domain:url.searchParams.get('domain')??'notifications',method:response.request().method(),status:response.status(),encoding:headers['content-encoding'],vary:headers.vary,need:body.need?.length??0})});
 await fixture(page);
 await page.evaluate(()=>{const w=window as any;w.__stopPreparation=w.__datasetTest.startOfflinePreparation(w.__syncAccess)});
 // The first download (protocol 2 walk chunks): every domain stored, the records answer compressed.
 await expect.poll(()=>preparation(page)).toEqual(['ready','',false]);
 expect(await storedNames(page)).toEqual(rows().map(row=>row.name));
 expect(answers.every(answer=>answer.status===200)).toBe(true);
 const first=answers.find(answer=>answer.domain==='records')!;expect(first.method).toBe('GET');expect(first.encoding).toBe('gzip');expect(first.vary).toBe('Origin, Accept-Encoding');
 // An answer under 1024 bytes is sent as it is.
 const small=answers.find(answer=>answer.domain==='cash')!;expect(small.encoding).toBeUndefined();expect(small.vary).toBe('Origin');
 // The records change on the server: the next check gets them in one compressed answer with its values inline (no need request).
 generation=2;answers.length=0;
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await expect.poll(()=>storedNames(page)).toEqual(rows().map(row=>row.name));await expect.poll(()=>preparation(page)).toEqual(['ready','',false]);
 const checks=answers.filter(answer=>answer.domain==='records');
 expect(checks).toEqual([{domain:'records',method:'POST',status:200,encoding:'gzip',vary:'Origin, Accept-Encoding',need:0}]);
 await page.evaluate(()=>(window as any).__stopPreparation());
});
