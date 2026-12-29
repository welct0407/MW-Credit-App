// R242: Muse's job reports (services/muse/report.mjs and the /internal/muse/reports route in handoff.mjs): the body contract,
// the metric fields, the single Cloud Monitoring call and its answers. Synthetic values only; no network and no database.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import test from 'node:test';
import {createMuseHandoffHandler} from '../../services/muse/handoff.mjs';
import {MUSE_FAIL_CODES,MUSE_METRIC_TYPE,MUSE_REPORT_JOBS,MUSE_REPORT_MAX_BYTES,MUSE_SKIP_CODES,MUSE_TIME_SERIES_URL,createMuseReportWriter,museTimeSeries,readMuseReport} from '../../services/muse/report.mjs';

const NOW=Date.parse('2026-12-23T06:00:00Z'),END=Date.parse('2026-12-23T05:59:30Z')/1000;
const REPORT={job:'payment_ack',runId:'ack-20261223.1:a_b',startedAt:'2026-12-23T12:59:00+07:00',finishedAt:'2026-12-23T12:59:30+07:00',result:'ok',mode:'live'};
const daily=(phase,over={})=>({...REPORT,job:'daily_amount',phase,...over});
const fields=(body,now=NOW)=>Object.fromEntries(readMuseReport(body,now).fields);

