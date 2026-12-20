import {commandOriginAllowed} from './environment';
import type {CommandAccess} from './SelectedCharges';
import type {PendingSync} from './owner-offline';
import {confirmOwnPayment,seedOperationReceipt,type OwnReceipt} from './own-write-apply';
/** The server's descriptor of each receipt this session uploaded (sha256, sizeBytes), by request. */
const uploaded=new Map<string,OwnReceipt['descriptor']>();

/** R129 (V137): operations that are never queued: a rebate settlement is a cash payout, so it is sent only while connected
 * and never stored in the offline queue (sendOnlineOnly). */
// R136 (V138): a loan rollover is online only too (its statement is a live quote, like Loan Close).
// R226 B11 (V170): the five Instagram account operations too (their expected version is the live account list).
export const onlineOnlyOperation=(operation:unknown)=>typeof operation==='string'&&(operation.startsWith('rebate-settlement.')||operation==='loan.rollover'||operation.startsWith('borrower.ig-account-'));
export type OnlineOnlyResult={kind:'synced'|'blocked'|'busy'|'unknown'|'offline';data?:any;status?:number;code?:string};
/**
 * R129: send one online-only operation directly (POST /api/operations), never through the offline queue. An unknown outcome
 * (no answer, a lost response, 5xx) is reconciled by the status read under the same request id: with check=true the status is
 * read first, and the identical command is sent again only when the server never recorded it ("unresolved"); a request id is
 * never replaced. 409 command_busy applied nothing (busy); a recorded rejection or a refused request is blocked.
 */
