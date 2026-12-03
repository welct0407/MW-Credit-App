// R202: the Review page (V158) in the command service. The agent's POST /internal/agent/review-items and GET, POST
// /internal/agent/review-decisions; the Reviewer's GET /api/review-items, /{id}, /{id}/receipt and POST /{id}/decision; the
// REVIEW_APP_ENABLED switch. Stub pools and readers; every name, id and figure is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createPaymentCommandHandler,isReadRoute} from '../../services/payment-command/handler.mjs';
import {createEnvironmentCommandStore} from '../../services/payment-command/store.mjs';
import {createAgentReceiptHandler} from '../../services/agent-receipts/runtime.mjs';
import {canonicalReviewItems,canonicalReviewOutcome,REVIEW_PAYLOAD_BYTES,REVIEW_DECIDED_BYTES} from '../../services/agent-receipts/contract.mjs';
import {loadBusinessConfig} from '../../services/production/business-config.mjs';
import {businessEnv} from './business-env-fixture.mjs';

const ID='a'.repeat(64),HOLD=`receipt-held:${'b'.repeat(64)}:${'c'.repeat(16)}`,REQUEST='0c970c97-0c97-4c97-8c97-0c970c970c97';
const RECEIPT='d'.repeat(64),RAW='e'.repeat(64),CAPTURED='1796270706';// 2026-12-03T04:05:06Z
const image=(environment='dev')=>({receiptId:RECEIPT,objectKey:`receipts/${environment}/2026/12/03/${RECEIPT}/${RAW}.jpg`,generation:'1796270706000001',rawSha256:RAW,mimeType:'image/jpeg',sizeBytes:123,capturedAt:CAPTURED});
const payload=(over={})=>({answerable:true,codes:['yes','reject','option 2'],designationOpen:false,notice:{en:'Slip ฿1,100 from Somchai K.: approval needed',th:'สลิป ฿1,100 จาก สมชาย: รออนุมัติ'},
 image:image(),decided:null,result:null,facts:{borrowerId:'B-SYNTHETIC',amount:'1100.00',lines:{en:['one'],th:['หนึ่ง']}},approvalAction:null,choices:[],notes:{en:[],th:[]},flags:{unidentified:false},...over});
const item=(over={})=>({id:ID,kind:'approve',state:'open',createdAt:'2026-12-03T04:05:06Z',expiresAt:null,closedAt:null,sha:'f'.repeat(64),notify:true,payload:payload(),...over});
const itemsCommand=(over={})=>({schemaVersion:1,environment:'dev',items:[item()],closed:[{id:HOLD,status:'CLEARED',decided:{partnerId:'P-1',name:'Reviewer',channel:'instagram'}}],...over});
const outcomeCommand=(over={})=>({schemaVersion:1,environment:'dev',itemId:ID,requestId:REQUEST,outcome:'accepted',...over});

