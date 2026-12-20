import {WALK_PACK,offlineRequestMemo,readOfflineDatasetChunk,readRecordsTargeted,resolveRecordsScope,resolveCollectionScope,readCollectionTargeted,resolveCashScope,readCashTargeted,readOfflineStamp,dayTraversal,offlineDayKeys,TARGETED_LIMITS,TARGETED_REQUEST_MS,MAX_CHUNK_VALUES,noRefusal} from './offline-dataset-chunks.mjs';
import {createHash} from 'node:crypto';
import {deltaValueHash,deltaCursorTraversal,encodeDeltaChunk,readDeltaCursor,readDeltaRequest,wrapDeltaCursor} from '../api/offline-dataset-delta.mjs';
import {applyDatasetPatch,datasetDigests,digestDifferences} from '../lib/offline-dataset-digest.mjs';
import {log} from '../lib/log.mjs';

// R078 source fingerprints. Polling never evaluates the forecast/analytics providers; it hashes
// the base tables each domain's providers read (views and functions resolved against the
// migrated catalogue). Derived persisted inputs, receipts, direct CRUD and deletes count; the
// PWA command journal only where a provider reads it. No authentication/delivery last-seen
// tables belong here. Never drop a table a domain's output depends on.
const ledgerTables=['Cash Accounts','Cash Holders','Cash Ledger','Cash Pool Contributions','Settlements','Partners','Business Expenses','Loans','Payments','Repayments','r008_cash_account_cutover'];
const collectionTables=['Borrowers','Loans','Charges','Payments','Payment Allocations','Repayments','Cash Accounts'];
// cash: overview (Cash Dashboard, Cash Account Balances), statements (recent statement views,
// counterparty Borrowers/Partners) and preferences (Cash Statement Context).
const cashTables=[...ledgerTables,'Cash Statement Context','Borrowers'];
export const offlineSourceTables=Object.freeze({
 // The records dashboard reads olap_portfolio_summary: its Statistics row set (CROSS JOIN) and the
 // 30-day "Daily Analytics" window. The hourly analytics job flips Statistics."Analytics Refresh
 // Request" and rewrites today's analytics row, so records hashes Statistics by identity and Daily
 // Analytics by content (without the refresh time): unchanged values give an unchanged version.
 // R211: the borrower records carry today's proposed payment account from pwa_payment_account_proposals (V162).
 // R226: the borrower records and list rows carry the Instagram accounts and avatarVersion from borrower_ig_accounts (V170).
 records:Object.freeze([...collectionTables,'Cash Holders','Cash Ledger','Cash Pool Contributions','Settlements','Partners','Business Expenses','r008_cash_account_cutover','pwa_payment_commands','Statistics#identity','Daily Analytics#content','pwa_payment_account_proposals','borrower_ig_accounts']),
 // R146: the collection list mark and detail card read pwa_group_chat_summaries (V146); records does not.
 // R149: its items also carry the reading user's chatSeenAt from pwa_group_chat_seen (V147).
 // R165: the detail carries the borrower's refresh request from pwa_group_chat_refresh_requests (V150).
 // R226: its items carry avatarVersion from borrower_ig_accounts (V170).
 collection:Object.freeze([...collectionTables,'pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests','borrower_ig_accounts']),
 cash:Object.freeze(cashTables),
 // Management shows the analytics itself, so it hashes them like every other table.
 management:Object.freeze([...new Set([...cashTables,'Charges','Loan Assessment SQL Lab','Daily Analytics','Statistics'])]),
});
/** Authoritative provider pages per request (R078: cash 4 → 16, management 1 → 8). */
export const offlineDeterministicPages=Object.freeze({records:32,collection:2,cash:16,management:8});
const domainNames=Object.keys(offlineSourceTables);
const allSources=[...new Set(Object.values(offlineSourceTables).flat())];
// Each table's primary key; every other listed table is keyed by "Row ID".
const primaryKeys={borrower_ig_accounts:'id',pwa_payment_account_proposals:'borrower_id',pwa_group_chat_summaries:'borrower_id',pwa_group_chat_seen:'borrower_id',pwa_group_chat_refresh_requests:'borrower_id',pwa_payment_commands:'request_id',r008_cash_account_cutover:'"Ref Cash Account"','Cash Statement Context':'"Ref Partner"'};
/** One aggregate per source, order-independent (no sort): row count plus the sum of a 64-bit
 * hash per row. (key, xmin) detects what to_jsonb(row)||xmin did: every INSERT, UPDATE or
 * DELETE creates or removes a tuple version with a fresh xmin, edit-then-revert included. */