export async function sendOnlineOnly(access:CommandAccess,command:any,{check=false}:{check?:boolean}={}):Promise<OnlineOnlyResult>{
 if(!navigator.onLine||access.offlineOnly||!allowedOrigin(access))return {kind:'offline'};
 if(!onlineOnlyOperation(command?.operation)||!uuid.test(command?.requestId??''))return {kind:'blocked',code:'unsupported_saved_request'};
 const request=async(path:string,init:RequestInit={})=>{
  const controller=new AbortController(),deadline=Date.now()+15000,timer=setTimeout(()=>controller.abort(),15000);
  try{const token=await access.token();
   const response=await fetch(access.origin+path,{...init,signal:controller.signal,headers:{Authorization:'Bearer '+token,'X-MW-Wake-Deadline':String(deadline),...init.headers},cache:'no-store',credentials:'omit',redirect:'error'});
   if(response.status===401||response.status===403){access.authFailure(response.status);throw Error('Authentication required')}
   return {response,data:await response.json().catch(()=>null)};
  }finally{clearTimeout(timer)}
 };
 const known=(response:Response,data:any):OnlineOnlyResult|null=>{
  if(data?.kind==='recorded'){if(['applied','posted'].includes(data.originalOutcome?.status))return {kind:'synced',data,status:response.status};
   if(data.originalOutcome?.status==='rejected')return {kind:'blocked',data,status:response.status,code:data.originalOutcome.code??'request_rejected'};}
  if(response.status===409&&data?.code==='command_busy'){attemptOutcome({requestId:command.requestId,kind:'busy',status:response.status,code:'command_busy'});return {kind:'busy',data,status:response.status,code:'command_busy'}}
  if([400,409,413,415,422].includes(response.status)||data?.kind==='conflict')return {kind:'blocked',data,status:response.status,code:data?.code??'request_requires_review'};
  return null;
 };
 try{
  if(check){const status=await request('/api/operations/'+command.requestId);const result=known(status.response,status.data);if(result)return result;
   if(!status.response.ok||status.data?.kind!=='unresolved')return {kind:'unknown',status:status.response.status,code:'status_unavailable'};}
  const sent=await request('/api/operations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});
  return known(sent.response,sent.data)??{kind:'unknown',data:sent.data,status:sent.response.status,code:sent.data?.code??'operation_outcome_unknown'};
 }catch{return {kind:'unknown',code:'operation_outcome_unknown'}}
}
export type SavedSyncResult={kind:'queued'|'synced'|'blocked';data?:any;status?:number;code?:string};
/** Busy (409 command_busy): nothing applied, same request id retried automatically. Distinct from outcome unknown and from a rejection. */
export const isBusyOutcome=(result:{kind?:string;code?:string;data?:any}|null|undefined)=>!!result&&result.kind!=='synced'&&result.kind!=='blocked'&&(result.code==='command_busy'||result.data?.code==='command_busy');
export const busyMessage=(thai:boolean)=>thai?'ระบบกำลังยุ่ง — ยังไม่ได้บันทึก ยังไม่มีการบันทึกรายการ กำลังลองใหม่อัตโนมัติ':'Busy — not saved yet. Nothing was applied. Retrying automatically.';
export type SavedSyncSummary={remaining:number;blocked:number;synced:number;reason?:'offline'|'authorization'|'connection'|'waiting'|'attention'};
/** Known rejection codes and their reasons (EN, TH). */
const REJECTION_MESSAGES:Record<string,[string,string]>={
  dependency_conflict:['Related records still depend on this record.','ยังมีรายการอื่นอ้างอิงข้อมูลนี้'],
  record_requires_reconciliation:['Financial records require reconciliation.','ต้องกระทบยอดข้อมูลทางการเงิน'],
  payment_requires_reconciliation:['Payment balances require reconciliation.','ต้องกระทบยอดการรับชำระ'],
  source_conflict:['The record changed since it was opened.','ข้อมูลเปลี่ยนหลังจากเปิดรายการ'],
  source_changed:['The source data changed.','ข้อมูลต้นทางเปลี่ยนแล้ว'],
  record_conflict:['The record conflicts with current data.','รายการขัดแย้งกับข้อมูลปัจจุบัน'],
  command_conflict:['This request reference is already used for different details.','รหัสคำขอนี้ถูกใช้กับรายละเอียดอื่นแล้ว'],
  not_found:['The record no longer exists.','ไม่พบรายการนี้แล้ว'],
  rollover_ineligible:['This loan cannot be rolled over now.','ต่อสัญญาสินเชื่อนี้ไม่ได้ในขณะนี้'],
  // Shared by settlements, cash withdrawals, cash openings and (R136 V139) loan.create, so the wording is neutral.
  insufficient_funds:['Not enough available funds for this request.','ยอดเงินที่ใช้ได้ไม่พอสำหรับรายการนี้'],
  invalid_reference:['A related record is missing or invalid.','รายการอ้างอิงหายไปหรือไม่ถูกต้อง'],
  invalid_request:['The submitted details are invalid.','รายละเอียดที่ส่งไม่ถูกต้อง'],
  borrower_name_exists:['A borrower with this name already exists.','มีผู้กู้ชื่อนี้แล้ว'],
  borrower_name_required:['Add the borrower name before creating a loan.','กรุณาใส่ชื่อผู้กู้ก่อนสร้างสินเชื่อ'],
  account_unavailable:['The selected account is unavailable.','บัญชีที่เลือกไม่สามารถใช้งานได้'],
  selection_changed:['The selected charges changed.','ยอดเรียกเก็บที่เลือกเปลี่ยนแล้ว'],
  plan_changed:['The payment allocation changed.','การจัดสรรยอดรับชำระเปลี่ยนแล้ว'],
  // R101: also returned for due-charge balance or Receive All drift, so the wording stays generic (not next-charge only).
  selection_unavailable:['The charges changed since review. Start a new payment.','รายการเรียกเก็บเปลี่ยนไปหลังตรวจทาน กรุณาเริ่มรับชำระใหม่'],
  business_date_changed:['The business date changed.','วันที่ทำรายการเปลี่ยนแล้ว'],
  receipt_conflict:['The receipt conflicts with the saved request.','หลักฐานขัดแย้งกับคำขอที่บันทึก'],
  receipt_unsupported:['The receipt format is not supported.','ไม่รองรับรูปแบบหลักฐานนี้'],
  body_too_large:['The submitted data is too large.','ข้อมูลที่ส่งมีขนาดใหญ่เกินไป'],
  unsupported_saved_request:['The saved request format is invalid or unsupported.','รูปแบบคำขอที่บันทึกไม่ถูกต้องหรือไม่รองรับ'],
  saved_receipt_invalid:['The saved receipt is invalid.','หลักฐานที่บันทึกไม่ถูกต้อง'],
  saved_note_invalid:['The saved note change is invalid.','การแก้ไขหมายเหตุที่บันทึกไม่ถูกต้อง'],
  previous_note_not_applied:['The preceding note change was not applied.','การแก้ไขหมายเหตุก่อนหน้าไม่สำเร็จ'],
  current_note_unavailable:['The current note record no longer exists.','ไม่พบข้อมูลหมายเหตุปัจจุบันแล้ว'],
  // R156 D6: the user discarded the saved change on this device (discardSavedRequest); nothing was applied.
  request_discarded:['This saved change was discarded on this device.','รายการที่บันทึกนี้ถูกทิ้งบนอุปกรณ์นี้แล้ว'],
 };
/** R136 (V139): the cash pool refusal of a new loan (loan.create only; the shared code's text stays neutral). */
export const LOAN_CASH_POOL_REFUSAL:[string,string]=['Not enough cash in the cash pool. Lower the amount or add contributed capital.','เงินกองกลางไม่พอ ลดจำนวนเงินหรือเพิ่มเงินสมทบกองกลาง'];
/** R226 B11 (V170; Chase L5 and 7b): the Instagram username a borrower.create or borrower.update wrote was refused (the
 * sync trigger's invalid_reference): linked to another borrower, or a new or changed value outside the link rule. */
export const IG_USERNAME_LINKED:[string,string]=['This Instagram account is already linked to another borrower.','บัญชี Instagram นี้เชื่อมกับผู้กู้รายอื่นแล้ว'];
export const IG_USERNAME_INVALID:[string,string]=['This Instagram username is not valid. Use 1 to 30 letters, numbers, periods or underscores.','ชื่อผู้ใช้ Instagram นี้ไม่ถูกต้อง ใช้ตัวอักษร ตัวเลข จุด หรือขีดล่าง 1 ถึง 30 ตัว'];
/** The saved change behind a rejection: its command, and for a borrower edit the Instagram Username it started from
 * (instagramBase, BorrowerRecord) so an unchanged username is never named as the reason. */
export type SavedRejectionContext={command?:{operation?:string;inputs?:any}|null;instagramBase?:string|null}|null|undefined;
const igName=(value:unknown)=>typeof value==='string'?value.trim().replace(/^@+/,'').toLowerCase():'';
/** The Instagram reason of an invalid_reference for borrower.create (a username given) or borrower.update (a username
 * changed from instagramBase); null when the refusal cannot be the username's (the referrer or receiving account). */
export function igUsernameRefusal(code:string,operation:string|null|undefined,saved:SavedRejectionContext):[string,string]|null{
 if(code!=='invalid_reference'||(operation!=='borrower.create'&&operation!=='borrower.update'))return null;
 const name=igName(saved?.command?.inputs?.instagramUsername);
 if(!name||operation==='borrower.update'&&(!saved||!Object.hasOwn(saved,'instagramBase')||igName(saved.instagramBase)===name))return null;
 return /^[a-z0-9._]{1,30}$/.test(name)&&!/^\.+$/.test(name)?IG_USERNAME_LINKED:IG_USERNAME_INVALID;
}
/** The plain reason of a rejection code, or null for an unknown code; loan.create names the cash pool for insufficient_funds;
 * a borrower change whose Instagram username was refused names it (igUsernameRefusal). */
export function rejectionReason(code:string,thai:boolean,operation?:string|null,saved?:SavedRejectionContext):string|null{
 const entry=operation==='loan.create'&&code==='insufficient_funds'?LOAN_CASH_POOL_REFUSAL:igUsernameRefusal(code,operation,saved)??REJECTION_MESSAGES[code];return entry?entry[thai?1:0]:null;
}
/** Stable reason codes are retained for unknown server rejections; never display arbitrary server text. */
export function savedRejectionMessage(result:{code?:string;data?:any},thai:boolean,operation?:string|null,saved?:SavedRejectionContext):string{
 const code=result.code??result.data?.originalOutcome?.code??result.data?.code??'request_rejected';
 const reason=rejectionReason(code,thai,operation,saved)??(thai?'คำขอนี้ไม่สามารถดำเนินการได้':'This request could not be applied.');
 const reference=typeof code==='string'&&/^[a-z][a-z0-9_]{0,79}$/.test(code)?' ('+code+')':'';
 return (thai?'ไม่สำเร็จ: ':'Could not apply: ')+reason+reference;
}

const inFlight=new Map<string,Promise<SavedSyncResult>>();
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const outcome=(scopeName:string,requestId:string,result:SavedSyncResult)=>{
 const detail={requestId,...result};window.dispatchEvent(new CustomEvent('mw-offline-sync-outcome',{detail}));
 if(typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel('mw-credit-sync:'+scopeName);channel.postMessage(detail);channel.close();}
};
/** R133 troubleshooting: a busy or queued result (nothing applied; the request is retried) for the client event log
 * (client-events.ts 'sync-outcome'). It is not a sync outcome: forms keep waiting on mw-offline-sync-outcome. */
const attemptOutcome=(detail:{requestId:string;kind:'busy'|'queued';status?:number;code:string})=>{try{window.dispatchEvent(new CustomEvent('mw-offline-sync-attempt',{detail}))}catch{/* The log is optional. */}};
function allowedOrigin(access:CommandAccess){
 const repository=access.offline;if(!repository)return false;
 if(repository.environment==='synthetic'){try{return new URL(access.origin||location.origin).origin===location.origin}catch{return false}}
 return commandOriginAllowed(access.origin,repository.environment);
}

/** Every saved request is reconciled first. A transport error never authorizes another payload. */
/** R118: fresh=true is the caller's word that it saved this request just now and has not sent it any other way; then a row
 * never marked dispatched (attempted false) skips the status read, which cannot know a request that was never POSTed (dispatch
 * is marked durably before the POST). A dispatched but unsettled request (a crash after dispatch) always reads status first. */
export function syncSavedRequest(access:CommandAccess,requestId:string,{fresh=false}:{fresh?:boolean}={}):Promise<SavedSyncResult>{
 const key=(access.offline?.scopeName??'missing')+':'+access.origin+':'+requestId;
 const current=inFlight.get(key);if(current)return current;
 // A browser lock disappears with its tab. Its next holder can recover that tab's
 // durable claim immediately; browsers without locks retain the timed IDB lease.
 const task=(async():Promise<SavedSyncResult>=>{
  if(typeof navigator.locks!=='undefined'&&access.offline)return await navigator.locks.request('mw-credit-request:'+access.offline.scopeName+':'+requestId,{ifAvailable:true},async lock=>lock?await syncOne(access,requestId,true,fresh):{kind:'queued'} as SavedSyncResult);
  return syncOne(access,requestId,false,fresh);
 })().catch(()=>({kind:'queued'} as SavedSyncResult));
 inFlight.set(key,task);
 void task.then(result=>{const clear=()=>{if(inFlight.get(key)===task)inFlight.delete(key)};if(result.kind==='queued')clear();else setTimeout(clear,1000)});
 return task;
}
async function syncOne(access:CommandAccess,requestId:string,exclusive=false,fresh=false):Promise<SavedSyncResult>{
 const repository=access.offline;
 if(!repository||!navigator.onLine||!allowedOrigin(access)||!await repository.syncAuthorized())return {kind:'queued'};
 const owner=crypto.randomUUID(),row=await repository.claimPending(requestId,owner,exclusive);
 if(!row){const existing=await repository.pending(requestId);return existing?.sync?.state==='blocked'?{kind:'blocked',data:existing.sync.outcome,code:existing.sync.code}:{kind:'queued'}}
 let attempted=row.sync?.attempted??true;
 const settle=async(result:SavedSyncResult,code?:string)=>{
  if(code)result={...result,code};
  const sync:PendingSync|null=result.kind==='synced'?null:{state:result.kind==='blocked'?'blocked':'queued',attempted,...(code?{code}:{}),...(result.data?{outcome:result.data}:{})};
  const preference=row.value?.command;
  if(result.kind==='synced'&&preference?.operation==='preference.update'&&['English','ไทย'].includes(preference.inputs?.language))await repository.saveSnapshot('preference-language',{charges:[],language:preference.inputs.language});
  await repository.settlePending(requestId,owner,sync);
  if(result.kind!=='queued')outcome(repository.scopeName,requestId,result);else if(result.code)attemptOutcome({requestId,kind:'queued',status:result.status,code:result.code});
  // R078 item 6 (UX-PAY-03): a payment the server posted is applied to the offline bundles at once; the
  // confirming check (mw-read-invalidated from settlePending) then replaces it with the server's rows.
  const command=row.value?.command??row.value;
  // R078 follow-up: the receipt sent with it is stored for the payment (verified locally, or downloaded once).
  const image=row.value?.receipt,ownReceipt:OwnReceipt|undefined=image&&typeof image.id==='string'&&image.image instanceof Blob?{receiptId:image.id,file:image.image,descriptor:uploaded.get(requestId)??null}:undefined;uploaded.delete(requestId);
  if(result.kind==='synced'&&Number.isInteger(command?.schemaVersion)&&[3,4,5,6,7,8,9,10,11].includes(command.schemaVersion)&&result.data?.originalOutcome?.status==='posted')void confirmOwnPayment(access,requestId,ownReceipt);
  else if(result.kind==='synced'&&ownReceipt&&['payment.correct','loan.close'].includes(command?.operation)&&result.data?.originalOutcome?.status==='applied')void seedOperationReceipt(access,requestId,result.data.originalOutcome.result?.paymentId,ownReceipt);
  return result;
 };
 const request=async(path:string,init:RequestInit={})=>{
  if(!navigator.onLine||!await repository.syncAuthorized())throw Error('Sync paused');
  const controller=new AbortController(),deadline=Date.now()+15000,timer=setTimeout(()=>controller.abort(),15000);
  const pause=()=>controller.abort();window.addEventListener('offline',pause);window.addEventListener('pagehide',pause);
  try{
   const token=await access.token();
   if(controller.signal.aborted||!navigator.onLine||!await repository.syncAuthorized())throw Error('Sync paused');
   const response=await fetch(access.origin+path,{...init,signal:controller.signal,headers:{Authorization:'Bearer '+token,'X-MW-Wake-Deadline':String(deadline),...init.headers},cache:'no-store',credentials:'omit',redirect:'error'});
   if(response.status===401||response.status===403){access.authFailure(response.status);throw Error('Authentication required')}
   const data=await response.json();return {response,data};
  }finally{clearTimeout(timer);window.removeEventListener('offline',pause);window.removeEventListener('pagehide',pause)}
 };
 const classify=async(response:Response,data:any):Promise<SavedSyncResult|null>=>{
  if(data?.kind==='recorded'){
   if(['applied','posted'].includes(data.originalOutcome?.status))return settle({kind:'synced',data,status:response.status});
   if(data.originalOutcome?.status==='rejected')return settle({kind:'blocked',data,status:response.status},data.originalOutcome.code??'request_rejected');
  }
  // DB-LOCK-01 / W4-UX-01: a busy refusal applied nothing; the row stays queued under the same request id
  // and the coordinator's existing backoff (retryDelays) resends it after a fresh status read.
  if(response.status===409&&data?.code==='command_busy')return settle({kind:'queued',data,status:response.status},'command_busy');
  if([400,409,413,415,422].includes(response.status)||data?.kind==='conflict')return settle({kind:'blocked',data,status:response.status},data?.code??'request_requires_review');
  return null;
 };
 try{
  const value=row.value;let command=value?.command??value;
  if(!uuid.test(requestId)||command?.requestId!==requestId)return settle({kind:'blocked'},'unsupported_saved_request');
  const payment=Number.isInteger(command.schemaVersion)&&[3,4,5,6,7,8,9,10,11].includes(command.schemaVersion)&&typeof command.borrowerId==='string';
  const operation=typeof command.operation==='string'&&typeof command.targetId==='string'&&command.inputs&&typeof command.inputs==='object';
  if(!payment&&!operation)return settle({kind:'blocked'},'unsupported_saved_request');
  const path=payment?'/api/payment-commands':'/api/operations';
  if(!(fresh&&row.sync?.attempted===false&&!value.notePredecessor&&value.receipt===undefined)){
   const status=await request(path+'/'+requestId);
   const known=await classify(status.response,status.data);if(known)return known;
   if(!status.response.ok||status.data?.kind!=='unresolved')return settle({kind:'queued'},'status_unavailable');
  }
  if(value.notePredecessor){
   const predecessor=value.notePredecessor;
   const fields=['name','description','communicationName','instagramUsername','city','workingLocation','address','hidden','referrerId','preferredReceivingAccountId','note'];
   // Optional inputs (aiCollectionEnabled; R120 the referral rebate terms) join the chain when either request carries them.
   for(const key of ['aiCollectionEnabled','referralRebateRate','referralRebateCap'])if(Object.hasOwn(predecessor.inputs??{},key)||Object.hasOwn(command.inputs,key))fields.push(key);
   if(command.operation!=='borrower.update'||attempted||!uuid.test(predecessor.requestId)||!predecessor.inputs||fields.some(key=>!Object.hasOwn(predecessor.inputs,key)||!Object.hasOwn(command.inputs,key))||fields.some(key=>key!=='note'&&command.inputs[key]!==predecessor.inputs[key]))return settle({kind:'blocked'},'saved_note_invalid');
   const previous=await request('/api/operations/'+predecessor.requestId);
   if(previous.data?.kind!=='recorded')return settle({kind:'queued'},'previous_note_pending');
   if(previous.data.originalOutcome?.status!=='applied')return settle({kind:'blocked'},'previous_note_not_applied');
   const current=await request('/api/borrower-records/'+encodeURIComponent(command.targetId));
   if(!current.response.ok)return settle({kind:current.response.status===404?'blocked':'queued'},'current_note_unavailable');
   const record=current.data?.item;
   if(!record||!/^[a-f0-9]{64}$/.test(record.version??'')||fields.some(key=>record[key]!==predecessor.inputs[key]))return settle({kind:'blocked'},'source_conflict');
   command={...command,expectedVersion:record.version};
   if(!await repository.bindPendingNote(requestId,owner,command))return settle({kind:'queued'},'note_binding_unavailable');
  }
  const receipt=value.receipt;
  if(receipt!==undefined&&(!(receipt.image instanceof Blob)||receipt.id!==command.receiptId||!uuid.test(receipt.id)||!['image/png','image/jpeg'].includes(receipt.image.type)||receipt.image.size<=0||receipt.image.size>5242880||typeof(receipt.borrowerId??command.borrowerId)!=='string'))return settle({kind:'blocked'},'saved_receipt_invalid');
  if(!await repository.markPendingDispatched(requestId,owner))return {kind:'queued'};
  attempted=true;
  if(receipt){
   const upload=await request('/api/payment-commands/'+requestId+'/receipts/'+receipt.id,{method:'POST',headers:{'Content-Type':receipt.image.type,'X-Borrower-ID':receipt.borrowerId??command.borrowerId},body:receipt.image});
   if(!upload.response.ok){const rejected=await classify(upload.response,upload.data);return rejected??settle({kind:'queued'},'receipt_unavailable')}
   uploaded.set(requestId,upload.data?.receipt??null);
  }
  const result=await request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});
  return await classify(result.response,result.data)??settle({kind:'queued'},result.data?.code==='command_unavailable'?'command_unavailable':'outcome_unknown');
 }catch{
  return settle({kind:'queued'},'connection_unavailable').catch(()=>({kind:'queued'}));
 }
}

