import {bulkReadClient} from './offline-dataset.mjs';
import {readTraversalCursor,encodeTraversalCursor} from '../api/offline-dataset-cursor.mjs';
import {readBorrowerRecord,validBorrowerId} from './borrowers.mjs';
import {readPaymentLights} from './payment-lights.mjs';
import {readBcgCategories} from './bcg-category.mjs';
import {readClosingAmounts} from './closing-amount.mjs';
import {readProposedAccounts} from './proposed-account.mjs';
import {readIgAccounts,markAvatarVersions} from './ig-accounts.mjs';
import {readLoanRecord} from './loans.mjs';
import {readChargeRecord} from './charges.mjs';
import {readPaymentRecord} from './payments.mjs';
import {readExpenseRecord,readExpenseOptions} from './expenses.mjs';
import {readLoanRelated} from './loan-related.mjs';
import {readOwnerPaymentDraft} from '../payment-command/draft.mjs';
import {readRecordList} from './record-lists.mjs';
import {readDashboard} from './dashboard.mjs';
import {readCashOverview,readCashStatement} from './cash.mjs';
import {readPreferences} from './preferences.mjs';
import {readManagement} from './management.mjs';
import {readManagementFinancial} from './management-financial.mjs';
import {readManagementAssessments} from './management-assessments.mjs';
import {readManagementAnalytics,readAnalyticsOverview,readAnalyticsChart} from './management-analytics.mjs';
import {readManagementPosition} from './management-position.mjs';
import {readManagementOpenings} from './management-openings.mjs';
import {readCollection,decodeCollectionCursor,collectionCte,collectionCteFor,collectionQualitySql,projectCollectionCharge,GROUP_CHAT_COLUMNS,groupChatAllowedSql,projectGroupChat,groupChatRefreshAllowedSql,groupChatRefreshColumnsSql,projectGroupChatRefresh} from '../api/collection-read-contract.mjs';
import {lateChargeSchema} from '../lib/late-charge-schema.mjs';
import {projectUpcomingEvent,validUpcomingDate} from '../api/upcoming-read-contract.mjs';
import {readStandaloneUpcoming} from './upcoming.mjs';
import {loanColumns,projectLoan} from '../api/loan-read-contract.mjs';
import {codePointCompare} from '../lib/offline-dataset-digest.mjs';
import {log} from '../lib/log.mjs';

// R197 (owner, 2 December 2026: faster preparation of a walk, a targeted delta and the reconciliation walk, with
// byte-identical output). Pages keep their boundaries, state and patch sequence; only how a page's rows are fetched
// changes. One request is one REPEATABLE READ snapshot, so a read repeated or batched inside it returns the same rows.
// The request memo holds what several pages of one request share (the forecast's ordered rows, the list of cash
// account-days, statements read ahead). It is keyed by the request's stamp object: readOfflineStamp returns a new object
// on every call, a walk chunk reads its own stamp, and a caller that reads several chunks in one request (the
// reconciliation walk, the walk chunk after a refused delta, the day change) hands its memo to each (the `memo` option of
// readOfflineDatasetChunk). Nothing is kept between requests. The online single-row providers are not touched: they stay
// the reference (tests/integration/offline-walk-batch-lab.test.mjs compares every page with them).
const requestMemos=new WeakMap();
/** The memo of the request this stamp belongs to. */
export function offlineRequestMemo(stamp){let memo=requestMemos.get(stamp);if(!memo){memo=new Map();requestMemos.set(stamp,memo)}return memo}
/** Drift guard (tests/integration/offline-walk-batch-lab.test.mjs): a request marked as reference fetches every page
 * the way it was fetched before R197 (one parent after another, the forecast and the next account-day by a paged
 * statement), through the same row-to-patch code. The lab compares each page of both; nothing in the services sets it. */
export function markOfflineReference(stamp){offlineRequestMemo(stamp).set('reference',true);return stamp}
const referenceRequest=stamp=>requestMemos.get(stamp)?.get('reference')===true;
const memoized=(stamp,key,read)=>{const memo=offlineRequestMemo(stamp);if(!memo.has(key))memo.set(key,read());return memo.get(key)};
/** Reads ahead: read(batch,item) for every item at once through one bulk client (identical statements become one
 * round trip; rows keep their column order). take(index) gives that item's result, or throws its error, when the page
 * reaches it. That isolates an error raised in JavaScript (a provider's own check) to its item. It does not isolate a
 * database error: the items of one batch share one statement, so an error in any of them fails that statement for all
 * and aborts the transaction (25P02); the page then fails where, read one by one, it would have failed only when it
 * reached that parent (one request earlier at most; the walk fails either way). The batch also runs under the one
 * statement time limit (8 s) that a single parent's read had: 8 parents on a walk page, up to 24 first pages in a
 * targeted delta. */
function readAhead(c,items,read){
 const batch=bulkReadClient(c,{ordered:true}),settled=items.map(item=>read(batch,item).then(value=>({value}),error=>({error})));
 return async index=>{const outcome=await settled[index];if(outcome.error)throw outcome.error;return outcome.value};
}
/** The first index of a list ordered as PostgreSQL's COLLATE "C" (code points) whose key sorts after `after`. */
const firstAfter=(rows,after)=>{let low=0,high=rows.length;while(low<high){const middle=(low+high)>>1;if(after(rows[middle])>0)high=middle;else low=middle+1}return low};

const append=(key,value,path)=>({key,mode:'append',value,...(path?{path}:{})});
const replace=(key,value,path)=>({key,mode:'replace',value,...(path?{path}:{})});
const _merge=(key,value,path)=>({key,mode:'merge',value,...(path?{path}:{})});
const result=(patches,state=null)=>({patches,state});
const one=(key,read)=>async(c,a,stamp)=>result([replace(key,await read(c,a,stamp))]);
const text=value=>value===null||value===undefined?null:typeof value==='string'&&value.length<=8192?value:(()=>{throw Error('invalid_request')})();
const object=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))throw Error('invalid_request');return value};
const page=(key,read,path)=>async(c,a,stamp,state)=>{const value=await read(c,text(state),a,stamp);if(value.collectionError)throw Error(value.collectionError);return result([append(key,value.items,path)],value.nextCursor??null)};

// R064 Phase 1 packing: larger deterministic pages reduce HTTP round trips; the
// byte boundary between pages still bounds each response.
async function idRows(c,table,after,limit=64){if(after!==null&&after!==undefined&&!validBorrowerId(after))throw Error('invalid_request');return(await c.query(`SELECT "Row ID" id FROM public."${table}" WHERE ($1::text IS NULL OR "Row ID" COLLATE "C">$1 COLLATE "C") ORDER BY "Row ID" COLLATE "C" LIMIT $2`,[after??null,limit+1])).rows;}
/** R198 (owner, 2 December 2026: minimize the sync time; V157): the versions of a request's payments come from
 * pwa_payment_versions_v1 in one statement per batch of ids instead of pwa_payment_version_v2 once per payment (which
 * re-aggregated the borrower's loans, charges and repayments every time). Kept in the request memo.
 * - Absent or not executable (a database before V157, a deploy before its migration, a rollback): no provider; every
 *   version is read with the single function, as before.
 * - Guard: one id of every batch is also read with pwa_payment_version_v2. A difference is logged
 *   (offline_payment_version_mismatch, the id only) and the rest of the request reads every version singly.
 * - The reference request of the drift guard has no provider, so the lab compares batch with single on every page.
 * - A batch call that fails at run time (Chase on 813d6852: an error or a statement timeout inside the call) must not fail
 *   the request: the call and its guard run inside a savepoint; on any error the transaction goes back to it, one line
 *   is logged (offline_payment_version_batch_failed, the SQLSTATE only) and the request reads every version singly. The
 *   batch is then not tried again for PAYMENT_VERSIONS_PAUSE_MS on this instance, so a call that times out (8 s) does
 *   not cost every following request the same 8 s. The time already spent counts against the request: the chunk's pack
 *   budget is used up, so the request answers with the page it has (one page at least), inside the client's 25 s.
 * - The guard samples another position of the batch on every call (a counter), so over many requests every position
 *   is checked.
 * Returns id => version (undefined for an id it does not hold), or null. */
export const PAYMENT_VERSIONS_AHEAD=512,PAYMENT_VERSIONS_PAUSE_MS=5*60*1000;
/** Process state of the batch read: when it may be tried again, and the guard's turn (tests reset it). */
export const offlinePaymentVersions={pausedUntil:0,turn:0};
async function paymentVersions(c,stamp,ids,more=null){
 if(referenceRequest(stamp)||!ids.length)return null;
 const state=await memoized(stamp,'paymentVersions',async()=>({versions:new Map(),off:false,
  available:(await c.query(`SELECT CASE WHEN to_regprocedure('public.pwa_payment_versions_v1(text[])') IS NULL THEN false ELSE has_function_privilege(to_regprocedure('public.pwa_payment_versions_v1(text[])'),'EXECUTE') END AS available`)).rows[0]?.available===true}));
 if(!state.available||state.off||Date.now()<offlinePaymentVersions.pausedUntil)return null;
 if(ids.some(id=>!state.versions.has(id))){
  const wanted=[...new Set([...ids,...(more?await more():[])])].filter(id=>!state.versions.has(id));
  let rows,sample,single;
  await c.query('SAVEPOINT offline_payment_versions');
  try{
   rows=(await c.query('SELECT id,version FROM public.pwa_payment_versions_v1($1::text[])',[wanted])).rows;sample=rows.length?rows[offlinePaymentVersions.turn++%rows.length]:undefined;
   if(sample)single=(await c.query('SELECT public.pwa_payment_version_v2($1) version',[sample.id])).rows[0]?.version;
   await c.query('RELEASE SAVEPOINT offline_payment_versions');
  }catch(error){
   if(error?.message==='offline_read_cancelled')throw error;
   await c.query('ROLLBACK TO SAVEPOINT offline_payment_versions');await c.query('RELEASE SAVEPOINT offline_payment_versions');
   log('WARNING','offline_payment_version_batch_failed',{sqlState:typeof error?.code==='string'&&/^[0-9A-Z]{5}$/.test(error.code)?error.code:null});
   offlinePaymentVersions.pausedUntil=Date.now()+PAYMENT_VERSIONS_PAUSE_MS;state.off=true;state.versions.clear();return null;
  }
  if(sample&&single!==sample.version){log('WARNING','offline_payment_version_mismatch',{id:sample.id});state.off=true;state.versions.clear();return null}
  for(const row of rows)if(typeof row.version==='string')state.versions.set(row.id,row.version);
 }
 return id=>state.versions.get(id);
}
/** R199: the payment lights of every borrower, read once per request (one evaluation of the payment health view instead
 * of one per borrower) and handed to readBorrowerRecord; the reference request reads each borrower's own (the drift lab
 * compares both). undefined: the reader reads its own. */
const walkPaymentLights=(c,stamp)=>referenceRequest(stamp)?undefined:memoized(stamp,'paymentLights',()=>readPaymentLights(c));
/** R206: the BCG categories of every borrower, read once per request (one evaluation of the matrix view, behind its
 * failure fence) on the request's own client before any batch, and handed to every borrower read, the reference request's
 * too (a batch client cannot hold the fence's savepoint). null: the field is left out. */