// ---- Validation -----------------------------------------------------------------------------------------------------
test('R202 canonicalReviewItems: exact keys, the environment split from the SQL command, the payload passed through',()=>{
 const input=itemsCommand(),value=canonicalReviewItems(input);
 assert.equal(value.environment,'dev');assert.deepEqual(Object.keys(value.command),['schemaVersion','items','closed'],'no environment in the SQL command');
 assert.deepEqual(value.command.items[0].payload,input.items[0].payload);assert.deepEqual(value.command.closed,input.closed);
 assert.deepEqual(Object.keys(value.command.items[0]),['id','kind','state','createdAt','expiresAt','closedAt','sha','notify','payload']);
 assert.equal(canonicalReviewItems(itemsCommand({items:[],closed:[]})).command.items.length,0);
 canonicalReviewItems(itemsCommand({items:[item({id:HOLD,kind:'hold',state:'closed',closedAt:'2026-12-03T05:00:00.123456Z',expiresAt:'2026-12-04T04:05:06Z',payload:payload({image:null,decided:{channel:'app'}})})]}));
 canonicalReviewItems(itemsCommand({items:Array.from({length:20},(_,i)=>item({id:i.toString(16).padStart(2,'0').repeat(32)}))}));
 const bad=[
  null,[],{...input,extra:1},itemsCommand({schemaVersion:2}),itemsCommand({environment:'test'}),itemsCommand({items:{}}),itemsCommand({closed:null}),
  itemsCommand({items:Array.from({length:21},(_,i)=>item({id:i.toString(16).padStart(2,'0').repeat(32)}))}),
  itemsCommand({closed:Array.from({length:51},(_,i)=>({id:i.toString(16).padStart(2,'0').repeat(32),status:'RESOLVED',decided:null}))}),
  itemsCommand({items:[item(),item()]}),itemsCommand({items:[{...item(),extra:1}]}),itemsCommand({items:[item({id:'A'.repeat(64)})]}),itemsCommand({items:[item({id:'receipt-held:x'})]}),
  itemsCommand({items:[item({kind:'other'})]}),itemsCommand({items:[item({state:'done'})]}),itemsCommand({items:[item({state:'closed'})]}),itemsCommand({items:[item({closedAt:'2026-12-03T05:00:00Z'})]}),
  itemsCommand({items:[item({createdAt:'2026-12-03 04:05:06'})]}),itemsCommand({items:[item({expiresAt:'2026-12-03T04:05:06+07:00'})]}),itemsCommand({items:[item({sha:'f'.repeat(63)})]}),itemsCommand({items:[item({notify:'true'})]}),
  itemsCommand({items:[item({payload:[]})]}),itemsCommand({items:[item({payload:payload({answerable:'yes'})})]}),itemsCommand({items:[item({payload:payload({unknown:1})})]}),
  itemsCommand({items:[item({payload:payload({codes:Array(13).fill('yes')})})]}),itemsCommand({items:[item({payload:payload({codes:['Yes']})})]}),itemsCommand({items:[item({payload:payload({codes:['option 10']})})]}),
  itemsCommand({items:[item({payload:payload({codes:['a'.repeat(17)]})})]}),itemsCommand({items:[item({payload:payload({designationOpen:1})})]}),
  itemsCommand({items:[item({payload:payload({notice:{en:'x'}})})]}),itemsCommand({items:[item({payload:payload({notice:{en:'',th:'x'}})})]}),itemsCommand({items:[item({payload:payload({notice:{en:'x'.repeat(121),th:'x'}})})]}),
  itemsCommand({items:[item({payload:payload({image:image('prod')})})]}),itemsCommand({items:[item({payload:payload({image:{...image(),sizeBytes:0}})})]}),itemsCommand({items:[item({payload:payload({image:{...image(),extra:1}})})]}),
  itemsCommand({items:[item({payload:payload({decided:{channel:'phone'}})})]}),itemsCommand({items:[item({payload:payload({decided:{channel:'app',name:'n'.repeat(REVIEW_DECIDED_BYTES)}})})]}),
  itemsCommand({items:[item({payload:payload({facts:{amount:1100.5}})})]}),itemsCommand({items:[item({payload:payload({facts:{name:'bad\u0000'}})})]}),itemsCommand({items:[item({payload:payload({facts:{name:'\ud800'}})})]}),
  itemsCommand({closed:[{id:HOLD,status:'DONE',decided:null}]}),itemsCommand({closed:[{id:HOLD,status:'CLEARED'}]}),itemsCommand({closed:[{id:HOLD,status:'CLEARED',decided:{channel:'x'}}]}),
  itemsCommand({closed:[{id:HOLD,status:'CLEARED',decided:null},{id:HOLD,status:'RESOLVED',decided:null}]})];
 for(const value of bad)assert.throws(()=>canonicalReviewItems(value),/invalid_review_command/,JSON.stringify(value)?.slice(0,160));
 // Thai counts in characters for the notice (120) and in jsonb text bytes for the payload (31,744, as V158 measures it).
 canonicalReviewItems(itemsCommand({items:[item({payload:payload({notice:{en:'x',th:'ก'.repeat(120)}})})]}));
 const sized=text=>payload({image:null,decided:null,result:null,facts:{text},approvalAction:null,choices:[],notes:{en:[],th:[]},flags:{}});
 const base=Buffer.byteLength(JSON.stringify(sized('')).replaceAll('":','": ').replaceAll(',"',', "'));
 const fits='x'.repeat(REVIEW_PAYLOAD_BYTES-base);
 canonicalReviewItems(itemsCommand({items:[item({payload:sized(fits)})]}));
 assert.throws(()=>canonicalReviewItems(itemsCommand({items:[item({payload:sized(fits+'x')})]})),/invalid_review_command/,'one byte over');
});

test('R202 canonicalReviewOutcome: exact keys, accepted or refused:<CODE>',()=>{
 assert.deepEqual(canonicalReviewOutcome(outcomeCommand()),{environment:'dev',command:{schemaVersion:1,itemId:ID,requestId:REQUEST,outcome:'accepted'}});
 assert.equal(canonicalReviewOutcome(outcomeCommand({itemId:HOLD,outcome:'refused:HOLD_TOO_OLD',environment:'prod'})).command.outcome,'refused:HOLD_TOO_OLD');
 for(const value of [null,{...outcomeCommand(),actorPartnerId:'P'},outcomeCommand({schemaVersion:'1'}),outcomeCommand({environment:'x'}),outcomeCommand({itemId:'x'}),outcomeCommand({requestId:REQUEST.toUpperCase()}),
  outcomeCommand({outcome:'refused'}),outcomeCommand({outcome:'refused:lower'}),outcomeCommand({outcome:'done'}),outcomeCommand({outcome:'refused:'+'A'.repeat(65)})])
  assert.throws(()=>canonicalReviewOutcome(value),/invalid_review_command/,JSON.stringify(value));
});

