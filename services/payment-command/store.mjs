import {log,logUnavailable} from '../lib/log.mjs';
import {BUSINESS_TODAY_QUERY} from '../lib/business-date.mjs';
import {WAKE_MS} from '../notifications/postcommit.mjs';
import {offlineDomains} from '../business/offline-dataset.mjs';
import {readOfflineDatasetChunk} from '../business/offline-dataset-chunks.mjs';
import {readOfflineDatasetDelta,offlineReadLane} from '../business/offline-dataset-delta.mjs';
import {withOfflineReadSlot,offlineReadClient,OFFLINE_READ_WAIT_LOG_MS} from '../api/offline-read-slot.mjs';
import {closeSummary} from './close-summary.mjs';
import {readManagementPosition,readCashWithdrawal} from '../business/management-position.mjs';
import {readManagementAnalytics,readAnalyticsOverview,readAnalyticsChart} from '../business/management-analytics.mjs';
import {readManagementOpenings} from '../business/management-openings.mjs';
import {readManagementAssessments} from '../business/management-assessments.mjs';
import {readManagementFinancial} from '../business/management-financial.mjs';
import {readManagement} from '../business/management.mjs';
import {readRecordList} from '../business/record-lists.mjs';
import {readCollectionReceipts} from '../business/collection-receipts.mjs';
import {readStandaloneUpcoming} from '../business/upcoming.mjs';
import {readDashboard} from '../business/dashboard.mjs';
import {readLoanRelated} from '../business/loan-related.mjs';
import {readPreferences} from '../business/preferences.mjs';
import {readCashOverview,readCashStatement} from '../business/cash.mjs';
import {readExpenseRecord,readExpenseOptions,readExpensePage} from '../business/expenses.mjs';
import {readReferrers,readReferrerRecord,readRebateSettlement,readRebateOffsetPreview} from '../business/referrers.mjs';
import {readPaymentRecord,readPaymentCorrectionPreview} from '../business/payments.mjs';
import {readChargeRecord} from '../business/charges.mjs';
import {canonicalOperation,operationIdentity} from '../contracts/operation-command.mjs';
import {readLoanRecord,readLoanRolloverPreview} from '../business/loans.mjs';
import {readBorrowerRecord,mutateBorrowerRecord,validBorrowerId,borrowerNameMissing,loanBorrowerNameMissing} from '../business/borrowers.mjs';
import {readCommandResult,readBorrowerPaymentHistory} from './result.mjs';
import { readPaymentDraft, readOwnerPaymentDraft, paymentLoanDisplayKey } from './draft.mjs';
import { borrowerDisplayName } from '../api/loan-read-contract.mjs';
import { applicationConnectionGuard } from './application-target.mjs';
import { evaluateSlip } from '../receipts/recognizer-rules.mjs';
import { canonicalCommand, canonicalAllocationPlan, canonicalMaterializePlan, canonicalPrincipalPlan, payForwardDayAllowed, canonicalActor, canonicalReceipt, commandIdentity } from '../contracts/payment-command.mjs';
import { PROJECT_ID, OWNER_EMAIL } from '../lib/identity.mjs';
import { UUID_V4_ANY_CASE as uuid } from '../lib/ids.mjs';
import { statementTimeoutSql, lockTimeoutSql } from '../lib/budget.mjs';
import { REVIEW_ITEM_ID, REVIEW_CODE } from '../agent-receipts/contract.mjs';
import {readPendingIgAccounts,avatarVersionOf,IG_ACCOUNTS_READY} from '../business/ig-accounts.mjs';
import {sha256Hex} from '../business/ig-photos.mjs';
const issuer = `https://securetoken.google.com/${PROJECT_ID}`;
const failure = (status, code) => ({ ok: false, status, code });
const borrowerOptionLimit = 1000;
// R110: Auto-assign previews the principal option of at most this many loans (one plan read each).
const PRINCIPAL_PREVIEW_LIMIT = 5;
const WHOLE = /^[1-9][0-9]{0,16}$/;
/** R110: a pay-forward purpose {forward, principal:[{loanId, amount}], loans} as the plan read accepts it, or null. */
export function payForwardPurpose(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='forward,loans,principal'||typeof value.forward!=='boolean')return null;
  if(!Array.isArray(value.principal)||value.principal.length>20||value.principal.some(row=>!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).sort().join(',')!=='amount,loanId'||!validBorrowerId(row.loanId)||typeof row.amount!=='string'||!WHOLE.test(row.amount)||BigInt(row.amount)>92233720368547758n))return null;
  if(new Set(value.principal.map(row=>row.loanId)).size!==value.principal.length)return null;
  if(value.loans!==null&&(!Array.isArray(value.loans)||value.loans.length>100||value.loans.some(id=>!validBorrowerId(id))))return null;
  return {forward:value.forward,principal:value.principal.map(row=>({loanId:row.loanId,amount:row.amount})),loans:value.loans===null?null:[...value.loans]};
}
/** R110: the server's pay-forward plan for today (Bangkok), or null before V121. 22023 is a malformed request. */
async function readPayForwardPlan(client,borrowerId,amountReceived,purpose){
  if(!(await client.query(`SELECT to_regprocedure('public.pwa_pay_forward_plan_v1(text,numeric,date,jsonb)') IS NOT NULL AS present`)).rows[0].present)return null;
  return (await client.query(`SELECT public.pwa_pay_forward_plan_v1($1,$2::numeric,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date,$3::jsonb) AS plan`,[borrowerId,amountReceived,JSON.stringify(purpose)])).rows[0].plan;
}
/** R113: per loan a plan settles, the referral rebate its close creates (pwa_referral_rebate_projection_v1 over the same
 * Loan Close quote): {amount, referrer, offset}. R218 (V166, owner decision of 15 December 2026): a close by a payment books
 * the rebate pending (the V124 default offset is removed), so offset is always false ("Rebate ฿X pending to <referrer>");
 * the owner offsets it later from the Referrers page. */
async function settleCloses(client,plan,businessDate){
  const closes={};
  for(const entry of (plan.principal??[]).filter(row=>row.kind==='settle')){
    let rebate=null;
    if((await client.query(`SELECT to_regprocedure('public.pwa_referral_rebate_projection_v1(text,jsonb)') IS NOT NULL AS present`)).rows[0].present){
      const calculation=(await client.query('SELECT public.loan_close_calculation_v83($1,$2::date) AS value',[entry.loanId,businessDate])).rows[0].value;
      const projection=(await client.query('SELECT public.pwa_referral_rebate_projection_v1($1,$2::jsonb) AS value',[entry.loanId,JSON.stringify(calculation)])).rows[0].value;
      // R129 (V137): the referrer's id and pending total before this payment (owedBefore; null before V137).
      if(projection)rebate={amount:projection.amount,referrer:borrowerDisplayName(projection.referrerName,projection.referrerDescription),offset:false,referrerId:projection.referrerId,owedBefore:projection.owedBefore??null};
    }
    closes[entry.loanId]={payoff:entry.payoff,gapInterest:entry.accruedInterest,charges:entry.charges,rebate};
  }
  return closes;
}
/** R110: the receiving label of each loan of the borrower ({loanId: label}), for plan rows that are not recorded charges. */
async function loanLabels(client,borrowerId){
  const rows=(await client.query(`SELECT l."Row ID" AS id,l."Principal Amount"::numeric::text AS principal,l."Loan Date"::text AS "loanDate",l."Original Daily Interest Rate"::text AS rate,b."Borrower Name" AS name,b."Description" AS description
   FROM public."Loans" l JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers" WHERE b."Row ID"=$1 AND l."Loan Status"='ยังไม่ปิดยอด' ORDER BY l."Row ID" COLLATE "C"`,[borrowerId])).rows;
  return Object.fromEntries(rows.map(row=>[row.id,paymentLoanDisplayKey({...row,name:borrowerDisplayName(row.name,row.description)})]));
}
/**
 * R111: the referral rebate this close creates and the offset choice (SQL rule pwa_referral_rebate_projection_v1; the offset
 * preview is the same pay-forward plan the close command books). null before V122 or when the close creates no rebate.
 * previousPath is the path of the loan's latest close (a re-close after a deleted closing payment defaults to it).
 */
async function readCloseRebate(client,loanId,calculation,businessDate){
  if(!(await client.query(`SELECT to_regprocedure('public.pwa_referral_rebate_projection_v1(text,jsonb)') IS NOT NULL AS present`)).rows[0].present)return null;
  const projection=(await client.query('SELECT public.pwa_referral_rebate_projection_v1($1,$2::jsonb) AS value',[loanId,JSON.stringify(calculation)])).rows[0].value;
  if(!projection)return null;
  const previousPath=(await client.query(`SELECT result_json#>>'{rebate,path}' AS path FROM public.pwa_payment_commands WHERE contract_version=2 AND outcome='applied'
   AND canonical_json::jsonb#>>'{command,operation}'='loan.close' AND canonical_json::jsonb#>>'{command,targetId}'=$1 ORDER BY recorded_at DESC LIMIT 1`,[loanId])).rows[0]?.path??null;
  const offerable=projection.hasOpenLoan===true&&projection.selfReferral!==true;
  let offset=null;
  if(offerable){
    const plan=await readPayForwardPlan(client,projection.referrerId,projection.amount,{forward:true,principal:[],loans:null});
    if(plan){const covered=(BigInt(projection.amount)-BigInt(plan.uncovered)).toString();offset={rows:plan.forward,paidThrough:plan.paidThrough,covered,payable:plan.uncovered,loans:await loanLabels(client,projection.referrerId)};}
  }
  // R120 (V135): the basis of the amount, the profit base and the referrer's terms; null from a projection before V135.
  const basis={profit:projection.profit??null,rate:projection.rate??null,cap:projection.cap??null,custom:typeof projection.custom==='boolean'?projection.custom:null};
  // R129 (V137): what the referrer is owed before this close (pending rebates); null from a projection before V137.
  return {amount:projection.amount,referrer:{id:projection.referrerId,displayName:borrowerDisplayName(projection.referrerName,projection.referrerDescription)},hasOpenLoan:offerable,
   previousPath:['offset','expense'].includes(previousPath)?previousPath:null,offset,businessDate,...basis,owedBefore:projection.owedBefore??null};
}
/** Loan Close calculation refusals (loan_close_calculation_v83, P0001) that mean the loan cannot close as it stands. */
const CLOSE_UNAVAILABLE=['Loan Close requires an open auto-enabled daily-interest loan','Loan Close requires valid loan date, principal and daily interest','Loan charge components require reconciliation before closing','Loan has no outstanding principal to close','Principal already due exceeds outstanding loan principal','Multiple charges today require reconciliation before closing','Final receipt must be a positive whole-baht amount'];
const TODAY="(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date";
/**
 * R209 (V159): the one closing quote of a loan today (Bangkok), for the Close loan preview and the agent's quote route; null for
 * an unknown loan. Never raises for a loan it can read: a loan that cannot close is {eligible:false, reason}. On a database
 * before V159 (the historical-head suites) the Loan Close calculation as before: rule A, its refusals 'reconcile'.
 */