const walkBcgCategories=(c,stamp)=>memoized(stamp,'bcgCategories',()=>readBcgCategories(c));
/** R208: the closing amounts of every borrower the same way (one grouped quote of all open loans, behind its fence). */
const walkClosingAmounts=(c,stamp)=>memoized(stamp,'closingAmounts',()=>readClosingAmounts(c));
/** R211: today's proposed payment accounts of every borrower the same way (one read of the day's rows, behind its fence). */
const walkProposedAccounts=(c,stamp)=>memoized(stamp,'proposedAccounts',()=>readProposedAccounts(c));
/** R226: the Instagram accounts of every borrower the same way (one read of the linked and pending rows, behind its fence). */
const walkIgAccounts=(c,stamp)=>memoized(stamp,'igAccounts',()=>readIgAccounts(c));
/** The options of one borrower read: the lights (unless the reader reads its own), the BCG categories, the closing
 * amounts, (R211) the proposed payment accounts and (R226) the Instagram accounts. */
const borrowerOptions=(lights,bcg,closing,proposal,accounts)=>({...(lights!==undefined?{paymentLights:lights}:{}),bcgCategory:bcg,closingAmount:closing,proposedAccount:proposal,igAccounts:accounts});
function details(key,table,read,limit=64){return async(c,_a,stamp,state)=>{
 const rows=await idRows(c,table,text(state),limit),batch=bulkReadClient(c);
 // R198: the versions of this page's payments and of the following pages this request may still pack (never more
 // than PAYMENT_VERSIONS_AHEAD ids), in one statement.
 const ahead=key==='payments'?Math.max(limit,Math.min(PAYMENT_VERSIONS_AHEAD,(offlineRequestMemo(stamp).get('pagesLeft')??1)*limit)):0;
 const version=key==='payments'?await paymentVersions(c,stamp,rows.slice(0,limit).map(row=>row.id),ahead>limit?async()=>(await idRows(c,table,text(state),ahead)).slice(0,ahead).map(row=>row.id):null):null;
 const lights=key==='borrowers'?await walkPaymentLights(c,stamp):undefined,bcg=key==='borrowers'?await walkBcgCategories(c,stamp):undefined,closing=key==='borrowers'?await walkClosingAmounts(c,stamp):undefined,proposal=key==='borrowers'?await walkProposedAccounts(c,stamp):undefined,accounts=key==='borrowers'?await walkIgAccounts(c,stamp):undefined;
 const values=await Promise.all(rows.slice(0,limit).map(row=>version?read(batch,row.id,{version}):key==='borrowers'?read(batch,row.id,false,borrowerOptions(lights,bcg,closing,proposal,accounts)):read(batch,row.id)));
 // Orphaned legacy records may be absent from the owning joined detail read.
 // Retain its unavailable result without poisoning unrelated source records.
 const items=values.filter(Boolean).map(item=>({...item,...stamp,...(key==='payments'?{receiptReference:item.receiptReference?'attached':null}:{})}));
 return result([append(key,items)],rows.length>limit?rows[limit-1].id:null);
 }}
/** Up to `perPage` parents, each with one existing API page, per request; never
 * drain a relation. A parent whose page continues keeps the page to itself.
 * ahead (R197): the first pages of the page's parents are read at once (readAhead) and emitted in the same order with
 * the same stop-on-continuation rule; a continuing parent (state.current) is read alone, as before. */
function parents(table,read,perPage=8,{ahead=false}={}){return async(c,a,stamp,input)=>{
 let state=input??{after:null,current:null,cursor:null};if(!state||typeof state!=='object'||Array.isArray(state)||Object.keys(state).some(key=>!['after','current','cursor'].includes(key)))throw Error('invalid_request');
 if(state.current!==null&&!validBorrowerId(state.current))throw Error('invalid_request');
 const patches=[];let count=0;
 while(count<perPage){
  const ids=state.current?[state.current]:(await idRows(c,table,text(state.after),perPage-count)).slice(0,perPage-count).map(row=>row.id);
  if(!ids.length)return result(patches);
  const first=ahead&&!referenceRequest(stamp)&&!state.current&&state.cursor===null?readAhead(c,ids,(batch,id)=>read(batch,id,null,a,stamp)):null;
  for(const [index,id] of ids.entries()){
   const value=first?await first(index):await read(c,id,text(state.cursor),a,stamp);patches.push(...value.patches);count++;
   if(value.cursor)return result(patches,{after:state.after,current:id,cursor:value.cursor});
   state={after:id,current:null,cursor:null};
  }
 }
 return result(patches,state);
 }}
const relation=kind=>parents('Loans',async(c,id,cursor)=>{const value=await readLoanRelated(c,id,kind,{limit:100,cursor});return {patches:[append('loanRelated',value?.items??[],[id,kind])],cursor:value?.nextCursor}},8,{ahead:true});
const draft=scope=>parents('Borrowers',async(c,id,cursor,_a,_stamp)=>{
 let value;try{value=await readOwnerPaymentDraft(c,id,{scope,limit:100,cursor})}catch(error){if(error.message!=='Draft unavailable')throw error;value={draftError:'source_unavailable',status:503}}
 if(value.draftError)return {patches:[replace('paymentDrafts',value,[id,scope])]};
 const {charges,nextCursor,...metadata}=value;
 return {patches:[...(cursor?[]:[replace('paymentDrafts',{...metadata,charges:[],nextCursor:null},[id,scope])]),append('paymentDrafts',charges,[id,scope,'charges'])],cursor:nextCursor};
},8,{ahead:true});

const borrowerListColumns=`"Row ID" id,"Borrower Name" name,coalesce("Borrower Name",'')||' - '||coalesce("Description",'') AS "borrowerDisplayName","Description" description,"Total Interest Earned"::text AS "totalProfitEarned","Creation Date"::text AS "createdDate","Has Active Loan" AS "hasActiveLoan","Total Outstanding Principal"::text AS "outstandingPrincipal","Borrower Note" note`;
const paymentMonthGroups=filter=>`SELECT "Ref Borrower" AS "borrowerId",to_char("Payment Date",'YYYY-MM') AS month,sum("Amount Received")::numeric::text AS "amountReceived",count(*)::integer AS count FROM public."Payments"${filter} GROUP BY "Ref Borrower",to_char("Payment Date",'YYYY-MM')`;
const paymentHistorySelect=`SELECT p."Ref Borrower" AS "borrowerId",(SELECT j.request_id::text FROM public.pwa_payment_commands j WHERE j.payment_id=p."Row ID" AND j.actor_issuer=$1 AND j.actor_subject=$2 AND j.actor_partner_id=$3 LIMIT 1) AS "requestId",p."Row ID" id,p."Status" status,p."Payment Date"::text AS "paymentDate",p."Amount Received"::numeric::text AS "amountReceived",p."Posted Amount"::text AS "postedAmount",p."Notes" notes,CASE WHEN nullif(btrim(p."Uploaded Receipt"),'') IS NULL THEN NULL ELSE 'attached' END AS "receiptReference",p."Uploaded Receipt At"::text AS "receiptAt",a."Account Label" AS "accountLabel" FROM public."Payments" p LEFT JOIN public."Cash Accounts" a ON a."Row ID"=p."Ref Received By Cash Account"`;
const recordPhases=[
 details('borrowers','Borrowers',readBorrowerRecord),details('loans','Loans',readLoanRecord),details('charges','Charges',readChargeRecord),details('payments','Payments',readPaymentRecord,32),details('expenses','Business Expenses',readExpenseRecord),
 async(c,_a,_stamp,state)=>{const rows=(await c.query(`SELECT ${borrowerListColumns} FROM public."Borrowers" WHERE "Hidden Flag" IS NOT TRUE AND ($1::text IS NULL OR "Row ID" COLLATE "C">$1 COLLATE "C") ORDER BY "Row ID" COLLATE "C" LIMIT 129`,[text(state)])).rows;return result([append('borrowerList',await markAvatarVersions(c,rows.slice(0,128)))],rows.length>128?rows[127].id:null)},
 async(c,_a,_stamp,state)=>{const rows=(await c.query(`SELECT ${loanColumns} FROM public."Loans" l JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers" WHERE b."Hidden Flag" IS NOT TRUE AND ($1::text IS NULL OR l."Row ID" COLLATE "C">$1 COLLATE "C") ORDER BY l."Row ID" COLLATE "C" LIMIT 129`,[text(state)])).rows;return result([append('borrowerLoans',rows.slice(0,128).map(row=>projectLoan(row,row.borrowerId)))],rows.length>128?rows[127].id:null)},
 page('loanList',(c,cursor)=>readRecordList(c,'loans',{limit:100,cursor})),relation('charges'),relation('payments'),draft('due'),draft('future'),draft('all'),
 async(c,_a,_stamp,state)=>{const after=state??{borrower:'',month:''};if(typeof after.borrower!=='string'||typeof after.month!=='string')throw Error('invalid_request');const rows=(await c.query(`WITH groups AS (${paymentMonthGroups('')}) SELECT * FROM groups WHERE ($3::boolean OR (coalesce("borrowerId",'') COLLATE "C",coalesce(month,'') COLLATE "C")>($1 COLLATE "C",$2 COLLATE "C")) ORDER BY coalesce("borrowerId",'') COLLATE "C",coalesce(month,'') COLLATE "C" LIMIT 129`,[after.borrower,after.month,state===null])).rows;return result([append('paymentMonths',rows.slice(0,128))],rows.length>128?{borrower:rows[127].borrowerId??'',month:rows[127].month??''}:null)},
 async(c,a,_stamp,state)=>{const rows=(await c.query(`${paymentHistorySelect} WHERE ($4::text IS NULL OR p."Row ID" COLLATE "C">$4 COLLATE "C") ORDER BY p."Row ID" COLLATE "C" LIMIT 129`,[a.issuer,a.subject,a.partnerId,text(state)])).rows;return result([append('paymentHistory',rows.slice(0,128))],rows.length>128?rows[127].id:null)},
 async(c,_a,stamp)=>{const accounts=(await c.query(`SELECT a."Row ID" id,a."Account Label" label,a."Default Account" AS "isDefault",a."Ref Cash Holder" AS "holderId",a."Active" active,h."Active" AS "holderActive" FROM public."Cash Accounts" a JOIN public."Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Active" IS TRUE AND h."Active" IS TRUE ORDER BY a."Sort Order",a."Row ID" COLLATE "C"`)).rows;return result([replace('borrowerOptions',{referrers:[],accounts:accounts.map(({id,label})=>({id,label}))}),replace('loanOptions',{accounts:accounts.filter(row=>row.holderId==='ch:lisa'),businessDate:stamp.businessDate})])},
 async(c,_a,_stamp,state)=>{const rows=(await c.query(`SELECT "Row ID" id,"Borrower Name" label,"Description" description FROM public."Borrowers" WHERE ($1::text IS NULL OR "Row ID" COLLATE "C">$1 COLLATE "C") ORDER BY "Row ID" COLLATE "C" LIMIT 129`,[text(state)])).rows;return result([append('borrowerOptions',rows.slice(0,128),['referrers'])],rows.length>128?rows[127].id:null)},
 one('expenseOptions',readExpenseOptions),one('dashboard',readDashboard)
];