// ---- Agent routes ---------------------------------------------------------------------------------------------------
const policy={environment:'dev',audience:'https://command.invalid',callerEmail:'agent@example.invalid',callerSubject:'123456789'};
const COUNTS={stored:1,unchanged:0,ignored:0,closed:1,notified:1};
const WAITING={decisions:[{itemId:ID,requestId:REQUEST,code:'yes',borrowerId:null,actorPartnerId:'P-1',requestedAt:'2026-12-03T04:06:00.000Z'}],known:[{id:ID,sha:'f'.repeat(16),open:true}]};
async function agent(run,{currentPolicy=policy,reviewApp=true}={}){
 const state={valid:true,calls:[],params:[],put:COUNTS,waiting:WAITING,complete:{status:'completed',outcome:'accepted'},error:null,commitError:null,wakes:[]};
 const pool={connect:async()=>({query:async(sql,params)=>{state.calls.push(sql);
   if(sql.includes('pwa_put_review_items_v1')){state.params.push(params);if(state.error)throw state.error;return {rows:[{value:state.put}]};}
   if(sql.includes('pwa_waiting_review_decisions_v1')){if(state.error)throw state.error;return {rows:[{value:state.waiting}]};}
   if(sql.includes('pwa_complete_review_decision_v1')){state.params.push(params);if(state.error)throw state.error;return {rows:[{value:state.complete}]};}
   if(sql==='COMMIT'&&state.commitError)throw state.commitError;
   return {rows:[]};},release(quarantine){state.calls.push(quarantine?'release-quarantine':'release');}})};
 const handler=createAgentReceiptHandler({next:(_req,res)=>{res.writeHead(401);res.end('human gate');},policy:currentPolicy,pool,guardConnection:async()=>{},afterCommit:async wake=>{state.wakes.push(wake);},reviewApp,
  verifyOidc:async()=>({aud:policy.audience,iss:'https://accounts.google.com',email:state.valid?policy.callerEmail:'other@example.invalid',sub:policy.callerSubject,email_verified:true,exp:Date.now()/1000+60,iat:Date.now()/1000})});
 const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const call=(method,path,body,{raw,headers={Authorization:'Bearer test'}}={})=>fetch(origin+path,{method,headers:{...headers,'Content-Type':'application/json'},body:method==='GET'?undefined:raw??JSON.stringify(body)});
 try{await run({state,call});}finally{await new Promise(r=>server.close(r));}
}
const ITEMS='/internal/agent/review-items',DECISIONS='/internal/agent/review-decisions';

test('R202 agent routes: 404 while the switch is off or the policy is absent; the workload identity is required',async()=>{
 const each=[['POST',ITEMS,{command:itemsCommand()}],['GET',DECISIONS],['POST',DECISIONS,{command:outcomeCommand()}]];
 for(const options of [{reviewApp:false},{reviewApp:'true'},{currentPolicy:null}])await agent(async({state,call})=>{
  for(const [method,path,body] of each){const response=await call(method,path,body);assert.equal(response.status,404);assert.deepEqual(await response.json(),{error:'not_found'});}
  assert.deepEqual(state.calls,[],'no database call');
 },options);
 // The switch does not touch the other machine routes.
 await agent(async({call})=>{assert.equal((await call('GET','/internal/agent/group-chat-refreshes')).status,200);},{reviewApp:false});
 await agent(async({state,call})=>{
  for(const [method,path,body] of each){
   state.valid=false;let response=await call(method,path,body);assert.equal(response.status,401);assert.deepEqual(await response.json(),{error:'unauthorized'});
   state.valid=true;response=await call(method,path,body,{headers:{}});assert.equal(response.status,401);
  }
  assert.deepEqual(state.calls,[]);
  for(const [method,path] of [['GET',ITEMS],['PUT',ITEMS],['DELETE',DECISIONS],['POST',ITEMS+'/x'],['GET',DECISIONS+'?x=1']])assert.equal((await call(method,path,{})).status,404,method+' '+path);
 });
});

