import {beginRequest} from './request-activity';
import {recordClientEvent} from './client-events';
import {readOfflineDataset,isOfflineDatasetCursor,refreshOfflineDataset,routeDomain,receiptMediaCandidates,datasetDomainSyncing,noteDatasetDomainUsed} from './offline-dataset';
import {commandOriginAllowed,chatOriginAllowed} from './environment';
import {deferWhileInteracting,cancelDeferred,type HoldScope} from './interaction-hold';
import type {OwnerOfflineRepository,CachedResponse} from './owner-offline';

type Access={origin:string;offline?:OwnerOfflineRepository;offlineOnly?:boolean;awaitStartup?:()=>Promise<void>;token:()=>Promise<string>;authFailure:(status:number)=>void};
/** wakeMs: the X-MW-Wake-Deadline offset (15 s by default; the chat service expects 250 s, design R090 §3.4). */
/** policy 'cache-only' (R228 B2): the saved copy alone, with the same checks the cache-first paint uses (the cached response,
 * else the offline dataset, whose cursor pages come from the local bundle); no network request, no save, no header activity
 * and no failure mark. It rejects when nothing valid is saved. */
type Options<T>={origin?:string;signal?:AbortSignal;onCached?:(data:T)=>void;policy?:'cache-first'|'network-only'|'cache-only';wakeMs?:number;
 /** R225 B4: a secondary read (the Dashboard's collection figure) that shows its own Unavailable state: it reads saved data but
  * never saves over the page's own entry (the board keeps what it read), and has no header activity and
  * no refresh-failure mark. */
 quiet?:boolean};
/** Subscribe only mounted read-only views. The caller owns edit/generation guards;
 * this reads the committed bundle without a network request or loading state. */
/** hold (UX-REFRESH-06): a list's update waits while that list is touched or scrolled (interaction-hold.ts).
 * An update still held when the subscription stops (the screen went busy) is re-read when the same path is
 * subscribed again, so it is not lost. A path that is never subscribed again (an old cursor page) is
 * forgotten after HELD_STOPPED_MS, and at most HELD_STOPPED_MAX paths are remembered. */
const HELD_STOPPED_MS=5*60*1000,HELD_STOPPED_MAX=64;
const heldWhenStopped=new Map<string,number>();
function rememberHeld(key:string,at=Date.now()){
 for(const [held,since] of heldWhenStopped)if(at-since>=HELD_STOPPED_MS)heldWhenStopped.delete(held);
 heldWhenStopped.delete(key);heldWhenStopped.set(key,at);
 while(heldWhenStopped.size>HELD_STOPPED_MAX)heldWhenStopped.delete(heldWhenStopped.keys().next().value!);
}
const takeHeld=(key:string)=>{const since=heldWhenStopped.get(key);heldWhenStopped.delete(key);return since!==undefined&&Date.now()-since<HELD_STOPPED_MS};
/** R140 (owner, 11 November 2026: "after insert/update, then go back to previous page, the numbers should be reflecting the
 * updated result"): a change counter per signed-in scope and data domain, bumped by one listener on every
 * mw-offline-dataset-ready that changed the bundle. A view that was not subscribed when its domain changed (it was
 * behind a form or a child record) re-reads the local bundle as soon as it subscribes again: each path remembers the
 * counter it last saw (at most SEEN_PATHS_MAX paths, least recently used first out). No network request. */
const SEEN_PATHS_MAX=128;
const changeCounters=new Map<string,number>(),seenCounters=new Map<string,number>();
export const datasetChangeCount=(scopeName:string|undefined,domain:string)=>scopeName?changeCounters.get(scopeName+'|'+domain)??0:0;
function datasetChanged(event:Event){const detail=(event as CustomEvent).detail;if(!detail?.scopeName||!detail.domain||detail.changed===false)return;const key=detail.scopeName+'|'+detail.domain;changeCounters.set(key,(changeCounters.get(key)??0)+1)}
/** R140 (Chase on DEV): own writes settled in this tab (mw-read-invalidated). The saved data follows a write only after
 * the confirming check, and not at all while that domain's first download is still walking, so a page that read the
 * network before a write re-reads it after one (dataset-refresh.ts). */
