import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {encodeDeltaChunk} from '../../services/api/offline-dataset-delta.mjs';
import {createHash} from 'node:crypto';
const sha256=text=>createHash('sha256').update(text).digest('hex');

// R078 item 2 (client): two data domains in flight, no settle delay inside a walk, fewer durable
// progress writes with a correct resume, and one records check standing in for unchanged peers.
const transpile=file=>ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const source=transpile('offline-dataset.ts'),deviceSource=transpile('ig-group-url.ts'),patchModule=await import('../../services/lib/offline-dataset-digest.mjs');
const origin='https://lm.example.invalid',stamp={asOf:'2026-10-19T01:00:00.000Z',businessDate:'2026-10-19'};
const data=['records','collection','cash','management'],all=[...data,'notifications'];
const version=domain=>domain.length.toString(16).padStart(2,'0').repeat(32);
const changed=domain=>'f'.repeat(62)+domain.length.toString(16).padStart(2,'0');
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function until(predicate,limit=4000){const started=Date.now();while(!predicate()){if(Date.now()-started>limit)throw Error('Timed out');await new Promise(resolve=>setTimeout(resolve,5))}}

/** In-memory repository with the owner-offline.ts write checks that matter here (revision, expected cursor). */
function repository(bundles){
 const rows=new Map(Object.entries(bundles).map(([domain,value])=>['dataset:'+domain,structuredClone(value)])),log=[];
 const progress=domain=>rows.get('dataset-progress:'+domain)??null,saves=[];
 return {log,rows,saves,scopeName:'synthetic-scope',environment:'synthetic',
  syncAuthorized:async()=>true,readRevision:async()=>0,readCacheRevision:async()=>0,
  readReconciledAt:async()=>rows.get('meta:reconciled-at')??null,saveReconciledAt:async at=>{rows.set('meta:reconciled-at',at);log.push(['reconciled',at]);return true},
  readReconcileFlags:async()=>structuredClone(rows.get('meta:reconcile-flags')??[]),saveReconcileFlags:async flags=>{if(flags.length)rows.set('meta:reconcile-flags',structuredClone(flags));else rows.delete('meta:reconcile-flags');log.push(['flags',flags.map(flag=>flag.domain)]);return true},
  readReconcileDiffs:async()=>structuredClone(rows.get('meta:reconcile-diffs')??[]),saveReconcileDiffs:async diffs=>{rows.set('meta:reconcile-diffs',structuredClone(diffs));log.push(['diffs',diffs.length]);return true},
  readReconcileAttempt:async()=>structuredClone(rows.get('meta:reconcile-tried-at')??null),saveReconcileAttempt:async attempt=>{if(attempt)rows.set('meta:reconcile-tried-at',structuredClone(attempt));else rows.delete('meta:reconcile-tried-at');log.push(['attempt',attempt&&structuredClone(attempt)]);return true},
  readDataset:async domain=>{const row=rows.get('dataset:'+domain);return row?{...structuredClone(row),cacheStale:false}:null},
  readDatasetProgress:async domain=>structuredClone(progress(domain)),
  discardDatasetProgress:async domain=>{rows.delete('dataset-progress:'+domain)},
  saveDatasetProgress:async(domain,value,revision,expected)=>{if(revision!==0||expected!==undefined&&(progress(domain)?.nextCursor??null)!==expected){log.push(['progress-refused',domain]);return false}rows.set('dataset-progress:'+domain,structuredClone(value));log.push(['progress',domain,value.nextCursor]);return true},
  saveDataset:async(domain,value,revision,expected)=>{if(revision!==0||expected!==undefined&&(progress(domain)?.nextCursor??null)!==expected){log.push(['dataset-refused',domain,expected]);return false}rows.set('dataset:'+domain,structuredClone(value));rows.delete('dataset-progress:'+domain);log.push(['dataset',domain]);saves.push([domain,structuredClone(value)]);return true},
  readDatasetMedia:async()=>null,listDatasetMediaKeys:async()=>[],removeDatasetMedia:async()=>{},saveDatasetMedia:async()=>true,
  readDatasetMediaRefusals:async()=>[],saveDatasetMediaRefusal:async()=>true,removeDatasetMediaRefusal:async()=>{},clearDatasetMediaRefusals:async()=>{},
 };
}
const complete=domain=>({schemaVersion:1,protocolVersion:3,domain,complete:true,generation:'old-'+domain,asOf:stamp.asOf,businessDate:stamp.businessDate,sourceVersion:version(domain),data:{items:[{id:'old'}]},contentValues:{}});

/** Synthetic server: `walks[domain]` is the number of chunks of a changed walk; other domains are unchanged. */
function harness({failing=null,walks={},failOnce=null,rejectVersions=false,patched=[],cursors=false,v4=null,reconciledAt,clockOffset=0,corrupt=[],failReconcile=new Set(),dropReconcile=new Set(),stored={},attempt,dayChange=null,rejectDates=false,reconcileTruth={},flags,rowDelta=null,rejectInline=false,tamperInline=false,hold=30,needDiffers=null,tamperNeed=null,needGeneration=null,stall=null,badBody=null,staleReconcile=new Set(),busyReconcile=null,backgroundSync,userAgent,maxTouchPoints,chunkPatches=null}={}){
 // R171: the device rule (ig-group-url.ts chatDevice) reads this navigator; without a user agent the existing tests run as
 // a phone (backgroundSync false), so their hidden behaviour is unchanged.
 const navigator={onLine:true,...(userAgent!==undefined?{userAgent,maxTouchPoints:maxTouchPoints??0}:{})};
 const device={exports:{}};runInNewContext(deviceSource,{exports:device.exports,navigator});
 const requests=[],flights=new Map(),timers=[],reconciles=[],clientEvents=[],requestTimers=[],stallGates=[];let inflight=0,maxInflight=0,walksInflight=0,maxWalks=0;
 const window=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:'visible'});
 const repo=repository(Object.fromEntries(all.map(domain=>[domain,corrupt.includes(domain)?{...complete(domain),data:{items:[{id:'old',corrupted:true}]}}:cursors&&domain==='records'?{...complete(domain),changes:{seq:'10',xmin:'500',businessDate:stamp.businessDate},data:{items:[{id:'old'},{id:'gone'}],paymentMonths:[{borrowerId:'b1',month:'2026-10'},{borrowerId:'b2',month:'2026-10'}]}}:patched.includes(domain)?{...complete(domain),localPending:['own-request'],data:{items:[{id:'local',localPending:{requestId:'own-request',at:1}}]}}:stored[domain]??complete(domain)])));
 const reply=(status,json)=>({status,ok:status>=200&&status<300,json:async()=>structuredClone(json),blob:async()=>null,clone:()=>reply(status,json)});
 async function fetch(url,init){
  const target=new URL(url),domain=target.searchParams.get('domain')??'notifications',body=JSON.parse(init.body??'{}');
  requests.push({domain,cursor:body.cursor,sourceVersion:body.sourceVersion,since:body.since??null,dates:body.dates===true,rowDeltas:body.rowDeltas===true,inlineValues:body.inlineValues===true,need:body.need?.length??0,versions:body.versions===true,acceptChanged:body.acceptChanged===true,at:Date.now()});
  inflight++;maxInflight=Math.max(maxInflight,inflight);flights.set(domain,(flights.get(domain)??0)+1);assert.equal(flights.get(domain),1,'one request per domain at a time');
  // R195: a request of the server's walk lane (a continuing walk, or a check without a source version); a light check
  // whose answer turns out to be a walk is not one.
  const walkLane=domain!=='notifications'&&!body.reconcile&&(!!body.cursor||body.sourceVersion===null);
  if(walkLane){walksInflight++;maxWalks=Math.max(maxWalks,walksInflight)}
  try{
   await tick();
   // R195: a request that gets no answer until its flight is aborted (the app went to the background) or the test
   // lets it go on (releaseStall: a gate that orders events without relying on time).
   if(stall?.active&&stall.domain===domain&&!body.reconcile&&(stall.step===undefined||stall.step===(body.cursor?Number(body.cursor):0))&&(!stall.need||body.need?.length))await new Promise((resolve,reject)=>{const stop=()=>reject(Error('aborted'));stallGates.push(resolve);if(init.signal.aborted)stop();else init.signal.addEventListener('abort',stop)});
   // R195: an ok answer whose body cannot be read (cut off while it was read), once, after badBody.gate.
   if(badBody?.active&&badBody.domain===domain&&!body.reconcile){await badBody.gate;badBody.active=false;return {status:200,ok:true,json:async()=>{throw SyntaxError('Unexpected end of JSON input')},blob:async()=>null,clone(){return this}}}
   if(body.reconcile&&dropReconcile.has(domain)){reconciles.push({domain,result:'dropped'});navigator.onLine=false;throw TypeError('Failed to fetch')}
   if(body.reconcile&&failReconcile.has(domain)){reconciles.push({domain,result:'failed'});return reply(503,{code:'temporary'})}
   // R196: the server reached its budget (busyReconcile.times answers for its domain), resumable or not (an R195 server).
   if(body.reconcile&&busyReconcile&&busyReconcile.domain===domain&&busyReconcile.times>0){busyReconcile.times--;reconciles.push({domain,result:'unavailable'});return reply(200,{schemaVersion:3,domain,...stamp,reconcile:true,result:'unavailable',...(busyReconcile.resumable?{resumable:true}:{}),patches:[],values:{},complete:true,nextCursor:null})}
   if(body.reconcile&&staleReconcile.has(domain)){reconciles.push({domain,result:'stale'});return reply(200,{schemaVersion:3,domain,...stamp,reconcile:true,result:'stale',sourceVersion:changed(domain),patches:[],values:{},complete:true,nextCursor:null})}
   if(body.reconcile){const truth=await patchModule.datasetDigests(reconcileTruth[domain]??complete(domain).data,sha256),keys=patchModule.digestDifferences(truth,body.digests);reconciles.push({domain,result:keys.length?'mismatch':'match',keys});
    return reply(200,{schemaVersion:3,domain,...stamp,reconcile:true,result:body.sourceVersion!==version(domain)&&!walks[domain]?'stale':keys.length?'mismatch':'match',keys,patches:[],values:{},complete:true,nextCursor:null})}
   if(rejectVersions&&body.versions)return reply(400,{code:'invalid_request'});
   if(rejectDates&&body.dates)return reply(400,{code:'invalid_request'});
   if(rejectInline&&body.inlineValues)return reply(400,{code:'invalid_request'});
   if(rowDelta&&body.rowDeltas&&body.since&&!body.cursor&&rowDelta.domain===domain){const encoded=encodeDeltaChunk({domain,generation:'v4:40',startedAt:stamp.asOf,...stamp,sourceVersion:changed(domain),delta:true,patches:rowDelta.patches,scope:rowDelta.scope,complete:true,nextCursor:null,progress:{completed:1,total:1},changes:{seq:'40',xmin:'800',businessDate:stamp.businessDate}},body.need??[],{dates:true,inline:body.inlineValues===true});
    if(tamperInline&&!body.need?.length){const first=Object.keys(encoded.values)[0];if(first)encoded.values[first]={...encoded.values[first],tampered:true}}
    return reply(200,{...encoded,schemaVersion:4})}
   // R078 day change: a since request of an earlier business date re-reads in dayChange.chunks responses.
   const dayStamp={asOf:'2026-10-20T01:00:00.000Z',businessDate:'2026-10-20'},dayStep=typeof body.cursor==='string'&&body.cursor.startsWith('day:')?Number(body.cursor.slice(4)):body.since&&body.dates&&dayChange?.domains.includes(domain)?0:null;
   if(dayStep!==null){
    const last=dayStep===dayChange.chunks.length-1,chunk={domain,generation:'day-'+domain,startedAt:dayStamp.asOf,...dayStamp,sourceVersion:changed(domain),patches:dayChange.chunks[dayStep],complete:last,nextCursor:last?null:'day:'+(dayStep+1),progress:{completed:dayStep+1,total:dayChange.chunks.length}};
    return reply(200,dayStep===0?{...encodeDeltaChunk({...chunk,delta:true,dayChange:{from:stamp.businessDate,keep:dayChange.keep,reread:dayChange.reread},changes:{seq:'30',xmin:'700',businessDate:dayStamp.businessDate}},body.need??[],{dates:true}),schemaVersion:4}:encodeDeltaChunk({...chunk,dayChange:{from:stamp.businessDate}},body.need??[],{dates:true}));
   }
   if(v4&&body.since&&domain==='records'&&!(v4.needWalks&&body.need?.length))return reply(200,{...encodeDeltaChunk({domain,generation:'v4:20',startedAt:stamp.asOf,...stamp,sourceVersion:changed(domain),delta:true,patches:v4.patches,complete:true,nextCursor:null,progress:{completed:1,total:1},changes:{seq:'20',xmin:'600',businessDate:stamp.businessDate}},body.need??[]),schemaVersion:4});
   const step=body.cursor?Number(body.cursor):0;
   if(failing&&failing.domain===domain&&failing.times>0){failing.times--;return failing.status===0?(()=>{throw TypeError('Failed to fetch')})():reply(failing.status,failing.code?{code:failing.code,message:'SYNTHETIC SERVER TEXT'}:{})}
   if(failOnce&&failOnce.domain===domain&&failOnce.step===step&&!failOnce.done){failOnce.seen=(failOnce.seen??0)+1;if(failOnce.seen>=(failOnce.count??1))failOnce.done=true;return reply(503,{code:'temporary'})}
   const versions=body.versions&&!body.cursor?{versions:Object.fromEntries(data.map(name=>[name,walks[name]?changed(name):version(name)]))}:{};
   if(!walks[domain]&&!body.need?.length&&body.sourceVersion===version(domain))return reply(200,{schemaVersion:3,domain,...stamp,sourceVersion:version(domain),unchanged:true,patches:[],values:{},complete:true,nextCursor:null,progress:{completed:1,total:1},...versions});
   const chunks=walks[domain]??1,last=step===chunks-1;
   // R195: need answers of needDiffers.domain carry other patches than the answer they complete. mode 'stays': the data
   // changed once and every later answer has the new row; 'always': every need answer has yet another row. tamperNeed's
   // value hash does not match its content (invalid_content). needGeneration: the need answer of a walk chunk (step)
   // comes from another generation, once. R217: chunkPatches(domain,step) gives a chunk's patches (null: the default row).
   let other=null;
   if(needDiffers&&needDiffers.domain===domain&&(body.need?.length||needDiffers.count)){if(body.need?.length&&(needDiffers.mode==='always'||!needDiffers.count))needDiffers.count=(needDiffers.count??0)+1;other={id:domain+'-other'+(needDiffers.mode==='always'?needDiffers.count:'')}}
   const strange=!!(body.need?.length&&needGeneration&&needGeneration.domain===domain&&needGeneration.step===step&&!needGeneration.done);if(strange)needGeneration.done=true;
   const answer=encodeDeltaChunk({schemaVersion:2,domain,generation:(strange?'other-':'new-')+domain,startedAt:stamp.asOf,...stamp,sourceVersion:walks[domain]?changed(domain):version(domain),patches:chunkPatches?.(domain,step)??[{key:'items',mode:'append',value:[other??(walks[domain]?{id:domain+'-'+step}:{id:'old'})]}],complete:last,nextCursor:last?null:String(step+1),progress:{completed:step+1,total:chunks},...versions},body.need??[]);
   if(body.need?.length&&tamperNeed&&tamperNeed.domain===domain&&!tamperNeed.done){tamperNeed.done=true;for(const key of Object.keys(answer.values))answer.values[key]={...answer.values[key],tampered:true}}
   return reply(200,answer);
  }finally{inflight--;flights.set(domain,flights.get(domain)-1);if(walkLane)walksInflight--}
 }
 // R171: the latest 30 s timer is the poll (DATASET_POLL_MS); poll() cancels it and runs it now.
 let pollTimer=null;
 // R195: the 25 s request timers are also kept, so a test can fire them (fireTimeout) as a frozen page does, late; it first
 // waits until only the stalled request is in flight (a timer of a finished request aborts nothing).
 const trackedTimeout=(callback,delay)=>{timers.push(delay);const handle=setTimeout(callback,quietHold(delay)?hold:delay);if(delay===25000)requestTimers.push({callback,handle});if(delay===30000)pollTimer={callback,handle};return handle};
 // R196: a cleared request timer can no longer fire (fireTimeout fires only the timers still armed).
 const trackedClear=handle=>{const index=requestTimers.findIndex(timer=>timer.handle===handle);if(index>=0)requestTimers.splice(index,1);clearTimeout(handle)};
 let offset=clockOffset;
 class Clock extends Date{constructor(...args){if(args.length)super(...args);else super(Date.now()+offset)}static now(){return Date.now()+offset}}
 const sandbox={Date:Clock,exports:{},require:name=>name==='./client-events'?{recordClientEvent:event=>clientEvents.push(event)}:name==='./request-activity'?{activitySnapshot:()=>0,subscribeActivity:()=>()=>{}}:name==='./dataset-patch'?patchModule:name==='./ig-group-url'?device.exports:(()=>{throw Error('Unexpected import '+name)})(),
  window,document,navigator,fetch,setTimeout:trackedTimeout,clearTimeout:trackedClear,URL,crypto:globalThis.crypto,TextEncoder,structuredClone,Intl,CustomEvent,Event,AbortController,console};
 runInNewContext(source,sandbox);
 const events=[];window.addEventListener('mw-offline-dataset-ready',event=>events.push(event.detail.domain+':'+event.detail.changed));
 const stop=sandbox.exports.startOfflinePreparation({origin,offline:repo,token:async()=>'synthetic',authFailure:()=>{}},{backgroundSync:backgroundSync??(userAgent===undefined?false:undefined)});
 const state=()=>sandbox.exports.getOfflinePreparation(repo.scopeName);
 if(reconciledAt!==undefined)repo.rows.set('meta:reconciled-at',reconciledAt);
 if(attempt!==undefined)repo.rows.set('meta:reconcile-tried-at',attempt);
 if(flags!==undefined)repo.rows.set('meta:reconcile-flags',flags);
 const visibility=value=>{document.visibilityState=value;document.dispatchEvent(new Event('visibilitychange'))};
 return {exports:sandbox.exports,navigator,document,device:device.exports,hide:()=>visibility('hidden'),show:()=>visibility('visible'),poll:()=>{const pending=pollTimer;pollTimer=null;if(pending){clearTimeout(pending.handle);pending.callback()}},advance:ms=>{offset+=ms},releaseStall:()=>{for(const release of stallGates.splice(0))release()},fireTimeout:()=>{for(const {callback} of requestTimers.splice(0))callback()},pendingTimeouts:()=>requestTimers.length,maxWalks:()=>maxWalks,reconcileSlot:sandbox.exports.reconcileSlot,reconciles,clientEvents,requests,repo,events,stop,state,timers,maxInflight:()=>maxInflight,window,diagnostics:()=>sandbox.exports.datasetDiagnostics(repo.scopeName),subscribe:listener=>sandbox.exports.subscribeOfflinePreparation(listener)};
}
// The quiet-retry hold is armed as due-Date.now() (armHold), so a clock tick between setting and arming it gives 2999 ms
// on a slow runner (CI on b0b43f5); no other timer of the coordinator falls in this range.
const quietHold=delay=>delay>2900&&delay<=3000;
const settled=async h=>{await until(()=>h.state().state==='ready'&&!h.state().domainsPending&&h.state().lastChecked!==null)};

