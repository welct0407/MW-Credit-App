import {activitySnapshot,subscribeActivity} from './request-activity';
import {applyDatasetPatch,deltaMovesRows,deltaScopeMoves,datasetDigests} from './dataset-patch';
import {recordClientEvent} from './client-events';
import {chatDevice} from './ig-group-url';
import type {OwnerOfflineRepository} from './owner-offline';

type Access={origin:string;offline?:OwnerOfflineRepository;offlineOnly?:boolean;token:()=>Promise<string>;authFailure:(status:number)=>void};
const domains=['records','collection','cash','management','notifications'] as const;
/** foreground: a screen is waiting on this sync (SYNC-UX-02 shows progress only then or before the first complete download). */
/** failedDomains: the data domains whose last check failed, sorted and comma-joined (receipts are never listed). */
/** dataReady: every data domain has a complete bundle (UX-HOLD-07: the header progress follows the data domains, not receipts). */
export type OfflinePreparation={state:'idle'|'preparing'|'ready'|'incomplete';dataReady:boolean;completed:number;total:number;progress:number;chunks:number;syncActive:boolean;domainsPending:boolean;updating:boolean;updateFailed:boolean;failedDomains:string;lastChecked:number|null;foreground:boolean;fullSync:boolean;
 /** UX-RECON-01..07: domains with a persistent reconciliation mismatch (comma list, reconcile order), the latest
  * check time, and a new occurrence to announce once ('checkedAt|domain', '' when none). */
 dataCheckDomains:string;dataCheckAt:number|null;dataCheckNotice:string;
 /** R133 troubleshooting only (never the header): what preparation is doing now, comma-joined: the data domains in flight,
  * then 'receipts' (a receipt download) and 'reconcile' ('' when idle). */
 activity:string};
const idle:OfflinePreparation={state:'idle',dataReady:false,completed:0,total:domains.length,progress:0,chunks:0,syncActive:false,domainsPending:false,updating:false,updateFailed:false,failedDomains:'',lastChecked:null,foreground:false,fullSync:false,dataCheckDomains:'',dataCheckAt:null,dataCheckNotice:'',activity:''};
const states=new Map<string,OfflinePreparation>(),listeners=new Set<()=>void>();
export const getOfflinePreparation=(scopeName?:string)=>scopeName?states.get(scopeName)??idle:idle;
export const subscribeOfflinePreparation=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}};
// UX-REFRESH-03: an unchanged status keeps its snapshot and does not wake listeners (the app shell).
function publish(scope:string,value:OfflinePreparation){const prior=states.get(scope);if(prior&&(Object.keys(value) as (keyof OfflinePreparation)[]).every(key=>prior[key]===value[key]))return;states.set(scope,value);listeners.forEach(listener=>{listener()})}

/** R133 troubleshooting (R130 records 503): the last request of each data domain and the recent check cycles, per scope, in
 * memory only. lastStatus is the HTTP status (0: timeout or lost connection), lastCode the error code a non-ok answer named
 * (or 'timeout', 'network', 'client' for a local failure); no response text is kept. */
export type DatasetDomainDiagnostics={lastAttemptAt:number|null;lastSuccessAt:number|null;lastFailureAt:number|null;lastStatus:number|null;lastCode:string|null;lastDurationMs:number|null;attempts:number;failures:number;
 /** R195: requests cut off while the app was in the background or frozen (retried quietly, never a failure); the name and
  * stage of the last local ('client') failure (the error's class name only, never its message); where the last answered
  * check spent its time, and the slowest one since the app started. */
 interruptions:number;lastErrorName:string|null;lastErrorStage:DatasetStage|null;lastTimings:DatasetTimings|null;slowest:(DatasetTimings&{at:number;kind:string})|null};
/** R195: the step a check was in when it failed locally. */
export type DatasetStage='local'|'token'|'request'|'body'|'need'|'apply'|'save';
/** R195: one check's time in milliseconds: waiting for the first answer, reading its body, the need round trips
 * (needRounds of them, `adopted` with a newer answer), processing on the device (hashing, patching) and the local save. */
export type DatasetTimings={waitMs:number;bodyMs:number;needMs:number;applyMs:number;saveMs:number;needRounds:number;adopted:number};
/** repair: a reconciliation mismatch heals its domain by a forced walk. */
export type DatasetCycleTrigger='first'|'tap'|'full'|'poll'|'focus'|'invalidate'|'screen'|'repair';
export type DatasetCycle={startedAt:number;trigger:DatasetCycleTrigger;durationMs:number|null;failedDomains:string[]};
export type DatasetReceiptCounts={downloaded:number;queued:number;failed:number;refused:number;lastRefusalAt:number|null};
export const DATASET_RECENT_CYCLES=10;
type ScopeDiagnostics={domains:Map<string,DatasetDomainDiagnostics>;cycles:DatasetCycle[];open:DatasetCycle|null;reported:Map<string,Set<string>>;receipts:(()=>DatasetReceiptCounts)|null};
const diagnostics=new Map<string,ScopeDiagnostics>();
const scopeDiagnostics=(scopeName:string)=>{let value=diagnostics.get(scopeName);if(!value){value={domains:new Map(),cycles:[],open:null,reported:new Map(),receipts:null};diagnostics.set(scopeName,value)}return value};
const domainDiagnostics=(scope:ScopeDiagnostics,domain:string)=>{let value=scope.domains.get(domain);if(!value){value={lastAttemptAt:null,lastSuccessAt:null,lastFailureAt:null,lastStatus:null,lastCode:null,lastDurationMs:null,attempts:0,failures:0,interruptions:0,lastErrorName:null,lastErrorStage:null,lastTimings:null,slowest:null};scope.domains.set(domain,value)}return value};
/** Copies for the troubleshooting file (read-only). recentCycles ends with the cycle still running (durationMs null). */
export function datasetDiagnostics(scopeName?:string){
 const scope=scopeName?diagnostics.get(scopeName):undefined;
 return {domains:Object.fromEntries(domains.map(domain=>[domain,scope?.domains.get(domain)?{...scope.domains.get(domain)!}:null])) as Record<string,DatasetDomainDiagnostics|null>,
  recentCycles:scope?[...scope.cycles,...(scope.open?[scope.open]:[])].slice(-DATASET_RECENT_CYCLES).map(cycle=>({...cycle,failedDomains:[...cycle.failedDomains]})):[],
  receipts:scope?.receipts?.()??null};
}
/** A failed dataset request with its HTTP status and error code (status 0: no answer). */
type DatasetFailure=Error&{status:number;code:string|null};
const datasetFailure=(status:number,code:unknown):DatasetFailure=>Object.assign(Error('Dataset request failed'),{status,code:typeof code==='string'&&/^[a-z][a-z0-9_]{0,63}$/.test(code)?code:null});
/** The error code of a non-ok JSON answer, read from a copy of the response (the body stays unread). */
const failureOf=async(response:Response)=>{let code:unknown=null;try{code=(await response.clone().json())?.code}catch{/* Not JSON. */}return datasetFailure(response.status,code)};

// Stable content references let a later check reuse committed display data.
const canonicalValue=(value:any):any=>Array.isArray(value)?value.map(canonicalValue):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,key==='asOf'&&typeof value[key]==='string'?null:canonicalValue(value[key])])):value;
const valueHash=async(value:any)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),byte=>byte.toString(16).padStart(2,'0')).join('');
/** Fills the envelope fields a content hash leaves out: asOf, and businessDate where the request said `dates`. */
const hydrateValue=(value:any,asOf:string,businessDate:string|null=null):any=>Array.isArray(value)?value.map(item=>hydrateValue(item,asOf,businessDate)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='asOf'&&item===null?asOf:businessDate!==null&&key==='businessDate'&&item===null?businessDate:hydrateValue(item,asOf,businessDate)])):value;
/** R078 day change: the domains a server may answer with a day change (collection walks). */
export const DATASET_DAY_DOMAINS=Object.freeze(['records','cash','management']);
/** R078 row deltas: the domains besides records a server may answer with a row-level delta (level 5). */
export const DATASET_ROW_DELTA_DOMAINS=Object.freeze(['collection','cash']);
const rowsMode=(mode:string)=>mode==='append'||mode==='upsert'||mode==='replaceWhere';
const dayKeyList=(value:any)=>Array.isArray(value)&&value.length<=64&&value.every(key=>typeof key==='string'&&/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9-]*)?$/.test(key));
/** Every stored key is named by the server (kept or re-read) and every kept key is present; otherwise walk. */
export function dayKeysCovered(data:any,keep:string[],reread:string[]){
 const listed=new Set([...keep,...reread]),has=(value:any,key:string)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,key);
 if(!keep.every(key=>{const [top,sub]=key.split('.');return sub===undefined?has(data,top):has(data,top)&&has(data[top],sub)}))return false;
 return Object.entries(data??{}).every(([key,value])=>listed.has(key)||!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).some(sub=>listed.has(key+'.'+sub))&&Object.keys(value).every(sub=>listed.has(key+'.'+sub)));
}
/** R078 day change: rows a kept key holds carry the read stamp's business date (`from`); they move to the new
 * date as a walk would write them. Any other business date inside a kept key means the key reads the date: throws. */
export function moveBusinessDate(data:any,from:string,to:string,keep:string[]){
 const visit=(value:any,kept:boolean):any=>{
  if(Array.isArray(value))return value.map(item=>visit(item,kept));
  if(!value||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).map(([key,item])=>{
   if(key==='businessDate'&&typeof item==='string'){if(item===from)return [key,to];if(kept)throw Error('Day change: a kept key reads the date')}
   return [key,visit(item,kept)];
  }));
 };
 return Object.fromEntries(Object.entries(data??{}).map(([key,value])=>[key,keep.includes(key)?visit(value,true):value&&typeof value==='object'&&!Array.isArray(value)&&keep.some(name=>name.startsWith(key+'.'))?Object.fromEntries(Object.entries(value).map(([sub,item])=>[sub,visit(item,keep.includes(key+'.'+sub))])):visit(value,false)]));
}
const datasetBase=(bundle:any):string|null=>bundle?JSON.stringify([bundle.generation??null,bundle.asOf,bundle.sourceVersion??null]):null;
async function indexDataset(bundle:any){
 const values:Record<string,any>={...bundle?.contentValues};
 if(bundle?.data&&!bundle.contentValues){
  const visit=async(value:any):Promise<void>=>{if(!value||typeof value!=='object')return;const canonical=canonicalValue(value);values[await valueHash(canonical)]=canonical;if(value&&typeof value==='object')for(const child of Object.values(value))await visit(child)};
  await visit(bundle.data);
 }
 return values;
}

/** Bounded requests: at most DATASET_DATA_FLIGHTS data domains at once (R078; never two for one domain).
 * Foreground navigation pauses the next chunk; it does not throw away a request which the server is
 * already processing. */
export const DATASET_POLL_MS=30*1000;
export const DATASET_DATA_FLIGHTS=2;
/** A walk writes its durable progress row for its first chunk, then once per this many chunks, before a
 * pause and when a chunk fails (R078); a chunk lost before it was written is fetched again on resume. */
export const DATASET_PROGRESS_SAVE_CHUNKS=4;
/** The data domains an own write is confirmed in (R078 item 6); management refreshes on the regular poll. */
/** R078 reconciliation (owner, 19 October 2026: twice a day): the first idle, visible, online moment after 06:00
 * and after 18:00 Bangkok time, or 12 h after the last completed one (stored in IndexedDB meta). */
const HOUR=60*60*1000,BANGKOK_OFFSET=7*HOUR;
export const RECONCILE_MAX_AGE_MS=12*HOUR,RECONCILE_TIMEOUT_MS=50*1000;
/** A pass that could not finish (unavailable, 5xx, timeout, network) waits this long before it is tried again. */
export const RECONCILE_RETRY_MS=30*60*1000;
/** R195: a domain the server could not compare (`stale`: its data moved since the bundle; `changed`: it moved during the
 * comparison) is not checked: it is asked again after this long, at most RECONCILE_STALE_MAX times per slot. */
/** R196: continuations of one domain's reconciliation in a pass (the server resumes its walk; see reconcileDomain). */
export const RECONCILE_CONTINUE_MAX=2;
export const RECONCILE_STALE_RETRY_MS=5*60*1000,RECONCILE_STALE_MAX=6;
/** The latest 06:00 or 18:00 Bangkok boundary at or before `now` (Bangkok has no daylight saving). */
export function reconcileSlot(now:number){const local=now+BANGKOK_OFFSET,day=Math.floor(local/(24*HOUR))*24*HOUR;return Math.max(...[day-6*HOUR,day+6*HOUR,day+18*HOUR].filter(at=>at<=local))-BANGKOK_OFFSET}
/** A stored time ahead of now (a phone clock that was wrong) counts as due, never as "done for a while". */
export const reconcileDue=(now:number,last:number)=>last>now||now-last>=RECONCILE_MAX_AGE_MS||last<reconcileSlot(now);
/** Whether a failed attempt still holds the next pass back (an attempt in the future does not). */
export const reconcileBackingOff=(now:number,attempt:{at:number}|null)=>!!attempt&&attempt.at<=now&&now-attempt.at<RECONCILE_RETRY_MS;
const sha256Hex=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('');
/** A protocol v4 change cursor (services/api/offline-dataset-delta.mjs validChangeCursor). */
export const validChangeCursor=(value:any)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')==='businessDate,seq,xmin'&&/^(0|[1-9]\d{0,18})$/.test(value.seq)&&/^(0|[1-9]\d{0,19})$/.test(value.xmin)&&/^\d{4}-\d{2}-\d{2}$/.test(value.businessDate);
const hasLocalRows=(value:any):boolean=>Array.isArray(value)?value.some(hasLocalRows):!!value&&typeof value==='object'&&(Object.hasOwn(value,'localPending')||Object.values(value).some(hasLocalRows));
/** R197 (evidence for the reconciliation mismatches): what a heal walk changed in one mismatched key. Counts and field
 * names only: never a row id, a map key or a value. */
export type DatasetHealKeyDiff={key:string;added:number;removed:number;changed:number;fields:string[]};
/** writtenBy: how the bundle the heal replaced was last written ('walk', 'delta', 'day'; 'patch,' in front when that
 * write settled rows an own write had applied locally; 'unknown' for a bundle from before R197). */