/** R156 D1 (owner, 14 November 2026: "a way to drop the not-yet-synced changes"). One saved change, checked before it is
 * dropped, under the same per-request browser lock as a send (nothing mid-send):
 * - never sent (attempted false): discarded, online or offline;
 * - sent at least once: the server's status is read first (AGENTS.md: reconcile an unknown outcome). Applied or posted:
 *   settled as synced and kept as applied ('applied'). Rejected or never recorded ('unresolved'): discarded. Offline, an
 *   unreadable status or a send in progress: kept ('unchecked' / 'sending').
 * A discard also removes the later note changes chained to it (discardPending), the matching form draft
 * (<domain>:<targetId>) and emits mw-offline-sync-outcome {kind:'blocked', code:'request_discarded'} for each removed
 * request, so a form waiting on it stops waiting. */
export type DiscardResult={result:'discarded'|'applied'|'unchecked'|'sending'|'missing';removed:string[]};
/** The form draft a saved change came from: <domain>:<targetId>, or (R221) the borrower id for a receiving payment, whose
 * draft is keyed by the borrower alone (SelectedCharges). */
export const savedChangeDraftKey=(value:any)=>{const command=value?.command??value;if(typeof value?.domain==='string'&&typeof command?.targetId==='string'&&command.targetId)return value.domain+':'+command.targetId;
 return (value?.domain===undefined||value?.domain==='payment')&&Number.isInteger(command?.schemaVersion)&&typeof command?.borrowerId==='string'&&command.borrowerId?command.borrowerId:null};