async function upcomingDetail(c,_a,stamp,state){
 // The provider simulates schedules in a materialized CTE. Scan it once per
 // event page, rather than once for every borrower/date in the summary.
 const rows=(await c.query(`SELECT e."Row ID" id,e."Ref Borrower" AS "borrowerId",e."Due Date"::text AS "dueDate",e."Ref Loan" AS "loanId",l."Loan Date"::text AS "loanDate",l."Loan Type" AS "loanType",l."Principal Amount"::numeric::text AS "loanPrincipal",e."Principal Remaining"::text AS principal,e."Interest Remaining"::text AS interest,e."Amount Remaining"::text AS amount,e."Basis" AS basis FROM public.oltp_upcoming_charge_events_v1 e JOIN public."Loans" l ON l."Row ID"=e."Ref Loan" AND l."Ref Borrowers"=e."Ref Borrower" WHERE e."As Of Date"=$1::date AND e."Due Date">$1::date AND e."Due Date"<=$1::date+7 AND ($2::text IS NULL OR e."Row ID" COLLATE "C">$2 COLLATE "C") ORDER BY e."Row ID" COLLATE "C" LIMIT 129`,[stamp.businessDate,text(state)])).rows;
 const groups=new Map();for(const {borrowerId,dueDate,...item} of rows.slice(0,128)){
  if(!['Recorded','Recorded settlement','Recorded - review status','Projected'].includes(item.basis)||![item.principal,item.interest,item.amount].every(value=>value===null||typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value)))throw Error('source_unavailable');
  const key=JSON.stringify([borrowerId,dueDate]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);
 }
 return result([...groups].map(([key,items])=>append('upcomingDetailsByKey',items,[key,'items'])),rows.length>128?rows[127].id:null);
}
// Materialize each existing authoritative provider once per page. Calling the
// borrower reader repeatedly makes its correlated views simulate all loans for
// every borrower, despite the final result being restricted to one borrower.
// R175: ids ($ids, text[] or NULL) restricts the forecast to the targeted borrowers; since V151 the filter reaches "Loans".
// forecast_dates sums forecast_events by borrower and due date, with oltp_upcoming_charge_summary_v2's id, date and total
// (every event of a date shares its rank, so a date of rank 1 to 5 carries all its events): the summary view would
// simulate the forecast a second time.
const borrowerUpcomingCte=ids=>`${collectionCte}, forecast_events AS MATERIALIZED (
 SELECT * FROM public.oltp_upcoming_charge_events_v1 WHERE "As Of Date"=$1::date AND "Borrower Due Date Rank" BETWEEN 1 AND 5 AND "Due Date">$1::date AND "Due Date"<=LEAST(($1::date+interval '3 months')::date,$1::date+93) AND (${ids}::text[] IS NULL OR "Ref Borrower"=ANY(${ids}::text[]))
), forecast_coverage AS MATERIALIZED (SELECT * FROM public.oltp_upcoming_charge_coverage_v1), forecast_dates AS MATERIALIZED (
 SELECT e."Ref Borrower" AS "borrowerId",'ufs1:'||length(e."Ref Borrower")||':'||e."Ref Borrower"||':'||to_char(e."Due Date",'YYYY-MM-DD') AS id,e."Due Date"::text AS "dueDate",sum(e."Amount Remaining")::text AS "totalCharge" FROM forecast_events e GROUP BY e."Ref Borrower",e."Due Date"
), upcoming_context AS MATERIALIZED (
 SELECT parent_b."Row ID" id,parent_b."Hidden Flag" IS NOT TRUE AS directory,EXISTS(SELECT 1 FROM summaries WHERE summaries.id=parent_b."Row ID") AS collection,
 cov."As Of Date"::text AS "sourceDate",cov."Horizon End"::text AS "horizonEnd",cov."Review Loans" AS "reviewLoans",LEAST(($1::date+interval '3 months')::date,$1::date+93)::text AS "expectedHorizonEnd",
 (${collectionQualitySql.replaceAll('$1','parent_b."Row ID"')}) OR EXISTS(SELECT 1 FROM forecast_events e WHERE e."Ref Borrower"=parent_b."Row ID" AND (e."Basis" IS NULL OR e."Basis" NOT IN ('Recorded','Recorded settlement','Recorded - review status','Projected') OR NOT EXISTS(SELECT 1 FROM public."Loans" l WHERE l."Row ID"=e."Ref Loan" AND l."Ref Borrowers"=parent_b."Row ID"))) AS invalid,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'dueDate',d."dueDate",'totalCharge',d."totalCharge") ORDER BY d."dueDate") FROM forecast_dates d WHERE d."borrowerId"=parent_b."Row ID"),'[]'::jsonb) AS dates
 FROM public."Borrowers" parent_b LEFT JOIN forecast_coverage cov ON cov."Ref Borrower"=parent_b."Row ID" WHERE parent_b."Hidden Flag" IS NOT TRUE OR EXISTS(SELECT 1 FROM summaries WHERE summaries.id=parent_b."Row ID")
)`;
const upcomingContextError=(row,stamp)=>row.invalid||!validUpcomingDate(row.sourceDate)||!validUpcomingDate(row.horizonEnd)||row.horizonEnd!==row.expectedHorizonEnd||!Number.isInteger(row.reviewLoans)||row.reviewLoans<0||!Array.isArray(row.dates)||row.dates.length>5?'source_unavailable':row.sourceDate!==stamp.businessDate?'business_date_changed':null;
/** The events read of the borrower forecast (its SELECT and joins), shared by the paged, the targeted and the whole read. */
const upcomingEventsSelect=late=>`SELECT ctx.*,e."Row ID" AS "eventId",e."Ref Loan" AS "loanId",e."Due Date"::text AS "dueDate",e."Principal Remaining"::text AS "principalRemaining",e."Interest Remaining"::text AS "interestRemaining",e."Amount Remaining"::text AS "amountRemaining",${late?'e."Late Charge Remaining"':'0::numeric'}::text AS "lateChargeRemaining",e."Basis" AS basis,b."Borrower Name" AS name,b."Description" AS description,l."Principal Amount"::numeric::text AS principal,l."Loan Date"::text AS "loanDate",l."Original Daily Interest Rate"::text AS rate FROM forecast_events e JOIN upcoming_context ctx ON ctx.id=e."Ref Borrower" JOIN public."Loans" l ON l."Row ID"=e."Ref Loan" AND l."Ref Borrowers"=ctx.id JOIN public."Borrowers" b ON b."Row ID"=ctx.id`;
/** R198 (Forge on DEV: the two forecast statements of a walk each ran the same borrowerUpcomingCte preamble, about 0.8 s
 * each): when the walk reads every borrower (ids null), the metadata rows and the event rows come from one statement, so
 * the forecast is simulated once per request. Same CTE, same columns and expressions, each list in the order of its own
 * statement (the aggregate orders by the same keys); rows travel through row_to_json, which keeps the column order, and
 * every column is text, boolean, integer or jsonb (the drift lab compares each page with the two former statements and
 * the column types with the driver's). The targeted read (ids) keeps its two statements: it relies on the predicate
 * reaching the forecast. */