test('R202 agent POST review-items: the counts, the SQL command without environment, a wake only when an item was notified',async()=>{
 await agent(async({state,call})=>{
  let response=await call('POST',ITEMS,{command:itemsCommand()},{headers:{Authorization:'Bearer test','X-MW-Wake-Deadline':String(Date.now()+60000)}});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(await response.json(),COUNTS);
  const sent=JSON.parse(state.params[0][0]);assert.deepEqual(Object.keys(sent),['command']);assert.deepEqual(Object.keys(sent.command),['schemaVersion','items','closed']);
  assert.deepEqual(sent.command.items[0].payload.image,image(),'the locator is stored for the image route');
  assert.deepEqual(state.calls.filter(sql=>!sql.startsWith('SET LOCAL')),['BEGIN','SELECT public.pwa_put_review_items_v1($1) value','COMMIT','release']);
  assert.equal(state.wakes.length,1);assert.ok(state.wakes[0].deadline<=Date.now()+14000);
  state.put={...COUNTS,notified:0};response=await call('POST',ITEMS,{command:itemsCommand()});
  assert.equal(response.status,200);assert.equal(state.wakes.length,1,'nothing notified, no wake');
  assert.equal(state.calls.some(sql=>sql.includes('"Partners"')),false,'no actor Partner');
 });
});

test('R202 agent POST review-items: 400 for a refused body or 22023, 503 before the commit, outcome unknown after it started',async()=>{
 await agent(async({state,call})=>{
  const refused=[{command:itemsCommand({environment:'prod'})},{command:itemsCommand(),actorPartnerId:'P'},{},{command:itemsCommand({items:[item({payload:payload({image:image('prod')})})]})},{command:{...itemsCommand(),extra:1}}];
  for(const body of refused){const response=await call('POST',ITEMS,body);assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_request'});}
  assert.equal((await call('POST',ITEMS,null,{raw:'{'})).status,400);
  assert.equal((await call('POST',ITEMS,null,{raw:JSON.stringify({command:itemsCommand(),pad:'x'.repeat(262144)})})).status,400,'over 262,144 bytes');
  assert.deepEqual(state.calls,[],'no refused body reached the database');
  state.error=Object.assign(Error('invalid_request'),{code:'22023'});
  let response=await call('POST',ITEMS,{command:itemsCommand()});assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_request'});
  state.error=Object.assign(Error('relation does not exist'),{code:'42P01'});
  response=await call('POST',ITEMS,{command:itemsCommand()});assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_unavailable'});
  assert.equal(state.calls.at(-1),'release');
  state.error=null;state.put={stored:1};
  response=await call('POST',ITEMS,{command:itemsCommand()});assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_unavailable'},'an unexpected result is not committed');
  assert.equal(state.calls.includes('COMMIT'),false);
  state.put=COUNTS;state.commitError=Error('connection lost');
  response=await call('POST',ITEMS,{command:itemsCommand()});assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_outcome_unknown'});
  assert.equal(state.calls.at(-1),'release-quarantine');assert.equal(state.wakes.length,0,'no wake without a confirmed commit');
 });
});

test('R202 agent review-decisions: GET the waiting answers and digests read only; POST one outcome',async()=>{
 await agent(async({state,call})=>{
  let response=await call('GET',DECISIONS);assert.equal(response.status,200);assert.deepEqual(await response.json(),{environment:'dev',...WAITING});
  assert.deepEqual(state.calls.filter(sql=>!sql.startsWith('SET LOCAL')),['BEGIN READ ONLY','SELECT public.pwa_waiting_review_decisions_v1() value','COMMIT','release']);
  state.waiting={decisions:[]};response=await call('GET',DECISIONS);assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_unavailable'});
  state.error=Object.assign(Error('function does not exist'),{code:'42883'});
  response=await call('GET',DECISIONS);assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_unavailable'},'a database before V158');
  state.error=null;state.calls.length=0;
  response=await call('POST',DECISIONS,{command:Object.fromEntries(Object.entries(outcomeCommand()).reverse())});
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{status:'completed',outcome:'accepted'});
  assert.deepEqual(state.params.at(-1),[JSON.stringify({command:{schemaVersion:1,itemId:ID,requestId:REQUEST,outcome:'accepted'}})],'canonical order, no environment');
  assert.deepEqual(state.calls.filter(sql=>!sql.startsWith('SET LOCAL')),['BEGIN','SELECT public.pwa_complete_review_decision_v1($1) value','COMMIT','release']);
  state.complete={status:'completed',outcome:'refused:HOLD_TOO_OLD',replayed:true};
  assert.deepEqual(await (await call('POST',DECISIONS,{command:outcomeCommand({outcome:'refused:HOLD_TOO_OLD'})})).json(),{status:'completed',outcome:'refused:HOLD_TOO_OLD',replayed:true});
  state.complete={status:'unknown'};assert.deepEqual(await (await call('POST',DECISIONS,{command:outcomeCommand()})).json(),{status:'unknown'});
  const count=state.params.length;
  for(const body of [{command:outcomeCommand({environment:'prod'})},{command:outcomeCommand({outcome:'maybe'})},{command:outcomeCommand(),extra:1}]){
   response=await call('POST',DECISIONS,body);assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_request'});}
  assert.equal((await call('POST',DECISIONS,null,{raw:JSON.stringify({command:outcomeCommand(),pad:'x'.repeat(4096)})})).status,400,'over 4,096 bytes');
  assert.equal(state.params.length,count);
  state.error=Object.assign(Error('invalid_request'),{code:'22023'});assert.equal((await call('POST',DECISIONS,{command:outcomeCommand()})).status,400);
  state.error=Object.assign(Error('lock'),{code:'55P03'});
  response=await call('POST',DECISIONS,{command:outcomeCommand()});assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_unavailable'});
  state.error=null;state.complete={status:'completed',outcome:'accepted'};state.commitError=Error('connection lost');
  response=await call('POST',DECISIONS,{command:outcomeCommand()});assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'review_outcome_unknown'});
  assert.equal(state.wakes.length,0,'an outcome never wakes notify');
 });
});