test('an unchanged check is one records request carrying every domain version, plus notifications',async()=>{
 const h=harness();try{
  await settled(h);
  assert.deepEqual(h.requests.map(request=>request.domain).sort(),['notifications','records']);
  assert.equal(h.requests.find(request=>request.domain==='records').versions,true);
  assert.deepEqual([...h.events].sort(),all.map(domain=>domain+':false').sort());
  assert.equal(h.repo.log.filter(entry=>entry[0]!=='reconciled').length,0,'no bundle or progress is rewritten');
 }finally{h.stop()}
});
test('a changed peer walks while records confirms; two data domains run at once, never one twice',async()=>{
 const h=harness({walks:{records:6,cash:3}});try{
  await settled(h);
  const domainsAsked=new Set(h.requests.map(request=>request.domain));
  assert.deepEqual([...domainsAsked].sort(),['cash','notifications','records'],'unchanged collection/management were confirmed by the records answer');
  assert.ok(h.maxInflight()<=2&&h.maxInflight()>=2,'max in flight '+h.maxInflight());
  // R195: cash's check found its walk while records walked (its first chunk is kept); its walk then waits for records'.
  assert.equal(h.maxWalks(),1,'one walking domain at a time');
  const walkOrder=h.requests.filter(request=>request.cursor&&!request.need).map(request=>request.domain).filter((domain,index,list)=>domain!==list[index-1]);
  assert.deepEqual(walkOrder,['records','cash'],'the walk already started finishes before the next one continues');
  assert.equal(h.repo.rows.get('dataset:records').sourceVersion,changed('records'));assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),['records-0','records-1','records-2','records-3','records-4','records-5']);
  assert.equal(h.repo.rows.get('dataset:cash').data.items.length,3);
  assert.ok(h.events.includes('records:true')&&h.events.includes('cash:true')&&h.events.includes('collection:false'));
 }finally{h.stop()}
});
test('a walk in progress continues without the settle delay and writes progress for chunk 1, then every 4',async()=>{
 const h=harness({walks:{records:7}});try{
  await settled(h);
  const records=h.requests.filter(request=>request.domain==='records'&&!request.need);
  assert.equal(records.length,7);
  // Each chunk is a manifest plus one content request; no 200 ms timer separates the chunks of a walk.
  assert.equal(h.timers.filter(delay=>delay===200).length<=2,true,'settle timers '+h.timers.filter(delay=>delay===200).length);
  assert.ok(records.at(-1).at-records[0].at<150,'walk took '+(records.at(-1).at-records[0].at)+' ms');
  assert.deepEqual(h.repo.log.filter(entry=>entry[1]==='records'),[['progress','records','1'],['progress','records','5'],['dataset','records']]);
 }finally{h.stop()}
});
test('a failed segment keeps the chunks applied in memory; the retry resumes after them',async()=>{
 // R163: one 503 is retried quietly, so two in a row are needed for the domain to fail.
 const failOnce={domain:'records',step:3,count:2};const h=harness({walks:{records:5},failOnce});try{
  await until(()=>failOnce.done&&h.state().failedDomains==='records');
  assert.equal(h.repo.rows.get('dataset-progress:records').nextCursor,'3','the unsaved chunks 2 and 3 were written when the segment failed');
  assert.deepEqual(h.repo.rows.get('dataset-progress:records').data.items.map(item=>item.id),['records-0','records-1','records-2']);
  h.window.dispatchEvent(new Event('focus'));await settled(h);
  const cursors=h.requests.filter(request=>request.domain==='records'&&!request.need).map(request=>request.cursor??'start');
  assert.deepEqual(cursors,['start','1','2','3','3','3','4']);
  assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),['records-0','records-1','records-2','records-3','records-4']);
 }finally{h.stop()}
});
test('a server without the versions field is asked again without it and keeps acceptChanged',async()=>{
 const h=harness({rejectVersions:true});try{
  await settled(h);
  const records=h.requests.filter(request=>request.domain==='records');
  // Each 400 drops one level: inline values (6), dates (4, level 5 sends the same for records), then versions (2); acceptChanged stays.
  assert.deepEqual(records.map(request=>[request.inlineValues,request.dates,request.versions,request.acceptChanged]),[[true,true,true,true],[false,true,true,true],[false,false,true,true],[false,false,false,true]]);
  assert.deepEqual(h.requests.map(request=>request.domain).sort(),['cash','collection','management','notifications','records','records','records','records']);
 }finally{h.stop()}
});

// R078 item 6: an own write is confirmed in the domains it touches, and a locally patched bundle always walks.
test('an own write confirms records, collection and cash only, not a full cycle',async()=>{
 const h=harness();try{
  await settled(h);h.requests.length=0;
  h.window.dispatchEvent(new Event('mw-read-invalidated'));await until(()=>h.requests.length>0);await settled(h);
  assert.deepEqual([...new Set(h.requests.map(request=>request.domain))],['records'],'collection and cash were confirmed by the records versions answer');
  assert.ok(h.events.includes('cash:false')&&h.events.includes('collection:false'));
 }finally{h.stop()}
});
test('R140: once a management path is used, an own write confirms management too; syncing is reported per domain',async()=>{
 const h=harness();try{
  await settled(h);h.requests.length=0;h.events.length=0;
  assert.equal(h.exports.datasetDomainSyncing(h.repo.scopeName,'management'),false);
  const release=h.exports.noteDatasetDomainUsed('management');
  h.window.dispatchEvent(new Event('mw-read-invalidated'));
  assert.equal(h.exports.datasetDomainSyncing(h.repo.scopeName,'records'),true,'a queued confirm counts as syncing');
  await until(()=>h.requests.length>0);await settled(h);
  assert.ok(h.events.includes('management:false'),'management was confirmed with the own write');
  assert.equal(h.exports.datasetDomainSyncing(h.repo.scopeName,'records'),false,'nothing is left marked in flight');
  assert.equal(h.requests.some(request=>request.domain==='management'),false,'no management view was closed meanwhile: nothing is due');
  // R195: the management view closed (released once, a second call counts nothing): the next own write leaves management
  // out; the next management view to open checks it at once, although management was checked seconds ago (UX-R195-04).
  release();release();h.requests.length=0;h.events.length=0;
  assert.deepEqual([...h.exports.confirmDomains()],['records','collection','cash']);
  h.window.dispatchEvent(new Event('mw-read-invalidated'));await until(()=>h.requests.length>0);await settled(h);
  assert.equal(h.events.some(event=>event.startsWith('management:')),false,'management is not confirmed while no management view is open');
  assert.equal(h.requests.some(request=>request.domain==='management'),false);
  const again=h.exports.noteDatasetDomainUsed('management');
  assert.equal(h.exports.datasetDomainSyncing(h.repo.scopeName,'management'),true,'the check is queued before the view replays (R140)');
  await until(()=>h.events.includes('management:false'));await settled(h);
  assert.equal(h.requests.filter(request=>request.domain==='management').length,1,'one management request when the view opens');
  // Nothing is due any more: another view opening asks nothing.
  h.requests.length=0;h.exports.noteDatasetDomainUsed('management')();await wait(300);assert.equal(h.requests.length,0);
  // UX-R195-05: a save from a management screen whose list was unsubscribed by the form on top: due on the return to the list.
  again();h.window.dispatchEvent(new Event('mw-read-invalidated'));await until(()=>h.requests.length>0);await settled(h);h.requests.length=0;
  h.exports.noteDatasetDomainUsed('management');await until(()=>h.requests.some(request=>request.domain==='management'));await settled(h);
  assert.equal(h.requests.filter(request=>request.domain==='management').length,1);
 }finally{h.stop()}
});
test('R195 a write settled during a cycle (the trailing recheck) without a management view also leaves management due',async()=>{
 const h=harness({walks:{records:4}});try{
  await until(()=>h.requests.some(request=>request.domain==='records'&&request.cursor));
  h.window.dispatchEvent(new Event('mw-read-invalidated'));await settled(h);await until(()=>!h.state().domainsPending);h.requests.length=0;
  h.exports.noteDatasetDomainUsed('management');await until(()=>h.requests.some(request=>request.domain==='management'));await settled(h);
 }finally{h.stop()}
});
test('a bundle with a locally applied own write walks instead of accepting an unchanged answer',async()=>{
 const h=harness({patched:['records','collection']});try{
  await settled(h);
  const records=h.requests.find(request=>request.domain==='records'&&!request.need),collection=h.requests.find(request=>request.domain==='collection'&&!request.need);
  assert.equal(records.sourceVersion,null);assert.ok(collection,'the patched peer is not confirmed by the versions answer');assert.equal(collection.sourceVersion,null);
  for(const domain of ['records','collection']){const bundle=h.repo.rows.get('dataset:'+domain);assert.equal(bundle.localPending,undefined);assert.deepEqual(bundle.data.items.map(item=>item.id),['old']);assert.equal(bundle.data.items[0].localPending,undefined);assert.equal(bundle.sourceVersion,version(domain))}
  assert.equal(h.requests.some(request=>request.domain==='cash'),false);
 }finally{h.stop()}
});

// R078 protocol v4: a records bundle with a change cursor receives only the changed rows.
test('a v4 records delta upserts and removes rows, stores the new cursor and fingerprint, and never walks',async()=>{
 const patches=[{key:'items',mode:'upsert',value:[{id:'old',name:'changed'},{id:'new'}]},{key:'items',mode:'remove',value:['gone']},{key:'paymentMonths',mode:'remove',by:'borrowerId',value:['b1']},{key:'paymentMonths',mode:'append',value:[{borrowerId:'b1',month:'2026-10',count:2}]}];
 const h=harness({cursors:true,v4:{patches}});try{
  await settled(h);
  const records=h.requests.filter(request=>request.domain==='records');
  assert.deepEqual(JSON.parse(JSON.stringify(records[0].since)),{seq:'10',xmin:'500',businessDate:stamp.businessDate});assert.ok(records.every(request=>!request.cursor),'no walk');
  const bundle=h.repo.rows.get('dataset:records');
  assert.deepEqual(bundle.data.items,[{id:'old',name:'changed'},{id:'new'}]);assert.deepEqual(bundle.data.paymentMonths,[{borrowerId:'b2',month:'2026-10'},{borrowerId:'b1',month:'2026-10',count:2}]);
  assert.deepEqual(bundle.changes,{seq:'20',xmin:'600',businessDate:stamp.businessDate});assert.equal(bundle.sourceVersion,changed('records'));
  assert.ok(h.events.includes('records:true'));assert.equal(h.repo.rows.has('dataset-progress:records'),false);
 }finally{h.stop()}
});

