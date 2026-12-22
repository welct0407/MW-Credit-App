// R090: the chat HTTP routes (services/chat/handler.mjs) over a real HTTP server with an in-memory store that keeps
// the V104 RPC contracts (per-Partner scoping, idempotent create, claims, completion), the real engine and Vertex
// transport over a scripted fetch, and the real tool bridge over fake providers. Synthetic identities and data.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {createChatHandler,BODY_LIMIT,PRESENCE_LIMIT} from '../../services/chat/handler.mjs';
import {createVertexTransport} from '../../services/chat/gemini.mjs';
import {createRelayTransport} from '../../services/chat/claude.mjs';
import {createChatTools} from '../../services/chat/tools.mjs';
import {loadBusinessConfig} from '../../services/production/business-config.mjs';
import {chatEnv,MODELS} from './chat-fixture.mjs';

const config=loadBusinessConfig(chatEnv('dev',{CHAT_MODELS_JSON:JSON.stringify({...MODELS,models:[...MODELS.models.slice(0,2),{id:'gemini-3.5-flash',label:'Gemini 3.5 Flash',available:false,reason:'pending live check'}]})}));
const ORIGIN='https://dev-lm.mw-credit.com';
const PARTNERS={'a@example.invalid':'PA','b@example.invalid':'PB'};
const USAGE={promptTokenCount:100,candidatesTokenCount:10,thoughtsTokenCount:5,cachedContentTokenCount:40};
const chunk=(parts,extra={})=>({candidates:[{content:{role:'model',parts},...(extra.finishReason?{finishReason:extra.finishReason}:{})}],...(extra.usage?{usageMetadata:extra.usage}:{})});
const reply=text=>[chunk([{text:text.slice(0,3)}]),chunk([{text:text.slice(3)}],{finishReason:'STOP',usage:USAGE})];
const sse=events=>new Response(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''),{status:200});
const id=n=>`${String(n).padStart(8,'0')}-0000-4000-8000-000000000000`;

/** In-memory store with the RPC semantics the handler relies on (V106: presence marks the claimed user row; the
 * completion reports detached and records the reply event only for a stream, as store.mjs does). */
function memoryStore(){
 const threads=new Map(),messages=new Map(),log=[];let clock=Date.UTC(2026,9,23,3);
 const actor=p=>{const partnerId=PARTNERS[p.email];if(!partnerId)throw Error('access_denied');return {issuer:config.issuer,subject:p.subject,partnerId,loginEmail:p.email};};
 const own=(a,t)=>{const thread=threads.get(t);if(!thread||thread.partner!==a.partnerId)throw Error('not_found');return thread;};
 const item=t=>({id:t.id,title:t.title,model:t.model,status:t.status,createdAt:t.createdAt,lastMessageAt:t.lastMessageAt,messageCount:t.messageCount});
 const msg=m=>({id:m.id,seq:m.seq,role:m.role,text:m.text,status:m.claimed?'pending':m.status,...(m.model?{model:m.model}:{}),createdAt:'2026-10-23T03:00:00.000Z'});
 const store={log,threadMap:threads,fail:null,
  async modelsDefault(p){const a=actor(p);return [...threads.values()].filter(t=>t.partner===a.partnerId).at(-1)?.model??null;},
  async threads(p,{status,before,limit}){const a=actor(p);log.push(['threads',status,before,limit]);
   return [...threads.values()].filter(t=>t.partner===a.partnerId&&t.status===status&&(!before||t.sortAt<before)).sort((x,y)=>y.sortAt.localeCompare(x.sortAt)).slice(0,limit+1).map(t=>({...item(t),sortAt:t.sortAt}));},
  async createThread(p,input){const a=actor(p);const existing=threads.get(input.id);
   if(existing){if(existing.partner!==a.partnerId)throw Object.assign(Error('not_found'),{code:'42501'});return {created:false,item:item(existing)};}
   clock+=1000;const t={id:input.id,partner:a.partnerId,title:input.title??'New chat',model:input.model,status:'active',createdAt:new Date(clock).toISOString(),lastMessageAt:null,messageCount:0,sortAt:new Date(clock).toISOString().replace('Z','000Z')};
   threads.set(t.id,t);messages.set(t.id,[]);return {created:true,item:item(t)};},
  // V154 (R182): a deleted thread answers a repeated delete unchanged and not_found to every other patch and read;
  // failUpdate stands for the two SQL refusals of a delete.
  async updateThread(p,tid,patch){const t=own(actor(p),tid);if(store.failUpdate)throw store.failUpdate;
   if(t.status==='deleted'){if(patch.status!=='deleted')throw Error('not_found');return item(t);}
   Object.assign(t,patch);return item(t);},
  async thread(p,tid){const t=own(actor(p),tid);if(t.status==='deleted')throw Error('not_found');return item(t);},
  async messages(p,tid,{before,limit}){own(actor(p),tid);return messages.get(tid).filter(m=>!before||m.seq<before).toReversed().slice(0,limit+1).map(msg);},
  async message(p,tid,mid){own(actor(p),tid);const list=messages.get(tid),u=list.find(m=>m.id===mid&&m.role==='user');if(!u)throw Error('not_found');
   const a=list.find(m=>m.seq===u.seq+1);return {user:msg(u),assistant:a?msg(a):null};},
  async begin(p,tid,{id:mid,text,model}){
   if(store.fail)throw store.fail;
   const a=actor(p),t=own(a,tid),list=messages.get(tid);
   const existing=list.find(m=>m.id===mid);
   if(existing){const answer=list.find(m=>m.seq===existing.seq+1);if(answer)return {actor:a,value:{state:'completed',user:msg(existing),assistant:msg(answer)}};}
   if(list.some(m=>m.claimed))throw Object.assign(Error('turn_in_progress'),{code:'55006'});
   if(model)t.model=model;
   log.push(['begin',mid]);
   const u={id:mid,seq:list.length+1,role:'user',text,status:'ok',claimed:true,detached:false};list.push(u);t.messageCount++;
   return {actor:a,value:{state:'claimed',message:{id:mid,seq:u.seq,createdAt:'2026-10-23T03:00:00.000Z'},thread:{id:tid,model:t.model,title:t.title,messageCount:t.messageCount},partnerLanguage:'English',history:null,seed:[]}};},
  async presence(p,tid,mid,state){
   const a=actor(p);own(a,tid);log.push(['presence',mid,state]);
   const list=messages.get(tid),u=list.find(m=>m.id===mid);if(!u)throw Object.assign(Error('not_found'),{code:'42501'});
   if(u.role!=='user')return {state:'idle'};
   if(list.some(m=>m.seq===u.seq+1))return {state:'completed'};
   if(!u.claimed)return {state:'idle'};
   u.detached=state==='hidden';return {state:'claimed',detached:u.detached};},
  async complete(p,mid,assistant,history,toolCalls,notify=null){
   const a=actor(p);log.push(['complete',mid,assistant,history,toolCalls,notify]);
   if(store.completeFail){const failure=store.completeFail;store.completeFail=null;throw failure;}
   const t=[...threads.values()].find(x=>messages.get(x.id).some(m=>m.id===mid));own(a,t.id);
   const list=messages.get(t.id),u=list.find(m=>m.id===mid);u.claimed=false;
   const row={id:id(900+list.length),seq:u.seq+1,role:'assistant',text:assistant.text,status:assistant.status,model:assistant.model};list.push(row);t.messageCount++;
   if(notify&&u.detached)log.push(['notify',notify.thread,mid,assistant.status==='ok'?'ok':'failed'],['wake',mid]);
   return {message:{...msg(row),usage:{promptTokens:assistant.promptTokens},tools:toolCalls.length?[{name:toolCalls[0].name,count:toolCalls.length}]:undefined,...(assistant.errorCode?{errorCode:assistant.errorCode}:{})},detached:u.detached};},
 };
 return store;
}