const upcomingWhole=(c,stamp)=>memoized(stamp,'upcomingWhole',async()=>{
 const row=(await c.query(`${borrowerUpcomingCte('$3')}, whole_metadata AS (SELECT * FROM upcoming_context), whole_events AS (${upcomingEventsSelect(await lateChargeSchema(c))})
 SELECT (SELECT coalesce(json_agg(row_to_json(m) ORDER BY m.id COLLATE "C"),'[]'::json) FROM whole_metadata m) AS metadata,(SELECT coalesce(json_agg(row_to_json(v) ORDER BY v."loanId" COLLATE "C",v."eventId" COLLATE "C"),'[]'::json) FROM whole_events v) AS events`,[stamp.businessDate,null,null])).rows[0];
 return {metadata:row.metadata,events:row.events};
});
/** ids (R078 row delta): only these borrowers' entries, in the walk's order. */
const borrowerUpcomingMetadata=(ids=null)=>async function borrowerUpcomingMetadata(c,_a,stamp,state){
 // R197: the whole ordered result is read once per request (the forecast is simulated once, not once per page) and a
 // page is its slice after the state; the order is PostgreSQL's, only the "after" comparison is made here.
 const after=text(state),sql=`${borrowerUpcomingCte('$4')} SELECT * FROM upcoming_context WHERE ($3::text IS NULL OR id COLLATE "C">$3 COLLATE "C") AND ($4::text[] IS NULL OR id=ANY($4::text[])) ORDER BY id COLLATE "C"`,patches=[];let rows;
 if(referenceRequest(stamp))rows=(await c.query(sql+' LIMIT 129',[stamp.businessDate,null,after,ids])).rows;
 else{const all=ids===null?(await upcomingWhole(c,stamp)).metadata:await memoized(stamp,'upcomingMetadata:'+JSON.stringify(ids),async()=>(await c.query(sql,[stamp.businessDate,null,null,ids])).rows),start=after===null?0:firstAfter(all,row=>codePointCompare(row.id,after));rows=all.slice(start,start+129).map(row=>structuredClone(row))}
 for(const row of rows.slice(0,128))for(const scope of ['borrower','collection'])if(row[scope==='borrower'?'directory':'collection']){
  const error=upcomingContextError(row,stamp),context={...stamp,timezone:'Asia/Bangkok',horizonEnd:row.horizonEnd,reviewRequired:row.reviewLoans>0};
  if(!error&&row.dates.some(date=>!validBorrowerId(date.id)||!validUpcomingDate(date.dueDate)||date.dueDate<=stamp.businessDate||date.dueDate>row.horizonEnd||(date.totalCharge!==null&&(typeof date.totalCharge!=='string'||! /^-?\d+(?:\.\d+)?$/.test(date.totalCharge)))))throw Error('source_unavailable');
  patches.push(replace('borrowerUpcomingByKey',error?{borrowerId:row.id,scope,error}:{borrowerId:row.id,scope,...context,items:row.dates,previews:row.dates.map(date=>({ok:true,source:'dev',...context,dueDate:date.dueDate,totalCharge:date.totalCharge,items:[],nextCursor:null}))},[JSON.stringify([scope,row.id])]));
 }
 return result(patches,rows.length>128?rows[127].id:null);
};
const borrowerUpcomingEvents=(ids=null)=>async function borrowerUpcomingEvents(c,_a,stamp,state){
 const after=state??{loanId:null,id:null};if(state){object(state,['loanId','id']);if(!validBorrowerId(state.loanId)||!validBorrowerId(state.id))throw Error('invalid_request')}
 const sql=`${borrowerUpcomingCte('$5')} ${upcomingEventsSelect(await lateChargeSchema(c))} WHERE ($3::text IS NULL OR (e."Ref Loan" COLLATE "C",e."Row ID" COLLATE "C")>($3 COLLATE "C",$4 COLLATE "C")) AND ($5::text[] IS NULL OR ctx.id=ANY($5::text[])) ORDER BY e."Ref Loan" COLLATE "C",e."Row ID" COLLATE "C"`,groups=new Map();let rows;
 if(referenceRequest(stamp))rows=(await c.query(sql+' LIMIT 129',[stamp.businessDate,null,after.loanId,after.id,ids])).rows;
 else{const all=ids===null?(await upcomingWhole(c,stamp)).events:await memoized(stamp,'upcomingEvents:'+JSON.stringify(ids),async()=>(await c.query(sql,[stamp.businessDate,null,null,null,ids])).rows),start=after.loanId===null?0:firstAfter(all,row=>codePointCompare(row.loanId,after.loanId)||codePointCompare(row.eventId,after.id));rows=all.slice(start,start+129).map(row=>structuredClone(row))}
 for(const row of rows.slice(0,128)){if(upcomingContextError(row,stamp))continue;const index=row.dates.findIndex(date=>date.dueDate===row.dueDate);if(index<0)throw Error('source_unavailable');const item=projectUpcomingEvent({...row,id:row.eventId});for(const scope of ['borrower','collection'])if(row[scope==='borrower'?'directory':'collection']){const key=JSON.stringify([scope,row.id]),groupKey=JSON.stringify([key,index]);if(!groups.has(groupKey))groups.set(groupKey,{key,index,items:[]});groups.get(groupKey).items.push(item)}}
 return result([...groups.values()].map(({key,index,items})=>append('borrowerUpcomingByKey',items,[key,'previews',String(index),'items'])),rows.length>128?{loanId:rows[127].loanId,id:rows[127].eventId}:null);
};
// The collection's charge and receipt reads, shared by the walk and the R078 row delta (same columns and order).
const chargeColumns=`borrower_id,id,loan_id,payment_status,borrower_name,borrower_description,principal_amount,loan_date,original_rate,charge_date::text AS charge_date,payment_date::text AS payment_date,amount_remaining::text AS amount_remaining,total_paid::text AS total_paid,received_today::text AS received_today,late_charge_due::text AS late_charge_due,late_charge_remaining::text AS late_charge_remaining`;
// R118 (V132): the charge rows' CTE with the late columns when they exist (0 before V132).
const chargeCte=async client=>collectionCteFor(await lateChargeSchema(client));
const projectCharge=row=>({borrowerId:row.borrower_id,...projectCollectionCharge(row)});
const receiptSql=where=>`${collectionCte} SELECT p."Row ID" id,p."Ref Borrower" AS "borrowerId",p."Payment Date"::text AS "paymentDate",p."Amount Received"::numeric::text amount,(nullif(btrim(p."Uploaded Receipt"),'') IS NOT NULL) AS "manualReceiptPresent",(nullif(btrim(p."Receipt Image"),'') IS NOT NULL) AS "agentReceiptPresent",(CASE WHEN nullif(btrim(p."Uploaded Receipt"),'') IS NOT NULL THEN p."Uploaded Receipt At" ELSE p."Receipt Received At" END)::text AS "receiptAt",array_agg(DISTINCT e.id) AS "chargeIds" FROM public."Payments" p JOIN public."Payment Allocations" a ON a."Ref Payment"=p."Row ID" JOIN eligible e ON e.id=a."Ref Charge" AND e.borrower_id=p."Ref Borrower" WHERE p."Status"='Posted' AND a."Allocated Amount"::numeric>0 AND ${where} GROUP BY p."Row ID" ORDER BY p."Row ID" COLLATE "C"`;
// R146 (V146): the group chat summaries as rows {borrowerId, ...groupChat}, ordered by borrower; the detail read of the
// offline bundle takes the borrower's row. A database before V146 or a caller without the grant gives no rows; a row that
// is not the V146 shape is left out (display only), as the online read answers null for it.
// R158: the rows no longer carry the group links; the collection items do (readCollection markGroupLinks), so the offline
// detail's borrower (an item) has them with or without a summary.
const groupChatColumns=GROUP_CHAT_COLUMNS.map(name=>'g.'+name).join(',');
const groupChatAllowed=async client=>(await client.query(groupChatAllowedSql)).rows[0]?.allowed===true;
export function projectGroupChatRows(rows){
 return rows.map(row=>{const value=projectGroupChat(row);return value?{borrowerId:row.borrower_id,...value}:null}).filter(Boolean);
}
async function groupChatByBorrower(c,_a,_stamp,state){
 if(!await groupChatAllowed(c))return result([append('groupChatByBorrower',[])]);
 const rows=(await c.query(`SELECT ${groupChatColumns} FROM public.pwa_group_chat_summaries g WHERE ($1::text IS NULL OR g.borrower_id COLLATE "C">$1 COLLATE "C") ORDER BY g.borrower_id COLLATE "C" LIMIT 129`,[text(state)])).rows;
 return result([append('groupChatByBorrower',projectGroupChatRows(rows.slice(0,128)))],rows.length>128?rows[127].borrower_id:null);
}
// R165 (V150): the borrowers' refresh requests as rows {borrowerId, requestedAt, completedAt, outcome}, ordered by
// borrower; the offline detail takes the borrower's row as groupChatRefresh. Without V150 or the reader grant: no rows.
const groupChatRefreshAllowed=async client=>(await client.query(groupChatRefreshAllowedSql)).rows[0]?.allowed===true;
export function projectGroupChatRefreshRows(rows){
 return rows.map(row=>{const value=projectGroupChatRefresh(row);return value?{borrowerId:row.borrower_id,...value}:null}).filter(Boolean);
}
async function groupChatRefreshByBorrower(c,_a,_stamp,state){
 if(!await groupChatRefreshAllowed(c))return result([append('groupChatRefreshByBorrower',[])]);
 const rows=(await c.query(`SELECT ${groupChatRefreshColumnsSql} FROM public.pwa_group_chat_refresh_requests r WHERE ($1::text IS NULL OR r.borrower_id COLLATE "C">$1 COLLATE "C") ORDER BY r.borrower_id COLLATE "C" LIMIT 129`,[text(state)])).rows;
 return result([append('groupChatRefreshByBorrower',projectGroupChatRefreshRows(rows.slice(0,128)))],rows.length>128?rows[127].borrower_id:null);
}
// R183: the board cursor a walk carries in its traversal state. One written before a release that changed the cursor (v5,
// before the overdue group sorted by days) no longer decodes: the walk answers dataset_changed (409), which the app
// takes as "start this domain again", instead of an error it would repeat until the day changes. Only that refusal is
// translated; every other failure of the read stays what it is.
const heldCollectionCursor=cursor=>{try{return decodeCollectionCursor(cursor,'collection')}catch(error){if(error?.message==='Invalid cursor')throw Error('dataset_changed');throw error}};
const collectionPhases=[
 // R149: the bundle is per actor, so each item carries that user's chatSeenAt (V147).
 page('items',(c,cursor,a)=>readCollection(c,{limit:100,after:heldCollectionCursor(cursor),partnerId:a?.partnerId})),
 async(c,_a,stamp,state)=>{const rows=(await c.query(`${await chargeCte(c)} SELECT ${chargeColumns} FROM eligible WHERE ($3::text IS NULL OR id COLLATE "C">$3 COLLATE "C") ORDER BY id COLLATE "C" LIMIT 129`,[stamp.businessDate,null,text(state)])).rows;return result([append('charges',rows.slice(0,128).map(projectCharge))],rows.length>128?rows[127].id:null)},
 async(c,_a,_stamp,state)=>{const value=await readStandaloneUpcoming(c,{limit:100,cursor:text(state)}),{items,nextCursor,...metadata}=value;const {dateTotals,...context}=metadata;return result([...(state?[]:[replace('upcoming',{...metadata,items:[],nextCursor:null})]),append('upcoming',items,['items']),...items.map(row=>replace('upcomingDetailsByKey',{...context,borrowerId:row.borrowerId,borrowerLabel:row.label,dueDate:row.dueDate,totalCharge:row.totalCharge,items:[],nextCursor:null},[JSON.stringify([row.borrowerId,row.dueDate])]))],nextCursor)},
 upcomingDetail,borrowerUpcomingMetadata(),borrowerUpcomingEvents(),
 async(c,_a,stamp,state)=>{const rows=(await c.query(`${receiptSql('($3::text IS NULL OR p."Row ID" COLLATE "C">$3 COLLATE "C")')} LIMIT 129`,[stamp.businessDate,null,text(state)])).rows;return result([append('receipts',rows.slice(0,128))],rows.length>128?rows[127].id:null)},
 groupChatByBorrower,
 groupChatRefreshByBorrower
];

/** from (R078 day change): only account-days on or after this date. */
const statementDaysSql=from=>`SELECT "Ref Cash Account" AS "accountId","Statement Date"::text AS date FROM public."Cash Account Daily Summary Recent"${from?' WHERE "Statement Date">=$1::date':''} ORDER BY "Ref Cash Account" COLLATE "C","Statement Date"`;
/** R197: how many first pages of the following account-days are read ahead with the one asked for (the page count of a
 * cash chunk by page counts), and never more than the pages the request may still pack. */
const STATEMENTS_AHEAD=16;
const statementFrom=from=>async function statement(c,_a,stamp,input){
 const state=object(input??{afterAccount:null,afterDate:null,current:null,cursor:null},['afterAccount','afterDate','current','cursor']);let current=state.current;
 if((state.afterAccount!==null&&!validBorrowerId(state.afterAccount))||(state.afterDate!==null&&!validUpcomingDate(state.afterDate))||(current&&(!validBorrowerId(current.accountId)||!validUpcomingDate(current.date))))throw Error('invalid_request');
 // R197: the ordered list of account-days is read once per request; the next one after the state is found here (the
 // row comparison of the former LIMIT 1 statement: account by code point, then date; a null date compares as unknown).
 // Its first page is read ahead together with those of the following account-days; a page that continues, or an
 // account-day named by the state, is read alone as before.
 let value;
 if(!current&&referenceRequest(stamp)){current=(await c.query(`SELECT "Ref Cash Account" AS "accountId","Statement Date"::text AS date FROM public."Cash Account Daily Summary Recent" WHERE ($1::text IS NULL OR ("Ref Cash Account" COLLATE "C","Statement Date")>($1 COLLATE "C",$2::date))${from?' AND "Statement Date">=$3::date':''} ORDER BY "Ref Cash Account" COLLATE "C","Statement Date" LIMIT 1`,[text(state.afterAccount),text(state.afterDate),...(from?[from]:[])])).rows[0];if(!current)return result([])}
 if(!current){
  const afterAccount=text(state.afterAccount),afterDate=text(state.afterDate),days=await memoized(stamp,'statementDays:'+(from??''),async()=>(await c.query(statementDaysSql(from),from?[from]:[])).rows);
  const at=afterAccount===null?0:firstAfter(days,row=>codePointCompare(row.accountId,afterAccount)||(afterDate===null?-1:row.date>afterDate?1:-1));
  if(at>=days.length)return result([]);
  current={accountId:days[at].accountId,date:days[at].date};
  if(state.cursor===null){
   const ahead=await memoized(stamp,'statementsAhead:'+(from??''),async()=>new Map()),key=JSON.stringify([current.accountId,current.date]);
   if(!ahead.has(key)){const batch=bulkReadClient(c,{ordered:true});for(const row of days.slice(at,at+Math.max(1,Math.min(STATEMENTS_AHEAD,offlineRequestMemo(stamp).get('pagesLeft')??STATEMENTS_AHEAD)))){const name=JSON.stringify([row.accountId,row.date]);if(!ahead.has(name))ahead.set(name,readCashStatement(batch,{accountId:row.accountId,date:row.date,limit:100,cursor:null}).then(read=>({read}),error=>({error})))}}
   const outcome=await ahead.get(key);if(outcome.error)throw outcome.error;value=structuredClone(outcome.read);
  }
 }
 value??=await readCashStatement(c,{...current,limit:100,cursor:text(state.cursor)});
 const key=JSON.stringify([current.accountId,current.date]),{items,nextCursor,...metadata}=value;
 const patches=[...(state.cursor?[]:[replace('statementsByKey',{...metadata,items:[],nextCursor:null},[key])]),append('statementsByKey',items,[key,'items'])];
 return result(patches,nextCursor?{...state,current,cursor:nextCursor}:{afterAccount:current.accountId,afterDate:current.date,current:null,cursor:null});
};
const statement=statementFrom(null);
const cashPhases=[one('overview',readCashOverview),one('preferences',readPreferences),statement];
const managementKinds=['cash-accounts','cash-holders','partners','contributions','settlements','cash-movements','assessments','analytics-validation'];
const managementPhases=managementKinds.map(kind=>async(c,_a,_stamp,state)=>{
 const options={limit:kind==='partners'?16:100,cursor:text(state)},value=kind==='assessments'?await readManagementAssessments(c,options):kind==='analytics-validation'?await readManagementAnalytics(c,options):['contributions','settlements','cash-movements'].includes(kind)?await readManagementFinancial(c,kind,options):await readManagement(c,kind,options);
 const batch=bulkReadClient(c),items=kind==='partners'?await Promise.all(value.items.map(async row=>(await readManagement(batch,kind,{id:row.id})).item)):value.items;
 return result([append('sections',items,[kind])],value.nextCursor);
});
managementPhases.push(parents('Cash Accounts',async(c,id)=>({patches:[append('openings',[(await readManagementOpenings(c,{id})).item].filter(Boolean))]})),one('position',readManagementPosition),one('analyticsOverview',readAnalyticsOverview));
for(const metric of ['distribution','profit30','dailyInterest','projected','daily','weekly','monthly','outstanding30','profit30Line'])managementPhases.push(async(c,_a,_stamp,state)=>{const value=await readAnalyticsChart(c,{metric,limit:100,cursor:text(state)});if(value.truncated)throw Error('source_unavailable');const {items,nextCursor,...metadata}=value;return result([...(state?[]:[replace('charts',{...metadata,items:[],nextCursor:null},[metric])]),append('charts',items,[metric,'items'])],nextCursor??null)});