// UX-FULL (owner, 19 October 2026): Full sync forces a walk of every domain.
test('a full sync walks every domain even when every version matches, and progress never goes back',async()=>{
 const h=harness();try{
  await settled(h);h.requests.length=0;
  const progress=[];const unsubscribe=h.subscribe(()=>progress.push(h.state().progress));
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>h.requests.length>0);await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');unsubscribe();
  const first=Object.fromEntries(all.map(domain=>[domain,h.requests.find(request=>request.domain===domain&&!request.need)]));
  for(const domain of data){assert.ok(first[domain],domain+' walked');assert.equal(first[domain].sourceVersion,null,domain);assert.equal(first[domain].versions,false,domain);assert.equal(first[domain].since,null,domain)}
  assert.ok(first.notifications);
  for(let index=1;index<progress.length;index++)assert.ok(progress[index]>=progress[index-1]||progress[index]===100,'progress '+progress.join(','));
 }finally{h.stop()}
});
test('a full sync requested during a check walks that domain again afterwards',async()=>{
 const h=harness({walks:{records:3}});try{
  await until(()=>h.requests.some(request=>request.domain==='records'));
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');
  const records=h.requests.filter(request=>request.domain==='records'&&!request.need);
  assert.ok(records.filter(request=>!request.cursor&&request.sourceVersion===null).length>=1,'a forced records walk started from the beginning');
 }finally{h.stop()}
});

// R078 reconciliation: twice a day, idle and quiet; a mismatch heals through the Full sync path.
const bangkok=(day,hour,minute)=>Date.UTC(2026,9,day,hour-7,minute);
test('reconciliation at 18:01 Bangkok runs once, matches equal data without any walk and records each match',async()=>{
 const offset=bangkok(19,18,1)-Date.now();
 const h=harness({reconciledAt:bangkok(19,6,30),clockOffset:offset});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:match','management:match']);
  assert.equal(h.requests.filter(request=>!request.need&&request.sourceVersion===null).length,0,'no walk');
  assert.deepEqual(h.clientEvents.map(event=>event.kind+':'+event.code),['reconcile-match:records','reconcile-match:collection','reconcile-match:cash','reconcile-match:management']);
  // Later idle moments in the same slot do not reconcile again.
  const before=h.requests.length;h.window.dispatchEvent(new Event('focus'));await until(()=>h.requests.length>before);await settled(h);await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(h.reconciles.length,4);
 }finally{h.stop()}
});
test('before the next slot nothing reconciles; a first complete download only starts the clock',async()=>{
 const early=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,17,59)-Date.now()});try{await settled(early);await new Promise(resolve=>setTimeout(resolve,100));assert.equal(early.reconciles.length,0)}finally{early.stop()}
 const first=harness({clockOffset:bangkok(19,18,1)-Date.now()});try{await settled(first);await until(()=>first.repo.rows.has('meta:reconciled-at'));assert.equal(first.reconciles.length,0)}finally{first.stop()}
});
test('a corrupted stored domain is named, logged and healed by a forced walk',async()=>{
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  const mismatch=h.clientEvents.find(event=>event.kind==='reconcile-mismatch');assert.deepEqual({code:mismatch.code,message:mismatch.message},{code:'cash',message:'items'});
  assert.ok(h.requests.some(request=>request.domain==='cash'&&!request.need&&request.sourceVersion===null),'the domain walked');
  assert.deepEqual(JSON.parse(JSON.stringify(h.repo.rows.get('dataset:cash').data)),{items:[{id:'old'}]});
  assert.equal(h.reconciles.filter(entry=>entry.domain==='cash').at(-1).result,'match','reconciled again after healing');
  // R133: the heal's cycle is recorded as a repair (not a Full sync).
  assert.ok(h.diagnostics().recentCycles.some(cycle=>cycle.trigger==='repair'),JSON.stringify(h.diagnostics().recentCycles.map(cycle=>cycle.trigger)));
  assert.ok(h.diagnostics().recentCycles.every(cycle=>cycle.trigger!=='full'));
 }finally{h.stop()}
});
// Chase on 35bdda2: a failed pass is not retried at every poll, a future stored time does not switch reconciliation off,
// and a heal survives a reload.
const idle=async h=>{const before=h.requests.length;h.window.dispatchEvent(new Event('focus'));await until(()=>h.requests.length>before);await settled(h);await new Promise(resolve=>setTimeout(resolve,150))};
test('a failed pass waits 30 minutes, then asks only the domains it did not finish',async()=>{
 const failReconcile=new Set(['cash']),h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),failReconcile});try{
  await settled(h);await until(()=>h.repo.rows.has('meta:reconcile-tried-at'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:failed']);
  const tried=h.repo.rows.get('meta:reconcile-tried-at');assert.deepEqual(JSON.parse(JSON.stringify(tried.done)),['records','collection']);assert.equal(tried.slot,bangkok(19,18,0));
  assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(19,6,30),'the pass is not recorded as done');
  for(let poll=0;poll<3;poll++)await idle(h);
  assert.equal(h.reconciles.length,3,'no retry inside the back-off');
  failReconcile.clear();h.advance(31*60*1000);await idle(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.slice(3).map(entry=>entry.domain+':'+entry.result),['cash:match','management:match'],'finished domains are not asked again');
  assert.equal(h.repo.rows.has('meta:reconcile-tried-at'),false,'a completed pass clears the attempt');
 }finally{h.stop()}
});
test('a reconciled-at or tried-at in the future counts as due, not as done',async()=>{
 const now=bangkok(19,18,1),future=now+2*24*3600*1000;
 const h=harness({reconciledAt:future,clockOffset:now-Date.now(),attempt:{at:future,slot:bangkok(19,18,0),done:['records','collection']}});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:match','management:match']);
  const saved=h.repo.rows.get('meta:reconciled-at');assert.ok(saved>=now&&saved<future,'the stored time is corrected to now');
 }finally{h.stop()}
});
test('a heal clears the change cursor and is marked needsWalk; after a reload the marked domain walks instead of a v4 delta',async()=>{
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  const saves=h.repo.saves.filter(entry=>entry[0]==='cash').map(entry=>entry[1]);
  assert.equal(saves[0].needsWalk,true);assert.equal(saves[0].sourceVersion,null);assert.equal('changes' in saves[0],false);
  assert.equal('needsWalk' in saves.at(-1),false,'the walk commits a bundle without the marker');
 }finally{h.stop()}
 // A reload before the walk: the stored records bundle still has a (stale) cursor and a v4 server would answer a delta.
 const marked={...complete('records'),sourceVersion:null,needsWalk:true,changes:{seq:'10',xmin:'500',businessDate:stamp.businessDate},data:{items:[{id:'old',corrupted:true}]}};
 const r=harness({stored:{records:marked},v4:{patches:[]}});try{
  await settled(r);
  const records=r.requests.filter(request=>request.domain==='records');
  assert.ok(records.length>=1);assert.ok(records.every(request=>request.since===null),'no v4 delta');assert.equal(records[0].sourceVersion,null);
  const bundle=r.repo.rows.get('dataset:records');assert.equal('needsWalk' in bundle,false);assert.deepEqual(JSON.parse(JSON.stringify(bundle.data)),{items:[{id:'old'}]});
 }finally{r.stop()}
});
test('a reconcile request lost to a dropped connection does not start the back-off',async()=>{
 const dropReconcile=new Set(['collection']),h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),dropReconcile});try{
  await settled(h);await until(()=>h.reconciles.some(entry=>entry.result==='dropped'));await new Promise(resolve=>setTimeout(resolve,100));
  const tried=h.repo.rows.get('meta:reconcile-tried-at');assert.ok(!tried||tried.at===0,'no back-off time stored');
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:dropped']);
  // Back online within the same minute: the pass resumes at once, without asking records again.
  dropReconcile.clear();h.navigator.onLine=true;h.window.dispatchEvent(new Event('online'));h.window.dispatchEvent(new Event('focus'));await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.slice(2).map(entry=>entry.domain+':'+entry.result),['collection:match','cash:match','management:match']);
 }finally{h.stop()}
});
// R078 day change (client): kept keys move to the new date, the re-read arrives over several chunks, any doubt walks.
const dayBundle=(extra={})=>({...complete('cash'),changes:{seq:'10',xmin:'500',businessDate:stamp.businessDate},data:{items:[{id:'old',businessDate:stamp.businessDate,asOf:stamp.asOf}],overview:{balance:'0',businessDate:stamp.businessDate},...extra}});
const dayChunks=[[{key:'overview',mode:'replace',value:{balance:'1',businessDate:'2026-10-20'}}],[{key:'statementsByKey',mode:'append',value:[{id:'s1',businessDate:'2026-10-20'}]}]];
test('a day change keeps the listed keys with the new business date and applies a re-read of several chunks',async()=>{
 const h=harness({walks:{cash:1},stored:{cash:dayBundle()},dayChange:{domains:['cash'],keep:['items'],reread:['overview','statementsByKey'],chunks:dayChunks}});try{
  await settled(h);
  const cash=h.requests.filter(request=>request.domain==='cash');
  assert.ok(cash[0].since&&cash[0].dates,'a cash check sends its change cursor and dates');
  assert.ok(cash.some(request=>request.cursor==='day:1'),'the re-read continues');assert.ok(cash.every(request=>request.cursor===undefined||request.cursor===null||String(request.cursor).startsWith('day:')),'no walk');
  const bundle=JSON.parse(JSON.stringify(h.repo.rows.get('dataset:cash')));
  assert.deepEqual(bundle.data,{items:[{id:'old',businessDate:'2026-10-20',asOf:stamp.asOf}],overview:{balance:'1',businessDate:'2026-10-20'},statementsByKey:[{id:'s1',businessDate:'2026-10-20'}]});
  assert.equal(bundle.businessDate,'2026-10-20');assert.equal(bundle.sourceVersion,changed('cash'));assert.deepEqual(bundle.changes,{seq:'30',xmin:'700',businessDate:'2026-10-20'});
  assert.equal('dayChange' in bundle,false,'the marker of a re-read in progress is not committed');
  assert.ok(h.repo.saves.every(([domain,value])=>domain!=='cash'||!('dayChange' in value)));
  assert.ok(h.requests.filter(request=>request.domain==='collection').every(request=>!request.since),'collection never sends a cursor');
 }finally{h.stop()}
});
test('a day change walks instead when the bundle holds a key the server did not name or a kept key reads the date',async()=>{
 for(const [label,bundle] of [['unlisted key',dayBundle({legacy:[1]})],['kept key with another date',dayBundle({items:[{id:'old',businessDate:'2026-10-01'}]})]]){
  const h=harness({walks:{cash:1},stored:{cash:bundle},dayChange:{domains:['cash'],keep:['items'],reread:['overview','statementsByKey'],chunks:dayChunks}});try{
   await settled(h);
   const cash=h.requests.filter(request=>request.domain==='cash');
   assert.ok(cash[0].since,label);assert.ok(cash.slice(1).some(request=>!request.since&&!request.need),label+': the next request walks');
   assert.deepEqual(JSON.parse(JSON.stringify(h.repo.rows.get('dataset:cash').data)),{items:[{id:'cash-0'}]},label+': the walk replaced the bundle');
  }finally{h.stop()}
 }
});
test('a server without dates is asked again at level 3: records keeps since, cash sends neither',async()=>{
 const h=harness({cursors:true,rejectDates:true,stored:{cash:dayBundle()}});try{
  await settled(h);
  const later=h.requests.filter(request=>!request.dates);
  assert.ok(h.requests.some(request=>request.dates),'level 4 is tried first');
  assert.ok(later.some(request=>request.domain==='records'&&request.since),'records still sends since');
  assert.ok(later.filter(request=>request.domain==='cash').every(request=>!request.since),'cash sends no cursor below level 4');
 }finally{h.stop()}
});
// UX-RECON-03/04: a mismatch that persists after its single heal is flagged (IndexedDB meta) and announced once.
const flagged=h=>(h.repo.rows.get('meta:reconcile-flags')??[]).map(flag=>flag.domain);
test('a mismatch that persists after its heal is flagged once with a notice; a mismatch the heal resolves writes nothing',async()=>{
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),reconcileTruth:{cash:{items:[{id:'server-only'}]}}});try{
  await settled(h);await until(()=>flagged(h).includes('cash'),6000);
  assert.deepEqual(h.reconciles.filter(entry=>entry.domain==='cash').map(entry=>entry.result),['mismatch','mismatch'],'one heal, then flagged');
  assert.equal(h.requests.filter(request=>request.domain==='cash'&&!request.need&&request.sourceVersion===null).length,1,'a single heal walk');
  await until(()=>h.state().dataCheckDomains==='cash');
  const flag=h.repo.rows.get('meta:reconcile-flags')[0];assert.equal(flag.notifiedAt,flag.checkedAt);assert.equal(h.state().dataCheckNotice,flag.checkedAt+'|cash');assert.equal(h.state().dataCheckAt,flag.checkedAt);
 }finally{h.stop()}
 const healed=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});try{
  await settled(healed);await until(()=>healed.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  assert.equal(healed.repo.log.some(entry=>entry[0]==='flags'),false);assert.equal(healed.state().dataCheckDomains,'');
 }finally{healed.stop()}
});
test('a stored flag survives a reload without a second notice; a normal poll keeps it and a later match clears it',async()=>{
 const stored=[{domain:'cash',checkedAt:bangkok(19,6,0),notifiedAt:bangkok(19,6,0)}];
 const kept=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,7,0)-Date.now(),flags:stored});try{
  await settled(kept);await until(()=>kept.state().dataCheckDomains==='cash');assert.equal(kept.state().dataCheckNotice,'','no notice again after a reload');
  await idle(kept);assert.deepEqual(flagged(kept),['cash'],'a normal poll does not clear it');assert.equal(kept.reconciles.length,0);
 }finally{kept.stop()}
 const cleared=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),flags:stored});try{
  await settled(cleared);await until(()=>cleared.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(flagged(cleared),[]);assert.equal(cleared.state().dataCheckDomains,'');assert.equal(cleared.state().dataCheckNotice,'');
 }finally{cleared.stop()}
});
test('after a Full sync only the flagged areas are checked, outside the slot, and a match clears them',async()=>{
 const h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,7,0)-Date.now(),flags:[{domain:'management',checkedAt:bangkok(19,6,0),notifiedAt:bangkok(19,6,0)}]});try{
  await settled(h);assert.equal(h.reconciles.length,0,'not due');
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>flagged(h).length===0,6000);
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['management:match']);
  assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(19,6,30),'the slot pass is untouched');assert.equal(h.state().dataCheckDomains,'');
 }finally{h.stop()}
});
// R078 row deltas (level 5): collection and cash send rowDeltas with their change cursor and apply replaceWhere.
const rowBundle=()=>({...complete('collection'),changes:{seq:'10',xmin:'500',businessDate:stamp.businessDate},data:{items:[{id:'old'}],charges:[{id:'c1',borrowerId:'A',loanId:'L1'},{id:'c2',borrowerId:'B',loanId:'L2'}]}});
test('a collection row delta replaces one borrower\'s rows in the walk order and stores the new cursor without walking',async()=>{
 const patches=[{key:'charges',mode:'replaceWhere',field:'borrowerId',values:['B'],value:[{id:'c3',borrowerId:'B',loanId:'L2'},{id:'c0',borrowerId:'B',loanId:'L2'}],sort:'id'}];
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches,scope:{borrowers:['B'],loans:[]}}});try{
  await settled(h);
  const collection=h.requests.filter(request=>request.domain==='collection');
  assert.ok(collection[0].rowDeltas&&collection[0].since,'collection sends rowDeltas and its cursor');assert.ok(collection.every(request=>!request.cursor),'no walk');
  assert.ok(h.requests.filter(request=>request.domain==='management').every(request=>!request.rowDeltas),'management never asks for row deltas');
  const bundle=JSON.parse(JSON.stringify(h.repo.rows.get('dataset:collection')));
  assert.deepEqual(bundle.data.charges.map(row=>row.id),['c0','c1','c3']);assert.deepEqual(bundle.changes,{seq:'40',xmin:'800',businessDate:stamp.businessDate});assert.equal(bundle.sourceVersion,changed('collection'));
 }finally{h.stop()}
});
test('a collection row delta whose changed loan is still held under another borrower walks instead',async()=>{
 const patches=[{key:'charges',mode:'replaceWhere',field:'borrowerId',values:['B'],value:[{id:'c2',borrowerId:'B',loanId:'L2'}],sort:'id'}];
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches,scope:{borrowers:['B'],loans:['L1']}}});try{
  await settled(h);
  const collection=h.requests.filter(request=>request.domain==='collection');
  assert.ok(collection.slice(1).some(request=>!request.since&&!request.need),'the next request walks');
  assert.deepEqual(JSON.parse(JSON.stringify(h.repo.rows.get('dataset:collection').data)),{items:[{id:'collection-0'}]});
 }finally{h.stop()}
});
// R078 inline values (level 6): one request per delta; a wrong inline value is asked for again; a 400 steps down.
const inlinePatches=[{key:'charges',mode:'replaceWhere',field:'borrowerId',values:['B'],value:[{id:'c3',borrowerId:'B',loanId:'L2'},{id:'c0',borrowerId:'B',loanId:'L2'}],sort:'id'}];
test('a row delta with inline values is applied from one request, without a need request',async()=>{
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches:inlinePatches,scope:{borrowers:['B'],loans:[]}}});try{
  await settled(h);
  const collection=h.requests.filter(request=>request.domain==='collection');
  assert.equal(collection.length,1,'one request');assert.ok(collection[0].inlineValues&&collection[0].rowDeltas);assert.equal(collection[0].need,0);
  assert.deepEqual(JSON.parse(JSON.stringify(h.repo.rows.get('dataset:collection').data.charges)).map(row=>row.id),['c0','c1','c3']);
 }finally{h.stop()}
});
test('an inline value whose hash does not match is not used: it is asked for with need',async()=>{
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches:inlinePatches,scope:{borrowers:['B'],loans:[]}},tamperInline:true});try{
  await settled(h);
  const collection=h.requests.filter(request=>request.domain==='collection');
  assert.deepEqual(collection.map(request=>request.need),[0,1],'one need request for the one wrong value');
  const charges=JSON.parse(JSON.stringify(h.repo.rows.get('dataset:collection').data.charges));assert.deepEqual(charges.map(row=>row.id),['c0','c1','c3']);assert.ok(charges.every(row=>!row.tampered),'the verified value is stored');
 }finally{h.stop()}
});
test('a server without inlineValues is asked again at level 5 (row deltas without inline values)',async()=>{
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches:inlinePatches,scope:{borrowers:['B'],loans:[]}},rejectInline:true});try{
  await settled(h);
  const collection=h.requests.filter(request=>request.domain==='collection');
  // The first 400 (from whichever domain asked first) sets the level for the path; nothing after it sends inline values.
  const first=h.requests.findIndex(request=>request.inlineValues);assert.ok(first>=0,'level 6 is tried first');assert.ok(h.requests.slice(first+1).every(request=>!request.inlineValues));
  const level5=collection.filter(request=>!request.inlineValues);assert.ok(level5.length>=1&&level5.every(request=>request.rowDeltas),'level 5 keeps row deltas');
  assert.ok(level5.some(request=>request.need>0),'values then come by need');
 }finally{h.stop()}
});