let ownWrites=0;
export const ownWriteCount=()=>ownWrites;
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){window.addEventListener('mw-offline-dataset-ready',datasetChanged);window.addEventListener('mw-read-invalidated',()=>{ownWrites++})}
function rememberSeen(key:string,count:number){seenCounters.delete(key);seenCounters.set(key,count);while(seenCounters.size>SEEN_PATHS_MAX)seenCounters.delete(seenCounters.keys().next().value!)}
export function subscribeOfflineDataset<T=any>(access:Access,path:string,apply:(data:T)=>void,onMissing?:()=>void,options:{hold?:HoldScope}={}){
 const repository=access.offline,scope=repository?.scopeName,domain=routeDomain(new URL(path,access.origin).pathname),token=Symbol(path),key=scope+'|'+path;let active=true,generation=0;
 // R195: counted as an open view of its domain until this subscription stops (a test stub may return nothing).
 const release=noteDatasetDomainUsed?.(domain);
 // An unchanged check still applies a change this path missed (it was skipped while that check was running).
 const update=(event:Event)=>{const detail=(event as CustomEvent).detail;if(!active||!scope||detail?.scopeName!==scope||detail.domain!==domain)return;const now=datasetChangeCount(scope,domain);
  if(detail.changed===false){const seen=seenCounters.get(key);if(seen===undefined||seen===now)return}rememberSeen(key,now);const current=++generation;
  void readOfflineDataset(access,path).then(async data=>{if(!active||current!==generation)return;if(data!=null){const run=()=>{if(active&&current===generation)apply(data as T)};if(options.hold)deferWhileInteracting(token,options.hold,run);else run();return;}if(onMissing&&repository&&await repository.syncAuthorized()&&(await repository.readDataset(domain))?.complete&&active&&current===generation)onMissing()}).catch(()=>{});
 };
 window.addEventListener('mw-offline-dataset-ready',update);
 if(scope&&takeHeld(key))update(new CustomEvent('mw-offline-dataset-ready',{detail:{scopeName:scope,domain,changed:true}}));
 // R140: a change of this domain while this path was not subscribed is applied now (through the same hold), unless that
 // domain is being fetched: its ready event follows. A path subscribed for the first time only starts remembering.
 else if(scope){const seen=seenCounters.get(key),now=datasetChangeCount(scope,domain);
  if(seen!==undefined&&seen!==now&&!datasetDomainSyncing?.(scope,domain))update(new CustomEvent('mw-offline-dataset-ready',{detail:{scopeName:scope,domain,changed:true}}));else if(seen===undefined)rememberSeen(key,now)}
 return()=>{active=false;generation++;if(typeof release==='function')release();if(cancelDeferred(token)&&scope)rememberHeld(key);window.removeEventListener('mw-offline-dataset-ready',update)};
}
export type CachedReadResult<T>={response:Response;data:T;fromCache:boolean};
const failures=new Set<string>(),refreshFailures=new Set<string>(),listeners=new Set<()=>void>();
const failureEpochs=new Map<string,number>();
export const subscribeCachedReadFailure=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}};
export const hasCachedReadFailure=(scopeName?:string)=>scopeName?[...failures].some(key=>key.startsWith(scopeName+'|')):failures.size>0;
export const hasReadRefreshFailure=(scopeName?:string)=>scopeName?[...refreshFailures].some(key=>key.startsWith(scopeName+'|')):refreshFailures.size>0;
export function clearCachedReadFailures(scopeName?:string){if(scopeName)failureEpochs.set(scopeName,(failureEpochs.get(scopeName)??0)+1);else for(const [scope,epoch] of failureEpochs)failureEpochs.set(scope,epoch+1);let changed=false;for(const entries of [failures,refreshFailures])for(const key of entries)if(!scopeName||key.startsWith(scopeName+'|')){entries.delete(key);changed=true}if(changed)listeners.forEach(listener=>{listener()})}
/** R072 troubleshooting: a refresh failure's start is logged by data domain only (never the path, query or scope). */
const failedDomain=(key:string)=>{try{return routeDomain(new URL(key.split('|')[1]?.replace(/^(?:json|blob):/,'')??'').pathname)}catch{return 'unknown'}};
function refreshFailure(key:string,value:boolean){const before=refreshFailures.has(key);if(value&&!before)recordClientEvent({kind:'read-failure',code:failedDomain(key)});if(value)refreshFailures.add(key);else refreshFailures.delete(key);if(before!==value)listeners.forEach(listener=>{listener()})}
function failure(key:string,value:boolean){const before=failures.has(key);if(value)failures.add(key);else failures.delete(key);if(before!==value)listeners.forEach(listener=>{listener()})}
function allowed(access:Access,url:URL,format:'json'|'blob'){
 const repository=access.offline;if(!repository||url.username||url.password||url.hash)return false;
 if(repository.environment==='synthetic'){if(url.origin!==location.origin)return false}
 // R090: the thread list, a thread's messages and the model list show offline, read-only; turns and polling stay network-only.
 else if(chatOriginAllowed(url.origin,repository.environment))return format==='json'&&/^\/api\/chat\/(?:models|threads(?:\/[^/]+\/messages)?)$/.test(url.pathname);
 else if(!commandOriginAllowed(url.origin,repository.environment)&&!(url.protocol==='https:'&&new RegExp('^mw-credit-app-read-'+repository.environment+'-[a-z0-9-]+(?:\\.[a-z0-9-]+)?\\.run\\.app$').test(url.hostname)))return false;
 // R202: a review item's slip image, saved like a payment receipt (the list and the item are JSON reads below).
 if(format==='blob')return /^\/api\/(?:payment-records\/[^/]+\/receipt|payment-commands\/[^/]+\/receipts\/[^/]+|review-items\/[^/]+\/receipt)$/.test(url.pathname);
 // R184: the offset preview of Pay rebates is a live plan per amount, never a saved read.
 if(/\/(?:close-preview|rollover-preview|correction-preview|offset-preview|close-preparation|draft|auto-assign|select-all)(?:\/|$)/.test(url.pathname))return false;
 return /^\/api\/(?:borrowers|collection|dashboard|borrower-records|borrower-options|loan-records|loan-options|charge-records|payment-records|payment-drafts|expense-records|expense-options|referrers|rebate-settlements|management|cash-overview|cash-statements|preferences|notifications|upcoming|upcoming-charges|review-items)(?:\/|$)/.test(url.pathname);
}
function cacheable(data:unknown){
 if(data instanceof Blob)return ['image/png','image/jpeg','image/webp'].includes(data.type);
 const encoded=JSON.stringify(data);
 return typeof encoded==='string'&&!/"(?:authorization|accessToken|refreshToken|idToken|signedUrl|signedURL)"\s*:|X-Goog-(?:Signature|Credential)|[?&](?:Signature|X-Amz-Signature)=/i.test(encoded);
}
function savedResult<T>(value:CachedResponse):CachedReadResult<T>{return {response:new Response(null,{status:200,headers:{'Content-Type':value.contentType}}),data:structuredClone(value.data),fromCache:true}}

