import test from 'node:test';
import assert from 'node:assert/strict';
import {beginRequest,PREFLIGHT_MAX_AGE_SECONDS} from '../../services/lib/http-boundary.mjs';

// R078: a granted preflight is cached by the browser; a denied one never carries a cache lifetime.
const origin='https://lm.mw-credit.com',options={origins:[origin],methods:['GET','POST'],headers:['Authorization','Content-Type']};
const response=()=>{const headers={};return {headers,setHeader:(key,value)=>{headers[key.toLowerCase()]=value}}};
test('a granted preflight carries Access-Control-Max-Age; a denied one does not',()=>{
 assert.ok(PREFLIGHT_MAX_AGE_SECONDS>=600&&PREFLIGHT_MAX_AGE_SECONDS<=7200);
 const granted=response();
 assert.equal(beginRequest({headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'authorization, content-type'}},granted,options).preflight(),true);
 assert.equal(granted.headers['access-control-max-age'],String(PREFLIGHT_MAX_AGE_SECONDS));assert.equal(granted.headers['access-control-allow-origin'],origin);assert.equal(granted.headers.vary,'Origin');
 for(const headers of [{origin:'https://other.invalid','access-control-request-method':'POST'},{origin,'access-control-request-method':'DELETE'},{origin,'access-control-request-method':'POST','access-control-request-headers':'x-other'}]){
  const denied=response();assert.equal(beginRequest({headers},denied,options).preflight(),false);assert.equal(denied.headers['access-control-max-age'],undefined);
 }
});