export type DatasetHealDiff={domain:string;at:number;writtenBy:string;keys:DatasetHealKeyDiff[]};
export const DATASET_HEAL_DIFFS=5;
/** Keys whose value is a map by an id (a borrower, a loan, an account-day): its keys are never reported. */
const HEAL_ID_KEYED=new Set(['paymentDrafts','loanRelated','statementsByKey','borrowerUpcomingByKey','upcomingDetailsByKey','charts','sections']);
/** Keys whose value is one plain object of named fields (never a map by an id). */
const HEAL_PLAIN=new Set(['dashboard','overview','preferences','position','analyticsOverview','upcoming','borrowerOptions','loanOptions','expenseOptions','status']);
// Field names are reported only for the rows of an array and for the two lists above. A key that is on neither list
// and holds an object is treated as a possible map by an id: it is counted, and none of its keys is reported, so a map
// added later cannot leak ids by being left off a list. A name is letters only, starting in lower case (the
// bundle's camelCase fields): an id with a digit, a colon, a hyphen or a leading capital never passes.
const HEAL_FIELD=/^[a-z][A-Za-z]{0,39}$/,HEAL_FIELDS_MAX=24;
const plainObject=(value:any)=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function datasetHealDiff(before:any,after:any,keys:string[]):DatasetHealKeyDiff[]{
 const same=(a:any,b:any)=>JSON.stringify(canonicalValue(a))===JSON.stringify(canonicalValue(b));
 return keys.filter(key=>typeof key==='string'&&/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key)).slice(0,64).map(key=>{
  const forbidden=new Set<string>(),fields=new Set<string>();let added=0,removed=0,changed=0;
  // Rows by identity: array rows by their id (or position), the entries of an id-keyed map by their key; any other
  // value is one row. Identities only match old and new rows; they are never reported.
  const rows=(value:any)=>{const map=new Map<string,any>();
   if(Array.isArray(value))value.forEach((row,index)=>{const id=plainObject(row)?row.id??row.eventId??null:null,name=typeof id==='string'||typeof id==='number'?'i:'+id:'#'+index;if(typeof id==='string')forbidden.add(id);map.set(name,row)});
   else if(plainObject(value)&&HEAL_ID_KEYED.has(key))for(const [name,row] of Object.entries(value)){forbidden.add(name);map.set('k:'+name,row)}
   else if(value!==undefined)map.set('value',value);
   return map};
  const named=(value:any)=>Array.isArray(value)||plainObject(value)&&(HEAL_ID_KEYED.has(key)||HEAL_PLAIN.has(key));
  const old=rows(before?.[key]),next=rows(after?.[key]);
  for(const [name,row] of next){if(!old.has(name)){added++;continue}const prior=old.get(name);if(same(prior,row))continue;changed++;
   if(named(before?.[key])&&named(after?.[key])&&plainObject(prior)&&plainObject(row))for(const field of new Set([...Object.keys(prior),...Object.keys(row)]))if(field!=='asOf'&&!same(prior[field],row[field]))fields.add(field)}
  for(const name of old.keys())if(!next.has(name))removed++;
  return {key,added,removed,changed,fields:[...fields].filter(field=>HEAL_FIELD.test(field)&&!forbidden.has(field)).sort().slice(0,HEAL_FIELDS_MAX)};
 });
}
/** The data domains reconciled (notifications has its own endpoint and no source version). */
export const DATASET_RECONCILE_DOMAINS=Object.freeze(['records','collection','cash','management']);
export type DataCheckFlag={domain:string;checkedAt:number;notifiedAt:number|null};
export const DATASET_CONFIRM_DOMAINS=Object.freeze(['records','collection','cash']);
/** R140 (owner, 11 November 2026): once a management view was opened in this session, an own write also confirms the
 * management domain, so Position, Financial and Analytics totals follow a write at once instead of on the 30 s poll. */
/** R195 (owner, 2 December 2026): only while a management view is open (a count of the open views; each caller releases
 * its own in its cleanup, once). A write confirmed without management sets managementDue; the next management view to open
 * then checks management at once (not a background prepare, so the R064 minimum age does not hold it back). */
let managementUsed=0,managementDue=false;
export function noteDatasetDomainUsed(domain:string):()=>void{
 if(domain!=='management')return()=>{};
 managementUsed++;let released=false;
 if(managementDue){managementDue=false;window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{domain:'management'}}))}
 return()=>{if(released)return;released=true;managementUsed--};
}
export const confirmDomains=()=>managementUsed>0?[...DATASET_CONFIRM_DOMAINS,'management']:[...DATASET_CONFIRM_DOMAINS];
/** R140: whether a data domain has a check queued, in flight or a walk in progress (its mw-offline-dataset-ready
 * follows, carrying any own write already settled), per signed-in scope; registered by the running coordinator. */
const syncingProbes=new Map<string,(domain:string)=>boolean>();
export function datasetDomainSyncing(scopeName:string|undefined,domain:string){return !!scopeName&&!!syncingProbes.get(scopeName)?.(domain)}
/** R064: online and background-prepare triggers recheck a domain only after this age; focus, visible-again,
 * the poll and manual sync bypass it (owner decision 17 October 2026). */
export const DATASET_RECHECK_MIN_MS=10*1000;
/** A failed domain (or receipt) is retried after a bounded exponential back-off: 30 s, 60 s, 2 min,
 * then every 5 min. Success resets it for that task; online, focus and visible-again reset every task.
 * Background triggers (the poll, a successful live read, a page served from the local bundle) wait
 * for the back-off; an explicit sync, an own write and a waiting screen retry at once. */
export const DATASET_RETRY_BACKOFF_MS=[30*1000,60*1000,2*60*1000,5*60*1000] as const;
/** R163 quiet retry: a data domain whose check failed transiently (no answer, a timeout, a 5xx, or an ok answer the client
 * rejected for a reason other than authorization or a missing revision) stays queued and is tried once more after this
 * hold, without the failed state, the back-off or the header warning; one per domain until it succeeds again. */
export const DATASET_QUIET_RETRY_MS=3000;
const REQUEST_TIMEOUT_MS=25000;
/** services/api/offline-dataset-delta.mjs rejects a need list longer than this. */
const NEED_BATCH=2048;
/** R195: a need answer that differs from the answer it completes (data changed in between, or the server's targeted delta
 * fell back to a walk chunk) is adopted, at most this many times per check; one more is the R163 manifest_changed. */
const NEED_ADOPT_MAX=3;
/** R195: a request that ends in a timeout or a lost connection after the page was hidden (a phone), or whose 25 s timer
 * fired this late (JavaScript was frozen; any device), was cut off by the background, not by the server: the domain stays
 * queued and is asked again without a failure, at most DATASET_SUSPEND_MAX times in a row per domain. */
export const DATASET_SUSPEND_MAX=3;
const SUSPEND_LATE_MS=5000;
/** R066: receipts are kept offline for payments whose payment date (the date the
 * user sees on the payment) is within the last 30 days; a receipt time stands in
 * when a row has no payment date. Older receipts load online on demand only. */
export const RECEIPT_OFFLINE_DAYS=30;
/** A receipt refusal marker counts for this long after it was written; then the receipt is asked for again (at most
 * once a day): a refusal can come from configuration (a catalog or bucket mapping) that is later fixed. */
export const RECEIPT_REFUSAL_MAX_AGE_MS=24*60*60*1000;
const bangkokDay=(at:number)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
export const receiptWindowStart=(now=Date.now())=>bangkokDay(now-RECEIPT_OFFLINE_DAYS*24*60*60*1000);
export function receiptRetainedOffline(row:any,now=Date.now()){
 const day=typeof row?.paymentDate==='string'&&row.paymentDate?row.paymentDate.slice(0,10):typeof (row?.receiptAt??row?.agentReceiptAt)==='string'?String(row.receiptAt??row.agentReceiptAt).slice(0,10):null;
 return !!day&&day>=receiptWindowStart(now);
}
/** The one stored receipt for a payment; the `preferred` alias resolves to it at read time (read-cache.ts). */
export const receiptMediaCandidates=(url:URL)=>url.searchParams.get('source')!=='preferred'?['blob:'+url.href]:['manual','agent'].map(source=>{const alias=new URL(url);alias.searchParams.set('source',source);return 'blob:'+alias.href});
/** R171 (owner, 17 November 2026: "keep syncing as if it's focused, even when hidden completely in desktop"): on a computer
 * (chatDevice, the R154 rule: not an iPhone, iPad or Android device) the coordinator keeps syncing while the page is hidden,
 * so the app shows the latest data whenever it is opened. Phones keep pausing while hidden. `backgroundSync` overrides the
 * device rule (tests). */