export async function readClosingQuote(client,id){
  if((await client.query("SELECT to_regprocedure('public.loan_closing_quote_v1(text,date)') IS NOT NULL AS \"closingQuote\"")).rows[0]?.closingQuote===true)
    return (await client.query(`SELECT public.loan_closing_quote_v1($1,${TODAY}) AS value`,[id])).rows[0]?.value??null;
  if(!(await client.query('SELECT 1 FROM public."Loans" WHERE "Row ID"=$1',[id])).rowCount)return null;
  try{return {...(await client.query(`SELECT public.loan_close_calculation_v83($1,${TODAY}) AS value`,[id])).rows[0].value,eligible:true,rule:'A',reason:null,basis:null}}
  catch(error){if(error.code==='P0001'&&CLOSE_UNAVAILABLE.includes(error.message))return {eligible:false,rule:'A',reason:'reconcile'};throw error}
}
/** R209: the reasons a loan cannot close (V159); 422 with the reason, under the code the close preview always refused with. */
export const CLOSE_REFUSALS=['defaulted','closed','type','date','terms','reconcile','nothing'];
const refusal=quote=>({...failure(422,'record_requires_reconciliation'),reason:CLOSE_REFUSALS.includes(quote?.reason)?quote.reason:'reconcile'});
/**
 * R128: the Loan Close quote an Instagram-approved close is planned and posted against (the agent's quote route): the close
 * preview's figures for today (Bangkok) without the accounts and plan, the R118 parts and the referral rebate. Read only.
 */
export async function readLoanCloseQuote(client,id){
  const quote=await readClosingQuote(client,id);
  if(!quote)return failure(404,'not_found');
  // R209: the agent close stays on the Loan Close (rule A, the v83 calculation verbatim); B, C and D are closed in the app.
  if(quote.eligible!==true||quote.rule!=='A')return refusal(quote.eligible===true?{reason:'type'}:quote);
  const {sourceVersion,businessDate,amount,planHash}=quote,rebate=await readCloseRebate(client,id,quote,businessDate);
  return {ok:true,value:{loanId:id,borrowerId:quote.borrowerId,sourceVersion,businessDate,amount,planHash,...closeSummary(quote),
    rebate:rebate&&{amount:rebate.amount,hasOpenLoan:rebate.hasOpenLoan,previousPath:rebate.previousPath,referrer:rebate.referrer,owedBefore:rebate.owedBefore,
      offset:rebate.offset&&{covered:rebate.offset.covered,payable:rebate.offset.payable}}}};
}
/** R110: the purpose a v10 command carries, as the command derives it: its principal entries, and forward for the loans of
 * the lines dated after the business date (a materialize entry names its loan; a recorded charge's loan is read). */
async function commandPurpose(client,businessDate,allocations,materialize,principal){
  const future=allocations.filter(line=>line.chargeDate>businessDate),named=new Map(materialize.map(row=>[row.chargeId,row.loanId]));
  const unknown=future.filter(line=>!named.has(line.chargeId)).map(line=>line.chargeId);
  const recorded=unknown.length?new Map((await client.query('SELECT "Row ID" AS id,"Ref Loans" AS loan FROM public."Charges" WHERE "Row ID"=ANY($1::text[])',[unknown])).rows.map(row=>[row.id,row.loan])):new Map();
  // R113: a settled loan's later charges are its Loan Close quote's lines, not pay forward (as the command derives it).
  const settled=new Set(principal.filter(row=>row.kind==='settle').map(row=>row.loanId));
  const loans=new Set(future.map(line=>named.get(line.chargeId)??recorded.get(line.chargeId)??null).filter(loan=>!settled.has(loan)));
  if(loans.has(null))return null;
  return {forward:loans.size>0,principal:principal.map(row=>({loanId:row.loanId,amount:row.amount})),loans:loans.size?[...loans].sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))):null};
}
// jsonb answers come back with their own key order; compare in the canonical command order.
const planLine=row=>({chargeId:row.chargeId,principal:row.principal,interest:row.interest,expectedPrincipalRemaining:row.expectedPrincipalRemaining,expectedInterestRemaining:row.expectedInterestRemaining,chargeDate:row.chargeDate});
// R118 v11: the 8-key line in the canonical command order (the late charge and its expected remaining).
const planLine8=row=>({chargeId:row.chargeId,principal:row.principal,interest:row.interest,lateCharge:row.lateCharge??'0',expectedPrincipalRemaining:row.expectedPrincipalRemaining,expectedInterestRemaining:row.expectedInterestRemaining,expectedLateChargeRemaining:row.expectedLateChargeRemaining??'0',chargeDate:row.chargeDate});
const lateLines=lines=>Array.isArray(lines)&&lines.some(row=>row&&typeof row==='object'&&Object.hasOwn(row,'lateCharge'));
const planEntry=row=>({loanId:row.loanId,chargeId:row.chargeId,chargeDate:row.chargeDate,principalDue:row.principalDue,interestDue:row.interestDue});
const planPrincipal=row=>({loanId:row.loanId,kind:row.kind,chargeId:row.chargeId,chargeDate:row.chargeDate,amount:row.amount,accruedInterest:row.accruedInterest,principalDue:row.principalDue});
// R113: a loan the plan settles is a settle entry; a request that reaches a loan's principal without settling it is blocked
// and has no entry, so the entries' comparison refuses it.
// R118: 8-key client lines (v11) compare whole; 6-key lines (v10) compare without the late keys and only while the plan
// pays no late charge (the SQL command refuses that v10 as selection_unavailable).
const samePlan=(plan,allocations,materialize,principal)=>!!plan&&plan.uncovered==='0'&&Array.isArray(plan.settles)
  &&(lateLines(allocations)?JSON.stringify(plan.allocations.map(planLine8))===JSON.stringify(allocations.map(planLine8))
   :plan.allocations.every(row=>(row.lateCharge??'0')==='0')&&JSON.stringify(plan.allocations.map(planLine))===JSON.stringify(allocations.map(planLine)))&&JSON.stringify(plan.materialize.map(planEntry))===JSON.stringify(materialize.map(planEntry))
  &&JSON.stringify(plan.principal.map(planPrincipal))===JSON.stringify(principal.map(planPrincipal));
// R075: one recognizer call per uploaded slip for a form session; rules are never cached.
const RECOGNITION_TTL_MS = 15 * 60 * 1000, RECOGNITION_CACHE_LIMIT = 64;
/** Retryable busy failures: lock codes, or the SQL try-lock RAISE texts (every current form grepped from database/migrations). */
// R095: the Partner roles that may record settlements (profit payouts).
export const SETTLEMENT_ROLES=Object.freeze(['A','B']);
export const commandBusy = error => ['55P03','40P01','57014'].includes(error?.code) || (error?.code === 'P0001' && /\b(?:is|are) busy; (?:sync and )?(?:retry|request)\b/.test(error?.message ?? ''));

/** DISPOSABLE candidate only. No ambient connection/config, service launcher or live permission. */
/**
 * @param {{pool:any,guardConnection:any,resolveReceipt?:any,fixture?:any,receiptAdapter?:any,sourceReceiptReader?:any,afterCommit?:any,ownerTesting?:boolean,reviewApp?:boolean,draftMode?:string,principalAllowed?:(principal:any)=>boolean,resolveActor?:any,actorIssuer?:string,recognizer?:any,now?:()=>number,igPhotos?:any,photoCleanup?:any}} options
 */