function sourceSql(source){
 const [table,mode]=source.split('#'),key=`s.${primaryKeys[table]??'"Row ID"'}::text`;
 const value=mode==='identity'?`${key}||':'||coalesce(s."Statistics ID"::text,'')`:mode==='content'?`(to_jsonb(s)-'Generated At')::text`:`${key}||':'||s.xmin::text`;
 // R226: an account in state removing has left its borrower (its change was logged then, under the old borrower); the
 // command service deleting its photo and row afterwards logs no key, so those rows are left out of the fingerprint.
 const where=mode==='content'?` WHERE s."Snapshot Date">=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date-31`:table==='borrower_ig_accounts'?` WHERE s.state<>'removing'`:'';
 return `SELECT '${source}' AS relation,count(*)::text||':'||coalesce(sum(hashtextextended(${value},0)),0)::text AS fingerprint FROM public."${table}" s${where}`;
}
const queries=new Map();
const fingerprintQuery=sources=>{const key=sources.join('\n');if(!queries.has(key))queries.set(key,sources.map(sourceSql).join(' UNION ALL '));return queries.get(key)};
// Sources a database may not have yet. The suites that pin an older migration head (and a command image that meets a
// database before V146, which the PROD order does not allow but a rollback can) must keep syncing: an absent or
// unreadable optional table is left out of the fingerprint, exactly as the collection read answers null for it, and
// domainVersion already hashes only the relations it was given. The version changes once when the table appears.
// R149: pwa_group_chat_seen (V147) likewise; its fingerprint key is the borrower (one row version per user and borrower,
// so (borrower, xmin) with the row count detects every write).
// R165: pwa_group_chat_refresh_requests (V150) likewise (one row per borrower).
// R211: pwa_payment_account_proposals (V162) likewise; its fingerprint key is the borrower (one row per borrower and day,
// insert-only, so (borrower, xmin) with the row count detects every write).
// R226: borrower_ig_accounts (V170) likewise; its fingerprint key is the account id (a borrower has several rows).
const optionalSources=Object.freeze(['pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests','pwa_payment_account_proposals','borrower_ig_accounts']);
/** The requested sources this database has: every required one, and each optional one that exists and is readable. */
async function availableSources(client,sources){
 const wanted=optionalSources.filter(table=>sources.includes(table));if(!wanted.length)return sources;
 const present=new Set((await client.query(`SELECT name FROM unnest($1::text[]) name WHERE COALESCE(has_table_privilege(to_regclass('public.'||quote_ident(name)),'SELECT'),false)`,[wanted])).rows.map(row=>row.name));
 return sources.filter(source=>!wanted.includes(source)||present.has(source));
}
/** All requested source fingerprints from one statement (one snapshot, one scan per table). */
async function readSourceFingerprints(client,sources){
 const rows=(await client.query(fingerprintQuery(await availableSources(client,sources)))).rows;
 return new Map(rows.map(row=>[row.relation,row.fingerprint]));
}
// R154 hotfix (owner's PROD report of 14 November 2026: a borrower record cached before V149 had no igGroupInviteLink, so
// the edit form hid the invite field). A shape bump below changes every version, but a client holding a change cursor
// asked for a row delta or a day change, which re-read only the rows changed since its cursor and answered with the new
// version: the unchanged rows kept their old shape for good (until a reconciliation or a full sync). The shape is now
// also stamped into the version itself (its last 8 hex digits), so the server tells a bundle read under an earlier shape
// and walks it instead (acceptsRowDelta). A version from before this stamp matches it with probability 2^-32.
// R165: v13, the collection bundle gains groupChatRefreshByBorrower (a bundle of v12 is walked once to get it).
// R183: v14, the collection items changed order inside the overdue group (fewest days since the last payment first); as
// for R116's v6, every installed bundle walks once so no saved list keeps the old order.
// R184: v15, expense and payment records and the referrer reads carry the partial settlement fields (settledAmount, the
// part-paid state, settlements); every installed bundle walks once so no saved row keeps the earlier shape.
// R199: v16, the borrower records carry details.paymentLights (the recent payment status lights); every installed bundle
// walks once so a saved borrower record gains the field.
// R206: v17, the borrower records carry details.bcgCategory (the BCG Matrix category of Metabase question 378); every
// installed bundle walks once so a saved borrower record gains the field.
// R208: v18, the borrower records carry details.closingAmountToday (the amount that closes all open loans today); every
// installed bundle walks once so a saved borrower record gains the field.
// R210: v19, the borrower records carry aiMessagesEnabled (V161 changes every borrower version, not the xmin fingerprints, as
// V149 did); every installed bundle walks once so a saved borrower record gains the field and its new version.
// R211: v20, the borrower records carry details.proposedPaymentAccount (today's proposed SCB or TTB account); every
// installed bundle walks once so a saved borrower record gains the field.
// R219: v21, a loan's related payment rows carry paymentAmount and a payment across loans lists this loan's share as its
// amount; every installed bundle walks once so no saved list keeps a split payment's whole amount.
// R226: v22, the borrower records carry details.igAccounts, igAccountsVersion and avatarVersion and the borrower list and
// collection items carry avatarVersion; every installed bundle walks once so a saved row gains the fields.
export const OFFLINE_DATASET_SHAPE='business-offline-v22';
const SHAPE_STAMP='5a9e'+Number(OFFLINE_DATASET_SHAPE.slice(OFFLINE_DATASET_SHAPE.lastIndexOf('-v')+2)).toString(16).padStart(4,'0');
/** The 64-hex version with the current shape stamped into its last 8 digits. */
export const shapedVersion=hash=>hash.slice(0,56)+SHAPE_STAMP;
/** Whether a client may take a row delta or a day change (both keep its unchanged rows): its stored version was read under
 * the current shape. null is a bundle holding own writes applied locally (the client then sends no version); it keeps
 * the delta it had, and a reconciliation heals a bundle that was also of an earlier shape. */