async function read<T>(access:Access,path:string,options:Options<T>,format:'json'|'blob'):Promise<CachedReadResult<T>>{
 const url=new URL(path,options.origin||access.origin||location.origin),repository=access.offline;
 const dayScoped=/^\/api\/collection(?:\/|$)|\/upcoming(?:-charges)?(?:\/|$)/.test(url.pathname)&&!url.searchParams.has('businessDate');
 const day=dayScoped?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()):'';
 let cacheAllowed=options.policy!=='network-only'&&allowed(access,url,format);
 const key=format+':'+url.href+(day?'|day='+day:''),scopeKey=(repository?.scopeName??'uncached')+'|'+key;
 const failureScope=repository?.scopeName??'uncached',failureEpoch=failureEpochs.get(failureScope)??0;
 failureEpochs.set(failureScope,failureEpoch);
 // HDR-SYNC-05: a read that could not run because the device is offline (or offline-only) is not a refresh failure
 // (no failed icon: the offline banner explains); the saved-data notice still follows the served fallback.
 const reportFailure=(failed:boolean,cachedFailure=false)=>{if(options.quiet||gated||failureEpoch!==(failureEpochs.get(failureScope)??0))return;refreshFailure(scopeKey,failed&&navigator.onLine&&!access.offlineOnly);failure(scopeKey,failed&&cachedFailure)};
 const controller=new AbortController(),abort=()=>controller.abort();options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted)controller.abort();
 let settled=false,denied=false,gated=false,cached:CachedResponse|null=null;
 let httpFailure:{response:Response;data:T;revision:number|null|undefined;cacheRevision:number|null|undefined;scoped:boolean}|null=null;
 const currentCacheRevision=async()=>{try{return await repository!.readCacheRevision()}catch{cacheAllowed=false;return undefined}};
 let cacheRevision=cacheAllowed?await currentCacheRevision():null;const cachedEpoch=cacheRevision;
 // An absent/expired offline lease is not an online authorization failure.
 // Keep this read network-only; a later verified session can renew the lease.
 if(cacheRevision==null)cacheAllowed=false;
 const requireCurrent=()=>{if(controller.signal.aborted)throw new DOMException('Read cancelled','AbortError')};
 const currentRevision=async()=>{try{return await repository!.readRevision()}catch{cacheAllowed=false;return undefined}};
 const localCursor=format==='json'&&isOfflineDatasetCursor(url.href);
 const cachedRead=cacheAllowed?repository!.readCachedResponse(key).catch(()=>null).then(async value=>{
  if(!value&&format==='blob')for(const candidate of receiptMediaCandidates(url)){value=await repository!.readDatasetMedia(candidate).catch(()=>null);if(value)break}
  if(!value&&format==='json'){
   const data=await readOfflineDataset(access,url.href).catch(()=>null),revision=await currentRevision();
   // R140: a bundle without the key (undefined) is a miss like null, never an empty answer handed to the page.
   if(data!=null&&revision!=null)value={data,format:'json',contentType:'application/json',savedAt:Date.now(),revision};
  }
  // The checks await storage; the network answer can settle meanwhile, and saved data must never paint over it, so
  // settled is read again right before the callback (WebKit's slower IndexedDB made the late overwrite visible).
  if(value&&value.format===format&&!settled&&!controller.signal.aborted&&await repository!.syncAuthorized()&&await repository!.readRevision()===value.revision&&await currentCacheRevision()===cachedEpoch&&!settled&&!controller.signal.aborted){
   cached=value;options.onCached?.(structuredClone(value.data));
  }
  return value;
 }).catch(()=>null):Promise.resolve(null);
 if(options.policy==='cache-only'){
  // `cached` is set only when the saved copy passed every check above (scope, revisions, not cancelled).
  try{await cachedRead;requireCurrent();if(cached)return savedResult<T>(cached);throw Error('No saved copy')}
  finally{settled=true;options.signal?.removeEventListener('abort',abort)}
 }
 let done=()=>{},deadline=0,timer:ReturnType<typeof setTimeout>|undefined;
 try{
  if(!navigator.onLine||access.offlineOnly)throw Error('Offline');
  // R083: the read waits for the startup build check while saved data (above) paints at once; a cancel ends the
  // wait. Its activity and deadline start after it. A failed check falls back to saved data silently and records
  // no read failure (gated): the startup banner is the only explanation.
  if(access.awaitStartup){const gate=access.awaitStartup;requireCurrent();await new Promise<void>((resolve,reject)=>{controller.signal.addEventListener('abort',()=>reject(new DOMException('Read cancelled','AbortError')),{once:true});gate().then(resolve,error=>{gated=true;reject(error)})});requireCurrent()}
  if(!localCursor&&!options.quiet)done=beginRequest();
  deadline=Date.now()+(localCursor?65000:15000);timer=setTimeout(()=>controller.abort(),deadline-Date.now());
  if(localCursor){
   // SYNC-UX-05: a later page is served from the complete local bundle at once;
   // the coordinator rechecks that domain in the background (throttled). Only a
   // missing bundle waits, and that wait ends as soon as the domain's sync fails.
   const saved=await cachedRead;requireCurrent();
   if(saved&&saved.format==='json'){window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{domain:routeDomain(url.pathname),background:true}}));settled=true;reportFailure(false);return {response:new Response(null,{status:200}),data:structuredClone(saved.data) as T,fromCache:true}}
   const refreshed=await refreshOfflineDataset(access,url.href);requireCurrent();
   if(refreshed===null)throw Error('Offline page is no longer available; refresh the first page');
   settled=true;reportFailure(false);return {response:new Response(null,{status:200}),data:refreshed as T,fromCache:true};
  }
  // Capture the mutation revision before dispatch. An applied write makes
  // this response obsolete even when its HTTP request completes successfully.
  let revision=cacheAllowed?await currentRevision():undefined;
  // A settled command bumps the read revision and the follow-on dataset commit
  // bumps the cache revision. Keep re-reading while either is still changing,
  // with a short growing pause, until the read's own timeout.
  for(let attempt=0;;attempt++){
   if(attempt>0){const pause=Math.min(100*attempt,1000);if(Date.now()+pause>=deadline)throw Error('Read changed during refresh');await new Promise(resolve=>setTimeout(resolve,pause))}
   requireCurrent();const token=await access.token();requireCurrent();
   const response=await fetch(url.href,{method:'GET',headers:{Authorization:'Bearer '+token,'X-MW-Wake-Deadline':String(Date.now()+(options.wakeMs??15000))},signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
   requireCurrent();
   if(response.status===401||response.status===403){denied=true;settled=true;failure(scopeKey,false);access.authFailure(response.status);throw Error('Read authorization denied')}
   const data=await (format==='blob'&&response.ok?response.blob():response.json()) as T;requireCurrent();
   if(cacheAllowed){
    const current=await currentRevision();requireCurrent();
    if(current===null){denied=true;settled=true;throw Error('Read owner scope revoked')}
    const cacheCurrent=cacheAllowed?await currentCacheRevision():null;
    if(current!==undefined&&current!==revision||cacheCurrent!==cacheRevision){revision=current;cacheRevision=cacheCurrent;cached=null;continue}
   }
   if(response.status>=500||response.status===429){httpFailure={response,data,revision,cacheRevision,scoped:cacheAllowed};throw Error('Read temporarily unavailable');}
   if(response.ok&&cacheAllowed&&!options.quiet&&revision!=null&&cacheable(data)){
    try{
     if(!await repository!.syncAuthorized())await repository!.authorize();
     await repository!.saveCachedResponse(key,{data,format,contentType:response.headers.get('Content-Type')??(format==='json'?'application/json':'application/octet-stream')},revision,cacheRevision);
    }catch{/* Unavailable local storage must not block an authenticated online read. */}
    requireCurrent();const current=await currentRevision(),cacheCurrent=cacheAllowed?await currentCacheRevision():cacheRevision;requireCurrent();
    if(current!==undefined&&current!==revision||cacheCurrent!==cacheRevision){revision=current;cacheRevision=cacheCurrent;cached=null;continue}
   }else if(cacheAllowed&&response.status===404)await repository!.remove('cache',key).catch(()=>{});
   settled=true;reportFailure(!response.ok);return {response,data,fromCache:false};
  }
 }catch(error){
  if(!denied&&!options.signal?.aborted)reportFailure(true);
  const fallback=cached??await cachedRead.catch(()=>null);
  // Explicit navigation aborts and authorization failures must never resurrect
  // cached records. Timeouts may retain the already displayed saved response.
  if(!denied&&!options.signal?.aborted&&fallback&&fallback.format===format&&await repository!.syncAuthorized()&&await repository!.readRevision()===fallback.revision&&await currentCacheRevision()===cachedEpoch){
   settled=true;reportFailure(true,true);return savedResult<T>(fallback);
  }
  if(httpFailure&&!denied&&!options.signal?.aborted){
   requireCurrent();
   // Preserve the server's status/body/request reference when no valid saved
   // response exists, without exposing a response from an obsolete owner epoch.
   if(!httpFailure.scoped||await repository!.syncAuthorized()&&await repository!.readRevision()===httpFailure.revision&&await currentCacheRevision()===httpFailure.cacheRevision){
    requireCurrent();settled=true;return {response:httpFailure.response,data:httpFailure.data,fromCache:false};
   }
  }
  throw error;
 }finally{settled=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);done()}
}
export const readCachedJson=<T=any>(access:Access,path:string,options:Options<T>={})=>read<T>(access,path,options,'json');
export const readCachedBlob=(access:Access,path:string,options:Options<Blob>={})=>read<Blob>(access,path,options,'blob');
export const invalidateCachedReads=(access:Pick<Access,'offline'>)=>access.offline?.invalidateReads().catch(()=>{})??Promise.resolve();