function buildStore({ pool, guardConnection, resolveReceipt, fixture, receiptAdapter, sourceReceiptReader, afterCommit, ownerTesting=false, reviewApp=false, draftMode='dev-owner-testing', principalAllowed=principal=>principal?.ok&&principal.email===OWNER_EMAIL&&typeof principal.subject==='string'&&!!principal.subject, resolveActor, actorIssuer=issuer, recognizer=null, now=Date.now, igPhotos=null, photoCleanup=null }) {
  // R226 B11: one bounded photo cleanup pass after a borrower write that may have left an account (unlink, reject, delete,
  // a changed username); a failure leaves the rows for the next pass (Muse's calls run one too).
  const sweepPhotos=async result=>{if(photoCleanup&&result?.ok){try{await photoCleanup({deadline:Date.now()+2000});}catch{/* The next pass retries. */}}return result;};
  /** @type {Map<string,{actorKey:string,expires:number,provider:string,model:string,result:any}>} */
  const recognitionCache = new Map();
  async function run(principal, operation, readonly = false, capability, wake = true) {
    if (!principalAllowed(principal)) return failure(403, 'access_denied');
    let client, committedResult, attempted = false, commitStarted = false, quarantine = false;
    const rollback = async () => { try { await client?.query('ROLLBACK'); } catch (error) { quarantine = true; throw error; } };
    try {
      client = await pool.connect();
      await client.query(readonly ? (capability==='receipt.read'?'BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY') : 'BEGIN');
      await client.query(statementTimeoutSql('command'));
      await client.query(lockTimeoutSql);
      await guardConnection(client);
      let actor;
      if(resolveActor) actor=await resolveActor(client,principal,capability??(readonly?'read':'command'));
      else {
        const rows=(await client.query('SELECT "Row ID" AS id FROM public."Partners" WHERE lower(btrim("Login Email"))=$1 LIMIT 2',[principal.email])).rows;
        if(rows.length===1)actor=canonicalActor({issuer:actorIssuer,subject:principal.subject,partnerId:rows[0].id,loginEmail:principal.email});
      }
      if(!actor){await rollback();return failure(403,'access_denied');}
      const result = await operation(client, actor, () => { attempted = true; });
      if (!result.ok) { await rollback(); return result; }
      // Timestamp successful viewed-source reads in their repeatable-read transaction.
      // Offline touches must never renew this source freshness.
      if(readonly&&result.value?.item){
        const stamp=(await client.query(`SELECT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "asOf",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS "businessDate"`)).rows[0];
        if(result.value.item.id&&result.value.item.version)Object.assign(result.value.item,stamp);
        if(result.value.item.source?.id&&result.value.item.source.version)Object.assign(result.value.item.source,stamp);
      }
      commitStarted = true;
      await client.query('COMMIT');
      const { value } = result;
      if (value.kind === 'conflict') return failure(409, 'command_conflict');
      if (!readonly && value.originalOutcome?.status === 'rejected') return { ...failure(422, 'command_rejected'), ...value };
      committedResult = { ok: true, status: 200, ...value };
    } catch (error) {
      if (commitStarted) quarantine = true;
      try { await rollback(); } catch { /* The failed rollback already quarantined this client. */ }
      if(error?.message==='invalid_request'&&!attempted&&!commitStarted&&!quarantine)return failure(400,'invalid_request');
      if (error?.code === '42501' && !commitStarted && !quarantine) return failure(403, 'access_denied');
      // DB-LOCK-01: a lock wait (55P03), deadlock victim (40P01), statement timeout (57014) or a SQL
      // try-lock refusal ("… is busy; retry" / "… are busy; sync and retry …", P0001) thrown before
      // COMMIT with a confirmed ROLLBACK applied nothing: the same request id is safe to resend.
      if (!readonly && commandBusy(error) && !commitStarted && !quarantine) return failure(409, 'command_busy');
      // Nothing is applied before COMMIT: a confirmed ROLLBACK is a known non-outcome even after the
      // write was attempted. Only a started COMMIT, or a failed ROLLBACK after the write was attempted,
      // leaves the outcome unknown (APP-PAY-06).
      logUnavailable('command_store_unavailable',error,{readonly});
      return failure(503, !readonly && (commitStarted || (attempted && quarantine)) ? 'command_outcome_unknown' : 'command_unavailable');
    } finally {
      try { client?.release(quarantine); } catch { /* Cleanup must not mask the intended unavailable/unknown outcome. */ }
    }
    // Outside the transaction catch and after releasing its client: a failed hint
    // must never turn an acknowledged COMMIT into an unknown financial outcome; committedResult
    // is already fixed and the wake cannot change it.
    // R107: the command service runs with request-based CPU, so the wake is handed off before the
    // response (CPU is throttled after it) and holds the reply at most HANDOFF_MS (2 s); a slower
    // wake keeps running to its own deadline. It has the post-commit budget (30 s, R090 batch 2),
    // not the browser's request deadline, and no response-bound abort signal: the notify worker
    // enqueues only with 11 s left after its cold start and cancels its pass if its caller hangs up.
    // The minute recovery worker owns any wake that still misses.
    if (!readonly && wake && afterCommit) {
      try { await afterCommit({deadline: Date.now() + WAKE_MS}); } catch { /* Recovery owns a missed wake. */ }
    }
    return committedResult;
  }
  return {
    async offlineDataset(principal,domain,signal,options={}){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!principalAllowed(principal))return failure(403,'access_denied');
      if(!offlineDomains.includes(domain)||![2,3].includes(options.protocol))return failure(400,'invalid_request');
      // R159: a reconciliation never queues and never runs while a walk runs or waits on this instance; the client
      // takes the 503 as a failed pass and retries later (RECONCILE_RETRY_MS).
      const lane=offlineReadLane(options.protocol,options.input),slot=lane==='reconcile'?{lane,wait:false,unless:['walk']}:{lane};
      // R196: the request clock of a delta starts when the request began to wait for its lane (requestStartedAt).
      try{return await withOfflineReadSlot(pool,signal,({waitMs})=>{const requestStartedAt=Date.now()-waitMs;if(waitMs>=OFFLINE_READ_WAIT_LOG_MS)log('INFO','offline_read_wait',{lane,waitMs,domain});return run(principal,async(client,actor)=>{
        // R197: the dataset readers send batched statements (many parents in one lateral read). PostgreSQL's JIT compiles
        // each of them (about 250 ms a statement on a DEV-scale database, against 2 ms to run it), so it is off for this
        // read transaction, as in the agent-conversations reader. SET LOCAL ends with the transaction: nothing stays on
        // the pooled connection, and no result changes.
        await client.query('SET LOCAL jit=off');
        try{return {ok:true,value:options.protocol===3?await readOfflineDatasetDelta(offlineReadClient(client,signal),actor,domain,options.input,{requestStartedAt}):await readOfflineDatasetChunk(offlineReadClient(client,signal),actor,domain,options.cursor??null)}}catch(error){if(error.message==='dataset_changed')return failure(409,'dataset_changed');if(error.message==='invalid_request')return failure(400,'invalid_request');throw error}},true)},slot)}
      catch(error){if(error.message==='offline_read_busy'){log('INFO','offline_reconcile',{domain,result:'busy'});return failure(503,'command_unavailable')}logUnavailable('offline_dataset_unavailable',error,{domain,protocol:options.protocol});return failure(503,'command_unavailable')}
    },
    async management(principal,kind,options){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>{const value=kind==='cash-position'?await readManagementPosition(client):kind==='cash-withdrawal'?await readCashWithdrawal(client,options):kind==='analytics-overview'?await readAnalyticsOverview(client):kind==='analytics-chart'?await readAnalyticsChart(client,options):kind==='analytics-validation'?await readManagementAnalytics(client,options):kind==='assessments'?await readManagementAssessments(client,options):kind==='openings'?await readManagementOpenings(client,options):await (['contributions','settlements','cash-movements'].includes(kind)?readManagementFinancial:readManagement)(client,kind,options);return options?.id&&!value.item?failure(404,'not_found'):{ok:true,value}},true)},
    async upcoming(principal,options={}){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>{try{return {ok:true,value:await readStandaloneUpcoming(client,options)}}catch(error){if(error.message==='business_date_changed')return failure(409,'business_date_changed');throw error}},true)},
    async recordList(principal,kind,options){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readRecordList(client,kind,options)}),true)},
    async dashboard(principal){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readDashboard(client)}),true)},
    async operation(principal,input){
      if(!ownerTesting)return failure(403,'access_denied');
      let command;try{command=canonicalOperation(input)}catch{return failure(400,'invalid_request')}
      return run(principal,async(client,actor,markAttempted)=>{
        // R095: settlements are the two Partners' (roles A and B) profit payouts. Any other Partner role (the DEV test
        // account's "Test") may not create, update, complete, reverse, cancel or settle-all one; nothing is attempted.
        if(command.operation.startsWith('settlement.')&&!SETTLEMENT_ROLES.includes((await client.query('SELECT "Partner Role" AS role FROM public."Partners" WHERE "Row ID"=$1',[actor.partnerId])).rows[0]?.role))return failure(403,'access_denied');
        let receipt=null;const existing=(await client.query('SELECT canonical_json FROM public.pwa_payment_commands WHERE request_id=$1 AND actor_issuer=$2 AND actor_subject=$3',[command.requestId,actor.issuer,actor.subject])).rows[0];
        if(existing){const stored=JSON.parse(existing.canonical_json);if(stored.contractVersion!==2||(stored.receipt?.receiptId??null)!==command.receiptId)return failure(409,'command_conflict');receipt=stored.receipt;}
        else if(command.receiptId){if(typeof resolveReceipt!=='function')return failure(422,'receipt_unsupported');let bound;try{bound=await resolveReceipt({receiptId:command.receiptId,requestId:command.requestId,actor})}catch{return failure(503,'receipt_unavailable')}try{if(!bound||Object.keys(bound).sort().join(',')!=='actor,descriptor,requestId'||bound.requestId!==command.requestId||JSON.stringify(canonicalActor(bound.actor))!==JSON.stringify(actor))return failure(422,'receipt_unavailable');receipt=canonicalReceipt(bound.descriptor);if(receipt?.receiptId!==command.receiptId)return failure(422,'receipt_unavailable')}catch{return failure(422,'receipt_unavailable')}}
        let identity;try{identity=operationIdentity(command,actor,receipt)}catch{return failure(400,'invalid_request')}
        // Mandatory borrower name (W5 owner rule); a recorded request still replays its stored outcome.
        if(!existing&&borrowerNameMissing(command))return failure(422,'borrower_name_required');
        markAttempted();const value=(await client.query('SELECT public.pwa_submit_operation_v2($1) AS result',[identity.canonicalJson])).rows[0].result;
        if(!existing&&value?.originalOutcome?.status==='applied'&&await loanBorrowerNameMissing(client,command))return failure(422,'borrower_name_required');
        return {ok:true,value}}).then(result=>result.code==='command_outcome_unknown'?{...result,code:'operation_outcome_unknown'}:result)
        .then(result=>command.operation.startsWith('borrower.')&&command.operation!=='borrower.create'?sweepPhotos(result):result);
    },
    async operationStatus(principal,id){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!uuid.test(id??''))return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>({ok:true,value:(await client.query('SELECT public.pwa_operation_status_v2($1,$2,$3) AS result',[id,actor.issuer,actor.subject])).rows[0].result}),true);
    },
    async loanOptions(principal){
      if(!ownerTesting)return failure(403,'access_denied');
      return run(principal,async client=>({ok:true,value:{businessDate:(await client.query(BUSINESS_TODAY_QUERY)).rows[0].day,accounts:(await client.query(`SELECT a."Row ID" AS id,a."Account Label" AS label,a."Default Account" AS "isDefault",a."Ref Cash Holder" AS "holderId",a."Active" AS active,h."Active" AS "holderActive" FROM public."Cash Accounts" a JOIN public."Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Active" IS TRUE AND h."Active" IS TRUE AND h."Row ID"='ch:lisa' ORDER BY a."Sort Order",a."Row ID" COLLATE "C"`)).rows}}),true);
    },
    async loanClosePreview(principal,id){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async client=>{
        const quote=await readClosingQuote(client,id);
        if(!quote)return failure(404,'not_found');
        if(quote.eligible!==true)return refusal(quote);
        const accounts=(await client.query(`SELECT a."Row ID" id,a."Account Label" label FROM public."Cash Accounts" a JOIN public."Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Active" IS TRUE AND h."Active" IS TRUE ORDER BY a."Sort Order",a."Row ID" COLLATE "C"`)).rows;
        const {sourceVersion,businessDate,amount,planHash}=quote,standard=quote.rule==='A';
        const rebate=await readCloseRebate(client,id,quote,businessDate);
        // R209: rule A is the Loan Close payment; B and C post a Selected Charges payment over the plan (no target charge or loan).
        return {ok:true,value:{sourceVersion,businessDate,amount,planHash,...closeSummary(quote),rule:quote.rule,basis:quote.basis??null,closingCharge:quote.closingCharge??null,accounts,rebate,
          plan:{borrowerId:quote.borrowerId,amountReceived:amount,allocations:quote.allocations,allocationMethod:standard?'Loan Close':'Selected Charges',targetChargeId:standard?quote.targetChargeId:null,targetLoanId:standard?id:null,cashAccountId:null,paymentDate:businessDate,paymentMethod:null}}};
      },true);
    },
    // R136 (V138): the rollover preview (quote, the original loan's terms, Lisa's accounts); 404 for an unknown loan.
    async loanRolloverPreview(principal,id,{day=null,penalty=null}={}){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async client=>{try{const value=await readLoanRolloverPreview(client,id,{day,penalty});return value?{ok:true,value}:failure(404,'not_found')}catch(error){if(error.message==='invalid_request')return failure(400,'invalid_request');throw error}},true);
    },
    async preferences(principal){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async(client,actor)=>({ok:true,value:await readPreferences(client,actor)}),true)},
    async cashOverview(principal){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readCashOverview(client)}),true)},
    async cashStatement(principal,options){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>{try{return {ok:true,value:await readCashStatement(client,options)}}catch(error){if(error.message==='invalid_request')return failure(400,'invalid_request');throw error}},true)},
    async expenseRecord(principal,id){if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');return run(principal,async client=>{const item=await readExpenseRecord(client,id);return item?{ok:true,value:{item}}:failure(404,'not_found')},true)},
    async expenseOptions(principal){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readExpenseOptions(client)}),true)},
    async expenses(principal,options){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readExpensePage(client,options)}),true)},
    // R129 (V137): the Referrers page, a referrer's detail and one rebate settlement (the expense reads' access gate).
    async referrers(principal,options={}){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>({ok:true,value:await readReferrers(client,options)}),true)},
    async referrerRecord(principal,id){if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');return run(principal,async client=>{const value=await readReferrerRecord(client,id);return value?{ok:true,value}:failure(404,'not_found')},true)},
    // R184 (V155): the offset preview of Pay rebates (read only; the plan the command recomputes and compares by hash).
    async referrerOffsetPreview(principal,id,amount){if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');return run(principal,async client=>{try{const value=await readRebateOffsetPreview(client,id,amount);return value?{ok:true,value}:failure(404,'not_found')}catch(error){if(error.message==='invalid_request')return failure(400,'invalid_request');throw error}},true)},
    async rebateSettlementRecord(principal,id){if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');return run(principal,async client=>{const value=await readRebateSettlement(client,id);return value?{ok:true,value}:failure(404,'not_found')},true)},
    async paymentImage(principal,id,source='preferred'){
      if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id)||!['preferred','manual','agent'].includes(source))return failure(400,'invalid_request');
      const sql='SELECT "Uploaded Receipt" manual,"Receipt Image" agent,"IG Receipt ID" AS "agentReceiptId","Receipt Received At"::text AS "agentReceivedAt" FROM public."Payments" WHERE "Row ID"=$1';
      const selectKind=value=>source==='preferred'?(typeof value.manual==='string'&&value.manual.trim()?'manual':'agent'):source;
      // Phase 1: resolve the reference in a short transaction and release the client.
      const first=await run(principal,async(client,actor)=>{
        const row=(await client.query(sql,[id])).rows[0];if(!row)return failure(404,'not_found');
        const kind=selectKind(row),reference=row[kind];
        if(typeof reference!=='string'||!reference.trim())return failure(404,'receipt_not_found');
        if(typeof sourceReceiptReader!=='function')return failure(503,'receipt_unavailable');
        return {ok:true,value:{row,kind,reference,actor}};
      },true,'receipt.read');
      if(!first.ok)return first;
      const {row,kind,reference,actor}=first;
      // Phase 2: download outside any transaction, so a slow object read never holds a pool slot.
      let value;
      try{value=await sourceReceiptReader(reference,kind,row)}
      catch(error){return failure(error.message==='receipt_reference_unsupported'?422:503,error.message==='receipt_reference_unsupported'?'receipt_reference_unsupported':'receipt_unavailable')}
      // Phase 3: re-check the row and the actor after the download, exactly as before.
      const second=await run(principal,async(client,freshActor)=>{
        const current=(await client.query(sql,[id])).rows[0];
        if(!current||selectKind(current)!==kind||current[kind]!==reference||(kind==='agent'&&(current.agentReceiptId!==row.agentReceiptId||current.agentReceivedAt!==row.agentReceivedAt)))return failure(503,'receipt_unavailable');
        if(JSON.stringify(freshActor)!==JSON.stringify(actor))return failure(403,'access_denied');
        return {ok:true,value};
      },true,'receipt.read');
      return second;
    },
    /** R202: the Review page switch. The handler answers 404 on every reviewer route while it is off, before authentication. */
    reviewAppEnabled:reviewApp===true,
    /** R202 (V158): the Review page's items for a Reviewer (pwa_review_items_v1): the open ones and those closed in the
     *  last seven days, or one by id. Capability read; SQL refuses a non-reviewer (42501). 404 while the switch is off. */
    async reviewItems(principal,id=null){
      if(!reviewApp)return failure(404,'not_found');
      if(id!==null&&(typeof id!=='string'||!REVIEW_ITEM_ID.test(id)))return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>{
        try{
          const value=(await client.query('SELECT public.pwa_review_items_v1($1::jsonb,$2::text) AS value',[JSON.stringify(actor),id])).rows[0]?.value;
          if(id===null?!Array.isArray(value?.items):!value?.item||typeof value.item!=='object')throw Error('Unexpected review items result');
          // reviewer:true marks the list answer: the PWA shows the Review page only on this exact answer (never on a generic one).
          return {ok:true,value:id===null?{reviewer:true,items:value.items}:{item:value.item}};
        }catch(error){
          if(error?.code==='P0002')return failure(404,'not_found');
          if(error?.code==='22023')return failure(400,'invalid_request');
          throw error;
        }
      },true,'read');
    },
    /** R202: the slip image of a review item, in the three phases of paymentImage: the locator and the row's digest in a
     *  short transaction, the download outside any transaction, then the same actor and the same digest again. The
     *  locator never reaches the PWA. */
    async reviewImage(principal,id){
      if(!reviewApp)return failure(404,'not_found');
      if(typeof id!=='string'||!REVIEW_ITEM_ID.test(id))return failure(400,'invalid_request');
      const read=async(client,actor)=>{
        try{await client.query('SELECT public.pwa_review_items_v1($1::jsonb,$2::text) AS value',[JSON.stringify(actor),id]);}
        catch(error){if(error?.code==='P0002')return null;throw error;}
        return (await client.query(`SELECT payload->'image' AS image,payload_sha256 AS sha FROM public.pwa_review_items WHERE id=$1`,[id])).rows[0]??null;
      };
      const first=await run(principal,async(client,actor)=>{
        const row=await read(client,actor),image=row?.image;
        if(!image||typeof image!=='object'||typeof image.objectKey!=='string'||typeof image.receiptId!=='string'||!Number.isFinite(Number(image.capturedAt)))return failure(404,'not_found');
        if(typeof sourceReceiptReader!=='function')return failure(503,'receipt_unavailable');
        return {ok:true,value:{image,sha:row.sha,actor}};
      },true,'receipt.read');
      if(!first.ok)return first;
      const {image,sha,actor}=first;
      let value;
      try{
        const captured=new Date(Number(image.capturedAt)*1000);
        if(!Number.isFinite(captured.getTime()))throw Error('receipt_unavailable');
        value=await sourceReceiptReader('//'+image.objectKey,'agent',{agentReceiptId:image.receiptId,agentReceivedAt:captured.toISOString().slice(0,19).replace('T',' ')});
        // The reader of either environment caps the object; the item's own image is never larger than 5 MB to the PWA.
        if(!Buffer.isBuffer(value?.bytes)||value.bytes.length>5242880||typeof value.mimeType!=='string')throw Error('receipt_unavailable');
      }catch(error){return failure(error?.message==='receipt_reference_unsupported'?422:503,error?.message==='receipt_reference_unsupported'?'receipt_reference_unsupported':'receipt_unavailable')}
      return run(principal,async(client,freshActor)=>{
        const current=await read(client,freshActor);
        if(JSON.stringify(freshActor)!==JSON.stringify(actor)||!current||current.sha!==sha)return failure(403,'access_denied');
        return {ok:true,value:{bytes:value.bytes,mimeType:value.mimeType}};
      },true,'receipt.read');
    },
    /** R202: a Reviewer's answer from the app (pwa_request_review_decision_v1). The body is exactly {requestId, code} plus
     *  borrowerId with code designate; the Partner is the server-resolved actor. The integration agent applies the answer
     *  and reports the outcome; a repeat of the same requestId is a replay. No notification wake. */
    async requestReviewDecision(principal,id,input){
      if(!reviewApp)return failure(404,'not_found');
      const designate=input?.code==='designate';
      if(typeof id!=='string'||!REVIEW_ITEM_ID.test(id)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!==(designate?'borrowerId,code,requestId':'code,requestId')
        ||typeof input.requestId!=='string'||!uuid.test(input.requestId)||typeof input.code!=='string'||input.code.length>16||!REVIEW_CODE.test(input.code)||(designate&&!validBorrowerId(input.borrowerId)))return failure(400,'invalid_request');
      const command=JSON.stringify({command:{schemaVersion:1,itemId:id,requestId:input.requestId.toLowerCase(),code:input.code,...(designate?{borrowerId:input.borrowerId}:{})}});
      return run(principal,async(client,actor)=>{
        try{
          const value=(await client.query('SELECT public.pwa_request_review_decision_v1($1::jsonb,$2) AS value',[JSON.stringify(actor),command])).rows[0]?.value;
          let item=null;
          try{item=(await client.query('SELECT public.pwa_review_items_v1($1::jsonb,$2::text) AS value',[JSON.stringify(actor),id])).rows[0]?.value?.item??null;}
          catch(error){if(error?.code!=='P0002')throw error;}
          if(['waiting','accepted','refused'].includes(value?.status)&&typeof value.requestId==='string')
            return {ok:true,value:{decision:value.status,requestId:value.requestId,...(typeof value.outcome==='string'?{outcome:value.outcome}:{}),item}};
          if(value?.status==='already_decided')return {...failure(409,'already_decided'),decidedBy:value.decidedBy??null,channel:value.channel??null,item};
          if(['expired','answers_off'].includes(value?.status))return {...failure(409,value.status),item};
          if(value?.status==='rejected'&&['code_not_offered','designation_closed','borrower_not_eligible'].includes(value.code))return {...failure(422,value.code),item};
          throw Error('Unexpected review decision result');
        }catch(error){
          if(error?.code==='P0002')return failure(404,'not_found');
          if(error?.code==='22023')return failure(400,'invalid_request');
          throw error;
        }
      },false,'command',false);
    },
    /** R165: ask for the borrower's group chat summary to be refreshed now (V150, pwa_request_group_chat_refresh_v1). The
     *  Partner is the server-resolved actor only; the body is exactly {}. Capability read, as the seen mark: a display hint,
     *  nothing financial reads it, and the integration agent serves it. Answers accepted (a new request), pending (an open
     *  request younger than 10 minutes: the same requestId, so a repeat tap is harmless) or recent (completed less than 60
     *  seconds ago), each with requestId, requestedAt, completedAt and outcome. No notification wake. Not gated on
     *  ownerTesting: every signed-in member the policy gives the read capability may ask. */
    async requestChatRefresh(principal,id,input){
      if(!validBorrowerId(id)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>{
        try{
          const value=(await client.query('SELECT public.pwa_request_group_chat_refresh_v1($1::jsonb,$2::text) AS value',[JSON.stringify(actor),id])).rows[0]?.value;
          const stamp=item=>typeof item==='string'&&Number.isFinite(Date.parse(item));
          if(!value||!['accepted','pending','recent'].includes(value.kind)||typeof value.requestId!=='string'||!stamp(value.requestedAt)
            ||(value.completedAt!==null&&!stamp(value.completedAt))||(value.outcome!==null&&!['stored','unchanged','cleared','no_group','failed'].includes(value.outcome)))throw Error('Unexpected group chat refresh result');
          return {ok:true,value:{kind:value.kind,requestId:value.requestId,requestedAt:value.requestedAt,completedAt:value.completedAt,outcome:value.outcome}};
        }catch(error){
          if(error?.code==='P0002')return failure(404,'not_found');
          if(error?.code==='22023')return failure(400,'invalid_request');
          throw error;
        }
      },false,'read',false);
    },
    /** R149: the signed-in user's own "group chat summary seen" value (V147, pwa_mark_group_chat_seen_v1). The Partner is
     *  the server-resolved actor only; the body is exactly {lastMessageAt:"<ISO UTC, Z>"}. Capability read: the row is the
     *  reader's own display hint, nothing financial reads it. Idempotent and forward only, so a resend is always safe.
     *  No notification wake: nothing here enqueues a notification.
     *  Not gated on ownerTesting (unlike the business reads and commands around it): every signed-in member the policy
     *  gives the read capability may record its own value; run() still checks the principal and resolves the actor. */
    async markChatSeen(principal,id,input){
      if(!validBorrowerId(id)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join(',')!=='lastMessageAt'||typeof input.lastMessageAt!=='string'
        ||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(input.lastMessageAt)||!Number.isFinite(Date.parse(input.lastMessageAt)))return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>{
        try{
          const value=(await client.query('SELECT public.pwa_mark_group_chat_seen_v1($1::jsonb,$2::text,$3::timestamptz) AS value',[JSON.stringify(actor),id,input.lastMessageAt])).rows[0]?.value;
          if(!value||!['stored','unchanged','ignored'].includes(value.kind))throw Error('Unexpected group chat seen result');
          return {ok:true,value:{kind:value.kind,seenAt:typeof value.seenAt==='string'?value.seenAt:null}};
        }catch(error){
          if(error?.code==='P0002')return failure(404,'not_found');
          if(error?.code==='22023')return failure(400,'invalid_request');
          throw error;
        }
      },false,'read',false);
    },
    async collectionReceipts(principal,id,options){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>{try{return {ok:true,value:await readCollectionReceipts(client,id,options)}}catch(error){if(['invalid_request','selection_changed','business_date_changed'].includes(error.message))return failure(error.message==='invalid_request'?400:409,error.message);throw error}},true);},
    async paymentRecord(principal,id,{preview=false,targetLoanId=null,paymentDate=null,proposedBorrowerId=null}={}){
      if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async client=>{try{const item=await (preview?readPaymentCorrectionPreview:readPaymentRecord)(client,id,{targetLoanId,paymentDate,proposedBorrowerId});return item?{ok:true,value:{item}}:failure(404,'not_found')}catch(error){if(error.message==='invalid_request')return failure(400,'invalid_request');throw error}},true);
    },
    async chargeRecord(principal,id){
      if(!ownerTesting)return failure(403,'access_denied');if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async client=>{const item=await readChargeRecord(client,id);return item?{ok:true,value:{item}}:failure(404,'not_found')},true);
    },
    async loanRelated(principal,id,kind,options={}){if(!ownerTesting)return failure(403,'access_denied');return run(principal,async client=>{const value=await readLoanRelated(client,id,kind,options);return value?{ok:true,value}:failure(404,'not_found')},true)},
    async loanRecord(principal,id){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async client=>{const item=await readLoanRecord(client,id);return item?{ok:true,value:{item}}:failure(404,'not_found')},true);
    },
    async borrowerRecord(principal,id,operation='read',input){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(id))return failure(400,'invalid_request');
      return run(principal,async(client,_actor,markAttempted)=>{
        if(operation==='read'){const item=await readBorrowerRecord(client,id);return item?{ok:true,value:{item}}:failure(404,'not_found');}
        return mutateBorrowerRecord(client,operation,id,input,markAttempted);
      },operation==='read').then(result=>result.code==='command_outcome_unknown'?{...result,code:'record_outcome_unknown'}:result)
        .then(result=>['edit','delete'].includes(operation)?sweepPhotos(result):result);
    },
    /** R226 B11: the accounts Muse flagged, across borrowers, for Will's "Accounts to Confirm" (V170). */
    async pendingIgAccounts(principal){
      if(!ownerTesting)return failure(403,'access_denied');
      return run(principal,async client=>({ok:true,value:await readPendingIgAccounts(client)}),true);
    },
    /** R226 B11: the primary account's profile photo of a borrower, in the three phases of reviewImage: the account and its
     *  digest (the version asked must be the current one), the download outside any transaction (bytes checked against
     *  the digest), then the same actor and digest again. 404 without a photo; the object name never reaches the PWA. */
    async borrowerAvatar(principal,id,version){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(id)||typeof version!=='string'||!/^[0-9a-f]{16}$/.test(version))return failure(400,'invalid_request');
      const read=async client=>{
        if((await client.query(`SELECT ${IG_ACCOUNTS_READY} AS ready`)).rows[0]?.ready!==true)return null;
        return (await client.query(`SELECT t.id,t.photo_sha256 AS sha,t.photo_content_type AS "mimeType" FROM public.borrower_ig_accounts t
          WHERE t.borrower_id=$1 AND t.state='linked' AND t.position=1 AND t.photo_sha256 IS NOT NULL`,[id])).rows[0]??null;
      };
      const first=await run(principal,async(client,actor)=>{
        const row=await read(client);
        if(!row||avatarVersionOf(row.sha)!==version||!['image/jpeg','image/png'].includes(row.mimeType))return failure(404,'not_found');
        if(!igPhotos)return failure(503,'command_unavailable');
        return {ok:true,value:{row,actor}};
      },true);
      if(!first.ok)return first;
      const {row,actor}=first;let bytes;
      try{bytes=await igPhotos.get(row.id);}catch(error){logUnavailable('ig_photo_unavailable',error);return failure(503,'command_unavailable');}
      if(!Buffer.isBuffer(bytes)||sha256Hex(bytes)!==row.sha)return failure(404,'not_found');
      return run(principal,async(client,freshActor)=>{
        const current=await read(client);
        if(JSON.stringify(freshActor)!==JSON.stringify(actor))return failure(403,'access_denied');
        if(current?.id!==row.id||current.sha!==row.sha)return failure(404,'not_found');
        return {ok:true,value:{bytes,mimeType:row.mimeType}};
      },true);
    },
    async borrowerOptions(principal,query=""){
      if(!ownerTesting)return failure(403,'access_denied');
      if(typeof query!=='string'||query.length>100)return failure(400,'invalid_request');
      // Every matching borrower is returned; the safety cap only marks an over-large result so the picker can ask for a narrower search.
      // R140 (V143): isReferrer tags a referrer in the expense payee search (Echo EXP-PEND-19).
      return run(principal,async client=>{const rows=(await client.query('SELECT b."Row ID" AS id,b."Borrower Name" AS label,b."Description" AS description,EXISTS(SELECT 1 FROM public."Borrowers" x WHERE x."Ref Referrer"=b."Row ID" AND x."Row ID"<>b."Row ID") AS "isReferrer" FROM public."Borrowers" b WHERE strpos(lower(coalesce(b."Borrower Name",$2)),lower($1))>0 OR strpos(lower(coalesce(b."Description",$2)),lower($1))>0 ORDER BY b."Borrower Name" NULLS LAST,b."Row ID" COLLATE "C" LIMIT $3',[query,'',borrowerOptionLimit+1])).rows;return {ok:true,value:{referrers:rows.slice(0,borrowerOptionLimit),...(rows.length>borrowerOptionLimit?{truncated:true}:{}),accounts:(await client.query('SELECT a."Row ID" AS id,a."Account Label" AS label FROM public."Cash Accounts" a JOIN public."Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Active" IS TRUE AND h."Active" IS TRUE ORDER BY a."Sort Order",a."Row ID" COLLATE "C"')).rows}}},true);
    },
    async submit(principal, input) {
      let command;
      try { command = canonicalCommand(input); } catch { return failure(400, 'invalid_request'); }
      return run(principal, async (client, actor, markAttempted) => {
        const existing = (await client.query('SELECT canonical_json FROM public.pwa_payment_commands WHERE request_id=$1 AND actor_issuer=$2 AND actor_subject=$3', [command.requestId, actor.issuer, actor.subject])).rows[0];
        let receipt = null;
        if (existing) {
          const original = JSON.parse(existing.canonical_json);
          if (original.command.receiptId !== command.receiptId || JSON.stringify(original.actor) !== JSON.stringify(actor)) return failure(409, 'command_conflict');
          receipt = original.receipt;
          let candidate;try{candidate=commandIdentity(command,actor,receipt)}catch{return failure(400,'invalid_request')}
          if (candidate.canonicalJson !== existing.canonical_json) return failure(409, 'command_conflict');
        } else {
          // R101/R110: the synthetic fixture route never books a projected charge (v9) or a pay-forward plan (v10).
          if (fixture && (command.schemaVersion===9 || command.schemaVersion===10 || (command.schemaVersion===11&&(command.materialize.length>0||command.principal.length>0)) || command.borrowerId!==fixture.borrowerId || !fixture.cashAccountIds.includes(command.cashAccountId)
            || (command.schemaVersion>=6?command.allocations.map(row=>row.chargeId):command.selectedChargeIds).some(id=>!fixture.chargeIds.includes(id)))) return failure(403,'access_denied');
        }
        if (!existing && command.receiptId !== null) {
          if (typeof resolveReceipt !== 'function') return failure(422, 'receipt_unsupported');
          let bound;
          try { bound = await resolveReceipt({ receiptId: command.receiptId, requestId: command.requestId, actor }); }
          catch { return failure(503, 'receipt_unavailable'); }
          try {
            if (!bound || Object.keys(bound).sort().join(',')!=='actor,descriptor,requestId')return failure(422,'receipt_unavailable');
            if (bound.requestId !== command.requestId || JSON.stringify(canonicalActor(bound.actor)) !== JSON.stringify(actor)) return failure(422, 'receipt_unavailable');
            receipt = canonicalReceipt(bound.descriptor);
            if (receipt?.receiptId !== command.receiptId) return failure(422, 'receipt_unavailable');
          } catch { return failure(422, 'receipt_unavailable'); }
        }
        let identity;try{identity=commandIdentity(command,actor,receipt)}catch{return failure(400,'invalid_request')}
        // R110: a v10 plan books and pays on the business day only (the SQL command refuses other days as 22023 too).
        if(!existing&&[10,11].includes(command.schemaVersion)&&!payForwardDayAllowed(command,(await client.query(BUSINESS_TODAY_QUERY)).rows[0].day))return failure(400,'invalid_request');
        markAttempted();
        const value = (await client.query('SELECT public.pwa_submit_selected_charges_v1($1) AS result', [identity.canonicalJson])).rows[0].result;
        return { ok: true, value };
      });
    },
    async draft(principal, borrowerId, options={}) {
      if (!ownerTesting&&(!fixture || borrowerId!==fixture.borrowerId)) return failure(403,'access_denied');
      if(typeof borrowerId!=='string'||!borrowerId||Buffer.byteLength(borrowerId)>256)return failure(400,'invalid_request');
      return run(principal,async client=>{
        const value=ownerTesting?await readOwnerPaymentDraft(client,borrowerId,{...options,mode:draftMode}):await readPaymentDraft(client,fixture);
        return value.draftError?failure(value.status,value.draftError):{ok:true,value};
      },true);
    },
    async selectAll(principal,borrowerId,input){
      if(!input||Array.isArray(input)||Object.keys(input).length)return failure(400,'invalid_request');
      const result=await this.draft(principal,borrowerId,{limit:100,all:true});
      if(!result.ok)return result;
      if(result.nextCursor||result.charges.length>10000)return failure(422,'selection_limit_exceeded');
      return {...result,total:result.charges.reduce((sum,row)=>sum+BigInt(row.amountRemaining),0n).toString()};
    },
    async autoAssign(principal,borrowerId,input){
      // R118: {lineVersion: 11} asks for 8-key lines (interest, then late charge, then principal, for a v11 command); without
      // it the lines keep the 6-key shape of earlier clients and leave any late charge unpaid, as their command would.
      const keys=input&&typeof input==='object'&&!Array.isArray(input)?Object.keys(input).sort().join(','):'';
      if(!input||!['amountReceived','amountReceived,lineVersion'].includes(keys)||(keys.endsWith('lineVersion')&&input.lineVersion!==11)||typeof input.amountReceived!=='string'||!/^[1-9][0-9]{0,16}$/.test(input.amountReceived)||BigInt(input.amountReceived)>92233720368547758n)return failure(400,'invalid_request');
      const result=await this.draft(principal,borrowerId,{limit:100,all:true});if(!result.ok)return result;
      if(result.nextCursor||result.charges.length>10000)return failure(422,'selection_limit_exceeded');
      let remaining=BigInt(input.amountReceived);const allocations=[];
      for(const row of [...result.charges].sort((a,b)=>b.chargeDate.localeCompare(a.chargeDate)||Buffer.compare(Buffer.from(b.id),Buffer.from(a.id)))){
        const late=input.lineVersion===11,p=BigInt(row.principalRemaining),i=BigInt(row.interestRemaining),l=late?BigInt(row.lateChargeRemaining??'0'):0n;
        const interest=remaining<i?remaining:i;remaining-=interest;const lateCharge=remaining<l?remaining:l;remaining-=lateCharge;const principal=remaining<p?remaining:p;remaining-=principal;
        if(principal+interest+lateCharge>0n)allocations.push(late?{chargeId:row.id,principal:principal.toString(),interest:interest.toString(),lateCharge:lateCharge.toString(),expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:row.lateChargeRemaining??'0',chargeDate:row.chargeDate}
          :{chargeId:row.id,principal:principal.toString(),interest:interest.toString(),expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,chargeDate:row.chargeDate});
      }
      allocations.sort((a,b)=>Buffer.compare(Buffer.from(a.chargeId),Buffer.from(b.chargeId)));
      // R110: money beyond what is due gets previews of the remainder choices (nothing is chosen): pay forward, and repay
      // principal per eligible loan with the whole remainder (after a booked charge's accrued interest).
      const remainder=remaining>0n&&ownerTesting?await this.remainderPreview(principal,borrowerId,input.amountReceived):undefined;
      return {...result,allocations,amountReceived:input.amountReceived,allocated:(BigInt(input.amountReceived)-remaining).toString(),unallocated:remaining.toString(),...(remainder?{remainder}:{})};
    },
    async remainderPreview(principal,borrowerId,amountReceived){
      const result=await run(principal,async client=>{
        const forward=await readPayForwardPlan(client,borrowerId,amountReceived,{forward:true,principal:[],loans:null});
        // No plan function (before V121): an empty value, which the unwrap below reads as no preview (run() reads value.kind).
        if(!forward)return {ok:true,value:{}};
        const options=[];
        for(const option of (forward.options??[]).slice(0,PRINCIPAL_PREVIEW_LIMIT)){
          // R113: a loan only a settle can take (kind null) is offered with its payoff remainder; settles: the request reaches
          // the outstanding principal (it settles at exactly the payoff remainder, else it is blocked).
          const settleOnly=option.kind===null||option.kind===undefined;
          const amount=settleOnly?BigInt(option.payoffRemainder??'0'):BigInt(forward.remainder)-BigInt(option.accruedInterest);if(amount<=0n)continue;
          const plan=await readPayForwardPlan(client,borrowerId,amountReceived,{forward:false,principal:[{loanId:option.loanId,amount:amount.toString()}],loans:null});
          options.push({loanId:option.loanId,amount:amount.toString(),settles:plan.settles.includes(option.loanId),entry:plan.principal[0]??null,
            payoffRemainder:option.payoffRemainder??null,settlesWith:option.settlesWith??null,...(settleOnly?{settleOnly:true}:{})});
        }
        // R113 "Repay principal": the remainder over the loans in Row ID order: a loan whose payoff remainder fits settles, the
        // rest flows to the next loan (partial principal when the loan takes it), what is left stays uncovered (Review waits).
        let left=BigInt(forward.remainder);const requests=[];
        for(const option of forward.options??[]){
          if(left<=0n||requests.length>=20)break;
          const payoff=typeof option.payoffRemainder==='string'?BigInt(option.payoffRemainder):null;
          if(payoff!==null&&payoff>0n&&left>=payoff){requests.push({loanId:option.loanId,amount:payoff.toString()});left-=payoff;continue;}
          if(option.kind==='raise'||option.kind==='book'){const part=left-BigInt(option.accruedInterest);if(part>0n&&part<BigInt(option.outstanding)){requests.push({loanId:option.loanId,amount:part.toString()});left=0n;}}
        }
        let repay=null;
        if(requests.length){const purpose={forward:false,principal:requests,loans:null};const plan=await readPayForwardPlan(client,borrowerId,amountReceived,purpose);
          repay={purpose,settles:plan.principal.filter(entry=>entry.kind==='settle').map(entry=>entry.loanId),uncovered:plan.uncovered};}
        return {ok:true,value:{amount:forward.remainder,loans:await loanLabels(client,borrowerId),forward:{rows:forward.forward,paidThrough:forward.paidThrough,uncovered:forward.uncovered,blocked:forward.blocked},principal:options,repay}};
      },true);
      // run() spreads the operation's value into its result: unwrap it (an empty value is no preview, e.g. before V121).
      if(!result.ok)return undefined;const {ok:_ok,status:_status,...value}=result;return Object.keys(value).length?value:undefined;
    },
    async plan(principal,borrowerId,input){
      if(!ownerTesting)return failure(403,'access_denied');
      if(!validBorrowerId(borrowerId)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='amountReceived,purpose'||typeof input.amountReceived!=='string'||!WHOLE.test(input.amountReceived)||BigInt(input.amountReceived)>92233720368547758n)return failure(400,'invalid_request');
      const purpose=payForwardPurpose(input.purpose);if(!purpose)return failure(400,'invalid_request');
      return run(principal,async client=>{
        const blocked=(await client.query(`SELECT EXISTS(SELECT 1 FROM public."Payments" WHERE "Ref Borrower"=$1 AND "Status" IN ('Processing','Error')) AS blocked`,[borrowerId])).rows[0].blocked;
        if(blocked)return failure(409,'payment_requires_reconciliation');
        if(!(await client.query('SELECT 1 FROM public."Borrowers" WHERE "Row ID"=$1',[borrowerId])).rowCount)return failure(404,'not_found');
        const businessDate=(await client.query(BUSINESS_TODAY_QUERY)).rows[0].day;
        let plan;try{plan=await readPayForwardPlan(client,borrowerId,input.amountReceived,purpose)}catch(error){if(error?.code==='22023')return failure(400,'invalid_request');throw error}
        return {ok:true,value:{businessDate,purpose,plan,loans:plan?await loanLabels(client,borrowerId):{},closes:plan?await settleCloses(client,plan,businessDate):{}}};
      },true);
    },
    async review(principal,borrowerId,input){
      const planKeys=input&&!Array.isArray(input)&&typeof input==='object'?Object.keys(input).sort().join(','):'';
      // R118 v11: 8-key lines; with both lists empty the command is a plain selected-charges payment (no plan recompute).
      const late=lateLines(input?.allocations),plainV11=late&&planKeys==='allocations,amountReceived,materialize,principal'&&Array.isArray(input.materialize)&&!input.materialize.length&&Array.isArray(input.principal)&&!input.principal.length;
      if(planKeys==='allocations,amountReceived,materialize,principal'&&!plainV11){
        // R110 v10: the whole plan is recomputed with the purpose the command will derive and must be equal (else plan_changed).
        if(!ownerTesting)return failure(403,'access_denied');
        let allocations,materialize,lines;try{allocations=canonicalAllocationPlan(input.amountReceived,input.allocations,{late});materialize=canonicalMaterializePlan(input.materialize,allocations,{several:true});lines=canonicalPrincipalPlan(input.principal,allocations);if(!materialize.length&&!lines.length)throw Error()}catch{return failure(400,'invalid_request')}
        const result=await this.draft(principal,borrowerId,{selectedChargeIds:allocations.map(row=>row.chargeId),limit:100,scope:'all'});if(!result.ok)return result;
        const fresh=await run(principal,async client=>{
          const purpose=await commandPurpose(client,result.businessDate,allocations,materialize,lines);
          const plan=purpose?await readPayForwardPlan(client,borrowerId,input.amountReceived,purpose):null;
          return {ok:true,value:{purpose,plan,businessDate:(await client.query(BUSINESS_TODAY_QUERY)).rows[0].day}};
        },true);
        if(!fresh.ok)return fresh;
        if(fresh.businessDate!==result.businessDate||!samePlan(fresh.plan,allocations,materialize,lines))return {...failure(409,'plan_changed'),charges:result.charges,upcoming:result.upcoming??[],businessDate:result.businessDate,purpose:fresh.purpose,plan:fresh.plan};
        return {...result,allocations,materialize,principal:lines,plan:fresh.plan,total:input.amountReceived,nextCursor:null};
      }
      if(planKeys==='allocations,amountReceived'||planKeys==='allocations,amountReceived,materialize'||plainV11){
        // R101: materialize names the lines that pay a loan's next projected charge; those compare against `upcoming`.
        let allocations,materialize=[];try{allocations=canonicalAllocationPlan(input.amountReceived,input.allocations,{late});if(planKeys.endsWith('materialize'))materialize=canonicalMaterializePlan(input.materialize,allocations)}catch{return failure(400,'invalid_request')}
        const result=await this.draft(principal,borrowerId,{selectedChargeIds:allocations.map(row=>row.chargeId),limit:100,scope:'all'});if(!result.ok)return result;
        const projected=new Set(materialize.map(row=>row.chargeId)),recorded=allocations.filter(line=>!projected.has(line.chargeId)),upcoming=result.upcoming??[];
        // A projected id that is now a recorded charge (booked meanwhile) is in charges, so the counts differ: plan_changed.
        const changed=result.charges.length!==recorded.length||recorded.some(line=>{const row=result.charges.find(row=>row.id===line.chargeId);return !row||row.chargeDate!==line.chargeDate||row.principalRemaining!==line.expectedPrincipalRemaining||row.interestRemaining!==line.expectedInterestRemaining||(line.expectedLateChargeRemaining!==undefined&&(row.lateChargeRemaining??'0')!==line.expectedLateChargeRemaining)})
          ||materialize.some(entry=>{const row=upcoming.find(row=>row.id===entry.chargeId);return !row||row.loanId!==entry.loanId||row.chargeDate!==entry.chargeDate||row.principalRemaining!==entry.principalDue||row.interestRemaining!==entry.interestDue});
        if(changed)return {...failure(409,'plan_changed'),charges:result.charges,upcoming,businessDate:result.businessDate};
        return {...result,allocations,...(materialize.length||plainV11?{materialize}:{}),...(plainV11?{principal:[]}:{}),total:input.amountReceived,nextCursor:null};
      }

      if(!input||!['selectedChargeIds','allocationMethod,selectedChargeIds'].includes(Object.keys(input).sort().join(','))||!Array.isArray(input.selectedChargeIds)||!input.selectedChargeIds.length||input.selectedChargeIds.length>10000||new Set(input.selectedChargeIds).size!==input.selectedChargeIds.length||input.selectedChargeIds.some(id=>typeof id!=='string'||!id||/[\s,]/u.test(id)||Buffer.byteLength(id)>256))return failure(400,'invalid_request');
      const method=input.allocationMethod??'Selected Charges';
      if(!['Selected Charges','Single Full','Receive All'].includes(method)||method==='Single Full'&&input.selectedChargeIds.length!==1)return failure(400,'invalid_request');
      if(method==='Receive All')return this.selectAll(principal,borrowerId,{});
      let result=await this.draft(principal,borrowerId,{selectedChargeIds:input.selectedChargeIds,limit:100});
      if(method==='Single Full'&&result.ok&&result.charges.length===0)result=await this.draft(principal,borrowerId,{selectedChargeIds:input.selectedChargeIds,limit:100,scope:'future'});
      if(!result.ok)return result;
      const charges=result.charges.filter(row=>input.selectedChargeIds.includes(row.id));
      if(charges.length!==input.selectedChargeIds.length)return failure(409,'selection_changed');
      return {...result,charges,total:charges.reduce((sum,row)=>sum+BigInt(row.amountRemaining),0n).toString(),nextCursor:null};
    },
    async history(principal,borrowerId,options={}){
      if(typeof borrowerId!=='string'||!borrowerId||Buffer.byteLength(borrowerId)>256)return failure(400,'invalid_request');
      if(!ownerTesting&&fixture&&fixture.borrowerId!==borrowerId)return failure(403,'access_denied');
      return run(principal,async (client,actor)=>({ok:true,value:await readBorrowerPaymentHistory(client,borrowerId,options,actor)}),true);
    },
    async result(principal,requestId){
      if(!uuid.test(requestId||''))return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>{const value=await readCommandResult(client,actor,requestId);return value.resultError?failure(value.status,value.resultError):{ok:true,value};},true);
    },
    async metadata(principal,requestId,input){
      if(!uuid.test(requestId||'')||!input||!['expectedVersion,notes','expectedVersion,notes,receiptId'].includes(Object.keys(input).sort().join(','))||!(/^[a-f0-9]{64}$/).test(input.expectedVersion||''))return failure(400,'invalid_request');
      return run(principal,async(client,actor)=>{
        const current=await readCommandResult(client,actor,requestId,{lock:true});
        if(current.resultError)return failure(current.status,current.resultError);
        if(current.currentSource!=='present'||current.payment.status!=='Posted')return failure(409,'source_changed');
        let desired;try{desired=canonicalCommand({...current.originalCommand,notes:input.notes,receiptId:Object.hasOwn(input,'receiptId')?input.receiptId:current.originalCommand.receiptId})}catch{return failure(400,'invalid_request')}
        let reference=Object.hasOwn(input,'receiptId')?null:current.payment.receiptReference;
        if(Object.hasOwn(input,'receiptId')&&desired.receiptId){
          let bound;try{bound=await resolveReceipt({receiptId:desired.receiptId,requestId,actor})}catch{return failure(503,'receipt_unavailable')}
          if(!bound||bound.requestId!==requestId||JSON.stringify(canonicalActor(bound.actor))!==JSON.stringify(actor))return failure(422,'receipt_unavailable');
          const receipt=canonicalReceipt(bound.descriptor);if(receipt.receiptId!==desired.receiptId)return failure(422,'receipt_unavailable');reference=receipt.storageReference;
        }
        if(current.payment.notes===desired.notes&&current.payment.receiptReference===reference)return {ok:true,value:current};
        if(current.payment.version!==input.expectedVersion)return failure(409,'metadata_conflict');
        await client.query('UPDATE public."Payments" SET "Notes"=$2,"Uploaded Receipt"=$3 WHERE "Row ID"=$1',[current.payment.id,desired.notes,reference]);
        return {ok:true,value:await readCommandResult(client,actor,requestId)};
      }).then(result=>result.code==='command_outcome_unknown'?{...result,code:'metadata_outcome_unknown'}:result);
    },
    async receipt(principal,{requestId,receiptId,borrowerId,bytes,mimeType}) {
      if (!uuid.test(requestId||'') || !uuid.test(receiptId||'')) return failure(400,'invalid_request');
      if (bytes && !ownerTesting && (!fixture || borrowerId!==fixture.borrowerId)) return failure(403,'access_denied');
      if (!receiptAdapter) return failure(422,'receipt_unsupported');
      // Membership/capability is resolved in a short transaction; the storage I/O runs
      // after that client is released so a slow upload never holds a pool slot.
      const authorized=await run(principal,async (client,actor)=>{
        if(bytes&&ownerTesting&&!(await client.query('SELECT 1 FROM public."Borrowers" WHERE "Row ID"=$1',[borrowerId])).rows.length)return failure(404,'not_found');
        return {ok:true,value:{actor}};
      },true,bytes?'receipt.write':'receipt.read');
      if(!authorized.ok)return authorized;
      const {actor}=authorized;
      try {
        const input={requestId:requestId.toLowerCase(),receiptId:receiptId.toLowerCase(),actor};
        const value=bytes ? await receiptAdapter.upload({...input,bytes,mimeType}) : await receiptAdapter.retrieve(input);
        return {ok:true,status:200,...value};
      } catch(error) { return failure(error?.message==='receipt_conflict'?409:error?.receiptInvalid||error?.message==='invalid_receipt'?422:503,error?.message==='receipt_conflict'?'receipt_conflict':'receipt_unavailable'); }
    },
    // R075: slip recognition for an uploaded receipt. It never writes; the partner's confirm stays the
    // only financial write. No pool client is held while the receipt is read or the recognizer runs.
    async recognize(principal,{requestId,receiptId,borrowerId}) {
      if (!uuid.test(requestId||'') || !uuid.test(receiptId||'')) return failure(400,'invalid_request');
      requestId=requestId.toLowerCase();receiptId=receiptId.toLowerCase();
      const authorized=await run(principal,async(_client,actor)=>({ok:true,value:{actor}}),true,'receipt.read');
      if(!authorized.ok)return authorized;
      const {actor}=authorized,answer=recognition=>({ok:true,status:200,recognition});
      const unavailable=reason=>answer({status:'unavailable',reason,suggestion:null,warnings:[]});
      if(!recognizer||!receiptAdapter)return unavailable('disabled');
      const key=`${requestId}/${receiptId}`,actorKey=JSON.stringify(actor);
      let recognized=recognitionCache.get(key);
      if(recognized&&(recognized.expires<=now()||recognized.actorKey!==actorKey)){recognitionCache.delete(key);recognized=undefined;}
      if(!recognized){
        let image;
        try{image=await receiptAdapter.retrieve({requestId,receiptId,actor})}
        catch(error){if(error?.receiptInvalid||error?.message==='invalid_receipt')return failure(404,'not_found');return unavailable(error?.message==='receipt_unsupported'?'disabled':'receipt_unavailable');}
        let outcome;try{outcome=await recognizer.recognize({bytes:image.bytes,mimeType:image.mimeType})}catch{outcome={status:'unavailable',reason:'recognizer_unreachable'}}
        if(outcome?.status!=='recognized')return unavailable(typeof outcome?.reason==='string'?outcome.reason:'recognizer_unavailable');
        recognized={actorKey,expires:now()+RECOGNITION_TTL_MS,provider:outcome.provider,model:outcome.model,result:outcome.result};
        recognitionCache.delete(key);recognitionCache.set(key,recognized);
        while(recognitionCache.size>RECOGNITION_CACHE_LIMIT)recognitionCache.delete(recognitionCache.keys().next().value);
      }
      const cached=recognized;
      // Business rules re-run against this environment's database on every call, cached or not.
      return run(principal,async(client,freshActor)=>{
        if(JSON.stringify(freshActor)!==actorKey)return failure(403,'access_denied');
        const businessDate=(await client.query(BUSINESS_TODAY_QUERY)).rows[0].day;
        const accounts=(await client.query(`SELECT a."Row ID" AS id,a."Account Number" AS number,a."Alternative Account Number" AS alternative,(a."Active" IS TRUE AND h."Active" IS TRUE) AS active FROM public."Cash Accounts" a JOIN public."Cash Holders" h ON h."Row ID"=a."Ref Cash Holder"`)).rows;
        const referenceExists=async reference=>(await client.query(`SELECT EXISTS(SELECT 1 FROM public."Payments" WHERE upper(regexp_replace(coalesce("Bank Reference",''),'[[:space:]-]','','g'))=$1) AS found`,[reference])).rows[0].found===true;
        // R095: the form's borrower (X-Borrower-ID) gives its payer lines; an unknown or unreadable id gives none.
        const named=typeof borrowerId==='string'&&borrowerId!==''&&Buffer.byteLength(borrowerId)<=256&&(ownerTesting||borrowerId===fixture?.borrowerId);
        const row=named?(await client.query('SELECT "Communication Name" AS payer FROM public."Borrowers" WHERE "Row ID"=$1',[borrowerId])).rows[0]:undefined;
        const value=await evaluateSlip(cached.result,{businessDate,accounts,referenceExists,storedPayerName:row?.payer??null,payerBorrowerKnown:!!row});
        return {ok:true,value:{recognition:{...value,provider:cached.provider,model:cached.model}}};
      },true,'receipt.read');
    },
    async status(principal, requestId) {
      if (typeof requestId !== 'string' || !uuid.test(requestId)) return failure(400, 'invalid_request');
      return run(principal, async (client, actor) => ({ ok: true, value: (await client.query('SELECT public.pwa_command_status_v1($1,$2,$3) AS result', [requestId.toLowerCase(), actor.issuer, actor.subject])).rows[0].result }), true);
    },
  };
}