// R133 troubleshooting (R130 records 503): each data domain's last request, one client event per distinct failure until the
// domain succeeds, the recent check cycles and what preparation is doing (troubleshooting only).
test('a 503 command_unavailable is recorded with its status, code and duration, and logged once across the back-off',async()=>{
 const failing={domain:'records',status:503,code:'command_unavailable',times:Infinity};const h=harness({failing});try{
  await until(()=>h.state().failedDomains==='records'&&!h.state().activity.includes('records'));
  let records=h.diagnostics().domains.records;
  assert.equal(records.lastStatus,503);assert.equal(records.lastCode,'command_unavailable');assert.ok(records.failures>=1&&records.attempts>=records.failures);
  assert.equal(typeof records.lastFailureAt,'number');assert.equal(records.lastSuccessAt,null);assert.equal(typeof records.lastDurationMs,'number');
  const failedEvents=()=>h.clientEvents.filter(event=>event.kind==='dataset-failed');
  assert.equal(failedEvents().length,1);assert.equal(failedEvents()[0].code,'records');assert.match(failedEvents()[0].message,/^503 command_unavailable \d+ms$/);
  assert.equal(JSON.stringify(h.clientEvents).includes('SYNTHETIC SERVER TEXT'),false,'no response text is kept');
  // Retries (focus resets the back-off) fail the same way: still one event.
  for(let attempt=0;attempt<2;attempt++){const before=h.diagnostics().domains.records.failures;h.window.dispatchEvent(new Event('focus'));await until(()=>h.diagnostics().domains.records.failures>before&&!h.state().activity.includes('records'))}
  assert.equal(failedEvents().length,1,'the same failure is not logged again');
  // Another status or code is a new event.
  Object.assign(failing,{status:500,code:'internal'});h.window.dispatchEvent(new Event('focus'));
  await until(()=>failedEvents().length===2);assert.match(failedEvents()[1].message,/^500 internal \d+ms$/);
  // Codes already logged for the domain are not logged again, whatever the status alternates to.
  for(const [status,code] of [[503,'command_unavailable'],[502,'internal'],[503,'command_unavailable']]){Object.assign(failing,{status,code});const before=h.diagnostics().domains.records.failures;h.window.dispatchEvent(new Event('focus'));await until(()=>h.diagnostics().domains.records.failures>before&&!h.state().activity.includes('records'))}
  assert.equal(failedEvents().length,2,'no churn while an outage alternates');assert.equal(h.diagnostics().domains.records.lastStatus,503);
  // A success clears it: the status is the answer's, the code null, and the next failure is logged again.
  failing.times=0;h.window.dispatchEvent(new Event('focus'));await settled(h);
  records=h.diagnostics().domains.records;assert.equal(records.lastStatus,200);assert.equal(records.lastCode,null);assert.equal(typeof records.lastSuccessAt,'number');
  Object.assign(failing,{status:500,code:'internal',times:Infinity});h.window.dispatchEvent(new Event('focus'));
  await until(()=>failedEvents().length===3);
 }finally{h.stop()}
});
test('a lost connection is status 0 network; the other domains keep their own records',async()=>{
 const h=harness({failing:{domain:'cash',status:0,times:Infinity},walks:{cash:1}});try{
  await until(()=>h.state().failedDomains==='cash'&&!h.state().activity.includes('cash'));
  const {domains}=h.diagnostics();assert.equal(domains.cash.lastStatus,0);assert.equal(domains.cash.lastCode,'network');
  assert.equal(domains.records.lastStatus,200);assert.equal(domains.records.failures,0);
  assert.match(h.clientEvents.find(event=>event.kind==='dataset-failed').message,/^0 network \d+ms$/);
 }finally{h.stop()}
});
test('cycles record their trigger and duration; the activity names the domains in flight and ends empty',async()=>{
 const h=harness({walks:{records:3}});const seen=[];const stop=h.subscribe(()=>seen.push(h.state().activity));try{
  await settled(h);
  assert.ok(seen.some(activity=>activity.split(',').includes('records')),'records was in flight: '+JSON.stringify(seen));
  assert.ok(seen.every(activity=>/^[a-z,]*$/.test(activity)));assert.equal(h.state().activity,'');
  let cycles=h.diagnostics().recentCycles;assert.equal(cycles.length,1);assert.equal(cycles[0].trigger,'first');assert.equal(typeof cycles[0].durationMs,'number');assert.deepEqual([...cycles[0].failedDomains],[]);
  h.window.dispatchEvent(new Event('focus'));await until(()=>h.diagnostics().recentCycles.length===2&&h.diagnostics().recentCycles[1].durationMs!==null);
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));await until(()=>h.diagnostics().recentCycles.length===3&&h.diagnostics().recentCycles[2].durationMs!==null);
  cycles=h.diagnostics().recentCycles;assert.deepEqual([...cycles.map(cycle=>cycle.trigger)],['first','focus','tap']);
  for(let i=0;i<12;i++){h.window.dispatchEvent(new Event('focus'));await until(()=>h.diagnostics().recentCycles.at(-1).durationMs!==null&&!h.state().domainsPending)}
  assert.equal(h.diagnostics().recentCycles.length,10,'at most 10 cycles are kept');
  const receipts=h.diagnostics().receipts;assert.deepEqual({...receipts},{downloaded:0,queued:0,failed:0,refused:0,lastRefusalAt:null});
 }finally{stop();h.stop()}
});
test('an unchanged status keeps its snapshot and wakes no listener (activity included)',async()=>{
 const h=harness();let calls=0;const stop=h.subscribe(()=>{calls++});try{
  await settled(h);const snapshot=h.state(),before=calls;
  h.window.dispatchEvent(new Event('mw-offline-queued'));await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(calls,before);assert.equal(h.state(),snapshot);assert.equal(snapshot.activity,'');
 }finally{stop();h.stop()}
});


