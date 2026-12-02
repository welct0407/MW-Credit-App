import {applicationEnvironment,firebaseIssuer} from './environment';
import {releaseNumber} from './release';
import {readRunningBuildVersion} from './build-version';
import {clientEvents} from './client-events';
import type {OwnerOfflineRepository} from './owner-offline';
import {datasetDiagnostics,type OfflinePreparation} from './offline-dataset';
import {startupTimingSnapshot} from './startup-timing';
import {accountHash,buildTroubleshootingPayload,describePendingRows,sha256Hex,signedOutPendingRow,troubleshootingFileName,type PendingRowInput} from './troubleshooting-report';
import {encryptTroubleshooting,troubleshootingFileText,troubleshootingSupported} from './troubleshooting-envelope';
/** R072 troubleshooting: browser reads for the encrypted file. Each section fails on its own; nothing here writes. */
export type TroubleshootingContext={pwa:{startup:string;standalone:boolean;waiting:boolean;reloadAvailable:boolean;unavailable:boolean;canonical:boolean};status:string;rootError:{code?:string;reference?:string}|null;signInErrorCode:string|null;uid:string|null;hasCommandAccess:boolean;repository:OwnerOfflineRepository|null;preparation:OfflinePreparation|null};
export const troubleshootingAvailable=()=>troubleshootingSupported(__TROUBLESHOOTING_PUBLIC_KEY__);
const domains=['records','collection','cash','management','notifications'];
const minutes=(time:number|null|undefined)=>typeof time==='number'?Math.round((Date.now()-time)/60000):null;
const megabytes=(bytes:number|undefined)=>typeof bytes==='number'?Math.round(bytes/104857.6)/10:null;
const isoTime=(time:number|null|undefined)=>typeof time==='number'&&Number.isFinite(time)?new Date(time).toISOString():null;
async function section<T>(read:()=>Promise<T>,timeoutMs=4000):Promise<T|{unavailable:string}>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([read(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timed out')),timeoutMs)})])}
 catch(error){return {unavailable:error instanceof Error?error.message:'error'}}
 finally{clearTimeout(timer)}
}
async function device(){
 const storage=navigator.storage,estimate=await storage?.estimate?.().catch(()=>null),connection=(navigator as Navigator&{connection?:{effectiveType?:string}}).connection;
 // R133: memory and cores (slow startup), and whether the browser discarded this tab before it was shown again.
 const hints={deviceMemory:(navigator as Navigator&{deviceMemory?:number}).deviceMemory??null,hardwareConcurrency:navigator.hardwareConcurrency??null,visibilityState:document.visibilityState,wasDiscarded:(document as Document&{wasDiscarded?:boolean}).wasDiscarded??null};
 return {...hints,userAgent:navigator.userAgent,platform:navigator.platform,language:navigator.language,viewport:{width:innerWidth,height:innerHeight},devicePixelRatio,displayMode:['standalone','minimal-ui','fullscreen','browser'].find(mode=>matchMedia('(display-mode: '+mode+')').matches)??'unknown',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,online:navigator.onLine,connection:connection?.effectiveType??null,storage:estimate?{usageMB:megabytes(estimate.usage),quotaMB:megabytes(estimate.quota)}:null,persisted:await storage?.persisted?.().catch(()=>null)??null};
}
async function serviceWorker(){
 if(!('serviceWorker' in navigator))return {supported:false};
 const registration=await navigator.serviceWorker.getRegistration().catch(()=>undefined),names=typeof caches==='undefined'?[]:(await caches.keys()).filter(name=>name.startsWith('mw-credit-'));
 return {supported:true,controller:!!navigator.serviceWorker.controller,active:registration?.active?.state??null,waiting:registration?.waiting?.state??null,installing:registration?.installing?.state??null,caches:await Promise.all(names.map(async name=>({name,entries:(await (await caches.open(name)).keys()).length})))};
}
const kindRange=(kind:string)=>IDBKeyRange.bound(kind+':',kind+':￿');
/** Signed out: every owner store of this environment on the device, read-only (as owner-offline.ts sweepOtherOwners finds them); counts and sync metadata only. */
async function signedOutStorage(names:string[]){
 if(typeof indexedDB?.databases!=='function')return {supported:false,note:'indexedDB.databases() is not supported in this browser; saved changes could not be counted.'};
 const prefix='mw-credit-'+applicationEnvironment+'-owner:',owners=[];
 for(const {name} of await indexedDB.databases()){
  if(!name?.startsWith(prefix))continue;
  // The namespace and the bare uid inside it are both scrubber secrets.
  const owner=name.slice(prefix.length),uid=owner.startsWith(firebaseIssuer+':')?owner.slice(firebaseIssuer.length+1):owner.slice(owner.lastIndexOf(':')+1);names.push(name,owner,uid);
  const summary=await new Promise<{kinds:Record<string,number>;pending:ReturnType<typeof signedOutPendingRow>[]}|null>(resolve=>{const request=indexedDB.open(name);
   request.onupgradeneeded=()=>request.transaction?.abort();request.onerror=request.onblocked=()=>resolve(null);
   request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains('records')){db.close();resolve(null);return}
    const tx=db.transaction('records','readonly'),store=tx.objectStore('records'),keys=store.getAllKeys(),rows=store.getAll(kindRange('pending'));
    tx.oncomplete=()=>{db.close();const kinds:Record<string,number>={};for(const key of keys.result)kinds[String(key).split(':')[0]]=(kinds[String(key).split(':')[0]]??0)+1;resolve({kinds,pending:(rows.result as PendingRowInput[]).map(signedOutPendingRow)})};
    tx.onerror=tx.onabort=()=>{db.close();resolve(null)};
   };
  });
  owners.push({namespace:(await sha256Hex(name)).slice(0,16),...(summary??{unavailable:'could not open'})});
 }
 return {supported:true,owners};
}
async function offline(repository:OwnerOfflineRepository,preparation:OfflinePreparation|null){
 const counts=await repository.diagnosticCounts(),diagnostics=datasetDiagnostics(repository.scopeName);
 // R133 (R130 records 503): each domain's last request, status and error code; the recent check cycles; the receipt
 // counts and a read of a few stored receipts (R132 unreadable blob).
 const domainRequests=(domain:string)=>{const value=diagnostics.domains[domain];return {lastAttemptAt:isoTime(value?.lastAttemptAt),lastSuccessAt:isoTime(value?.lastSuccessAt),lastFailureAt:isoTime(value?.lastFailureAt),lastStatus:value?.lastStatus??null,lastCode:value?.lastCode??null,lastDurationMs:value?.lastDurationMs??null,attempts:value?.attempts??0,failures:value?.failures??0,
  // R195 (schema 3): requests cut off by the background, the class and step of the last local failure, and where the
  // last answered check and the slowest one since the app started spent their time.
  interruptions:value?.interruptions??0,lastErrorName:value?.lastErrorName??null,lastErrorStage:value?.lastErrorStage??null,lastTimings:value?.lastTimings??null,slowest:value?.slowest?{...value.slowest,at:isoTime(value.slowest.at)}:null}};
 const receipts=diagnostics.receipts;
 return {preparation:preparation&&{state:preparation.state,completed:preparation.completed,total:preparation.total,updating:preparation.updating,updateFailed:preparation.updateFailed,failedDomains:preparation.failedDomains?preparation.failedDomains.split(','):[],lastCheckedAgeMinutes:minutes(preparation.lastChecked),activity:preparation.activity??''},
  domains:domains.map(domain=>({domain,complete:counts.datasets.includes(domain),partial:counts.progress.includes(domain),...domainRequests(domain)})),leaseAgeMinutes:minutes(counts.leaseVerifiedAt),kinds:counts.kinds,
  recentCycles:diagnostics.recentCycles.map(cycle=>({startedAt:isoTime(cycle.startedAt),trigger:cycle.trigger,durationMs:cycle.durationMs,failedDomains:cycle.failedDomains})),
  receiptCounts:receipts&&{downloaded:receipts.downloaded,queued:receipts.queued,failed:receipts.failed,refused:receipts.refused,lastRefusalAt:isoTime(receipts.lastRefusalAt)},
  receiptSample:await section(()=>repository.sampleDatasetMedia(3)),
  // R197 (schema 4): what the last reconciliation heals changed (counts and field names only; never ids or values).
  reconcileDiffs:await section(async()=>healDiffs(await repository.readReconcileDiffs())),
  drafts:counts.kinds.draft??0,snapshots:counts.kinds.snapshot??0,receipts:counts.kinds['dataset-media']??0,pending:counts.kinds.pending??0};
}
/** R197: the stored heal-time differences, reduced to their known fields and shapes (a second guard after the recorder). */
const healName=(value:unknown,limit:number)=>typeof value==='string'&&new RegExp('^[A-Za-z][A-Za-z0-9,]{0,'+(limit-1)+'}$').test(value)?value:null;
const healCount=(value:unknown)=>typeof value==='number'&&Number.isInteger(value)&&value>=0?value:null;
export const healDiffs=(stored:unknown)=>(Array.isArray(stored)?stored:[]).slice(-5).map((entry:any)=>({domain:healName(entry?.domain,20),at:isoTime(entry?.at),writtenBy:healName(entry?.writtenBy,20),
 keys:(Array.isArray(entry?.keys)?entry.keys:[]).slice(0,64).map((item:any)=>({key:healName(item?.key,64),added:healCount(item?.added),removed:healCount(item?.removed),changed:healCount(item?.changed),fields:(Array.isArray(item?.fields)?item.fields:[]).map((field:unknown)=>healName(field,40)).filter((field:string|null):field is string=>field!==null&&!field.includes(',')).slice(0,24)}))}));