export function createPaymentCommandStore({pool,expectedDirectory,resolveReceipt}) {
 if(!pool||typeof pool.connect!=='function'||typeof expectedDirectory!=='string'||!/[\\/]mw-payment-rehearsal-[a-f0-9]{32}[\\/]data$/i.test(expectedDirectory))throw Error('Owned disposable directory required');
 return buildStore({pool,resolveReceipt,guardConnection:async client=>{
  const row=(await client.query('SELECT current_user AS current_user,session_user AS session_user')).rows[0];
  if(row?.current_user!=='postgres'||row?.session_user!=='postgres')throw Error('Disposable owner required');
  const {assertDisposable}=await import('../../scripts/rehearsal/payment-command.mjs');
  await assertDisposable({query:(...args)=>client.query(...args)},expectedDirectory,78);
 }});
}
export function createApplicationRoleCommandStore({pool,targetAttestation,resolveReceipt,fixture,receiptAdapter,sourceReceiptReader,ownerTesting=false}) {
 if(!pool||typeof pool.connect!=='function')throw Error('Application pool required');
 return buildStore({pool,resolveReceipt,fixture,receiptAdapter,sourceReceiptReader,ownerTesting,guardConnection:applicationConnectionGuard(targetAttestation)});
}

/** Internal composition seam: callers must supply verified identity and transaction membership policies. */
/** @param {{pool:any,guardConnection:any,principalAllowed:(principal:any)=>boolean,resolveActor:any,actorIssuer:string,receiptAdapter?:any,sourceReceiptReader?:any,afterCommit?:any,recognizer?:any,reviewApp?:boolean,now?:()=>number,igPhotos?:any,photoCleanup?:any}} options */
export function createEnvironmentCommandStore({pool,guardConnection,principalAllowed,resolveActor,actorIssuer,receiptAdapter,sourceReceiptReader,afterCommit,recognizer=null,reviewApp=false,now,igPhotos=null,photoCleanup=null}) {
 if(!pool||[guardConnection,principalAllowed,resolveActor].some(value=>typeof value!=='function')||typeof actorIssuer!=='string')throw Error('Explicit application policies required');
 if(recognizer!==null&&typeof recognizer?.recognize!=='function')throw Error('Receipt recognizer must expose recognize()');
 return buildStore({pool,afterCommit,guardConnection,principalAllowed,resolveActor,actorIssuer,ownerTesting:true,reviewApp:reviewApp===true,draftMode:'production-business',receiptAdapter,sourceReceiptReader,recognizer,igPhotos,photoCleanup,...(now?{now}:{}),resolveReceipt:receiptAdapter?input=>receiptAdapter.resolveReceipt(input):undefined});
}