test('R242 report fields: state, times, running totals by code; absent keys are not written',()=>{
 assert.deepEqual(fields(REPORT),{state:1,duration_seconds:30,reported_at:END,last_ok_at:END});
 const today={sent:12,unconfirmed:0,unknownOrigin:1,awaitingApproval:2,oldestAwaitingSeconds:90,held:3,unreached:0,triggersWaiting:0,oldestTriggerSeconds:0,fallbacks:1,fastPath:11,ackMedianSeconds:41,ackMaxSeconds:300,
  skipped:{ALREADY_PAID:2,ROUTINE:5,NO_PHOTO:0},failed:{HTTP_5XX:1,RATE_LIMITED_429:2}};
 assert.deepEqual(fields({...REPORT,today,connected:false,lastSendError:'RATE_LIMITED_429'}),{state:1,duration_seconds:30,reported_at:END,last_ok_at:END,sent:12,unconfirmed:0,unknown_origin:1,awaiting_approval:2,
  oldest_awaiting_seconds:90,held:3,unreached:0,triggers_waiting:0,oldest_trigger_seconds:0,fallbacks:1,fast_path:11,ack_median_seconds:41,ack_max_seconds:300,
  skipped:7,'skipped:ALREADY_PAID':2,'skipped:ROUTINE':5,failed:3,'failed:RATE_LIMITED_429':2,'failed:HTTP_5XX':1,connected:0,'last_send_error:RATE_LIMITED_429':1});
 // Empty is known to be zero; null (unknown) is not written.
 assert.deepEqual(fields({...REPORT,today:{failed:{}},connected:null,lastSendError:null}),{state:1,duration_seconds:30,reported_at:END,last_ok_at:END,failed:0});
 assert.equal(fields({...REPORT,connected:true}).connected,1);
});
test('R244 report send calls: the rolling 24-hour count per account; unknown (null or absent) is not written, never zero',()=>{
 const base=fields(REPORT);
 assert.deepEqual(fields({...REPORT,sendCalls24h:{ack:8,daily:0}}),{...base,'send_calls_24h:ack':8,'send_calls_24h:daily':0});
 assert.deepEqual(fields({...REPORT,sendCalls24h:{daily:31}}),{...base,'send_calls_24h:daily':31});
 for(const sendCalls24h of [undefined,null,{},{ack:null,daily:null}])assert.deepEqual(fields({...REPORT,sendCalls24h}),base);
 assert.equal(fields({...daily('main'),sendCalls24h:{ack:3}})['send_calls_24h:ack'],3);
 for(const sendCalls24h of [8,'8',[],[8],{owner:1},{ack:-1},{ack:1.5},{ack:'8'},{ack:true},{ack:2**53}])assert.throws(()=>readMuseReport({...REPORT,sendCalls24h},NOW),/invalid_muse_report/,JSON.stringify(sendCalls24h));
});
test('R247 report other messages: beside the send calls, never added to them; the same rules for each count',()=>{
 const base=fields(REPORT);
 assert.deepEqual(fields({...REPORT,sendCalls24h:{ack:7,daily:13},otherMessages24h:{ack:0,daily:8}}),
  {...base,'send_calls_24h:ack':7,'send_calls_24h:daily':13,'other_messages_24h:ack':0,'other_messages_24h:daily':8});
 for(const otherMessages24h of [undefined,null,{},{ack:null,daily:null}])assert.deepEqual(fields({...REPORT,otherMessages24h}),base);
 for(const otherMessages24h of [8,'8',[],{owner:1},{ack:-1},{daily:1.5},{daily:'8'}])assert.throws(()=>readMuseReport({...REPORT,otherMessages24h},NOW),/invalid_muse_report/,JSON.stringify(otherMessages24h));
});
test('R242 report state: failed and running are no success; a mode that is not live replaces only ok',()=>{
 for(const [result,mode,state,ok] of [['ok','live',1,true],['partial','live',2,true],['failed','live',0,false],['skipped','live',3,true],['running','live',4,false],
  ['ok','draft',3,true],['ok','dry_run',3,true],['partial','dry_run',2,true],['failed','draft',0,false],['running','draft',4,false]]){
  const value=fields({...REPORT,result,mode});assert.deepEqual([value.state,'last_ok_at' in value],[state,ok],result+' '+mode);
 }
});
test('R242 daily amounts: main start and end, final end; follow-ups add no time',()=>{
 const start=END-30,times=body=>{const {main_started_at,main_done_at,final_done_at}=fields(body);return [main_started_at,main_done_at,final_done_at];};
 assert.deepEqual(times(daily('main',{result:'running'})),[start,undefined,undefined]);assert.deepEqual(times(daily('main',{result:'failed'})),[start,undefined,undefined]);
 for(const result of ['ok','partial','skipped']){assert.deepEqual(times(daily('main',{result})),[start,END,undefined]);assert.deepEqual(times(daily('final',{result})),[undefined,undefined,END]);}
 assert.deepEqual(times(daily('final',{result:'failed'})),[undefined,undefined,undefined]);assert.deepEqual(times(daily('followup')),[undefined,undefined,undefined]);
});
test('R242 report body: exactly the contract, the fixed code lists and safe non-negative integers; anything else is refused',()=>{
 assert.equal(MUSE_REPORT_JOBS.length,10);assert.equal(MUSE_SKIP_CODES.length,10);assert.equal(MUSE_FAIL_CODES.length,19);
 for(const job of MUSE_REPORT_JOBS)assert.equal(readMuseReport(job==='daily_amount'?daily('main'):{...REPORT,job},NOW).job,job);
 const without=key=>Object.fromEntries(Object.entries(REPORT).filter(([name])=>name!==key));
 for(const bad of [null,[],'x',{},...Object.keys(REPORT).map(without),{...REPORT,extra:1},{...REPORT,job:'other'},{...REPORT,runId:''},{...REPORT,runId:'x'.repeat(81)},{...REPORT,runId:'a b'},{...REPORT,runId:7},
  {...REPORT,result:'done'},{...REPORT,mode:'test'},{...REPORT,phase:'main'},{...REPORT,phase:null},daily(undefined),daily('other'),
  {...REPORT,startedAt:'2026-12-23T12:59:31+07:00'},{...REPORT,startedAt:'2026-12-23T12:59:00'},{...REPORT,startedAt:'2026-12-23'},{...REPORT,startedAt:1766469540000},{...REPORT,startedAt:'2026-02-30T00:00:00Z'},{...REPORT,startedAt:'2026-12-23T25:00:00Z'},
  {...REPORT,connected:'true'},{...REPORT,connected:1},{...REPORT,lastSendError:'NOPE'},{...REPORT,lastSendError:'MESSAGES_OFF'},{...REPORT,lastSendError:''},
  {...REPORT,today:null},{...REPORT,today:[]},{...REPORT,today:{other:1}},{...REPORT,today:{sent:-1}},{...REPORT,today:{sent:1.5}},{...REPORT,today:{sent:'1'}},{...REPORT,today:{sent:null}},{...REPORT,today:{sent:2**53}},
  {...REPORT,today:{skipped:3}},{...REPORT,today:{skipped:{HTTP_400:1}}},{...REPORT,today:{failed:{ROUTINE:1}}},{...REPORT,today:{failed:{HTTP_400:-1}}},{...REPORT,today:{failed:{HTTP_400:Number.MAX_SAFE_INTEGER,OTHER:1}}},JSON.parse('{"__proto__":{}}')])
  assert.throws(()=>readMuseReport(bad,NOW),/invalid_muse_report/,JSON.stringify(bad));
 // finishedAt: from 24 hours ago to 60 seconds ahead.
 const end=ms=>({...REPORT,startedAt:'2026-12-22T00:00:00Z',finishedAt:new Date(ms).toISOString()});
 for(const ms of [NOW-86400000,NOW+60000])assert.equal(readMuseReport(end(ms),NOW).finishedAt,ms);
 for(const ms of [NOW-86400001,NOW+60001])assert.throws(()=>readMuseReport(end(ms),NOW),/invalid_muse_report/);
});
test('R242 report write: one timeSeries call of INT64 gauges at finishedAt; stored, superseded, or a failure',async()=>{
 const report=readMuseReport({...REPORT,today:{sent:3}},NOW),calls=[];
 const writer=answer=>createMuseReportWriter({environment:'prod',accessToken:async()=>'synthetic',fetch:async(url,options)=>{calls.push([url,options]);return answer();}});
 const reply=(status,message='')=>()=>new Response(JSON.stringify(status===200?{}:{error:{code:status,message}}),{status});
 assert.equal(await writer(reply(200))(report),'stored');
 const [url,{method,headers,body}]=calls[0];assert.equal(calls.length,1);
 assert.equal(url,MUSE_TIME_SERIES_URL);assert.equal(url,'https://monitoring.googleapis.com/v3/projects/clever-oasis-508610-n7/timeSeries');assert.equal(method,'POST');assert.equal(headers.Authorization,'Bearer synthetic');
 assert.deepEqual(JSON.parse(body),museTimeSeries(report,'prod'));
 assert.deepEqual(JSON.parse(body).timeSeries.map(x=>[x.metric.labels.field,x.points[0].value.int64Value]),[['state','1'],['duration_seconds','30'],['reported_at',String(END)],['last_ok_at',String(END)],['sent','3']]);
 assert.deepEqual(JSON.parse(body).timeSeries[0],{metric:{type:MUSE_METRIC_TYPE,labels:{environment:'prod',job:'payment_ack',field:'state'}},resource:{type:'global',labels:{project_id:'clever-oasis-508610-n7'}},metricKind:'GAUGE',valueType:'INT64',
  points:[{interval:{endTime:'2026-12-23T05:59:30.000Z'},value:{int64Value:'1'}}]});
 for(const message of ['One or more TimeSeries could not be written: Points must be written in order. One or more of the points specified had an older end time than the most recent point.: global{} timeSeries[0-4]: custom.googleapis.com/x',
  'One or more TimeSeries could not be written: One or more points were written more frequently than the maximum sampling period configured for the metric.: global{} timeSeries[0-4]: custom.googleapis.com/x'])
  assert.equal(await writer(reply(400,message))(report),'superseded');
 // Every failure carries one fixed reason and none of Monitoring's text.
 for(const [answer,reason] of [[reply(400,'Field timeSeries[0] had an invalid value'),'http_400'],[reply(400,'Points must be written in order.; timeSeries[1] had an invalid value'),'http_400'],[reply(400),'http_400'],[reply(403,'Permission monitoring.timeSeries.create denied'),'http_403'],[reply(429),'http_429'],[reply(500,'written in order'),'http_500'],[()=>{throw Error('private text');},'network']])
  await assert.rejects(writer(answer)(report),{message:'muse_metric_'+reason,reason});
 // The bound covers the token and the call.
 for(const options of [{accessToken:()=>new Promise(()=>{}),fetch:async()=>new Response('{}')},{accessToken:async()=>'t',fetch:()=>new Promise(()=>{})},
  {accessToken:async()=>'t',fetch:(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))}])
  await assert.rejects(createMuseReportWriter({environment:'prod',timeoutMs:20,...options})(report),{reason:'timeout'});
 for(const accessToken of [async()=>null,async()=>{throw Error('private text');},()=>{throw Error('private text');}])await assert.rejects(createMuseReportWriter({environment:'prod',accessToken,fetch:async()=>new Response('{}')})(report),{message:'muse_metric_token',reason:'token'});
 assert.throws(()=>createMuseReportWriter({environment:'test'}),/Invalid Muse report writer/);
});