export async function discardSavedRequest(access:CommandAccess,requestId:string):Promise<DiscardResult>{
 const repository=access.offline;
 if(!repository||!uuid.test(requestId))return {result:'missing',removed:[]};
 // A send in progress holds the per-request browser lock (below) and its lease (state syncing); a settled send's
 // entry kept briefly in inFlight is no send.
 const run=async():Promise<DiscardResult>=>{
  const row=await repository.pending<any>(requestId);if(!row)return {result:'missing',removed:[]};
  if(row.sync?.state==='syncing'&&(row.sync?.leaseUntil??0)>Date.now())return {result:'sending',removed:[]};
  if(row.sync?.attempted!==false){
   if(!navigator.onLine||access.offlineOnly||!allowedOrigin(access)||!await repository.syncAuthorized())return {result:'unchecked',removed:[]};
   const command=row.value?.command??row.value,payment=Number.isInteger(command?.schemaVersion)&&typeof command?.borrowerId==='string';
   let status:{response:Response;data:any};
   const controller=new AbortController(),deadline=Date.now()+15000,timer=setTimeout(()=>controller.abort(),15000);
   try{
    const token=await access.token();
    const response=await fetch(access.origin+(payment?'/api/payment-commands/':'/api/operations/')+requestId,{signal:controller.signal,headers:{Authorization:'Bearer '+token,'X-MW-Wake-Deadline':String(deadline)},cache:'no-store',credentials:'omit',redirect:'error'});
    if(response.status===401||response.status===403){access.authFailure(response.status);return {result:'unchecked',removed:[]}}
    status={response,data:await response.json().catch(()=>null)};
   }catch{return {result:'unchecked',removed:[]}}finally{clearTimeout(timer)}
   if(status.data?.kind==='recorded'&&['applied','posted'].includes(status.data.originalOutcome?.status)){
    // Applied after all: settle it as synced (a claim, then the settle that removes it and announces it), never "discarded".
    // Only this row goes: later note changes chained to it are now valid to send and stay queued (never the chain delete).
    const owner=crypto.randomUUID();
    if(await repository.claimPending(requestId,owner,true))await repository.settlePending(requestId,owner,null);else await repository.remove('pending',requestId);
    outcome(repository.scopeName,requestId,{kind:'synced',data:status.data,status:status.response.status});
    return {result:'applied',removed:[]};
   }
   const rejected=status.data?.kind==='recorded'&&status.data.originalOutcome?.status==='rejected';
   if(!rejected&&!(status.response.ok&&status.data?.kind==='unresolved'))return {result:'unchecked',removed:[]};
  }
  const pending=await repository.list('pending');
  const discarded=await repository.discardPending(requestId);
  if(discarded.result==='leased')return {result:'sending',removed:[]};
  if(discarded.result==='missing')return {result:'missing',removed:[]};
  for(const id of discarded.removed){
   const draft=savedChangeDraftKey(pending.find(item=>item.key==='pending:'+id)?.value);
   if(draft)await repository.remove('draft',draft).catch(()=>{});
   outcome(repository.scopeName,id,{kind:'blocked',code:'request_discarded'});
  }
  return {result:'discarded',removed:discarded.removed};
 };
 if(typeof navigator.locks!=='undefined')return navigator.locks.request('mw-credit-request:'+repository.scopeName+':'+requestId,{ifAvailable:true},async lock=>lock?await run():{result:'sending',removed:[]} as DiscardResult);
 return run();
}