export const acceptsRowDelta=sourceVersion=>sourceVersion===null||typeof sourceVersion==='string'&&sourceVersion.length===64&&sourceVersion.endsWith(SHAPE_STAMP);
/** R159: the read lane of an offline dataset request (services/api/offline-read-slot.mjs). 'reconcile' for a
 * reconciliation; 'walk' for a protocol 2 chunk, a continuing traversal, a bundle of an earlier shape or no bundle (each
 * certainly walks); otherwise 'light' (an unchanged check, a delta, a day change, or the first chunk of a walk the server
 * only finds after its version check). Never throws: an invalid request is 'light' and the read answers 400.
 * @param {unknown} protocol
 * @param {unknown} input
 * @returns {'light'|'walk'|'reconcile'} */
export function offlineReadLane(protocol,input){
 if(protocol===2)return 'walk';
 if(protocol!==3)return 'light';
 let request;try{request=readDeltaRequest(input)}catch{return 'light'}
 if(request.reconcile)return 'reconcile';
 if(request.cursor!==null||!acceptsRowDelta(request.sourceVersion)||request.sourceVersion===null&&request.since===null)return 'walk';
 return 'light';
}
function domainVersion(fingerprints,actor,domain,businessDate){
 const rows=offlineSourceTables[domain].filter(relation=>fingerprints.has(relation)).map(relation=>({relation,fingerprint:fingerprints.get(relation)})).sort((a,b)=>a.relation<b.relation?-1:a.relation>b.relation?1:0);
 // v4 (R078): per-domain table sets and the (key, xmin) aggregate. Installed clients see one
 // changed version per domain after the upgrade and walk once.
 // v6 (R116): the Cash Ledger list changed order and gained borrower names; every installed bundle walks once,
 // also across a day change (the client's v5 version can no longer match), so no saved list keeps the old shape.
 // v7 (R118): charges, drafts, related records and upcoming rows carry the late charge; every installed bundle walks once.
 // v8 (R120): borrower records carry the referral rebate terms and expenses the applied terms; every bundle walks once.
 // v9 (R146): collection items carry chatSummaryAt and the detail the group chat summary; every bundle walks once.
 // v10 (R153): borrower records carry igGroupUrl (V148 changes every borrower version, not the xmin fingerprints) and
 // the group chat summaries their url; every bundle walks once.
 // v11 (R154): borrower records carry igGroupInviteLink (V149 changes every borrower version) and the group chat
 // summaries their inviteUrl; every bundle walks once.
 // v12 (R158): the collection items carry chatUrl and chatInviteUrl and the group chat summaries no longer carry the
 // links; every bundle walks once (the R155 shape stamp makes every device take it).
 // v14 (R183): the collection items are ordered by the days since the last payment inside the overdue group; every
 // bundle walks once, also across a day change.
 // v15 (R184): expense and payment records carry the partial rebate settlement fields; every bundle walks once.
 return shapedVersion(deltaValueHash([OFFLINE_DATASET_SHAPE,actor.issuer,actor.subject,actor.partnerId,domain,businessDate,rows]));
}
export async function readOfflineSourceVersion(client,actor,domain,businessDate){
 if(!offlineSourceTables[domain])throw Error('invalid_request');
 return domainVersion(await readSourceFingerprints(client,offlineSourceTables[domain]),actor,domain,businessDate);
}
/** Every domain's version from one statement over the union of the source tables. */
export async function readOfflineSourceVersions(client,actor,businessDate){
 const fingerprints=await readSourceFingerprints(client,allSources);
 return Object.fromEntries(domainNames.map(domain=>[domain,domainVersion(fingerprints,actor,domain,businessDate)]));
}
// R078 protocol v4. V97's public.pwa_row_changes logs every changed row of the tracked tables. The log is
// an accelerator, never the authority: the per-domain fingerprint above still decides "unchanged", and a
// difference the log cannot explain (TRUNCATE, writes with triggers bypassed, a gap, a delete, anything
// unmapped or over the limits, any error) falls back to the v3 walk. Only records answers with a delta.
const changeTables=Object.fromEntries(Object.entries(offlineSourceTables).map(([domain,sources])=>[domain,[...new Set(sources.map(source=>source.split('#')[0]))]]));
const allTables=new Set(Object.values(changeTables).flat());
/** The change-log position of this request's snapshot, or null where the log is absent or unreadable. */
export async function readChangeCursor(client,businessDate){
 const available=(await client.query(`SELECT CASE WHEN to_regclass('public.pwa_row_changes') IS NULL THEN false ELSE has_table_privilege(to_regclass('public.pwa_row_changes'),'SELECT') END AS available`)).rows[0]?.available===true;
 if(!available)return null;
 const row=(await client.query(`SELECT coalesce(max(seq),0)::text AS seq,min(seq)::text AS "minSeq",pg_snapshot_xmin(pg_current_snapshot())::text AS xmin FROM public.pwa_row_changes`)).rows[0];
 return row&&/^\d+$/.test(row.seq)&&/^\d+$/.test(row.xmin)?{seq:row.seq,xmin:row.xmin,businessDate,minSeq:row.minSeq??null}:null;
}
/** row_key of the change-log row V97 writes for a TRUNCATE (a real key '*' only costs an extra walk). */
export const TRUNCATE_MARKER='*';
const publicCursor=cursor=>cursor?{changes:{seq:cursor.seq,xmin:cursor.xmin,businessDate:cursor.businessDate}}:{};
/** Rows changed since the client's cursor: seq after it, or written by a transaction still in progress at
 * that snapshot (seq is assigned at insert, not commit). Null when the cursor cannot be continued (gap, other
 * database, size bound, a TRUNCATE marker). acrossDays: a day change reads the rows of an earlier day's cursor.
 * R195: refuse(reason,table?) names why the answer is null (it returns null). */