async function server({script=[],store=memoryStore(),pingMs=15000,delay=0,cfg=config,commandFetch,now,transport:custom}={}){
 const revocation=[];
 const verifyPrincipal=async(authorization,options)=>{revocation.push(options?.checkRevoked!==false);
  // 'token-a' in the header; the beacon's body token is JWT-shaped ('jwt.a.sig').
  const m=/^Bearer (?:token-(\w+)|jwt\.(\w+)\.sig)$/.exec(authorization??'');if(!m)return {ok:false,status:401,code:'sign_in_required'};
  const who=m[1]??m[2];
  if(who==='expired')return {ok:false,status:401,code:'session_invalid'};
  return {ok:true,subject:'sub-'+who,email:`${who}@example.invalid`};};
 const transport=custom??createVertexTransport({projectId:'clever-oasis-508610-n7',location:'global',getToken:async()=>'t',sleep:async()=>{},
  fetch:async()=>{await new Promise(r=>setTimeout(r,delay));const next=script.shift();if(!next)throw Error('script exhausted');return next instanceof Response?next:sse(next);}});
 const readProvider={catalogue:async()=>({manifestSha256:'m',resources:[]}),query:async()=>({rows:[{'Row ID':'C1','Amount Remaining':'1000.00'}]})};
 const createTools=(actor,writes=null)=>createChatTools({readProvider,sqlTool:{query:async()=>({columns:['due'],rows:[{due:'1000.00'}],row_count:1,complete:true}),payoff:async()=>({})},actor,writes});
 const logs=[];
 const handler=createChatHandler({config:cfg,verifyPrincipal,store,createTools,transport,log:r=>logs.push(r),pingMs,commandFetch,sleep:async()=>{},...(now?{now}:{})});
 const srv=http.createServer(handler);await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${srv.address().port}`;
 const call=(path,{method='GET',token='a',body,headers={},raw,signal}={})=>fetch(base+path,{method,signal,headers:{...(token?{Authorization:'Bearer token-'+token}:{}),...(body!==undefined||raw!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:raw??(body===undefined?undefined:JSON.stringify(body))});
 /** The hidden beacon: text/plain JSON with the ID token, no Authorization (a CORS simple request). */
 const beacon=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
 return {call,beacon,store,logs,revocation,close:()=>new Promise(r=>srv.close(r))};
}
/** Parses an SSE body into [name, data] pairs and counts ping comments. */
async function events(response){
 const text=await response.text();const out=[];let pings=0;
 for(const block of text.split('\n\n').filter(Boolean)){
  if(block.startsWith(': ping')){pings++;continue;}
  const [eventLine,dataLine]=block.split('\n');out.push([eventLine.slice(7),JSON.parse(dataLine.slice(6))]);
 }
 return {list:out,names:out.map(([n])=>n),pings};
}
const T1=id(1),M1=id(11),M2=id(12);
const sql={functionCall:{name:'sql_query',id:'q1',args:{sql:'SELECT 1'}}};

test('health, authentication, membership and CORS',async t=>{
 const s=await server();t.after(s.close);
 assert.deepEqual(await (await s.call('/health',{token:null})).json(),{ok:true,release:'dev',commit:'unknown'});
 let r=await s.call('/api/chat/models',{token:null});assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:'unauthorized',code:'sign_in_required'});
 r=await s.call('/api/chat/models',{token:'expired'});assert.equal(r.status,401);assert.equal((await r.json()).code,'session_invalid');
 r=await s.call('/api/chat/models',{token:'stranger'});assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'access_denied'});
 r=await s.call('/api/chat/threads',{method:'OPTIONS',token:null,headers:{Origin:ORIGIN,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type,accept,x-mw-wake-deadline'}});
 assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);assert.equal(r.headers.get('access-control-allow-methods'),'GET, POST, PATCH');
 r=await s.call('/api/chat/threads',{method:'OPTIONS',token:null,headers:{Origin:'https://evil.example','Access-Control-Request-Method':'POST'}});assert.equal(r.status,403);
 r=await s.call('/api/chat/threads',{method:'OPTIONS',token:null,headers:{Origin:ORIGIN,'Access-Control-Request-Method':'DELETE'}});assert.equal(r.status,403);
 r=await s.call('/api/chat/models',{headers:{Origin:'https://evil.example'}});assert.equal(r.status,403);
 assert.equal((await s.call('/api/chat/nothing')).status,404);assert.equal((await s.call('/api/chat/models',{method:'POST',body:{}})).status,404);
 r=await s.call('/api/chat/models',{headers:{'X-MW-Wake-Deadline':'soon'}});assert.equal(r.status,400);
 r=await s.call('/api/chat/models',{headers:{'X-MW-Wake-Deadline':String(Date.now()+250000)}});assert.equal(r.status,200);
});

test('models: the allowlist with the unavailable reason; the last chosen model is the default',async t=>{
 const s=await server();t.after(s.close);
 let body=await (await s.call('/api/chat/models')).json();
 assert.deepEqual(body,{version:1,default:'gemini-4-argon',models:[{id:'gemini-4-argon',label:'Gemini 4 Argon',available:true},{id:'gemini-3.8-flash',label:'Gemini 3.8 Flash',available:true},
  {id:'gemini-3.5-flash',label:'Gemini 3.5 Flash',available:false,reason:'pending live check'}]});
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-3.8-flash'}});
 body=await (await s.call('/api/chat/models')).json();assert.equal(body.default,'gemini-3.8-flash');
});

test('R182 thread delete: PATCH {status:"deleted"} alone answers 200, a repeat 200, with another key 400, the two refusals 409, then the thread is gone',async t=>{
 const store=memoryStore(),s=await server({store});t.after(s.close);
 const path=`/api/chat/threads/${T1}`,del=(options={})=>s.call(path,{method:'PATCH',body:{status:'deleted'},...options});
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon',title:'To delete'}});
 for(const body of [{status:'deleted',title:'x'},{status:'deleted',model:'gemini-4-argon'},{status:'gone'},{status:'deleted',extra:1}])
  assert.equal((await s.call(path,{method:'PATCH',body})).status,400,JSON.stringify(body));
 assert.notEqual((await s.call(path,{method:'DELETE'})).status,200,'no HTTP DELETE');assert.equal((await (await s.call(path)).json()).item.status,'active');
 assert.equal((await del({token:'b'})).status,404);
 // The SQL refusals (SQLSTATE 55006 with their message) keep their own codes.
 for(const code of ['turn_in_progress','proposal_executing']){
  store.failUpdate=Object.assign(Error(code),{code:'55006'});
  const r=await del();assert.equal(r.status,409,code);assert.deepEqual(await r.json(),{error:code});
 }
 store.failUpdate=null;
 assert.equal((await (await s.call(path)).json()).item.status,'active','a refused delete leaves the thread');
 let r=await del();assert.equal(r.status,200);const first=await r.json();assert.deepEqual([first.item.id,first.item.status,first.item.title],[T1,'deleted','To delete']);
 r=await del();assert.equal(r.status,200);assert.deepEqual(await r.json(),first,'a repeat is answered unchanged');
 assert.equal((await s.call(path)).status,404);
 for(const body of [{title:'Back'},{status:'active'},{status:'archived'}])assert.equal((await s.call(path,{method:'PATCH',body})).status,404,JSON.stringify(body));
 for(const status of ['active','archived'])assert.deepEqual((await (await s.call('/api/chat/threads?status='+status)).json()).items,[],status);
 assert.equal((await s.call('/api/chat/threads?status=deleted')).status,400);
});
test('threads: idempotent create, validation, other Partner 404, PATCH, list paging, revocation on writes only',async t=>{
 const s=await server();t.after(s.close);
 let r=await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});assert.equal(r.status,201);assert.equal((await r.json()).item.title,'New chat');
 r=await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});assert.equal(r.status,200);
 r=await s.call('/api/chat/threads',{method:'POST',token:'b',body:{id:T1,model:'gemini-4-argon'}});assert.equal(r.status,404);assert.deepEqual(await r.json(),{error:'not_found'});
 for(const body of [{id:'not-a-uuid',model:'gemini-4-argon'},{id:'ABCDEF01-0000-4000-8000-000000000000',model:'gemini-4-argon'},{id:id(2),model:'gemini-4-argon',title:'a\nb'},{id:id(2),model:'gemini-4-argon',extra:1},[]])
  assert.equal((await s.call('/api/chat/threads',{method:'POST',body})).status,400,JSON.stringify(body));
 r=await s.call('/api/chat/threads',{method:'POST',body:{id:id(2),model:'gemini-3.5-flash'}});assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'model_unavailable'});
 assert.equal((await s.call('/api/chat/threads',{method:'POST',raw:'{bad'})).status,400);
 assert.equal((await s.call('/api/chat/threads',{method:'POST',body:{id:id(2),model:'gemini-4-argon',title:'x'.repeat(BODY_LIMIT)}})).status,400);
 for(let n=3;n<6;n++)await s.call('/api/chat/threads',{method:'POST',body:{id:id(n),model:'gemini-4-argon',title:'Thread '+n}});
 r=await s.call(`/api/chat/threads/${id(3)}`,{method:'PATCH',body:{title:'Renamed',status:'archived'}});assert.deepEqual([(await r.json()).item.title],['Renamed']);
 assert.equal((await s.call(`/api/chat/threads/${id(3)}`,{method:'PATCH',token:'b',body:{title:'x'}})).status,404);
 assert.equal((await s.call(`/api/chat/threads/${id(3)}`,{method:'PATCH',body:{}})).status,400);
 assert.equal((await s.call(`/api/chat/threads/${id(3)}`,{method:'PATCH',body:{model:'gemini-3.5-flash'}})).status,400);
 const page=await (await s.call('/api/chat/threads?limit=2')).json();
 assert.deepEqual(page.items.map(x=>x.id),[id(5),id(4)]);assert.equal('sortAt' in page.items[0],false);assert.ok(page.nextCursor);
 const next=await (await s.call('/api/chat/threads?limit=2&before='+page.nextCursor)).json();
 assert.deepEqual([next.items.map(x=>x.id),next.nextCursor],[[T1],null]);
 assert.deepEqual((await (await s.call('/api/chat/threads?status=archived')).json()).items.map(x=>x.id),[id(3)]);
 for(const q of ['?status=deleted','?limit=0','?limit=51','?before=x','?other=1','?limit=1&limit=2'])assert.equal((await s.call('/api/chat/threads'+q)).status,400,q);
 s.revocation.length=0;await s.call('/api/chat/threads');await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 assert.deepEqual(s.revocation,[false,true]);
});

test('a turn streams accepted, round, tool, round, delta, message, done and journals the turn',async t=>{
 const s=await server({script:[[chunk([sql],{finishReason:'STOP',usage:USAGE})],reply('Due now: ฿1,000')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const r=await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'What is due today?'},headers:{Accept:'text/event-stream',Origin:ORIGIN}});
 assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/^text\/event-stream/);
 assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-accel-buffering'),'no');assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);
 const {list,names}=await events(r);
 assert.deepEqual(names,['accepted','round','tool','tool','round','delta','delta','message','done']);
 assert.deepEqual(list[0][1],{messageId:M1,seq:1,model:'gemini-4-argon'});
 assert.deepEqual(list[3][1],{callId:'q1',name:'sql_query',state:'ok',ms:list[3][1].ms,summary:'1 rows'});
 assert.deepEqual([list[7][1].role,list[7][1].status,list[7][1].text,list[7][1].seq],['assistant','ok','Due now: ฿1,000',2]);
 const [,messageId,assistant,history,toolCalls]=s.store.log.find(x=>x[0]==='complete');
 assert.equal(messageId,M1);
 assert.deepEqual(Object.keys(assistant).sort(),['attempts','cachedTokens','errorCode','latencyMs','model','outputTokens','promptTokens','rounds','status','text','thinkingLevel','thoughtsTokens']);
 assert.deepEqual([assistant.status,assistant.rounds,assistant.attempts,assistant.promptTokens,assistant.errorCode,assistant.thinkingLevel],['ok',2,2,200,null,'MEDIUM']);
 assert.deepEqual([history.epoch,history.seq,history.messages.length],[0,0,4]);
 assert.deepEqual(toolCalls.map(c=>[c.callId,c.round,c.name]),[['q1',1,'sql_query']]);
 // Outcome read and idempotent re-POST after completion.
 const outcome=await (await s.call(`/api/chat/threads/${T1}/messages/${M1}`)).json();
 assert.deepEqual([outcome.user.status,outcome.assistant.seq],['ok',2]);
 const again=await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'What is due today?'},headers:{Accept:'text/event-stream'}});
 assert.equal(again.status,200);assert.match(again.headers.get('content-type'),/json/);assert.deepEqual((await again.json()).assistant.seq,2);
 assert.equal((await s.call(`/api/chat/threads/${T1}/messages/${M1}`,{token:'b'})).status,404);
 const page=await (await s.call(`/api/chat/threads/${T1}/messages?limit=1`)).json();
 assert.deepEqual([page.items.map(m=>m.seq),page.nextCursor],[[2],'2']);
 const older=await (await s.call(`/api/chat/threads/${T1}/messages?before=2`)).json();assert.deepEqual([older.items.map(m=>m.seq),older.nextCursor],[[1],null]);
 assert.ok(s.logs.some(l=>l.event==='chat_turn'&&l.ok&&l.rounds===2&&!('text' in l)));
});

test('retract tool_round, pings while waiting, ?stream=0, a failed turn and a model override',async t=>{
 const s=await server({pingMs:20,delay:60,script:[[chunk([{text:'Let me'}]),chunk([sql],{finishReason:'STOP',usage:USAGE})],reply('Hello'),
  new Response('{}',{status:404}),reply('Plain')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const streamed=await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Hi'},headers:{Accept:'text/event-stream'}}));
 assert.deepEqual(streamed.names.slice(0,4),['accepted','round','delta','retract']);
 assert.deepEqual(streamed.list[3][1],{reason:'tool_round',attempt:0});assert.ok(streamed.pings>=1);
 // A failed turn: error event, the failed row with the canned text and the fixed code, done last.
 const failed=await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M2,text:'Again'},headers:{Accept:'text/event-stream'}}));
 assert.deepEqual(failed.names,['accepted','round','error','done']);assert.deepEqual(failed.list[2][1],{code:'MODEL_UNAVAILABLE'});
 const complete=s.store.log.filter(x=>x[0]==='complete').at(-1);
 assert.deepEqual([complete[2].status,complete[2].errorCode,complete[2].text,complete[3]],['failed','MODEL_UNAVAILABLE','I could not complete this request. Check the app before asking again.',null]);
 // ?stream=0 answers one JSON {user, assistant}; a model override applies to the thread.
 const r=await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:id(13),text:'Plain',model:'gemini-3.8-flash'}});
 const body=await r.json();assert.equal(r.status,200);assert.deepEqual([body.user.id,body.assistant.text,body.assistant.model],[id(13),'Plain','gemini-3.8-flash']);
 assert.equal(s.store.threadMap.get(T1).model,'gemini-3.8-flash');
});

test('a commit that fails (not a late completion) stores a failed INTERNAL reply so the thread is not held',async t=>{
 const s=await server({script:[reply('Hello'),reply('Again'),reply('Late')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 // A history row over the CHECK limit (23514): the first commit fails, one release commits a failed row, no history, no tool rows.
 s.store.completeFail=Object.assign(Error('check_violation'),{code:'23514'});
 const first=await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Hi'},headers:{Accept:'text/event-stream'}}));
 assert.deepEqual(first.names.slice(-2),['error','done']);assert.deepEqual(first.list.at(-2)[1],{code:'INTERNAL'});
 const [failedCommit,released]=s.store.log.filter(x=>x[0]==='complete').slice(-2);
 assert.equal(failedCommit[1],M1);assert.deepEqual([released[1],released[2].status,released[2].errorCode,released[3],released[4]],[M1,'failed','INTERNAL',null,[]]);
 assert.ok(s.logs.some(x=>x.event==='chat_turn_released'&&x.messageId===M1));
 // The thread is free again: the next message is claimed and answered.
 const next=await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M2,text:'Again'},headers:{Accept:'text/event-stream'}}));
 assert.ok(next.names.includes('message'));
 // A late completion (23505) is not released: another claim owns the turn.
 const before=s.store.log.filter(x=>x[0]==='complete').length;
 s.store.completeFail=Object.assign(Error('unique_violation'),{code:'23505'});
 await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:id(14),text:'Late'},headers:{Accept:'text/event-stream'}}));
 assert.equal(s.store.log.filter(x=>x[0]==='complete').length,before+1);
});

/** Waits (bounded) until the store log holds an entry. */
async function until(store,predicate){
 const deadline=Date.now()+5000;while(!store.log.some(predicate)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 assert.ok(store.log.some(predicate),'store log entry not reached');
}

test('batch 2c: only a stream whose device reported leaving records the reply event; attached and ?stream=0 never do',async t=>{
 const s=await server({delay:150,script:[reply('Hello'),reply('Gone'),reply('Back'),reply('Plain')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const presence=mid=>`/api/chat/threads/${T1}/messages/${mid}/presence`;
 // Attached: the stream runs to its end.
 await events(await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Hi'},headers:{Accept:'text/event-stream'}}));
 // Left: the hidden beacon marks the turn; the stream is read to its end (Cloud Run never reports the client's close).
 const left=s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M2,text:'Again'},headers:{Accept:'text/event-stream'}});
 await until(s.store,x=>x[0]==='begin'&&x[1]===M2);
 assert.equal((await s.beacon(presence(M2),{token:'jwt.a.sig',state:'hidden'})).status,204);
 const gone=await events(await left);assert.ok(gone.names.includes('message'));
 assert.equal('detached' in gone.list.find(([n])=>n==='message')[1],false);
 // Left and came back before the reply: visible clears the mark.
 const back=s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:id(16),text:'Back'},headers:{Accept:'text/event-stream'}});
 await until(s.store,x=>x[0]==='begin'&&x[1]===id(16));
 assert.equal((await s.beacon(presence(id(16)),{token:'jwt.a.sig',state:'hidden'})).status,204);
 assert.equal((await s.call(presence(id(16)),{method:'POST',body:{state:'visible'}})).status,204);
 await events(await back);
 // ?stream=0 never notifies, even when marked.
 const plainTurn=s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:id(15),text:'Plain'}});
 await until(s.store,x=>x[0]==='begin'&&x[1]===id(15));
 assert.equal((await s.beacon(presence(id(15)),{token:'jwt.a.sig',state:'hidden'})).status,204);
 assert.equal((await plainTurn).status,200);
 const completes=s.store.log.filter(x=>x[0]==='complete');
 assert.deepEqual(Object.fromEntries(completes.map(x=>[x[1],x[5]])),{[M1]:{thread:T1},[M2]:{thread:T1},[id(16)]:{thread:T1},[id(15)]:null});
 // The reply event and then the wake, for the left stream only.
 assert.deepEqual(s.store.log.filter(x=>x[0]==='notify'||x[0]==='wake'),[['notify',T1,M2,'ok'],['wake',M2]]);
 assert.deepEqual(s.logs.filter(l=>l.event==='chat_turn_attachment').map(l=>[l.messageId,l.stream,l.detached]),[[M1,true,false],[M2,true,true],[id(16),true,false],[id(15),false,true]]);
 // The connection-close rule is gone (it never fired behind Cloud Run).
 assert.doesNotMatch(readFileSync(new URL('../../services/chat/handler.mjs',import.meta.url),'utf8'),/attached\s*\(|res\.on\('close'/);
});

test('batch 2c: presence accepts the JSON and the beacon form, validates, scopes per Partner and needs no preflight',async t=>{
 const s=await server({delay:150,script:[reply('Hello')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const path=`/api/chat/threads/${T1}/messages/${M1}/presence`;
 const turn=s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Hi'},headers:{Accept:'text/event-stream'}});
 await until(s.store,x=>x[0]==='begin'&&x[1]===M1);
 s.revocation.length=0;
 // The beacon form: a simple request (no OPTIONS first), the CORS origin header, an empty 204.
 let r=await s.beacon(path,{token:'jwt.a.sig',state:'hidden'},{Origin:ORIGIN});
 assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);assert.equal(await r.text(),'');
 r=await s.beacon(path,{state:'hidden',token:'jwt.a.sig'},{'Content-Type':'text/plain'});assert.equal(r.status,204);
 // The JSON form with Authorization.
 r=await s.call(path,{method:'POST',body:{state:'visible'},headers:{Origin:ORIGIN}});assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);
 assert.deepEqual(s.revocation,[false,false,false]);
 assert.deepEqual(s.store.log.filter(x=>x[0]==='presence').map(x=>x[2]),['hidden','hidden','visible']);
 assert.deepEqual(s.logs.filter(l=>l.event==='chat_turn_presence').map(l=>[l.state,l.form,l.result,l.detached]),[['hidden','beacon','claimed',true],['hidden','beacon','claimed',true],['visible','json','claimed',false]]);
 // Bad state, malformed or oversized bodies, mixed forms and other content types: 400 before any identity check.
 for(const [body,headers] of [[{token:'jwt.a.sig',state:'away'}],[{token:'jwt.a.sig'}],[{token:'jwt.a.sig',state:'hidden',extra:1}],['{bad'],['[]'],
  [{token:'not a token',state:'hidden'}],[{token:7,state:'hidden'}],[{token:'jwt.a.sig',state:'hidden'},{Authorization:'Bearer token-a'}],
  [{token:'jwt.a.sig',state:'hidden'},{'Content-Type':'application/x-www-form-urlencoded'}],[{token:'jwt.'+'a'.repeat(PRESENCE_LIMIT)+'.sig',state:'hidden'}]])
  assert.equal((await s.beacon(path,body,headers)).status,400,JSON.stringify([body,headers]));
 for(const body of [{state:'away'},{state:'visible',token:'jwt.a.sig'},{}])assert.equal((await s.call(path,{method:'POST',body})).status,400,JSON.stringify(body));
 assert.equal((await s.call(`/api/chat/threads/${T1}/messages/${M1}/presence?x=1`,{method:'POST',body:{state:'visible'}})).status,400);
 // Identity: a bad token 401; another Partner, an unknown message or thread 404; GET is no route.
 assert.equal((await s.beacon(path,{token:'jwt.expired.sig',state:'hidden'})).status,401);
 assert.equal((await s.call(path,{method:'POST',token:null,body:{state:'visible'}})).status,401);
 assert.equal((await s.beacon(path,{token:'jwt.b.sig',state:'hidden'})).status,404);
 assert.equal((await s.call(`/api/chat/threads/${T1}/messages/${M2}/presence`,{method:'POST',body:{state:'hidden'}})).status,404);
 assert.equal((await s.call(`/api/chat/threads/${id(98)}/messages/${M1}/presence`,{method:'POST',body:{state:'hidden'}})).status,404);
 assert.equal((await s.call(path)).status,404);
 // The JSON form's preflight is granted like any POST.
 r=await s.call(path,{method:'OPTIONS',token:null,headers:{Origin:ORIGIN,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}});assert.equal(r.status,204);
 await events(await turn);
 // After the reply the mark changes nothing.
 r=await s.beacon(path,{token:'jwt.a.sig',state:'hidden'});assert.equal(r.status,204);
 assert.equal(s.logs.filter(l=>l.event==='chat_turn_presence').at(-1).result,'completed');
});

test('batch 2: GET one thread returns the caller\'s own record; another Partner gets 404, a bad id 400',async t=>{
 const s=await server();t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const own=await s.call(`/api/chat/threads/${T1}`);assert.equal(own.status,200);assert.deepEqual(Object.keys((await own.json()).item).sort(),['createdAt','id','lastMessageAt','messageCount','model','status','title']);
 assert.equal((await s.call(`/api/chat/threads/${T1}`,{token:'b'})).status,404);
 assert.equal((await s.call('/api/chat/threads/00000000-0000-1000-8000-000000000000')).status,400);
});

test('a re-POST of a finished message returns its outcome without applying a model override',async t=>{
 const s=await server({script:[reply('Hello')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Hi'}});
 const again=await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Hi',model:'gemini-3.8-flash'}});
 assert.equal(again.status,200);assert.equal((await again.json()).assistant.text,'Hello');assert.equal(s.store.threadMap.get(T1).model,'gemini-4-argon');
});

test('message validation, 404, 409 and 503',async t=>{
 const s=await server();t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const post=(body,token='a')=>s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',token,body});
 for(const body of [{id:M1,text:''},{id:M1,text:'x'.repeat(4001)},{id:M1,text:'bad\u0001'},{id:M1,text:'bad\r\n'},{id:'x',text:'ok'},{id:M1,text:'ok',extra:1},{id:M1,text:'\ud800'}])
  assert.equal((await post(body)).status,400,JSON.stringify(body));
 assert.equal((await post({id:M1,text:'ok',model:'gemini-3.5-flash'})).status,400);
 assert.equal((await post({id:M1,text:'ok\n\tindented'})).status!==400,true);
 assert.equal((await s.call(`/api/chat/threads/${T1}/messages?stream=1`,{method:'POST',body:{id:M2,text:'x'}})).status,400);
 assert.equal((await post({id:M2,text:'x'},'b')).status,404);
 s.store.fail=Object.assign(Error('turn_in_progress'),{code:'55006'});
 let r=await post({id:M2,text:'x'});assert.equal(r.status,409);assert.deepEqual(await r.json(),{error:'turn_in_progress'});
 s.store.fail=Object.assign(Error('thread_full'),{code:'54000'});
 r=await post({id:M2,text:'x'});assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'invalid_request',detail:'thread_full'});
 s.store.fail=Object.assign(Error('connection refused'),{code:'ECONNREFUSED'});
 r=await post({id:M2,text:'x'});assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'unavailable'});
 assert.equal((await s.call(`/api/chat/threads/${id(99)}/messages`)).status,404);
 assert.equal((await s.call(`/api/chat/threads/${T1}/messages?before=0`)).status,400);
});

// R106: chat write proposals (D1, D5, D7, D9). PA is an AI Reviewer with 'command'; PB is not a reviewer; the
// reviewer c (PC) lacks 'command'. The command service is a fake fetch with the screens' answer shapes.
const COMMAND_URL='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app';
const writeConfig=loadBusinessConfig(chatEnv('dev',{CHAT_COMMAND_URL:COMMAND_URL}));
const jwt=who=>({Authorization:`Bearer jwt.${who}.sig`});
const WRITERS={'a@example.invalid':{reviewer:true,command:true},'b@example.invalid':{reviewer:false,command:true},'c@example.invalid':{reviewer:true,command:false}};
/** memoryStore plus the V118 proposal RPC rules (one per turn, superseding, exactly-once claim, settle); reply rows
 * carry the turn's proposal as pwa_chat_message_json_v1 does. */
function proposalStore(){
 const base=memoryStore(),proposals=new Map();
 PARTNERS['c@example.invalid']='PC';
 const {begin,complete,message}=base;
 const own=(p,thread)=>{const t=base.threadMap.get(thread);if(!t||t.partner!==PARTNERS[p.email])throw Error('not_found');return t;};
 const view=x=>({id:x.id,threadId:x.threadId,messageId:x.messageId,kind:x.kind,operation:x.operation,state:x.state==='pending'&&x.expiresAt<=new Date().toISOString()?'expired':x.state,card:x.card,
  expiresAt:x.expiresAt,createdAt:x.createdAt,settledAt:x.settledAt,outcome:x.outcome?{code:x.outcome.code??null}:null,record:x.record,claimedAt:x.claimedAt,attempts:x.attempts});
 const api=x=>{const {claimedAt:_c,attempts:_a,...rest}=view(x);return rest;};
 const supersede=thread=>{let n=0;for(const x of proposals.values())if(x.threadId===thread&&x.state==='pending'){x.state='cancelled';x.settledAt=new Date().toISOString();n++;}return n;};
 const of=messageId=>[...proposals.values()].filter(y=>y.messageId===messageId).sort((x,y)=>(x.card.group?.index??0)-(y.card.group?.index??0)).map(api);
 return Object.assign(base,{proposals,
  writer:async p=>WRITERS[p.email]??{reviewer:false,command:false},
  async begin(p,thread,input,{writes=false}={}){
   const begun=await begin(p,thread,input);
   if(writes&&begun.value.state==='claimed'){base.log.push(['superseded',supersede(thread)]);}
   const w=WRITERS[p.email]??{reviewer:false,command:false};
   return {...begun,writer:writes?{allowed:w.reviewer&&w.command,...w}:null,recent:writes&&w.reviewer&&w.command?[...proposals.values()].filter(x=>x.threadId===thread).map(api):null};},
  async complete(p,mid,...rest){const value=await complete(p,mid,...rest);return {...value,message:{...value.message,proposals:of(mid)}};},
  async message(p,thread,mid){const value=await message(p,thread,mid);return value.assistant?{...value,assistant:{...value.assistant,proposals:of(mid)}}:value;},
  /** V119: {group:[line, ...]} -> the lines, inserted together. */
  async createProposal(p,thread,input){own(p,thread);if(!WRITERS[p.email]?.reviewer)throw Object.assign(Error('reviewer_required'),{code:'42501'});
   const lines=input.group;
   if([...proposals.values()].some(x=>x.messageId===lines[0].messageId))throw Object.assign(Error('one_proposal_per_turn'),{code:'23505'});
   supersede(thread);const now=new Date();
   return lines.map(line=>{const x={...line,threadId:thread,state:'pending',createdAt:now.toISOString(),expiresAt:new Date(now.getTime()+900000).toISOString(),settledAt:null,outcome:null,record:null,claimedAt:null,attempts:0};
    proposals.set(x.id,x);base.log.push(['proposal',x.id,line.messageId]);return view(x);});},
  async group(p,thread,ids){own(p,thread);return ids.map(id=>{const x=proposals.get(id);if(!x||x.threadId!==thread)throw Error('not_found');return view(x);});},
  async cancelGroup(p,thread,ids){const out=[];for(const id of ids)out.push(await this.cancelProposal(p,thread,id));return out;},
  async proposal(p,thread,id){own(p,thread);const x=proposals.get(id);if(!x||x.threadId!==thread)throw Error('not_found');return view(x);},
  async claimProposal(p,thread,id){own(p,thread);const x=proposals.get(id);if(!x||x.threadId!==thread)throw Error('not_found');
   if(x.state==='pending'&&x.expiresAt<=new Date().toISOString()){x.state='expired';x.settledAt=new Date().toISOString();return {claimed:false,proposal:view(x)};}
   if(x.state==='pending'){x.state='executing';x.attempts++;x.claimedAt=new Date().toISOString();return {claimed:true,proposal:view(x),command:x.command};}
   if(x.state==='executing'&&Date.now()-Date.parse(x.claimedAt)<180000)throw Object.assign(Error('proposal_executing'),{code:'55006'});
   return {claimed:false,proposal:view(x)};},
  async settleProposal(p,thread,id,settlement){own(p,thread);const x=proposals.get(id);
   if(['executing','unknown'].includes(x.state)){x.state=settlement.state;x.outcome=settlement.outcome;x.record=settlement.record;x.settledAt=['done','failed'].includes(settlement.state)?new Date().toISOString():null;}return view(x);},
  async cancelProposal(p,thread,id){own(p,thread);const x=proposals.get(id);if(!x||x.threadId!==thread)throw Error('not_found');if(x.state==='pending'){x.state='cancelled';x.settledAt=new Date().toISOString();}return view(x);},
 });
}
/** The fake command service: account labels, then the operation journal (unresolved until the POST records it). */
function commandService({post=()=>({status:200,data:{kind:'recorded',originalOutcome:{status:'applied',code:null,result:{id:'x'},recordedAt:'2026-10-30T03:00:00.000Z'}}})}={}){
 const calls=[],journal=new Map();
 const fetch=async(url,init)=>{
  const path=url.slice(COMMAND_URL.length);calls.push({path,method:init.method,authorization:init.headers.Authorization,origin:init.headers.Origin});
  const reply=(status,data)=>new Response(JSON.stringify(data),{status});
  if(path==='/api/borrower-options')return reply(200,{referrers:[],accounts:[{id:'CA1',label:'Cash box'}]});
  const status=/^\/api\/operations\/([0-9a-f-]{36})$/.exec(path);
  if(status)return reply(200,journal.get(status[1])??{kind:'unresolved'});
  if(path==='/api/operations'&&init.method==='POST'){const body=JSON.parse(init.body);const answer=await post(body);if(answer.data?.kind==='recorded')journal.set(body.requestId,answer.data);return reply(answer.status,answer.data);}
  return reply(404,{ok:false,code:'not_found'});
 };
 return {calls,journal,fetch};
}
const expense=amount=>({operation:'expense.create',target_id:'',inputs:JSON.stringify({expenseDate:'2026-10-30',category:'Transportation / ค่าเดินทาง',amount:String(amount),paidByAccountId:'CA1'})});
const proposeMany=changes=>({functionCall:{name:'propose_action',id:'w1',args:{changes}}});
const propose=proposeMany([expense(150)]);
const proposalPath=(thread,pid,suffix='')=>`/api/chat/threads/${thread}/proposals/${pid}${suffix}`;

test('R106: without CHAT_COMMAND_URL the proposal routes do not exist and no write tool is declared',async t=>{
 const s=await server({script:[reply('I can only read records for you; use the app screens.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 for(const [path,method] of [[proposalPath(T1,id(50)),'GET'],[proposalPath(T1,id(50),'/confirm'),'POST'],[proposalPath(T1,id(50),'/cancel'),'POST']])
  assert.equal((await s.call(path,{method,body:method==='POST'?{}:undefined})).status,404,path);
});

test('R106: a reviewer turn proposes one write; the proposal event precedes the message; ?stream=0 carries it',async t=>{
 const svc=commandService();
 const s=await server({cfg:writeConfig,store:proposalStore(),commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('The card is ready; confirm it on the card.'),
  [chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Prepared again on the card.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const r=await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Record a 150 baht transport expense from the cash box today'},headers:{Accept:'text/event-stream',...jwt('a')}});
 const {list,names}=await events(r);
 assert.deepEqual(names,['accepted','round','tool','proposal','tool','round','delta','delta','message','done']);
 const proposal=list.find(([n])=>n==='proposal')[1].proposals[0];
 assert.deepEqual([proposal.state,proposal.operation,proposal.kind,proposal.messageId],['pending','expense.create','operation',M1]);
 assert.equal('command' in proposal||'attempts' in proposal||'claimedAt' in proposal,false,'never the raw command or internals');
 assert.equal(proposal.card.values.find(v=>v.field==='paidByAccountId').display,'Cash box');
 assert.deepEqual(list.find(([n])=>n==='message')[1].proposals.map(p=>p.id),[proposal.id]);assert.deepEqual(proposal.card.group,{id:proposal.id,index:0,count:1,ids:[proposal.id]});
 // The reads went to the command service with the Partner's own token and no Origin; nothing was written.
 assert.ok(svc.calls.length>0&&svc.calls.every(c=>c.authorization==='Bearer jwt.a.sig'&&c.origin===undefined&&c.method==='GET'));
 // The opening request of a writer turn carries recent_actions (D10); the stored command is the exact canonical JSON.
 const stored=s.store.proposals.get(proposal.id);assert.equal(JSON.parse(stored.command).requestId,proposal.id);
 // ?stream=0: the reply carries its proposal; the new message superseded the first one.
 const plain=await (await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M2,text:'Record it again'},headers:jwt('a')})).json();
 assert.equal(plain.assistant.proposals[0].state,'pending');assert.notEqual(plain.assistant.proposals[0].id,proposal.id);
 assert.equal(s.store.proposals.get(proposal.id).state,'cancelled');
 assert.ok(s.logs.some(l=>l.event==='chat_proposal_created'&&!('card' in l)));
});

test('R106: routes refuse a non-reviewer (403 reviewer_required), a reviewer without command (403 command_required), another Partner (404)',async t=>{
 const svc=commandService();
 const store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Record a 150 baht transport expense'},headers:jwt('a')});
 const [pid]=store.proposals.keys();
 for(const [who,status,error] of [['b',403,'reviewer_required'],['c',403,'command_required']])
  for(const [suffix,method] of [['','GET'],['/confirm','POST'],['/cancel','POST']]){
   const r=await s.call(proposalPath(T1,pid,suffix),{method,body:method==='POST'?{}:undefined,headers:jwt(who)});
   assert.deepEqual([r.status,(await r.json()).error],[status,error],who+suffix);
  }
 // Another Partner who may write (b made a writer for this check) gets 404 for a's thread.
 WRITERS['b@example.invalid']={reviewer:true,command:true};
 try{assert.equal((await s.call(proposalPath(T1,pid),{headers:jwt('b')})).status,404);}finally{WRITERS['b@example.invalid']={reviewer:false,command:true};}
 assert.equal((await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{x:1},headers:jwt('a')})).status,400);
 assert.equal((await s.call(proposalPath(T1,pid)+'?x=1',{headers:jwt('a')})).status,400);
 assert.equal((await s.call(proposalPath(T1,pid,'/confirm'),{headers:jwt('a')})).status,404);
 // CWR-05: a non-reviewer's turn has propose_action only, answering the fixed refusal with no command-service read.
 const before=svc.calls.length;
 const s2=await server({cfg:writeConfig,store:proposalStore(),commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('I can only read records for you; use the app screens.')]});t.after(s2.close);
 await s2.call('/api/chat/threads',{method:'POST',token:'b',body:{id:T1,model:'gemini-4-argon'}});
 const out=await (await s2.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Record an expense'},headers:jwt('b')})).json();
 assert.deepEqual(out.assistant.proposals,[]);assert.equal(svc.calls.length,before);
 const call=s2.store.log.find(x=>x[0]==='complete')[4][0];assert.deepEqual([call.name,call.error,JSON.parse(call.result).code],['propose_action',null,'REVIEWER_REQUIRED']);
 assert.equal(s2.store.proposals.size,0);
});

test('R106: confirm executes once through the command service; a repeat answers the stored outcome; cancel; busy and unknown',async t=>{
 let posts=0;
 const svc=commandService({post:()=>{posts++;return {status:200,data:{kind:'recorded',originalOutcome:{status:'applied',code:null,result:{id:'x'},recordedAt:'2026-10-30T03:00:00.000Z'}}};}});
 const store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.'),[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Record a 150 baht transport expense'},headers:jwt('a')});
 const [pid]=store.proposals.keys();
 let r=await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')});
 let item=(await r.json()).item.lines[0];
 assert.equal(r.status,200);assert.deepEqual([item.state,item.record?.type,item.outcome],['done','expense',{code:null}]);assert.equal(posts,1);
 const post=svc.calls.find(c=>c.method==='POST');assert.deepEqual([post.path,post.authorization,post.origin],['/api/operations','Bearer jwt.a.sig',undefined]);
 item=(await (await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0];assert.equal(item.state,'done');assert.equal(posts,1);
 assert.equal((await (await s.call(proposalPath(T1,pid),{headers:jwt('a')})).json()).item.lines[0].state,'done');
 // A second proposal: cancelled, then a confirm answers cancelled without any POST.
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M2,text:'Another 150 baht expense'},headers:jwt('a')});
 const second=[...store.proposals.keys()][1];
 assert.equal((await (await s.call(proposalPath(T1,second,'/cancel'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0].state,'cancelled');
 assert.equal((await (await s.call(proposalPath(T1,second,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0].state,'cancelled');assert.equal(posts,1);
 // Executing elsewhere: 409 proposal_executing.
 store.proposals.get(second).state='executing';store.proposals.get(second).claimedAt=new Date().toISOString();
 r=await s.call(proposalPath(T1,second,'/confirm'),{method:'POST',body:{},headers:jwt('a')});assert.deepEqual([r.status,(await r.json()).error],[409,'proposal_executing']);
 // Expired: the claim records it.
 store.proposals.get(second).state='pending';store.proposals.get(second).expiresAt=new Date(Date.now()-1000).toISOString();
 assert.equal((await (await s.call(proposalPath(T1,second,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0].state,'expired');
});

test('R106: a lost answer is unknown and the GET reconciles it from the journal; busy fails command_busy; rejection codes pass through',async t=>{
 let mode='lost';
 const svc=commandService({post:body=>{
  if(mode==='lost'){svc.journal.set(body.requestId,{kind:'recorded',originalOutcome:{status:'applied',code:null,result:{id:'x'},recordedAt:'2026-10-30T03:00:00.000Z'}});return {status:503,data:{ok:false,code:'operation_outcome_unknown'}};}
  if(mode==='busy')return {status:409,data:{ok:false,code:'command_busy'}};
  return {status:200,data:{kind:'recorded',originalOutcome:{status:'rejected',code:'source_conflict'}}};}});
 const store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[1,2,3].flatMap(()=>[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')])});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const next=async n=>{await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:id(60+n),text:'Record a 150 baht transport expense'},headers:jwt('a')});return [...store.proposals.keys()].at(-1);};
 let pid=await next(1);
 let item=(await (await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0];
 assert.deepEqual([item.state,item.outcome],['unknown',{code:'outcome_unknown'}]);
 // A second Confirm on the unknown proposal reconciles from the journal: no second POST.
 const before=svc.calls.filter(c=>c.method==='POST').length;
 item=(await (await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0];assert.equal(item.state,'done');
 assert.equal(svc.calls.filter(c=>c.method==='POST').length,before);
 item=(await (await s.call(proposalPath(T1,pid),{headers:jwt('a')})).json()).item.lines[0];assert.equal(item.state,'done');
 mode='busy';pid=await next(2);
 item=(await (await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0];
 assert.deepEqual([item.state,item.outcome],['failed',{code:'command_busy'}]);assert.equal(svc.calls.filter(c=>c.method==='POST').length,1+3);
 mode='rejected';pid=await next(3);
 item=(await (await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item.lines[0];
 assert.deepEqual([item.state,item.outcome],['failed',{code:'source_conflict'}]);
});

test('R106: an expired session on Confirm (401) is refused before the claim: nothing is claimed or posted, the card may stay pending',async t=>{
 const svc=commandService();
 const store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Record a 150 baht transport expense'},headers:jwt('a')});
 const [pid]=store.proposals.keys(),calls=svc.calls.length;
 const r=await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body:{},headers:{Authorization:'Bearer jwt.expired.sig'}});
 assert.equal(r.status,401);assert.equal(store.proposals.get(pid).state,'pending');assert.equal(store.proposals.get(pid).attempts,0);assert.equal(svc.calls.length,calls);
});

// R106 D12: "One card, Confirm all". Oum's six loans each have one charge to edit (synthetic). The fake command
// service keeps a journal per request id; per charge it may record a rejection, lose the answer, or advance a clock.
const VER='a'.repeat(64);
function groupService({behaviour={},onPost=()=>{}}={}){
 const calls=[],journal=new Map();
 const reply=(status,data)=>new Response(JSON.stringify(data),{status});
 const fetch=async(url,init)=>{
  const path=url.slice(COMMAND_URL.length);calls.push({path,method:init.method});
  const charge=/^\/api\/charge-records\/(C\d)$/.exec(path);
  if(charge)return reply(200,{item:{id:charge[1],loanId:'L'+charge[1].slice(1),chargeDate:'2026-10-29',principalDue:'0.00',interestDue:'100.00',lateChargeDue:'0.00',notes:'Carry-forward note',borrowerId:'B-OUM',borrowerName:'Oum',borrowerDescription:null,version:VER}});
  if(path==='/api/borrower-options')return reply(200,{referrers:[],accounts:[]});
  const status=/^\/api\/operations\/([0-9a-f-]{36})$/.exec(path);
  if(status)return reply(200,journal.get(status[1])??{kind:'unresolved'});
  if(path==='/api/operations'&&init.method==='POST'){
   const body=JSON.parse(init.body);onPost(body);
   const mode=behaviour[body.targetId];
   const recorded={kind:'recorded',originalOutcome:mode==='conflict'?{status:'rejected',code:'source_conflict'}:{status:'applied',code:null,result:{id:body.targetId},recordedAt:'2026-10-30T03:00:00.000Z'}};
   journal.set(body.requestId,recorded);
   return mode==='lost'?reply(503,{ok:false,code:'operation_outcome_unknown'}):reply(200,recorded);
  }
  return reply(404,{ok:false,code:'not_found'});
 };
 return {calls,journal,fetch,posts:()=>calls.filter(c=>c.method==='POST'&&c.path==='/api/operations').length};
}
const sixChanges=[1,2,3,4,5,6].map(n=>({operation:'charge.update',target_id:`C${n}`,inputs:JSON.stringify({interestDue:'150'})}));
async function groupTurn({behaviour,now,onPost}={}){
 const svc=groupService({behaviour,onPost}),store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,now,script:[[chunk([proposeMany(sixChanges)],{finishReason:'STOP',usage:USAGE})],reply('One card with the six edits is ready.')]});
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const out=await (await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Raise the interest of the 29-Oct charge on each of Oum\'s six loans to 150'},headers:jwt('a')})).json();
 return {svc,store,s,out,head:out.assistant.proposals[0].id};
}
const confirmGroup=(s,head,headers={})=>s.call(proposalPath(T1,head,'/confirm'),{method:'POST',body:{},headers:{...jwt('a'),...headers}});

test('D12: six charge edits: one card; Confirm all streams line events in order then group and done; six commands and six journal rows',async t=>{
 const {svc,s,out,head}=await groupTurn();t.after(s.close);
 assert.equal(out.assistant.proposals.length,6);assert.deepEqual(out.assistant.proposals.map(p=>p.card.group.index),[0,1,2,3,4,5]);
 assert.ok(out.assistant.proposals.every(p=>p.card.group.id===head&&p.state==='pending'));
 const {names,list}=await events(await confirmGroup(s,head,{Accept:'text/event-stream'}));
 assert.deepEqual(names,['line','line','line','line','line','line','group','done']);
 assert.deepEqual(list.slice(0,6).map(([,d])=>[d.index,d.state,d.record?.id]),[[0,'done','C1'],[1,'done','C2'],[2,'done','C3'],[3,'done','C4'],[4,'done','C5'],[5,'done','C6']]);
 assert.equal(list[6][1].state,'done');assert.equal(list[6][1].group.lines.length,6);
 assert.equal(svc.posts(),6);assert.equal(svc.journal.size,6);
 // A repeat confirm of the finished group answers the same outcome without any POST.
 const again=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual([again.state,again.lines.map(l=>l.state)],['done',Array(6).fill('done')]);assert.equal(svc.posts(),6);
 // A non-head id is refused.
 const r=await confirmGroup(s,out.assistant.proposals[2].id);assert.deepEqual([r.status,(await r.json()).detail],[400,'not_head']);
});

test('D12: a mid-group source_conflict fails its line while the rest still run',async t=>{
 const {svc,s,head}=await groupTurn({behaviour:{C3:'conflict'}});t.after(s.close);
 const group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','done','failed','done','done','done']);
 assert.deepEqual(group.lines[2].outcome,{code:'source_conflict'});assert.equal(group.state,'partial');assert.equal(svc.posts(),6);
});

test('D12: an unknown line mid-group: the others run, the group is unknown, a GET reconciles it from the journal without a POST',async t=>{
 const {svc,s,head}=await groupTurn({behaviour:{C2:'lost'}});t.after(s.close);
 let group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','unknown','done','done','done','done']);assert.equal(group.state,'unknown');assert.equal(svc.posts(),6);
 // Confirm again: the unknown line is reconciled only (recorded wins), never posted again.
 group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual([group.state,group.lines[1].state,svc.posts()],['done','done',6]);
 group=(await (await s.call(proposalPath(T1,head),{headers:jwt('a')})).json()).item;assert.equal(group.state,'done');
});

test('D12: the 270 s deadline (GROUP_DEADLINE_MS) leaves the remaining lines pending; a second confirm runs only those; a concurrent confirm gets 409',async t=>{
 let offset=0;const clock=()=>Date.now()+offset;
 const {svc,store,s,head}=await groupTurn({now:clock,onPost:()=>{offset+=135000;}});t.after(s.close);
 let group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','done','pending','pending','pending','pending']);assert.equal(group.state,'partial','pending lines left: not done');assert.equal(svc.posts(),2);
 // Another confirm while a line of the group runs: 409, nothing posted.
 const third=[...store.proposals.values()].find(x=>x.card.group.index===2);
 third.state='executing';third.claimedAt=new Date(clock()).toISOString();
 const busy=await confirmGroup(s,head);assert.deepEqual([busy.status,(await busy.json()).error],[409,'proposal_executing']);assert.equal(svc.posts(),2);
 third.state='pending';third.claimedAt=null;
 offset=0;
 group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','done','done','done','pending','pending']);assert.equal(svc.posts(),4);
 offset=0;group=(await (await confirmGroup(s,head)).json()).item;
 assert.deepEqual([group.state,svc.posts()],['done',6]);assert.equal(svc.journal.size,6);
});

test('D12: cancel on the head cancels every pending line and leaves settled lines',async t=>{
 let offset=0;
 const {svc,s,head}=await groupTurn({now:()=>Date.now()+offset,onPost:()=>{offset+=270000;}});t.after(s.close);
 let group=(await (await confirmGroup(s,head)).json()).item;assert.deepEqual(group.lines.map(l=>l.state),['done','pending','pending','pending','pending','pending']);
 group=(await (await s.call(proposalPath(T1,head,'/cancel'),{method:'POST',body:{},headers:jwt('a')})).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','cancelled','cancelled','cancelled','cancelled','cancelled']);assert.equal(svc.posts(),1);
});

// D12 chunks (owner, 10 November 2026): a long proposal arrives in calls with more:true; the group is stored once.
const proposeChunk=(changes,more,id)=>({functionCall:{name:'propose_action',id,args:more===undefined?{changes}:{changes,more}}});
const chunkTurn=async calls=>{
 const svc=groupService(),store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[...calls.map(call=>[chunk([call],{finishReason:'STOP',usage:USAGE})]),reply('Done.')]});
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const r=await s.call(`/api/chat/threads/${T1}/messages`,{method:'POST',body:{id:M1,text:'Raise the interest of the six charges to 150'},headers:{Accept:'text/event-stream',...jwt('a')}});
 return {s,store,...await events(r)};
};
test('D12 chunks: two more:true calls and the final call make one group, stored and announced once',async t=>{
 const {s,store,list,names}=await chunkTurn([proposeChunk(sixChanges.slice(0,2),true,'w1'),proposeChunk(sixChanges.slice(2,4),true,'w2'),proposeChunk(sixChanges.slice(4),undefined,'w3')]);t.after(s.close);
 assert.equal(names.filter(n=>n==='proposal').length,1);
 const proposals=list.find(([n])=>n==='proposal')[1].proposals;
 assert.deepEqual(proposals.map(p=>[p.card.target.id,p.card.group.index,p.card.group.count]),[1,2,3,4,5,6].map((n,i)=>[`C${n}`,i,6]));
 assert.equal(store.proposals.size,6);assert.ok(proposals.every(p=>p.messageId===M1&&p.card.group.id===proposals[0].id));
 assert.equal(s.logs.filter(l=>l.event==='chat_proposal_created').length,1);
});
test('D12 chunks: 101 changes across calls are refused at the final call and nothing is stored',async t=>{
 const many=Array.from({length:95},()=>sixChanges[0]);
 const {s,store,names,list}=await chunkTurn([proposeChunk(sixChanges,true,'w1'),proposeChunk(many,false,'w2')]);t.after(s.close);
 assert.deepEqual(list.filter(([n,d])=>n==='tool'&&d.state!=='running').map(([,d])=>d.state),['ok','error']);
 assert.equal(names.includes('proposal'),false);assert.equal(store.proposals.size,0);
 assert.equal(s.logs.some(l=>l.event==='chat_proposal_created'),false);
});
test('D12 chunks: a failed final call stores nothing and holds nothing; a later final call makes its own group',async t=>{
 const {s,store,list,names}=await chunkTurn([proposeChunk(sixChanges.slice(0,2),true,'w1'),proposeChunk(sixChanges.slice(1,2),undefined,'w2'),proposeChunk(sixChanges.slice(2,3),undefined,'w3')]);t.after(s.close);
 const tools=list.filter(([n,d])=>n==='tool'&&d.state!=='running').map(([,d])=>d.state);
 assert.deepEqual(tools,['ok','error','ok'],'DUPLICATE_TARGET:3 across the chunks');
 assert.equal(names.filter(n=>n==='proposal').length,1);
 const proposals=list.find(([n])=>n==='proposal')[1].proposals;
 assert.deepEqual(proposals.map(p=>[p.card.target.id,p.card.group.count]),[['C3',1]]);assert.equal(store.proposals.size,1);
});
test('D12 chunks (Chase repro 1): a final call refused for its arguments empties the held lines; resending every change makes one group',async t=>{
 const {s,store,list,names}=await chunkTurn([proposeChunk(sixChanges.slice(0,2),true,'w1'),proposeChunk([],undefined,'w2'),proposeChunk(sixChanges.slice(0,3),undefined,'w3')]);t.after(s.close);
 assert.deepEqual(list.filter(([n,d])=>n==='tool'&&d.state!=='running').map(([,d])=>d.state),['ok','error','ok'],'NO_CHANGES, then no DUPLICATE_TARGET on the resend');
 assert.equal(names.filter(n=>n==='proposal').length,1);
 assert.deepEqual(list.find(([n])=>n==='proposal')[1].proposals.map(p=>[p.card.target.id,p.card.group.count]),[['C1',3],['C2',3],['C3',3]]);assert.equal(store.proposals.size,3);
});
test('D12 chunks (Chase repro 2): a failed more:true chunk empties the earlier chunks too; resending every change makes one group',async t=>{
 const missing={operation:'charge.update',target_id:'X1',inputs:JSON.stringify({interestDue:'150'})};
 const {s,store,list,names}=await chunkTurn([proposeChunk(sixChanges.slice(0,2),true,'w1'),proposeChunk([missing],true,'w2'),proposeChunk(sixChanges.slice(0,3),undefined,'w3')]);t.after(s.close);
 assert.deepEqual(list.filter(([n,d])=>n==='tool'&&d.state!=='running').map(([,d])=>d.state),['ok','error','ok']);
 assert.equal(names.filter(n=>n==='proposal').length,1);
 assert.deepEqual(list.find(([n])=>n==='proposal')[1].proposals.map(p=>[p.card.target.id,p.card.group.count]),[['C1',3],['C2',3],['C3',3]]);assert.equal(store.proposals.size,3);
});
test('R139: Confirm all carries a charge line\'s version forward after a loan.update on its loan, reading the charge with the Partner\'s own token',async t=>{
 let loanVersion=1;const calls=[],journal=new Map(),hex=n=>n.toString(16).padStart(64,'0');
 const loan={id:'L1',borrowerId:'B-OUM',loanDate:'2026-10-01',principal:'10000.00',transferFee:null,disbursingAccountId:'CA1',type:'ดอกเบี้ยรายวัน',dueDate:null,dailyPayment:null,
  fixedInterest:null,currentDailyInterest:'100.00',paymentInterval:1,arrangement:null,autoChargeEnabled:true,scheduleAnchor:null,borrowerDisplayName:'Oum'};
 const charge=()=>({id:'C1',loanId:'L1',chargeDate:'2026-10-29',principalDue:'0.00',interestDue:'100.00',lateChargeDue:'0.00',notes:null,borrowerId:'B-OUM',borrowerName:'Oum',borrowerDescription:null,version:hex(loanVersion*10+1)});
 const fetch=async(url,init)=>{
  const path=url.slice(COMMAND_URL.length);calls.push({path,method:init.method,authorization:init.headers.Authorization});
  const reply=(status,data)=>new Response(JSON.stringify(data),{status});
  if(path==='/api/loan-records/L1')return reply(200,{item:{...loan,version:hex(loanVersion*10)}});
  if(path==='/api/charge-records/C1')return reply(200,{item:charge()});
  if(path==='/api/borrower-options')return reply(200,{referrers:[],accounts:[{id:'CA1',label:'Cash box'}]});
  const status=/^\/api\/operations\/([0-9a-f-]{36})$/.exec(path);if(status)return reply(200,journal.get(status[1])??{kind:'unresolved'});
  if(path==='/api/operations'&&init.method==='POST'){
   const body=JSON.parse(init.body),current=body.operation==='loan.update'?hex(loanVersion*10):charge().version;
   const ok=body.expectedVersion===current;if(ok)loanVersion++;
   const recorded={kind:'recorded',originalOutcome:ok?{status:'applied',code:null,result:{id:body.targetId},recordedAt:'2026-11-10T03:00:00.000Z'}:{status:'rejected',code:'source_conflict'}};
   journal.set(body.requestId,recorded);return reply(200,recorded);
  }
  return reply(404,{ok:false,code:'not_found'});
 };
 const changes=[{operation:'loan.update',target_id:'L1',inputs:JSON.stringify({autoChargeEnabled:false})},{operation:'charge.update',target_id:'C1',inputs:JSON.stringify({interestDue:'150'})}];
 const s=await server({cfg:writeConfig,store:proposalStore(),commandFetch:fetch,script:[[chunk([proposeMany(changes)],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 const out=await (await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Stop automatic charges on L1 and set the charge to 150'},headers:jwt('a')})).json();
 const head=out.assistant.proposals[0].id,before=calls.length;
 const group=(await (await s.call(proposalPath(T1,head,'/confirm'),{method:'POST',body:{},headers:jwt('a')})).json()).item;
 assert.deepEqual(group.lines.map(l=>l.state),['done','done']);
 const run=calls.slice(before),posts=run.filter(c=>c.method==='POST');
 assert.deepEqual(posts.length,2);
 const reads=run.filter(c=>c.method==='GET'&&c.path==='/api/charge-records/C1');
 assert.equal(reads.length,3,'the Confirm start, before the loan.update and after it');assert.ok(reads.every(c=>c.authorization==='Bearer jwt.a.sig'));
 assert.ok(run.indexOf(reads[2])>run.indexOf(posts[0])&&run.indexOf(reads[2])<run.indexOf(posts[1]));
 assert.ok(run.filter(c=>c.method==='GET'&&!c.path.startsWith('/api/operations/')).every(c=>c.path==='/api/charge-records/C1'),'no other record read');
 const log=s.logs.find(l=>l.event==='chat_proposal_repinned');
 assert.deepEqual([log.operation,log.from,log.to],['charge.update',hex(11),hex(21)],'pinned at the proposal, carried from the loan.update');
});
test('D12: the derived group state: done only when every line is done; partial when some are; failed when none is',async()=>{
 const {groupState}=await import('../../services/chat/proposals.mjs');
 const of=(...states)=>groupState(states.map(state=>({state})));
 assert.equal(of('done','done'),'done');
 for(const rest of ['pending','expired','failed','cancelled'])assert.equal(of('done',rest),'partial',rest);
 assert.equal(of('failed','pending'),'failed');assert.equal(of('failed','failed'),'failed');
 assert.equal(of('done','unknown','pending'),'unknown');assert.equal(of('done','executing'),'executing');
 assert.equal(of('pending','pending'),'pending');assert.equal(of('expired','expired'),'expired');assert.equal(of('expired','cancelled'),'cancelled');
});

// R108: the chat lists one Claude model (R233: Claude Opus 5.6). A thread still on a Gemini model is refused a turn (MODEL_UNAVAILABLE, as
// before) unless the turn carries a listed model: the PWA sends the default, the claim applies it to the thread and the
// turn runs on Claude. A Gemini body model is refused up front.
test('R108: a Gemini thread runs its turn on Claude when the body carries the listed model; without it MODEL_UNAVAILABLE',async t=>{
 const relayUrl='http://10.148.0.2:8791/v1/chat/messages',claude='claude-opus-5-6';
 const cfg=loadBusinessConfig(chatEnv('dev',{CHAT_MODELS_JSON:JSON.stringify({...MODELS,default:claude,models:[{id:claude,label:'Claude Opus 5.6',available:true}]}),CHAT_RELAY_URL:relayUrl}));
 const anthropic=text=>[{type:'message_start',message:{id:'msg_1',type:'message',role:'assistant',content:[],usage:{input_tokens:5,output_tokens:1}}},
  {type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text}},{type:'content_block_stop',index:0},
  {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:3}},{type:'message_stop'}];
 const relayed=[];
 const transport={claude:createRelayTransport({url:relayUrl,mintToken:async()=>'aaa.bbb.ccc',sleep:async()=>{},fetch:async(_url,init)=>{relayed.push(JSON.parse(init.body).model);
  return new Response(anthropic('On Claude').map(e=>`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),{status:200,headers:{'content-type':'text/event-stream'}});}})};
 const s=await server({cfg,transport});t.after(s.close);
 await s.store.createThread({email:'a@example.invalid',subject:'sub-a'},{id:T1,model:'gemini-4-argon'});
 // No body model: the thread's Gemini model is no longer listed; the turn fails MODEL_UNAVAILABLE (unchanged).
 let body=await (await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Hi'}})).json();
 assert.deepEqual([body.assistant.status,body.assistant.model],['failed','gemini-4-argon']);
 assert.equal(s.store.log.filter(x=>x[0]==='complete').at(-1)[2].errorCode,'MODEL_UNAVAILABLE');assert.equal(relayed.length,0);
 // A Gemini body model is refused before any claim.
 const refused=await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M2,text:'Hi',model:'gemini-4-argon'}});
 assert.equal(refused.status,400);assert.deepEqual(await refused.json(),{error:'model_unavailable'});
 // The listed model in the body: claimed, applied to the thread, answered on Claude through the relay.
 body=await (await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M2,text:'Hi again',model:claude}})).json();
 assert.deepEqual([body.assistant.status,body.assistant.model,body.assistant.text],['ok',claude,'On Claude']);
 assert.deepEqual(relayed,[claude]);assert.equal(s.store.threadMap.get(T1).model,claude);
});