export type OfflinePreparationOptions={readOrigin?:string;backgroundSync?:boolean};
export function startOfflinePreparation(access:Access,options:OfflinePreparationOptions={}){
 const repository=access.offline;if(!repository)return()=>{};const repo=repository;
 // R171: decided once per coordinator. hidden(): hidden for the sync rules (a computer never is); reallyHidden() keeps the
 // real visibility where it matters regardless of the device (a progress row saved every chunk, no settle timer).
 const backgroundSync=options.backgroundSync??chatDevice()==='computer';
 const reallyHidden=()=>document.visibilityState==='hidden',hidden=()=>reallyHidden()&&!backgroundSync;
 let stopped=false,initialized=false,initializing=false,queue:string[]=[],media:string[]=[],requestedDomain:string|null=null,paused=false,timer:ReturnType<typeof setTimeout>|undefined,retryTimer:ReturnType<typeof setTimeout>|undefined;
 // recheck: an own write settled during this cycle; the domains it touches are confirmed once the cycle ends.
 let lastChecked:number|null=null,recheck=false,pollTimer:ReturnType<typeof setTimeout>|undefined;
 // R078: every task in flight with its abort controller. At most DATASET_DATA_FLIGHTS data domains run
 // at once (never the same domain twice); a receipt runs alone, only while no data domain is queued or in flight.
 const active=new Map<string,AbortController>();
 const probe=(domain:string)=>active.has(domain)||queue.includes(domain)||partials.has(domain)||recheckDomains.has(domain)||recheck&&confirmDomains().includes(domain);syncingProbes.set(repo.scopeName,probe);
 // While a starting records check asks for every domain's source version, the other data domains wait
 // for that answer instead of each sending its own unchanged check.
 let versionsPending=false;
 const recheckDomains=new Set<string>(),domainChecked=new Map<string,number>();
 // Request fields each dataset path accepts: 3 = since (R078 protocol v4), 2 = versions and acceptChanged
 // (R078), 1 = acceptChanged (R064), 0 = neither. A 400 invalid_request steps the path down once per field.
 const pathLevels=new Map<string,number>();
 // Domains whose next check walks instead of asking for a v4 delta (a delta that moved rows between owners).
 const walkNext=new Set<string>();
 // UX-FULL (owner, 19 October 2026): a full sync walks every domain from the start, ignoring the stored source
 // version, the change cursor and the versions shortcut. A domain leaves this set when a forced walk commits.
 const forceWalk=new Set<string>();
 // UX-RECON-03: persistent mismatches (IndexedDB meta, survive a reload); dataCheckNotice: one new occurrence.
 let dataCheck:DataCheckFlag[]=[],dataCheckNotice='',fullSyncCheck=false;
 // In-memory partial between chunks. The durable progress row is written for the first chunk of a walk,
 // then every DATASET_PROGRESS_SAVE_CHUNKS chunks, before a pause and when a chunk fails; `saved` is the
 // cursor of that durable row. A chunk lost before it was saved is fetched again on resume.
 type WalkPartial={partial:any;bundle:any;saved:string|null;unsaved:number;revision:number};
 const partials=new Map<string,WalkPartial>();
 // R195 (owner's iPhone, R194: records, collection and management walked at once behind the server's single walk lane):
 // one walking domain at a time. A domain walks when it has a walk in progress (in memory, or a durable row kept at
 // start or after a failed segment: knownWalks), must walk next (forceWalk, walkNext) or has no complete bundle yet;
 // notifications has its own endpoint. The turn goes to the walk already started (walkOwner, until it commits, fails
 // or is forgotten), then in queue order; the domain a screen waits for starts beside it (pick). Light checks still run two at a
 // time; one whose answer turns out to be a walk keeps its first chunk and queues behind the owner.
 // R217: walkRestarts counts the restarts of a walk whose saved partial could not take its next chunk (until it succeeds).
 const knownWalks=new Set<string>(),walkRestarts=new Map<string,number>();let walkOwner:string|null=null;
 const isWalk=(task:string)=>!isMediaTask(task)&&task!=='notifications'&&(partials.has(task)||forceWalk.has(task)||walkNext.has(task)||!completed.has(task)||knownWalks.has(task));
 // R195: hiddenMarks counts the times the page went to the background; a request compares it with its value at the
 // start of its segment. suspensions: consecutive cut-off requests per domain; suspended: cut-off domains of a hidden
 // phone, which start again when the page is shown.
 let hiddenMarks=0;const suspensions=new Map<string,number>(),suspended=new Set<string>();
 const cutOff=(since:number,mark:number,limit:number)=>Date.now()-since>=limit+SUSPEND_LATE_MS||!backgroundSync&&(hiddenMarks!==mark||reallyHidden());
 const cycleDomains=new Set<string>(),cycleDone=new Set<string>();
 // UX-SYNC-01: the shown progress never moves back within a cycle (two domains in flight, joining domains).
 let progressFloor=0;
 // Own-write invalidations seen in this tab; a walk that then notices the read revision move needs only its own recheck.
 let invalidations=0;
 // R133 troubleshooting: each check cycle with its trigger, closed when no data domain runs or waits (or a new cycle begins).
 const diag=scopeDiagnostics(repo.scopeName);let reconcileRunning=false;
 const closeCycle=()=>{const cycle=diag.open;if(!cycle)return;diag.open=null;cycle.durationMs=Date.now()-cycle.startedAt;cycle.failedDomains=domains.filter(domain=>failed.has(domain)&&cycleDomains.has(domain));diag.cycles=[...diag.cycles,cycle].slice(-DATASET_RECENT_CYCLES)};
 const beginCycle=(targets:readonly string[]=domains,trigger:DatasetCycleTrigger='first')=>{closeCycle();diag.open={startedAt:Date.now(),trigger,durationMs:null,failedDomains:[]};if(targets.length===domains.length)armPoll();progressFloor=0;cycleDomains.clear();cycleDone.clear();fractions.clear();chunkCounts.clear();for(const domain of targets)cycleDomains.add(domain)};
 const valueIndexes=new Map<string,{base:string|null,values:Record<string,any>}>();
 const completed=new Set<string>(),failed=new Set<string>(),backoff=new Map<string,{attempts:number;next:number}>(),fractions=new Map<string,number>(),chunkCounts=new Map<string,number>(),changedRetries=new Map<string,number>(),mediaVersion=new Map<string,number>();
 // A receipt's version is its receipt time; one that does not parse is 0, so any stored blob counts and a recheck
 // does not see a change (NaN!==NaN).
 const mediaKeys=(records:any)=>(records?.data?.payments??[]).filter((row:any)=>receiptRetainedOffline(row)).flatMap((row:any)=>[...(row.receiptReference?['manual']:[]),...(row.agentReceiptPresent?['agent']:[])].map(source=>{const path='/api/payment-records/'+encodeURIComponent(row.id)+'/receipt?source='+source;const at=Date.parse(source==='manual'?row.receiptAt:row.agentReceiptAt);mediaVersion.set(path,Number.isFinite(at)?at:0);return path}));
 const mediaKey=(path:string)=>'blob:'+new URL(path,access.origin).href;
 // Receipts the server refused definitively (422 receipt_reference_unsupported) at the receipt time they were asked
 // for, kept owner-scoped in IndexedDB (owner-offline.ts). Background preparation does not ask for them again on
 // open, poll or focus; a changed receipt (another receipt time) downloads normally and a Full sync asks once more.
 // Only background prefetch reads this: a screen still asks the network for the receipt (read-cache.ts). A marker
 // expires RECEIPT_REFUSAL_MAX_AGE_MS after it was written (a time ahead of now counts as expired).
 const refused=new Map<string,{version:number;at:number}>();let refusalsLoaded=false;
 const refusalFresh=(at:number)=>{const age=Date.now()-at;return age>=0&&age<RECEIPT_REFUSAL_MAX_AGE_MS};
 const refusedNow=(path:string)=>{const marker=refused.get(path);return !!marker&&marker.version===mediaVersion.get(path)&&refusalFresh(marker.at)};
 // Stored receipts outside the current window (aged out, deleted payments, legacy
 // `preferred` alias copies) are removed; only one blob per receipt is kept. A refusal marker is kept only for a
 // receipt still in the window at the receipt time refused, for a day; the first sweep that reads the markers loads them.
 const pruneMedia=async()=>{
  const keep=new Set(media.map(mediaKey));for(const key of await repo.listDatasetMediaKeys())if(!keep.has(key))await repo.removeDatasetMedia(key);
  for(const path of [...refused.keys()])if(!refusedNow(path))refused.delete(path);
  // A marker that cannot be read or removed never stops the data sync: the receipt is then simply asked for, and a
  // failed first read is tried again at the next sweep.
  const stored=await repo.readDatasetMediaRefusals().catch(()=>null);if(!stored)return;
  const paths=new Map(media.map(path=>[mediaKey(path),path])),load=!refusalsLoaded;refusalsLoaded=true;
  for(const {key,version,savedAt} of stored){const path=paths.get(key);if(path!==undefined&&version===mediaVersion.get(path)&&refusalFresh(savedAt)){if(load)refused.set(path,{version,at:savedAt})}else await repo.removeDatasetMediaRefusal(key).catch(()=>{})}
 };
 // Cache availability and this sweep's completed work are independent. UX-HOLD-07: the shown progress follows the
 // data domains of the current cycle only; receipts download afterwards without the header progress.
 const progress=()=>{
  const core=cycleDomains.size?[...cycleDomains].reduce((sum,domain)=>sum+(cycleDone.has(domain)?1:fractions.get(domain)??0),0)/cycleDomains.size:1;
  const complete=[...cycleDomains].every(domain=>cycleDone.has(domain));
  progressFloor=Math.max(progressFloor,Math.max(0,Math.min(complete?100:99,100*core)));
  return complete?100:progressFloor;
 };
 // UX-HOLD-07: the banner, "Updated HH:MM" and readiness follow the data domains only. A receipt that
 // failed retries quietly in the background on the same back-off; it does not reopen preparation.
 const isMediaTask=(task:string)=>task.startsWith('/api/');
 const quietMedia=new Set<string>();
 const failedDomains=()=>domains.filter(domain=>failed.has(domain));
 const dataFlights=()=>[...active.keys()].filter(task=>!isMediaTask(task)).length;
 const domainRunning=()=>dataFlights()>0;
 // A chunked walk between two segments (its next segment queued with a kept partial) is still in flight for
 // refresh triggers: a poll or focus landing in that gap joins the cycle like one landing during a request.
 const walking=()=>domainRunning()||queue.some(task=>!isMediaTask(task)&&partials.has(task));
 const syncActive=()=>navigator.onLine&&!access.offlineOnly&&!paused&&!hidden()&&(active.size>0||queue.length>0&&(activitySnapshot()===0||!!requestedDomain));
 const status=()=>publish(repo.scopeName,{state:domains.every(domain=>completed.has(domain))&&media.every(path=>completed.has(path)||quietMedia.has(path)||refusedNow(path))?'ready':paused?'incomplete':queue.length||active.size?'preparing':'incomplete',dataReady:domains.every(domain=>completed.has(domain)),completed:completed.size,total:domains.length+media.length,progress:progress(),syncActive:!!syncActive(),domainsPending:!paused&&(domainRunning()||queue.some(task=>!isMediaTask(task))),updating:domains.every(domain=>completed.has(domain))&&!!syncActive(),updateFailed:domains.every(domain=>completed.has(domain))&&failedDomains().length>0,failedDomains:failedDomains().join(','),lastChecked,foreground:requestedDomain!==null,fullSync:forceWalk.size>0,dataCheckDomains:DATASET_RECONCILE_DOMAINS.filter(domain=>dataCheck.some(flag=>flag.domain===domain)).join(','),dataCheckAt:dataCheck.length?Math.max(...dataCheck.map(flag=>flag.checkedAt)):null,dataCheckNotice,chunks:[...chunkCounts.values()].reduce((sum,count)=>sum+count,0),activity:[...[...active.keys()].filter(task=>!isMediaTask(task)).sort(),...([...active.keys()].some(isMediaTask)?['receipts']:[]),...(reconcileRunning?['reconcile']:[])].join(',')});
 const ready=(domain:string,changed:boolean)=>window.dispatchEvent(new CustomEvent('mw-offline-dataset-ready',{detail:{scopeName:repo.scopeName,domain,changed}}));
 const failedEvent=(domain:string)=>window.dispatchEvent(new CustomEvent('mw-offline-dataset-failed',{detail:{scopeName:repo.scopeName,domain}}));
 const stale=(domain:string)=>Date.now()-(domainChecked.get(domain)??0)>=DATASET_RECHECK_MIN_MS;
 // Back-off bookkeeping: a failed task is waiting until its next retry time.
 const waiting=(task:string)=>failed.has(task)&&(backoff.get(task)?.next??0)>Date.now();
 // R163 quiet retry: holds keeps a re-queued domain from starting before its time (one timer for the earliest);
 // quietUsed: domains that had their quiet retry, or failed visibly, since their last success.
 const holds=new Map<string,number>(),quietUsed=new Set<string>();let holdTimer:ReturnType<typeof setTimeout>|undefined;
 const held=(task:string)=>(holds.get(task)??0)>Date.now()||suspended.has(task)&&hidden();
 const armHold=()=>{if(holdTimer){clearTimeout(holdTimer);holdTimer=undefined}if(stopped||!holds.size)return;const due=Math.min(...holds.values());holdTimer=setTimeout(()=>{holdTimer=undefined;for(const [task,at] of [...holds])if(at<=Date.now())holds.delete(task);armHold();void pump()},Math.max(0,due-Date.now()))};
 const releaseHolds=()=>{if(!holds.size)return;holds.clear();armHold()};
 const succeeded=(task:string)=>{failed.delete(task);backoff.delete(task);quietMedia.delete(task);if(holds.delete(task))armHold();quietUsed.delete(task);suspensions.delete(task);walkRestarts.delete(task);if(!isMediaTask(task)){diag.reported.delete(task);const value=domainDiagnostics(diag,task);value.lastSuccessAt=Date.now()}};
 // R133: one dataset-failed client event per domain and distinct code (the status when there is none) until the domain
 // succeeds, so a long outage alternating statuses does not fill the log; background failures included, never a receipt
 // or the offline path.
 // R195: a local failure without a code of its own ('client') also names the error's class and the step it was in
 // ('200 client TypeError apply 12ms'); the class is part of the once-per-domain key. No message text is kept.
 type Failure={status:number;code:string|null;durationMs:number|null;name?:string;stage?:DatasetStage};
 const failureMessage=({status,code,durationMs,name,stage}:Failure)=>status+(code?' '+code:'')+(name?' '+name+' '+(stage??'local'):'')+(durationMs!==null?' '+durationMs+'ms':'');
 const reportFailure=(task:string,failure:Failure)=>{const key=(failure.code??'status '+failure.status)+(failure.name?' '+failure.name:''),seen=diag.reported.get(task)??new Set<string>();if(seen.has(key))return;seen.add(key);diag.reported.set(task,seen);recordClientEvent({kind:'dataset-failed',code:task,message:failureMessage(failure)})};
 const noteFailure=(task:string,failure:Failure)=>{const value=domainDiagnostics(diag,task);value.lastFailureAt=Date.now();value.failures++;value.lastStatus=failure.status;value.lastCode=failure.code;if(failure.name){value.lastErrorName=failure.name;value.lastErrorStage=failure.stage??null}};
 const fail=(task:string,failure?:Failure)=>{failed.add(task);if(walkOwner===task)walkOwner=null;if(isMediaTask(task))quietMedia.add(task);else quietUsed.add(task);const attempts=(backoff.get(task)?.attempts??0)+1;backoff.set(task,{attempts,next:Date.now()+DATASET_RETRY_BACKOFF_MS[Math.min(attempts,DATASET_RETRY_BACKOFF_MS.length)-1]});
  if(!isMediaTask(task)&&failure){noteFailure(task,failure);reportFailure(task,failure)}};
 // R163: a transient failure of a data domain (no answer, timeout, 5xx, or an ok answer this client rejected for a reason
 // other than authorization or a missing revision) is retried once, quietly: diagnostics and a dataset-retry event, no
 // failed state, back-off or give-up; the task stays queued (the cycle stays open) and starts once its hold ends.
 const quietRetry=(task:string,failure:Failure)=>{
  if(isMediaTask(task)||paused||stopped||quietUsed.has(task)||failed.has(task))return false;
  const transient=failure.code==='network'||failure.code==='timeout'||failure.status>=500||failure.status>=200&&failure.status<300&&failure.code!=='not_authorized'&&failure.code!=='no_revision';
  if(!transient)return false;
  quietUsed.add(task);noteFailure(task,failure);recordClientEvent({kind:'dataset-retry',code:task,message:failureMessage(failure)});
  holds.set(task,Date.now()+DATASET_QUIET_RETRY_MS);queue=queue.filter(queued=>queued!==task);enqueue(task,true);armHold();return true;
 };
 const resetBackoff=()=>{backoff.clear();if(retryTimer){clearTimeout(retryTimer);retryTimer=undefined}};
 // One timer for the earliest due failed task; resume() then re-queues only the due ones.
 const retryLater=()=>{if(stopped||!navigator.onLine||paused||!failed.size)return;const due=Math.min(...[...failed].map(task=>backoff.get(task)?.next??0));if(retryTimer)clearTimeout(retryTimer);retryTimer=setTimeout(()=>{retryTimer=undefined;resume()},Math.max(0,due-Date.now()))};
 const enqueue=(task:string,first=false)=>{if(queue.includes(task))return;first?queue.unshift(task):queue.push(task)};
 // New work starts after a short settle delay; the next segment of a walk in progress starts at once (R078).
 // R171: a computer's hidden page starts it at once (a microtask, not a timer the browser throttles while hidden); pump
 // never schedules itself, so nothing pickable means nothing runs until the next trigger.
 let soon=false;
 const schedule=()=>{if(stopped||timer||soon)return;if(reallyHidden()&&backgroundSync){soon=true;void Promise.resolve().then(()=>{soon=false;void pump()});return}timer=setTimeout(()=>{timer=undefined;void pump()},200)};
 const addMedia=()=>{if(domains.every(domain=>completed.has(domain)))for(const path of media)if(!completed.has(path)&&!failed.has(path)&&!refusedNow(path))enqueue(path)};
 const forget=async(task:string)=>{partials.delete(task);knownWalks.delete(task);if(walkOwner===task)walkOwner=null;await repo.discardDatasetProgress(task)};
 // The receipt window moves with time: recompute it whenever the records check completes.
 const refreshMedia=async(records:any)=>{const oldVersions=new Map(mediaVersion);mediaVersion.clear();media=mediaKeys(records);for(const path of media)if(oldVersions.get(path)!==mediaVersion.get(path)){completed.delete(path);succeeded(path)}await pruneMedia()};
 const giveUp=(task:string)=>{if(task===requestedDomain)failedEvent(task)};
 // R078 item 6: a bundle carrying an own write applied locally (own-write-apply.ts) is never confirmed by an
 // unchanged answer: its check walks, and the server's rows replace the local ones.
 const localPatch=(bundle:any)=>Array.isArray(bundle?.localPending)&&bundle.localPending.length>0;
 // Data domains whose unchanged check a records versions answer can stand in for.
 const versionPeer=(task:string)=>task==='collection'||task==='cash'||task==='management';
 // A queued peer domain whose stored complete bundle already has the reported source version needs no
 // request of its own: it is checked, unchanged (UX-REFRESH-02: the bundle is not rewritten).
 async function applyVersions(versions:any){
  if(!versions||typeof versions!=='object'||Array.isArray(versions))return;
  for(const domain of domains.filter(versionPeer)){
   const version=versions[domain];if(typeof version!=='string'||!/^[a-f0-9]{64}$/.test(version)||!queue.includes(domain)||active.has(domain)||partials.has(domain))continue;
   const [bundle,partial]=await Promise.all([repo.readDataset(domain),repo.readDatasetProgress(domain)]);
   if(stopped||!queue.includes(domain)||active.has(domain)||forceWalk.has(domain)||partial||!bundle?.complete||bundle.cacheStale||localPatch(bundle)||bundle.sourceVersion!==version)continue;
   queue=queue.filter(queued=>queued!==domain);completed.add(domain);cycleDone.add(domain);succeeded(domain);changedRetries.delete(domain);domainChecked.set(domain,Date.now());
   if(domain===requestedDomain)requestedDomain=null;
   ready(domain,false);
  }
 }
 async function initialize(){if(initializing)return;initializing=true;try{
  if(!await repo.syncAuthorized()){paused=true;status();return}
  dataCheck=await repo.readReconcileFlags().catch(()=>[]);
  beginCycle();
  for(const domain of domains){const [bundle,partial]=await Promise.all([repo.readDataset(domain),repo.readDatasetProgress(domain)]);if(stopped)return;
   // A reconciliation heal (needsWalk) survives a reload: the domain walks from the start, never a delta.
   if(bundle?.complete&&bundle.needsWalk===true)forceWalk.add(domain);
   if(bundle?.complete){completed.add(domain);if(domain==='records'){mediaVersion.clear();media=mediaKeys(bundle);await pruneMedia()}}
   // A day change's first chunk is protocol 4 (Chase on 825fdc1): its partial resumes like a protocol 3 one.
   if(partial&&bundle?.complete&&partial.protocolVersion!==3&&!(partial.protocolVersion===4&&partial.dayChange))await repo.discardDatasetProgress(domain);else if(partial)knownWalks.add(domain);
   if(partial?.chunks)chunkCounts.set(domain,partial.chunks);
   if(partial?.progress?.total>0)fractions.set(domain,Math.min(.99,partial.progress.completed/partial.progress.total));
   if(navigator.onLine&&!access.offlineOnly){enqueue(domain)}
  }
  for(const path of media){const saved=await repo.readDatasetMedia(mediaKey(path));if(stopped)return;if(saved&&saved.savedAt>=(mediaVersion.get(path)??Infinity))completed.add(path)}
  initialized=true;paused=!navigator.onLine||!!access.offlineOnly;addMedia();status();schedule();
 }catch{paused=true;status()}finally{initializing=false}}
 // Picks the next task that may start now, or nothing. Data domains come first (two at a time); a
 // receipt never delays them. While the user is busy (a live read in flight) or the app is hidden,
 // only a domain a screen is waiting on runs.
 const pick=():string|undefined=>{
  const startable=(task:string)=>!active.has(task)&&!held(task)&&!(versionsPending&&versionPeer(task)&&task!==requestedDomain);
  // R195: at most one walking domain in flight; `turn` is the walking domain that may start now. UX-R195-02 (a chunk
  // took 2-16 s in PROD, up to the 25 s timeout): the walking domain a screen waits for does not wait for another
  // domain's chunk; it starts beside the walk in flight, on the second data flight (DATASET_DATA_FLIGHTS still bounds
  // it, never one domain twice), and never becomes the walk owner. Without a waiting screen: one walk at a time.
  const walks=queue.filter(task=>isWalk(task)&&startable(task));
  const turn=requestedDomain&&walks.includes(requestedDomain)?requestedDomain:[...active.keys()].some(isWalk)?undefined:walkOwner&&walks.includes(walkOwner)?walkOwner:walks[0];
  const free=(task:string)=>startable(task)&&(!isWalk(task)||task===turn);
  const take=(index:number)=>{const task=queue.splice(index,1)[0];if(isWalk(task)&&task!==requestedDomain)walkOwner=task;return task};
  if(activitySnapshot()>0||hidden()){
   const index=requestedDomain?queue.indexOf(requestedDomain):-1;
   return index>=0&&free(requestedDomain!)&&dataFlights()<DATASET_DATA_FLIGHTS?take(index):undefined;
  }
  const index=queue.findIndex(task=>!isMediaTask(task)&&free(task));
  if(index>=0)return dataFlights()<DATASET_DATA_FLIGHTS?take(index):undefined;
  if(active.size||queue.some(task=>!isMediaTask(task)))return undefined;
  return queue.shift();
 };
 async function pump(){
  if(stopped)return;
  if(!initialized){await initialize();return}
  if(!navigator.onLine||access.offlineOnly){paused=true;status();return}
  if((activitySnapshot()>0||hidden())&&!requestedDomain){status();return;}
  addMedia();if(!queue.length){status();return}
  if(!await repo.syncAuthorized()){paused=true;if(requestedDomain&&!active.has(requestedDomain)){reportFailure(requestedDomain,{status:0,code:'not_authorized',durationMs:null});failedEvent(requestedDomain)}status();return}if(stopped)return;paused=false;
  // Picking is synchronous: overlapping pumps never start the same task twice or exceed the limits.
  for(let task=pick();task!==undefined;task=pick())void run(task);
  status();
 }
 async function run(task:string){
  const isMedia=isMediaTask(task),flight=new AbortController(),mediaAt=isMedia?mediaVersion.get(task):undefined;active.set(task,flight);suspended.delete(task);
  const startedAt=Date.now(),record=isMedia?null:domainDiagnostics(diag,task);if(record){record.attempts++;record.lastAttemptAt=startedAt}
  let lastResponse:Response|null=null;
  // R163: a local rejection names its reason (a fixed code) with the status of the last answer (0 before any answer).
  const refuse=(code:string)=>datasetFailure(lastResponse?.status??0,code);
  // A body that cannot be read as JSON; an abort while reading it stays the timeout.
  const readJson=(response:Response)=>response.json().catch(error=>{throw flight.signal.aborted?error:refuse('invalid_json')});
  let quiet=false;
  // A starting records check also asks for the other domains' versions (applyVersions).
  const forced=forceWalk.has(task);
  let ownsVersions=false;if(task==='records'&&!forced&&!versionsPending&&queue.some(queued=>versionPeer(queued)&&!active.has(queued))){versionsPending=true;ownsVersions=true}
  const releaseVersions=()=>{if(!ownsVersions)return;ownsVersions=false;versionsPending=false;if(!stopped)void pump()};
  status();
  let timeout=setTimeout(()=>flight.abort(),REQUEST_TIMEOUT_MS);
  // R195: each request segment (the first request, each need round trip) has its own timer, start time and hidden mark.
  let segmentAt=Date.now(),segmentMark=hiddenMarks;
  const armTimeout=()=>{clearTimeout(timeout);timeout=setTimeout(()=>flight.abort(),REQUEST_TIMEOUT_MS);segmentAt=Date.now();segmentMark=hiddenMarks};
  // R195 diagnostics: the step this check is in (named when it fails locally) and where its time goes.
  let stage:DatasetStage='local',lapAt=Date.now(),timingKind='',errored=false;
  const timing:DatasetTimings={waitMs:0,bodyMs:0,needMs:0,applyMs:0,saveMs:0,needRounds:0,adopted:0},lap=()=>{const now=Date.now(),ms=now-lapAt;lapAt=now;return ms};
  // R217: dirty, the memoized partial was patched in place and not yet kept (partials.set) or committed; poisoned, a chunk
  // after the first could not be applied onto the saved partial.
  let softGiveUp=false,continued=false,dirty=false,poisoned=false;
  try{
   let revision=await repo.readRevision();if(revision===null||stopped)throw refuse('no_revision');
   // A read revision bump (own settled write) between or during chunks re-pins
   // the partial to the current revision and schedules one trailing recheck;
   // it never restarts the walk.
   // A bump with no invalidation event in this tab (another tab's write) rechecks every confirm domain.
   const seenInvalidations=invalidations,revisionMoved=()=>{if(invalidations!==seenInvalidations)recheckDomains.add(task);else recheck=true};
   const refreshRevision=async()=>{const current=await repo.readRevision();if(current===null||stopped)throw refuse('no_revision');if(current!==revision){revision=current;revisionMoved()}};
   const memo=isMedia?undefined:partials.get(task);
   const partial=isMedia?null:memo?memo.partial:await repo.readDatasetProgress(task);
   if(!isMedia&&!partial)knownWalks.delete(task);
   let bundle=isMedia?null:memo?memo.bundle:await repo.readDataset(task);
   // Cursor of the durable progress row (the commit below expects it), not of the in-memory partial.
   const durable:string|null=memo?memo.saved:partial?.nextCursor??null;
   const base=partial?.base??datasetBase(bundle),delta=!!bundle?.complete;
   if(partial&&(partial.base??null)!==datasetBase(bundle)){await forget(task);enqueue(task);return}
   // A full sync restarts a walk that began before it (that walk may have started as a delta or a check).
   if(forced&&partial&&!partial.forced){await forget(task);enqueue(task,true);continued=true;return}
   const path=isMedia?task:task==='notifications'?'/api/notifications/offline-dataset':'/api/offline-dataset?domain='+task,url=new URL(path,access.origin);if(!isMedia){url.searchParams.set('protocol',delta?'3':'2');if(!delta&&partial?.nextCursor)url.searchParams.set('cursor',partial.nextCursor);}
   if(isMedia){if(refusedNow(task)){succeeded(task);return}const saved=await repo.readDatasetMedia('blob:'+url.href);if(saved&&saved.savedAt>=(mediaVersion.get(task)??Infinity)){completed.add(task);succeeded(task);return}}
   // Levels: 4 dates and day-change cursors (R078), 3 since (records v4), 2 versions, 1 acceptChanged.
   // Level 5: row deltas for collection and cash (replaceWhere, scope).
   // Level 6: a delta's values inline (one request, no need round trip).
   const level=pathLevels.get(url.pathname)??6,dates=level>=4&&task!=='notifications',rowDeltas=level>=5&&DATASET_ROW_DELTA_DOMAINS.includes(task),inlineValues=level>=6&&task!=='notifications',askVersions=ownsVersions&&delta&&!partial&&level>=2;
   // R078 protocol v4: a complete records bundle asks for the records changed since its change cursor.
   // A day change (level 4) also uses the change cursor of cash and management bundles.
   const since=delta&&!partial&&!forced&&!walkNext.has(task)&&(task==='records'&&level>=3||dates&&DATASET_DAY_DOMAINS.includes(task)||rowDeltas)&&validChangeCursor(bundle?.changes)?bundle.changes:null;
   if(!askVersions)releaseVersions();
   stage='token';const token=await access.token().catch(()=>{throw refuse('token_failed')});if(stopped||flight.signal.aborted)throw Error();
   // R133: a request that got no answer (not the timeout) is a network failure, status 0.
   const answered=(request:Promise<Response>)=>request.catch(error=>{throw flight.signal.aborted?error:datasetFailure(0,'network')});
   // plain (R195): a need request completing an answer that is not a v4 delta sends no change cursor, so the server goes
   // straight to that walk chunk instead of trying the targeted delta (5 s) again; dates stays (the hashes depend on it).
   const fetchSegment=(need:string[]=[],plain=false)=>answered(fetch(url,{method:delta?'POST':'GET',...(!delta?{}:{body:JSON.stringify({cursor:partial?.nextCursor??null,need,sourceVersion:forced||localPatch(bundle)?null:bundle?.sourceVersion??null,...(level>=1?{acceptChanged:true}:{}),...(askVersions&&!need.length?{versions:true}:{}),...(since&&!plain?{since}:{}),...(dates?{dates:true}:{}),...(rowDeltas?{rowDeltas:true}:{}),...(inlineValues?{inlineValues:true}:{})})}),signal:flight.signal,headers:{Authorization:'Bearer '+token,...(!delta?{}:{'Content-Type':'application/json'})},credentials:'omit',cache:'no-store',redirect:'error'}));
   // Legacy 409: the final chunk is lost, so the walk restarts once; a repeat is
   // not a failure (saved data stays available, the next check walks again).
   const changedOnServer=async()=>{await forget(task);fractions.delete(task);chunkCounts.delete(task);const retries=changedRetries.get(task)??0;if(retries<1){changedRetries.set(task,retries+1);enqueue(task);return}softGiveUp=true;cycleDone.add(task);if(bundle?.complete)ready(task,false);else giveUp(task)};
   stage='request';lap();let response=await fetchSegment();lastResponse=response;timing.waitMs=lap();
   if(response.status===401||response.status===403){access.authFailure(response.status);paused=true;throw datasetFailure(response.status,null)}
   // Only a definitive refusal is remembered: 422 with the code receipt_reference_unsupported, for the receipt time
   // asked for. Any other answer (503, another 4xx, a timeout, a lost connection) retries on the usual back-off.
   if(isMedia&&response.status===422&&(await response.json().catch(()=>null))?.code==='receipt_reference_unsupported'){
    // A receipt that changed while it was asked for is not marked: it is queued again at its new receipt time.
    if(mediaAt===undefined||mediaVersion.get(task)!==mediaAt)return;
    if(!await repo.saveDatasetMediaRefusal('blob:'+url.href,mediaAt))throw refuse('save_refused');
    if(stopped)return;refused.set(task,{version:mediaAt,at:Date.now()});succeeded(task);return;
   }
   if(response.status===400&&delta&&level>0){const error=await response.json().catch(()=>({}));if(error?.code==='invalid_request'){pathLevels.set(url.pathname,inlineValues?5:rowDeltas?4:level>=4?3:since?2:askVersions?1:0);enqueue(task,true);continued=true;return}throw datasetFailure(400,error?.code)}
   if(response.status===409&&!isMedia){const error=await response.json().catch(()=>({}));if(error?.code==='dataset_changed'){await changedOnServer();return}throw datasetFailure(409,error?.code)}
   if(!response.ok)throw isMedia?datasetFailure(response.status,null):await failureOf(response);stage='body';let value=isMedia?await response.blob():await readJson(response);timing.bodyMs=lap();stage='apply';
   // R196: the 25 s timer covers a request up to its parsed answer, not the work on the device that follows (hashing and
   // applying a larger inline chunk on a phone); it is armed again only around the next request (armTimeout). The R195
   // cut-off test is unaffected: only a timeout, a lost connection or an unreadable body can be one, and none of them
   // happens after this point without a new request.
   clearTimeout(timeout);
   if(stopped||flight.signal.aborted)throw Error();if(!await repo.syncAuthorized())throw refuse('not_authorized');
   await refreshRevision();
   if(askVersions){try{if(value?.schemaVersion===3)await applyVersions(value.versions)}catch{/* The peers then check on their own. */}releaseVersions()}
   let full=value;
   // schemaVersion 4: a records delta since the bundle's change cursor (complete, applied onto the bundle), or a
   // day change (dayChange: possibly several chunks, applied onto the bundle's kept keys).
   // R195: both follow the answer the need round trip adopts (let).
   let v4=!isMedia&&value.schemaVersion===4&&value.delta===true&&!!since,day=v4&&value.dayChange!==undefined?value.dayChange:null;
   if(!isMedia&&(value.schemaVersion===3||v4)){
    if(value.unchanged){
     if(value.domain!==task||!value.complete||value.nextCursor!==null||!bundle?.complete||partial||value.sourceVersion!==bundle.sourceVersion)throw refuse('invalid_unchanged');
     // UX-REFRESH-02: a current bundle is not rewritten; only the check time is recorded.
     // A bundle without a change cursor takes the one of this check once (protocol v4 starts from it).
     const cursor=!bundle.changes&&validChangeCursor(value.changes)?{changes:value.changes}:null;timingKind='unchanged';timing.applyMs+=lap();stage='save';
     if((bundle.cacheStale||cursor)&&!await repo.saveDataset(task,{...bundle,cacheStale:false,...cursor},revision,null,base,!!bundle.cacheStale))throw refuse('save_refused');
     timing.saveMs+=lap();completed.add(task);cycleDone.add(task);succeeded(task);changedRetries.delete(task);domainChecked.set(task,Date.now());if(forced)forceWalk.delete(task);
     if(task==='records')await refreshMedia(bundle);
     ready(task,false);return;
    }
    const indexed=valueIndexes.get(task);
    const values=indexed?.base===datasetBase(bundle)?indexed.values:await indexDataset(bundle);
    valueIndexes.set(task,{base:datasetBase(bundle),values});Object.assign(values,partial?.contentValues??{});
    // R195 (owner's iPhone, R194: 7 of 13 failed checks were 200 manifest_changed): the need round trip adopts the newest
    // answer. Values are content-addressed and hash-verified and each answer is consistent in itself, so the newest
    // answer with verified values is as good as a first answer: its patches, generation and cursors replace the earlier
    // ones (the versions shortcut and the unchanged branch above stay with the first answer). Bounded: NEED_ADOPT_MAX
    // differing answers per check; a round with the same manifest must shrink the missing list. A walk in progress keeps
    // its generation (the end-of-walk `changed` check covers a walk torn between chunks).
    for(let fetched=false,lastMissing=-1;;){
     if(!Array.isArray(value.patches))throw refuse('invalid_manifest');
     const refs=value.patches.flatMap((patch:any)=>patch.refs??[]);
     if(refs.some((ref:any)=>typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref)))throw refuse('invalid_reference');
     // Inline values (level 6) are verified like fetched ones; a missing or wrong one is asked for with need. A value
     // of a need answer whose hash does not match is invalid_content.
     const wanted=new Set<string>(refs);
     for(const [hash,item] of Object.entries(value.values??{})){if(fetched){if(await valueHash(item)!==hash)throw refuse('invalid_content');values[hash]=item}else if(!(hash in values)&&wanted.has(hash)&&await valueHash(item)===hash)values[hash]=item}
     const missing=[...new Set<string>(refs.filter((ref:string)=>!(ref in values)))];
     if(!missing.length)break;
     if(lastMissing>=0&&missing.length>=lastMissing)throw refuse('missing_content');
     // Content re-requests are extra round trips, each with its own timeout. The server caps one need list at
     // NEED_BATCH hashes; the rest follows in the next round.
     timing.applyMs+=lap();stage='need';armTimeout();
     response=await fetchSegment(missing.slice(0,NEED_BATCH),!v4);lastResponse=response;
     if(response.status===401||response.status===403){access.authFailure(response.status);paused=true;throw datasetFailure(response.status,null)}
     if(response.status===409){await changedOnServer();return}
     if(!response.ok)throw await failureOf(response);const batch=await readJson(response);clearTimeout(timeout);
     timing.needRounds++;timing.needMs+=lap();stage='apply';
     if(!batch||typeof batch!=='object'||batch.unchanged)throw refuse('manifest_changed');
     const batchV4=batch.schemaVersion===4&&batch.delta===true&&!!since;
     if(batch.schemaVersion!==3&&!batchV4)throw refuse('unsupported_protocol');
     if(partial&&batch.generation!==partial.generation)throw refuse('generation_changed');
     if(JSON.stringify(batch.patches)!==JSON.stringify(value.patches)){if(timing.adopted>=NEED_ADOPT_MAX)throw refuse('manifest_changed');timing.adopted++;lastMissing=-1}else lastMissing=missing.length;
     value=batch;fetched=true;v4=batchV4;day=v4&&value.dayChange!==undefined?value.dayChange:null;
    }
    if(stopped||flight.signal.aborted)throw Error('Stale delta response');if(!await repo.syncAuthorized())throw refuse('not_authorized');
    await refreshRevision();
    const contentValues:Record<string,any>={...(v4?bundle.contentValues:partial?.contentValues)};
    const patches=value.patches.map((patch:any)=>{
     if(!Array.isArray(patch.refs)||patch.refs.some((ref:string)=>!(ref in values))||!rowsMode(patch.mode)&&patch.refs.length!==1)throw refuse('missing_content');
     for(const ref of patch.refs)contentValues[ref]=values[ref];
     return {...patch,value:rowsMode(patch.mode)?patch.refs.map((ref:string)=>hydrateValue(values[ref],value.asOf,dates?value.businessDate:null)):hydrateValue(values[patch.refs[0]],value.asOf,dates?value.businessDate:null)};
    });
    value={...value,patches,contentValues};
   }else if(!isMedia&&(delta||value.schemaVersion!==2))throw refuse('unsupported_protocol');
   // R064 torn commit: the server finished the walk but its source changed under
   // it. Keep the bundle without a source version and recheck (bounded).
   const torn=!isMedia&&value.complete===true&&value.changed===true;
   if(!isMedia){
    if(value.domain!==task||typeof value.generation!=='string'||!Array.isArray(value.patches)||typeof value.complete!=='boolean'||value.complete!==(value.nextCursor===null)||partial&&partial.generation!==value.generation)throw refuse('invalid_segment');
    // The memoized partial was already handed to IndexedDB by value, or was never
    // stored; mutating it in place is safe. A durable partial read back is cloned once.
    if(!day&&(value.dayChange?.from??null)!==(partial?.dayChange?.from??null))throw refuse('invalid_segment');
    if(v4&&(!day&&(!value.complete||value.nextCursor!==null)||!validChangeCursor(value.changes)||value.sourceVersion!==null&&typeof value.sourceVersion!=='string'))throw refuse('invalid_delta');
    // A delta that moved a row to another owner cannot be applied (the old owner's rows are not re-read): walk.
    // R078 day change: kept keys stay (their business date moves to the new one), the server re-read the rest.
    // An invalid answer, a bundle key the server did not name, a kept key holding another date or a locally
    // applied own write: walk instead.
    let dayBase:any=null;
    if(day){
     try{
      if(!day||typeof day!=='object'||day.from!==bundle.businessDate||day.from!==since.businessDate||typeof value.businessDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.businessDate)||value.businessDate<=day.from||!dayKeyList(day.keep)||!dayKeyList(day.reread)||localPatch(bundle)||!dayKeysCovered(bundle.data,day.keep,day.reread))throw Error('Invalid day change');
      dayBase=moveBusinessDate(bundle.data,day.from,value.businessDate,day.keep);
     }catch{walkNext.add(task);enqueue(task,true);continued=true;return}
    }
    // A collection or cash delta names the rows it re-read (scope); a changed row stored outside it moved: walk.
    if(v4&&(deltaMovesRows(bundle.data,value.patches)||deltaScopeMoves(bundle.data,value.scope))){walkNext.add(task);enqueue(task,true);continued=true;return}
    const data=day?dayBase:v4?structuredClone(bundle.data):memo?partial?.data??{}:structuredClone(partial?.data??{});
    // R217 (owner's iPhone, R216): a chunk read after the source changed under the walk can address a path the saved partial
    // does not have; resuming that cursor fails the same way forever, so the catch below forgets the partial (poisoned).
    dirty=!!memo;try{for(const patch of value.patches)applyDatasetPatch(data,patch)}catch(error){poisoned=!!partial;throw error}
    // R197: how this bundle is written (the heal-time diff reports it for the bundle a later heal replaces).
    full={schemaVersion:1,writtenBy:(localPatch(bundle)?'patch,':'')+(day||partial?.dayChange?'day':v4?'delta':'walk'),...(forced&&(!partial||partial.forced)?{forced:true}:{}),...(day||partial?.dayChange?{dayChange:{from:day?day.from:partial.dayChange.from}}:{}),...(v4||value.changes||partial?.changes?{changes:v4?value.changes:partial?.changes??(validChangeCursor(value.changes)?value.changes:null)}:{}),protocolVersion:value.schemaVersion,base,sourceVersion:torn?null:value.sourceVersion,contentValues:value.contentValues,domain:task,businessDate:value.businessDate,asOf:value.asOf,startedAt:partial?.startedAt??value.startedAt??value.asOf,generation:value.generation,complete:value.complete,data,chunks:(partial?.chunks??0)+1,nextCursor:value.nextCursor,progress:value.progress};
    // An own write applied locally (item 6) is settled once no locally patched row remains; otherwise the
    // next check walks (no change cursor, no source version) so the server's rows replace every local one.
    if(v4&&localPatch(bundle)){if(hasLocalRows(full.data))Object.assign(full,{localPending:bundle.localPending,changes:null,sourceVersion:null})}
    if(value.complete){delete full.forced;delete full.dayChange}
    if(!value.complete){
     if(!value.nextCursor||value.nextCursor===partial?.nextCursor)throw refuse('cursor_not_advanced');
     // R078: persist the first chunk of a walk (a resume point), then every few chunks, and before a pause.
     const unsaved=(memo?.unsaved??0)+1,save=durable===null||unsaved>=DATASET_PROGRESS_SAVE_CHUNKS||reallyHidden()||!navigator.onLine;
     timingKind=day||partial?.dayChange?'day':'walk';timing.applyMs+=lap();stage='save';
     if(save&&!await repo.saveDatasetProgress(task,full,revision,durable))throw refuse('progress_refused');
     timing.saveMs+=lap();
     partials.set(task,save?{partial:full,bundle,saved:full.nextCursor,unsaved:0,revision}:{partial:full,bundle,saved:durable,unsaved,revision});dirty=false;
     chunkCounts.set(task,full.chunks);if(value.progress?.total>0)fractions.set(task,Math.min(.99,value.progress.completed/value.progress.total));
     // The next segment of a walk in progress goes first and starts without the settle delay.
     // R195: a chunk that arrived ends a run of cut-off requests ("in a row" counts consecutive ones only).
     suspensions.delete(task);enqueue(task,true);continued=true;return;
    }
    // Commit against the durable bundle, not a memoized copy of it.
    if(memo){bundle=await repo.readDataset(task);if((partial.base??null)!==datasetBase(bundle))throw refuse('base_changed')}
   }
   const dataChanged=!isMedia&&JSON.stringify(canonicalValue(bundle?.data))!==JSON.stringify(canonicalValue(full.data));
   // UX-REFRESH-02: a single-chunk check that changed nothing (notifications has no source
   // watermark and re-sends its content each time) keeps the stored bundle as it is.
   const keep=!isMedia&&!v4&&!dataChanged&&!torn&&!partial&&!!bundle?.complete&&!bundle.cacheStale&&full.sourceVersion===bundle.sourceVersion&&full.businessDate===bundle.businessDate;
   timingKind=day||partial?.dayChange?'day':v4?'delta':'walk';timing.applyMs+=lap();stage='save';
   const saved=isMedia?await repo.saveDatasetMedia('blob:'+url.href,value,revision):keep||await repo.saveDataset(task,full,revision,durable,base,dataChanged||!!bundle?.cacheStale);if(!saved)throw refuse('save_refused');timing.saveMs+=lap();dirty=false;partials.delete(task);knownWalks.delete(task);if(walkOwner===task)walkOwner=null;if(!isMedia&&full.chunks)chunkCounts.set(task,full.chunks);
   // R197: a heal walk committed: what it changed in the mismatched keys is recorded (counts and field names only; the
   // last DATASET_HEAL_DIFFS in IndexedDB meta, one reconcile-diff client event). Evidence only: it never fails the sync.
   if(!isMedia&&!keep&&bundle?.needsWalk===true&&Array.isArray(bundle.healKeys)){try{
    const entry:DatasetHealDiff={domain:task,at:Date.now(),writtenBy:typeof bundle.writtenBy==='string'&&/^[a-z,]{1,20}$/.test(bundle.writtenBy)?bundle.writtenBy:'unknown',keys:datasetHealDiff(bundle.data,full.data,bundle.healKeys)};
    await repo.saveReconcileDiffs([...await repo.readReconcileDiffs(),entry].slice(-DATASET_HEAL_DIFFS));
    recordClientEvent({kind:'reconcile-diff',code:task,message:entry.keys.map(item=>item.key).join(',')});
   }catch{/* The heal itself is done. */}}
   if(stopped)return;completed.add(task);cycleDone.add(task);queue=queue.filter(queued=>queued!==task);succeeded(task);if(!v4)walkNext.delete(task);if(forced)forceWalk.delete(task);if(task==='records')await refreshMedia(full);
   if(!isMedia){
    domainChecked.set(task,Date.now());
    if(torn){const retries=changedRetries.get(task)??0;if(retries<2){changedRetries.set(task,retries+1);recheckDomains.add(task)}}else changedRetries.delete(task);
    ready(task,dataChanged);
   }
  }catch(error){errored=true;if(!stopped){
   // Keep the chunks this walk applied in memory: a failed segment resumes after them.
   // R195: whether the background cut this segment off is decided now, before the progress save below is awaited (a
   // slow save must not make an on-time timeout look late).
   const cut=cutOff(segmentAt,segmentMark,REQUEST_TIMEOUT_MS),cutMs=Date.now()-segmentAt;
   // R217: a memoized partial patched in place (dirty) is neither saved nor resumed: the walk resumes from the durable row,
   // so no chunk is applied twice. A poisoned partial is forgotten (memory and durable row) and the walk restarts below.
   const kept=dirty||poisoned?undefined:partials.get(task);partials.delete(task);
   if(poisoned){try{await forget(task)}catch{/* A durable row left behind fails its next chunk again and restarts the walk. */}fractions.delete(task);chunkCounts.delete(task)}else if(kept||dirty)knownWalks.add(task);
   if(kept?.unsaved){try{const current=await repo.readRevision();if(current!==null&&await repo.saveDatasetProgress(task,kept.partial,current,kept.saved)&&current!==kept.revision)recheckDomains.add(task)}catch{/* The durable row stays at its earlier cursor. */}}
   // R133: the status and code of the failure; an abort is the request timeout here (offline and stop are handled apart).
   const tagged=error instanceof Error&&typeof (error as DatasetFailure).status==='number'?error as DatasetFailure:null;
   const errorName=typeof (error as {name?:unknown})?.name==='string'&&/^[A-Za-z]{1,40}$/.test((error as {name:string}).name)?(error as {name:string}).name:'Error';
   const failure:Failure={status:tagged?tagged.status:flight.signal.aborted?0:lastResponse?.status??0,code:tagged?tagged.code:flight.signal.aborted?'timeout':'client',durationMs:Date.now()-startedAt,...(!tagged&&!flight.signal.aborted?{name:errorName,stage}:{})};
   if(!navigator.onLine||flight.signal.aborted&&flight.signal.reason==='offline'){enqueue(task);paused=!navigator.onLine||!!access.offlineOnly}
   // R195 (UX-R195-01): cut off by the background, not by the server. The domain stays queued with its partial (the
   // cycle, the header progress and "Updated HH:MM" behave as for a walk in progress) and is asked again: no failure, no
   // hold, no back-off, and the R163 quiet retry is not used up. On a hidden phone it waits until the page is shown.
   // A body cut off while it was read (invalid_json) counts like a timeout or a lost connection here, and only here.
   else if(!isMedia&&cut&&(failure.code==='timeout'||failure.code==='network'||failure.code==='invalid_json')&&(suspensions.get(task)??0)<DATASET_SUSPEND_MAX){
    suspensions.set(task,(suspensions.get(task)??0)+1);domainDiagnostics(diag,task).interruptions++;recordClientEvent({kind:'dataset-retry',code:task,message:'0 suspended '+cutMs+'ms'});
    if(hidden())suspended.add(task);enqueue(task,true);quiet=true;
   }
   // R217: the first poisoned chunk restarts the walk from the start once, quietly (diagnostics and a dataset-retry event, no
   // failed state or back-off; the R163 quiet retry is not used up); a walk poisoned again fails as usual.
   else if(poisoned&&(walkRestarts.get(task)??0)<1){walkRestarts.set(task,1);noteFailure(task,failure);recordClientEvent({kind:'dataset-retry',code:task,message:failureMessage(failure)});enqueue(task);quiet=true}
   else if(quietRetry(task,failure))quiet=true;else{fail(task,failure);if(!isMedia)giveUp(task)}}}finally{
   clearTimeout(timeout);if(active.get(task)===flight)active.delete(task);releaseVersions();
   // A quiet retry keeps the failure's status and code (quietRetry recorded them); the task stays queued, so the
   // cycle, a full sync's forced walk, the requested domain and lastChecked below behave as for a walk in progress.
   if(record&&!stopped){record.lastDurationMs=Date.now()-startedAt;if(lastResponse&&!failed.has(task)&&!quiet){record.lastStatus=lastResponse.status;record.lastCode=null}
    // R195: the timings of a check that got an answer; the slowest one (by their sum) is kept since the app started.
    if(lastResponse){const total=(value:DatasetTimings)=>value.waitMs+value.bodyMs+value.needMs+value.applyMs+value.saveMs;record.lastTimings={...timing};if(!record.slowest||total(timing)>total(record.slowest))record.slowest={...timing,at:startedAt,kind:errored?'failed':timingKind||'other'}}}
   // A full sync requested while this check ran walks the domain next; a forced walk that failed ends its part of the full sync.
   if(!stopped&&forceWalk.has(task)){if(forced&&failed.has(task))forceWalk.delete(task);else if(!forced&&!queue.includes(task)&&!failed.has(task))enqueue(task,true)}if(!queue.includes(task)||failed.has(task)||softGiveUp){if(task===requestedDomain)requestedDomain=null}
   if(!stopped){
    addMedia();const dataBusy=domainRunning();
    if(!queue.length&&!dataBusy&&(recheck||recheckDomains.size)){const targets=recheck?[...new Set([...confirmDomains(),...recheckDomains])]:[...recheckDomains];if(recheck&&!targets.includes('management'))managementDue=true;recheck=false;recheckDomains.clear();beginCycle(targets,'invalidate');for(const domain of targets)enqueue(domain)}
    if(!isMedia&&!dataBusy&&!queue.some(queued=>!isMediaTask(queued))&&!failedDomains().length&&domains.every(domain=>completed.has(domain)))lastChecked=Date.now();
    if(!isMedia&&!dataBusy&&!queue.some(queued=>!isMediaTask(queued)))closeCycle();
    status();if(queue.length&&!paused){if(continued)void pump();else schedule()}else if(failed.size)retryLater();else if(!active.size)void maybeReconcile()
   }
  }
 }
 const request=(event?:Event)=>{if(stopped)return;const detail=(event as CustomEvent|undefined)?.detail;const priority=domains.includes(detail?.domain)?detail.domain:undefined;
  // A background prepare (a page served from the local bundle) is throttled like focus and
  // waits for a failed domain's back-off; an explicit request retries failed work at once.
  const background=!!detail?.background,trigger:DatasetCycleTrigger=detail?.full?'full':detail?.all?'tap':'screen';
  if(background&&priority&&(waiting(priority)||completed.has(priority)&&!failed.has(priority)&&!stale(priority)))return;
  if(!background&&retryTimer){clearTimeout(retryTimer);retryTimer=undefined;}
  // R163: a tap, a waiting screen or an own write runs a quietly held domain at once.
  if(!background||event?.type==='mw-read-invalidated')releaseHolds();
  if(detail?.foreground)requestedDomain=priority;
  // UX-FULL: every domain walks from the start (detail.full, with detail.all for the header progress); stored
  // receipts are re-checked against their receipt time and only missing or outdated ones are downloaded; receipts the
  // server refused are asked for once more (their refusal markers are cleared).
  if(event?.type==='mw-offline-prepare'&&detail?.full&&!priority){fullSyncCheck=dataCheck.length>0;for(const domain of domains)forceWalk.add(domain);for(const path of media)completed.delete(path);refused.clear();void repo.clearDatasetMediaRefusals().catch(()=>{});failed.clear()}
  // R078 item 6: an own write is confirmed by checking the domains it touches (DATASET_CONFIRM_DOMAINS), not a
  // full cycle; management follows on the regular poll unless a management view is open (R140, R195: then it is
  // confirmed too, so the Cash Position payables follow an expense). A domain already walking is confirmed after its walk.
  if(event?.type==='mw-read-invalidated'){
   failed.clear();invalidations++;
   const confirm=confirmDomains().filter(domain=>(domains as readonly string[]).includes(domain));
   // R195 (UX-R195-04/05): no management view is open, so this write is not confirmed in management now; the next
   // management view to open checks it (noteDatasetDomainUsed). The 30 s poll still refreshes it meanwhile.
   if(!confirm.includes('management'))managementDue=true;
   if(!active.size&&!queue.length){beginCycle(confirm,'invalidate');for(const domain of confirm)enqueue(domain)}
   else for(const domain of confirm){if(active.has(domain)||partials.has(domain))recheckDomains.add(domain);else if(!queue.includes(domain)){cycleDomains.add(domain);cycleDone.delete(domain);fractions.delete(domain);enqueue(domain)}}
  }
  else{
   // A receipt still downloading or retrying does not block a sync of the data domains (pump takes them first).
   if(!domainRunning()&&!queue.some(task=>!isMediaTask(task))&&event?.type==='mw-offline-prepare'&&!failedDomains().length){beginCycle(priority?[priority]:domains,trigger);for(const domain of cycleDomains)enqueue(domain)}
   // A manual sync of everything (header refresh: detail.all) also checks the domains that did not fail; a domain already
   // queued or in flight is joined rather than fetched twice. A plain mw-offline-prepare (read-cache background prepare) still retries only failed work.
   else if(detail?.all&&!priority&&event?.type==='mw-offline-prepare'){const targets=domains.filter(domain=>!active.has(domain)&&!queue.includes(domain));if(targets.length){if(domainRunning()||queue.some(task=>!isMediaTask(task)))for(const domain of targets){cycleDomains.add(domain);cycleDone.delete(domain);fractions.delete(domain);enqueue(domain)}else{beginCycle(targets,trigger);for(const domain of targets)enqueue(domain)}}}
   for(const task of [...failed])if(!background||!waiting(task)){failed.delete(task);enqueue(task)}
  }
  if(priority){cycleDomains.add(priority);cycleDone.delete(priority);fractions.delete(priority);queue=queue.filter(task=>task!==priority);enqueue(priority,true)}
  changedRetries.clear();paused=false;status();schedule();
 };
 // force: refresh every domain regardless of age (focus, visible-again, poll). A cycle already
 // queued or in flight absorbs the trigger, so focus+visibilitychange (+online) in one burst
 // start one cycle and never a second concurrent fetch. Hidden, offline or offline-only: no-op.
 // A failed domain still in its back-off is left out of the cycle; the other domains refresh.
 // Work queued while hidden (a due retry) is joined by the rest rather than replacing the refresh;
 // a receipt downloading or queued never delays the data domains.
 const check=(force=false,trigger:DatasetCycleTrigger='focus')=>{if(stopped||hidden()||!navigator.onLine||access.offlineOnly)return;if(!walking()){const targets=(force?[...domains]:domains.filter(stale)).filter(domain=>!waiting(domain)&&!queue.includes(domain));if(targets.length){if(queue.some(task=>!isMediaTask(task)))for(const domain of targets){cycleDomains.add(domain);cycleDone.delete(domain);fractions.delete(domain);enqueue(domain)}else{beginCycle(targets,trigger);for(const domain of targets)enqueue(domain)}}}resume()};
 // A real return to the app (focus, visible again) or reconnecting resets every back-off; every focus and return checks at
 // once on every device (R171: no shortcut for a computer that kept syncing while hidden). The R163 quiet holds and
 // quietUsed are left as they are (resetBackoff clears the back-off only).
 const focused=()=>{resetBackoff();check(true)},online=()=>{resetBackoff();check()};
 // UX-HSYNC-05 (R171): visible again also re-arms the hold timer, so a hold that fell due while hidden fires at once.
 // R195: every move to the background is counted (hiddenMarks; pagehide too, where no visibilitychange arrives).
 const visible=()=>{if(document.visibilityState!=='hidden'){resetBackoff();check(true);armHold()}else hiddenMarks++;status()},pageHidden=()=>{hiddenMarks++};
 // APP-OFFLINE-03: background poll every 30 seconds while visible and online; every focus,
 // visible-again and own-write invalidation (mw-read-invalidated) also refresh. Any full cycle
 // re-arms the poll, so a focus refresh is not followed by a redundant poll moments later.
 function armPoll(){if(pollTimer)clearTimeout(pollTimer);if(!stopped)pollTimer=setTimeout(()=>{pollTimer=undefined;check(true,'poll');if(!pollTimer)armPoll()},DATASET_POLL_MS)}
 armPoll();
 // Re-queues failed work whose back-off has passed (a successful live read, own queued
 // command and the poll land here) and arms the timer for the rest.
 const resume=()=>{if(stopped)return;for(const task of [...failed])if(!waiting(task)){failed.delete(task);enqueue(task)}for(const domain of domains)if(!completed.has(domain)&&!active.has(domain)&&!waiting(domain))enqueue(domain);paused=false;status();schedule();retryLater()};
 // R078 reconciliation. Runs only when the normal checks are idle, without progress UI, one domain at a time:
 // the server walks the domain in one snapshot and compares its digests with the stored bundle's. A mismatch is
 // logged ('reconcile-mismatch', key names only) and heals: the bundle loses its source version and the domain
 // takes the Full sync path. Receipts are checked locally (present, non-empty, saved at or after their receipt time).
 let reconciling=false,reconcileAgain=false,reconcileUnsupported=false;
 const reconcileIdle=()=>!stopped&&initialized&&!paused&&navigator.onLine&&!access.offlineOnly&&!hidden()&&activitySnapshot()===0&&!active.size&&!queue.length&&!failed.size&&!forceWalk.size&&domains.every(domain=>completed.has(domain));
 // 'failed': the server could not answer (holds the next pass back); 'skipped': a local reason (no server cost).
 // A domain healed once in a slot is not walked again in that slot when it still differs (no walk loop).
 const healedSlot=new Map<string,number>();
 // UX-RECON-03/04: a mismatch that persists after its heal is flagged; a later match for that area clears it.
 async function setDataCheck(domain:string,persistent:boolean){
  const prior=dataCheck.find(flag=>flag.domain===domain);if(!persistent&&!prior)return;
  const checkedAt=Date.now(),next=persistent?[...dataCheck.filter(flag=>flag.domain!==domain),{domain,checkedAt,notifiedAt:prior?.notifiedAt??checkedAt}]:dataCheck.filter(flag=>flag.domain!==domain);
  if(!await repo.saveReconcileFlags(next).catch(()=>false)||stopped)return;
  dataCheck=next;if(persistent&&!prior)dataCheckNotice=checkedAt+'|'+domain;status();
 }
 // R195: 'retry': the server could not compare (stale or changed); the domain is not checked and is asked again later.
 async function reconcileDomain(domain:string,slot:number,heal=true):Promise<'match'|'mismatch'|'other'|'retry'|'skipped'|'failed'>{
  const [bundle,partial]=await Promise.all([repo.readDataset(domain),repo.readDatasetProgress(domain)]);
  if(!bundle?.complete||partial||partials.has(domain)||active.has(domain)||queue.includes(domain)||localPatch(bundle)||hasLocalRows(bundle.data)||typeof bundle.sourceVersion!=='string')return 'skipped';
  const [revision,cacheRevision]=[await repo.readRevision(),await repo.readCacheRevision()];if(revision===null)return 'skipped';
  const digests=await datasetDigests(bundle.data,sha256Hex);let value:any;
  // R196: a server that reached its budget keeps its place and says so (`unavailable` with resumable:true); the same
  // request is sent again at once, at most RECONCILE_CONTINUE_MAX times per domain and pass, then the pass fails as
  // before. An R195 server never sends resumable.
  for(let round=0;;round++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),RECONCILE_TIMEOUT_MS),askedAt=Date.now(),askedMark=hiddenMarks;
  try{
   const response=await fetch(new URL('/api/offline-dataset?domain='+domain+'&protocol=3',access.origin),{method:'POST',body:JSON.stringify({reconcile:true,sourceVersion:bundle.sourceVersion,digests}),headers:{Authorization:'Bearer '+await access.token(),'Content-Type':'application/json'},signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error'});
   if(response.status===400){reconcileUnsupported=true;return 'skipped'}
   if(response.status===401||response.status===403){access.authFailure(response.status);return 'failed'}
   if(!response.ok)return 'failed';value=await response.json();
  // A connection lost mid-request is not a server failure: no back-off, the pass resumes once online.
  // R195: neither is a request cut off by the background (a hidden phone, or a timer that fired late): no 30-minute back-off.
  }catch{return stopped||!navigator.onLine||cutOff(askedAt,askedMark,RECONCILE_TIMEOUT_MS)?'skipped':'failed'}finally{clearTimeout(timer)}
  if(stopped)return 'skipped';
  if(!(value?.reconcile===true&&value.domain===domain&&value.result==='unavailable'&&value.resumable===true&&round<RECONCILE_CONTINUE_MAX))break;
  }
  if(value?.reconcile!==true||value.domain!==domain)return 'failed';
  // The stored data must still be the data that was digested.
  if(await repo.readRevision()!==revision||await repo.readCacheRevision()!==cacheRevision||datasetBase(await repo.readDataset(domain))!==datasetBase(bundle))return 'skipped';
  if(value.result==='match'){recordClientEvent({kind:'reconcile-match',code:domain});await setDataCheck(domain,false);return 'match'}
  if(value.result!=='mismatch')return value.result==='stale'||value.result==='changed'?'retry':'failed';
  const keys=(Array.isArray(value.keys)?value.keys:[]).filter((key:unknown)=>typeof key==='string'&&/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key));
  recordClientEvent({kind:'reconcile-mismatch',code:domain,message:keys.join(',')});
  if(!heal||healedSlot.get(domain)===slot){await setDataCheck(domain,true);return 'other'}healedSlot.set(domain,slot);
  // The heal is durable: no source version, no change cursor (a v4 delta would patch the corrupted rows) and a
  // needsWalk marker that forces the walk again after a reload; the walk's commit writes a bundle without it.
  const {cacheStale:_stale,changes:_changes,...stored}=bundle;
  // R197: the mismatched keys travel with the marker, so the heal walk's commit can record what it changed in them.
  if(!await repo.saveDataset(domain,{...stored,sourceVersion:null,needsWalk:true,healKeys:keys},revision,null,datasetBase(bundle),false))return 'skipped';
  forceWalk.add(domain);if(!active.size&&!queue.length)beginCycle([domain],'repair');else{cycleDomains.add(domain);cycleDone.delete(domain);fractions.delete(domain)}enqueue(domain);status();schedule();
  return 'mismatch';
 }
 // R195: a domain answered 'retry' is asked again after RECONCILE_STALE_RETRY_MS, at most RECONCILE_STALE_MAX times per
 // slot (in memory); after that it stays unchecked, so the slot is never saved as completed and the next slot starts a
 // new pass. One reconcile-unchecked client event at the cap.
 const staleTries=new Map<string,{slot:number;tries:number;at:number}>();
 const staleGated=(domain:string,slot:number)=>{const gate=staleTries.get(domain);return !!gate&&gate.slot===slot&&(gate.tries>=RECONCILE_STALE_MAX||Date.now()-gate.at<RECONCILE_STALE_RETRY_MS&&Date.now()>=gate.at)};
 const staleCapped=(domain:string,slot:number)=>{const gate=staleTries.get(domain);return !!gate&&gate.slot===slot&&gate.tries>=RECONCILE_STALE_MAX};
 const noteStale=(domain:string,slot:number)=>{const prior=staleTries.get(domain),tries=(prior?.slot===slot?prior.tries:0)+1;staleTries.set(domain,{slot,tries,at:Date.now()});if(tries===RECONCILE_STALE_MAX)recordClientEvent({kind:'reconcile-unchecked',code:domain})};
 async function checkReceipts(){
  for(const path of media){if(refusedNow(path))continue;const saved=await repo.readDatasetMedia(mediaKey(path)).catch(()=>null);const version=mediaVersion.get(path)??Number.POSITIVE_INFINITY;
   if(!(saved?.data instanceof Blob)||saved.data.size<=0||!(saved.savedAt>=version)){completed.delete(path);succeeded(path)}}
  addMedia();status();schedule();
 }
 async function maybeReconcile(){
  // An idle moment while a pass runs (a healed domain finished its walk) is taken once that pass ends.
  if(reconciling){reconcileAgain=true;return}
  if(reconcileUnsupported||!reconcileIdle())return;reconciling=true;reconcileAgain=false;reconcileRunning=true;status();
  try{
   // UX-RECON-04: after a Full sync, the flagged areas only, whatever the slot or back-off; no second heal.
   // A local reason (not idle, a bundle still settling) tries again at the next idle moment; a server failure leaves
   // the areas to the next slot's pass.
   if(fullSyncCheck&&!dataCheck.length)fullSyncCheck=false;
   if(fullSyncCheck){
    let finished=true;
    for(const flag of [...dataCheck]){if(!reconcileIdle()){finished=false;break}const slot=reconcileSlot(Date.now());
     // R195: a flagged area that used its stale retries for this slot no longer holds the flagged pass open (the slot's
     // normal pass can run; the flag stays, as a mismatch that was not checked again).
     if(staleCapped(flag.domain,slot))continue;if(staleGated(flag.domain,slot)){finished=false;continue}
     const result=await reconcileDomain(flag.domain,slot,false);if(result==='failed')break;if(result==='retry')noteStale(flag.domain,slot);if(result==='skipped'||result==='retry'&&!staleCapped(flag.domain,slot))finished=false}
    if(finished)fullSyncCheck=false;return;
   }
   const last=await repo.readReconciledAt(),now=Date.now();
   // A first complete download is itself a fresh walk: it starts the 12-hour clock.
   if(last===null){await repo.saveReconciledAt(now);return}
   if(!reconcileDue(now,last))return;
   // A pass that failed waits RECONCILE_RETRY_MS; the domains it finished in the same slot are not asked again.
   const stored=await repo.readReconcileAttempt(),slot=reconcileSlot(now),attempt=stored&&stored.at<=now&&stored.slot===slot?stored:null;
   if(reconcileBackingOff(now,attempt))return;
   const done=new Set(attempt?.done??[]);let complete=true,failedPass=false;
   // R195: nothing left to ask now (every open domain waits for its stale retry): no request, no local receipt check.
   const open=DATASET_RECONCILE_DOMAINS.filter(domain=>!done.has(domain));if(open.length&&open.every(domain=>staleGated(domain,slot)))return;
   for(const domain of DATASET_RECONCILE_DOMAINS){if(done.has(domain))continue;if(!reconcileIdle()){complete=false;break}
    if(staleGated(domain,slot)){complete=false;continue}
    const result=await reconcileDomain(domain,slot);if(result==='skipped'){complete=false;continue}if(result==='failed'){complete=false;failedPass=true;break}
    if(result==='retry'){complete=false;noteStale(domain,slot);continue}
    // A healed domain is checked again once its walk commits (the pass resumes at the next idle moment).
    if(result==='mismatch')complete=false;else done.add(domain)}
   await checkReceipts();
   if(complete){await repo.saveReconciledAt(Date.now());await repo.saveReconcileAttempt(null)}
   else if(failedPass)await repo.saveReconcileAttempt({at:Date.now(),slot,done:[...done]});
   else if(done.size)await repo.saveReconcileAttempt({at:attempt?.at??0,slot,done:[...done]});
  }catch{/* The next idle moment tries again. */}finally{reconciling=false;reconcileRunning=false;if(!stopped)status();if(reconcileAgain){reconcileAgain=false;setTimeout(()=>void maybeReconcile(),0)}}
 }
 const offline=()=>{paused=true;for(const flight of active.values())flight.abort('offline');status()};
 const unsubscribe=subscribeActivity(()=>{status();if(activitySnapshot()===0)schedule()});
 window.addEventListener('mw-offline-queued',resume);window.addEventListener('online',online);window.addEventListener('offline',offline);window.addEventListener('focus',focused);document.addEventListener('visibilitychange',visible);window.addEventListener('pagehide',pageHidden);window.addEventListener('mw-read-invalidated',request);window.addEventListener('mw-offline-prepare',request);
 // R133 troubleshooting: receipt counts of this preparation (read when the file is made).
 const receiptCounts=()=>{const markers=[...refused.values()];return {downloaded:media.filter(path=>completed.has(path)).length,queued:queue.filter(isMediaTask).length+[...active.keys()].filter(isMediaTask).length,failed:[...failed].filter(isMediaTask).length,refused:media.filter(refusedNow).length,lastRefusalAt:markers.length?Math.max(...markers.map(marker=>marker.at)):null}};
 diag.receipts=receiptCounts;
 void initialize();
 return()=>{stopped=true;if(syncingProbes.get(repo.scopeName)===probe)syncingProbes.delete(repo.scopeName);closeCycle();if(diag.receipts===receiptCounts)diag.receipts=null;if(timer)clearTimeout(timer);if(retryTimer)clearTimeout(retryTimer);if(holdTimer)clearTimeout(holdTimer);holds.clear();for(const flight of active.values())flight.abort();unsubscribe();window.removeEventListener('mw-offline-queued',resume);window.removeEventListener('online',online);window.removeEventListener('offline',offline);window.removeEventListener('focus',focused);document.removeEventListener('visibilitychange',visible);window.removeEventListener('pagehide',pageHidden);if(pollTimer)clearTimeout(pollTimer);window.removeEventListener('mw-read-invalidated',request);window.removeEventListener('mw-offline-prepare',request);states.delete(repo.scopeName);listeners.forEach(listener=>{listener()})};
}