// ---- Reviewer routes ------------------------------------------------------------------------------------------------
const ACTOR={issuer:'https://issuer.example.invalid',subject:'synthetic-subject',partnerId:'P-SYNTHETIC',loginEmail:'synthetic@example.invalid'};
const VIEW={id:ID,kind:'approve',state:'open',createdAt:'2026-12-03T04:05:06Z',expiresAt:null,closedAt:null,updatedAt:'2026-12-03T04:05:07Z',hasImage:true,answerable:true,codes:['yes','reject'],
 decision:{state:'none',code:null,outcome:null,requestedAt:null,completedAt:null,by:null,mine:false}};
const coded=(code,message='synthetic')=>()=>{throw Object.assign(Error(message),{code});};
async function reviewer({reviewApp=true,read=()=>({rows:[{value:{item:VIEW}}]}),list=()=>({rows:[{value:{items:[VIEW]}}]}),decide=()=>({rows:[{value:{status:'waiting',requestId:REQUEST}}]}),
 row=()=>({rows:[{image:image(),sha:'f'.repeat(64)}]}),reader,actors,commit,principal}={}){
 const state={sql:[],params:[],wakes:0,capabilities:[],released:0,revocation:[],reads:[],resolved:0};
 const pool={connect:async()=>({release:()=>{state.released++;},query:async(sql,params)=>{state.sql.push(sql);
   if(sql.includes('pwa_request_review_decision_v1')){state.params.push(params);return decide();}
   if(sql.includes('pwa_review_items_v1'))return params[1]===null?list():read(state);
   if(sql.includes('FROM public.pwa_review_items'))return row(state);
   if(sql==='COMMIT'&&commit)return commit();
   return {rows:[{}]};}})};
 const store=createEnvironmentCommandStore({pool,guardConnection:async()=>{},principalAllowed:()=>true,actorIssuer:ACTOR.issuer,afterCommit:async()=>{state.wakes++;},reviewApp,
  sourceReceiptReader:reader===null?undefined:async(...args)=>{state.reads.push(args);return (reader??(()=>({bytes:Buffer.from('synthetic-image'),mimeType:'image/jpeg'})))(state);},
  resolveActor:async(_client,_principal,capability)=>{state.capabilities.push(capability);return actors?actors[Math.min(state.resolved++,actors.length-1)]:ACTOR;}});
 const handler=createPaymentCommandHandler({origins:['http://127.0.0.1:9'],store,
  verifyPrincipal:async(_header,options)=>{state.revocation.push(options?.checkRevoked!==false);if(principal)return principal();return {ok:true,subject:ACTOR.subject,email:ACTOR.loginEmail};}});
 const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const call=async(method,path,body,{type='application/json',raw=false,binary=false}={})=>{
  const response=await fetch(origin+path,{method,headers:{Authorization:'Bearer synthetic',...(method!=='GET'&&type?{'Content-Type':type}:{})},...(method==='GET'?{}:{body:raw?body:JSON.stringify(body)})});
  if(binary&&response.status===200)return {status:200,type:response.headers.get('content-type'),disposition:response.headers.get('content-disposition'),bytes:Buffer.from(await response.arrayBuffer())};
  return {status:response.status,body:await response.json()};
 };
 return {state,call,close:()=>new Promise(resolve=>server.close(resolve))};
}
const BASE='/api/review-items',ONE=`${BASE}/${ID}`,ANSWER={requestId:REQUEST,code:'yes'};