// R078 day-change delta. When the Bangkok business date moved, a client keeps every key whose providers do not
// read the date (IND, `ind`) and the server re-reads the others (`dep`) with the day plan below. Lists from
// Archie's time-dependence trace (design section G); any key not named IND is DEP, and a key re-read for another
// reason counts as DEP here (borrowerOptions: the loan-options phase rewrites it; sections.analytics-validation:
// it lists the Daily Analytics rows the hourly job writes). collection is entirely DEP, so its day change walks.
// A retained statementsByKey day reads only ledger effects up to that day (V27 grid, today-14..today).
export const offlineDayKeys=Object.freeze({
 records:Object.freeze({dep:Object.freeze(['borrowers','paymentDrafts','borrowerOptions','loanOptions','expenseOptions','dashboard']),ind:Object.freeze(['loans','charges','payments','expenses','borrowerList','borrowerLoans','loanList','loanRelated','paymentMonths','paymentHistory'])}),
 cash:Object.freeze({dep:Object.freeze(['overview','preferences','statementsByKey']),ind:Object.freeze([])}),
 management:Object.freeze({dep:Object.freeze(['sections.assessments','sections.analytics-validation','position','analyticsOverview','charts']),ind:Object.freeze(['sections.cash-accounts','sections.cash-holders','sections.partners','sections.contributions','sections.settlements','sections.cash-movements','openings'])}),
});
const clear=(key,value,path)=>async()=>result([replace(key,value,path)]);
/** Statement keys that left the recent window (the view's window is the database's today-14..today). */
const statementWindow=from=>async c=>{
 const low=(await c.query(`SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date-14)::text AS low`)).rows[0].low;
 const accounts=(await c.query('SELECT "Row ID" AS id FROM public."Cash Accounts" ORDER BY "Row ID" COLLATE "C"')).rows.map(row=>row.id),keys=[];
 for(let day=new Date(Date.parse(from+'T00:00:00Z')-14*86400000);day.toISOString().slice(0,10)<low;day=new Date(day.getTime()+86400000))for(const account of accounts)keys.push(JSON.stringify([account,day.toISOString().slice(0,10)]));
 return result(keys.length?[{key:'statementsByKey',mode:'remove',value:keys}]:[]);
};
/** The DEP re-read of each domain after a day change from `from` (the client's business date). A key is cleared
 * before its full re-read (or replaced whole by its first page), so it ends as a walk writes it. Records phases:
 * 0 borrowers, 10-12 payment drafts, 15 borrowerOptions/loanOptions, 16 referrers, 17 expenseOptions, 18 dashboard.
 * Management: 6 assessments, 7 analytics-validation, 9 position, 10 analyticsOverview, 11- charts. */
function dayPlan(domain,from){
 if(domain==='records')return [clear('borrowers',[]),recordPhases[0],clear('paymentDrafts',{}),recordPhases[10],recordPhases[11],recordPhases[12],recordPhases[15],recordPhases[16],recordPhases[17],recordPhases[18]];
 if(domain==='cash')return [statementWindow(from),cashPhases[0],cashPhases[1],statementFrom(from)];
 if(domain==='management')return [clear('sections',[],['assessments']),managementPhases[6],clear('sections',[],['analytics-validation']),managementPhases[7],managementPhases[9],managementPhases[10],...managementPhases.slice(11)];
 return null;
}
/** The traversal domain of a day-change re-read ('records@day:2026-10-18'), or null where the domain walks. */
export const dayTraversal=(domain,from)=>offlineDayKeys[domain]&&/^\d{4}-\d{2}-\d{2}$/.test(from)?domain+'@day:'+from:null;
const domainPhases={records:recordPhases,collection:collectionPhases,cash:cashPhases,management:managementPhases};
function phasesOf(traversal){
 const [domain,plan,extra]=String(traversal).split('@');
 if(extra!==undefined||!Object.hasOwn(domainPhases,domain))return {domain,phases:null};
 if(plan===undefined)return {domain,phases:domainPhases[domain]};
 const day=/^day:(\d{4}-\d{2}-\d{2})$/.exec(plan);return {domain,phases:day?dayPlan(domain,day[1]):null};
}
/** Test-only: pin the business date of the read stamp (a lab test crossing a day or month end). Refused on
 * Cloud Run (K_SERVICE), so a deployed service always reads the database clock. */
let pinnedBusinessDate=null;
export function pinOfflineBusinessDate(day){if(day!==null&&(process.env.K_SERVICE||!/^\d{4}-\d{2}-\d{2}$/.test(day)))throw Error('Business date pin is test-only');pinnedBusinessDate=day}
/** A new object on every call: the stamp's identity is the request's (offlineRequestMemo). */
export async function readOfflineStamp(client){
 const stamp=(await client.query(`SELECT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "asOf",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS "businessDate"`)).rows[0];
 return pinnedBusinessDate&&!process.env.K_SERVICE?{...stamp,businessDate:pinnedBusinessDate}:{...stamp};
}
/** Bounded resumable traversal. Every request retains the ordinary transaction,
 * owner checks, per-item versions and provider calculations. */
/** One need request may name at most this many content hashes (api/offline-dataset-delta.mjs);
 * a response therefore never carries more values than that. */
export const MAX_CHUNK_VALUES=2048;
const patchValues=patches=>patches.reduce((sum,patch)=>sum+(patch.mode==='append'?patch.value.length:1),0);
/** R196 (owner, 2 December 2026): the pack budget of a walk chunk for a client that takes its values inline and sent no
 * need list. Pages are packed until the page that crosses 3 s, 1.5 MB of patch JSON or 4096 values (at least one page, at
 * most 64), instead of a fixed page count. hardValues and hardBytes keep the chunk under the inline caps
 * (INLINE_VALUE_COUNT, INLINE_VALUE_BYTES): a page that would pass them is left for the next request, so an inline
 * client never needs a need round. A request with a need list keeps the deterministic page counts (a replay is
 * reproducible); cursors are positions, so a boundary of either packing is a valid cursor for the other. */
export const WALK_PACK=Object.freeze({milliseconds:3000,bytes:1536*1024,values:4096,pages:64,hardValues:8192,hardBytes:3*1024*1024});
/** budget (R196): {milliseconds,bytes,values,pages,hardValues,hardBytes}, any field overriding WALK_PACK; packs by budget
 * and ignores singlePage, deterministicPages and maxValues. */
/** memo (R197): the request memo of a caller that reads several chunks in one request (offlineRequestMemo). */
export async function readOfflineDatasetChunk(client,actor,domain,cursor=null,{singlePage=false,deterministicPages=null,maxValues=MAX_CHUNK_VALUES,budget=null,memo=null,reference=false}={}){
 // domain: a domain, or its day-change traversal (dayTraversal); the chunk names the domain either way.
 const {domain:name,phases}=phasesOf(domain);if(!phases)throw Error('invalid_request');
 const stamp=await readOfflineStamp(client);if(memo)requestMemos.set(stamp,memo);if(reference)markOfflineReference(stamp);
 const traversal=readTraversalCursor(cursor,{actor,domain,...stamp,phases:phases.length});
 let next=traversal,bytes=0,values=0;const patches=[],started=performance.now();
 // Pack small pages to avoid hundreds of HTTP round trips. Check budgets only
 // between authoritative pages; a page is never truncated or partially applied.
 // A page that would push the response past the value budget is left for the
 // next request (same cursor, same page: replay stays deterministic), so one
 // need request can always fetch everything a response references.
 const pack=budget?{...WALK_PACK,...budget}:null;
 // R197: a phase that reads ahead is told how many pages this request may still pack (never more are read ahead).
 const pageLimit=pack?pack.pages:deterministicPages??(singlePage?1:8),pagesLeft=count=>{offlineRequestMemo(stamp).set('pagesLeft',pageLimit-count)};
 for(let count=0;!pack&&count<pageLimit;count++){
  pagesLeft(count);const value=await phases[next.phase](client,actor,stamp,next.state),pageValues=patchValues(value.patches);
  if(count>0&&values+pageValues>maxValues)break;
  patches.push(...value.patches);bytes+=Buffer.byteLength(JSON.stringify(value.patches));values+=pageValues;
  next={...next,phase:next.phase+(value.state===null?1:0),state:value.state,done:next.done+1};
  if(next.phase===phases.length||(!deterministicPages&&performance.now()-started>=750)||bytes>=524288||values>=maxValues)break;
 }
 // R196: by budget. The first page always goes; a later page that would pass a hard limit waits for the next request.
 if(pack)for(let count=0;count<pack.pages;count++){
  pagesLeft(count);const value=await phases[next.phase](client,actor,stamp,next.state),pageValues=patchValues(value.patches),pageBytes=Buffer.byteLength(JSON.stringify(value.patches));
  if(count>0&&(values+pageValues>pack.hardValues||bytes+pageBytes>pack.hardBytes))break;
  patches.push(...value.patches);bytes+=pageBytes;values+=pageValues;
  next={...next,phase:next.phase+(value.state===null?1:0),state:value.state,done:next.done+1};
  if(next.phase===phases.length||performance.now()-started>=pack.milliseconds||bytes>=pack.bytes||values>=pack.values)break;
 }
 const complete=next.phase===phases.length;
 return {schemaVersion:2,domain:name,generation:traversal.generation,startedAt:traversal.startedAt,...stamp,patches,nextCursor:complete?null:encodeTraversalCursor(next),complete,progress:{completed:next.phase,total:phases.length},chunksCompleted:next.done};
}

// R078 protocol v4 (records): re-read only the records a change-log delta can affect. Records partition by
// borrower: every row version used by the details (pwa_*_version_v2) reads the borrower's loans, charges
// and repayments, so a change anywhere under a borrower re-sends that borrower's rows (detail, list,
// loan-related, drafts, history, months). Global lists (loanList) are re-read whole and the dashboard is
// re-read on every delta. Returns null whenever a delta cannot be mapped safely: the caller then walks.
const upsert=(key,value,path,order)=>({key,mode:'upsert',value,...(path?{path}:{}),...(order?{order}:{})});
const removeRows=(key,value,path,by)=>({key,mode:'remove',value,...(path?{path}:{}),...(by?{by}:{})});
const sortIds=ids=>[...new Set(ids)].filter(id=>typeof id==='string').sort((a,b)=>a<b?-1:a>b?1:0);
/** R195: the refusal callback of a caller that does not log (it names why a delta answers null, and returns null).
 * @type {(reason:string,table?:string,sqlState?:string)=>null} */