export async function readChangedRows(client,domain,since,current,limit=TARGETED_LIMITS.rows,{acrossDays=false,refuse=noRefusal}={}){
 if(!current)return refuse('log_unavailable');if(!acrossDays&&since.businessDate!==current.businessDate)return refuse('day_differs');
 const seq=BigInt(since.seq);if(seq>BigInt(current.seq))return refuse('cursor_ahead');if(current.minSeq!==null&&seq<BigInt(current.minSeq)-1n)return refuse('cursor_gap');
 const rows=(await client.query(`SELECT table_name AS "table",row_key AS key FROM public.pwa_row_changes WHERE table_name=ANY($1::text[]) AND (seq>$2::bigint OR txid>=$3::xid8) ORDER BY seq LIMIT $4`,[changeTables[domain],since.seq,since.xmin,limit+1])).rows;
 // V97 (50825c4) logs a TRUNCATE of a tracked table as one marker row: the domain walks.
 return rows.length>limit?refuse('rows_limit'):rows.some(row=>row.key===TRUNCATE_MARKER)?refuse('truncate'):rows;
}
// R195: a thrown targeted limit is named by its cause (count or the 5 s time limit); any other error is 'error' with its SQLSTATE.
async function guarded(client,work,refuse=noRefusal){
 await client.query('SAVEPOINT offline_v4');
 try{const value=await work();await client.query('RELEASE SAVEPOINT offline_v4');return value}
 catch(error){if(error?.message==='offline_read_cancelled')throw error;await client.query('ROLLBACK TO SAVEPOINT offline_v4');await client.query('RELEASE SAVEPOINT offline_v4');
  return refuse(error?.message==='targeted_limit'?'targeted_count':error?.message==='targeted_time'?'targeted_time':'error',undefined,typeof error?.code==='string'&&/^[0-9A-Z]{5}$/.test(error.code)?error.code:undefined)}
}
const patchValueCount=patches=>patches.reduce((sum,patch)=>sum+(['append','upsert','replaceWhere'].includes(patch.mode)?patch.value.length:1),0);
/** R078 row deltas for collection and cash (clients declaring rowDeltas): {patches, scope} or null (walk). scope
 * travels to the client, which checks the rows that may have left it (deltaScopeMoves). */