// R163 quiet retry: a transient failure of a data domain is retried once after DATASET_QUIET_RETRY_MS (30 ms here) without
// marking the domain failed; the second failure is the real one. The harness maps the 3000 ms hold to `hold`.
const retryEvents=h=>h.clientEvents.filter(event=>event.kind==='dataset-retry'),failedEvents=h=>h.clientEvents.filter(event=>event.kind==='dataset-failed');
const asked=(h,domain)=>h.requests.filter(request=>request.domain===domain&&!request.need);
test('R163 the quiet-retry hold is exported as 3000 ms and the event kind is dataset-retry',()=>{
 assert.match(source,/DATASET_QUIET_RETRY_MS\s*=\s*3000/);assert.match(source,/dataset-retry/);
});
test('R163 a collection 503 once is retried quietly: never failed, pending until the retry ends, one dataset-retry and no dataset-failed',async()=>{
 const failing={domain:'collection',status:503,code:'temporary',times:1};const h=harness({walks:{collection:1},failing});
 const failedSeen=new Set(),checkedWhen=[];const stop=h.subscribe(()=>{const state=h.state();failedSeen.add(state.failedDomains);if(state.lastChecked!==null&&!checkedWhen.length)checkedWhen.push({requests:asked(h,'collection').length,pending:state.domainsPending})});
 try{
  await until(()=>retryEvents(h).length===1);
  assert.equal(h.state().failedDomains,'','not failed during the hold');assert.equal(h.state().domainsPending,true,'pending during the hold');
  await settled(h);
  assert.deepEqual([...failedSeen],[''],'failedDomains stayed empty throughout');
  assert.equal(asked(h,'collection').length,2,'one request, one quiet retry');assert.equal(checkedWhen[0].requests,2,'lastChecked was set only after the retry ended');assert.equal(checkedWhen[0].pending,false);
  assert.equal(retryEvents(h).length,1);assert.equal(failedEvents(h).length,0);
  assert.match(retryEvents(h)[0].message,/^503 temporary \d+ms$/);assert.equal(retryEvents(h)[0].code,'collection');
  const collection=h.diagnostics().domains.collection;
  assert.equal(collection.lastStatus,200);assert.equal(collection.lastCode,null);assert.equal(typeof collection.lastSuccessAt,'number');assert.equal(collection.failures,1,'the transient failure is counted');assert.equal(typeof collection.lastFailureAt,'number');
  assert.equal(h.repo.rows.get('dataset:collection').data.items[0].id,'collection-0','the retry completed the walk');
  assert.equal(JSON.stringify(h.clientEvents).includes('SYNTHETIC SERVER TEXT'),false);
 }finally{stop();h.stop()}
});
test('R163 the retry is recorded in the diagnostics while the hold lasts (failures, last failure, status and code)',async()=>{
 const failing={domain:'collection',status:503,code:'temporary',times:1};const h=harness({walks:{collection:1},failing,hold:400});try{
  await until(()=>retryEvents(h).length===1);
  const collection=h.diagnostics().domains.collection;
  assert.equal(collection.failures,1);assert.equal(collection.lastStatus,503);assert.equal(collection.lastCode,'temporary');assert.equal(typeof collection.lastFailureAt,'number');assert.equal(collection.lastSuccessAt,null);
  assert.equal(h.state().failedDomains,'');
  await settled(h);
 }finally{h.stop()}
});
test('R163 two 503s in a row: one dataset-retry, then one dataset-failed, two requests, the back-off armed and no second quiet retry',async()=>{
 const failing={domain:'collection',status:503,code:'temporary',times:2};const h=harness({walks:{collection:1},failing});try{
  await until(()=>h.state().failedDomains==='collection'&&!h.state().activity.includes('collection'));
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(asked(h,'collection').length,2,'exactly two requests');assert.deepEqual(h.clientEvents.filter(event=>event.kind==='dataset-retry'||event.kind==='dataset-failed').map(event=>event.kind),['dataset-retry','dataset-failed']);
  assert.match(failedEvents(h)[0].message,/^503 temporary \d+ms$/);
  assert.ok(h.timers.some(delay=>delay>=25000&&delay<=35000),'the 30 s back-off is armed: '+JSON.stringify(h.timers.filter(delay=>delay>=1000)));
  // The next failure of an already failed domain (focus resets the back-off) gets no quiet retry.
  failing.times=1;const before=asked(h,'collection').length;h.window.dispatchEvent(new Event('focus'));
  await until(()=>asked(h,'collection').length>before);await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(asked(h,'collection').length,before+1,'one request, no quiet retry');assert.equal(retryEvents(h).length,1);assert.equal(h.state().failedDomains,'collection');
 }finally{h.stop()}
});
test('R163 a success clears the quiet retry: the next transient failure after a success is retried again',async()=>{
 const failing={domain:'collection',status:503,code:'temporary',times:1};const h=harness({walks:{collection:1},failing});try{
  await settled(h);assert.equal(retryEvents(h).length,1);
  failing.times=1;h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>retryEvents(h).length===2);await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');
  assert.equal(failedEvents(h).length,0);assert.equal(h.state().failedDomains,'');
 }finally{h.stop()}
});
test('R163 a 401 pauses with one request and no retry; 409 dataset_changed, 400 invalid_request and 429 get no quiet retry',async()=>{
 const unauthorized=harness({walks:{collection:1},failing:{domain:'collection',status:401,code:'unauthorized',times:Infinity}});try{
  await until(()=>asked(unauthorized,'collection').length>=1);await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(asked(unauthorized,'collection').length,1,'one request');assert.equal(retryEvents(unauthorized).length,0);
 }finally{unauthorized.stop()}
 for(const [status,code] of [[409,'dataset_changed'],[400,'invalid_request'],[429,'rate_limited']]){
  const h=harness({walks:{collection:1},failing:{domain:'collection',status,code,times:Infinity}});try{
   await until(()=>asked(h,'collection').length>=1);await new Promise(resolve=>setTimeout(resolve,500));await until(()=>!h.state().activity.includes('collection'));
   assert.equal(retryEvents(h).length,0,status+' is not retried quietly');assert.equal(asked(h,'collection').length,{409:2,400:5,429:1}[status],status+': the request count is what it was before R163 (409 one changed-retry, 400 steps down the levels, 429 one)');
  }finally{h.stop()}
 }
});
test('R163 a lost connection (status 0 network) is retried once; offline during the hold sends nothing until online',async()=>{
 const network=harness({walks:{collection:1},failing:{domain:'collection',status:0,times:1}});try{
  await settled(network);
  assert.equal(asked(network,'collection').length,2);assert.match(retryEvents(network)[0].message,/^0 network \d+ms$/);assert.equal(failedEvents(network).length,0);assert.equal(network.state().failedDomains,'');
 }finally{network.stop()}
 const h=harness({walks:{collection:1},failing:{domain:'collection',status:0,times:1},hold:400});try{
  await until(()=>retryEvents(h).length===1);h.navigator.onLine=false;
  await new Promise(resolve=>setTimeout(resolve,700));
  assert.equal(asked(h,'collection').length,1,'no request while offline');assert.equal(failedEvents(h).length,0);assert.equal(h.state().failedDomains,'');
  h.navigator.onLine=true;h.window.dispatchEvent(new Event('online'));await settled(h);
  assert.equal(asked(h,'collection').length,2);assert.equal(failedEvents(h).length,0);assert.equal(h.state().failedDomains,'');
 }finally{h.stop()}
});
// R195 (owner's iPhone, R194: 7 of 13 failed checks were 200 manifest_changed): a need answer that differs from the answer
// it completes is adopted (the newest answer with hash-verified values), bounded to 3 per check.
test('R195 a need answer whose patches differ is adopted: no retry event, the newest data is stored; a tampered need value is invalid_content',async()=>{
 const needDiffers={domain:'collection',mode:'stays'},h=harness({walks:{collection:1},needDiffers});try{
  await settled(h);
  assert.equal(retryEvents(h).length,0,'no quiet retry');assert.equal(failedEvents(h).length,0);
  assert.deepEqual(h.repo.rows.get('dataset:collection').data.items.map(item=>item.id),['collection-other'],'the adopted (newest) answer is stored');
  assert.deepEqual(h.requests.filter(request=>request.domain==='collection').map(request=>request.need),[0,1,1],'two need round trips: the adopted answer, then its value');
  const collection=h.diagnostics().domains.collection;assert.equal(collection.failures,0);assert.equal(collection.lastStatus,200);assert.equal(collection.lastCode,null);
  // R195 timings (troubleshooting schema 3): the last answered check and the slowest one since the start.
  assert.equal(collection.lastTimings.adopted,1);assert.equal(collection.lastTimings.needRounds,2);
  for(const field of ['waitMs','bodyMs','needMs','applyMs','saveMs'])assert.ok(Number.isInteger(collection.lastTimings[field])&&collection.lastTimings[field]>=0,field);
  assert.equal(collection.slowest.kind,'walk');assert.equal(typeof collection.slowest.at,'number');assert.equal(collection.interruptions,0);
  assert.equal(h.diagnostics().domains.records.slowest.kind,'unchanged');
 }finally{h.stop()}
 const tamperNeed={domain:'collection',done:false},t=harness({walks:{collection:1},tamperNeed});try{
  await settled(t);
  assert.equal(retryEvents(t).length,1);assert.match(retryEvents(t)[0].message,/^200 invalid_content \d+ms$/);assert.equal(failedEvents(t).length,0);
  assert.ok(t.repo.rows.get('dataset:collection').data.items.every(item=>!item.tampered),'the tampered value is never stored');
 }finally{t.stop()}
});
test('R195 need answers that always differ: manifest_changed after 3 adoptions (the R163 quiet retry, then the failure)',async()=>{
 const needDiffers={domain:'collection',mode:'always'},h=harness({walks:{collection:1},needDiffers});try{
  await until(()=>retryEvents(h).length===1);
  assert.match(retryEvents(h)[0].message,/^200 manifest_changed \d+ms$/);
  assert.deepEqual(h.requests.filter(request=>request.domain==='collection').slice(0,5).map(request=>request.need),[0,1,1,1,1],'three answers adopted, the fourth differing one ends the check');
  await until(()=>h.state().failedDomains==='collection'&&!h.state().activity.includes('collection'));
  assert.match(failedEvents(h)[0].message,/^200 manifest_changed \d+ms$/);assert.equal(h.diagnostics().domains.collection.lastTimings.adopted,3);
  assert.deepEqual(h.repo.rows.get('dataset:collection').data.items.map(item=>item.id),['old'],'nothing unfinished is stored');
 }finally{h.stop()}
});
test('R195 a v4 delta whose need answer is a walk chunk is adopted; the next need request sends no change cursor',async()=>{
 const h=harness({cursors:true,walks:{records:1},v4:{needWalks:true,patches:[{key:'items',mode:'upsert',value:[{id:'new'}]}]}});try{
  await settled(h);
  const records=h.requests.filter(request=>request.domain==='records');
  assert.deepEqual(records.map(request=>[!!request.since,request.need>0,request.dates]),[[true,false,true],[true,true,true],[false,true,true]],'the walk chunk is completed without since; dates stays');
  assert.equal(retryEvents(h).length,0);assert.equal(failedEvents(h).length,0);
  const bundle=h.repo.rows.get('dataset:records');assert.deepEqual(bundle.data.items.map(item=>item.id),['records-0'],'the walk replaced the bundle');assert.equal(bundle.sourceVersion,changed('records'));
  assert.equal(h.diagnostics().domains.records.slowest.kind,'walk');
 }finally{h.stop()}
});
test('R195 a need answer of another generation inside a walk is generation_changed (quiet retry, the walk resumes)',async()=>{
 const needGeneration={domain:'records',step:2,done:false},h=harness({walks:{records:4},needGeneration});try{
  await settled(h);
  assert.equal(retryEvents(h).length,1);assert.match(retryEvents(h)[0].message,/^200 generation_changed \d+ms$/);assert.equal(failedEvents(h).length,0);
  assert.deepEqual(asked(h,'records').map(request=>request.cursor??'start'),['start','1','2','2','3'],'resumed at the chunk that failed');
  assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),['records-0','records-1','records-2','records-3']);
 }finally{h.stop()}
});
// R195 diagnostics: a local failure without a code names the error's class and the step, never its message.
test('R195 an untagged local error is 200 client <name> <stage>; the name is part of the once-per-domain key',async()=>{
 const h=harness({walks:{records:2}});try{
  await settled(h);const save=h.repo.saveDatasetProgress;let thrown=()=>new TypeError('SYNTHETIC PRIVATE TEXT');
  h.repo.saveDatasetProgress=async(domain,...rest)=>{if(domain==='records')throw thrown();return save(domain,...rest)};
  h.window.dispatchEvent(new Event('focus'));await until(()=>h.state().failedDomains==='records'&&!h.state().activity.includes('records'));
  assert.match(retryEvents(h)[0].message,/^200 client TypeError save \d+ms$/);assert.match(failedEvents(h)[0].message,/^200 client TypeError save \d+ms$/);assert.equal(failedEvents(h).length,1);
  const records=h.diagnostics().domains.records;assert.equal(records.lastCode,'client');assert.equal(records.lastErrorName,'TypeError');assert.equal(records.lastErrorStage,'save');
  // Another class is a new event; a name that is not plain letters is reported as Error.
  thrown=()=>Object.assign(Error('x'),{name:'Bad name 1 '+'SYNTHETIC'});h.window.dispatchEvent(new Event('focus'));
  await until(()=>failedEvents(h).length===2);assert.match(failedEvents(h)[1].message,/^200 client Error save \d+ms$/);
  assert.equal(JSON.stringify(h.clientEvents).includes('SYNTHETIC'),false,'no message text is kept');
 }finally{h.stop()}
});
test('R163 a full sync with a 503 in the middle of a walk resumes after the kept chunks, never goes back and ends',async()=>{
 const failOnce={domain:'records',step:3,done:true};const h=harness({walks:{records:5},failOnce});try{
  await settled(h);h.requests.length=0;failOnce.done=false;failOnce.seen=0;
  const progress=[];const unsubscribe=h.subscribe(()=>progress.push(h.state().progress));
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>failOnce.done);await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');unsubscribe();
  assert.deepEqual(h.requests.filter(request=>request.domain==='records'&&!request.need).map(request=>request.cursor??'start'),['start','1','2','3','3','4'],'resumed at the failed chunk');
  for(let index=1;index<progress.length;index++)assert.ok(progress[index]>=progress[index-1]||progress[index]===100,'progress '+progress.join(','));
  assert.equal(h.state().fullSync,false);assert.equal(h.state().failedDomains,'');assert.equal(retryEvents(h).length,1);assert.equal(failedEvents(h).length,0);
  assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),['records-0','records-1','records-2','records-3','records-4']);
 }finally{h.stop()}
});
test('R163 a tap or an own write during the hold starts the retry at once; never two requests for one domain',async()=>{
 for(const event of [new CustomEvent('mw-offline-prepare',{detail:{all:true}}),new Event('mw-read-invalidated')]){
  const failing={domain:'collection',status:503,code:'temporary',times:1};const h=harness({walks:{collection:1},failing,hold:2500});try{
   await until(()=>retryEvents(h).length===1);const first=asked(h,'collection')[0].at;
   h.window.dispatchEvent(event);
   await until(()=>asked(h,'collection').length>=2,1500);
   assert.ok(asked(h,'collection')[1].at-first<1500,event.type+': the retry did not wait for the hold ('+(asked(h,'collection')[1].at-first)+' ms)');
   await settled(h);
   assert.equal(asked(h,'collection').length,2,'one retry only, the hold timer does not add another');assert.equal(failedEvents(h).length,0);assert.equal(h.state().failedDomains,'');
  }finally{h.stop()}
 }
});