export const noRefusal=()=>null;
/** Limits of one targeted delta; above them a walk is cheaper and simpler. */
/** R196 (owner, 2 December 2026: keep saves on "changes only"): 15 s for one targeted delta, from 5 s. A refused delta
 * still answers inside the client's 25 s: the walk chunk that follows in the same request packs only until the request
 * deadline (DELTA_REQUEST_DEADLINE_MS in offline-dataset-delta.mjs). */
export const TARGETED_LIMITS=Object.freeze({rows:2000,borrowers:8,payments:400,expenses:200,loans:200,charges:4000,milliseconds:15000});
/** R196 (Chase on 8a3fb5e1): the limit that binds. No batch of a targeted delta starts once the request is this old,
 * counted from the moment it began to wait for its read lane (the lane wait and the reads before the delta count).
 * The time is checked between batches, so the worst case of a request is this limit, plus the one statement already
 * running (statementMs, 8 s), plus the one page of the walk chunk that answers instead: about 10 s + 8 s + a page,
 * inside the client's 25 s request timer in all but a pathological statement. TARGETED_LIMITS.milliseconds stays as
 * an upper bound on the targeted read's own time. */
export const TARGETED_REQUEST_MS=10000;
/** changes: [{table,key}] from public.pwa_row_changes. Resolves the affected borrowers, unassigned
 * payments and expenses, or null (walk) for anything it cannot attribute: a missing row (delete or key
 * change), a cash account/holder change (labels in every record) or an unknown table.
 * R195: refuse(reason,table?) names why it answers null (it returns null; the caller logs offline_delta_refused). */
export async function resolveRecordsScope(client,changes,refuse=noRefusal){
 const keys=new Map();for(const {table,key} of changes){if(!keys.has(table))keys.set(table,new Set());keys.get(table).add(key)}
 const borrowers=new Set(),payments=new Set(),expenses=new Set(),dashboard=changes.length>0;
 const dashboardOnly=['Settlements','Partners','Cash Pool Contributions','r008_cash_account_cutover','Statistics','Daily Analytics'];
 // Each lookup returns, per changed key that still exists: the borrowers whose rows it affects, the
 // payment it belongs to (re-sent on its own only when that payment has no borrower) and the expense.
 const row=(key,borrowers,payment='NULL::text',expense='NULL::text',unassigned='false')=>`SELECT ${key} AS key,ARRAY[${borrowers}]::text[] AS borrowers,${payment} AS payment,${expense} AS expense,${unassigned} AS unassigned`;
 const paymentJoin='LEFT JOIN public."Payments" p ON p."Row ID"=',chargeLoan='LEFT JOIN public."Charges" c ON c."Row ID"=',loanOf='LEFT JOIN public."Loans" l ON l."Row ID"=',orphan='(p."Row ID" IS NOT NULL AND p."Ref Borrower" IS NULL)';
 const lookups={
  Borrowers:`${row('"Row ID"','"Row ID"')} FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[])`,
  Loans:`${row('"Row ID"','"Ref Borrowers"')} FROM public."Loans" WHERE "Row ID"=ANY($1::text[])`,
  Charges:`${row('c."Row ID"','l."Ref Borrowers"')} FROM public."Charges" c ${loanOf}c."Ref Loans" WHERE c."Row ID"=ANY($1::text[])`,
  Payments:`${row('p."Row ID"','p."Ref Borrower"','p."Row ID"','NULL::text',orphan)} FROM public."Payments" p WHERE p."Row ID"=ANY($1::text[])`,
  'Payment Allocations':`${row('a."Row ID"','p."Ref Borrower",l."Ref Borrowers"','a."Ref Payment"','NULL::text',orphan)} FROM public."Payment Allocations" a ${paymentJoin}a."Ref Payment" ${chargeLoan}a."Ref Charge" ${loanOf}c."Ref Loans" WHERE a."Row ID"=ANY($1::text[])`,
  Repayments:`${row('r."Row ID"','p."Ref Borrower",l."Ref Borrowers"','r."Ref Payment"','NULL::text',orphan)} FROM public."Repayments" r ${paymentJoin}r."Ref Payment" ${chargeLoan}r."Ref Charges" ${loanOf}c."Ref Loans" WHERE r."Row ID"=ANY($1::text[])`,
  'Cash Ledger':`${row('g."Row ID"','p."Ref Borrower",l."Ref Borrowers"','g."Ref Payment"','g."Ref Business Expense"',orphan)} FROM public."Cash Ledger" g ${paymentJoin}g."Ref Payment" ${loanOf}g."Ref Loan" WHERE g."Row ID"=ANY($1::text[])`,
  'Business Expenses':`${row('"Row ID"','NULL::text','NULL::text','"Row ID"')} FROM public."Business Expenses" WHERE "Row ID"=ANY($1::text[])`,
  // A command journal row affects the payment it posted or revised (pwa_payment_version_v2 revision head). R197: also
  // the settlement payment of a loan.rollover (result_json settlement.paymentId), whose record reads its original
  // outcome through that link (readPaymentRecord).
  // R211 (V162): a payment account proposal is logged under its borrower (the change-log key); a gone borrower walks.
  pwa_payment_account_proposals:`${row('"Row ID"','"Row ID"')} FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[])`,
  // R226 (V170): an Instagram account row is logged under its borrower (an account leaving logs its old borrower); a gone
  // borrower walks.
  borrower_ig_accounts:`${row('"Row ID"','"Row ID"')} FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[])`,
  pwa_payment_commands:`${row('j.request_id::text','p."Ref Borrower"','p."Row ID"','NULL::text',orphan)} FROM public.pwa_payment_commands j ${paymentJoin}ANY(ARRAY[j.payment_id,j.result_json->>'paymentId',j.result_json#>>'{settlement,paymentId}',j.canonical_json::jsonb#>>'{command,targetId}']) WHERE j.request_id::text=ANY($1::text[])`,
 };
 for(const [table,set] of keys){
  if(dashboardOnly.includes(table))continue;
  const sql=lookups[table];if(!sql)return refuse('unmapped_table',table);
  const ids=sortIds(set),rows=(await client.query(sql,[ids])).rows,found=new Set(rows.map(item=>item.key));
  if(ids.some(id=>!found.has(id)))return refuse('missing_row',table);
  // A loan or charge without a borrower is not in any walk's details; it cannot be attributed.
  if((table==='Loans'||table==='Charges')&&rows.some(item=>!(item.borrowers??[]).some(Boolean)))return refuse('no_borrower',table);
  for(const item of rows){for(const borrower of item.borrowers??[])if(borrower)borrowers.add(borrower);if(item.payment&&item.unassigned)payments.add(item.payment);if(item.expense)expenses.add(item.expense)}
 }
 // A payment attributed to a borrower is re-sent with that borrower's rows.
 if(borrowers.size>TARGETED_LIMITS.borrowers||payments.size>TARGETED_LIMITS.payments||expenses.size>TARGETED_LIMITS.expenses)return refuse('scope_limit');
 return {borrowers:sortIds(borrowers),payments:sortIds(payments),expenses:sortIds(expenses),dashboard};
}
async function detailRows(client,stamp,key,read,ids,check=null){
 const items=[],missing=[];
 // R198: one version read for all the payments of a targeted delta (400 at most).
 const version=key==='payments'?await paymentVersions(client,stamp,ids):null;
 // R199: the payment lights of all the delta's borrowers in one statement (the reference request reads each borrower's).
 const lights=key==='borrowers'&&ids.length&&!referenceRequest(stamp)?await readPaymentLights(client,ids):undefined;
 // R206: and their BCG categories, once, behind the fence, before any batch (the reference request's too).
 const bcg=key==='borrowers'&&ids.length?await readBcgCategories(client,ids):null;
 // R208: and their closing amounts, once, behind the fence, before any batch.
 const closing=key==='borrowers'&&ids.length?await readClosingAmounts(client,ids):null;
 // R211: and their proposed payment accounts, once, behind the fence, before any batch.
 const proposal=key==='borrowers'&&ids.length?await readProposedAccounts(client,ids):null;
 // R226: and their Instagram accounts, once, behind the fence, before any batch.
 const accounts=key==='borrowers'&&ids.length?await readIgAccounts(client,ids):null;
 for(let offset=0;offset<ids.length;offset+=64){const slice=ids.slice(offset,offset+64),batch=bulkReadClient(client),values=await Promise.all(slice.map(id=>version?read(batch,id,{version}):key==='borrowers'?read(batch,id,false,borrowerOptions(lights,bcg,closing,proposal,accounts)):read(batch,id)));values.forEach((item,index)=>{if(item)items.push({...item,...stamp,...(key==='payments'?{receiptReference:item.receiptReference?'attached':null}:{})});else missing.push(slice[index])});check?.(items.length)}
 return [...(items.length?[upsert(key,items,undefined,'id')]:[]),...(missing.length?[removeRows(key,missing)]:[])];
}
async function allPages(read){const items=[];let cursor=null,first=null;for(let page=0;page<200;page++){const value=await read(cursor);first??=value;items.push(...(value.items??[]));cursor=value.nextCursor??null;if(!cursor)return {first,items}}throw Error('source_unavailable')}
/** The records patches for a resolved scope (see resolveRecordsScope). */
/** Rows embedding another row's data, and how a delta reaches them (R078 v4 dependency audit):
 * - borrower detail: referrer's name -> borrowers whose "Ref Referrer" is an affected borrower;
 *   isReferrer and the rebates owed (R155) -> the current referrer of an affected borrower (a referrer the link left is
 *   the old value the change log lacks: the client holds the old referrerId and walks, deltaMovesRows);
 *   expensesOwedAmount/Count and the rebates owed (R155) -> the payee of a changed expense (a payee the expense left:
 *   the client walks, deltaMovesRows);
 *   preferred receiving account label -> Cash Accounts change walks.
 * - loan detail: borrower name, version over the loan's charges/repayments -> loans of affected borrowers;
 *   disbursing account label -> walk.
 * - charge detail: borrower via loan, version over loan/repayments/allocations -> charges of their loans.
 * - payment detail: borrower name, version over the borrower's loans/charges/repayments, allocations, ledger,
 *   revision head -> payments of affected borrowers; allocation loan labels name the charge's borrower ->
 *   payments allocated to charges of affected loans; account labels -> walk.
 *   closeRebates (R159: rebate state, settlement, offset, owed total, referrer labels) -> closing payments of the
 *   loans of affected borrowers, of the related loans of changed rebate expenses and of the rebates whose payee is an
 *   affected borrower or a changed expense's payee (pwa_rebate_settlements is immutable, not a source table).
 * - expense detail: payee/related borrower labels, related loan fields -> expenses referencing affected
 *   borrowers/loans; account/holder labels -> walk.
 * - loanRelated payments include other borrowers' payments targeting or repaying the loan -> loans targeted or
 *   repaid by the re-read payments.
 * - paymentMonths groups by borrower: re-read whole (a moved payment changes a group the delta cannot name).
 * - loanList, dashboard: re-read whole. borrowerList, borrowerLoans, referrers, paymentHistory: own rows.
 * - A row that moved to another owner (loan, charge, payment refs) leaves the old owner's rows stale: the client
 *   holds the old row and walks instead (apps/pwa/src/dataset-patch.ts deltaMovesRows).
 * Bounded by TARGETED_LIMITS (counts and elapsed time); above them the caller walks. */