// R196 (owner, 2 December 2026): JSON answers of 1024 bytes or more are gzip-compressed for a client that accepts it.
const {endJson,acceptsGzip,COMPRESS_MIN_BYTES}=await import('../../services/lib/http-boundary.mjs');
const {gunzipSync}=await import('node:zlib');
const {createServer,request:httpRequest}=await import('node:http');
/** A JSON text of exactly `bytes` bytes. */
const jsonOf=bytes=>JSON.stringify('a'.repeat(bytes-2));
/** A response stand-in recording what was set and ended. */
const recorder=(state={})=>{const headers={},res={destroyed:false,writableEnded:false,headersSent:false,...state,headers,ended:[],setHeader:(key,value)=>{headers[key.toLowerCase()]=value},end:body=>{res.ended.push(body);res.writableEnded=true}};return res};
const asking=encoding=>({headers:encoding===undefined?{}:{'accept-encoding':encoding}});
test('R196 Accept-Encoding: gzip with a non-zero q only',()=>{
 for(const value of ['gzip','gzip, deflate, br','br;q=1.0, GZIP;q=0.5','deflate,gzip ; q=0.001','gzip;q=1'])assert.equal(acceptsGzip(asking(value)),true,value);
 for(const value of [undefined,'','identity','br, deflate','gzip;q=0','gzip;q=0.0, br','x-gzip','*','gzipped'])assert.equal(acceptsGzip(asking(value)),false,String(value));
 assert.equal(acceptsGzip({headers:{'accept-encoding':['gzip']}}),false);assert.equal(acceptsGzip({}),false);
});
test('R196 the threshold: 1023 bytes are sent as they are, 1024 bytes compressed, with the compressed length and Vary',async()=>{
 assert.equal(COMPRESS_MIN_BYTES,1024);
 const small=recorder(),text=jsonOf(1023);await endJson(asking('gzip'),small,text);
 assert.deepEqual(small.ended,[text]);assert.deepEqual(small.headers,{},'no header is touched below the threshold');
 const big=recorder(),body=jsonOf(1024);await endJson(asking('gzip, br'),big,body);
 assert.equal(big.ended.length,1);assert.ok(Buffer.isBuffer(big.ended[0]));assert.equal(gunzipSync(big.ended[0]).toString(),body);
 assert.deepEqual(big.headers,{'content-encoding':'gzip','content-length':String(big.ended[0].length),vary:'Origin, Accept-Encoding'});
 // The threshold counts bytes, not characters (Thai is 3 bytes a character).
 const thai=recorder(),thaiText=JSON.stringify('ก'.repeat(341));assert.ok(thaiText.length<1024&&Buffer.byteLength(thaiText)>=1024);await endJson(asking('gzip'),thai,thaiText);assert.equal(thai.headers['content-encoding'],'gzip');assert.equal(gunzipSync(thai.ended[0]).toString(),thaiText);
});
test('R196 no compression without Accept-Encoding, with gzip;q=0 or for an empty answer',async()=>{
 const body=jsonOf(5000);
 for(const encoding of [undefined,'gzip;q=0','br','identity']){const res=recorder();await endJson(asking(encoding),res,body);assert.deepEqual(res.ended,[body],String(encoding));assert.deepEqual(res.headers,{})}
 const empty=recorder();await endJson(asking('gzip'),empty,undefined);assert.deepEqual(empty.ended,[undefined]);assert.deepEqual(empty.headers,{});
});
test('R196 a response closed while its body is compressed is left alone: nothing is written after the close',async()=>{
 for(const state of [{destroyed:true},{writableEnded:true}]){
  const res=recorder(),pending=endJson(asking('gzip'),res,jsonOf(200000));
  // The client went away before the compression finished (it is asynchronous, so this runs first).
  Object.assign(res,state);await pending;
  assert.deepEqual(res.ended,[],JSON.stringify(state));assert.deepEqual(res.headers,{});
 }
 // A response that throws on the write (torn down in between) does not surface an error either.
 const torn=recorder();torn.end=()=>{throw Error('write after end')};await endJson(asking('gzip'),torn,jsonOf(4000));
});
/** One real request with exact headers (no automatic Accept-Encoding, no automatic decompression). */
const raw=(port,path,headers,method='GET',body)=>new Promise((resolve,reject)=>{const req=httpRequest({host:'127.0.0.1',port,path,method,headers},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}))});req.on('error',reject);req.end(body)});
test('R196 over HTTP the three JSON senders compress a large answer; a receipt image and a small answer are untouched',async()=>{
 const {createPaymentCommandHandler}=await import('../../services/payment-command/handler.mjs'),{createReadHandler}=await import('../../services/api/read-handler.mjs'),{notificationHandler}=await import('../../services/notifications/handler.mjs');
 const {loadBusinessConfig}=await import('../../services/production/business-config.mjs'),{businessEnv}=await import('./business-env-fixture.mjs');
 const principal=async()=>({ok:true,subject:'owner',email:'owner@example.invalid'}),image=Buffer.alloc(20000,7),loopback='http://127.0.0.1:4173',rows=Array.from({length:200},(_,index)=>({id:'row-'+index,label:'SYNTHETIC '+index}));
 const command=createPaymentCommandHandler({origins:[loopback],verifyPrincipal:principal,store:{offlineDataset:async(_p,domain)=>domain==='records'?{ok:true,status:200,schemaVersion:3,patches:rows}:{ok:true,status:200,schemaVersion:3,patches:[]},paymentImage:async()=>({ok:true,bytes:image,mimeType:'image/png'})}});
 const notify=notificationHandler({next:()=>{throw Error('not delegated')},enabled:true,offlineDataset:true,origins:[loopback],verifyPrincipal:principal,store:{offlineDataset:async()=>({ok:true,items:rows})}});
 const servers=[],listen=async handler=>{const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));servers.push(server);return server.address().port};
 try{
  const commandPort=await listen(command),notifyPort=await listen(notify),auth={Authorization:'Bearer synthetic',Origin:loopback};
  const dataset=await raw(commandPort,'/api/offline-dataset?domain=records&protocol=3',{...auth,'Content-Type':'application/json','Accept-Encoding':'gzip, deflate, br'},'POST','{}');
  assert.equal(dataset.status,200);assert.equal(dataset.headers['content-encoding'],'gzip');assert.equal(dataset.headers.vary,'Origin, Accept-Encoding');assert.equal(dataset.headers['content-length'],String(dataset.body.length));
  assert.equal(dataset.headers['access-control-allow-origin'],loopback);assert.equal(dataset.headers['cache-control'],'no-store');assert.match(dataset.headers['content-type'],/^application\/json/);
  const plain=await raw(commandPort,'/api/offline-dataset?domain=records&protocol=3',{...auth,'Content-Type':'application/json'},'POST','{}');
  assert.equal(plain.headers['content-encoding'],undefined);assert.equal(plain.headers.vary,'Origin');assert.deepEqual(JSON.parse(gunzipSync(dataset.body)),JSON.parse(plain.body));assert.ok(dataset.body.length<plain.body.length/3,'compressed '+dataset.body.length+' of '+plain.body.length);
  const small=await raw(commandPort,'/api/offline-dataset?domain=cash&protocol=3',{...auth,'Content-Type':'application/json','Accept-Encoding':'gzip'},'POST','{}');
  assert.equal(small.headers['content-encoding'],undefined);assert.equal(small.headers.vary,'Origin');assert.equal(JSON.parse(small.body).schemaVersion,3);
  const refused=await raw(commandPort,'/api/offline-dataset?domain=records&protocol=3',{...auth,'Content-Type':'application/json','Accept-Encoding':'gzip;q=0, identity'},'POST','{}');assert.equal(refused.headers['content-encoding'],undefined);
  // A receipt image never goes through the helper, whatever the client accepts.
  const receipt=await raw(commandPort,'/api/payment-records/P-1/receipt?source=manual',{...auth,'Accept-Encoding':'gzip'});
  assert.equal(receipt.status,200);assert.equal(receipt.headers['content-type'],'image/png');assert.equal(receipt.headers['content-encoding'],undefined);assert.equal(receipt.headers.vary,'Origin');assert.ok(receipt.body.equals(image));
  const bundle=await raw(notifyPort,'/api/notifications/offline-dataset?protocol=2',{...auth,'Accept-Encoding':'gzip'});
  assert.equal(bundle.status,200);assert.equal(bundle.headers['content-encoding'],'gzip');assert.equal(JSON.parse(gunzipSync(bundle.body)).items.length,200);
  // The read service: its send goes through the same helper (a small refusal stays as it is).
  const read=createReadHandler({config:loadBusinessConfig(businessEnv('dev','reader')),verifyPrincipal:principal,store:{}}),readPort=await listen(read);
  const denied=await raw(readPort,'/api/borrowers',{Origin:'https://other.invalid','Accept-Encoding':'gzip'});assert.equal(denied.status,403);assert.equal(denied.headers['content-encoding'],undefined);assert.equal(denied.headers.vary,'Origin');
 }finally{await Promise.all(servers.map(server=>new Promise(resolve=>server.close(resolve))))}
});
test('R196 a client that hangs up during the compression of its answer gets no write and the server keeps serving',async()=>{
 let settled;const done=new Promise(resolve=>{settled=resolve}),writes=[];
 // The socket is destroyed while the 4 MB body is being compressed; the helper settles without a write.
 const server=createServer((req,response)=>{const end=response.end.bind(response);response.end=(...args)=>{writes.push(args.length);return end(...args)};response.statusCode=200;const pending=endJson(req,response,jsonOf(4*1024*1024));req.socket.destroy();void pending.then(settled)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  await assert.rejects(raw(server.address().port,'/',{'Accept-Encoding':'gzip'}));await done;assert.deepEqual(writes,[],'nothing was written after the close');
  server.removeAllListeners('request');server.on('request',(req,response)=>void endJson(req,response,jsonOf(2000)));
  const next=await raw(server.address().port,'/',{'Accept-Encoding':'gzip'});assert.equal(next.headers['content-encoding'],'gzip');
 }finally{await new Promise(resolve=>server.close(resolve))}
});