const EMAIL='muse-invented@clever-oasis-508610-n7.iam.gserviceaccount.com',SUBJECT='123456789012345678901',AUDIENCE='https://command.invalid';
async function route({policy={environment:'prod',audience:AUDIENCE,callerEmail:EMAIL,callerSubject:SUBJECT},write=async()=>'stored',sub=SUBJECT}={}){
 const state={reports:[],logs:[],database:0};
 const handler=createMuseHandoffHandler({next:(_req,res)=>{res.writeHead(299);res.end();},policy,pool:{connect:async()=>{state.database++;throw Error('no database');}},guardConnection:async()=>{},photos:{},cleanup:async()=>{state.database++;},
  verifyOidc:async()=>({aud:AUDIENCE,iss:'https://accounts.google.com',email:EMAIL,sub,email_verified:true,exp:NOW/1000+300,iat:NOW/1000-5}),writeReport:async report=>{state.reports.push(report);return write(report);},completionLogger:record=>state.logs.push(record),now:()=>NOW});
 const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const call=async(body,{method='POST',path='/internal/muse/reports',type='application/json',auth='Bearer synthetic'}={})=>{
  const response=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{'Content-Type':type,...(auth?{Authorization:auth}:{})},...(method==='GET'?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
  return [response.status,await response.json()];};
 return {state,call,close:()=>new Promise(resolve=>server.close(resolve))};
}
test('R242 report route: the caller check, the answers and a log with the job and result once validated; no database',async()=>{
 const f=await route();
 try{
  assert.deepEqual(await f.call(REPORT),[200,{status:'stored'}]);assert.equal(f.state.reports[0].job,'payment_ack');
  const {requestId,...log}=f.state.logs[0];assert.ok(requestId);assert.deepEqual(log,{event:'muse_request',route:'report',method:'POST',status:200,outcome:'stored',job:'payment_ack',result:'ok',durationMs:0});
  assert.deepEqual(await f.call({...REPORT,extra:'secret text'}),[400,{error:'invalid_request'}]);assert.deepEqual(await f.call('{'),[400,{error:'invalid_request'}]);assert.deepEqual(await f.call(REPORT,{type:'text/plain'}),[400,{error:'invalid_request'}]);
  assert.deepEqual(await f.call(JSON.stringify(REPORT)+' '.repeat(MUSE_REPORT_MAX_BYTES)),[413,{error:'body_too_large'}]);
  assert.equal('job' in f.state.logs.at(-1),false);assert.equal(JSON.stringify(f.state.logs).includes('secret text'),false);
  assert.deepEqual(await f.call(REPORT,{auth:null}),[401,{error:'unauthorized'}]);assert.deepEqual(await f.call(REPORT,{method:'GET'}),[404,{error:'not_found'}]);assert.deepEqual(await f.call(REPORT,{path:'/internal/muse/reports/1'}),[404,{error:'not_found'}]);
  assert.equal(f.state.reports.length,1);assert.equal(f.state.database,0);
 }finally{await f.close();}
 const other=await route({sub:'9'.repeat(21)});try{assert.deepEqual(await other.call(REPORT),[401,{error:'unauthorized'}]);assert.equal(other.state.reports.length,0);}finally{await other.close();}
 const off=await route({policy:null});try{assert.deepEqual(await off.call(REPORT),[404,{error:'not_found'}]);assert.equal(off.state.reports.length,0);}finally{await off.close();}
 const late=await route({write:async()=>'superseded'});try{assert.deepEqual(await late.call(REPORT),[200,{status:'superseded'}]);assert.equal(late.state.logs[0].outcome,'superseded');}finally{await late.close();}
 const down=await route({write:async()=>{throw Object.assign(Error('private text'),{reason:'http_403'});}});
 try{assert.deepEqual(await down.call(REPORT),[503,{error:'muse_unavailable'}]);const {requestId:_id,...log}=down.state.logs[0];
  assert.deepEqual(log,{event:'muse_request',route:'report',method:'POST',status:503,outcome:'unavailable',job:'payment_ack',result:'ok',reason:'http_403',durationMs:0});}finally{await down.close();}
});