/** deadlineAt (R196): the time (Date.now) after which no further batch starts; the request's TARGETED_REQUEST_MS. */
export async function readRecordsTargeted(client,actor,stamp,{borrowers,payments,expenses,dashboard},{deadlineAt=Number.POSITIVE_INFINITY}={}){
 const started=Date.now(),B=sortIds(borrowers);
 if(started>=deadlineAt)throw Error('targeted_time');
 // Counts and time are checked as the delta is built (after every detail batch), so it stops at the limit.
 let values=0;const cap=4*MAX_CHUNK_VALUES;
 // R195: the elapsed-time limit throws its own message ('targeted_time'), so the refusal log tells it from a count.
 const within=(count,limit)=>{if(count>limit||values>cap)throw Error('targeted_limit');if(Date.now()-started>TARGETED_LIMITS.milliseconds||Date.now()>=deadlineAt)throw Error('targeted_time')};
 const patches={push(...items){for(const patch of items){values+=patch.mode==='append'||patch.mode==='upsert'?patch.value.length:1;this.list.push(patch)}within(0,0)},list:[]};
 const ids=async(sql,params)=>sortIds((await client.query(sql,params)).rows.map(row=>row.id));
 const loans=B.length?await ids('SELECT "Row ID" AS id FROM public."Loans" WHERE "Ref Borrowers"=ANY($1::text[])',[B]):[];within(loans.length,TARGETED_LIMITS.loans);
 const charges=loans.length?await ids('SELECT "Row ID" AS id FROM public."Charges" WHERE "Ref Loans"=ANY($1::text[])',[loans]):[];within(charges.length,TARGETED_LIMITS.charges);
 const basePaymentIds=sortIds([...payments,...(B.length?await ids('SELECT "Row ID" AS id FROM public."Payments" WHERE "Ref Borrower"=ANY($1::text[])',[B]):[]),
  ...(loans.length?await ids('SELECT DISTINCT a."Ref Payment" AS id FROM public."Payment Allocations" a JOIN public."Charges" c ON c."Row ID"=a."Ref Charge" WHERE c."Ref Loans"=ANY($1::text[]) AND a."Ref Payment" IS NOT NULL',[loans]):[])]);
 within(basePaymentIds.length,TARGETED_LIMITS.payments);
 // R159: the closing payments whose closeRebates embed changed rebate data: those of the affected borrowers' loans, of
 // the related loan of a changed rebate expense, and of every rebate whose payee is affected or a changed expense's payee.
 const rebatePayees=sortIds([...B,...(expenses.length?await ids('SELECT "Ref Payee Borrower" AS id FROM public."Business Expenses" WHERE "Row ID"=ANY($1::text[]) AND "Ref Payee Borrower" IS NOT NULL',[expenses]):[])]);
 const paymentIds=sortIds([...basePaymentIds,...(loans.length||expenses.length||rebatePayees.length?await ids(`SELECT DISTINCT l."Ref Closing Payment" AS id FROM public."Loans" l LEFT JOIN public."Business Expenses" e ON e."Ref Related Loan"=l."Row ID" AND e."Source Type"='Referral Rebate' WHERE l."Ref Closing Payment" IS NOT NULL AND (l."Row ID"=ANY($1::text[]) OR e."Row ID"=ANY($2::text[]) OR e."Ref Payee Borrower"=ANY($3::text[]))`,[loans,expenses,rebatePayees]):[])]);
 within(paymentIds.length,TARGETED_LIMITS.payments);
 // R155: also the current referrers of the scoped borrowers (isReferrer and the rebates owed follow the link) and the
 // payees of the changed expenses (expensesOwedAmount and the rebates owed follow the expense), detail rows only.
 const borrowerIds=sortIds([...B,...(B.length?await ids('SELECT "Row ID" AS id FROM public."Borrowers" WHERE "Ref Referrer"=ANY($1::text[])',[B]):[]),
  ...(B.length?await ids('SELECT "Ref Referrer" AS id FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[]) AND "Ref Referrer" IS NOT NULL',[B]):[]),
  ...(expenses.length?await ids('SELECT "Ref Payee Borrower" AS id FROM public."Business Expenses" WHERE "Row ID"=ANY($1::text[]) AND "Ref Payee Borrower" IS NOT NULL',[expenses]):[])]);within(borrowerIds.length,TARGETED_LIMITS.borrowers*8);
 const expenseIds=sortIds([...expenses,...(B.length?await ids('SELECT "Row ID" AS id FROM public."Business Expenses" WHERE "Ref Related Borrower"=ANY($1::text[]) OR "Ref Payee Borrower"=ANY($1::text[]) OR "Ref Related Loan"=ANY($2::text[])',[B,loans]):[])]);within(expenseIds.length,TARGETED_LIMITS.expenses);
 // loanRelated carries no rebate data: the loans of the payments above, before the rebate closing payments.
 const relatedLoans=sortIds([...loans,...(basePaymentIds.length?await ids('SELECT "Ref Target Loan" AS id FROM public."Payments" WHERE "Row ID"=ANY($1::text[]) AND "Ref Target Loan" IS NOT NULL UNION SELECT c."Ref Loans" AS id FROM public."Repayments" r JOIN public."Charges" c ON c."Row ID"=r."Ref Charges" WHERE r."Ref Payment"=ANY($1::text[]) AND c."Ref Loans" IS NOT NULL',[basePaymentIds]):[])]);within(relatedLoans.length,TARGETED_LIMITS.loans);
 const details=async(key,read,list)=>detailRows(client,stamp,key,read,list,count=>within(values+count>cap?Number.POSITIVE_INFINITY:0,0));
 patches.push(...await details('borrowers',readBorrowerRecord,borrowerIds),...await details('loans',readLoanRecord,loans),...await details('charges',readChargeRecord,charges),...await details('payments',readPaymentRecord,paymentIds),...await details('expenses',readExpenseRecord,expenseIds));
 if(B.length){
  // R226: the rows carry avatarVersion (the primary account's photo), as the walk's.
  const list=await markAvatarVersions(client,(await client.query(`SELECT ${borrowerListColumns} FROM public."Borrowers" WHERE "Hidden Flag" IS NOT TRUE AND "Row ID"=ANY($1::text[]) ORDER BY "Row ID" COLLATE "C"`,[B])).rows);
  patches.push(removeRows('borrowerList',B.filter(id=>!list.some(row=>row.id===id))),upsert('borrowerList',list,undefined,'id'));
  const shown=(await client.query(`SELECT ${loanColumns} FROM public."Loans" l JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers" WHERE b."Hidden Flag" IS NOT TRUE AND l."Row ID"=ANY($1::text[]) ORDER BY l."Row ID" COLLATE "C"`,[loans])).rows.map(row=>projectLoan(row,row.borrowerId));
  patches.push(removeRows('borrowerLoans',loans.filter(id=>!shown.some(row=>row.id===id))),upsert('borrowerLoans',shown,undefined,'id'));
  const loanList=await allPages(cursor=>readRecordList(client,'loans',{limit:100,cursor}));
  patches.push(replace('loanList',[]),append('loanList',loanList.items));within(0,0);
  // R197: the first page of every borrower and scope is read at once (readAhead); later pages one by one, as before.
  const draftScopes=B.flatMap(borrowerId=>['due','future','all'].map(scope=>({borrowerId,scope}))),firstDraft=referenceRequest(stamp)?index=>readOwnerPaymentDraft(client,draftScopes[index].borrowerId,{scope:draftScopes[index].scope,limit:100,cursor:null}):readAhead(client,draftScopes,(batch,{borrowerId,scope})=>readOwnerPaymentDraft(batch,borrowerId,{scope,limit:100,cursor:null}));
  for(const [draftIndex,{borrowerId,scope}] of draftScopes.entries()){
   let first;const items=[];try{let cursor=null;for(let page=0;;page++){if(page>=200)throw Error('source_unavailable');const value=page===0?await firstDraft(draftIndex):await readOwnerPaymentDraft(client,borrowerId,{scope,limit:100,cursor});if(value.draftError){first=value;break}first??=value;items.push(...value.charges);cursor=value.nextCursor;if(!cursor)break}}catch(error){if(error.message!=='Draft unavailable')throw error;first={draftError:'source_unavailable',status:503}}
   if(first.draftError){patches.push(replace('paymentDrafts',first,[borrowerId,scope]));continue}
   const {charges:_page,nextCursor:_next,...metadata}=first;patches.push(replace('paymentDrafts',{...metadata,charges:[],nextCursor:null},[borrowerId,scope]),...(items.length?[append('paymentDrafts',items,[borrowerId,scope,'charges'])]:[]));
  }
  within(0,0);
  const referrers=(await client.query('SELECT "Row ID" id,"Borrower Name" label,"Description" description FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[]) ORDER BY "Row ID" COLLATE "C"',[B])).rows;
  patches.push(upsert('borrowerOptions',referrers,['referrers'],'id'));
 }
 // R197: likewise the first page of every related loan's lists.
 const relatedLists=relatedLoans.flatMap(loanId=>['charges','payments'].map(kind=>({loanId,kind}))),firstRelated=referenceRequest(stamp)?index=>readLoanRelated(client,relatedLists[index].loanId,relatedLists[index].kind,{limit:100,cursor:null}):readAhead(client,relatedLists,(batch,{loanId,kind})=>readLoanRelated(batch,loanId,kind,{limit:100,cursor:null}));
 for(const [relatedIndex,{loanId,kind}] of relatedLists.entries()){const related=await allPages(cursor=>(cursor===null?firstRelated(relatedIndex):readLoanRelated(client,loanId,kind,{limit:100,cursor})).then(value=>value??{items:[],nextCursor:null}));patches.push(replace('loanRelated',[],[loanId,kind]),...(related.items.length?[append('loanRelated',related.items,[loanId,kind])]:[]))}
 within(0,0);
 if(B.length||payments.length){
  // Whole, in the walk's order: a group can lose a payment that moved to a borrower outside the delta.
  const months=(await client.query(`WITH groups AS (${paymentMonthGroups('')}) SELECT * FROM groups ORDER BY coalesce("borrowerId",'') COLLATE "C",coalesce(month,'') COLLATE "C"`)).rows;
  patches.push(replace('paymentMonths',[]),...(months.length?[append('paymentMonths',months)]:[]));
  const history=(await client.query(`${paymentHistorySelect} WHERE p."Ref Borrower"=ANY($4::text[]) OR p."Row ID"=ANY($5::text[]) ORDER BY p."Row ID" COLLATE "C"`,[actor.issuer,actor.subject,actor.partnerId,B,payments])).rows;
  patches.push(removeRows('paymentHistory',B,undefined,'borrowerId'),upsert('paymentHistory',history,undefined,'id'));
 }
 if(dashboard)patches.push(replace('dashboard',await readDashboard(client)));
 within(0,0);
 return patches.list.filter(patch=>patch.mode!=='upsert'&&patch.mode!=='remove'||patch.value.length>0);
}

// R078 row deltas for collection and cash (owner, 19 October 2026: post-write cycle under 3 s). Same contract as
// the records delta: a resolver returns null (walk) for anything it cannot map safely; the targeted read throws
// 'targeted_limit' above TARGETED_LIMITS ('targeted_time' past its milliseconds; the caller walks). The client checks rows that may have left the scope
// (shared deltaMovesRows / deltaScopeMoves): the change log has no old values.
const replaceWhere=(key,field,values,value,sort)=>({key,mode:'replaceWhere',field,values,value,...(sort?{sort}:{})});
const rowPatchValues=patches=>patches.reduce((sum,patch)=>sum+(['append','upsert','replaceWhere'].includes(patch.mode)?patch.value.length:1),0);
/** Every page of one phase, as the walk writes it. */
async function phasePages(phase,c,a,stamp){const patches=[];let state=null;for(let page=0;page<200;page++){const value=await phase(c,a,stamp,state);patches.push(...value.patches);state=value.state;if(state===null)return patches}throw Error('source_unavailable')}
function rowBudget(deadlineAt=Number.POSITIVE_INFINITY){
 const started=Date.now(),list=[];
 if(started>=deadlineAt)throw Error('targeted_time');
 return {list,push(...items){list.push(...items);if(rowPatchValues(list)>4*MAX_CHUNK_VALUES)throw Error('targeted_limit');if(Date.now()-started>TARGETED_LIMITS.milliseconds||Date.now()>=deadlineAt)throw Error('targeted_time')}};
}
const collectionRowTables=['Borrowers','Loans','Charges','Payments','Payment Allocations','Repayments','Cash Ledger','pwa_payment_commands','pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests','borrower_ig_accounts'];
// R146/R149: tables whose change-log key is the borrower itself (the summary row; a user's seen row, first key column).
// R165: the borrower's refresh request (V150) too.
const borrowerKeyedChatTables=['pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests'];
/** Collection works per borrower, through the records lookups. A Cash Accounts change, an unmapped table or a
 * hidden changed borrower walks. loans: the changed loans (the client checks they did not leave a borrower). */