// R171 (owner, 17 November 2026): a computer keeps syncing while the page is hidden; a phone pauses as before.
const WINDOWS='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const MAC='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
const IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const ANDROID='Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
/** Every published state while `run` lasts. */
async function watched(h,run){const seen=[];const stop=h.subscribe(()=>seen.push({...h.state()}));try{await run()}finally{stop()}return seen}
test('R171 detection: Windows and Mac are computers; iPhone, Android and iPadOS with the desktop user agent are phones',()=>{
 const h=harness();h.stop();const device=h.device;
 for(const [agent,touch,expected] of [[WINDOWS,0,'computer'],[MAC,0,'computer'],[IPHONE,5,'phone'],[ANDROID,5,'phone'],[MAC,5,'phone'],['',0,'computer']])
  assert.equal(device.chatDevice({userAgent:agent,maxTouchPoints:touch}),expected,agent+' '+touch);
 assert.match(readFileSync(new URL('../../apps/pwa/src/offline-dataset.ts',import.meta.url),'utf8'),/const backgroundSync=options\.backgroundSync\?\?chatDevice\(\)==='computer';/,'decided once per coordinator');
});
test('R171 a hidden computer: the poll starts a cycle, a multi-chunk walk continues and new domains start without a waiting screen',async()=>{
 const h=harness({userAgent:WINDOWS,walks:{records:6,cash:1}});try{
  await settled(h);const firstChecked=h.state().lastChecked;h.repo.log.length=0;
  h.hide();assert.equal(h.document.visibilityState,'hidden');
  const before=h.requests.length,cycles=h.diagnostics().recentCycles.length;h.advance(1000);
  const seen=await watched(h,async()=>{h.poll();await until(()=>h.state().lastChecked>firstChecked&&!h.state().domainsPending)});
  const asked2=h.requests.slice(before);
  assert.deepEqual(asked2.filter(request=>request.domain==='records'&&!request.need).map(request=>request.cursor??null),[null,'1','2','3','4','5'],'the walk ran to its end while hidden');
  assert.ok(asked2.some(request=>request.domain==='notifications'),'another domain started on its own (no requested domain)');
  assert.equal(h.diagnostics().recentCycles.at(-1).trigger,'poll');assert.ok(h.diagnostics().recentCycles.length>cycles);
  assert.ok(seen.some(state=>state.syncActive),'syncActive while hidden');assert.ok(seen.every(state=>state.foreground===false),'never a foreground sync');
  assert.ok(seen.every(state=>state.dataReady),'no first-download progress: the bar and "Syncing…" need !dataReady or foreground');
  // Really hidden: the durable progress row is written after every chunk (5 of 6 chunks; the last commits).
  assert.deepEqual(h.repo.log.filter(entry=>entry[1]==='records').map(entry=>entry[0]+':'+(entry[2]??'')),['progress:1','progress:2','progress:3','progress:4','progress:5','dataset:']);
  assert.ok(h.state().lastChecked>firstChecked,'lastChecked advanced');
 }finally{h.stop()}
});
test('R171 a hidden computer reconciles when idle; a hidden phone does not',async()=>{
 for(const [agent,expected] of [[WINDOWS,true],[IPHONE,false]]){
  const h=harness({userAgent:agent,maxTouchPoints:agent===IPHONE?5:0});try{
   await settled(h);await until(()=>h.repo.rows.has('meta:reconciled-at'));
   h.hide();h.repo.rows.set('meta:reconciled-at',0);h.poll();await wait(150);
   assert.equal(h.reconciles.length>0,expected,agent);
  }finally{h.stop()}
 }
});
test('R171 a hidden phone is unchanged: the poll asks nothing and a walk does not continue without a waiting screen',async()=>{
 const h=harness({userAgent:IPHONE,maxTouchPoints:5});try{
  await settled(h);h.hide();const before=h.requests.length;
  h.poll();await wait(150);
  assert.equal(h.requests.length,before,'no request while hidden');assert.equal(h.state().syncActive,false);
 }finally{h.stop()}
});
test('R171 the hidden path starts work without the 200 ms timer and does not spin on a held task',async()=>{
 // The quiet-retry hold is stretched to a minute so it cannot end during the test; the check below waits for conditions
 // and counts event-loop turns, never wall-clock time.
 const failing={domain:'notifications',status:503,code:'temporary',times:0};
 const h=harness({userAgent:WINDOWS,walks:{records:3,cash:1},failing,hold:60000});try{
  await settled(h);h.hide();
  let pumps=0;const authorized=h.repo.syncAuthorized;h.repo.syncAuthorized=async()=>{pumps++;return authorized()};
  const settles=h.timers.filter(delay=>delay===200).length;failing.times=1;
  h.poll();await until(()=>retryEvents(h).length===1);
  // Every other domain of the cycle finishes; only the held notifications task stays queued.
  await until(()=>h.state().activity===''&&asked(h,'records').filter(request=>request.cursor==='2').length>=1);
  assert.equal(h.state().domainsPending,true,'the held task is still pending');assert.equal(h.state().failedDomains,'');
  assert.equal(h.timers.filter(delay=>delay===200).length,settles,'no settle timer while hidden');
  // Nothing is pickable now: across many event-loop turns pump is not called at all (a spin would call it every turn).
  const idle=pumps;for(let turn=0;turn<50;turn++)await tick();
  assert.equal(pumps-idle,0,'pump calls while only a held task is queued: '+(pumps-idle));
  // A tap releases the hold: the retry runs at once and succeeds.
  const before=asked(h,'notifications').length;h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));
  await until(()=>asked(h,'notifications').length>before&&!h.state().domainsPending&&h.state().failedDomains==='');
 }finally{h.stop()}
});
test('R171 UX-HSYNC-02 a computer returning mid-walk joins it: no new cycle, no duplicate request, still no foreground',async()=>{
 const h=harness({userAgent:WINDOWS,walks:{records:8}});try{
  await settled(h);h.hide();const before=h.requests.length,cycles=h.diagnostics().recentCycles.length;h.advance(40000);
  const seen=await watched(h,async()=>{
   h.poll();await until(()=>h.requests.slice(before).filter(request=>request.domain==='records').length>=2);
   h.show();h.window.dispatchEvent(new Event('focus'));
   await until(()=>!h.state().domainsPending);
  });
  assert.equal(h.diagnostics().recentCycles.length,cycles+1,'one cycle (the poll), the return joined it');
  assert.equal(h.requests.slice(before).filter(request=>request.domain==='records'&&!request.need).length,8,'each chunk asked once');
  assert.ok(seen.every(state=>state.foreground===false));
  // A refresh tap still shows progress: its domains are pending while the tap's sync runs.
  const tap=await watched(h,async()=>{h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));await until(()=>!h.state().domainsPending)});
  assert.ok(tap.some(state=>state.domainsPending),'the tap\'s sync is pending (the header shows its progress)');
 }finally{h.stop()}
});
test('R171 every focus and return checks at once on every device (the 30 s shortcut was dropped); a failed task\'s back-off is reset',async()=>{
 for(const [agent,touch] of [[WINDOWS,0],[IPHONE,5]]){
  const failing={domain:'notifications',status:404,code:'gone',times:0};
  const h=harness({userAgent:agent,maxTouchPoints:touch,failing});try{
   await settled(h);
   // Back within seconds of the last check: still a check of every domain (records asks the versions).
   let before=h.requests.length;h.hide();h.show();
   await until(()=>h.requests.slice(before).some(request=>request.domain==='records'),2000);
   await until(()=>!h.state().domainsPending);
   before=h.requests.length;h.window.dispatchEvent(new Event('focus'));
   await until(()=>h.requests.slice(before).some(request=>request.domain==='records'),2000);
   await until(()=>!h.state().domainsPending);
   // A failed domain (404: back-off, no quiet retry) is asked again on return: the back-off is reset.
   failing.times=1;h.poll();await until(()=>h.state().failedDomains==='notifications');await wait(50);
   before=h.requests.length;h.hide();h.show();
   await until(()=>h.requests.slice(before).some(request=>request.domain==='notifications'),2000);
   await until(()=>h.state().failedDomains===''&&!h.state().domainsPending);
  }finally{h.stop()}
 }
});
test('R171 UX-HSYNC-05 a quiet retry while hidden publishes no failure; an overdue hold fires on return; a second failure shows',async()=>{
 const failing={domain:'notifications',status:503,code:'temporary',times:0};
 const h=harness({userAgent:WINDOWS,walks:{cash:1},failing,hold:60000});try{
  await settled(h);h.hide();failing.times=1;
  const seen=await watched(h,async()=>{h.poll();await until(()=>retryEvents(h).length===1);await wait(50)});
  assert.ok(seen.every(state=>state.failedDomains===''),'the hold publishes no failure');
  // The hold (stretched to 60 s here) is overdue on return: visible re-arms it and it fires at once.
  const before=asked(h,'notifications').length;h.advance(4000);h.show();
  await until(()=>asked(h,'notifications').length>before,2000);
  await until(()=>!h.state().domainsPending);assert.equal(h.state().failedDomains,'');assert.equal(failedEvents(h).length,0);
 }finally{h.stop()}
 // Two transient failures: one quiet retry, then the failure shows (header text) until a success.
 const twice={domain:'notifications',status:503,code:'temporary',times:0};const g=harness({userAgent:WINDOWS,walks:{cash:1},failing:twice});try{
  await settled(g);g.hide();twice.times=2;g.poll();
  await until(()=>g.state().failedDomains==='notifications');assert.equal(retryEvents(g).length,1);
  assert.equal(g.state().updateFailed,true,'the header shows the section "not updated"');
  g.show();g.window.dispatchEvent(new Event('focus'));await until(()=>g.state().failedDomains==='');
 }finally{g.stop()}
});

// R195 (owner's iPhone, R194: two 158 s "timeouts" were requests cut off while the app was in the background): such a
// request is asked again quietly. fireTimeout() fires the request's 25 s timer as a frozen page does, late.
const suspendedEvents=h=>retryEvents(h).filter(event=>/^0 suspended \d+ms$/.test(event.message));
test('R195 UX-R195-01 a phone request cut off in the background: no failure, the partial and the cycle are kept, the walk resumes on return',async()=>{
 const stall={domain:'records',step:2,active:false},h=harness({walks:{records:5},stall});try{
  await settled(h);const checked=h.state().lastChecked,cycles=h.diagnostics().recentCycles.length;h.requests.length=0;h.advance(1000);
  const failedSeen=new Set(),progress=[];const stop=h.subscribe(()=>{failedSeen.add(h.state().failedDomains);progress.push(h.state().progress)});
  stall.active=true;h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));
  await until(()=>asked(h,'records').some(request=>request.cursor==='2'));
  await until(()=>h.state().activity==='records');h.hide();h.advance(158000);h.fireTimeout();await until(()=>suspendedEvents(h).length===1);await wait(300);
  assert.match(suspendedEvents(h)[0].message,/^0 suspended 158\d{3}ms$/);assert.equal(suspendedEvents(h)[0].code,'records');
  assert.equal(h.state().failedDomains,'');assert.equal(h.state().domainsPending,true,'the section stays queued');assert.equal(h.state().lastChecked,checked,'the sync has not ended with the old time');
  assert.equal(h.repo.rows.get('dataset-progress:records').nextCursor,'2','the partial is kept');
  assert.equal(asked(h,'records').filter(request=>request.cursor==='2').length,1,'nothing is asked while the phone is hidden');
  stall.active=false;h.show();h.window.dispatchEvent(new Event('focus'));await until(()=>h.state().lastChecked>checked&&!h.state().domainsPending);stop();
  assert.deepEqual(asked(h,'records').map(request=>request.cursor??'start'),['start','1','2','2','3','4'],'resumed after the kept chunks, not restarted');
  assert.deepEqual([...failedSeen],[''],'never failed');assert.equal(failedEvents(h).length,0);assert.equal(retryEvents(h).length,1,'only the suspended event');
  for(let index=1;index<progress.length;index++)assert.ok(progress[index]>=progress[index-1]||progress[index]===100,'progress '+progress.join(','));
  assert.equal(h.diagnostics().recentCycles.length,cycles+1,'one cycle: the return joined it');
  const records=h.diagnostics().domains.records;assert.equal(records.interruptions,1);assert.equal(records.failures,0);
  assert.equal(h.timers.some(quietHold),false,'no quiet-retry hold');assert.equal(h.timers.some(delay=>delay>=29000&&delay<=31000&&delay!==30000),false,'no back-off');
 }finally{h.stop()}
});
test('R195 repeated lock and unlock: 3 suspensions in a row per domain, the quiet retry is intact, then the normal path',async()=>{
 const stall={domain:'collection',active:true},h=harness({walks:{collection:1},stall});try{
  // Stalled from the start: collection's first check (the records answer names it changed) never gets its answer.
  for(let round=1;round<=3;round++){
   await until(()=>asked(h,'collection').length===round&&h.state().activity==='collection');h.hide();h.advance(60000);h.fireTimeout();
   await until(()=>suspendedEvents(h).length===round);assert.equal(h.state().failedDomains,'');
   h.show();
  }
  assert.equal(retryEvents(h).length,3);assert.equal(failedEvents(h).length,0);assert.equal(h.diagnostics().domains.collection.interruptions,3);assert.equal(h.diagnostics().domains.collection.failures,0);
  // The fourth in a row takes the normal path: the R163 quiet retry (still unused), then the failure.
  await until(()=>asked(h,'collection').length===4&&h.state().activity==='collection');h.hide();h.advance(60000);h.fireTimeout();
  await until(()=>retryEvents(h).length===4);assert.match(retryEvents(h)[3].message,/^0 timeout \d+ms$/);assert.equal(h.state().failedDomains,'','the quiet retry was not used up by the suspensions');
  // A success resets the count.
  stall.active=false;h.show();h.window.dispatchEvent(new Event('focus'));await settled(h);
  stall.active=true;const before=asked(h,'collection').length;h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>asked(h,'collection').length===before+1&&h.state().activity==='collection');h.hide();h.advance(60000);h.fireTimeout();await until(()=>suspendedEvents(h).length===4);
  stall.active=false;h.show();await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');assert.equal(h.state().failedDomains,'');
 }finally{h.stop()}
});
test('R195 a computer: hidden with an on-time timer is still a timeout; a timer that fires 5 s late is a suspension on any device',async()=>{
 const stall={domain:'collection',active:true},h=harness({backgroundSync:true,walks:{collection:1},stall,hold:60000});try{
  await until(()=>asked(h,'collection').length===1&&h.state().activity==='collection');h.hide();
  await until(()=>asked(h,'collection').length===1&&h.state().activity==='collection');h.advance(25000);h.fireTimeout();
  await until(()=>retryEvents(h).length===1);assert.match(retryEvents(h)[0].message,/^0 timeout \d+ms$/,'hidden is normal on a computer');assert.equal(suspendedEvents(h).length,0);
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));
  await until(()=>asked(h,'collection').length===2&&h.state().activity==='collection');h.advance(30000);stall.active=false;h.fireTimeout();
  await until(()=>suspendedEvents(h).length===1);assert.equal(h.state().failedDomains,'');
  // A hidden computer asks again at once (it keeps syncing while hidden).
  await until(()=>asked(h,'collection').length===3);await until(()=>!h.state().domainsPending);assert.equal(h.state().failedDomains,'');
 }finally{h.stop()}
});
// R195: one walking domain at a time (the server has a single walk lane); light checks keep two flights.
test('R195 a full sync walks one domain at a time, each walk to its end; light checks still run two at a time',async()=>{
 const h=harness({walks:{records:3,collection:3,cash:2,management:2}});try{
  await settled(h);assert.equal(h.maxWalks(),1,'first cycle');
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>h.state().fullSync);await until(()=>!h.state().fullSync&&!h.state().domainsPending&&h.state().state==='ready');
  assert.equal(h.maxWalks(),1,'never two walking domains in flight');assert.equal(h.maxInflight(),2,'notifications still runs beside a walk');
  const order=h.requests.filter(request=>request.domain!=='notifications'&&request.sourceVersion===null&&!request.need).map(request=>request.domain).filter((domain,index,list)=>domain!==list[index-1]);
  assert.deepEqual(order,['records','collection','cash','management'],'no walk is interleaved with another');
 }finally{h.stop()}
 const light=harness({rejectVersions:true});try{await settled(light);assert.equal(light.maxInflight(),2);assert.equal(light.maxWalks(),0)}finally{light.stop()}
});
// The records chunk is held open by the stall gate until cash has been requested beside it: the harness answers a chunk in
// about a millisecond, far less than the 200 ms settle timer that starts a waited-for domain, so without the gate the
// overlap depended on where that timer fell (in PROD a chunk takes 2-16 s and the timer always falls inside it).
test('R195 UX-R195-02 a walking section a screen waits for starts beside the walk in flight (the second flight), without becoming the owner',async()=>{
 const stall={domain:'records',step:3,active:true},h=harness({walks:{records:14,cash:3,collection:2},stall});try{
  // Records is held in its fourth chunk; cash's check found its walk (first chunk kept) and queued behind records.
  await until(()=>asked(h,'records').some(request=>request.cursor==='3')&&asked(h,'cash').length===1&&h.state().activity==='records');
  assert.equal(h.maxWalks(),1,'no waiting screen: one walk at a time');
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{domain:'cash',foreground:true}}));
  await until(()=>asked(h,'cash').some(request=>request.cursor==='1'));
  assert.equal(asked(h,'records').filter(request=>request.cursor).at(-1).cursor,'3','the records chunk is still the one in flight');
  assert.equal(h.maxWalks(),2,'cash walked beside records, not behind its chunk');
  stall.active=false;h.releaseStall();await until(()=>h.events.includes('cash:true'));
  assert.deepEqual(asked(h,'cash').filter(request=>request.cursor).map(request=>request.cursor),['1','2']);
  assert.equal(h.maxInflight(),2,'still two data flights at most');assert.ok(asked(h,'records').length<14,'cash finished while records still walks');
  // Records stayed the owner: it continues before collection's walk (queued behind it) does, and those two never overlap.
  await settled(h);const rest=h.requests.filter(request=>!request.need&&request.cursor&&request.domain!=='cash').map(request=>request.domain).filter((domain,index,list)=>domain!==list[index-1]);
  assert.deepEqual(rest,['records','collection']);assert.equal(h.repo.rows.get('dataset:records').data.items.length,14);
 }finally{h.stop()}
});
// R195: a reconciliation answer `stale` (or `changed`) is not a check: the domain is asked again later, bounded.
test('R195 a stale reconciliation answer is not counted as checked: not done, not saved, retried after 5 minutes, at most 6 times',async()=>{
 const staleReconcile=new Set(['cash']),h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),staleReconcile});try{
  await settled(h);await until(()=>h.reconciles.some(entry=>entry.domain==='management'));await until(()=>h.repo.rows.has('meta:reconcile-tried-at'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:stale','management:match']);
  const tried=h.repo.rows.get('meta:reconcile-tried-at');assert.deepEqual(JSON.parse(JSON.stringify(tried.done)),['records','collection','management'],'cash is not done');assert.equal(tried.at,0,'no 30-minute back-off');
  assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(19,6,30),'the pass is not recorded as completed');
  for(let poll=0;poll<3;poll++)await idle(h);
  assert.equal(h.reconciles.length,4,'no retry inside 5 minutes');
  for(let attempt=2;attempt<=6;attempt++){h.advance(5*60*1000+1000);await idle(h);await until(()=>h.reconciles.length===3+attempt);assert.equal(h.reconciles.at(-1).domain+':'+h.reconciles.at(-1).result,'cash:stale')}
  assert.deepEqual(h.clientEvents.filter(event=>event.kind==='reconcile-unchecked').map(event=>event.code),['cash'],'one event at the cap');
  staleReconcile.clear();
  for(let poll=0;poll<2;poll++){h.advance(5*60*1000+1000);await idle(h)}
  assert.equal(h.reconciles.length,9,'it stops after 6 tries in the slot');assert.equal(h.clientEvents.filter(event=>event.kind==='reconcile-unchecked').length,1);
  assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(19,6,30),'the slot is never saved as completed');
 }finally{h.stop()}
});
test('R195 a stale answer that clears on its retry completes the pass',async()=>{
 const staleReconcile=new Set(['cash']),h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),staleReconcile});try{
  await settled(h);await until(()=>h.reconciles.some(entry=>entry.domain==='management'));
  staleReconcile.clear();h.advance(5*60*1000+1000);await idle(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.slice(4).map(entry=>entry.domain+':'+entry.result),['cash:match'],'only the unchecked domain is asked again');
  assert.equal(h.repo.rows.has('meta:reconcile-tried-at'),false);
 }finally{h.stop()}
});

