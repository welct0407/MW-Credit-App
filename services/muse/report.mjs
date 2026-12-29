// R242: Muse's job reports (POST /internal/muse/reports; the route, caller check and log are in handoff.mjs). Muse sends one
// small report per job run; it becomes INT64 GAUGE points of one Cloud Monitoring metric in a single create call with
// the runtime identity. No database access; nothing but fixed names, counts and times is accepted or written.
// Every point ends at the report's finishedAt, so a repeated or late report is refused by Monitoring as out of order:
// that is the de-duplication, and the caller hears `superseded`.
import {GoogleAuth} from 'google-auth-library';
import {PROJECT_ID} from '../lib/identity.mjs';

export const MUSE_REPORT_MAX_BYTES=16384;
export const MUSE_REPORT_JOBS=Object.freeze(['payment_ack','ack_detector','daily_amount','ack_unverified_list','group_monitor','group_alerts','pin_mismatch','ig_photo_sync','evening_close','ig_window_ping']);
export const MUSE_SKIP_CODES=Object.freeze(['MESSAGES_OFF','NO_GROUP_LINK','ALREADY_SENT_TODAY','ALREADY_PAID','HELD_OPEN_SLIP','HELD_CHECK_FAILED','AFTER_CUTOFF','CHARGES_TODAY_ZERO','NO_PHOTO','ROUTINE']);
export const MUSE_FAIL_CODES=Object.freeze(['DB_CONNECT','DB_QUERY','FIGURES_INVALID','THREAD_UNREADABLE','THREAD_NOT_GROUP','INVITE_UNRESOLVED','RATE_LIMITED_429','SEND_UNVERIFIED','SEND_UNRECORDED','MAY_HAVE_BEEN_SENT','STATE_FATAL','LOCK_LOST','HTTP_400','HTTP_401','HTTP_403','HTTP_5XX','TOKEN_REFRESH_FAILED','RUNNER_FAILED','OTHER']);
export const MUSE_METRIC_TYPE='custom.googleapis.com/mw_resource_monitoring/muse';
export const MUSE_TIME_SERIES_URL=`https://monitoring.googleapis.com/v3/projects/${PROJECT_ID}/timeSeries`;
const SCOPE='https://www.googleapis.com/auth/monitoring.write',TIMEOUT_MS=5000,DAY_MS=86400000,AHEAD_MS=60000;
const RESULTS=['ok','partial','failed','skipped','running'],MODES=['live','draft','dry_run'],PHASES=['main','followup','final'];
const KEYS=['job','runId','startedAt','finishedAt','result','mode','phase','today','connected','lastSendError','sendCalls24h','otherMessages24h'];
// Counts of the last 24 hours (rolling) per sending account. sendCalls24h: the send calls in Muse's own job records (R244).
// otherMessages24h: messages from the account that match none of them, typed in the app or sent outside the jobs (R247).
const SEND_ACCOUNTS=['ack','daily'],ROLLING=Object.freeze({sendCalls24h:'send_calls_24h',otherMessages24h:'other_messages_24h'});
// The running totals of the Bangkok day and their metric field names; `skipped` and `failed` are counts by code.
const TOTALS=Object.freeze({sent:'sent',unconfirmed:'unconfirmed',unknownOrigin:'unknown_origin',awaitingApproval:'awaiting_approval',oldestAwaitingSeconds:'oldest_awaiting_seconds',held:'held',unreached:'unreached',
 triggersWaiting:'triggers_waiting',oldestTriggerSeconds:'oldest_trigger_seconds',fallbacks:'fallbacks',fastPath:'fast_path',ackMedianSeconds:'ack_median_seconds',ackMaxSeconds:'ack_max_seconds'});
const BY_CODE=Object.freeze({skipped:MUSE_SKIP_CODES,failed:MUSE_FAIL_CODES});