test('R202 reviewer routes: 404 on every route while the switch is off, before any database call',async()=>{
 const f=await reviewer({reviewApp:false});
 try{
  for(const [method,path,body] of [['GET',BASE],['GET',ONE],['GET',ONE+'/receipt'],['POST',ONE+'/decision',ANSWER]])
   assert.deepEqual(await f.call(method,path,body),{status:404,body:{ok:false,code:'not_found'}},method+' '+path);
  assert.deepEqual(f.state.sql,[]);assert.deepEqual(f.state.revocation,[],'the switch is checked before authentication');
 }finally{await f.close();}
 // A caller with no sign-in gets the same 404 while the switch is off, and 401 only while it is on.
 const anonymous=()=>({ok:false,status:401,code:'sign_in_required'}),routes=[['GET',BASE],['GET',ONE],['GET',ONE+'/receipt'],['POST',ONE+'/decision',ANSWER]];
 const off=await reviewer({reviewApp:false,principal:anonymous});
 try{for(const [method,path,body] of routes)assert.deepEqual(await off.call(method,path,body),{status:404,body:{ok:false,code:'not_found'}},'signed out, '+method+' '+path);assert.deepEqual(off.state.revocation,[]);}
 finally{await off.close();}
 const on=await reviewer({principal:anonymous});
 try{for(const [method,path,body] of routes)assert.deepEqual(await on.call(method,path,body),{status:401,body:{ok:false,code:'sign_in_required'}},'signed out, switch on, '+method+' '+path);assert.deepEqual(on.state.sql,[]);}
 finally{await on.close();}
});

test('R202 list and item: capability read without the revocation round trip, the Partner from the server actor',async()=>{
 const f=await reviewer();
 try{
  assert.deepEqual(await f.call('GET',BASE),{status:200,body:{ok:true,reviewer:true,items:[VIEW]}});
  assert.deepEqual(await f.call('GET',ONE),{status:200,body:{ok:true,item:VIEW}});
  assert.deepEqual(await f.call('GET',`${BASE}/${encodeURIComponent(HOLD)}`),{status:200,body:{ok:true,item:VIEW}});
  assert.deepEqual(f.state.capabilities,['read','read','read']);assert.deepEqual(f.state.revocation,[false,false,false]);
  assert.match(f.state.sql[0],/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY$/);assert.equal(f.state.wakes,0);
  const before=f.state.sql.length;
  assert.equal((await f.call('GET',BASE+'/not-an-id')).status,400);assert.equal((await f.call('GET',BASE+'?state=open')).status,400,'no query string');
  assert.equal((await f.call('GET',ONE+'/other')).status,404);assert.equal((await f.call('GET',BASE+'/%E0%A4%A')).status,400);
  for(const method of ['POST','PATCH','DELETE'])for(const path of [BASE,ONE,ONE+'/receipt'])assert.equal((await f.call(method,path,{})).status,405,method+' '+path);
  assert.equal(f.state.sql.length,before,'no refused request reached the database');
 }finally{await f.close();}
 for(const [options,status,code] of [[{read:coded('P0002','not_found')},404,'not_found'],[{read:coded('42501','access_denied')},403,'access_denied'],[{read:coded('22023','invalid_request')},400,'invalid_request'],
  [{read:coded('42883','function does not exist')},503,'command_unavailable'],[{read:()=>({rows:[{value:{}}]})},503,'command_unavailable']]){
  const g=await reviewer(options);try{assert.deepEqual(await g.call('GET',ONE),{status,body:{ok:false,code}});}finally{await g.close();}
 }
 const g=await reviewer({list:coded('42501','access_denied')});
 try{assert.deepEqual(await g.call('GET',BASE),{status:403,body:{ok:false,code:'access_denied'}},'a member who is not a Reviewer');}finally{await g.close();}
 for(const operation of ['review_list','review_item','review_image'])assert.equal(isReadRoute({operation},'GET'),true);
 assert.equal(isReadRoute({operation:'review_decision'},'POST'),false);
});