export async function resolveCollectionScope(client,changes,refuse=noRefusal){
 const unmapped=changes.find(row=>!collectionRowTables.includes(row.table));if(unmapped)return refuse('unmapped_table',unmapped.table);
 // R146: a group chat summary row is keyed by its borrower (stored, replaced or removed); the records lookups do not
 // know the table, so its keys are mapped here and only the other changes go through them. R149: a user's seen row
 // (V147) is logged under its borrower too; its item is re-read with the reading user's own value.
 const chat=sortIds(changes.filter(row=>borrowerKeyedChatTables.includes(row.table)).map(row=>row.key));
 const scope=await resolveRecordsScope(client,changes.filter(row=>!borrowerKeyedChatTables.includes(row.table)),refuse);if(!scope)return null;
 const changed=sortIds([...changes.filter(row=>row.table==='Borrowers').map(row=>row.key),...chat]);
 if(changed.length&&(await client.query('SELECT 1 FROM public."Borrowers" WHERE "Row ID"=ANY($1::text[]) AND "Hidden Flag" IS TRUE LIMIT 1',[changed])).rowCount)return refuse('hidden_borrower');
 // A changed payment also touches the borrowers whose charges it is allocated to or repays (receipts list it
 // under them, so a payment moved to another borrower leaves its old borrower's row).
 const payments=sortIds(changes.filter(row=>row.table==='Payments').map(row=>row.key));
 const charged=payments.length?(await client.query(`SELECT l."Ref Borrowers" AS id FROM public."Payment Allocations" a JOIN public."Charges" c ON c."Row ID"=a."Ref Charge" JOIN public."Loans" l ON l."Row ID"=c."Ref Loans" WHERE a."Ref Payment"=ANY($1::text[]) UNION SELECT l."Ref Borrowers" AS id FROM public."Repayments" r JOIN public."Charges" c ON c."Row ID"=r."Ref Charges" JOIN public."Loans" l ON l."Row ID"=c."Ref Loans" WHERE r."Ref Payment"=ANY($1::text[])`,[payments])).rows.map(row=>row.id):[];
 const borrowers=sortIds([...scope.borrowers,...charged,...chat]);if(borrowers.length>TARGETED_LIMITS.borrowers)return refuse('scope_limit');
 return {borrowers,loans:sortIds(changes.filter(row=>row.table==='Loans').map(row=>row.key))};
}
/** items, upcoming and upcomingDetailsByKey whole; charges, receipts and borrowerUpcomingByKey for the borrowers. */
export async function readCollectionTargeted(client,actor,stamp,{borrowers},{deadlineAt=Number.POSITIVE_INFINITY}={}){
 const B=sortIds(borrowers),patches=rowBudget(deadlineAt);
 patches.push(replace('items',[]),...await phasePages(collectionPhases[0],client,actor,stamp));
 patches.push(replace('upcomingDetailsByKey',{}),...await phasePages(collectionPhases[2],client,actor,stamp),...await phasePages(collectionPhases[3],client,actor,stamp));
 if(B.length){
  const charges=(await client.query(`${await chargeCte(client)} SELECT ${chargeColumns} FROM eligible WHERE borrower_id=ANY($3::text[]) ORDER BY id COLLATE "C"`,[stamp.businessDate,null,B])).rows;
  if(charges.length>TARGETED_LIMITS.charges)throw Error('targeted_limit');
  patches.push(replaceWhere('charges','borrowerId',B,charges.map(projectCharge),'id'));
  patches.push(removeRows('borrowerUpcomingByKey',B.flatMap(id=>['borrower','collection'].map(scope=>JSON.stringify([scope,id])))),...await phasePages(borrowerUpcomingMetadata(B),client,actor,stamp),...await phasePages(borrowerUpcomingEvents(B),client,actor,stamp));
  const receipts=(await client.query(receiptSql('p."Ref Borrower"=ANY($3::text[])'),[stamp.businessDate,null,B])).rows;
  patches.push(replaceWhere('receipts','borrowerId',B,receipts,'id'));
  // R146: the borrowers' group chat summaries (none left for a pruned or deleted row); items above carry chatSummaryAt.
  const chats=await groupChatAllowed(client)?projectGroupChatRows((await client.query(`SELECT ${groupChatColumns} FROM public.pwa_group_chat_summaries g WHERE g.borrower_id=ANY($1::text[]) ORDER BY g.borrower_id COLLATE "C"`,[B])).rows):[];
  patches.push(replaceWhere('groupChatByBorrower','borrowerId',B,chats,'borrowerId'));
  // R165: the borrowers' refresh requests (none left for a deleted borrower).
  const refreshes=await groupChatRefreshAllowed(client)?projectGroupChatRefreshRows((await client.query(`SELECT ${groupChatRefreshColumnsSql} FROM public.pwa_group_chat_refresh_requests r WHERE r.borrower_id=ANY($1::text[]) ORDER BY r.borrower_id COLLATE "C"`,[B])).rows):[];
  patches.push(replaceWhere('groupChatRefreshByBorrower','borrowerId',B,refreshes,'borrowerId'));
 }
 return patches.list;
}
const cashWalkTables=['Cash Accounts','Cash Holders','Cash Statement Context','r008_cash_account_cutover'];
const cashOverviewTables=['Cash Pool Contributions','Repayments'];
// Rows whose labels a statement item shows (cash_statement_account_effects, readCashStatement): their ledger rows'
// account-days are re-read, nothing later (labels do not move balances).
const ledgerColumns='g."Row ID" AS id,g."Ref From Cash Account" AS "from",g."Ref To Cash Account" AS "to",g."Movement Date"::text AS day';
const cashLabelSql={
 Payments:`SELECT ${ledgerColumns} FROM public."Cash Ledger" g WHERE g."Ref Payment"=ANY($1::text[])`,
 Loans:`SELECT ${ledgerColumns} FROM public."Cash Ledger" g WHERE g."Ref Loan"=ANY($1::text[])`,
 'Business Expenses':`SELECT ${ledgerColumns} FROM public."Cash Ledger" g WHERE g."Ref Business Expense"=ANY($1::text[])`,
 Settlements:`SELECT ${ledgerColumns} FROM public."Cash Ledger" g WHERE g."Ref Settlement"=ANY($1::text[])`,
 Partners:`SELECT ${ledgerColumns} FROM public."Cash Ledger" g JOIN public."Settlements" st ON st."Row ID"=g."Ref Settlement" WHERE st."Ref Partner"=ANY($1::text[])`,
 Borrowers:`SELECT ${ledgerColumns} FROM public."Cash Ledger" g LEFT JOIN public."Payments" p ON p."Row ID"=g."Ref Payment" LEFT JOIN public."Loans" n ON n."Row ID"=g."Ref Loan" LEFT JOIN public."Business Expenses" e ON e."Row ID"=g."Ref Business Expense" WHERE coalesce(p."Ref Borrower",n."Ref Borrowers",e."Ref Payee Borrower")=ANY($1::text[])`,
};
export const CASH_ACCOUNT_DAY_LIMIT=30;
/** Cash works per account-day. A changed ledger row re-reads its accounts from its date (or the window's start)
 * onward, since a backdated row shifts later running balances; a label row re-reads its ledger rows' days. A
 * change to accounts, holders, statement context or the R008 cutover, a missing ledger row, an unmapped table or
 * more than CASH_ACCOUNT_DAY_LIMIT account-days walks. */
export async function resolveCashScope(client,changes,refuse=noRefusal){
 const keys=new Map();for(const {table,key} of changes){if(!keys.has(table))keys.set(table,new Set());keys.get(table).add(key)}
 const shift=[],labels=[];let ledgerIds=[];
 for(const [table,set] of keys){
  if(cashWalkTables.includes(table))return refuse('cash_walk_table',table);
  if(cashOverviewTables.includes(table))continue;
  const ids=sortIds(set);
  if(table==='Cash Ledger'){const rows=(await client.query(`SELECT ${ledgerColumns} FROM public."Cash Ledger" g WHERE g."Row ID"=ANY($1::text[])`,[ids])).rows;if(rows.length!==ids.length)return refuse('missing_row',table);shift.push(...rows);ledgerIds=ids;continue}
  const sql=cashLabelSql[table];if(!sql)return refuse('unmapped_table',table);
  labels.push(...(await client.query(sql,[ids])).rows);
 }
 const accounts=sortIds([...shift,...labels].flatMap(row=>[row.from,row.to]));
 const window=accounts.length?(await client.query(`SELECT "Ref Cash Account" AS account,"Statement Date"::text AS day FROM public."Cash Account Daily Summary Recent" WHERE "Ref Cash Account"=ANY($1::text[]) ORDER BY "Ref Cash Account" COLLATE "C","Statement Date"`,[accounts])).rows:[];
 const days=new Map();for(const row of window){if(!days.has(row.account))days.set(row.account,[]);days.get(row.account).push(row.day)}
 const from={},wanted=new Set();
 for(const row of shift)for(const account of [row.from,row.to]){if(!account)continue;const list=days.get(account)??[];if(!list.length)continue;const start=row.day>list[0]?row.day:list[0];if(from[account]===undefined||start<from[account])from[account]=start}
 for(const [account,start] of Object.entries(from))for(const day of days.get(account)??[])if(day>=start)wanted.add(JSON.stringify([account,day]));
 for(const row of labels)for(const account of [row.from,row.to])if(account&&(days.get(account)??[]).includes(row.day))wanted.add(JSON.stringify([account,row.day]));
 if(wanted.size>CASH_ACCOUNT_DAY_LIMIT)return refuse('scope_limit');
 const accountDays=[...wanted].map(key=>JSON.parse(key)).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:0);
 return {accountDays,from,ledgerIds};
}
/** overview and preferences whole, and every re-read account-day statement exactly as the walk writes it. */
export async function readCashTargeted(client,actor,_stamp,{accountDays},{deadlineAt=Number.POSITIVE_INFINITY}={}){
 const patches=rowBudget(deadlineAt);
 patches.push(replace('overview',await readCashOverview(client)),replace('preferences',await readPreferences(client,actor)));
 for(const [accountId,date] of accountDays){
  const key=JSON.stringify([accountId,date]);let cursor=null;
  for(let page=0;;page++){
   if(page>=200)throw Error('source_unavailable');
   const value=await readCashStatement(client,{accountId,date,limit:100,cursor}),{items,nextCursor,...metadata}=value;
   patches.push(...(cursor?[]:[replace('statementsByKey',{...metadata,items:[],nextCursor:null},[key])]),append('statementsByKey',items,[key,'items']));
   if(!nextCursor)break;cursor=nextCursor;
  }
 }
 return patches.list;
}
