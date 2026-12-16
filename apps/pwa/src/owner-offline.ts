import {offlineNamespace,applicationEnvironment,type ApplicationEnvironment} from './environment';
import {validateViewedSnapshot,type ViewedSnapshot} from './viewed-snapshot';
const expiry=24*60*60*1000;
/** Unsent form drafts kept per owner namespace, across every domain (R221: Saved changes › Saved drafts shows the count). */
export const draftLimit=5;
/** APP-OFFLINE-04: offline read data is kept for 7 days after the last successful online check (lease:owner.verifiedAt). */
const retention=7*expiry;
const retainedKinds=['dataset','dataset-progress','dataset-media','dataset-media-refused','cache','snapshot'];
/** Keys are `kind:id`; a bounded key range reads or deletes one kind without walking the store. */
const kindRange=(kind:string)=>IDBKeyRange.bound(kind+':',kind+':\uffff');
/** Deletes stale offline read data; pending:* rows, drafts, the lease and meta rows are never touched. */
function sweepStale(db:IDBDatabase){return new Promise<void>(resolve=>{
 const tx=db.transaction('records','readwrite'),store=tx.objectStore('records');
 tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>resolve();
 const lease=store.get('lease:owner');lease.onsuccess=()=>{const verifiedAt=lease.result?.value?.verifiedAt;if(typeof verifiedAt==='number'&&Date.now()-verifiedAt<retention)return;
  for(const kind of retainedKinds)store.delete(kindRange(kind))};
})}
/** The same rule for every other owner namespace of this environment on the device (once per page load, never blocks the current owner). */
const sweptEnvironments=new Set<string>();
async function sweepOtherOwners(environment:ApplicationEnvironment,current:string){
 if(sweptEnvironments.has(environment)||typeof indexedDB.databases!=='function')return;sweptEnvironments.add(environment);
 const prefix='mw-credit-'+environment+'-owner:';
 for(const {name} of await indexedDB.databases().catch(()=>[])){
  if(!name||name===current||!name.startsWith(prefix))continue;
  await new Promise<void>(resolve=>{const request=indexedDB.open(name);
   request.onupgradeneeded=()=>request.transaction?.abort();request.onerror=request.onblocked=()=>resolve();
   request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains('records')){db.close();resolve();return;}void sweepStale(db).then(()=>{db.close();resolve()})};
  });
 }
}
const namespaceEpochs=new Map<string,number>();
/** deferred: the row waited past its first send (saved offline, or re-queued after a failed/busy attempt); only such rows announce mw-offline-synced (SYNC-UX-R01). */
export type PendingSync={state:'queued'|'syncing'|'blocked';code?:string;outcome?:any;attempted?:boolean;leaseOwner?:string;leaseUntil?:number;exclusive?:boolean;deferred?:boolean};
type Saved<T>={key:string;kind:'snapshot'|'draft'|'pending'|'lease'|'cache'|'dataset'|'dataset-media';savedAt:number;value:T;sync?:PendingSync;identity?:string};
export type CachedResponse={data:any;contentType:string;format:'json'|'blob';savedAt:number;revision:number};
const changed=()=>window.dispatchEvent(new Event('mw-offline-saved'));
const readsInvalidated=()=>window.dispatchEvent(new Event('mw-read-invalidated'));
async function pendingIdentity(value:any){
 const image=value?.receipt?.image;
 if(!(image instanceof Blob))return JSON.stringify(value);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
 return JSON.stringify({...value,receipt:{...value.receipt,image:{type:image.type,size:image.size,hash}}});
}
// R132: images are stored and restored as owned in-memory copies. A Blob read back from IndexedDB (a restored draft's
// receipt) stays tied to its source record in WebKit; once that record is rewritten or deleted the Blob is unreadable, and a
// pending row that stored it fails every later rewrite ("Error preparing Blob/File data"), so it would stay queued for ever.
// Copies are made before a transaction opens (an await inside it would let it auto-commit). An unreadable image fails a
// pending or cache save (a payment is never queued with a broken receipt); a draft drops it (ownedDraft). Type, size, name
// and row shape are kept.
async function ownedBlobs<T>(value:T,onUnreadable?:(path:string[])=>void,path:string[]=[]):Promise<T>{
 if(value instanceof Blob){let bytes:ArrayBuffer;try{bytes=await value.arrayBuffer()}catch(error){if(!onUnreadable)throw error;onUnreadable(path);return null as T}return (value instanceof File?new File([bytes],value.name,{type:value.type,lastModified:value.lastModified}):new Blob([bytes],{type:value.type})) as T}
 if(Array.isArray(value))return await Promise.all(value.map((item,index)=>ownedBlobs(item,onUnreadable,[...path,String(index)]))) as T;
 if(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(await Promise.all(Object.entries(value).map(async([key,item])=>[key,await ownedBlobs(item,onUnreadable,[...path,key])]))) as T;
 return value;
}
/** A draft's unreadable receipt image is dropped with its receipt fields, as each form's Remove receipt does, so the owner re-attaches it. */
async function ownedDraft<T>(value:T):Promise<T>{
 const dropped:string[]=[];const owned:any=await ownedBlobs(value,path=>dropped.push(path.join('.')));
 const draft=owned?.draft;
 if(dropped.includes('draft.receiptImage')&&draft?.kind==='close')Object.assign(draft,{receipt:null,receiptName:'',transferTime:''});
 if(dropped.includes('draft.receiptImage')&&draft?.kind==='correction')Object.assign(draft,{receiptId:null,receiptMode:draft.preview?.source?.receiptReference?'remove':'preserve'});
 if(dropped.includes('image')&&owned&&'selectionRows' in owned)Object.assign(owned,{slipDate:null,transferTime:''});
 return owned;
}
/**
 * Caller supplies the owner session. No authentication is inferred here. R132: the scope may be opened for the persisted
 * (provisional) uid before Firebase confirms it; until then the only writes are uid-independent expiry cleanup and the
 * user's own drafts and saved changes, which stay in this scope and are kept (purge keepPending) if Firebase confirms a
 * different uid.
 */
export function ownerOfflineRepository(identity:{issuer:string;uid:string},environment:ApplicationEnvironment=applicationEnvironment) {
 const name=offlineNamespace(identity,environment);
 const instanceEpoch=namespaceEpochs.get(name)??0;
 const validInstance=()=>instanceEpoch===(namespaceEpochs.get(name)??0);
 // WebKit can drop an installed app's IndexedDB connection (backgrounding, storage restart). A closed,
 // superseded or failed connection is forgotten so the next transaction opens a fresh one.
 let opened:Promise<IDBDatabase>|null=null;
 const drop=(connection:Promise<IDBDatabase>)=>{if(opened===connection)opened=null};
 const open=():Promise<IDBDatabase>=>{if(opened)return opened;const connection=new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open(name,1);request.onupgradeneeded=()=>request.result.createObjectStore('records',{keyPath:'key'});
  request.onsuccess=()=>{const db=request.result;db.onclose=()=>drop(connection);db.onversionchange=()=>{db.close();drop(connection)};void sweepStale(db).then(()=>{resolve(db);void sweepOtherOwners(environment,name).catch(()=>{})})};request.onerror=()=>{drop(connection);reject(Error('Offline storage unavailable'))};
 });opened=connection;return connection};
 const lost=(error:unknown)=>['UnknownError','InvalidStateError'].includes((error as {name?:string}|null)?.name??'');
 // Capture the durable namespace epoch when this owner-scoped instance is created.
 // Purge advances it atomically; late writes from other tabs cannot restore old data.
 const capturedEpoch=open().then(db=>new Promise<string>((resolve,reject)=>{
  const tx=db.transaction('records','readonly'),req=tx.objectStore('records').get('meta:epoch');
  req.onsuccess=()=>resolve(req.result?.value??'initial');req.onerror=()=>reject(Error('Offline storage unavailable'));
 }));
 void capturedEpoch.catch(()=>{});
 async function transaction<T>(mode:IDBTransactionMode,work:(store:IDBObjectStore,done:(value:T)=>void,fail:(error:Error)=>void)=>void,bypassEpoch=false,retried=false):Promise<T>{
  if(mode==='readwrite'&&!bypassEpoch&&!validInstance())throw Error('Offline owner scope revoked');
  const connection=open(),db=await connection,expected=await capturedEpoch;
  if(mode==='readwrite'&&!bypassEpoch&&!validInstance())throw Error('Offline owner scope revoked');
  return new Promise((resolve,reject)=>{let settled=false,tx:IDBTransaction,value:T;
   // A lost connection aborts the transaction before it commits: reopen and run the whole transaction once more.
   const reopen=(error:unknown)=>{if(settled||retried||!lost(error))return false;settled=true;drop(connection);resolve(transaction(mode,work,bypassEpoch,true));return true};
   try{tx=db.transaction('records',mode)}catch(error){if(!reopen(error))reject(error);return}
   tx.oncomplete=()=>{settled=true;resolve(value)};tx.onerror=tx.onabort=event=>{if(!reopen(tx.error??(event.target as IDBRequest|null)?.error)){settled=true;reject(Error('Offline storage unavailable, full or owner scope revoked'))}};
   const store=tx.objectStore('records');
   const fail=(error:Error)=>{settled=true;reject(error);tx.abort()};
   const execute=()=>{try{work(store,result=>{value=result},fail)}catch(error){settled=true;tx.abort();reject(error)}};
   if(mode==='readwrite'&&!bypassEpoch){const req=store.get('meta:epoch');req.onsuccess=()=>{if(!validInstance()||(req.result?.value??'initial')!==expected){tx.abort();return;}execute()};}
   else execute();
  });
 }
 async function read<T>(kind:Saved<T>['kind'],id:string){
  const value=await transaction<Saved<T>|undefined>('readonly',(store,done)=>{const req=store.get(kind+':'+id);req.onsuccess=()=>done(req.result)});
  if(value?.kind==='snapshot'&&Date.now()-value.savedAt>expiry){await remove(kind,id);return null;}
  if(value?.kind==='draft')return {...value,value:await ownedDraft(value.value)};
  return value??null;
 }
 // R132: WebKit can also drop a record's Blob when the record is rewritten with the Blob it was just read with (a claim
 // or settle under load), leaving the pending row unsendable. Those rewrites store an owned copy of the receipt image read
 // just before (outside the transaction); one copy per sync attempt (claim, dispatch, settle; pending rows are immutable).
 // An image that is already unreadable is rewritten as it was.
 const imageCopies=new Map<string,Blob>();
 async function pendingImageCopy(id:string){
  const saved=imageCopies.get(id);if(saved)return saved;
  const image=(await read<any>('pending',id).catch(()=>null))?.value?.receipt?.image;
  if(!(image instanceof Blob))return null;
  try{const copy=await ownedBlobs(image);imageCopies.set(id,copy);return copy}catch{return null}
 }
 function withImageCopy(row:Saved<any>,image:Blob|null):Saved<any>{
  const current=row.value?.receipt?.image;
  return image&&current instanceof Blob&&current.size===image.size&&current.type===image.type?{...row,value:{...row.value,receipt:{...row.value.receipt,image}}}:row;
 }
 function bumpReadRevision(store:IDBObjectStore){const request=store.get('meta:read-revision');request.onsuccess=()=>store.put({key:'meta:read-revision',kind:'meta',value:(request.result?.value??0)+1})}
 async function cacheTransaction<T>(mode:IDBTransactionMode,fallback:T,work:(store:IDBObjectStore,done:(value:T)=>void)=>void){
  if(!validInstance())return fallback;const expected=await capturedEpoch;
  return transaction<T>(mode,(store,done)=>{const epoch=store.get('meta:epoch');epoch.onsuccess=()=>{if(!validInstance()||(epoch.result?.value??'initial')!==expected){done(fallback);return;}const lease=store.get('lease:owner');lease.onsuccess=()=>{if(!lease.result||Date.now()-lease.result.value.verifiedAt>=expiry){done(fallback);return;}work(store,done)}}});
 }
 async function remove(kind:Saved<unknown>['kind'],id:string){if(kind==='pending')imageCopies.delete(id);await transaction<void>('readwrite',(store,done)=>{store.delete(kind+':'+id);if(kind==='pending')bumpReadRevision(store);done()});if(kind==='pending'){changed();readsInvalidated()}}
 async function save<T>(kind:Saved<T>['kind'],id:string,value:T,savedAt=Date.now()){
  if(!id)throw Error('Offline record identity required');
  value=kind==='draft'?await ownedDraft(value):await ownedBlobs(value);
  const identity=kind==='pending'?await pendingIdentity(value):undefined;
  await transaction<void>('readwrite',(store,done,fail)=>{
   const req=store.get(kind+':'+id);req.onsuccess=()=>{
    const existing=req.result as Saved<unknown>|undefined;
    if(kind==='pending'&&existing){if((existing.identity??JSON.stringify(existing.value))!==identity){fail(Error('Saved request is immutable'));return;}done();return;}
    const put=()=>{store.put({key:kind+':'+id,kind,savedAt,value,...(kind==='pending'?{identity,sync:{state:'queued',attempted:false,deferred:!navigator.onLine}}:{})});done()};
    if(kind!=='draft'&&kind!=='snapshot'){put();return;}
    const others=store.getAll(kindRange(kind));others.onsuccess=()=>{
     const rows=(others.result as Saved<unknown>[]).filter(row=>row.key!==kind+':'+id);
     if(kind==='draft'&&rows.length>=draftLimit){fail(Error('Offline draft limit reached'));return;}
     if(kind==='snapshot')for(const row of rows.sort((a,b)=>b.savedAt-a.savedAt).slice(19))store.delete(row.key);
     put();
    };
   };
  });
  if(kind==='pending'){changed();window.dispatchEvent(new Event('mw-offline-queued'));}
 }
 return {
  scopeName:name,environment,
  async readRevision(){
   if(!validInstance())return null;const expected=await capturedEpoch;
   return transaction<number|null>('readonly',(store,done)=>{const epoch=store.get('meta:epoch');epoch.onsuccess=()=>{if(!validInstance()||(epoch.result?.value??'initial')!==expected){done(null);return;}const request=store.get('meta:read-revision');request.onsuccess=()=>done(request.result?.value??0)}});
  },
  async readCacheRevision(){return cacheTransaction<number|null>('readonly',null,(store,done)=>{const request=store.get('meta:cache-revision');request.onsuccess=()=>done(request.result?.value??0)})},
  async invalidateReads(){await transaction<void>('readwrite',(store,done)=>{bumpReadRevision(store);done()});readsInvalidated()},
  async readDataset(domain:string){return cacheTransaction<any|null>('readonly',null,(store,done)=>{const request=store.get('dataset:'+domain);request.onsuccess=()=>{const row=request.result;if(!row){done(null);return;}const current=store.get('meta:read-revision');current.onsuccess=()=>done({...row.value,cacheStale:row.revision!==(current.result?.value??0)})}})},
  /** R064: a partial walk survives the owner's own settled writes; the coordinator re-pins it to the current revision and rechecks. */
  async readDatasetProgress(domain:string){return cacheTransaction<any|null>('readonly',null,(store,done)=>{const request=store.get('dataset-progress:'+domain);request.onsuccess=()=>done(request.result?.value??null)})},
  async discardDatasetProgress(domain:string){return cacheTransaction<void>('readwrite',undefined,(store,done)=>{store.delete('dataset-progress:'+domain);done()})},
  async saveDatasetProgress(domain:string,value:any,revision:number,expectedCursor?:string|null){
   if(!['records','collection','cash','management','notifications'].includes(domain)||value?.schemaVersion!==1||value.domain!==domain||value.complete!==false||!value.data)throw Error('Invalid offline dataset progress');
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{const current=store.get('meta:read-revision');current.onsuccess=()=>{if((current.result?.value??0)!==revision){done(false);return;}const stage=store.get('dataset-progress:'+domain);stage.onsuccess=()=>{if(expectedCursor!==undefined&&(stage.result?.value?.nextCursor??null)!==expectedCursor){done(false);return;}store.put({key:'dataset-progress:'+domain,kind:'dataset-progress',savedAt:Date.now(),revision,value});done(true)}}});
  },
  async saveDataset(domain:string,value:any,revision:number,expectedCursor?:string|null,expectedBase?:string|null,invalidateCache=true){
   if(!['records','collection','cash','management','notifications'].includes(domain)||value?.schemaVersion!==1||value.domain!==domain||value.complete!==true||!value.data)throw Error('Incomplete offline dataset');
   // Complete datasets are retained separately from the evictable response cache.
   // A failed/quota-exceeded transaction leaves the previous complete bundle intact.
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{const current=store.get('meta:read-revision');current.onsuccess=()=>{if((current.result?.value??0)!==revision){done(false);return;}const stage=store.get('dataset-progress:'+domain);stage.onsuccess=()=>{if(expectedCursor!==undefined&&(stage.result?.value?.nextCursor??null)!==expectedCursor){done(false);return;}const existing=store.get('dataset:'+domain);existing.onsuccess=()=>{const prior=existing.result?.value;
    if(expectedBase!==undefined&&(prior?JSON.stringify([prior.generation??null,prior.asOf,prior.sourceVersion??null]):null)!==expectedBase||existing.result?.revision===revision&&Date.parse(prior?.asOf)>Date.parse(value.asOf)){done(false);return;}
    // Data and checkpoint move together. Local mutations, drafts and pending
    // commands keep their own revision and immutable payloads.
    store.put({key:'dataset:'+domain,kind:'dataset',savedAt:Date.now(),revision,value});store.delete('dataset-progress:'+domain);
    // A response cached before this commit must not hide the newer dataset.
    if(!invalidateCache){done(true);return;}
    const cacheRevision=store.get('meta:cache-revision');cacheRevision.onsuccess=()=>store.put({key:'meta:cache-revision',kind:'meta',value:(cacheRevision.result?.value??0)+1});
    store.delete(kindRange('cache'));done(true);
   }}}});
  },
  /** R078: applies a narrow local patch to a complete bundle in one transaction. The progress row of a walk in
   * flight, the read revision and the bundle metadata stay as they are: that walk's commit replaces the patch.
   * mutate runs inside the transaction (synchronous) and returns the patched bundle, or null to leave it. */
  async patchDataset(domain:string,mutate:(value:any)=>any){
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{const request=store.get('dataset:'+domain);request.onsuccess=()=>{const row=request.result;if(!row?.value?.complete){done(false);return;}
    let value:any;try{value=mutate(structuredClone(row.value))}catch{value=null}
    const prior=row.value;if(value?.complete!==true||value.domain!==domain||!value.data||value.sourceVersion!==prior.sourceVersion||value.asOf!==prior.asOf||value.generation!==prior.generation){done(false);return;}
    store.put({...row,savedAt:Date.now(),value});done(true)}});
  },
  /** R078 reconciliation: the time of the last completed reconciliation (meta row, survives reloads). */
  async readReconciledAt(){return cacheTransaction<number|null>('readonly',null,(store,done)=>{const request=store.get('meta:reconciled-at');request.onsuccess=()=>{const value=request.result?.value;done(typeof value==='number'?value:null)}})},
  async saveReconciledAt(at:number){return cacheTransaction<boolean>('readwrite',false,(store,done)=>{store.put({key:'meta:reconciled-at',kind:'meta',value:at,savedAt:Date.now()});done(true)})},
  /** R078: the last reconciliation pass that could not finish (its time, its 06:00/18:00 slot and the domains it did finish). */
  async readReconcileAttempt(){return cacheTransaction<{at:number;slot:number;done:string[]}|null>('readonly',null,(store,done)=>{const request=store.get('meta:reconcile-tried-at');request.onsuccess=()=>{const value=request.result?.value;done(value&&typeof value.at==='number'&&typeof value.slot==='number'&&Array.isArray(value.done)&&value.done.every((domain:unknown)=>typeof domain==='string')?{at:value.at,slot:value.slot,done:[...value.done]}:null)}})},
  async saveReconcileAttempt(attempt:{at:number;slot:number;done:string[]}|null){return cacheTransaction<boolean>('readwrite',false,(store,done)=>{if(attempt)store.put({key:'meta:reconcile-tried-at',kind:'meta',value:attempt,savedAt:Date.now()});else store.delete('meta:reconcile-tried-at');done(true)})},
  /** UX-RECON-03: areas whose reconciliation mismatch persisted after the heal ({domain, checkedAt, notifiedAt}). */
  async readReconcileFlags(){return cacheTransaction<{domain:string;checkedAt:number;notifiedAt:number|null}[]>('readonly',[],(store,done)=>{const request=store.get('meta:reconcile-flags');request.onsuccess=()=>{const value=request.result?.value;done(Array.isArray(value)?value.filter((flag:any)=>flag&&typeof flag.domain==='string'&&typeof flag.checkedAt==='number').map((flag:any)=>({domain:flag.domain,checkedAt:flag.checkedAt,notifiedAt:typeof flag.notifiedAt==='number'?flag.notifiedAt:null})):[])}})},
  // R197: the last heal-time differences (offline-dataset.ts datasetHealDiff: counts and field names only), newest last.
  async readReconcileDiffs(){return cacheTransaction<any[]>('readonly',[],(store,done)=>{const request=store.get('meta:reconcile-diffs');request.onsuccess=()=>{const value=request.result?.value;done(Array.isArray(value)?value:[])}})},
  async saveReconcileDiffs(diffs:any[]){return cacheTransaction<boolean>('readwrite',false,(store,done)=>{if(diffs.length)store.put({key:'meta:reconcile-diffs',kind:'meta',value:diffs,savedAt:Date.now()});else store.delete('meta:reconcile-diffs');done(true)})},
  async saveReconcileFlags(flags:{domain:string;checkedAt:number;notifiedAt:number|null}[]){return cacheTransaction<boolean>('readwrite',false,(store,done)=>{if(flags.length)store.put({key:'meta:reconcile-flags',kind:'meta',value:flags,savedAt:Date.now()});else store.delete('meta:reconcile-flags');done(true)})},
  async readDatasetMedia(key:string){return cacheTransaction<CachedResponse|null>('readonly',null,(store,done)=>{const request=store.get('dataset-media:'+key);request.onsuccess=()=>{const row=request.result;if(!row){done(null);return;}const current=store.get('meta:read-revision');current.onsuccess=()=>done({data:row.value,format:'blob',contentType:row.value.type,savedAt:row.savedAt,revision:current.result?.value??0})}})},
  /** Keys of every stored receipt (without the kind prefix); blobs are not loaded. */
  async listDatasetMediaKeys(){return cacheTransaction<string[]>('readonly',[],(store,done)=>{const request=store.getAllKeys(kindRange('dataset-media'));request.onsuccess=()=>done((request.result as string[]).map(key=>key.slice('dataset-media:'.length)))})},
  async removeDatasetMedia(key:string){return cacheTransaction<void>('readwrite',undefined,(store,done)=>{store.delete('dataset-media:'+key);done()})},
  /** Receipts the server refused definitively (422 receipt_reference_unsupported), by media key, with the receipt time
   * (ms) refused and when the marker was written. Offline read data like the stored receipts: swept with them and
   * removed by a purge. */
  async readDatasetMediaRefusals(){return cacheTransaction<{key:string;version:number;savedAt:number}[]>('readonly',[],(store,done)=>{const request=store.getAll(kindRange('dataset-media-refused'));request.onsuccess=()=>done((request.result as any[]).filter(row=>row?.kind==='dataset-media-refused'&&typeof row.value?.version==='number'&&typeof row.savedAt==='number').map(row=>({key:String(row.key).slice('dataset-media-refused:'.length),version:row.value.version,savedAt:row.savedAt})))})},
  async saveDatasetMediaRefusal(key:string,version:number){
   if(!key||!Number.isFinite(version))throw Error('Invalid receipt refusal');
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{store.put({key:'dataset-media-refused:'+key,kind:'dataset-media-refused',savedAt:Date.now(),value:{version}});done(true)});
  },
  async removeDatasetMediaRefusal(key:string){return cacheTransaction<void>('readwrite',undefined,(store,done)=>{store.delete('dataset-media-refused:'+key);done()})},
  async clearDatasetMediaRefusals(){return cacheTransaction<void>('readwrite',undefined,(store,done)=>{store.delete(kindRange('dataset-media-refused'));done()})},
  /** savedAt: a receipt seeded from the server copy the owner just uploaded records the server's receipt time (R078). */
  async saveDatasetMedia(key:string,value:Blob,revision:number,savedAt=Date.now()){
   if(!(value instanceof Blob)||!['image/png','image/jpeg','image/webp'].includes(value.type))throw Error('Invalid offline receipt');
   value=await ownedBlobs(value);
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{const current=store.get('meta:read-revision');current.onsuccess=()=>{if((current.result?.value??0)!==revision){done(false);return;}store.put({key:'dataset-media:'+key,kind:'dataset-media',savedAt,revision,value});done(true)}});
  },
  // R132: a blob row is not rewritten to touch lastUsed (WebKit can drop a Blob rewritten with itself); blob rows age by savedAt.
  async readCachedResponse(key:string){return cacheTransaction<CachedResponse|null>('readwrite',null,(store,done)=>{const request=store.get('cache:'+key);request.onsuccess=()=>{const row=request.result;if(!row){done(null);return;}const current=store.get('meta:read-revision');current.onsuccess=()=>{if(row.revision!==(current.result?.value??0)){done(null);return;}if(row.value?.format!=='blob')store.put({...row,lastUsed:Date.now()});done({...row.value,savedAt:row.savedAt,revision:row.revision})}}})},
  async saveCachedResponse(key:string,value:Omit<CachedResponse,'savedAt'|'revision'>,revision:number,expectedCacheRevision?:number|null){
   const size=value.format==='blob'&&value.data instanceof Blob?value.data.size:new TextEncoder().encode(JSON.stringify(value.data)).byteLength;
   if(size>8388608)return false;
   if(value.data instanceof Blob)value={...value,data:await ownedBlobs(value.data)};
   return cacheTransaction<boolean>('readwrite',false,(store,done)=>{const version=store.get('meta:read-revision');version.onsuccess=()=>{if((version.result?.value??0)!==revision){done(false);return;}const cacheRevision=store.get('meta:cache-revision');cacheRevision.onsuccess=()=>{if(expectedCacheRevision!==undefined&&(cacheRevision.result?.value??0)!==expectedCacheRevision){done(false);return;}const request=store.getAll(kindRange('cache'));request.onsuccess=()=>{const rows=request.result.filter((row:any)=>row.key!=='cache:'+key).sort((a:any,b:any)=>(b.lastUsed??b.savedAt)-(a.lastUsed??a.savedAt));let count=1,bytes=size;for(const row of rows){count++;bytes+=row.size??0;if(count>512||bytes>33554432)store.delete(row.key)}store.put({key:'cache:'+key,kind:'cache',savedAt:Date.now(),lastUsed:Date.now(),size,value,revision});done(true)}}}});
  },
  async authorize(){await save('lease','owner',{verifiedAt:Date.now()});window.dispatchEvent(new Event('mw-offline-queued'))},
  async authorized(){const lease=await read<{verifiedAt:number}>('lease','owner');return !!lease&&Date.now()-lease.value.verifiedAt<expiry},
  async list(kind:'snapshot'|'draft'|'pending'){
   const rows=await transaction<Saved<any>[]>('readonly',(store,done)=>{const req=store.getAll(kindRange(kind));req.onsuccess=()=>done(req.result)});
   const current=rows.filter(row=>row.kind===kind&&(kind!=='snapshot'||Date.now()-row.savedAt<expiry));
   return kind==='draft'?Promise.all(current.map(async row=>({...row,value:await ownedDraft(row.value)}))):current;
  },
  /** R072 troubleshooting: row counts per kind, the stored and partial dataset domains and the lease time, from keys only (no data loads). */
  async diagnosticCounts(){
   return transaction<{kinds:Record<string,number>;datasets:string[];progress:string[];leaseVerifiedAt:number|null}>('readonly',(store,done)=>{const keys=store.getAllKeys();keys.onsuccess=()=>{const kinds:Record<string,number>={},datasets:string[]=[],progress:string[]=[];
    for(const key of keys.result as string[]){const kind=String(key).split(':')[0];kinds[kind]=(kinds[kind]??0)+1;if(kind==='dataset')datasets.push(String(key).slice(8));if(kind==='dataset-progress')progress.push(String(key).slice(17))}
    const lease=store.get('lease:owner');lease.onsuccess=()=>{const verifiedAt=lease.result?.value?.verifiedAt;done({kinds,datasets:datasets.sort(),progress:progress.sort(),leaseVerifiedAt:typeof verifiedAt==='number'?verifiedAt:null})}}});
  },
  /** R133 troubleshooting (R132 WebKit unreadable blob): reads the bytes of up to `limit` stored receipts, read-only, and
   * counts those that cannot be read (error names only; no key, type or bytes leave this method). */
  async sampleDatasetMedia(limit=3){
   const rows=await transaction<{value?:unknown}[]>('readonly',(store,done)=>{const request=store.getAll(kindRange('dataset-media'),Math.max(1,Math.floor(limit)));request.onsuccess=()=>done(request.result)});
   let unreadable=0;const errors:string[]=[];
   for(const row of rows){const blob=row?.value;if(!(blob instanceof Blob)){unreadable++;errors.push('NotABlob');continue}
    try{await blob.arrayBuffer()}catch(error){unreadable++;errors.push(error instanceof Error&&error.name?error.name:'Error')}}
   return {checked:rows.length,unreadable,errors};
  },
  async saveViewedSnapshot(value:ViewedSnapshot){validateViewedSnapshot(value);const lease=await read<{verifiedAt:number}>('lease','owner');if(!lease||Date.now()-lease.value.verifiedAt>=expiry)throw Error('Offline owner lease expired');await save('snapshot',value.domain+':'+value.recordId,value,Date.parse(value.asOf))},
  async saveSnapshot(id:string,value:{charges:unknown[];[key:string]:unknown}){if(value.charges.length>100)throw Error('Offline snapshot exceeds 100 charges');await save('snapshot',id,value)},
  snapshot:<T,>(id:string)=>read<T>('snapshot',id),
  async saveDraft(id:string,value:{image?:Blob|null;[key:string]:unknown}){if(value.image&&value.image.size>5242880)throw Error('Offline receipt exceeds 5 MiB');await save('draft',id,value)},
  draft:<T,>(id:string)=>read<T>('draft',id),
  savePending:<T,>(id:string,value:T)=>save('pending',id,value),
  pending:<T,>(id:string)=>read<T>('pending',id),
  async syncAuthorized(){
   if(!validInstance())return false;
   const expected=await capturedEpoch;
   return transaction<boolean>('readonly',(store,done)=>{const epoch=store.get('meta:epoch');epoch.onsuccess=()=>{if(!validInstance()||(epoch.result?.value??'initial')!==expected){done(false);return;}const lease=store.get('lease:owner');lease.onsuccess=()=>done(!!lease.result&&Date.now()-lease.result.value.verifiedAt<expiry)}});
  },
  async claimPending(id:string,owner:string,exclusive=false){
   const image=await pendingImageCopy(id);
   const claimed=await transaction<Saved<any>|null>('readwrite',(store,done)=>{const request=store.get('pending:'+id);request.onsuccess=()=>{const stored=request.result as Saved<any>|undefined,row=stored&&withImageCopy(stored,image);if(!row||row.sync?.state==='blocked'||((row.sync?.leaseUntil??0)>Date.now()&&!(exclusive&&row.sync?.exclusive))){done(null);return;}row.sync={state:'syncing',attempted:row.sync?.attempted??true,leaseOwner:owner,leaseUntil:Date.now()+90000,exclusive,deferred:row.sync?.deferred===true};store.put(row);done(row)}});if(claimed)changed();else imageCopies.delete(id);return claimed;
  },
  async markPendingDispatched(id:string,owner:string){
   const image=await pendingImageCopy(id);
   return transaction<boolean>('readwrite',(store,done)=>{const request=store.get('pending:'+id);request.onsuccess=()=>{const row=request.result as Saved<any>|undefined;if(row?.sync?.leaseOwner!==owner){done(false);return;}store.put(withImageCopy({...row,sync:{...row.sync,attempted:true}},image));done(true)}});
  },
  async coalescePendingNote(oldId:string,newId:string,value:any){
   const identity=await pendingIdentity(value);
   const replaced=await transaction<boolean>('readwrite',(store,done)=>{const request=store.get('pending:'+oldId);request.onsuccess=()=>{const row=request.result as Saved<any>|undefined;if(row?.sync?.attempted!==false||(row.sync?.leaseUntil??0)>Date.now()||row.value?.command?.operation!=='borrower.update'||value?.command?.operation!=='borrower.update'||row.value.command.targetId!==value.command.targetId||value.command.requestId!==newId||newId===oldId){done(false);return;}
    const before={...row.value.command.inputs,note:null},after={...value.command.inputs,note:null};if(JSON.stringify(before)!==JSON.stringify(after)||row.value.command.expectedVersion!==value.command.expectedVersion){done(false);return;}const existing=store.get('pending:'+newId);existing.onsuccess=()=>{if(existing.result){done(false);return;}const nextValue=row.value.notePredecessor?{...value,notePredecessor:row.value.notePredecessor}:value;store.delete(row.key);store.put({key:'pending:'+newId,kind:'pending',savedAt:Date.now(),value:nextValue,identity:row.value.notePredecessor?JSON.stringify(nextValue):identity,sync:{state:'queued',attempted:false,deferred:row.sync?.deferred===true||!navigator.onLine}});done(true)}}});
   if(replaced){changed();window.dispatchEvent(new Event('mw-offline-queued'));}return replaced;
  },
  async bindPendingNote(id:string,owner:string,command:any){
   return transaction<boolean>('readwrite',(store,done)=>{const request=store.get('pending:'+id);request.onsuccess=()=>{const row=request.result as Saved<any>|undefined,prior=row?.value?.command;
    if(!row?.value?.notePredecessor||row.sync?.leaseOwner!==owner||row.sync.attempted!==false||command?.operation!=='borrower.update'||command.requestId!==id||JSON.stringify({...prior,expectedVersion:command.expectedVersion})!==JSON.stringify(command)){done(false);return;}
    const value={...row.value,command};delete value.notePredecessor;store.put({...row,value,identity:JSON.stringify(value)});done(true)}});
  },
  /** R156 D2: removes a saved change and every later note change chained to it (notePredecessor), in one transaction.
   * Refused ('leased') while it or a dependant is being sent under another active lease; 'missing' when it is gone.
   * Bumps the read revision and announces mw-offline-saved and mw-read-invalidated (never mw-offline-synced: nothing
   * was applied). The caller (offline-sync.ts discardSavedRequest) first checks a sent request with the server. */
  async discardPending(id:string):Promise<{result:'removed'|'leased'|'missing';removed:string[]}>{
   let removed:string[]=[];
   const result=await transaction<'removed'|'leased'|'missing'>('readwrite',(store,done)=>{const request=store.getAll(kindRange('pending'));request.onsuccess=()=>{
    const rows=request.result as Saved<any>[],requestId=(row:Saved<any>)=>row.key.slice('pending:'.length);
    if(!rows.some(row=>requestId(row)===id)){done('missing');return}
    const ids=new Set([id]);for(let grew=true;grew;){grew=false;for(const row of rows){const predecessor=row.value?.notePredecessor?.requestId;if(typeof predecessor==='string'&&ids.has(predecessor)&&!ids.has(requestId(row))){ids.add(requestId(row));grew=true}}}
    if(rows.some(row=>ids.has(requestId(row))&&row.sync?.state==='syncing'&&(row.sync?.leaseUntil??0)>Date.now())){done('leased');return}
    for(const value of ids)store.delete('pending:'+value);bumpReadRevision(store);removed=[...ids];done('removed')}});
   if(result==='removed'){for(const value of removed)imageCopies.delete(value);changed();readsInvalidated()}
   return {result,removed};
  },
  async settlePending(id:string,owner:string,sync:PendingSync|null){
   const image=sync===null?null:await pendingImageCopy(id);imageCopies.delete(id);
   let deferred=false;await transaction<void>('readwrite',(store,done)=>{const request=store.get('pending:'+id);request.onsuccess=()=>{const row=request.result as Saved<any>|undefined;if(row?.sync?.leaseOwner===owner){deferred=row.sync.deferred===true;if(sync===null){store.delete(row.key);bumpReadRevision(store)}else store.put(withImageCopy({...row,sync:{...sync,deferred:true}},image));}done()}});changed();if(sync===null){if(deferred)window.dispatchEvent(new CustomEvent('mw-offline-synced',{detail:{id}}));readsInvalidated()}
  },
  async migrateSavedNotes(){
   await transaction<void>('readwrite',(store,done)=>{const marker=store.get('meta:note-queue-v1');marker.onsuccess=()=>{if(marker.result){done();return;}const drafts=store.getAll(kindRange('draft'));drafts.onsuccess=()=>{const pendingRows=store.getAll(kindRange('pending'));pendingRows.onsuccess=()=>{for(const row of drafts.result as Saved<any>[]){const draft=row.value?.draft;if(row.kind!=='draft'||draft?.kind!=='collection-note'||typeof draft.id!=='string'||typeof draft.text!=='string'||!draft.record||!/^[a-f0-9]{64}$/.test(draft.record.version??''))continue;
    const fields=['name','description','communicationName','instagramUsername','city','workingLocation','address','hidden','referrerId','preferredReceivingAccountId','note'];
    if(fields.some(key=>!Object.hasOwn(draft.record,key)))continue;
    if(draft.text===(draft.record.note??'')){store.delete(row.key);continue;}
    const inputs=Object.fromEntries(fields.map(key=>[key,key==='note'?draft.text:draft.record[key]]));
    const duplicate=(pendingRows.result as Saved<any>[]).some(other=>other.value?.command?.operation==='borrower.update'&&other.value.command.targetId===draft.id&&other.value.command.expectedVersion===draft.record.version&&JSON.stringify(other.value.command.inputs)===JSON.stringify(inputs));
    if(!duplicate){const requestId=crypto.randomUUID(),value={domain:'borrower',borrowerLabel:row.value.label,command:{requestId,operation:'borrower.update',targetId:draft.id,expectedVersion:draft.record.version,predecessorRequestId:null,inputs,receiptId:null}};store.put({key:'pending:'+requestId,kind:'pending',savedAt:row.savedAt,value,identity:JSON.stringify(value),sync:{state:'queued',attempted:false,deferred:!navigator.onLine}});}store.delete(row.key);
   }store.put({key:'meta:note-queue-v1',kind:'meta',value:true,savedAt:Date.now()});done()}}}});changed();
  },
  remove,
  /** True once a purge advanced this namespace past the epoch this instance captured; writes need a fresh instance. */
  revoked(){return !validInstance()},
  /** keepPending (involuntary 401/403): snapshots, drafts, caches, datasets, media, lease and meta go; unsynced pending:* rows (with their inline receipt images) stay for the same UID to sync later. */
  async purge(options?:{keepPending?:boolean}){try{const prefix='mw-credit.loan-delete:'+encodeURIComponent(name)+':';for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith(prefix))sessionStorage.removeItem(key)}}catch{}namespaceEpochs.set(name,(namespaceEpochs.get(name)??0)+1);await transaction<void>('readwrite',(store,done)=>{
   const epoch={key:'meta:epoch',kind:'meta',value:crypto.randomUUID(),savedAt:Date.now()};
   if(!options?.keepPending){store.clear();store.put(epoch);done();return;}
   const cursor=store.openCursor();cursor.onsuccess=()=>{const current=cursor.result;if(!current){store.put(epoch);done();return;}if(current.value?.kind!=='pending')current.delete();current.continue()};
  },true)},
 };
}
export type OwnerOfflineRepository=ReturnType<typeof ownerOfflineRepository>;