test('R202 decision: the body, the canonical SQL command, waiting, replays, and the item with every answer',async()=>{
 const f=await reviewer();
 try{
  assert.deepEqual(await f.call('POST',ONE+'/decision',ANSWER),{status:200,body:{ok:true,requestId:REQUEST,item:VIEW,status:'waiting'}});
  assert.deepEqual(f.state.params[0],[JSON.stringify(ACTOR),JSON.stringify({command:{schemaVersion:1,itemId:ID,requestId:REQUEST,code:'yes'}})]);
  assert.deepEqual(f.state.capabilities,['command']);assert.deepEqual(f.state.revocation,[true],'a write keeps the revocation check');
  assert.equal(f.state.sql[0],'BEGIN');assert.ok(f.state.sql.includes('COMMIT'));assert.equal(f.state.wakes,0,'the agent polls; no notification wake');
  await f.call('POST',`${BASE}/${encodeURIComponent(HOLD)}/decision`,{requestId:REQUEST.toUpperCase(),code:'designate',borrowerId:'B one'});
  assert.deepEqual(JSON.parse(f.state.params[1][1]),{command:{schemaVersion:1,itemId:HOLD,requestId:REQUEST,code:'designate',borrowerId:'B one'}});
  const count=f.state.params.length;
  for(const body of [{},{requestId:REQUEST},{code:'yes'},{...ANSWER,partnerId:'P-OTHER'},{...ANSWER,borrowerId:'B1'},{requestId:REQUEST,code:'designate'},{requestId:REQUEST,code:'designate',borrowerId:''},
   {requestId:'not-a-uuid',code:'yes'},{requestId:REQUEST,code:'YES'},{requestId:REQUEST,code:'a'.repeat(17)},{requestId:REQUEST,code:1},[],null,'text'])
   assert.deepEqual(await f.call('POST',ONE+'/decision',body),{status:400,body:{ok:false,code:'invalid_request'}},JSON.stringify(body));
  assert.equal((await f.call('POST',ONE+'/decision','{',{raw:true})).status,400);
  assert.deepEqual(await f.call('POST',ONE+'/decision',{...ANSWER,pad:'x'.repeat(1024)}),{status:413,body:{ok:false,code:'body_too_large'}},'over 1,024 bytes');
  assert.equal((await f.call('POST',ONE+'/decision',ANSWER,{type:'text/plain'})).status,415);
  assert.equal((await f.call('POST',BASE+'/x/decision',ANSWER)).status,400);assert.equal((await f.call('POST',ONE+'/decision?x=1',ANSWER)).status,400);
  for(const method of ['GET','PATCH','DELETE'])assert.equal((await f.call(method,ONE+'/decision',ANSWER)).status,405,method);
  assert.equal(f.state.params.length,count,'no refused request reached the function');
 }finally{await f.close();}
 const by={partnerId:'P-OTHER',name:'Other Reviewer'},value=v=>()=>({rows:[{value:v}]});
 for(const [decide,status,body] of [
  [value({status:'accepted',requestId:REQUEST,outcome:'accepted'}),200,{ok:true,requestId:REQUEST,outcome:'accepted',item:VIEW,status:'accepted'}],
  [value({status:'refused',requestId:REQUEST,outcome:'refused:HOLD_TOO_OLD'}),200,{ok:true,requestId:REQUEST,outcome:'refused:HOLD_TOO_OLD',item:VIEW,status:'refused'}],
  [value({status:'already_decided',decidedBy:by,channel:'instagram'}),409,{ok:false,code:'already_decided',decidedBy:by,channel:'instagram',item:VIEW}],
  [value({status:'already_decided',decidedBy:null,channel:'automatic'}),409,{ok:false,code:'already_decided',decidedBy:null,channel:'automatic',item:VIEW}],
  [value({status:'expired'}),409,{ok:false,code:'expired',item:VIEW}],
  [value({status:'answers_off'}),409,{ok:false,code:'answers_off',item:VIEW}],
  ...['code_not_offered','designation_closed','borrower_not_eligible'].map(code=>[value({status:'rejected',code}),422,{ok:false,code,item:VIEW}]),
  [coded('P0002','not_found'),404,{ok:false,code:'not_found'}],
  [coded('22023','invalid_request'),400,{ok:false,code:'invalid_request'}],
  [coded('42501','access_denied'),403,{ok:false,code:'access_denied'}],
  [coded('55P03'),409,{ok:false,code:'command_busy'}],
  [coded('42883','function does not exist'),503,{ok:false,code:'command_unavailable'}],
  [value({status:'rejected',code:'other'}),503,{ok:false,code:'command_unavailable'}],
  [value({status:'done'}),503,{ok:false,code:'command_unavailable'}],
  [()=>({rows:[]}),503,{ok:false,code:'command_unavailable'}]]){
  const g=await reviewer({decide});
  try{assert.deepEqual(await g.call('POST',ONE+'/decision',ANSWER),{status,body},JSON.stringify(body));assert.equal(g.state.wakes,0);
   if(status!==200)assert.equal(g.state.sql.includes('COMMIT'),false,'nothing committed');}
  finally{await g.close();}
 }
 // A commit that fails after it started leaves the outcome unknown; the PWA sends the same requestId again.
 const g=await reviewer({commit:()=>{throw Error('connection lost');}});
 try{assert.deepEqual(await g.call('POST',ONE+'/decision',ANSWER),{status:503,body:{ok:false,code:'command_outcome_unknown'}});}finally{await g.close();}
});