export async function syncSavedRequests(access:CommandAccess):Promise<SavedSyncSummary>{
 const repository=access.offline;
 const unavailable=(reason:SavedSyncSummary['reason']):SavedSyncSummary=>({remaining:0,blocked:0,synced:0,reason});
 if(!navigator.onLine)return unavailable('offline');
 if(!repository||!allowedOrigin(access))return unavailable('authorization');
 try{await access.prepareSync?.()}catch{return unavailable(navigator.onLine?'connection':'offline')}
 if(!await repository.syncAuthorized())return unavailable('authorization');
 await repository.migrateSavedNotes();
 const rows=(await repository.list('pending')).sort((a,b)=>a.savedAt-b.savedAt||a.key.localeCompare(b.key));
 let synced=0;
 for(const row of rows){if(!navigator.onLine||!await repository.syncAuthorized())break;if(row.sync?.state==='blocked')continue;const result=await syncSavedRequest(access,row.key.slice('pending:'.length));if(result.kind==='synced')synced++;}
 if(!await repository.syncAuthorized())return {...unavailable('authorization'),synced};
 const remaining=await repository.list('pending'),blocked=remaining.filter(row=>row.sync?.state==='blocked').length;
 return {remaining:remaining.length,blocked,synced,...(!navigator.onLine?{reason:'offline' as const}:remaining.length?{reason:remaining.length===blocked?'attention' as const:'waiting' as const}:{})};
}