export const routeDomain=(route:string)=>route.startsWith('/api/management')?'management':route.startsWith('/api/cash-')||route==='/api/preferences'?'cash':route.startsWith('/api/notifications')?'notifications':route.startsWith('/api/collection')||route.includes('/upcoming')||route.includes('/collection-receipts')?'collection':'records';
/** Waits for the domain's next completed check; rejects as soon as that check fails (SYNC-UX-05). */
export async function refreshOfflineDataset(access:Access,path:string):Promise<any|null>{
 const repo=access.offline;if(!repo||!navigator.onLine||access.offlineOnly)return readOfflineDataset(access,path);
 const domain=routeDomain(parsed(path,access.origin).pathname);
 await new Promise<void>((resolve,reject)=>{const cleanup=()=>{clearTimeout(timer);window.removeEventListener('mw-offline-dataset-ready',ready);window.removeEventListener('mw-offline-dataset-failed',failed)};const matches=(event:Event)=>{const detail=(event as CustomEvent).detail;return detail?.scopeName===repo.scopeName&&detail.domain===domain};const ready=(event:Event)=>{if(matches(event)){cleanup();resolve()}};const failed=(event:Event)=>{if(matches(event)){cleanup();reject(Error('Offline preparation failed'))}};const timer=setTimeout(()=>{cleanup();reject(Error('Offline preparation incomplete'))},65000);window.addEventListener('mw-offline-dataset-ready',ready);window.addEventListener('mw-offline-dataset-failed',failed);window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{domain,foreground:true}}));});
 return readOfflineDataset(access,path);
}
function parsed(path:string,origin=location.origin){return new URL(path,origin)}
export function isOfflineDatasetCursor(path:string){try{return (parsed(path).searchParams.get('cursor')??parsed(path).searchParams.get('before'))?.startsWith('offline:')??false}catch{return false}}
function sumAmounts(values:any[]){if(values.some(value=>value==null||!/^[-]?\d+(?:\.\d+)?$/.test(String(value))))return null;const scale=Math.max(0,...values.map(value=>(String(value).split('.')[1]??'').length));const total=values.reduce((sum:bigint,value:any)=>{const text=String(value),negative=text.startsWith('-'),[whole,fraction='']=text.replace(/^-/,'').split('.');return sum+(negative?-1n:1n)*BigInt(whole+fraction.padEnd(scale,'0'))},0n);const sign=total<0n?'-':'',digits=(total<0n?-total:total).toString().padStart(scale+1,'0');return sign+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits)}
const rowIdentity=(row:any)=>row.id??row.eventId??row.month??(row.dueDate?row.borrowerId+':'+row.dueDate:null);
const compare=(a:any,b:any)=>String(a??'')<String(b??'')?-1:String(a??'')>String(b??'')?1:0;
/** The Borrowers list order (the server's /api/borrowers order): active, inactive, status unavailable; then the creation
 * date (none last) and the row id. R210: shared by the AI settings read. */