/** R133: the build the server offers now, next to the running one (an app left on an old build). */
async function latestBuild(){
 const response=await fetch('/build-version.json',{cache:'no-store',credentials:'omit'});if(!response.ok)return {unavailable:'status '+response.status};
 const marker=await response.json();return {version:typeof marker?.version==='string'?marker.version:null,release:typeof marker?.release==='string'?marker.release:null};
}
/** Reads everything for the payload, then scrubs it (troubleshooting-report.ts). */
export async function collectTroubleshooting(context:TroubleshootingContext,createdAt=new Date()){
 const {pwa,repository,uid}=context,signedIn=!!uid,names:string[]=[];
 const build=await readRunningBuildVersion().catch(()=>null),latest=await section(latestBuild,3000);
 const app={release:releaseNumber,commit:__SOURCE_COMMIT__,build,environment:applicationEnvironment,pwa:{startup:pwa.startup,standalone:pwa.standalone,waiting:pwa.waiting,reloadAvailable:pwa.reloadAvailable,unavailable:pwa.unavailable,canonical:pwa.canonical},
  latestBuild:latest,buildMismatch:build&&'version' in latest&&latest.version?build!==latest.version:null,startup:startupTimingSnapshot()};
 const codes={status:context.status,rootError:context.rootError?{code:context.rootError.code??null,reference:context.rootError.reference??null}:null,signInError:context.signInErrorCode};
 const pending=signedIn&&repository?await section(async()=>describePendingRows(await repository.list('pending'))):undefined;
 const failedSaves=pending&&'failed' in pending?pending.failed.length:0;
 const payload=buildTroubleshootingPayload({
  app,device:await section(device),serviceWorker:await section(serviceWorker),
  session:signedIn?{...codes,accountHash:await accountHash(uid),hasCommandAccess:context.hasCommandAccess}:codes,
  events:clientEvents(),
  ...(signedIn?{offline:repository?await section(()=>offline(repository,context.preparation)):{unavailable:'no offline repository'},pending:pending as never}:{signedOutStorage:await section(()=>signedOutStorage(names))}),
 },{createdAt,secrets:[uid,repository?.scopeName,...names,import.meta.env.VITE_API_ORIGIN,import.meta.env.VITE_COMMAND_API_ORIGIN,import.meta.env.VITE_CHAT_API_ORIGIN,import.meta.env.VITE_FIREBASE_API_KEY,import.meta.env.VITE_FIREBASE_APP_ID]});
 return {payload,failedSaves};
}
/** The encrypted .txt (text/plain: Chromium Web Share rejects .json). Throws when it cannot be made; there is no plaintext fallback. */
export async function prepareTroubleshootingFile(context:TroubleshootingContext){
 if(!troubleshootingAvailable())throw Error('Troubleshooting file unavailable');
 const createdAt=new Date(),{payload,failedSaves}=await collectTroubleshooting(context,createdAt);
 const envelope=await encryptTroubleshooting(payload,{publicKeyPem:__TROUBLESHOOTING_PUBLIC_KEY__,environment:applicationEnvironment,createdAt});
 return {file:new File([troubleshootingFileText(envelope)],troubleshootingFileName(applicationEnvironment,createdAt),{type:'text/plain'}),failedSaves};
}