/** One app-scoped coordinator; IndexedDB leases also serialize separate tabs. */
export function startSavedRequestSync(access:CommandAccess){
 let active=true,running=false,again=false,retries=0,timer:ReturnType<typeof setTimeout>|null=null;
 const retryDelays=[1000,2000,5000,10000,30000];
 const channel=typeof BroadcastChannel!=='undefined'&&access.offline?new BroadcastChannel('mw-credit-sync:'+access.offline.scopeName):null;
 if(channel)channel.onmessage=event=>{if(active){window.dispatchEvent(new Event('mw-offline-saved'));window.dispatchEvent(new CustomEvent('mw-offline-sync-outcome',{detail:event.data}));}};
 const run=async()=>{
  if(!active)return;if(running){again=true;return;}if(timer)clearTimeout(timer);timer=null;
  if(!navigator.onLine)return;
  running=true;
  try{const result=await syncSavedRequests(access);if(result.synced)retries=0}catch{/* Durable requests remain for reconnect. */}
  // The catch above swallows every failure, so this always runs exactly as a finally block would.
  running=false;if(!active)return;
  if(again){again=false;timer=setTimeout(()=>void run(),0)}
  // Unreadable storage (a dropped connection reopens on the next call) keeps the back-off running.
  else if(navigator.onLine&&access.offline){const rows=await access.offline.list('pending').catch(()=>null);if(active&&(rows===null||rows.some(row=>row.sync?.state!=='blocked')))timer=setTimeout(()=>void run(),retryDelays[Math.min(retries++,retryDelays.length-1)])}
 };
 const wake=()=>{retries=0;void run()},visible=()=>{if(document.visibilityState==='visible')wake()};window.addEventListener('online',wake);window.addEventListener('focus',wake);window.addEventListener('pageshow',wake);document.addEventListener('visibilitychange',visible);window.addEventListener('mw-offline-queued',wake);void run();
 return()=>{active=false;if(timer)clearTimeout(timer);channel?.close();window.removeEventListener('online',wake);window.removeEventListener('focus',wake);window.removeEventListener('pageshow',wake);document.removeEventListener('visibilitychange',visible);window.removeEventListener('mw-offline-queued',wake)};
}
