import {wakeContext} from '../notifications/postcommit.mjs';
import { canonicalCommand } from '../contracts/payment-command.mjs';
import { beginRequest, endJson } from '../lib/http-boundary.mjs';
import { UUID_V4_ANY_CASE as uuid } from '../lib/ids.mjs';
import { logUnavailable } from '../lib/log.mjs';
import { buildInfo } from '../lib/build-info.mjs';
const codes = new Set(['ok','origin_denied','method_not_allowed','invalid_request','body_too_large','sign_in_required','session_invalid','access_denied','not_found','command_conflict','command_rejected','receipt_unsupported','receipt_unavailable','receipt_conflict','selection_changed','plan_changed','selection_limit_exceeded','business_date_changed','payment_requires_reconciliation','source_changed','metadata_conflict','borrower_name_exists','borrower_name_required','operation_outcome_unknown','record_conflict','invalid_reference','record_requires_reconciliation','record_outcome_unknown','metadata_outcome_unknown','command_outcome_unknown','command_busy','command_unavailable','session_check_unavailable','body_timeout']);
const MAX_BODY = 524288;
codes.add('dataset_changed');
// R226 B11 (V170): PATCH /api/borrower-records refusals of the Instagram username (linked to another borrower, outside the rule).
for(const code of ['instagram_account_linked','instagram_username_invalid'])codes.add(code);
// R202: the Review page's answers (late, expired, answers off, refused code) and its slip image.
for(const code of ['already_decided','expired','answers_off','code_not_offered','designation_closed','borrower_not_eligible','receipt_reference_unsupported'])codes.add(code);
/** R115: a Bangkok calendar date and a 10-minute time (HH:M0) for the Daily cash withdrawal as-of read. @param {string} date @param {string} time */
const cashWithdrawalQuery=(date,time)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date&&/^([01][0-9]|2[0-3]):[0-5]0$/.test(time);
/** @param {string} raw @returns {any} */
function route(raw) {
  try {
    const url = new URL(raw, 'http://candidate.invalid');
    if (url.hash) return { invalid: true, operation: 'unknown' };
    if(url.pathname==='/api/offline-dataset'){if([...url.searchParams.keys()].some(key=>!['domain','protocol','cursor'].includes(key)||url.searchParams.getAll(key).length!==1)||url.searchParams.getAll('domain').length!==1||!['2','3'].includes(url.searchParams.get('protocol'))||(url.searchParams.has('cursor')&&url.searchParams.get('protocol')!=='2'))return {invalid:true,operation:'unknown'};return {operation:'offline_dataset',domain:url.searchParams.get('domain'),options:{protocol:Number(url.searchParams.get('protocol')),cursor:url.searchParams.get('cursor')}};}
    if(url.pathname==='/api/management/cash-position'){if(url.search)return {invalid:true,operation:'unknown'};return {operation:'management',kind:'cash-position',options:{}};}
    // R115: Dad's account balances as of a Bangkok date and 10-minute time for Daily cash withdrawal (exactly date and time).
    if(url.pathname==='/api/management/cash-withdrawal'){if([...url.searchParams.keys()].some(key=>!['date','time'].includes(key)||url.searchParams.getAll(key).length!==1)||!url.searchParams.has('date')||!url.searchParams.has('time')||!cashWithdrawalQuery(url.searchParams.get('date')??'',url.searchParams.get('time')??''))return {invalid:true,operation:'unknown'};return {operation:'management',kind:'cash-withdrawal',options:{date:url.searchParams.get('date'),time:url.searchParams.get('time')}};}
    if(url.pathname==='/api/management/analytics-overview'){if(url.search)return {invalid:true,operation:'unknown'};return {operation:'management',kind:'analytics-overview',options:{}};}
    if(url.pathname==='/api/management/analytics-chart'){if([...url.searchParams.keys()].some(key=>!['metric','limit','cursor'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'management',kind:'analytics-chart',options:{metric:url.searchParams.get('metric'),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    const management=/^\/api\/management\/(cash-accounts|cash-holders|partners|contributions|settlements|cash-movements|assessments|openings|analytics-validation)(?:\/([^/]+))?$/.exec(url.pathname);if(management){const financial=['contributions','settlements','cash-movements'].includes(management[1]);if([...url.searchParams.keys()].some(key=>!(financial?['partnerId','limit','cursor']:['assessments','openings','analytics-validation'].includes(management[1])?['limit','cursor']:management[1]==='cash-accounts'?['q','holderId','limit','cursor']:['q','limit','cursor']).includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'management',kind:management[1],options:{id:management[2]?decodeURIComponent(management[2]):null,...(financial?{partnerId:url.searchParams.get('partnerId')}:{q:url.searchParams.get('q')??'',...(management[1]==='cash-accounts'?{holderId:url.searchParams.get('holderId')}:{})}),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}

    if(['/api/loan-records','/api/payment-records'].includes(url.pathname)){if(url.pathname==='/api/loan-records'&&['borrowerId','unassigned','month'].some(key=>url.searchParams.has(key)))return {invalid:true,operation:'unknown'};if([...url.searchParams.keys()].some(key=>!['q','limit','cursor','borrowerId','unassigned','month'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'record_list',kind:url.pathname==='/api/loan-records'?'loans':'payments',options:{q:url.searchParams.get('q')??'',...(url.searchParams.has('borrowerId')?{borrowerId:url.searchParams.get('borrowerId')}:{}),...(url.searchParams.has('month')?{month:url.searchParams.get('month')}:{}),...(url.searchParams.has('unassigned')?{unassigned:url.searchParams.get('unassigned')==='true'?true:null}:{}),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    if(url.pathname==='/api/cash-statements'){if([...url.searchParams.keys()].some(key=>!['accountId','date','limit','cursor'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'cash_statement',options:{accountId:url.searchParams.get('accountId'),date:url.searchParams.get('date'),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    // R149: the signed-in user's own "group chat summary seen" value (V147). No query string; the body carries the time.
    const chatSeen=/^\/api\/collection\/([^/]+)\/chat-seen$/.exec(url.pathname);if(chatSeen){if(url.search)return {invalid:true,operation:'unknown'};return {operation:'chat_seen',borrowerId:decodeURIComponent(chatSeen[1])};}
    // R202: the Review page (V158): the list, one item, its slip image and a Reviewer's answer. No query string.
    const reviewItem=/^\/api\/review-items(?:\/([^/]+)(?:\/(receipt|decision))?)?$/.exec(url.pathname);if(reviewItem){if(url.search)return {invalid:true,operation:'unknown'};return {operation:!reviewItem[1]?'review_list':reviewItem[2]==='receipt'?'review_image':reviewItem[2]==='decision'?'review_decision':'review_item',itemId:reviewItem[1]?decodeURIComponent(reviewItem[1]):null};}
    // R165: ask for the borrower's group chat summary to be refreshed now (V150). No query string; the body is exactly {}.
    const chatRefresh=/^\/api\/collection\/([^/]+)\/chat-refresh$/.exec(url.pathname);if(chatRefresh){if(url.search)return {invalid:true,operation:'unknown'};return {operation:'chat_refresh',borrowerId:decodeURIComponent(chatRefresh[1])};}
    // R226 B11 (V170): the accounts Muse flagged (no query string) and a borrower's avatar, exactly v=<avatarVersion>.
    if(url.pathname==='/api/ig-accounts/pending'){if(url.search)return {invalid:true,operation:'unknown'};return {operation:'ig_accounts_pending'};}
    const avatar=/^\/api\/borrowers\/([^/]+)\/avatar$/.exec(url.pathname);if(avatar){if([...url.searchParams.keys()].some(key=>key!=='v'||url.searchParams.getAll(key).length!==1)||!url.searchParams.has('v'))return {invalid:true,operation:'unknown'};return {operation:'borrower_avatar',borrowerId:decodeURIComponent(avatar[1]),version:url.searchParams.get('v')};}
    const collectionReceipts=/^\/api\/borrowers\/([^/]+)\/collection-receipts$/.exec(url.pathname);if(collectionReceipts){if([...url.searchParams.keys()].some(key=>!['businessDate','chargeIds','limit','cursor'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'collection_receipts',borrowerId:decodeURIComponent(collectionReceipts[1]),options:{businessDate:url.searchParams.get('businessDate'),chargeIds:JSON.parse(url.searchParams.get('chargeIds')??'null'),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    const upcoming=/^\/api\/upcoming-charges(?:\/([^/]+)\/(\d{4}-\d{2}-\d{2}))?$/.exec(url.pathname);if(upcoming){if([...url.searchParams.keys()].some(key=>!['limit','cursor','businessDate'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'upcoming',options:{borrowerId:upcoming[1]?decodeURIComponent(upcoming[1]):null,dueDate:upcoming[2]??null,businessDate:url.searchParams.get('businessDate'),limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    const sourceReceipt=/^\/api\/payment-records\/([^/]+)\/receipt$/.exec(url.pathname);if(sourceReceipt){if([...url.searchParams.keys()].some(key=>key!=='source'||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'payment_image',paymentId:decodeURIComponent(sourceReceipt[1]),source:url.searchParams.get('source')??'preferred'};}
    const related=/^\/api\/loan-records\/([^/]+)\/(charges|payments)$/.exec(url.pathname);if(related){if([...url.searchParams.keys()].some(key=>!['limit','cursor'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'loan_related',loanId:decodeURIComponent(related[1]),kind:related[2],options:{limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor')}};}
    // R136 (V138): the rollover quote of a loan for a day (today or yesterday) and a penalty, both optional.
    const rollover=/^\/api\/loan-records\/([^/]+)\/rollover-preview$/.exec(url.pathname);
    if(rollover){if([...url.searchParams.keys()].some(key=>!['day','penalty'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'loan_rollover_preview',loanId:decodeURIComponent(rollover[1]),day:url.searchParams.get('day'),penalty:url.searchParams.get('penalty')};}
    const correction=/^\/api\/payment-records\/([^/]+)\/correction-preview$/.exec(url.pathname);
    if(correction){if([...url.searchParams.keys()].some(key=>!['targetLoanId','paymentDate','proposedBorrowerId'].includes(key)||url.searchParams.getAll(key).length!==1))return {invalid:true,operation:'unknown'};return {operation:'payment_record',paymentId:decodeURIComponent(correction[1]),preview:true,targetLoanId:url.searchParams.get('targetLoanId'),paymentDate:url.searchParams.get('paymentDate'),proposedBorrowerId:url.searchParams.get('proposedBorrowerId')};}
    const paged=url.pathname==='/api/expense-records'||/^\/api\/(payment-drafts\/[^/]+|borrowers\/[^/]+\/payments)$/.test(url.pathname);
    // R141: the referrer list takes owed=1 (referrers still owed rebates); its value is validated by the read (400).
    // R184 (V155): the offset preview of Pay rebates; amount (once at most) is a whole-baht string, validated by the read (400).
    const offsetPreview=/^\/api\/referrers\/([^/]+)\/offset-preview$/.exec(url.pathname);
    if(offsetPreview){if([...url.searchParams.keys()].some(key=>key!=='amount')||url.searchParams.getAll('amount').length>1)return {invalid:true,operation:'unknown'};return {operation:'referrer_offset_preview',borrowerId:decodeURIComponent(offsetPreview[1]),amount:url.searchParams.get('amount')};}
    if(url.pathname==='/api/referrers'){if([...url.searchParams.keys()].some(key=>key!=='owed')||url.searchParams.getAll('owed').length>1)return {invalid:true,operation:'unknown'};return {operation:'referrer_list',options:{owed:url.searchParams.get('owed')}};}
    if(url.pathname==='/api/borrower-options'){if([...url.searchParams.keys()].some(key=>key!=='q')||url.searchParams.getAll('q').length>1)return {invalid:true,operation:'unknown'};return {operation:'borrower_options',query:url.searchParams.get('q')??''};}
    // R141, R241: the expense list also takes payment (pending or unpaid) and payeeBorrowerId (validated by the read; a bad value is 400).
    const pageKeys=url.pathname==='/api/expense-records'?['limit','cursor','payment','payeeBorrowerId']:['limit','cursor','scope'];
    if(url.search&&(!paged||[...url.searchParams.keys()].some(key=>!pageKeys.includes(key)||url.searchParams.getAll(key).length!==1)))return {invalid:true,operation:'unknown'};
    const pageOptions={limit:url.searchParams.has('limit')?Number(url.searchParams.get('limit')):25,cursor:url.searchParams.get('cursor'),scope:url.searchParams.get('scope')??'due'};
    if(url.pathname==='/api/borrower-options')return {operation:'borrower_options'};
    if(url.pathname==='/api/dashboard')return {operation:'dashboard'};
    if(url.pathname==='/api/preferences')return {operation:'preferences'};
    if(url.pathname==='/api/cash-overview')return {operation:'cash_overview'};
    if(url.pathname==='/api/expense-options')return {operation:'expense_options'};
    if(url.pathname==='/api/expense-records')return {operation:'expense_list',options:{limit:pageOptions.limit,cursor:pageOptions.cursor,payment:url.searchParams.get('payment'),payeeBorrowerId:url.searchParams.get('payeeBorrowerId')}};
    // R129 (V137): the Referrers page, a referrer's detail and one rebate settlement.
    const referrer=/^\/api\/referrers\/([^/]+)$/.exec(url.pathname);
    if(referrer)return {operation:'referrer_record',borrowerId:decodeURIComponent(referrer[1])};
    const rebateSettlement=/^\/api\/rebate-settlements\/([^/]+)$/.exec(url.pathname);
    if(rebateSettlement)return {operation:'rebate_settlement_record',settlementId:decodeURIComponent(rebateSettlement[1])};
    const expense=/^\/api\/expense-records\/([^/]+)$/.exec(url.pathname);
    if(expense)return {operation:'expense_record',expenseId:decodeURIComponent(expense[1])};
    if(url.pathname==='/api/loan-options')return {operation:'loan_options'};
    if(url.pathname==='/api/borrower-records')return {operation:'borrower_create'};
    if(url.pathname==='/api/operations')return {operation:'operation_submit'};
    const operation=/^\/api\/operations\/([^/]+)$/.exec(url.pathname);
    if(operation)return uuid.test(operation[1])?{operation:'operation_status',requestId:operation[1].toLowerCase()}:{invalid:true,operation:'unknown'};
    const paymentRecord=/^\/api\/payment-records\/([^/]+)(\/correction-preview)?$/.exec(url.pathname);
    if(paymentRecord)return {operation:'payment_record',paymentId:decodeURIComponent(paymentRecord[1]),preview:!!paymentRecord[2]};
    const close=/^\/api\/loan-records\/([^/]+)\/close-preview$/.exec(url.pathname);
    if(close)return {operation:'loan_close_preview',loanId:decodeURIComponent(close[1])};
    const charge=/^\/api\/charge-records\/([^/]+)$/.exec(url.pathname);
    if(charge)return {operation:'charge_record',chargeId:decodeURIComponent(charge[1])};
    const loan=/^\/api\/loan-records\/([^/]+)$/.exec(url.pathname);
    if(loan)return {operation:'loan_record',loanId:decodeURIComponent(loan[1])};
    const borrower=/^\/api\/borrower-records\/([^/]+)$/.exec(url.pathname);
    if(borrower)return {operation:'borrower_record',borrowerId:decodeURIComponent(borrower[1])};
    const history=/^\/api\/borrowers\/([^/]+)\/payments$/.exec(url.pathname);
    if(history){try{return {operation:'payment_history',borrowerId:decodeURIComponent(history[1]),options:pageOptions}}catch{return {invalid:true,operation:'unknown'}}}
    // R110: plan is the pay-forward plan read (POST {amountReceived, purpose}).
    const review=/^\/api\/payment-drafts\/([^/]+)\/(review|select-all|auto-assign|plan)$/.exec(url.pathname);
    if(review){try{return {operation:review[2]==='select-all'?'payment_select_all':review[2]==='auto-assign'?'payment_auto_assign':review[2]==='plan'?'payment_plan':'payment_review',borrowerId:decodeURIComponent(review[1])}}catch{return {invalid:true,operation:'unknown'}}}
    const detail=/^\/api\/payment-commands\/([^/]+)\/(result|metadata)$/.exec(url.pathname);
    if(detail){if(!uuid.test(detail[1]))return {invalid:true,operation:'unknown'};return {operation:detail[2]==='result'?'command_result':'command_metadata',requestId:detail[1].toLowerCase()};}
    if (url.pathname === '/health') return {operation:'health'};
    const draft=/^\/api\/payment-drafts\/([^/]+)$/.exec(url.pathname);
    if(draft){try{return {operation:'payment_draft',borrowerId:decodeURIComponent(draft[1]),options:pageOptions}}catch{return {invalid:true,operation:'unknown'}}}
    const recognition=/^\/api\/payment-commands\/([^/]+)\/receipts\/([^/]+)\/recognition$/.exec(url.pathname);
    if(recognition){if(url.search||!uuid.test(recognition[1])||!uuid.test(recognition[2]))return {invalid:true,operation:'unknown'};return {operation:'receipt_recognition',requestId:recognition[1].toLowerCase(),receiptId:recognition[2].toLowerCase()};}
    const receipt=/^\/api\/payment-commands\/([^/]+)\/receipts\/([^/]+)$/.exec(url.pathname);
    if(receipt){if(!uuid.test(receipt[1])||!uuid.test(receipt[2]))return {invalid:true,operation:'unknown'};return {operation:'receipt',requestId:receipt[1].toLowerCase(),receiptId:receipt[2].toLowerCase()};}
    if (url.pathname === '/api/payment-commands') return { operation: 'command_submit' };
    const match = /^\/api\/payment-commands\/([^/]+)$/.exec(url.pathname);
    if (match) { if (!uuid.test(match[1])) return { invalid: true, operation: 'unknown' }; return { operation: 'command_status', requestId: match[1].toLowerCase() }; }
  } catch { return { invalid: true, operation: 'unknown' }; }
  return { operation: 'unknown' };
}
/**
 * R078 ("check on writes only"): routes whose intent is a read skip the per-request Firebase
 * revocation round trip. Exact (operation, method) pairs only; every write, every invalid or
 * unknown route and every method mismatch keeps verifyIdToken(token,true).
 */
const READ_GET=new Set(['ig_accounts_pending','borrower_avatar','offline_dataset','management','record_list','cash_statement','collection_receipts','upcoming','payment_image','loan_related','payment_record','borrower_options','dashboard','preferences','cash_overview','expense_options','expense_list','expense_record','referrer_list','referrer_record','referrer_offset_preview','rebate_settlement_record','loan_options','operation_status','loan_close_preview','loan_rollover_preview','charge_record','loan_record','borrower_record','payment_history','command_result','payment_draft','receipt','command_status','review_list','review_item','review_image']);
/** @param {any} target @param {string|undefined} method */
export function isReadRoute(target,method){
  if(!target||target.invalid)return false;
  if(target.operation==='offline_dataset')return method===(target.options?.protocol===3?'POST':'GET');
  return method==='GET'&&READ_GET.has(target.operation);
}
function body(req,raw=false,timeoutMs=5000,limit=raw?5242880:MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, settled = false;
    const cleanup = () => { clearTimeout(timer); req.off('data', data);req.off('end', end);req.off('aborted', abort);req.off('error', abort); };
    const finish = (error, value) => { if(settled)return;settled=true;cleanup();error?reject(error):resolve(value); };
    const data = chunk => { const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;if(size>limit){finish(Object.assign(new Error(),{bodyCode:'body_too_large'}));req.resume();return}chunks.push(bytes); };
    const end = () => { try { finish(null,raw?Buffer.concat(chunks):JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))); } catch { finish(new Error()); } };
    const abort = () => finish(new Error());
    // A slow uplink is retryable: the client keeps the saved request queued on 503 body_timeout.
    const timer=setTimeout(()=>{finish(Object.assign(new Error(),{bodyCode:'body_timeout'}));req.resume();},timeoutMs);
    req.on('data',data);req.once('end',end);req.once('aborted',abort);req.once('error',abort);
    if(req.aborted)abort();
  });
}
/** First warning code of a recognition answer, 'none' when a recognized form has none, otherwise the
 *  answer's status (unavailable). Only a fixed-shape category is logged: no slip content or amounts. */
function recognitionWarning(recognition){
  const first=Array.isArray(recognition?.warnings)?recognition.warnings[0]?.code:undefined;
  const value=typeof first==='string'?first:recognition?.status==='recognized'?'none':recognition?.status;
  return typeof value==='string'&&/^[a-z_]{1,40}$/.test(value)?value:'other';
}
/** No listener or runtime auth switch. A test-owned server binds this handler to loopback only. */
/** @param {{origins:readonly string[],verifyPrincipal:any,store:any,completionLogger?:(record:object)=>void,bodyTimeoutMs?:{json:number,raw:number}}} options */
function buildHandler({ origins, verifyPrincipal, store, completionLogger = () => {}, bodyTimeoutMs = {json:5000,raw:12000} }) {
 const build=buildInfo();
  const allowedOrigins = Object.freeze([...origins]);
  const readBody=(req,raw=false,limit=undefined)=>body(req,raw,bodyTimeoutMs[raw?'raw':'json'],limit);
  return async (req, res) => {
    const clientDeadline=req.headers['x-mw-wake-deadline'];
    const wakeDeadline = typeof clientDeadline==='string'&&/^\d{13}$/.test(clientDeadline)?Math.min(Date.now()+14000,Number(clientDeadline)-1000):Date.now(), wakeAbort = new AbortController();
    res.once('close',()=>wakeAbort.abort());
    const target = route(req.url);
    const operation = req.method === 'OPTIONS' ? 'preflight' : target.operation;
    let code = 'command_unavailable', warning;
    // Logging cannot alter financial responses (the boundary swallows logger errors).
    // R089: a recognition answer also logs its outcome category (log metric mw_recognition_outcome).
    const boundary = beginRequest(req, res, { origins: allowedOrigins, methods: ['GET','POST','PATCH','DELETE'], headers: ['Authorization','Content-Type','X-Borrower-ID','X-MW-Wake-Deadline'], logger: completionLogger,
      record: ({ requestId, status }) => ({ event: 'command_request', requestId, operation, method: ['GET','POST','PATCH','DELETE','OPTIONS'].includes(req.method) ? req.method : 'OTHER', status, code, durationMs: boundary.durationMs(), ...(operation === 'receipt_recognition' && warning ? { warning } : {}) }) });
    const send = (status, value) => { code = codes.has(value?.code) ? value.code : status < 400 ? 'ok' : 'command_unavailable'; res.statusCode = status; endJson(req, res, value === undefined ? undefined : JSON.stringify(value)); };
    const reject = (status, reason) => send(status, { ok: false, code: reason });
    const rejectBody = error => reject(error.bodyCode === 'body_too_large' ? 413 : error.bodyCode === 'body_timeout' ? 503 : 400, error.bodyCode || 'invalid_request');
    if (boundary.originDenied) return reject(403, 'origin_denied');
    if (req.method === 'OPTIONS') return boundary.preflight() ? send(204) : reject(403, 'origin_denied');
    if (!['GET','POST','PATCH','DELETE'].includes(req.method)) return reject(405, 'method_not_allowed');
    if(target.operation==='health')return req.method==='GET'?send(200,{ok:true,release:build.release,commit:build.commit}):reject(405,'method_not_allowed');
    // R202: with the Review page switch off its routes do not exist: 404 for every caller, signed in or not.
    if(['review_list','review_item','review_image','review_decision'].includes(target.operation)&&store.reviewAppEnabled!==true)return reject(404,'not_found');
    let principal;
    try { principal = isReadRoute(target,req.method)?await verifyPrincipal(req.headers.authorization,{checkRevoked:false}):await verifyPrincipal(req.headers.authorization); } catch { return reject(401, 'session_invalid'); }
    if (!principal?.ok) return reject(principal?.status === 403 ? 403 : principal?.status === 503 ? 503 : 401, ['sign_in_required','session_invalid','access_denied','session_check_unavailable'].includes(principal?.code) ? principal.code : 'session_invalid');
    principal = {...principal, [wakeContext]: {deadline:wakeDeadline, signal:wakeAbort.signal}};
    if (target.invalid) return reject(400, 'invalid_request');
    if (target.operation === 'unknown') return reject(404, 'not_found');
    if ((target.operation === 'command_submit' && req.method !== 'POST') || (['command_status','command_result','payment_draft','payment_history'].includes(target.operation) && req.method !== 'GET')) return reject(405, 'method_not_allowed');
    if((['payment_review','payment_auto_assign','payment_select_all','payment_plan'].includes(target.operation)&&req.method!=='POST')||(target.operation==='command_metadata'&&req.method!=='PATCH')||(target.operation==='receipt'&&!['GET','POST'].includes(req.method))||(target.operation==='receipt_recognition'&&req.method!=='POST'))return reject(405,'method_not_allowed');
    if(['borrower_create','operation_submit','chat_seen','chat_refresh','review_decision'].includes(target.operation)&&req.method!=='POST'||['ig_accounts_pending','borrower_avatar','review_list','review_item','review_image','management','record_list','collection_receipts','upcoming','payment_image','dashboard','loan_related','preferences','cash_overview','cash_statement','borrower_options','loan_options','loan_record','charge_record','payment_record','expense_record','expense_options','expense_list','referrer_list','referrer_record','referrer_offset_preview','rebate_settlement_record','loan_close_preview','loan_rollover_preview','operation_status'].includes(target.operation)&&req.method!=='GET'||target.operation==='borrower_record'&&!['GET','PATCH','DELETE'].includes(req.method))return reject(405,'method_not_allowed');
    let result;
    try {
      if(target.operation==='offline_dataset'){
        if(req.method!==(target.options.protocol===3?'POST':'GET'))return reject(405,'method_not_allowed');
        if(target.options.protocol===3){
          if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
          try{target.options.input=await readBody(req)}catch(error){return rejectBody(error)}
          if(req.aborted||res.destroyed)return;
        }
        result=await store.offlineDataset(principal,target.domain,wakeAbort.signal,target.options);
      }
      else if(target.operation==='operation_status')result=await store.operationStatus(principal,target.requestId);
      else if(target.operation==='operation_submit'){
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;result=await store.operation(principal,input);
      }else if(target.operation==='chat_seen'){
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;result=await store.markChatSeen(principal,target.borrowerId,input);
      }else if(target.operation==='chat_refresh'){
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;result=await store.requestChatRefresh(principal,target.borrowerId,input);
      }else if(target.operation==='ig_accounts_pending')result=await store.pendingIgAccounts(principal);
      else if(target.operation==='borrower_avatar'){
        // R226 B11: private to the signed-in user and revalidated on every use (no-cache), so an unlink, a new photo or a
        // sign-out never leaves a stored copy that is served without asking (Chase L6).
        result=await store.borrowerAvatar(principal,target.borrowerId,target.version);
        if(result.ok&&Buffer.isBuffer(result.bytes)){code='ok';res.statusCode=200;res.setHeader('Content-Type',result.mimeType);res.setHeader('Cache-Control','private, no-cache');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Disposition','inline');return res.end(result.bytes);}
      }
      else if(target.operation==='review_list'||target.operation==='review_item')result=await store.reviewItems(principal,target.itemId);
      else if(target.operation==='review_image'){result=await store.reviewImage(principal,target.itemId);if(result.ok&&Buffer.isBuffer(result.bytes)){code='ok';res.statusCode=200;res.setHeader('Content-Type',result.mimeType);res.setHeader('Content-Disposition','inline');return res.end(result.bytes);}}
      else if(target.operation==='review_decision'){
        // R202: body {requestId, code[, borrowerId]}, at most 1,024 bytes. The 200 body's `status` is the answer's state.
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req,false,1024)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;result=await store.requestReviewDecision(principal,target.itemId,input);
        if(result.ok){const {status,decision,...value}=result;return send(status,{...value,status:decision});}
      }else if(target.operation==='loan_options')result=await store.loanOptions(principal);
      else if(target.operation==='loan_close_preview')result=await store.loanClosePreview(principal,target.loanId);
      else if(target.operation==='loan_rollover_preview')result=await store.loanRolloverPreview(principal,target.loanId,{day:target.day,penalty:target.penalty});
      else if(target.operation==='preferences')result=await store.preferences(principal);
      else if(target.operation==='cash_overview')result=await store.cashOverview(principal);
      else if(target.operation==='cash_statement')result=await store.cashStatement(principal,target.options);
      else if(target.operation==='expense_record')result=await store.expenseRecord(principal,target.expenseId);
      else if(target.operation==='expense_options')result=await store.expenseOptions(principal);
      else if(target.operation==='expense_list')result=await store.expenses(principal,target.options);
      else if(target.operation==='referrer_list')result=await store.referrers(principal,target.options);
      else if(target.operation==='referrer_record')result=await store.referrerRecord(principal,target.borrowerId);
      else if(target.operation==='referrer_offset_preview')result=await store.referrerOffsetPreview(principal,target.borrowerId,target.amount);
      else if(target.operation==='rebate_settlement_record')result=await store.rebateSettlementRecord(principal,target.settlementId);
      else if(target.operation==='collection_receipts')result=await store.collectionReceipts(principal,target.borrowerId,target.options);
      else if(target.operation==='payment_record')result=await store.paymentRecord(principal,target.paymentId,{preview:target.preview,targetLoanId:target.targetLoanId??null,paymentDate:target.paymentDate??null,proposedBorrowerId:target.proposedBorrowerId??null});
      else if(target.operation==='charge_record')result=await store.chargeRecord(principal,target.chargeId);
      else if(target.operation==='payment_image'){result=await store.paymentImage(principal,target.paymentId,target.source);if(result.ok&&Buffer.isBuffer(result.bytes)){code='ok';res.statusCode=200;res.setHeader('Content-Type',result.mimeType);res.setHeader('Content-Disposition','inline');return res.end(result.bytes);}}
      else if(target.operation==='upcoming')result=await store.upcoming(principal,target.options);
      else if(target.operation==='record_list')result=await store.recordList(principal,target.kind,target.options);
      else if(target.operation==='dashboard')result=await store.dashboard(principal);
      else if(target.operation==='management')result=await store.management(principal,target.kind,target.options);
      else if(target.operation==='loan_related')result=await store.loanRelated(principal,target.loanId,target.kind,target.options);
      else if(target.operation==='loan_record')result=await store.loanRecord(principal,target.loanId);
      else if(target.operation==='borrower_options')result=await store.borrowerOptions(principal,target.query);
      else if(target.operation==='borrower_record'&&req.method==='GET')result=await store.borrowerRecord(principal,target.borrowerId);
      else if(['borrower_create','borrower_record'].includes(target.operation)){
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;
        if(target.operation==='borrower_create'){
          if(!input||Object.keys(input).sort().join(',')!=='fields,id')return reject(400,'invalid_request');
          result=await store.borrowerRecord(principal,input.id,'create',{fields:input.fields});
        }else result=await store.borrowerRecord(principal,target.borrowerId,req.method==='PATCH'?'edit':'delete',input);
      }
      else if (target.operation === 'command_submit') {
        if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '') || (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) return reject(415, 'invalid_request');
        let command;
        try { command = canonicalCommand(await readBody(req)); } catch (error) { return rejectBody(error); }
        if (req.aborted || res.destroyed) return;
        result = await store.submit(principal, command);
      } else if(target.operation==='payment_draft') result=await store.draft(principal,target.borrowerId,target.options);
      else if(target.operation==='payment_history')result=await store.history(principal,target.borrowerId,target.options);
      else if(target.operation==='command_result')result=await store.result(principal,target.requestId);
      else if(['payment_review','payment_auto_assign','payment_select_all','payment_plan','command_metadata'].includes(target.operation)){
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
        let input;try{input=await readBody(req)}catch(error){return rejectBody(error)}
        if(req.aborted||res.destroyed)return;
        result=target.operation==='payment_auto_assign'?await store.autoAssign(principal,target.borrowerId,input):target.operation==='payment_plan'?await store.plan(principal,target.borrowerId,input):target.operation==='payment_select_all'?await store.selectAll(principal,target.borrowerId,input):target.operation==='payment_review'?await store.review(principal,target.borrowerId,input):await store.metadata(principal,target.requestId,input);
      }
      else if(target.operation==='receipt') {
        let bytes,mimeType;
        if(req.method==='POST'){
          mimeType=req.headers['content-type'];
          if(!['image/png','image/jpeg'].includes(mimeType)||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))return reject(415,'invalid_request');
          try{bytes=await readBody(req,true)}catch(error){return rejectBody(error)}
          if(req.aborted||res.destroyed)return;
        }
        result=await store.receipt(principal,{requestId:target.requestId,receiptId:target.receiptId,borrowerId:req.headers['x-borrower-id'],bytes,mimeType});
        if(result.ok && Buffer.isBuffer(result.bytes)){code='ok';res.statusCode=200;res.setHeader('Content-Type',result.mimeType);res.setHeader('Content-Disposition','inline');return res.end(result.bytes);}
      } else if(target.operation==='receipt_recognition'){
        // R075: no request body; the archived receipt is read server-side. Always 200 unless the ids are
        // malformed or the receipt is unknown; recognition is optional and never writes.
        if(req.headers['content-length']&&req.headers['content-length']!=='0'||req.headers['transfer-encoding'])return reject(400,'invalid_request');
        result=await store.recognize(principal,{requestId:target.requestId,receiptId:target.receiptId,borrowerId:req.headers['x-borrower-id']});
        if(result.ok&&result.recognition){warning=recognitionWarning(result.recognition);return send(200,{ok:true,...result.recognition});}
      } else if (target.operation === 'command_status') result = await store.status(principal, target.requestId);
      else return reject(404, 'not_found');
      const { status, ...value } = result;return send(status, value);
    } catch (error) { logUnavailable('command_handler_unavailable',error,{operation:target.operation}); return reject(503, target.operation === 'command_submit' ? 'command_outcome_unknown' : 'command_unavailable'); }
  };
}

/** @param {any} options */
export function createPaymentCommandHandler(options) {
 const {origins,verifyPrincipal,store}=options;
  if (!Array.isArray(origins) || !origins.length || new Set(origins).size !== origins.length || origins.some(origin => {
    try { const url = new URL(origin); return url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.origin !== origin; } catch { return true; }
  }) || typeof verifyPrincipal !== 'function' || !store) throw new Error('Explicit disposable loopback origins required');
 return buildHandler(options);
}
/** Internal HTTP composition with an independently validated production config. */
/** @param {any} options */
export function createEnvironmentCommandHandler({config,...options}) {
 if(!['dev','prod'].includes(config?.environment)||config.mode!=='business-candidate'||!Array.isArray(config.origins)||!config.origins.length||config.origins.some(origin=>![config.canonicalOrigin,`https://${config.hostingSite}.web.app`].includes(origin)))throw Error('Invalid environment command origins');
 return buildHandler({...options,origins:config.origins});
}