test('R112: Confirm of a remainder card needs one offered purpose before any claim; a purpose on another card is refused',async t=>{
 const svc=commandService();const store=proposalStore();
 const s=await server({cfg:writeConfig,store,commandFetch:svc.fetch,script:[[chunk([propose],{finishReason:'STOP',usage:USAGE})],reply('Card ready.')]});t.after(s.close);
 await s.call('/api/chat/threads',{method:'POST',body:{id:T1,model:'gemini-4-argon'}});
 await s.call(`/api/chat/threads/${T1}/messages?stream=0`,{method:'POST',body:{id:M1,text:'Record a 150 baht transport expense'},headers:jwt('a')});
 const [plain]=store.proposals.keys();
 // A purpose for a card without remainder choices: 400, nothing claimed.
 let r=await s.call(proposalPath(T1,plain,'/confirm'),{method:'POST',body:{purpose:{forward:true,principal:[]}},headers:jwt('a')});
 assert.equal(r.status,400);assert.equal(store.proposals.get(plain).state,'pending');
 // A remainder card (as payment-plan.mjs builds it), placed beside it in the thread.
 const pid=id(77),options={remainder:'300',dueAmount:'700',businessDate:'2026-10-30',forward:{from:'2026-10-31',paidThrough:'2026-10-31',rows:[]},principal:[{loanId:'L1',loanDisplayKey:null,amount:'300',dailyBefore:'100',dailyAfter:'90',outstandingBefore:'10000',outstandingAfter:'9700'}],split:true};
 const x=store.proposals.get(plain);
 store.proposals.set(pid,{...x,id:pid,kind:'payment',operation:'payment.record',command:JSON.stringify({requestId:pid,purposeRequired:true,draft:{}}),card:{...x.card,group:undefined,purposeOptions:options},state:'pending',attempts:0});
 for(const [body,detail] of [[{},'purpose_required'],[{purpose:{forward:false,principal:[{loanId:'L1',amount:'1'}]}},'purpose_not_offered'],[{purpose:{forward:true,principal:[{loanId:'L9',amount:'1'}]}},'purpose_not_offered']]){
  r=await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body,headers:jwt('a')});
  assert.deepEqual([r.status,(await r.json()).detail],[400,detail],JSON.stringify(body));
  assert.equal(store.proposals.get(pid).state,'pending');assert.equal(store.proposals.get(pid).attempts,0);
 }
 for(const body of [{purpose:'forward'},{purpose:{forward:true,principal:[]},extra:1}])assert.equal((await s.call(proposalPath(T1,pid,'/confirm'),{method:'POST',body,headers:jwt('a')})).status,400);
 assert.equal((await s.call(proposalPath(T1,pid,'/cancel'),{method:'POST',body:{purpose:{forward:true,principal:[]}},headers:jwt('a')})).status,400,'Cancel carries nothing');
 assert.equal(svc.calls.filter(c=>c.method==='POST').length,0,'nothing sent');
});