async function readRowDelta(client,actor,domain,request,stamp,current,refuse=noRefusal,deadlineAt=Number.POSITIVE_INFINITY){
 const rows=await readChangedRows(client,domain,request.since,current,TARGETED_LIMITS.rows,{refuse});
 if(!rows)return null;if(!rows.length)return refuse('no_changes');
 if(domain==='collection'){const scope=await resolveCollectionScope(client,rows,refuse);if(!scope)return null;const patches=await readCollectionTargeted(client,actor,stamp,scope,{deadlineAt});return patchValueCount(patches)>4*MAX_CHUNK_VALUES?refuse('patch_limit'):{patches,scope}}
 const scope=await resolveCashScope(client,rows,refuse);if(!scope)return null;
 const patches=await readCashTargeted(client,actor,stamp,scope,{deadlineAt});
 return patchValueCount(patches)>4*MAX_CHUNK_VALUES?refuse('patch_limit'):{patches,scope:{ledgerIds:scope.ledgerIds,from:scope.from}};
}
/** Records changed since the client's cursor, as targeted patches; null means walk instead. */
async function readRecordsDelta(client,actor,request,stamp,current,refuse=noRefusal,deadlineAt=Number.POSITIVE_INFINITY){
 const rows=await readChangedRows(client,'records',request.since,current,TARGETED_LIMITS.rows,{refuse});
 if(!rows)return null;if(!rows.length)return refuse('no_changes');
 const scope=await resolveRecordsScope(client,rows,refuse);if(!scope)return null;
 const patches=await readRecordsTargeted(client,actor,stamp,scope,{deadlineAt});
 return patchValueCount(patches)>4*MAX_CHUNK_VALUES?refuse('patch_limit'):patches;
}
// R078 day change (owner, 19 October 2026: "smaller is better, but it shouldn't compromise data integrity").
// A bundle read on an earlier business date keeps its date-independent keys (offlineDayKeys ind) and the day plan
// re-reads the others, as a resumable traversal ('records@day:<from>'). Row changes since the bundle's cursor are
// combined: records re-reads them like a v4 delta; cash and management take only changes in tables that feed
// re-read keys alone. The fingerprint stays the authority: with nothing in the change log, the sources must hash
// to the client's version at its own date. Anything else (an error, a gap or marker, a moved row, an unlisted
// key on the client, more than DAY_CHANGE_MAX_DAYS) walks.
export const DAY_CHANGE_MAX_DAYS=14;
/** Tables whose changes reach only keys the day plan re-reads (records: the dashboard-only tables). */
const dayRereadTables=Object.freeze({records:['Settlements','Partners','Cash Pool Contributions','r008_cash_account_cutover','Statistics','Daily Analytics'],cash:[],management:['Daily Analytics','Statistics','Loan Assessment SQL Lab']});
/** R196: an answer built from a budget-packed chunk that still cannot travel inline (it names values and carries none:
 * one page above the inline caps) is built again from the page-count chunk (inline when that one fits), so a need
 * request that follows repeats exactly its manifest (an R194 client fails a need answer whose manifest differs). Used
 * by the plain walk answer and the day-change answer. build(packing) may answer null (a refusal), which is returned.
 * @param {{budget?:object,deterministicPages?:number}} packing
 * @param {{deterministicPages:number}} pageCounts
 * @param {(packing:object)=>Promise<any>} build */