test('R202 receipt: three phases, the locator and capture time handed to the archive reader, bytes inline',async()=>{
 const f=await reviewer();
 try{
  const result=await f.call('GET',ONE+'/receipt',undefined,{binary:true});
  assert.deepEqual({status:result.status,type:result.type,disposition:result.disposition,text:result.bytes.toString()},{status:200,type:'image/jpeg',disposition:'inline',text:'synthetic-image'});
  assert.deepEqual(f.state.reads,[['//'+image().objectKey,'agent',{agentReceiptId:RECEIPT,agentReceivedAt:'2026-12-03 04:05:06'}]]);
  assert.deepEqual(f.state.capabilities,['receipt.read','receipt.read']);assert.deepEqual(f.state.revocation,[false]);
  assert.equal(f.state.sql.filter(sql=>sql==='BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY').length,2,'two short transactions around the download');
  assert.equal(f.state.sql.filter(sql=>sql.includes('pwa_review_items_v1')).length,2,'access and existence checked in both');
  assert.equal(f.state.released,2);
 }finally{await f.close();}
});

test('R202 receipt: non-reviewer, no item, no image, reader failures, over 5 MB, and a change between the phases',async()=>{
 const cases=[
  ['a member who is not a Reviewer',{read:coded('42501','access_denied')},403,'access_denied',0],
  ['no such item',{read:coded('P0002','not_found')},404,'not_found',0],
  ['an item without an image',{row:()=>({rows:[{image:null,sha:'f'.repeat(64)}]})},404,'not_found',0],
  ['a row that vanished',{row:()=>({rows:[]})},404,'not_found',0],
  ['no archive reader configured',{reader:null},503,'receipt_unavailable',0],
  ['a hash mismatch in the archive reader',{reader:()=>{throw Error('receipt_unavailable');}},503,'receipt_unavailable',1],
  ['an unsupported reference',{reader:()=>{throw Error('receipt_reference_unsupported');}},422,'receipt_reference_unsupported',1],
  ['a storage error',{reader:()=>{throw Error('socket hang up');}},503,'receipt_unavailable',1],
  ['an object over 5 MB',{reader:()=>({bytes:Buffer.alloc(5242881),mimeType:'image/jpeg'})},503,'receipt_unavailable',1],
  ['the actor changed between the phases',{actors:[ACTOR,{...ACTOR,partnerId:'P-OTHER'}]},403,'access_denied',1],
  ['the Reviewer flag removed between the phases (42501 on the last read)',{read:state=>{if(state.reads.length)throw Object.assign(Error('access_denied'),{code:'42501'});return {rows:[{value:{item:VIEW}}]};}},403,'access_denied',1],
  ['the item changed between the phases',{row:state=>({rows:[{image:image(),sha:(state.reads.length?'0':'f').repeat(64)}]})},403,'access_denied',1],
  ['the item closed out of the window between the phases',{read:state=>{if(state.reads.length)throw Object.assign(Error('not_found'),{code:'P0002'});return {rows:[{value:{item:VIEW}}]};}},403,'access_denied',1]];
 for(const [name,options,status,code,reads] of cases){
  const f=await reviewer(options);
  try{assert.deepEqual(await f.call('GET',ONE+'/receipt',undefined,{binary:true}),{status,body:{ok:false,code}},name);assert.equal(f.state.reads.length,reads,name);}
  finally{await f.close();}
 }
});

// ---- Switch ---------------------------------------------------------------------------------------------------------
test('R202 REVIEW_APP_ENABLED: off unless exactly true, command service only, anything else fails start-up',()=>{
 for(const environment of ['dev','prod']){
  const base=businessEnv(environment,'command');
  assert.equal(loadBusinessConfig(base).reviewAppEnabled,false,'unset is off');
  assert.equal(loadBusinessConfig({...base,REVIEW_APP_ENABLED:'false'}).reviewAppEnabled,false);
  assert.equal(loadBusinessConfig({...base,REVIEW_APP_ENABLED:'true'}).reviewAppEnabled,true);
  for(const value of ['TRUE','1','yes','enabled',''])assert.throws(()=>loadBusinessConfig({...base,REVIEW_APP_ENABLED:value}),/business candidate configuration/,value);
  for(const role of ['reader']){
   assert.throws(()=>loadBusinessConfig({...businessEnv(environment,role),REVIEW_APP_ENABLED:'true'}),/business candidate configuration/,role);
   assert.equal(loadBusinessConfig({...businessEnv(environment,role),REVIEW_APP_ENABLED:'false'}).reviewAppEnabled,false);
  }
 }
});