const invalid=()=>{throw Error('invalid_muse_report');};
const plainObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const count=value=>Number.isSafeInteger(value)&&value>=0;
const onlyKeys=(value,allowed)=>plainObject(value)&&Object.keys(value).every(key=>allowed.includes(key));
/** ISO-8601 with an offset or Z, a real calendar date, as epoch milliseconds. */
function instant(value){
 const match=typeof value==='string'?/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value):null,ms=match?Date.parse(value):NaN;
 if(!match||!Number.isFinite(ms)||new Date(Date.UTC(+match[1],+match[2]-1,+match[3])).getUTCDate()!==+match[3])return invalid();
 return ms;
}
/** One report body as {job, result, finishedAt (ms), fields: [name, integer][]}; throws on anything outside the contract. */
export function readMuseReport(body,now=Date.now()){
 if(!onlyKeys(body,KEYS)||!MUSE_REPORT_JOBS.includes(body.job)||typeof body.runId!=='string'||!/^[A-Za-z0-9._:-]{1,80}$/.test(body.runId)||!RESULTS.includes(body.result)||!MODES.includes(body.mode))invalid();
 const daily=body.job==='daily_amount',{job,result,phase}=body;
 if(daily?!PHASES.includes(phase):phase!==undefined)invalid();
 const startedAt=instant(body.startedAt),finishedAt=instant(body.finishedAt);
 if(startedAt>finishedAt||finishedAt<now-DAY_MS||finishedAt>now+AHEAD_MS)invalid();
 const {connected,lastSendError}=body;
 if(![undefined,null,true,false].includes(connected)||(lastSendError!==undefined&&lastSendError!==null&&!MUSE_FAIL_CODES.includes(lastSendError)))invalid();
 const rolling=Object.entries(ROLLING).map(([key,field])=>[field,body[key]??{}]);
 for(const [,counts] of rolling)if(!onlyKeys(counts,SEND_ACCOUNTS)||!Object.values(counts).every(value=>value===null||count(value)))invalid();
 const seconds=ms=>Math.floor(ms/1000),done=['ok','partial','skipped'].includes(result),fields=[];
 const state={ok:1,partial:2,failed:0,skipped:3,running:4}[result];
 fields.push(['state',state===1&&body.mode!=='live'?3:state],['duration_seconds',seconds(finishedAt-startedAt)],['reported_at',seconds(finishedAt)]);
 if(done)fields.push(['last_ok_at',seconds(finishedAt)]);
 if(phase==='main')fields.push(['main_started_at',seconds(startedAt)]);
 if(done&&(phase==='main'||phase==='final'))fields.push([phase+'_done_at',seconds(finishedAt)]);
 const {today}=body;
 if(today!==undefined){
  if(!onlyKeys(today,[...Object.keys(TOTALS),...Object.keys(BY_CODE)]))invalid();
  for(const [key,field] of Object.entries(TOTALS))if(today[key]!==undefined){if(!count(today[key]))invalid();fields.push([field,today[key]]);}
  for(const [key,codes] of Object.entries(BY_CODE))if(today[key]!==undefined){
   if(!onlyKeys(today[key],codes)||!Object.values(today[key]).every(count))invalid();
   const sum=Object.values(today[key]).reduce((a,b)=>a+b,0);if(!count(sum))invalid();
   fields.push([key,sum]);
   for(const code of codes)if(today[key][code]>0)fields.push([key+':'+code,today[key][code]]);
  }
 }
 if(typeof connected==='boolean')fields.push(['connected',connected?1:0]);
 if(lastSendError)fields.push(['last_send_error:'+lastSendError,1]);
 for(const [field,counts] of rolling)for(const account of SEND_ACCOUNTS)if(count(counts[account]))fields.push([field+':'+account,counts[account]]);
 return {job,result,finishedAt,fields};
}
/** The one timeSeries.create body of a report: a point per field, all ending at finishedAt. */
export const museTimeSeries=({job,finishedAt,fields},environment)=>({timeSeries:fields.map(([field,value])=>({
 metric:{type:MUSE_METRIC_TYPE,labels:{environment,job,field}},resource:{type:'global',labels:{project_id:PROJECT_ID}},metricKind:'GAUGE',valueType:'INT64',
 points:[{interval:{endTime:new Date(finishedAt).toISOString()},value:{int64Value:String(value)}}]}))});
// Monitoring's documented refusals of a point that is not newer than the series' last one, or that follows it too closely.
const OUT_OF_ORDER=/written in order|more frequently than/i,OTHER_REFUSAL=/invalid value|not match|unrecognized/i;

const failed=reason=>Object.assign(Error('muse_metric_'+reason),{reason});
/** Writes one report: 'stored', or 'superseded' when Monitoring already has it (or a later one); any other outcome, or
 * more than five seconds with the token, throws an error whose fixed `reason` the log names: token, timeout, network or
 * http_<status>.
 * @param {{environment:string,fetch?:Function,accessToken?:()=>Promise<string|null|undefined>,timeoutMs?:number}} options */
export function createMuseReportWriter({environment,fetch:request=fetch,accessToken,timeoutMs=TIMEOUT_MS}){
 if(!['dev','prod'].includes(environment))throw Error('Invalid Muse report writer');
 const auth=accessToken?null:new GoogleAuth({scopes:[SCOPE]}),token=accessToken??(()=>auth.getAccessToken());
 return async function write(report){
  const signal=AbortSignal.timeout(timeoutMs);
  const expired=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(failed('timeout')),{once:true}));
  const send=async()=>{
   const bearer=await Promise.resolve().then(token).catch(()=>null);
   if(signal.aborted)throw failed('timeout');
   if(typeof bearer!=='string'||!bearer)throw failed('token');
   const response=await request(MUSE_TIME_SERIES_URL,{method:'POST',redirect:'error',signal,headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify(museTimeSeries(report,environment))});
   if(response.ok){await response.body?.cancel();return 'stored';}
   const text=response.status===400?await response.text():'';
   if(OUT_OF_ORDER.test(text)&&!OTHER_REFUSAL.test(text))return 'superseded';
   throw failed('http_'+response.status);
  };
  return Promise.race([send(),expired]).catch(error=>{throw error?.reason?error:failed(signal.aborted?'timeout':'network');});
 };
}