export async function packedAnswer(packing,pageCounts,build){
 const value=await build(packing);
 return value&&packing.budget&&value.patches.some(patch=>patch.refs.length)&&!Object.keys(value.values).length?build(pageCounts):value;
}
/** @param {(usedValues?:number,usedBytes?:number)=>object} [walkOptions] R196: how the re-read chunk is packed. */
async function readDayChange(client,actor,domain,request,stamp,current,sourceVersion,refuse=noRefusal,walkOptions=()=>({deterministicPages:offlineDeterministicPages[domain]}),deadlineAt=Number.POSITIVE_INFINITY){
 const from=request.since.businessDate,days=(Date.parse(stamp.businessDate+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000,traversal=dayTraversal(domain,from);
 if(!traversal||!(days>=1&&days<=DAY_CHANGE_MAX_DAYS))return refuse('day_range');
 const rows=await readChangedRows(client,domain,request.since,current,TARGETED_LIMITS.rows,{acrossDays:true,refuse});
 if(!rows)return null;
 if(!rows.length&&(request.sourceVersion===null||await readOfflineSourceVersion(client,actor,domain,from)!==request.sourceVersion))return refuse('version_mismatch');
 const rest=rows.filter(row=>!dayRereadTables[domain].includes(row.table));
 let targeted=[];
 if(rest.length){
  if(domain!=='records')return refuse('day_tables',rest[0].table);
  const scope=await resolveRecordsScope(client,rest,refuse);if(!scope)return null;
  targeted=await readRecordsTargeted(client,actor,stamp,{...scope,dashboard:false},{deadlineAt});
 }
 // R196: the re-read is packed by budget for an inline client; the targeted rows travel in the same answer and count
 // against it (walkOptions falls back to the page counts when they leave no room under the inline caps).
 const {ind:keep,dep:reread}=offlineDayKeys[domain];
 // The same fallback as a plain walk chunk (packedAnswer): an answer that cannot travel inline is built again from the
 // page-count chunk, so its need request repeats that manifest.
 return packedAnswer(walkOptions(patchValueCount(targeted),targeted.length?Buffer.byteLength(JSON.stringify(targeted)):0),{deterministicPages:offlineDeterministicPages[domain]},async packing=>{
 const chunk=await readOfflineDatasetChunk(client,actor,traversal,null,{...packing,memo:offlineRequestMemo(stamp)});
 if(chunk.businessDate!==stamp.businessDate)return refuse('day_moved');
 return {...encodeDeltaChunk({...chunk,patches:[...targeted,...chunk.patches],sourceVersion,delta:true,dayChange:{from,keep,reread},...publicCursor(current),nextCursor:chunk.nextCursor?wrapDeltaCursor(chunk.nextCursor,sourceVersion):null},request.need,{dates:true,inline:request.inlineValues}),schemaVersion:4};
 });
}
// R078 reconciliation (owner, 19 October 2026: twice a day). The client sends the digests of its stored bundle
// and that bundle's source version; the server walks the domain in this request (one snapshot, no round trips),
// applies the patches exactly as a client does and compares the digests key by key. Cached per actor, day and
// source version for 12 h. A version that moved never reports a mismatch.
// R196 (reconciliation headroom for Borrowers, by resuming instead of a bigger budget): a walk that reaches the budget
// (35 s, from 40 s) keeps its applied data and cursor in memory under the cache key (at most RECONCILE_RESUME_MAX
// entries, RECONCILE_RESUME_MS each, removed when taken) and answers `unavailable` with resumable:true; the client's next
// request with the same key (same actor, day and source version) continues from that cursor. The source version is
// checked at the start of every request and at the end, so an equal version at both ends means nothing changed in
// between. No new request field: an R195 server would answer 400 and the client would switch reconciliation off.
export const RECONCILE_BUDGET_MS=35*1000,RECONCILE_RESUME_MS=5*60*1000,RECONCILE_RESUME_MAX=2;
const RECONCILE_CACHE_MS=12*60*60*1000,reconcileCache=new Map(),reconcileResume=new Map();
/** Drops the kept places older than RECONCILE_RESUME_MS (or stamped ahead of now). */
function sweepReconcileResume(now=Date.now()){for(const [entry,value] of reconcileResume)if(now-value.at>=RECONCILE_RESUME_MS||now<value.at)reconcileResume.delete(entry)}
const sha256=text=>createHash('sha256').update(text).digest('hex');
async function readOfflineReconcile(client,actor,domain,request,stamp,budgetMs=RECONCILE_BUDGET_MS){
 const started=Date.now(),base={schemaVersion:3,domain,...stamp,reconcile:true,patches:[],values:{},complete:true,nextCursor:null};let resumed=false;
 const finish=(result,fields={})=>{log(result==='mismatch'?'WARNING':'INFO','offline_reconcile',{domain,result,keys:fields.keys??[],ms:Date.now()-started,...(fields.resumable?{resumable:true}:{}),...(resumed?{resumed:true}:{})});return {...base,result,...fields}};
 const sourceVersion=await readOfflineSourceVersion(client,actor,domain,stamp.businessDate);
 if(sourceVersion!==request.sourceVersion)return finish('stale',{sourceVersion});
 // The cache key carries the business date and the source version: a day change or any write starts a new walk.
 const key=JSON.stringify([domain,actor.issuer,actor.subject,actor.partnerId,stamp.businessDate,sourceVersion]),cached=reconcileCache.get(key);
 let server=cached&&Date.now()-cached.at<RECONCILE_CACHE_MS?cached.digests:null;
 if(server)reconcileResume.delete(key);
 if(!server){
  sweepReconcileResume();
  const kept=reconcileResume.get(key);reconcileResume.delete(key);resumed=!!kept;
  /** @type {Record<string,unknown>} */
  const data=kept?.data??{};let cursor=kept?.cursor??null;
  for(let chunks=0;;chunks++){
   // At least one chunk per request, so every continuation moves on.
   if(chunks>0&&Date.now()-started>budgetMs){while(reconcileResume.size>=RECONCILE_RESUME_MAX)reconcileResume.delete(reconcileResume.keys().next().value);reconcileResume.set(key,{data,cursor,at:Date.now()});return finish('unavailable',{resumable:true})}
   // R197: the chunks of one reconciliation request share the request memo (one snapshot).
   const chunk=await readOfflineDatasetChunk(client,actor,domain,cursor,{deterministicPages:offlineDeterministicPages[domain],memo:offlineRequestMemo(stamp)});
   for(const patch of chunk.patches)applyDatasetPatch(data,patch);
   if(chunk.complete)break;cursor=chunk.nextCursor;
  }
  if(await readOfflineSourceVersion(client,actor,domain,stamp.businessDate)!==sourceVersion)return finish('changed');
  server=await datasetDigests(data,sha256);
  for(const [entry,value] of reconcileCache)if(Date.now()-value.at>=RECONCILE_CACHE_MS)reconcileCache.delete(entry);
  while(reconcileCache.size>=64)reconcileCache.delete(reconcileCache.keys().next().value);
  reconcileCache.set(key,{at:Date.now(),digests:server});
 }
 const keys=digestDifferences(server,request.digests);
 return finish(keys.length||server.digest!==request.digests.digest?'mismatch':'match',{sourceVersion,keys,digest:server.digest});
}
/** R196: a request that tried a delta answers inside the client's 25 s request timer. A targeted delta may take
 * TARGETED_LIMITS.milliseconds (15 s); when it is refused, the walk chunk of the same request packs only until this
 * deadline (at least one page). */
export const DELTA_REQUEST_DEADLINE_MS=18000;
/** R196: the kept reconciliation places still held (tests). */
export const reconcilePlacesKept=()=>reconcileResume.size;
/** options.requestStartedAt (R196): when the request began to wait for its read lane (Date.now; the caller's lane wait);
 * the request clock of TARGETED_REQUEST_MS and DELTA_REQUEST_DEADLINE_MS starts there. Tests: reconcileBudgetMs and
 * walkBudget override RECONCILE_BUDGET_MS and WALK_PACK. */
export async function readOfflineDatasetDelta(client,actor,domain,input,options={}){
 if(!offlineSourceTables[domain])throw Error('invalid_request');
 // R196: expired reconciliation places go at every request, not only at the next reconciliation.
 sweepReconcileResume();
 const request=readDeltaRequest(input),cursor=readDeltaCursor(request.cursor),started=Number.isFinite(options.requestStartedAt)?Math.min(options.requestStartedAt,Date.now()):Date.now();
 // R196: one request clock. No targeted batch starts after targetedUntil; a delta not yet begun by then is refused as
 // targeted_time without a read, and the walk chunk below packs only until the request deadline (at least one page).
 const targetedUntil=started+TARGETED_REQUEST_MS,late=refuse=>{if(Date.now()<targetedUntil)return false;refuse('targeted_time');return true};
 const stamp=await readOfflineStamp(client);
 if(request.reconcile)return readOfflineReconcile(client,actor,domain,request,stamp,options.reconcileBudgetMs);
 // A continuing traversal: the domain's walk, or its day-change re-read.
 const traversal=cursor?deltaCursorTraversal(cursor):domain,day=traversal===domain?null:traversal===dayTraversal(domain,traversal.slice(domain.length+5))?{from:traversal.slice(domain.length+5)}:undefined;
 if(day===undefined)throw Error('invalid_request');
 // A delta (schemaVersion 4) answers in one request for a client declaring inlineValues, within the caps. R196: so
 // does a walk chunk (each chunk is computed once; before, the need request read the same pages a second time). A
 // client that does not declare inlineValues gets the manifest and the need path, as before.
 const encode=(chunk,need)=>encodeDeltaChunk(chunk,need,{dates:request.dates,inline:request.inlineValues}),encodeDelta=encode;
 // R196: how a walk chunk of this request is packed. An inline client without a need list: by budget (WALK_PACK), the
 // time part cut to what is left of the request deadline; `used` values and bytes already in the answer (a day
 // change's targeted rows) count against it, and when they leave no room under the inline caps the legacy page counts
 // apply. Any request with a need list: the legacy page counts, so the replayed manifest is the same.
 const walkOptions=(usedValues=0,usedBytes=0)=>{
  const pack={...WALK_PACK,...options.walkBudget};
  if(!request.inlineValues||request.need.length||usedValues>=pack.values||usedBytes>=pack.bytes)return {deterministicPages:offlineDeterministicPages[domain]};
  return {budget:{...pack,milliseconds:Math.max(0,Math.min(pack.milliseconds,DELTA_REQUEST_DEADLINE_MS-(Date.now()-started))),values:pack.values-usedValues,bytes:pack.bytes-usedBytes,hardValues:pack.hardValues-usedValues,hardBytes:pack.hardBytes-usedBytes}};
 };
 // R078: a check that starts a domain may ask for every domain's version (`versions`); the client
 // then skips the requests of the unchanged domains. Computed once, from the same snapshot.
 const versions=!cursor&&request.versions?await readOfflineSourceVersions(client,actor,stamp.businessDate):null,peers=versions?{versions}:{};
 const sourceVersion=cursor?.sourceVersion??versions?.[domain]??await readOfflineSourceVersion(client,actor,domain,stamp.businessDate);
 // The change-log position of this same snapshot: a client keeps the one of the request that starts its
 // bundle (a walk's first request, an unchanged check, a delta) and asks for changes since it (v4).
 const current=cursor?null:await readChangeCursor(client,stamp.businessDate),changes=publicCursor(current);
 if(!cursor&&!request.need.length&&request.sourceVersion===sourceVersion)return {schemaVersion:3,domain,...stamp,sourceVersion,unchanged:true,patches:[],values:{},complete:true,nextCursor:null,progress:{completed:1,total:1},...changes,...peers};
 // R154 hotfix: a bundle read under an earlier shape never takes a row delta or a day change; it walks below.
 const shapeCurrent=acceptsRowDelta(request.sourceVersion);
 // R195 diagnostics: why a delta the client asked for (since) was not answered, logged once per request just before
 // the walk chunk (INFO; the last attempt's reason). table is one of the fixed source table names only: never a row key
 // or any borrower data.
 const wantsRow=!!request.since&&request.rowDeltas&&(domain==='collection'||domain==='cash'),wantsRecords=!!request.since&&domain==='records',wantsDay=!!request.since&&request.dates&&request.since.businessDate<stamp.businessDate&&!!offlineDayKeys[domain];
 let refusal=!cursor&&(wantsRow||wantsRecords||wantsDay)?{kind:wantsDay?'day':wantsRow?'row':'records',reason:shapeCurrent?'log_unavailable':'shape'}:null;
 const refuseAs=kind=>(reason,table,sqlState)=>{refusal={kind,reason,...(typeof table==='string'&&allTables.has(table)?{table}:{}),...(sqlState?{sqlState}:{})};return null};
 if(!cursor&&request.since&&shapeCurrent&&request.rowDeltas&&(domain==='collection'||domain==='cash')&&current){
  const refuse=refuseAs('row'),value=late(refuse)?null:await guarded(client,()=>readRowDelta(client,actor,domain,request,stamp,current,refuse,targetedUntil),refuse);
  if(value)return {...encodeDelta({domain,generation:'v4:'+current.seq,startedAt:stamp.asOf,...stamp,sourceVersion,delta:true,patches:value.patches,scope:value.scope,complete:true,nextCursor:null,progress:{completed:1,total:1},...changes,...peers},request.need),schemaVersion:4};
 }
 if(!cursor&&request.since&&shapeCurrent&&domain==='records'&&current){
  const refuse=refuseAs('records'),patches=late(refuse)?null:await guarded(client,()=>readRecordsDelta(client,actor,request,stamp,current,refuse,targetedUntil),refuse);
  // The fingerprint of this snapshot travels with the delta, so the client stores the two together.
  if(patches)return {...encodeDelta({domain,generation:'v4:'+current.seq,startedAt:stamp.asOf,...stamp,sourceVersion,delta:true,patches,complete:true,nextCursor:null,progress:{completed:1,total:1},...changes,...peers},request.need),schemaVersion:4};
 }
 // A client that hydrates businessDate (dates) and holds a bundle of an earlier business date.
 if(!cursor&&request.since&&shapeCurrent&&request.dates&&current&&request.since.businessDate<stamp.businessDate&&offlineDayKeys[domain]){
  const refuse=refuseAs('day'),value=late(refuse)?null:await guarded(client,()=>readDayChange(client,actor,domain,request,stamp,current,sourceVersion,refuse,walkOptions,targetedUntil),refuse);
  if(value)return value;
 }
 if(refusal)log('INFO','offline_delta_refused',{domain,kind:refusal.kind,reason:refusal.reason,ms:Date.now()-started,...(refusal.table?{table:refusal.table}:{}),...(refusal.sqlState?{sqlState:refusal.sqlState}:{})});
 // Stable page counts make manifest/content replay deterministic while avoiding a separate HTTP
 // round trip for every small page; the byte and value budgets still apply between pages. R196: an inline client
 // without a need list gets a chunk packed by budget instead (walkOptions).
 const answer=async packing=>{
  const chunk={...await readOfflineDatasetChunk(client,actor,traversal,cursor?.inner??null,{...packing,memo:offlineRequestMemo(stamp)}),...(day?{dayChange:day}:{})};
  if(chunk.complete&&cursor&&await readOfflineSourceVersion(client,actor,domain,stamp.businessDate)!==sourceVersion){
   // R064: a client declaring acceptChanged keeps the walked ("torn") bundle with
   // no source version and rechecks; older clients still receive 409 and re-walk.
   if(!request.acceptChanged)throw Error('dataset_changed');
   return encode({...chunk,sourceVersion:null,changed:true,nextCursor:null},request.need);
  }
  return encode({...chunk,sourceVersion,...changes,...peers,nextCursor:chunk.nextCursor?wrapDeltaCursor(chunk.nextCursor,sourceVersion):null},request.need);
 };
 return packedAnswer(walkOptions(),{deterministicPages:offlineDeterministicPages[domain]},answer);
}