// Chase on 3404772: the count is of consecutive cut-offs; a chunk that arrives in between ends the run.
test('R195 UX-R195-01 a long walk cut off five times with a successful chunk between each: every one is a suspension, never the quiet retry or a failure',async()=>{
 const stall={domain:'records',step:1,active:true},h=harness({walks:{records:9},stall});const failedSeen=new Set(),stop=h.subscribe(()=>failedSeen.add(h.state().failedDomains));try{
  for(let round=1;round<=5;round++){
   await until(()=>asked(h,'records').some(request=>request.cursor===String(round))&&h.state().activity==='records');
   h.hide();h.advance(60000);h.fireTimeout();await until(()=>suspendedEvents(h).length===round);
   stall.step=round+1;h.show();h.window.dispatchEvent(new Event('focus'));
  }
  stall.active=false;await settled(h);stop();
  assert.equal(retryEvents(h).length,5,'five suspensions and no quiet retry: '+retryEvents(h).map(event=>event.message).join(', '));assert.equal(suspendedEvents(h).length,5);
  assert.equal(failedEvents(h).length,0);assert.deepEqual([...failedSeen],['']);assert.equal(h.timers.some(quietHold),false,'the quiet retry is intact');
  assert.equal(h.diagnostics().domains.records.interruptions,5);assert.equal(h.diagnostics().domains.records.failures,0);
  assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),Array.from({length:9},(_,index)=>'records-'+index));
 }finally{stop();h.stop()}
});
test('R195 an on-time timeout stays a timeout when saving the kept chunks takes long (the cut-off is decided before that save)',async()=>{
 const stall={domain:'records',step:2,active:true},h=harness({backgroundSync:true,walks:{records:5},stall,hold:60000});try{
  await until(()=>asked(h,'records').some(request=>request.cursor==='2')&&h.state().activity==='records');
  const save=h.repo.saveDatasetProgress;let slow=0;h.repo.saveDatasetProgress=async(...args)=>{slow++;h.advance(6000);return save(...args)};
  h.advance(25000);h.fireTimeout();await until(()=>retryEvents(h).length===1);
  assert.equal(slow,1,'the unsaved chunk was saved in the catch');assert.match(retryEvents(h)[0].message,/^0 timeout \d+ms$/);assert.equal(suspendedEvents(h).length,0);
 }finally{h.stop()}
});
test('R195 a body cut off while it is read: a suspension on a phone hidden during the segment; on time and visible it stays 200 invalid_json',async()=>{
 let release;const badBody={domain:'collection',active:true,gate:new Promise(resolve=>{release=resolve})},h=harness({walks:{collection:1},badBody});try{
  await until(()=>asked(h,'collection').length===1&&h.state().activity==='collection');
  h.hide();release();await until(()=>suspendedEvents(h).length===1);
  assert.equal(retryEvents(h).length,1);assert.equal(h.state().failedDomains,'');assert.equal(h.diagnostics().domains.collection.failures,0);assert.equal(h.timers.some(quietHold),false,'no quiet retry');
  h.show();await settled(h);assert.equal(failedEvents(h).length,0);assert.equal(h.repo.rows.get('dataset:collection').data.items[0].id,'collection-0');
 }finally{h.stop()}
 const visible=harness({walks:{collection:1},badBody:{domain:'collection',active:true,gate:Promise.resolve()}});try{
  await settled(visible);
  assert.equal(retryEvents(visible).length,1);assert.match(retryEvents(visible)[0].message,/^200 invalid_json \d+ms$/);assert.equal(suspendedEvents(visible).length,0);
  assert.equal(visible.diagnostics().domains.collection.failures,1);assert.ok(visible.timers.some(quietHold),'the R163 quiet retry, as before');
 }finally{visible.stop()}
});
// Chase on 3404772: a flagged area that stays stale must not hold the slot's normal pass back once its tries are used.
test('R195 after a Full sync a flagged area that stays stale ends the flagged pass at 6 tries; the normal pass of the slot then runs',async()=>{
 const now=bangkok(19,6,5),slot=bangkok(19,6,0),staleReconcile=new Set(['cash']);
 // The normal pass is due but held by a failed attempt's 30-minute back-off, so the flagged pass after the Full sync goes first.
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:now-Date.now(),staleReconcile,attempt:{at:now,slot,done:[]},flags:[{domain:'cash',checkedAt:bangkok(18,18,0),notifiedAt:bangkok(18,18,0)}]});try{
  await settled(h);await wait(150);assert.equal(h.reconciles.length,0,'held back');
  h.window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true,full:true}}));
  await until(()=>h.reconciles.length===1,6000);
  for(let attempt=2;attempt<=6;attempt++){h.advance(5*60*1000+1000);await idle(h);await until(()=>h.reconciles.length===attempt)}
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),Array(6).fill('cash:stale'),'the flagged pass asks only the flagged area');
  assert.equal(h.clientEvents.filter(event=>event.kind==='reconcile-unchecked').length,1);
  // Past the back-off, in the same slot: the normal pass checks the other domains; cash is not asked a seventh time.
  h.advance(6*60*1000);await idle(h);await until(()=>h.reconciles.some(entry=>entry.domain==='management'));await wait(150);
  assert.deepEqual(h.reconciles.slice(6).map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','management:match']);
  assert.deepEqual(flagged(h),['cash'],'the flag stays: the mismatch was not checked again');assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(18,18,30),'the slot is not saved as completed');
 }finally{h.stop()}
});

// R196: the 25 s request timer ends with the parsed answer; hashing, applying and saving a large inline chunk on a slow
// phone is not a timeout. The work after the answer is held open by a gate (the revision read that follows the body).
test('R196 work on the device after the answer may take longer than 25 s: no timeout, no suspension, the data is stored',async()=>{
 const stall={domain:'collection',active:true},h=harness({walks:{collection:1},stall});try{
  await until(()=>asked(h,'collection').length===1&&h.state().activity==='collection');
  let entered,release;const inside=new Promise(resolve=>{entered=resolve}),gate=new Promise(resolve=>{release=resolve}),read=h.repo.readRevision;
  h.repo.readRevision=async()=>{h.repo.readRevision=read;entered();await gate;return read()};
  assert.equal(h.pendingTimeouts(),1,'the request timer is armed while the answer is awaited');
  stall.active=false;h.releaseStall();await inside;
  assert.equal(h.pendingTimeouts(),0,'cleared once the answer is parsed');
  // 30 s pass on the device; a timer still armed would abort the check here.
  h.advance(30000);h.fireTimeout();release();await settled(h);
  assert.equal(retryEvents(h).length,0,'neither a timeout nor a suspension: '+retryEvents(h).map(event=>event.message).join(', '));assert.equal(failedEvents(h).length,0);
  assert.equal(h.repo.rows.get('dataset:collection').data.items[0].id,'collection-0');assert.equal(h.diagnostics().domains.collection.failures,0);assert.equal(h.diagnostics().domains.collection.interruptions,0);
 }finally{h.stop()}
});
test('R196 the request timer is armed again around a need request and cleared again after its answer',async()=>{
 // tamperInline makes the inline value unusable, so the row delta needs one need round trip; that request is held.
 const stall={domain:'collection',active:true,need:true},patches=[{key:'charges',mode:'replaceWhere',field:'borrowerId',values:['B'],value:[{id:'c3',borrowerId:'B',loanId:'L2'}],sort:'id'}];
 const h=harness({walks:{collection:1},stored:{collection:rowBundle()},rowDelta:{domain:'collection',patches,scope:{borrowers:['B'],loans:[]}},tamperInline:true,stall});
 try{
  let entered,release;const inside=new Promise(resolve=>{entered=resolve}),gate=new Promise(resolve=>{release=resolve}),save=h.repo.saveDataset;
  h.repo.saveDataset=async(domain,...rest)=>{if(domain==='collection'){entered();await gate}return save(domain,...rest)};
  await until(()=>h.requests.some(request=>request.domain==='collection'&&request.need>0)&&h.state().activity==='collection');
  assert.equal(h.pendingTimeouts(),1,'armed around the need request');
  stall.active=false;h.releaseStall();await inside;assert.equal(h.pendingTimeouts(),0,'cleared after the need answer');
  h.advance(30000);h.fireTimeout();release();await settled(h);
  assert.equal(retryEvents(h).length,0);assert.equal(failedEvents(h).length,0);assert.deepEqual(h.requests.filter(request=>request.domain==='collection').map(request=>request.need),[0,1]);
 }finally{h.stop()}
});
// R196: a reconciliation the server could not finish inside its budget is continued at once, at most twice per domain and pass.
test('R196 a resumable `unavailable` reconciliation answer is asked again at once and completes the pass',async()=>{
 const busyReconcile={domain:'cash',times:2,resumable:true},h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),busyReconcile});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:unavailable','cash:unavailable','cash:match','management:match']);
  assert.equal(h.repo.rows.has('meta:reconcile-tried-at'),false,'no failed attempt, no back-off');
 }finally{h.stop()}
});
test('R196 at most 2 continuations: a third resumable answer fails the pass as before; an R195 server (no resumable) is not asked again',async()=>{
 const busyReconcile={domain:'cash',times:Infinity,resumable:true},h=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),busyReconcile});try{
  await settled(h);await until(()=>h.repo.rows.has('meta:reconcile-tried-at'));
  assert.deepEqual(h.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:unavailable','cash:unavailable','cash:unavailable'],'one request and two continuations');
  const tried=h.repo.rows.get('meta:reconcile-tried-at');assert.deepEqual(JSON.parse(JSON.stringify(tried.done)),['records','collection']);assert.ok(tried.at>0,'the 30-minute back-off of a failed pass');
  assert.equal(h.repo.rows.get('meta:reconciled-at'),bangkok(19,6,30));
 }finally{h.stop()}
 const old={domain:'cash',times:Infinity,resumable:false},g=harness({reconciledAt:bangkok(19,6,30),clockOffset:bangkok(19,18,1)-Date.now(),busyReconcile:old});try{
  await settled(g);await until(()=>g.repo.rows.has('meta:reconcile-tried-at'));
  assert.deepEqual(g.reconciles.map(entry=>entry.domain+':'+entry.result),['records:match','collection:match','cash:unavailable']);
 }finally{g.stop()}
});