const borrowerListOrder=(a:any,b:any)=>(a.hasActiveLoan===true?0:a.hasActiveLoan===false?1:2)-(b.hasActiveLoan===true?0:b.hasActiveLoan===false?1:2)||(a.createdDate==null?1:0)-(b.createdDate==null?1:0)||compare(a.createdDate,b.createdDate)||compare(a.id,b.id);
/** R210 D3: the local path of the Borrowers > AI settings read (readOfflineDataset, subscribeOfflineDataset); never fetched. */
export const BORROWER_AI_SETTINGS_PATH='/local/borrower-ai-settings';
const matches=(row:any,q:string)=>!q||[row.name,row.description,row.borrowerName,row.borrowerDescription,row.borrowerDisplayName,row.displayName,row.label].some(value=>String(value??'').toLocaleLowerCase().includes(q.toLocaleLowerCase()));
async function serverCursorIndex(rows:any[],url:URL,bundle:any,cursor:string){
 if(cursor.length>16384||!/^[A-Za-z0-9_-]+$/.test(cursor))return -1;
 const value=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(cursor.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));
 const route=url.pathname,parts=route.split('/').filter(Boolean).map(decodeURIComponent),query=url.searchParams,q=(query.get('q')??'').trim();
 const hash=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(value.q!==undefined&&value.q!==q||value.queryHash!==undefined&&value.queryHash!==await hash(q))return -1;
 const borrowerScope=query.get('borrowerId')??(['borrowers','collection','payment-drafts','upcoming-charges'].includes(parts[1])?(parts[2]??null):null);
 if(value.borrowerId!==undefined&&value.borrowerId!==borrowerScope)return -1;
 if(value.parentId!==undefined&&value.parentId!==borrowerScope)return -1;
 if(value.businessDate!==undefined&&value.businessDate!==(query.get('businessDate')??bundle.businessDate)||value.day!==undefined&&value.day!==(query.get('businessDate')??bundle.businessDate))return -1;
 for(const field of ['holderId','partnerId','accountId','metric'])if(value[field]!==undefined&&value[field]!==query.get(field))return -1;
 if(parts[1]==='loan-records'&&parts[3]&&value.loanId!==undefined&&value.loanId!==parts[2])return -1;
 if(value.dueDate!==undefined&&value.dueDate!==parts[4])return -1;
 if(parts[1]==='payment-drafts'&&value.scope!==(query.get('scope')??'all'))return -1;
 if(parts[3]==='collection-receipts'){
  const ids=JSON.parse(query.get('chargeIds')??'[]');if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'))return -1;
  if(value.scope!==await hash(JSON.stringify([parts[2],query.get('businessDate'),[...ids].sort()])))return -1;
 }
 if(route==='/api/cash-statements'){
  if(value.date!==query.get('date')||typeof value.ledgerId!=='string'||typeof value.direction!=='string'||typeof value.timestamp!=='string')return -1;
  return rows.findIndex(row=>row.ledgerId===value.ledgerId&&row.direction===value.direction&&row.timestamp===value.timestamp&&row.date===value.date);
 }
 if(parts[1]==='upcoming-charges'){
  if(typeof value.id!=='string'||typeof value.date!=='string')return -1;
  if(!parts[2])return rows.findIndex(row=>row.borrowerId===value.id&&row.dueDate===value.date);
  if(value.date!==parts[3])return -1;
 }
 if(route==='/api/payment-records'&&value.kind==='payment-months'){
  if(value.month!==null||!Array.isArray(value.tuple)||value.tuple.length!==2||typeof value.tuple[1]!=='string')return -1;
  return rows.findIndex(row=>(row.month??'')===value.tuple[1]);
 }
 if(route==='/api/payment-records'&&value.month!==undefined&&value.month!==query.get('month'))return -1;
 const id=value.id??value.eventId??(Array.isArray(value.tuple)?value.tuple.at(-1):undefined);if(typeof id!=='string')return -1;
 if(parts[1]==='notifications')return rows.findIndex(row=>row.eventId===id&&row.occurredAt===value.at);
 if(value.kind==='collection-upcoming')return rows.findIndex(row=>row.id===id&&row.loanId===value.loanId);
 return rows.findIndex(row=>row.id===id);
}
async function page(rows:any[],url:URL,bundle:any,extra:any={}){
 const limit=Number(url.searchParams.get('limit')??25);if(!Number.isInteger(limit)||limit<1||limit>100)return null;
 const scope=new URL(url);scope.searchParams.delete('cursor');scope.searchParams.delete('before');scope.searchParams.sort();const key=scope.pathname+'?'+scope.searchParams;
 let offset=0;const cursor=url.searchParams.get('cursor')??url.searchParams.get('before');
 if(cursor){if(!cursor.startsWith('offline:')){try{const found=await serverCursorIndex(rows,url,bundle,cursor);if(found<0)return null;offset=found+1}catch{return null}}else try{const value=JSON.parse(decodeURIComponent(cursor.slice(8)));if(value.scope!==key||!Number.isInteger(value.offset)||value.offset<0)return null;offset=value.offset;if(value.asOf!==bundle.asOf){const anchor=rows.findIndex(row=>rowIdentity(row)===value.anchor);if(anchor<0)return null;offset=anchor+1}}catch{return null}}
 const items=rows.slice(offset,offset+limit),nextCursor=offset+limit<rows.length?'offline:'+encodeURIComponent(JSON.stringify({scope:key,asOf:bundle.asOf,offset:offset+limit,anchor:rowIdentity(items.at(-1))})):null;
 return {...extra,items,nextCursor};
}
export async function readOfflineDataset(access:Access,path:string):Promise<any|null>{
 const repo=access.offline;if(!repo||!await repo.syncAuthorized())return null;
 const url=parsed(path,access.origin),route=url.pathname,q=(url.searchParams.get('q')??'').trim();if([...q].length>100||/[\u0000-\u001f\u007f]/.test(q))return null;
 const domain=routeDomain(route);
 const bundle=await repo.readDataset(domain);if(bundle?.schemaVersion!==1||!bundle.complete||!await repo.syncAuthorized())return null;
 const data=bundle.data,parts=route.split('/').filter(Boolean).map(decodeURIComponent),id=parts[2],tail=parts[3];
 const envelope={ok:true,source:repo.environment,businessDate:bundle.businessDate,asOf:bundle.asOf};
 const filtered=(rows:any[])=>rows.filter(row=>matches(row,q));
 const byDate=(field:string)=>(a:any,b:any)=>(a[field]==null?1:0)-(b[field]==null?1:0)||compare(b[field],a[field])||compare(a.id,b.id);
 if(domain==='records'){
  if(parts[1]==='payment-drafts'&&id&&!tail){const draft=data.paymentDrafts?.[id]?.[url.searchParams.get('scope')??'all'];if(!draft||draft.draftError)return null;const result=await page(draft.charges??[],url,bundle,draft);if(!result)return null;const {items,...rest}=result;return {...rest,charges:items}}
  if(route==='/api/dashboard')return data.dashboard;
  if(route==='/api/borrower-options'){const options=data.borrowerOptions;if(!options)return null;return {...options,referrers:filtered(options.referrers??options.items??[]).sort((a:any,b:any)=>compare(a.label??a.name,b.label??b.name)||compare(a.id,b.id))}}
  if(route==='/api/loan-options')return data.loanOptions;
  if(route==='/api/expense-options')return data.expenseOptions;
  const records:any={'borrower-records':data.borrowers,'loan-records':data.loans,'charge-records':data.charges,'payment-records':data.payments,'expense-records':data.expenses};
  if(id&&records[parts[1]]&&!tail){const item=records[parts[1]].find((row:any)=>row.id===id);return item?{item}:null}
  if(route==='/api/borrowers')return page(filtered(data.borrowerList??[]).sort(borrowerListOrder),url,bundle,{...envelope,order:'active-inactive-unknown,created-date-asc-null-last,row-id-asc'});
  // R210 D3: the Borrowers > AI settings page, a local read only (no server route): every borrower row of the main list
  // (hidden borrowers left out, the same groups and order, by construction the same rows and sort) joined by id with its
  // borrower record (the flags, the fields and the version a toggle sends). A row whose record is missing keeps record null.
  if(route===BORROWER_AI_SETTINGS_PATH){const records=new Map((data.borrowers??[]).map((row:any)=>[row.id,row]));return {...envelope,items:[...(data.borrowerList??[])].sort(borrowerListOrder).map((row:any)=>({id:row.id,name:row.borrowerDisplayName??row.name??null,hasActiveLoan:row.hasActiveLoan??null,record:records.get(row.id)??null}))}}
  if(parts[1]==='borrowers'&&id&&!tail){const item=data.borrowerList?.find((row:any)=>row.id===id);return item?{...envelope,item}:null}
  if(parts[1]==='borrowers'&&tail==='loans'){
   const rank=(row:any)=>row.status==='ยังไม่ปิดยอด'?0:row.status==='ปิดยอดแล้ว'?1:2;
   const rows=(data.borrowerLoans??[]).filter((row:any)=>row.borrowerId===id).sort((a:any,b:any)=>rank(a)-rank(b)||byDate('loanDate')(a,b));
   if(parts[4]){const item=rows.find((row:any)=>row.id===parts[4]);return item?{...envelope,item}:null}return page(rows,url,bundle,envelope);
  }
  if(parts[1]==='borrowers'&&tail==='payments')return page((data.paymentHistory??[]).filter((row:any)=>row.borrowerId===id).sort(byDate('paymentDate')),url,bundle);
  if(parts[1]==='loan-records'&&['charges','payments'].includes(tail))return data.loanRelated?.[id]?page(data.loanRelated[id][tail]??[],url,bundle):null;
  if(route==='/api/loan-records')return page(filtered(data.loanList??[]),url,bundle);
  /* R140: newest first, as the server: expense date, then created at, then id (all descending). R141: the server's filters
   (payment=pending, payeeBorrowerId) and, on a filtered first page, their total; another value is the server's 400.
   R241: payment=unpaid adds the referral rebates with a pending amount, and its total adds the pending amounts. */
  if(route==='/api/expense-records'){
   const payment=url.searchParams.get('payment'),payee=url.searchParams.get('payeeBorrowerId');
   if(payment!==null&&payment!=='pending'&&payment!=='unpaid'||payee!==null&&!payee)return null;
   const unpaid=payment==='unpaid',owed=(row:any)=>row.paymentState==='pending'||unpaid&&row.sourceType==='Referral Rebate'&&Number(row.pendingAmount)>0;
   const rows=[...(data.expenses??[])].filter((row:any)=>(payment===null||owed(row))&&(payee===null||row.payeeBorrowerId===payee)).sort((a,b)=>compare(b.expenseDate,a.expenseDate)||compare(b.createdAt??'',a.createdAt??'')||compare(b.id,a.id));
   if(payment===null&&payee===null)return page(rows,url,bundle);
   const first=!url.searchParams.has('cursor'),amount=first?sumAmounts(rows.map((row:any)=>unpaid?row.pendingAmount:row.amount)):null;
   return page(rows,url,bundle,{filter:{payment,payeeBorrowerId:payee,...(first&&amount!==null?{total:{count:rows.length,amount}}:{})}});
  }
  if(route==='/api/payment-records'){
   const borrowerId=url.searchParams.get('borrowerId'),unassigned=url.searchParams.get('unassigned')==='true',month=url.searchParams.get('month'),child=borrowerId!==null||unassigned;
   const payments=filtered((data.payments??[]).map((row:any)=>({...row,borrowerDisplayName:row.borrowerId==null?'Unavailable':(row.borrowerName??'')+' - '+(row.borrowerDescription??'')})));
   /* R185 UXR-PAY-01: as the server, each borrower row carries the latest payment date, its month and that month's Amount
      Received (the borrower's paymentMonths row for it); all three are null when every payment is undated. */
   if(!child){const groups=new Map<string,any>();for(const row of payments){const key=row.borrowerId??'',group=groups.get(key)??{id:key,borrowerId:row.borrowerId,borrowerDisplayName:row.borrowerDisplayName,lastPaymentDate:null};if(typeof row.paymentDate==='string'&&row.paymentDate&&(group.lastPaymentDate===null||row.paymentDate>group.lastPaymentDate))group.lastPaymentDate=row.paymentDate.slice(0,10);groups.set(key,group)}
    const latest=[...groups.values()].map(group=>{const latestMonth=group.lastPaymentDate?.slice(0,7)??null,monthRow=latestMonth?(data.paymentMonths??[]).find((row:any)=>(row.borrowerId??null)===(group.borrowerId??null)&&row.month===latestMonth):null;return {...group,latestMonth,latestMonthAmount:monthRow?.amountReceived??null}});
    return page(latest.sort((a,b)=>compare(a.borrowerDisplayName,b.borrowerDisplayName)||compare(a.id,b.id)),url,bundle,{level:'borrowers'})}
   const selected=payments.filter((row:any)=>(row.borrowerId??null)===(unassigned?null:borrowerId));
   if(month===null){const ids=new Set(selected.map((row:any)=>row.borrowerId));return page((data.paymentMonths??[]).filter((row:any)=>ids.has(row.borrowerId??null)).sort((a:any,b:any)=>(a.month==null?1:0)-(b.month==null?1:0)||compare(b.month,a.month)),url,bundle,{level:'months'})}
   return page(selected.filter((row:any)=>(row.paymentDate?.slice(0,7)??'undated')===month).sort((a:any,b:any)=>(a.paymentDate==null?1:0)-(b.paymentDate==null?1:0)||compare(b.paymentDate,a.paymentDate)||(a.createdAt==null?1:0)-(b.createdAt==null?1:0)||compare(b.createdAt,a.createdAt)||compare(a.id,b.id)).map((row:any)=>({...row,accountLabel:row.cashAccountLabel})),url,bundle,{level:'payments'});
  }
 }
 if(domain==='collection'){
  if(url.searchParams.has('businessDate')&&url.searchParams.get('businessDate')!==bundle.businessDate)return null;
  if(route==='/api/collection'){const rows=filtered(data.items??[]);return page(rows.map(row=>{const group=rows.filter(item=>item.status===row.status);return {...row,groupRemaining:sumAmounts(group.map(item=>item.amountRemaining)),groupCollected:sumAmounts(group.map(item=>item.amountCollected))}}),url,bundle,envelope);}
  if(parts[1]==='collection'&&id&&tail==='charges'){const borrower=data.items?.find((row:any)=>row.id===id);
   // R146: the borrower's group chat summary from the synced rows (null when none was synced); items carry chatSummaryAt.
   const chat=(data.groupChatByBorrower??[]).find((row:any)=>row.borrowerId===id),groupChat=chat?(({borrowerId:_borrower,...value})=>value)(chat):null;
   // R165: the borrower's refresh request beside it (v13 bundles; a bundle without the rows leaves the field out, as the
   // online read does without V150 or the reader grant).
   const refreshRows=data.groupChatRefreshByBorrower,refreshRow=Array.isArray(refreshRows)?refreshRows.find((row:any)=>row.borrowerId===id):undefined;
   const refresh=Array.isArray(refreshRows)?{groupChatRefresh:refreshRow?(({borrowerId:_borrower,...value})=>value)(refreshRow):null}:{};
   return borrower?page((data.charges??[]).filter((row:any)=>row.borrowerId===id).sort(byDate('chargeDate')),url,bundle,{...envelope,borrower,groupChat,...refresh}):null}
  if(tail==='upcoming'){
   const entry=(data.borrowerUpcoming??Object.values(data.borrowerUpcomingByKey??{})).find((row:any)=>row.borrowerId===id&&row.scope===(parts[1]==='collection'?'collection':'borrower'));if(!entry)return null;
   if(!parts[4])return {...envelope,...entry};const detail=entry.previews?.find((row:any)=>row.dueDate===parts[4]);return detail?page(detail.items,url,bundle,{...envelope,...detail}):null;
  }
  if(route==='/api/upcoming-charges')return page(filtered(data.upcoming?.items??[]),url,bundle,data.upcoming??envelope);
  if(parts[1]==='upcoming-charges'&&id&&tail){const detail=(data.upcomingDetails??Object.values(data.upcomingDetailsByKey??{})).find((row:any)=>row.borrowerId===id&&row.dueDate===tail);return detail?page(detail.items,url,bundle,detail):null}
  if(tail==='collection-receipts'){let chargeIds:string[];try{chargeIds=JSON.parse(url.searchParams.get('chargeIds')??'[]')}catch{return null}return page((data.receipts??[]).filter((row:any)=>row.borrowerId===id&&row.chargeIds?.some((chargeId:string)=>chargeIds.includes(chargeId))).sort((a:any,b:any)=>(a.paymentDate==null?1:0)-(b.paymentDate==null?1:0)||compare(b.paymentDate,a.paymentDate)||compare(b.id,a.id)),url,bundle,envelope)}
 }
 if(domain==='cash'){
  if(route==='/api/cash-overview')return data.overview;
  if(route==='/api/preferences')return data.preferences;
  if(route==='/api/cash-statements'){const statement=(data.statements??Object.values(data.statementsByKey??{})).find((row:any)=>row.accountId===url.searchParams.get('accountId')&&row.date===url.searchParams.get('date'));return statement?page(statement.items,url,bundle,statement):null}
 }
 if(domain==='management'){
  if(id==='cash-position')return data.position;
  if(id==='analytics-overview')return data.analyticsOverview;
  if(id==='analytics-chart'){const chart=data.charts?.[url.searchParams.get('metric')??''];return chart?page(chart.items,url,bundle,chart):null}
  if(id==='openings'){const item=data.openings?.find((row:any)=>row.id===tail);return item?{item}:null}
  const rows=data.sections?.[id];if(!rows)return null;
  if(tail){const item=rows.find((row:any)=>row.id===tail);return item?{item}:null}
  const holderId=url.searchParams.get('holderId'),partnerId=url.searchParams.get('partnerId');
  return page(filtered(rows).filter((row:any)=>(!holderId||row.holderId===holderId)&&(!partnerId||row.partnerId===partnerId)),url,bundle);
 }
 if(domain==='notifications'){
  if(id==='status')return data.status;
  if(id)return data.targets?.find((row:any)=>row.eventId===id)??null;
  return page(data.items??[],url,bundle);
 }
 return null;
}