// R197 (evidence for the reconciliation mismatches): a heal walk records what it changed in the mismatched keys: counts
// and field names only. Ids, map keys and values must never appear.
test('R197 the heal diff reports counts and field names per key, and never an id, a map key or a value',()=>{
 const h=harness();h.stop();const diff=h.exports.datasetHealDiff;
 const before={payments:[{id:'P-SECRET-1',amountReceived:'100.00',notes:'SECRET NOTE',borrowerName:'SECRET NAME'},{id:'P-SECRET-2',amountReceived:'5.00'},{id:'P-SECRET-3',amountReceived:'7.00'}],
  paymentDrafts:{'B-SECRET-1':{due:{charges:[{id:'C-SECRET',amountRemaining:'4'}]},all:{charges:[]}},'B-SECRET-2':{due:{charges:[]}}},
  overview:{dashboard:{cashPoolRemaining:'900.00'},businessDate:'2026-12-01'},paymentMonths:[{borrowerId:'B-SECRET-1',month:'2026-11',count:1}],untouched:[{id:'U-SECRET',value:1}]};
 const after={payments:[{id:'P-SECRET-1',amountReceived:'120.00',notes:'SECRET NOTE',borrowerName:'OTHER SECRET NAME',asOf:'2026-12-02T00:00:00.000Z'},{id:'P-SECRET-3',amountReceived:'7.00'},{id:'P-SECRET-4',amountReceived:'9.00'}],
  paymentDrafts:{'B-SECRET-1':{due:{charges:[]},all:{charges:[]}},'B-SECRET-3':{due:{charges:[]}}},
  overview:{dashboard:{cashPoolRemaining:'950.00'},businessDate:'2026-12-01'},paymentMonths:[{borrowerId:'B-SECRET-1',month:'2026-11',count:2}],untouched:[{id:'U-SECRET',value:1}]};
 const result=JSON.parse(JSON.stringify(diff(before,after,['payments','paymentDrafts','overview','paymentMonths','untouched','missing','bad key!','B-SECRET-1'])));
 assert.deepEqual(result,[
  {key:'payments',added:1,removed:1,changed:1,fields:['amountReceived','borrowerName']},
  {key:'paymentDrafts',added:1,removed:1,changed:1,fields:['due']},
  {key:'overview',added:0,removed:0,changed:1,fields:['dashboard']},
  {key:'paymentMonths',added:0,removed:0,changed:1,fields:['count']},
  {key:'untouched',added:0,removed:0,changed:0,fields:[]},
  {key:'missing',added:0,removed:0,changed:0,fields:[]},
 ]);
 const text=JSON.stringify(result);for(const secret of ['SECRET','P-','B-','C-','U-','100.00','120.00','900.00','2026-11','NAME'])assert.equal(text.includes(secret),false,secret);
 // A row whose field names are themselves ids (a map the recorder does not know) or not plain names: nothing is reported.
 const odd=JSON.parse(JSON.stringify(diff({rows:[{id:'x','B-SECRET-9':1,'field with space':1,['a'.repeat(41)]:1,ok:1}]},{rows:[{id:'x','B-SECRET-9':2,'field with space':2,['a'.repeat(41)]:2,ok:2}]},['rows'])));
 assert.deepEqual(odd,[{key:'rows',added:0,removed:0,changed:1,fields:['ok']}]);
 // A field named like a row's id is dropped; at most 24 field names are kept.
 const named=JSON.parse(JSON.stringify(diff({rows:[{id:'amount',amount:1},{id:'y',z:1}]},{rows:[{id:'amount',amount:2},{id:'y',z:2}]},['rows'])));assert.deepEqual(named[0].fields,['z']);
 const wide=Object.fromEntries(Array.from({length:40},(_,index)=>['field'+String.fromCharCode(65+index%26)+(index<26?'':'x'),1]));
 assert.equal(diff({rows:[{id:'x',...wide}]},{rows:[{id:'x',...Object.fromEntries(Object.keys(wide).map(key=>[key,2]))}]},['rows'])[0].fields.length,24);
});
// Chase on 78659f6f: a map by an id that the recorder does not list must not leak its keys.
test('R197 an unlisted map keyed by ids reports counts only: no UUID, 22-character id or generator key is ever recorded',()=>{
 const h=harness();h.stop();const diff=h.exports.datasetHealDiff;
 const ids=['3f2b8c1e-7a4d-4e9b-9c11-0a1b2c3d4e5f','AbCdEfGhIjKlMnOpQrStUv','abcdefghijklmnopqrstuv','cg8:36:L-1042','fd6:L-7','B001','borrowerSeven'];
 const map=value=>Object.fromEntries(ids.map(id=>[id,{amountRemaining:value,nested:{[id]:value}}]));
 // The whole value is a map by id (a key added in a later release and left off the lists), and such a map nested in a row.
 const result=JSON.parse(JSON.stringify(diff({futureMap:map('1'),rows:[{id:'x',byLoan:map('1')}],dashboard:{byLoan:map('1'),total:'1'}},{futureMap:map('2'),rows:[{id:'x',byLoan:map('2')}],dashboard:{byLoan:map('2'),total:'2'}},['futureMap','rows','dashboard'])));
 assert.deepEqual(result,[{key:'futureMap',added:0,removed:0,changed:1,fields:[]},{key:'rows',added:0,removed:0,changed:1,fields:['byLoan']},{key:'dashboard',added:0,removed:0,changed:1,fields:['byLoan','total']}]);
 const text=JSON.stringify(result);for(const id of ids)assert.equal(text.includes(id),false,id);
 // Ids as the field names of an array row (a shape no bundle has): only names of letters starting in lower case pass, so
 // the UUID, the capitalised id, the generator keys and the short id are dropped.
 const row=value=>Object.fromEntries(ids.map(id=>[id,value]));
 assert.deepEqual(JSON.parse(JSON.stringify(diff({rows:[{id:'x',...row(1)}]},{rows:[{id:'x',...row(2)}]},['rows'])))[0].fields,['abcdefghijklmnopqrstuv','borrowerSeven']);
 // A listed map's own keys are never reported, whatever they look like.
 const drafts=value=>Object.fromEntries(ids.map(id=>[id,{due:{count:value}}]));
 const listed=JSON.parse(JSON.stringify(diff({paymentDrafts:drafts(1)},{paymentDrafts:drafts(2)},['paymentDrafts'])));assert.deepEqual(listed,[{key:'paymentDrafts',added:0,removed:0,changed:7,fields:['due']}]);
});
test('R197 a heal walk that commits records its diff (last 5, IndexedDB meta) and one reconcile-diff event; bundles carry how they were written',async()=>{
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  const diffs=JSON.parse(JSON.stringify(h.repo.rows.get('meta:reconcile-diffs')));
  assert.equal(diffs.length,1);const {at,...entry}=diffs[0];assert.equal(typeof at,'number');
  // The seeded bundle is from before R197 (no marker): unknown. The corrupted row gained no id change: one changed row, the field name only.
  assert.deepEqual(entry,{domain:'cash',writtenBy:'unknown',keys:[{key:'items',added:0,removed:0,changed:1,fields:['corrupted']}]});
  assert.deepEqual(h.clientEvents.filter(event=>event.kind==='reconcile-diff').map(event=>[event.code,event.message]),[['cash','items']]);
  assert.equal(JSON.stringify(diffs).includes('old'),false,'no row id');
  const healed=h.repo.rows.get('dataset:cash');assert.equal(healed.writtenBy,'walk');assert.equal('healKeys' in healed,false);assert.equal('needsWalk' in healed,false);
  assert.equal(h.repo.rows.get('dataset:records').writtenBy,undefined,'an unchanged bundle is not rewritten, so it keeps what it had');
  // The marker travelled with the heal: the bundle saved for the heal named the mismatched keys.
  const marked=h.repo.saves.filter(entry=>entry[0]==='cash')[0][1];assert.equal(marked.needsWalk,true);assert.deepEqual(JSON.parse(JSON.stringify(marked.healKeys)),['items']);
 }finally{h.stop()}
 // A delta-written bundle says so; a bundle that an own write had patched locally says that too.
 const patches=[{key:'items',mode:'upsert',value:[{id:'old',name:'changed'}]}];
 const d=harness({cursors:true,v4:{patches}});try{await settled(d);assert.equal(d.repo.rows.get('dataset:records').writtenBy,'delta')}finally{d.stop()}
 const p=harness({patched:['records']});try{await settled(p);assert.equal(p.repo.rows.get('dataset:records').writtenBy,'patch,walk')}finally{p.stop()}
});
test('R197 at most 5 heal diffs are kept, newest last; a failure to store one never fails the heal',async()=>{
 const stored=Array.from({length:5},(_,index)=>({domain:'records',at:index,writtenBy:'walk',keys:[]}));
 const h=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});h.repo.rows.set('meta:reconcile-diffs',stored);
 try{
  await settled(h);await until(()=>h.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  const diffs=h.repo.rows.get('meta:reconcile-diffs');assert.equal(diffs.length,5);assert.equal(diffs.at(-1).domain,'cash');assert.deepEqual(diffs.slice(0,4).map(entry=>entry.at),[1,2,3,4]);
 }finally{h.stop()}
 const g=harness({reconciledAt:bangkok(18,18,30),clockOffset:bangkok(19,6,5)-Date.now(),corrupt:['cash']});g.repo.saveReconcileDiffs=async()=>{throw Error('storage')};
 try{
  await settled(g);await until(()=>g.repo.log.some(entry=>entry[0]==='reconciled'),6000);
  assert.equal(g.state().failedDomains,'');assert.deepEqual(JSON.parse(JSON.stringify(g.repo.rows.get('dataset:cash').data)),{items:[{id:'old'}]});assert.equal(g.clientEvents.some(event=>event.kind==='reconcile-diff'),false);
 }finally{g.stop()}
});
// R217 (owner's iPhone, R216): a walk chunk read after the source changed addresses a path the saved partial does not have
// (an upcoming-event append onto previews an earlier chunk wrote shorter), so applying it throws. The walk restarts from the
// start once instead of resuming the same cursor forever.
const upcomingKey=JSON.stringify(['collection','B1']);
const upcomingMeta=count=>({key:'borrowerUpcomingByKey',mode:'replace',path:[upcomingKey],value:{borrowerId:'B1',scope:'collection',items:Array.from({length:count},(_,index)=>({id:'d'+index})),previews:Array.from({length:count},()=>({ok:true,items:[],nextCursor:null}))}});
const upcomingEvent=index=>({key:'borrowerUpcomingByKey',mode:'append',path:[upcomingKey,'previews',String(index),'items'],value:[{id:'e'+index}]});
const collectionCursors=h=>h.requests.filter(request=>request.domain==='collection'&&!request.need).map(request=>request.cursor??'start').join(',');
const collectionEvents=h=>h.clientEvents.filter(event=>event.code==='collection').map(event=>event.kind+' '+event.message.replace(/ \d+ms$/,''));
test('R217 a walk chunk that cannot be applied onto the saved partial restarts the walk once, quietly, and the restarted walk commits',async()=>{
 // The server's source settles after the first walk read chunk 2: the restarted walk writes two previews, so the append fits.
 let settledSource=false;
 const chunkPatches=(domain,step)=>{
  if(domain!=='collection')return null;if(step===0)return [{key:'items',mode:'append',value:[{id:'i0'}]},upcomingMeta(settledSource?2:1)];
  if(step===1)return [{key:'charges',mode:'append',value:[{id:'c1'}]}];if(step===3)return [{key:'groupChatByBorrower',mode:'append',value:[]}];
  settledSource=true;return [{key:'receipts',mode:'append',value:[{id:'r2'}]},upcomingEvent(1)];
 };
 const h=harness({walks:{collection:4},chunkPatches});
 try{
  await settled(h);
  assert.equal(collectionCursors(h),'start,1,2,start,1,2,3');
  assert.deepEqual(collectionEvents(h),['dataset-retry 200 client Error apply'],'one quiet retry event, no dataset-failed');
  assert.equal(h.state().failedDomains,'');assert.equal(h.repo.rows.has('dataset-progress:collection'),false,'no walk progress left');
  const stored=h.repo.rows.get('dataset:collection').data;
  assert.deepEqual(JSON.parse(JSON.stringify({items:stored.items,charges:stored.charges,receipts:stored.receipts})),{items:[{id:'i0'}],charges:[{id:'c1'}],receipts:[{id:'r2'}]},'every row once');
  assert.deepEqual(JSON.parse(JSON.stringify(stored.borrowerUpcomingByKey[upcomingKey].previews.map(preview=>preview.items))),[[],[{id:'e1'}]]);
  const diagnostics=h.diagnostics().domains.collection;assert.equal(diagnostics.failures,1);assert.equal(diagnostics.lastErrorStage,'apply');
 }finally{h.stop()}
});
test('R217 a walk poisoned again fails visibly (after the restart and the R163 quiet retry), keeps the old bundle and waits for its back-off',async()=>{
 const chunkPatches=(domain,step)=>domain!=='collection'?null:step===0?[{key:'items',mode:'append',value:[{id:'i0'}]},upcomingMeta(1)]:step===1?[{key:'charges',mode:'append',value:[{id:'c1'}]}]:[{key:'receipts',mode:'append',value:[{id:'r2'}]},upcomingEvent(1)];
 const h=harness({walks:{collection:4},chunkPatches});
 try{
  await until(()=>h.state().failedDomains==='collection'&&!h.state().activity.includes('collection'));
  assert.equal(collectionCursors(h),'start,1,2,start,1,2,start,1,2','the restart, then the quiet retry, each from the start');
  assert.deepEqual(collectionEvents(h),['dataset-retry 200 client Error apply','dataset-retry 200 client Error apply','dataset-failed 200 client Error apply']);
  assert.deepEqual(JSON.parse(JSON.stringify(h.repo.rows.get('dataset:collection').data)),{items:[{id:'old'}]},'the stored bundle is intact');
  assert.equal(h.repo.rows.has('dataset-progress:collection'),false,'the poisoned partial is forgotten');
  // A focus during the back-off asks nothing.
  const before=h.requests.length;h.window.dispatchEvent(new Event('focus'));await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(collectionCursors(h),'start,1,2,start,1,2,start,1,2');assert.equal(h.requests.slice(before).some(request=>request.domain==='collection'),false);
 }finally{h.stop()}
});
test('R217 a first walk chunk that cannot be applied never restarts the walk: the R163 quiet retry, then a visible failure',async()=>{
 const chunkPatches=domain=>domain!=='collection'?null:[{key:'items',mode:'other',value:[{id:'x'}]}];
 const h=harness({walks:{collection:4},chunkPatches});
 try{
  await until(()=>h.state().failedDomains==='collection'&&!h.state().activity.includes('collection'));
  assert.equal(collectionCursors(h),'start,start');
  assert.deepEqual(collectionEvents(h),['dataset-retry 200 client Error apply','dataset-failed 200 client Error apply']);
 }finally{h.stop()}
});
test('R217 a refused progress save after a chunk was patched in place resumes from the durable cursor: no row applied twice',async()=>{
 const h=harness({walks:{records:7}});
 const save=h.repo.saveDatasetProgress;let saves=0;
 h.repo.saveDatasetProgress=async(domain,...rest)=>domain==='records'&&++saves===2?false:save(domain,...rest);
 try{
  await settled(h);
  assert.equal(h.requests.filter(request=>request.domain==='records'&&!request.need).map(request=>request.cursor??'start').join(','),'start,1,2,3,4,1,2,3,4,5,6');
  assert.deepEqual(h.clientEvents.filter(event=>event.code==='records').map(event=>event.kind+' '+event.message.replace(/ \d+ms$/,'')),['dataset-retry 200 progress_refused']);
  assert.deepEqual(h.repo.rows.get('dataset:records').data.items.map(item=>item.id),['records-0','records-1','records-2','records-3','records-4','records-5','records-6']);
 }finally{h.stop()}
});
