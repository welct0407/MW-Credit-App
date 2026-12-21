import {useAppUpdateBlock} from './app-update-safety';
import {Icon} from './Icon';
import {ReceiptPicker} from './ReceiptPicker';
import {readOfflineDataset} from './offline-dataset';
import {syncSavedRequest,savedRejectionMessage,isBusyOutcome} from './offline-sync';
import {draftFailure,draftLimitMessage,type DraftFailure} from './draft-state';
import {RecordAction} from './RecordAction';
import {HeaderBack} from './HeaderBack';
import {Sheet} from './Sheet';
import {DiscardDraftConfirm} from './DraftRestored';
import {announceWhenPosted} from './posted-announcements';
import {displayTimestamp,displayValue} from './display-date';
import {beginRequest} from './request-activity';
import {CompactPager} from './CompactPager';
import {PaymentResult} from './PaymentResult';
import {confirmOwnPayment,verifiedOwnReceipt,type OwnReceipt} from './own-write-apply';
import {useOnline} from './online-status';
import {RECOGNITION_DEADLINE_MS,receiptStage,receiptStageText,receiptTone,useSlowStage} from './recognition-timing';
import {ReceiptStatus} from './ReceiptStatus';
import {accountByHandText,endSentence,slipFieldNotes,slipNotReadText} from './close-recognition';
import type {OwnerOfflineRepository} from './owner-offline';
import {useEffect,useRef,useState} from 'react';
import {shortDate,dateRange,whole,forwardRuns,runAmount,type ForwardRow} from './pay-forward-text';
type ChargeRow={id:string;chargeDate:string;loanDisplayKey:string;amountRemaining:string;principalRemaining:string;interestRemaining:string;lateChargeRemaining?:string};
/** R101: a loan's next projected charge, not yet booked: the charge row shape plus its loan (the payment books it). */
type UpcomingRow=ChargeRow&{loanId:string};
type Draft={nextCursor?:string|null;asOf?:string;businessDate:string;borrower:{id:string;displayName:string};charges:ChargeRow[];upcoming?:UpcomingRow[];accounts:{id:string;label:string}[]};
/** R118: a line pays inside its charge interest, then the late charge, then principal; the late keys are optional on lines
 * from older drafts and plans (read as 0) and always sent (8-key lines of the v11 command). */
type Allocation={chargeId:string;principal:string;interest:string;lateCharge?:string;expectedPrincipalRemaining:string;expectedInterestRemaining:string;expectedLateChargeRemaining?:string;chargeDate:string};
/** The 8-key line of the v11 command, in the SQL key order. */
const line8=(row:Allocation)=>({chargeId:row.chargeId,principal:row.principal,interest:row.interest,lateCharge:row.lateCharge??'0',expectedPrincipalRemaining:row.expectedPrincipalRemaining,expectedInterestRemaining:row.expectedInterestRemaining,expectedLateChargeRemaining:row.expectedLateChargeRemaining??'0',chargeDate:row.chargeDate});
const lateOf=(row:{lateChargeRemaining?:string})=>row.lateChargeRemaining??'0';
type Materialize={loanId:string;chargeId:string;chargeDate:string;principalDue:string;interestDue:string};
/** R110 Pay Forward: a v10 principal entry (the plan read adds its effect fields), the server plan and Auto-assign's remainder previews. */
type PrincipalEntry={loanId:string;kind:'raise'|'book'|'settle';chargeId:string;chargeDate:string;amount:string;accruedInterest:string;principalDue:string;outstandingBefore?:string;outstandingAfter?:string;dailyAfter?:string;nextChargeDate?:string;nextChargeAmount?:string;payoff?:string;charges?:string};
/** R113: a loan the plan settles: its Loan Close payoff and the referral rebate its close creates (R218 V166: always pending;
 * offset stays in the type for a server before V166). */
type Close={payoff?:string;gapInterest?:string;charges?:string;rebate:{amount:string;referrer:string;offset:boolean;referrerId?:string;owedBefore?:string|null}|null};
type Plan={allocations:Allocation[];materialize:Materialize[];principal:PrincipalEntry[];forward:ForwardRow[];paidThrough:Record<string,string>;settles:string[];uncovered:string;blocked:{loanId:string;reason:string;more?:string}[];closes:Record<string,Close>};
type PlanPurpose={forward:boolean;principal:{loanId:string;amount:string}[];loans:string[]|null};
type PrincipalOption={loanId:string;amount:string;settles:boolean;entry:PrincipalEntry|null;payoffRemainder?:string|null;settleOnly?:boolean};
type Remainder={amount:string;forward:{rows:ForwardRow[];paidThrough:Record<string,string>;uncovered:string}|null;principal:PrincipalOption[];loans:Record<string,string>;repay:{purpose:PlanPurpose;settles:string[];uncovered:string}|null};
type Purpose='forward'|'principal'|'split';
type CommandPrincipal={loanId:string;kind:'raise'|'book'|'settle';chargeId:string;chargeDate:string;amount:string;accruedInterest:string;principalDue:string};
type Command={schemaVersion:3|4|5|6|7|8|9|10|11;requestId:string;borrowerId:string;selectedChargeIds?:string[];allocations?:Allocation[];cashAccountId:string;paymentDate:string;amountReceived:string;paymentMethod:'Bank Transfer'|'Cash'|'Net-off at Disbursement';allocationMethod?:'Selected Charges'|'Single Full'|'Receive All';notes:string|null;receiptId:string|null;bankReference?:string|null;transferTime?:string|null;payerLines?:{before:string|null;after:string}|null;materialize?:Materialize[];principal?:CommandPrincipal[]};
/** R075 slip recognition for the uploaded receipt; cleared with the receipt. Nothing here writes. */
type SlipField='amount'|'account'|'reference'|'date';
type Recognition={receiptId:string;phase:'reading'|'failed'|'unconfirmed'|'done';provider?:string|null;filled?:SlipField[];autoSkipped?:boolean;slipAmount?:string|null;slipAccountId?:string|null;slipReference?:string|null;referenceExists?:boolean;dateNotUsed?:string|null;autoOutcome?:'empty'|'failed';accountNote?:'unmatched'|'ambiguous'|null;slipPayer?:string|null;payerBefore?:string|null;payerAfter?:string|null;payerFirst?:boolean};
/** R095 payer name as the command and server accept it: one trimmed NFC line of 1 to 200 bytes without control characters. */
const payerText=(value:unknown)=>typeof value==='string'&&value!==''&&value===value.trim()&&!/\s\s/.test(value)&&value===value.normalize('NFC')&&new TextEncoder().encode(value).length<=200&&!/[\u0000-\u001f\u007f-\u009f]/.test(value)?value:null;
/** R095 revision 2: the route's learned payer lines (1 to 5 lines, at most 1000 bytes), or null. */
const payerLinesText=(value:unknown)=>{if(typeof value!=='string')return null;const lines=value.split('\n');return lines.length>=1&&lines.length<=5&&lines.every(line=>payerText(line)!==null)&&new TextEncoder().encode(value).length<=1000?value:null};
const previousDay=(day:string)=>{const value=new Date(day+'T00:00:00Z');value.setUTCDate(value.getUTCDate()-1);return value.toISOString().slice(0,10)};
const slipDays=(businessDate:string)=>[businessDate,previousDay(businessDate)];
const normalizedReference=(value:string)=>value.replace(/[\s-]/g,'').toUpperCase();
type Outcome={status:'posted'|'rejected';paymentId:string|null;code:string|null;recordedAt:string};
export type CommandAccess={origin:string;fixtureBorrowerId:string;ownerTesting?:boolean;offline?:OwnerOfflineRepository;offlineOnly?:boolean;prepareSync?:()=>Promise<void>;awaitStartup?:()=>Promise<void>;onPosted?:(requestId:string)=>void;openSaved?:()=>void;token:()=>Promise<string>;authFailure:(status:number)=>void};
const pendingKey='mw-credit.pending-command';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
/** presentation (R225 B4, decision 8): 'sheet' wraps the same flow in a modal sheet (Sheet.tsx) under 1051 px, with its
 * Cancel / title / Review bar and the one success moment; 'page' (default) is the page and desktop pane as before. Only the
 * presentation differs: every state, guard, command and request is the same. */
export function SelectedCharges({access,borrowerId,thai,onBack,onPosted,presentation='page'}:{access:CommandAccess;borrowerId:string;thai:boolean;onBack:()=>void;onPosted?:(requestId:string)=>void;presentation?:'page'|'sheet'}) {
 const sheet=presentation==='sheet';
 // The sync-outcome listener is registered once; thaiNow carries the current language into its blocked message.
 const thaiNow=useRef(thai);thaiNow.current=thai;
 const t=(en:string,th:string)=>thai?th:en;
 const queueEnabled=!!access.offline,online=useOnline();
 const [draft,setDraft]=useState<Draft|null>(null),[selected,setSelected]=useState<string[]>([]),[account,setAccount]=useState(''),[notes,setNotes]=useState('');
 const [state,setState]=useState<'loading'|'edit'|'review'|'sending'|'unknown'|'busy'|'posted'|'rejected'|'conflict'|'error'|'queued'>('loading');
 // R225 B4 (decision 9): in the sheet, the posted result's details open from Payment details, as from the pane's banner.
 const [sheetDetails,setSheetDetails]=useState(false);
 useAppUpdateBlock(['loading','edit','review','sending','unknown','busy','conflict'].includes(state));
 const [draftSaveFailed,setDraftSaveFailed]=useState<DraftFailure|false>(false);
 const [error,setError]=useState(''),[receipt,setReceipt]=useState<string|null>(null),[preview,setPreview]=useState<string|null>(null),[uploading,setUploading]=useState(false),[preparingReceipt,setPreparingReceipt]=useState(false),[uploadFailed,setUploadFailed]=useState(false);
 const [checking,setChecking]=useState(false),[receiptReadError,setReceiptReadError]=useState(''),[verifiedPreview,setVerifiedPreview]=useState<string|null>(null);
 const notifiedPosted=useRef<string|null>(null);
 const confirming=useRef(false),autosaveSuspended=useRef(false),legacyDraft=useRef(false);
 // R228 B4: the draft is saved from the first field change, slip, allocation edit or a restored draft, not on open (when the
 // receiving account is filled in). Cleared again by Clear Draft.
 const [edited,setEdited]=useState(false),editedRef=useRef(edited),cancelling=useRef(false),[askDiscard,setAskDiscard]=useState(false);editedRef.current=edited;
 const edit=()=>setEdited(true);
 const checkOperation=useRef(0),checkingRef=useRef(false);
 const [outcome,setOutcome]=useState<Outcome|null>(null),[checked,setChecked]=useState(false),[storageBlocked,setStorageBlocked]=useState(false);
 const command=useRef<Command|null>(null),requestId=useRef<string>(crypto.randomUUID()),generation=useRef(0),uploadGeneration=useRef(0);
 // R078 follow-up: the server's descriptor (sha256, sizeBytes) of the uploaded receipt, to verify the picked file locally.
 const receiptDescriptor=useRef<OwnReceipt['descriptor']>(null);
 const [selectionRows,setSelectionRows]=useState<Draft['charges']>([]),[savedAt,setSavedAt]=useState<number|null>(null),[localImage,setLocalImage]=useState<Blob|null>(null);
 const [allMode,setAllMode]=useState(false);
 const [changedBalances,setChangedBalances]=useState<{operation:number;generation:number;charges:Draft['charges'];upcoming:UpcomingRow[];businessDate:string}|null>(null),[unavailableLines,setUnavailableLines]=useState<string[]>([]);
 const [received,setReceived]=useState(''),[allocations,setAllocations]=useState<Allocation[]>([]);
 const [paymentMethod,setPaymentMethod]=useState<Command['paymentMethod']>('Bank Transfer'),[reviewing,setReviewing]=useState(false);
 const [bankReference,setBankReference]=useState(''),[transferTime,setTransferTime]=useState(''),[slipDate,setSlipDate]=useState<string|null>(null);
 const [recognition,setRecognition]=useState<Recognition|null>(null),recognitionTouched=useRef(new Set<string>()),[autoEmpty,setAutoEmpty]=useState(false);
 // R076: true once the receiving account is changed by hand in this form session; a restored account is not a choice.
 // R231 (owner): there is no preselected account any more; attaching a slip resets this with the account (upload).
 const accountChosen=useRef(false);
 const reviewOperation=useRef(0),autosaveChain=useRef(Promise.resolve()),autosaveTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const pageCursors=useRef<(string|undefined)[]>([undefined]);const [pageIndex,setPageIndex]=useState(0),[paging,setPaging]=useState(false);
 const [scope,setScope]=useState<'due'|'future'|'all'>('all');
 // R110 Pay Forward: Auto-assign's remainder previews, the due-only plan (offline "Use due amount"), the Partner's choice and
 // the server plan it produced. Nothing is chosen by default; Review waits for a usable plan.
 const [remainder,setRemainder]=useState<Remainder|null>(null),[dueInfo,setDueInfo]=useState<{total:string;allocations:Allocation[]}|null>(null);
 const [purpose,setPurpose]=useState<Purpose|null>(null),[principalLoan,setPrincipalLoan]=useState(''),[splitAmount,setSplitAmount]=useState('');
 // R113: the Split's principal part per loan (several loans), each settling at its payoff remainder.
 const [splitAmounts,setSplitAmounts]=useState<Record<string,string>>({});
 const [plan,setPlan]=useState<Plan|null>(null),[planLoans,setPlanLoans]=useState<Record<string,string>>({}),[planBusy,setPlanBusy]=useState(false),[choosing,setChoosing]=useState(true);
 const focusAfterRender=useRef<'change'|'choice'|null>(null),lastPurpose=useRef<PlanPurpose|null>(null),planOperation=useRef(0),changeButton=useRef<HTMLButtonElement>(null),remainderFieldset=useRef<HTMLFieldSetElement>(null);
 const _allocationMethod=allMode?'Receive All':selected.length===1?'Single Full':'Selected Charges';
 const _selectedRows=selectionRows;
 const integer=(value:string)=>/^(0|[1-9][0-9]{0,16})$/.test(value);
 const part=(value:string|undefined)=>integer(value??'0')?BigInt(value??'0'):0n;
 const allocated=allocations.reduce((sum,row)=>sum+part(row.principal)+part(row.interest)+part(row.lateCharge),0n);
 const total=integer(received)?received:'0';
 // R101: next-charge rows not already shown as recorded charges; an allocated next-charge line that is no longer offered
 // (selectionRows remembers it with its loanId) stays visible as unavailable until it is removed.
 // R110: the Pay ahead group is replaced by the Remainder block; a next-charge line restored from an older draft is shown as
 // unavailable until it is removed (the form no longer builds v9).
 const recordedIds=new Set(draft?.charges.map(row=>row.id)??[]);
 const staleProjected=plan?[]:allocations.filter(line=>!recordedIds.has(line.chargeId)&&selectionRows.some(row=>row.id===line.chargeId&&'loanId' in row)).map(line=>line.chargeId);
 const businessDate=draft?.businessDate??'';
 // R110: the plan's lines dated after the business date (its booked and recorded future charges), in date order.
 const forwardLines:ForwardRow[]=plan?plan.allocations.filter(line=>line.chargeDate>businessDate).sort((a,b)=>a.chargeDate.localeCompare(b.chargeDate)||a.chargeId.localeCompare(b.chargeId)).map(line=>{
  const loanId=plan.materialize.find(row=>row.chargeId===line.chargeId)?.loanId??plan.forward.find(row=>row.chargeId===line.chargeId)?.loanId??'';
  const partial=BigInt(line.principal)+BigInt(line.interest)+BigInt(line.lateCharge??'0')<BigInt(line.expectedPrincipalRemaining)+BigInt(line.expectedInterestRemaining)+BigInt(line.expectedLateChargeRemaining??'0');
  return {loanId,chargeId:line.chargeId,chargeDate:line.chargeDate,principalDue:line.expectedPrincipalRemaining,interestDue:line.expectedInterestRemaining,principal:line.principal,interest:line.interest,partial};}):[];
 const projectedIds=new Set([...forwardLines.map(row=>row.chargeId),...staleProjected]);
 const blockedLines=[...unavailableLines,...staleProjected];
 const materialize:Materialize[]=plan?plan.materialize.map(row=>({loanId:row.loanId,chargeId:row.chargeId,chargeDate:row.chargeDate,principalDue:row.principalDue,interestDue:row.interestDue})):[];
 const principalEntries:CommandPrincipal[]=plan?plan.principal.map(row=>({loanId:row.loanId,kind:row.kind,chargeId:row.chargeId,chargeDate:row.chargeDate,amount:row.amount,accruedInterest:row.accruedInterest,principalDue:row.principalDue})):[];
 const projectedAllocated=forwardLines.length>0;
 // Remainder paths are online only; Review waits for a chosen, fully covered plan that does not settle a loan.
 const remainderShown=!!remainder&&online&&!access.offlineOnly;
 // R113: a loan the plan settles is fine; a request that reaches a loan's principal without settling it blocks Review.
 const unsettled=plan?plan.settles.filter(loan=>!plan.principal.some(entry=>entry.loanId===loan&&entry.kind==='settle')):[];
 const remainderBlocked=(!!remainder&&(!plan||planBusy||plan.uncovered!=='0'||unsettled.length>0))||(!!plan&&(!online||!!access.offlineOnly));
 // R110 RP-4: offline, a payment above what is due may still be received as the due amount (Auto-assign's due lines, or the
 // full due charges of a complete first page).
 const dueRows=draft&&!draft.nextCursor?draft.charges.filter(row=>row.chargeDate<=draft.businessDate&&whole(row.principalRemaining)&&whole(row.interestRemaining)&&whole(lateOf(row))):null;
 const dueFallback=dueRows?.length?{total:dueRows.reduce((sum,row)=>sum+BigInt(row.principalRemaining)+BigInt(row.interestRemaining)+BigInt(lateOf(row)),0n).toString(),allocations:dueRows.map(row=>({chargeId:row.id,principal:row.principalRemaining,interest:row.interestRemaining,lateCharge:lateOf(row),expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:lateOf(row),chargeDate:row.chargeDate}))}:null;
 const offlineDue=(!online||!!access.offlineOnly)?dueInfo??dueFallback:null;
 const dueOnlyOffered=!!offlineDue&&integer(received)&&BigInt(received)>BigInt(offlineDue.total);
 const validPlan=['Bank Transfer','Cash'].includes(paymentMethod)&&integer(received)&&BigInt(total)>0n&&BigInt(total)<=92233720368547758n&&allocated===BigInt(total)&&allocations.length>0&&allocations.length<=10000&&!remainderBlocked&&allocations.every(row=>!blockedLines.includes(row.chargeId)&&integer(row.principal)&&integer(row.interest)&&integer(row.lateCharge??'0')&&integer(row.expectedLateChargeRemaining??'0')&&BigInt(row.principal)+BigInt(row.interest)+BigInt(row.lateCharge??'0')>0n&&BigInt(row.principal)<=BigInt(row.expectedPrincipalRemaining)&&BigInt(row.interest)<=BigInt(row.expectedInterestRemaining)&&BigInt(row.lateCharge??'0')<=BigInt(row.expectedLateChargeRemaining??'0'));
 const referenceText=normalizedReference(bankReference),bankTransfer=paymentMethod==='Bank Transfer';
 const slipFieldsValid=!bankTransfer||((referenceText===''||/^[A-Z0-9]{6,100}$/.test(referenceText))&&(transferTime===''||/^([01]\d|2[0-3]):[0-5]\d$/.test(transferTime)));
 // The slip date is the payment date only within {business date, the day before}; otherwise the business date.
 // R110: a remainder plan is the business day's, so its payment is dated today whatever the slip date.
 const paymentDate=draft?(!plan&&slipDate&&slipDays(draft.businessDate).includes(slipDate)?slipDate:draft.businessDate):'';
 const recognized=recognition?.phase==='done'?recognition:null;
 // R142-UX-05/06: the receipt status line. Preparing is shown in the picker's slot (it clears this line); offline, a picked
 // receipt stays on the device and is sent with the queued payment, unread.
 const stage=receiptStage({preparing:preparingReceipt,uploading,reading:recognition?.phase==='reading',offline:queueEnabled&&(!!access.offlineOnly||!online)&&!!localImage&&!receipt&&!uploadFailed});
 const stageText=receiptStageText(stage,useSlowStage(stage,recognition?.receiptId??null),thai);
 const statusEmpty=stage?!stageText:!(recognition&&recognition.phase!=='reading');
 const amountMismatch=!!recognized?.slipAmount&&received!==''&&received!==recognized.slipAmount;
 const accountMismatch=!!recognized?.slipAccountId&&account!==''&&account!==recognized.slipAccountId;
 // R231: the not-read notes under Receiving account and Bank reference, the summary's "Not read: …" and the review's hand-chosen line.
 const fieldNotes=slipFieldNotes(recognition,{account,bankReference,method:paymentMethod},thai,'บัญชีรับชำระ'),{text:notReadText,warning:notReadWarning}=slipNotReadText(recognition,{account,method:paymentMethod},thai);
 const accountByHand=accountByHandText(recognition,account,thai);
 const duplicateReference=!!recognized?.referenceExists&&bankTransfer&&referenceText!==''&&referenceText===recognized.slipReference;
 // R095 revision 2: the slip payer name is information only. A bank transfer carries the learned payer lines; the database
 // writes them only while the borrower's column still holds what the route read.
 const slipPayer=recognized?.slipPayer??null,payerLearns=!!slipPayer&&bankTransfer&&!!recognized?.payerAfter;
 const money=(value:string)=>{if(typeof value!=='string'||!/^-?[0-9]+$/.test(value))return t('Unavailable','ไม่มีข้อมูล');const n=BigInt(value),abs=n<0n?-n:n;return (n<0n?'-':'')+'฿'+abs.toLocaleString(thai?'th-TH':'en-US')};
 // R133: a write (the payment command, a receipt upload) is 'save'; the draft review, auto-assign and plan POSTs are previews
 // and pass 'read', so the header says Loading, not Saving.
 async function call(path:string,init:RequestInit={},kind:'read'|'save'=init.method&&init.method!=='GET'?'save':'read') {
  if(access.offlineOnly||!navigator.onLine)throw Error('Offline');
  const done=beginRequest(kind),controller=new AbortController(),deadline=Date.now()+15000,timer=setTimeout(()=>controller.abort(),15000);
  try {
   const token=await access.token();
   const response=await fetch(access.origin+path,{...init,signal:controller.signal,headers:{'X-MW-Wake-Deadline':String(deadline),...init.headers,Authorization:'Bearer '+token}});
   const data=await response.json();
   if(response.status===401||response.status===403){access.authFailure(response.status);throw Error('access_denied');}
   return {response,data};
  } finally {clearTimeout(timer);done();}
 }
 function retainPending(){try{sessionStorage.setItem(pendingKey,requestId.current)}catch{setStorageBlocked(true)}}
 function clearPending(){try{sessionStorage.removeItem(pendingKey)}catch{}void access.offline?.remove('pending',requestId.current).catch(()=>{})}
 // biome-ignore lint/correctness/useExhaustiveDependencies: restores pending payments and saved drafts once per borrower; access, the offline helpers, queueEnabled, call, integer, t and thai are recreated every render and must not restart the restore
 useEffect(()=>{
  const current=++generation.current;accountChosen.current=false;
  void(async()=>{
   try{
    const pending=(await access.offline?.list('pending'))?.filter(row=>(row.value.domain===undefined||row.value.domain==='payment')&&!!(row.value.command??row.value).schemaVersion&&row.value.recoveryKind!=='action');
    let prior:string|null=null;try{prior=sessionStorage.getItem(pendingKey)}catch{setStorageBlocked(true)}
    const retained=pending?.find(row=>(row.value.command??row.value).borrowerId===borrowerId)||pending?.[0];
    if(current!==generation.current)return;
    if(retained){command.current=retained.value.command??retained.value;requestId.current=command.current!.requestId;if(retained.sync?.state==='blocked'){setState('rejected');setError(savedRejectionMessage({code:retained.sync.code,data:retained.sync.outcome},thai));}else setState(queueEnabled?'queued':'unknown');return;}
    if(prior&&uuid.test(prior)){requestId.current=prior;setState('unknown');return;}
    const saved=await access.offline?.draft<any>(borrowerId);
    let data:Draft;
    if(access.offlineOnly||!navigator.onLine){
     if(!await access.offline?.authorized())throw Error();
     const prepared=await readOfflineDataset(access,'/api/payment-drafts/'+encodeURIComponent(borrowerId)+'?scope=all');const snapshot=prepared?null:await access.offline!.snapshot<Draft>(borrowerId);if(!prepared&&!snapshot)throw Error();data=prepared??snapshot!.value;setSavedAt(snapshot?.savedAt??Date.parse(prepared.asOf));
    }else{
     const response=await call('/api/payment-drafts/'+encodeURIComponent(borrowerId)+'?scope=all');if(!response.response.ok)throw Error();data=response.data;
     if(current!==generation.current)return;
     try{await access.offline?.saveSnapshot(borrowerId,data)}catch{setStorageBlocked(true)}
    }
    if(current!==generation.current)return;setDraft(data);
    // R231 (owner): the receiving account starts empty; never the borrower's preferred account. A saved draft restores its
    // account only when it was chosen (by hand or from the slip, R231 drafts); an older draft's account may be that default.
    setAccount(saved?.value.accountChosen===true&&typeof saved.value.account==='string'?saved.value.account:'');
    if(saved){setEdited(true);legacyDraft.current=saved.value.formVersion===5||(saved.value.received===undefined&&saved.value.allocations===undefined);setReceived(saved.value.received??'');setAllocations(saved.value.allocations??[]);setNotes(saved.value.notes);setPaymentMethod(saved.value.paymentMethod??'Bank Transfer');setSelectionRows(saved.value.selectionRows);setSelected(saved.value.selectionRows.map((row:any)=>row.id));setLocalImage(saved.value.image??null);setAllMode(saved.value.allMode===true);setScope('all');if(saved.value.image)setPreview(URL.createObjectURL(saved.value.image));
     setBankReference(typeof saved.value.bankReference==='string'?saved.value.bankReference:'');setTransferTime(saved.value.image&&typeof saved.value.transferTime==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(saved.value.transferTime)?saved.value.transferTime:'');setSlipDate(saved.value.image&&typeof saved.value.slipDate==='string'&&slipDays(data.businessDate).includes(saved.value.slipDate)?saved.value.slipDate:null);}
    if(saved&&legacyDraft.current&&(saved.value.selectionRows?.length??0)>0){
     setError(t('Saved selection needs conversion review with current component balances.','รายการที่บันทึกไว้ต้องตรวจสอบการแปลงด้วยยอดเงินต้นและดอกเบี้ยปัจจุบัน'));
     if(!access.offlineOnly&&navigator.onLine){
      const ids=saved.value.selectionRows.map((row:any)=>row.id),method=ids.length===1?'Single Full':'Selected Charges';
      const refreshed=await call('/api/payment-drafts/'+encodeURIComponent(borrowerId)+'/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selectedChargeIds:ids,allocationMethod:method})},'read');
      if(current!==generation.current)return;
      if(refreshed.response.ok&&refreshed.data.charges.every((row:any)=>integer(row.principalRemaining)&&integer(row.interestRemaining)&&integer(lateOf(row)))){
       const lines=refreshed.data.charges.map((row:any)=>({chargeId:row.id,principal:row.principalRemaining,interest:row.interestRemaining,lateCharge:lateOf(row),expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:lateOf(row),chargeDate:row.chargeDate}));
       setAllocations(lines);setSelectionRows(refreshed.data.charges);setReceived(lines.reduce((sum:bigint,row:Allocation)=>sum+BigInt(row.principal)+BigInt(row.interest)+BigInt(row.lateCharge??'0'),0n).toString());legacyDraft.current=false;
      }
     }
    }
    setState('edit');
   }catch{if(current===generation.current){setError(t('Unable to load payment draft.','ไม่สามารถโหลดร่างการรับชำระได้'));setState('error')}}
  })();
  return()=>{generation.current++;uploadGeneration.current++;};
 },[borrowerId]);
 // R110: a remainder plan is the server's and is not saved as lines; a restored draft runs Auto-assign again.
 const savedLines=plan?dueInfo?.allocations??[]:allocations,savedRows=plan?selectionRows.filter(row=>savedLines.some(line=>line.chargeId===row.id)):selectionRows;
 const latestDraft=useRef({formVersion:legacyDraft.current?5:6,domain:'payment',label:draft?.borrower.displayName??'',notes,account,accountChosen:account!=='',selectionRows:savedRows,selectedChargeIds:selected,allMode,scope,paymentMethod,received,allocations:savedLines,image:localImage,bankReference,transferTime,slipDate});
 // R231: accountChosen marks an account set by hand or by the slip (nothing else fills it now), the only account a draft restores.
 latestDraft.current={formVersion:legacyDraft.current?5:6,domain:'payment',label:draft?.borrower.displayName??'',notes,account,accountChosen:account!=='',selectionRows:savedRows,selectedChargeIds:selected,allMode,scope,paymentMethod,received,allocations:savedLines,image:localImage,bankReference,transferTime,slipDate};
 // biome-ignore lint/correctness/useExhaustiveDependencies: autosave debounce: the listed form fields are the save triggers and latestDraft holds the value; access.offline and borrowerId are fixed for the open form
 useEffect(()=>{
  if(state!=='edit'||!edited||command.current||autosaveSuspended.current||!draft||!access.offline)return;
  const current=generation.current;
  autosaveTimer.current=setTimeout(()=>{autosaveChain.current=autosaveChain.current.catch(()=>{}).then(async()=>{if(current!==generation.current||command.current||autosaveSuspended.current)return;const value=latestDraft.current;await access.offline!.saveDraft(borrowerId,value);if(current===generation.current&&latestDraft.current===value)setDraftSaveFailed(false)}).catch(error=>{if(current===generation.current&&!command.current){setDraftSaveFailed(draftFailure(error));window.dispatchEvent(new Event('mw-offline-save-failed'))}});},400);
  return()=>clearTimeout(autosaveTimer.current);
 },[notes,account,selectionRows,allMode,localImage,paymentMethod,received,allocations,bankReference,transferTime,slipDate,state,draft,edited]);
 const editable=useRef(false);editable.current=state==='edit'||state==='review';
 useEffect(()=>{
  const saveOnDisconnect=()=>{const current=generation.current;if(editable.current&&editedRef.current&&access.offline&&!command.current&&!autosaveSuspended.current){autosaveChain.current=autosaveChain.current.catch(()=>{}).then(async()=>{if(current!==generation.current||command.current||!editable.current||autosaveSuspended.current)return;const value=latestDraft.current;await access.offline!.saveDraft(borrowerId,value);if(current===generation.current&&latestDraft.current===value)setDraftSaveFailed(false)});void autosaveChain.current.then(()=>window.dispatchEvent(new Event('mw-offline-saved'))).catch(error=>{if(current===generation.current&&!command.current){setDraftSaveFailed(draftFailure(error));window.dispatchEvent(new Event('mw-offline-save-failed'))}})}};
  const leaving=(event:BeforeUnloadEvent)=>{if(editable.current||command.current&&state==='unknown'){event.preventDefault();event.returnValue='';}};
  window.addEventListener('offline',saveOnDisconnect);window.addEventListener('beforeunload',leaving);
  return()=>{window.removeEventListener('offline',saveOnDisconnect);window.removeEventListener('beforeunload',leaving);};
 },[access.offline,borrowerId,state]);
 async function discardDraft(){
  if(command.current)return;autosaveSuspended.current=true;setEdited(false);clearTimeout(autosaveTimer.current);uploadGeneration.current++;setState('loading');
  try{await autosaveChain.current;await access.offline?.remove('draft',borrowerId);setReceived('');setAllocations([]);setUnavailableLines([]);setChangedBalances(null);setSelected([]);setSelectionRows([]);setNotes('');setReceipt(null);setLocalImage(null);setPreview(null);setAllMode(false);setUploading(false);setUploadFailed(false);setDraftSaveFailed(false);setError('');setBankReference('');setTransferTime('');setSlipDate(null);setRecognition(null);setAccount('');accountChosen.current=false;}catch{setError(t('The draft could not be cleared.','ล้างร่างไม่สำเร็จ'));}finally{setState('edit')}
 }
 async function refreshSelection(){
  const operation=++reviewOperation.current;
  if(access.offlineOnly||!navigator.onLine){if(queueEnabled&&draft&&!legacyDraft.current&&validPlan&&draft.accounts.some(row=>row.id===account)&&!uploading&&!uploadFailed&&!changedBalances)return true;setState('edit');setError(t('A valid saved allocation plan is required before offline review.','ต้องมีแผนจัดสรรที่บันทึกและใช้ได้ก่อนตรวจสอบออฟไลน์'));return false;}
  if(localImage&&!receipt&&!queueEnabled){setError(t('Upload the saved receipt or explicitly remove it before review.','อัปโหลดหลักฐานที่บันทึกไว้หรือนำออกก่อนตรวจสอบ'));return false;}
  const current=generation.current;
  try{const {response,data}=await call('/api/payment-drafts/'+encodeURIComponent(borrowerId)+'/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amountReceived:received,allocations:allocations.map(line8),materialize,principal:principalEntries})},'read');
   if(current!==generation.current||operation!==reviewOperation.current)return false;
   if(!response.ok||data.businessDate!==draft?.businessDate||!data.accounts?.some((row:any)=>row.id===account)){
    if(data.code==='plan_changed'&&Array.isArray(data.charges))setChangedBalances({operation,generation:current,charges:data.charges,upcoming:Array.isArray(data.upcoming)?data.upcoming:[],businessDate:data.businessDate});
    setState('edit');setError(t('The allocation plan changed. Refresh balances and review each amount again.','แผนรับชำระเปลี่ยน กรุณารีเฟรชยอดและตรวจสอบแต่ละรายการอีกครั้ง'));return false;
   }return true;
  }catch{if(current!==generation.current||operation!==reviewOperation.current)return false;setState('edit');setError(t('Connect and refresh before reviewing.','เชื่อมต่อและรีเฟรชก่อนตรวจสอบ'));return false;}
 }
 function useCurrentBalances(){edit();
  if(!changedBalances||command.current||changedBalances.operation!==reviewOperation.current||changedBalances.generation!==generation.current)return;
  const current=changedBalances;reviewOperation.current++;
  // R110: a remainder plan is never patched line by line: the form reloads the server plan for the same choice.
  if(plan&&lastPurpose.current){setChangedBalances(null);setState('edit');setError('');void loadPlan(lastPurpose.current);return;}
  const unavailable:string[]=[];
  // R101: a next charge booked meanwhile is a recorded charge now; it leaves `upcoming` and shows once, without the badge.
  const nextUpcoming=current.upcoming.filter(row=>!current.charges.some(item=>item.id===row.id));
  const next=allocations.map(line=>{const row=current.charges.find(row=>row.id===line.chargeId)??nextUpcoming.find(row=>row.id===line.chargeId);if(!row||!integer(row.principalRemaining)||!integer(row.interestRemaining)||!integer(lateOf(row))){unavailable.push(line.chargeId);return line;}return {...line,lateCharge:line.lateCharge??'0',expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:lateOf(row),chargeDate:row.chargeDate};});
  const booked=current.charges.filter(row=>selectionRows.some(item=>item.id===row.id&&'loanId' in item));
  setAllocations(next);setUnavailableLines(unavailable);setChangedBalances(null);setState('edit');
  setSelectionRows(old=>old.map(row=>current.charges.find(item=>item.id===row.id)??nextUpcoming.find(item=>item.id===row.id)??row));
  setDraft(old=>old?{...old,businessDate:current.businessDate,charges:[...old.charges.map(row=>current.charges.find(item=>item.id===row.id)??row),...booked.filter(row=>!old.charges.some(item=>item.id===row.id))]}:old);
  setError(t('Current balances adopted. Paid amounts are unchanged; resolve unavailable or over-limit lines, then review again.','ใช้ยอดปัจจุบันแล้ว ยอดจัดสรรไม่เปลี่ยน กรุณาแก้ไขรายการที่ใช้ไม่ได้หรือเกินยอด แล้วตรวจสอบอีกครั้ง'));
 }
 async function autoAssign(slipAmount?:string):Promise<'assigned'|'empty'|'failed'|'skipped'>{
  if(slipAmount===undefined&&allocations.some(row=>part(row.principal)>0n||part(row.interest)>0n||part(row.lateCharge)>0n)&&!window.confirm(projectedAllocated?t('Replace the current allocation plan with Auto-assign? Next charges you ticked will be cleared.','แทนที่แผนจัดสรรปัจจุบันด้วยการจัดสรรอัตโนมัติหรือไม่ งวดถัดไปที่เลือกไว้จะถูกล้าง'):t('Replace the current allocation plan with Auto-assign?','แทนที่แผนจัดสรรปัจจุบันด้วยการจัดสรรอัตโนมัติหรือไม่')))return 'skipped';
  edit();const amount=slipAmount??received;
  if(!integer(amount)||BigInt(amount)<=0n)return 'skipped';const current=generation.current,operation=++reviewOperation.current;setAutoEmpty(false);
  try{const {response,data}=await call('/api/payment-drafts/'+encodeURIComponent(borrowerId)+'/auto-assign',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amountReceived:amount,lineVersion:11})},'read');if(current!==generation.current||operation!==reviewOperation.current)return 'skipped';if(!response.ok||!Array.isArray(data?.allocations))throw Error();legacyDraft.current=false;setUnavailableLines([]);setChangedBalances(null);setAllocations(data.allocations);
   // R110: money beyond what is due opens the Remainder block (nothing chosen); its previews come with the answer.
   planOperation.current++;setPlan(null);setPurpose(null);setPlanBusy(false);setChoosing(true);setSplitAmount('');lastPurpose.current=null;
   if(typeof data.allocated==='string')setDueInfo({total:data.allocated,allocations:data.allocations});
   const extra=typeof data.unallocated==='string'&&whole(data.unallocated)?BigInt(data.unallocated):0n,previews=data.remainder&&typeof data.remainder==='object'?data.remainder:null;
   if(extra>0n&&data.remainder!==undefined){const options:PrincipalOption[]=Array.isArray(previews?.principal)?previews.principal.filter((row:any)=>typeof row?.loanId==='string'&&whole(row?.amount)):[];
    const repay=previews?.repay&&typeof previews.repay==='object'&&Array.isArray(previews.repay.purpose?.principal)&&previews.repay.purpose.principal.length?previews.repay:null;
    setRemainder({amount:extra.toString(),forward:previews?.forward&&Array.isArray(previews.forward.rows)?previews.forward:null,principal:options,loans:previews?.loans&&typeof previews.loans==='object'?previews.loans:{},repay});setPrincipalLoan(options[0]?.loanId??'');setSplitAmounts({});}
   else setRemainder(null);setSelectionRows(data.charges.filter((row:any)=>data.allocations.some((line:Allocation)=>line.chargeId===row.id)));setSelected(data.allocations.map((line:Allocation)=>line.chargeId));setError('');
   // Auto-assign covers charges due by the business date only; say so instead of leaving ฿0 allocated silently.
   if(!data.allocations.length){setAutoEmpty(true);return 'empty';}return 'assigned';}catch{if(current===generation.current&&operation===reviewOperation.current)setError(t('Unable to auto-assign. Refresh and try again.','จัดสรรอัตโนมัติไม่สำเร็จ กรุณารีเฟรชและลองอีกครั้ง'));return 'failed';}
 }
 /** R110: leave the remainder choice; plan lines go back to the due-only lines Auto-assign gave. */
 function clearRemainder(){
  planOperation.current++;if(remainder||plan)setAllocations(dueInfo?.allocations??[]);
  setRemainder(null);setPurpose(null);setPlan(null);setPlanBusy(false);setChoosing(true);setSplitAmount('');lastPurpose.current=null;
 }
 /** R110: the allocation rows of a plan line, labelled from the recorded charge or the loan. */
 function planRows(next:Plan,loans:Record<string,string>):ChargeRow[]{
  return next.allocations.map(line=>{const recorded=draft?.charges.find(row=>row.id===line.chargeId);const loanId=next.materialize.find(row=>row.chargeId===line.chargeId)?.loanId??next.forward.find(row=>row.chargeId===line.chargeId)?.loanId??next.principal.find(row=>row.chargeId===line.chargeId)?.loanId;
   return {id:line.chargeId,chargeDate:line.chargeDate,loanDisplayKey:recorded?.loanDisplayKey??(loanId?loans[loanId]:undefined)??'',amountRemaining:(BigInt(line.expectedPrincipalRemaining)+BigInt(line.expectedInterestRemaining)+BigInt(line.expectedLateChargeRemaining??'0')).toString(),principalRemaining:line.expectedPrincipalRemaining,interestRemaining:line.expectedInterestRemaining,lateChargeRemaining:line.expectedLateChargeRemaining??'0'};});
 }
 /** R110: the server's plan for the chosen use of the remainder (POST /plan); a usable plan collapses the choice. */
 async function loadPlan(body:PlanPurpose){
  const operation=++planOperation.current,current=generation.current;lastPurpose.current=body;setPlanBusy(true);setPlan(null);setError('');
  try{const {response,data}=await call('/api/payment-drafts/'+encodeURIComponent(borrowerId)+'/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amountReceived:received,purpose:body})},'read');
   if(operation!==planOperation.current||current!==generation.current)return;
   const value=data?.plan;
   if(!response.ok||!value||!Array.isArray(value.allocations)||!value.allocations.every((line:any)=>typeof line?.chargeId==='string'&&[line.principal,line.interest,line.lateCharge??'0',line.expectedPrincipalRemaining,line.expectedInterestRemaining,line.expectedLateChargeRemaining??'0'].every(whole)&&typeof line.chargeDate==='string'))throw Error();
   const next:Plan={allocations:value.allocations.map((line:any)=>({chargeId:line.chargeId,principal:line.principal,interest:line.interest,lateCharge:line.lateCharge??'0',expectedPrincipalRemaining:line.expectedPrincipalRemaining,expectedInterestRemaining:line.expectedInterestRemaining,expectedLateChargeRemaining:line.expectedLateChargeRemaining??'0',chargeDate:line.chargeDate})),
    materialize:Array.isArray(value.materialize)?value.materialize:[],principal:Array.isArray(value.principal)?value.principal:[],forward:Array.isArray(value.forward)?value.forward:[],
    paidThrough:value.paidThrough&&typeof value.paidThrough==='object'?value.paidThrough:{},settles:Array.isArray(value.settles)?value.settles:[],uncovered:whole(value.uncovered)?value.uncovered:'0',
    blocked:Array.isArray(value.blocked)?value.blocked:[],closes:data.closes&&typeof data.closes==='object'?data.closes:{}};
   const loans=data.loans&&typeof data.loans==='object'?data.loans:{};
   reviewOperation.current++;legacyDraft.current=false;setUnavailableLines([]);setChangedBalances(null);setPlan(next);setPlanLoans(loans);setAllocations(next.allocations);setSelectionRows(planRows(next,loans));setSelected(next.allocations.map(line=>line.chargeId));
   if(next.uncovered==='0'&&next.settles.every(loan=>next.principal.some(entry=>entry.loanId===loan&&entry.kind==='settle'))){setChoosing(false);focusAfterRender.current='change';}
  }catch{if(operation===planOperation.current&&current===generation.current){setPlan(null);setError(t('Unable to prepare this plan. Refresh and try again.','เตรียมแผนนี้ไม่สำเร็จ กรุณารีเฟรชแล้วลองอีกครั้ง'));}}
  finally{if(operation===planOperation.current&&current===generation.current)setPlanBusy(false);}
 }
 const principalOption=remainder?.principal.find(row=>row.loanId===principalLoan)??remainder?.principal[0];
 function choose(next:Purpose){
  setPurpose(next);
  if(next==='forward')void loadPlan({forward:true,principal:[],loans:null});
  // R113: Repay principal is the server's purpose over the loans in Row ID order (payoff remainders settle loans).
  else if(next==='principal'&&remainder?.repay)void loadPlan(remainder.repay.purpose);
  else if(next==='principal'){if(principalOption)void loadPlan({forward:false,principal:[{loanId:principalOption.loanId,amount:principalOption.amount}],loans:null});else{planOperation.current++;setPlan(null);}}
  else{planOperation.current++;setPlan(null);setAllocations(dueInfo?.allocations??[]);}
 }
 function applySplit(){edit();
  // R113: several loans each take their own principal part (a part equal to a loan's payoff remainder settles it).
  if(remainder&&remainder.principal.length>1){
   const parts=remainder.principal.filter(row=>whole(splitAmounts[row.loanId])&&BigInt(splitAmounts[row.loanId])>0n).map(row=>({loanId:row.loanId,amount:splitAmounts[row.loanId]}));
   if(!parts.length||parts.reduce((sum,row)=>sum+BigInt(row.amount),0n)>=BigInt(remainder.amount))return;
   void loadPlan({forward:true,principal:parts,loans:null});return;
  }
  if(!principalOption||!whole(splitAmount)||BigInt(splitAmount)<=0n||!remainder||BigInt(splitAmount)>=BigInt(remainder.amount))return;
  void loadPlan({forward:true,principal:[{loanId:principalOption.loanId,amount:splitAmount}],loans:null});
 }
 function changeChoice(){focusAfterRender.current='choice';setChoosing(true);}
 // RP-5: focus moves once the collapsed line (Change) or the reopened choice has rendered, never to the page body.
 useEffect(()=>{
  if(focusAfterRender.current==='change'&&changeButton.current){focusAfterRender.current=null;changeButton.current.focus();}
  else if(focusAfterRender.current==='choice'&&remainderFieldset.current){focusAfterRender.current=null;(remainderFieldset.current.querySelector<HTMLInputElement>('input[name="remainder-purpose"]:checked')??remainderFieldset.current.querySelector<HTMLInputElement>('input[name="remainder-purpose"]'))?.focus();}
 });
 function useDueAmount(){edit();
  const due=dueInfo??dueFallback;if(!due)return;
  reviewOperation.current++;legacyDraft.current=false;planOperation.current++;setRemainder(null);setPurpose(null);setPlan(null);setChoosing(true);lastPurpose.current=null;
  setReceived(due.total);setAllocations(due.allocations);setSelectionRows(draft?.charges.filter(row=>due.allocations.some(line=>line.chargeId===row.id))??[]);setError('');
 }
 function editLine(row:Draft['charges'][number],field:'principal'|'interest'|'lateCharge',value:string){
  if(!integer(row.principalRemaining)||!integer(row.interestRemaining)||!integer(lateOf(row))){setError(t('Refresh current balances online before editing this saved charge.','รีเฟรชยอดปัจจุบันขณะออนไลน์ก่อนแก้ไขรายการที่บันทึกไว้'));return;}
  legacyDraft.current=false;reviewOperation.current++;setError('');setAutoEmpty(false);
  setAllocations(old=>{const existing=old.find(line=>line.chargeId===row.id)??{chargeId:row.id,principal:'0',interest:'0',lateCharge:'0',expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:lateOf(row),chargeDate:row.chargeDate};const next={...existing,[field]:value};return [...old.filter(line=>line.chargeId!==row.id),...(next.principal==='0'&&next.interest==='0'&&(next.lateCharge??'0')==='0'?[]:[next])];});
  setSelectionRows(old=>old.some(item=>item.id===row.id)?old:[...old,row]);
 }
 function toggleLine(row:Draft['charges'][number],checked:boolean){
  legacyDraft.current=false;reviewOperation.current++;setAutoEmpty(false);
  if(!checked){setAllocations(old=>old.filter(line=>line.chargeId!==row.id));return;}
  if(!integer(row.principalRemaining)||!integer(row.interestRemaining)||!integer(lateOf(row)))return;
  const available=BigInt(total)-allocated;if(available<=0n)return;
  // R118: interest, then the late charge, then principal.
  const interest=available<BigInt(row.interestRemaining)?available:BigInt(row.interestRemaining),afterInterest=available-interest,lateCharge=afterInterest<BigInt(lateOf(row))?afterInterest:BigInt(lateOf(row)),rest=afterInterest-lateCharge,principal=rest<BigInt(row.principalRemaining)?rest:BigInt(row.principalRemaining);
  setAllocations(old=>[...old.filter(line=>line.chargeId!==row.id),{chargeId:row.id,principal:principal.toString(),interest:interest.toString(),lateCharge:lateCharge.toString(),expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,expectedLateChargeRemaining:lateOf(row),chargeDate:row.chargeDate}]);setSelectionRows(old=>old.some(item=>item.id===row.id)?old:[...old,row]);
 }
 async function chargePage(index:number){
  if(paging)return;
  const cursor=index>pageIndex?draft?.nextCursor:pageCursors.current[index];if(index>pageIndex&&!cursor)return;
  const current=generation.current;setPaging(true);
  try{const path='/api/payment-drafts/'+encodeURIComponent(borrowerId)+'?scope=all'+(cursor?'&cursor='+encodeURIComponent(cursor):'');const cached=access.offlineOnly||!navigator.onLine?await readOfflineDataset(access,path):null;const {response,data}=cached?{response:{ok:true},data:cached}:await call(path);if(current!==generation.current)return;if(!response.ok)throw Error();pageCursors.current[index]=cursor??undefined;setDraft(data);setPageIndex(index)}catch{if(current===generation.current)setError(t('Unable to load the page.','โหลดหน้านี้ไม่ได้'));}finally{if(current===generation.current)setPaging(false)}
 }
 const autoBlocked=!!access.offlineOnly||!online||!integer(received)||BigInt(total)<=0n;
 async function review(){if(reviewing)return;setState('review');setReviewing(true);try{await refreshSelection()}finally{setReviewing(false)}}
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview]);
 async function upload(file:File|undefined){edit();
  const seq=++uploadGeneration.current,current=generation.current;setUploading(false);setReceipt(null);setPreview(null);setUploadFailed(false);setRecognition(null);setSlipDate(null);setTransferTime('');
  setLocalImage(file??null);receiptDescriptor.current=null;if(!file)return;
  // R231 (owner): attaching or replacing a slip (an image this form accepts) empties the receiving account and the bank
  // reference; only this slip's read (or a hand choice, also while it is read) fills them, so an earlier slip's or a restored
  // account never stays under it.
  if(['image/png','image/jpeg'].includes(file.type)&&file.size>0&&file.size<=5242880){setAccount('');setBankReference('');accountChosen.current=false;recognitionTouched.current=new Set();}
  if(access.offlineOnly||!navigator.onLine){if(['image/png','image/jpeg'].includes(file.type)&&file.size>0&&file.size<=5242880){setPreview(URL.createObjectURL(file));return;}setUploadFailed(true);return;}
  if(!navigator.onLine||!['image/png','image/jpeg'].includes(file.type)||!file.size||file.size>5242880){setUploadFailed(true);setError(t('Choose a PNG or JPEG up to 5 MiB while online.','เลือก PNG หรือ JPEG ไม่เกิน 5 MiB ขณะออนไลน์'));return;}
  setPreview(URL.createObjectURL(file));setUploading(true);const id=crypto.randomUUID();
  try{const {response,data}=await call('/api/payment-commands/'+requestId.current+'/receipts/'+id,{method:'POST',headers:{'Content-Type':file.type,'X-Borrower-ID':borrowerId},body:file});if(!response.ok)throw Error();if(seq!==uploadGeneration.current||current!==generation.current)return;receiptDescriptor.current=data?.receipt??null;setReceipt(id);setError('');void recognize(id,seq);}
  catch{if(seq===uploadGeneration.current&&current===generation.current){setUploadFailed(true);setError(t('Receipt upload failed. Retry or remove the receipt before confirming.','อัปโหลดหลักฐานไม่สำเร็จ ลองอีกครั้งหรือนำหลักฐานออกก่อนยืนยัน'));}}
  finally{if(seq===uploadGeneration.current&&current===generation.current)setUploading(false);}
 }
 // R231 (D1): removing a read slip also removes what it filled: the account unless chosen by hand, the reference unless typed.
 function dropSlipFields(){if(recognition?.phase!=='done')return;if(!accountChosen.current)setAccount('');if(!recognitionTouched.current.has('reference'))setBankReference('');}
 // R075: read the uploaded slip once; fill only empty fields, never block review or confirm.
 async function recognize(id:string,seq:number){
  const current=generation.current;recognitionTouched.current=new Set();setRecognition({receiptId:id,phase:'reading'});
  const stale=()=>seq!==uploadGeneration.current||current!==generation.current||!!command.current;
  const done=beginRequest('receipt'),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),RECOGNITION_DEADLINE_MS);
  try{
   if(access.offlineOnly||!navigator.onLine)throw Error('Offline');
   const token=await access.token();
   const response=await fetch(access.origin+'/api/payment-commands/'+requestId.current+'/receipts/'+id+'/recognition',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Borrower-ID':borrowerId},cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
   if(response.status===401||response.status===403){access.authFailure(response.status);throw Error('access_denied');}
   const data=await response.json();
   if(stale())return;
   if(response.ok&&data?.status==='unrecognized'){setRecognition({receiptId:id,phase:'unconfirmed'});return;}
   if(!response.ok||data?.status!=='recognized'||!data.suggestion||typeof data.suggestion!=='object')throw Error('unavailable');
   applyRecognition(id,data);
  }catch{if(!stale())setRecognition({receiptId:id,phase:'failed'});}
  finally{clearTimeout(timer);done();}
 }
 function applyRecognition(id:string,data:any){
  if(!draft)return;
  const s=data.suggestion,latest=latestDraft.current,touched=recognitionTouched.current,filled:SlipField[]=[];
  const text=(value:unknown)=>typeof value==='string'?value:null;
  const amount=text(s.amountReceived),accountId=text(s.cashAccountId),reference=text(s.bankReference),day=text(s.paymentDate),time=text(s.transferTime);
  const slipAmount=amount&&/^[1-9][0-9]{0,16}$/.test(amount)?amount:null;
  const slipAccountId=accountId&&draft.accounts.some(row=>row.id===accountId)?accountId:null;
  const slipReference=reference&&/^[A-Z0-9]{6,100}$/.test(reference)?reference:null;
  const slipDay=day&&slipDays(draft.businessDate).includes(day)?day:null;
  const slipTime=time&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)?time:null;
  // A field typed during recognition counts as not empty.
  const amountFilled=!!slipAmount&&latest.received===''&&!touched.has('amount');
  if(amountFilled){legacyDraft.current=false;reviewOperation.current++;setReceived(slipAmount!);filled.push('amount');}
  // R076: the slip's matched account fills the account (emptied when the slip was attached, R231); an account chosen by hand,
  // also while the slip was read, stays (mismatch note). An unmatched or ambiguous account leaves it empty (slipFieldNotes).
  if(slipAccountId&&latest.account!==slipAccountId&&!accountChosen.current){setAccount(slipAccountId);filled.push('account');}
  if(!touched.has('method')&&latest.paymentMethod!=='Bank Transfer'){reviewOperation.current++;setPaymentMethod('Bank Transfer');}
  if(slipReference&&normalizedReference(latest.bankReference)===''&&!touched.has('reference')){setBankReference(slipReference);filled.push('reference');}
  if(slipDay){setSlipDate(slipDay);filled.push('date');}
  // The slip transfer time has no form field: it is carried with an accepted slip date into the command (Created At).
  setTransferTime(slipTime&&slipDay?slipTime:'');
  const autoRun=amountFilled&&latest.allocations.length===0&&!access.offlineOnly&&navigator.onLine;
  const provider=typeof data.provider==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(data.provider)?data.provider.charAt(0).toUpperCase()+data.provider.slice(1):null;
  const warnings:any[]=Array.isArray(data.warnings)?data.warnings:[],outside=warnings.find(w=>w?.code==='date_outside_window');
  // A slip date outside {business date, day before} is never used; name it when it was readable.
  const outsideDate=text(outside?.date)??(day&&!slipDay?day:null);
  const dateNotUsed=outside||(day&&!slipDay)?(outsideDate&&/^\d{4}-\d{2}-\d{2}$/.test(outsideDate)?outsideDate:''):null;
  // The slip printed a recipient number that matched no account, or more than one: say so under Receiving account.
  const accountNote=slipAccountId?null:warnings.some(w=>w?.code==='account_ambiguous')?'ambiguous':warnings.some(w=>w?.code==='account_unmatched')||accountId?'unmatched':null;
  // R095: the payer name read from the slip and the payer lines a posted payment would store; nothing when no name was read.
  const payer=data.payer&&typeof data.payer==='object'?data.payer:null,slipPayer=payerText(payer?.slipName),payerAfter=slipPayer?payerLinesText(payer?.after):null;
  const payerBefore=typeof payer?.before==='string'?payer.before:null,payerFirst=Array.isArray(payer?.lines)&&payer.lines.length===0;
  setRecognition({receiptId:id,phase:'done',provider,filled,autoSkipped:amountFilled&&!autoRun,slipAmount,slipAccountId,slipReference,referenceExists:warnings.some(w=>w?.code==='reference_exists'),dateNotUsed,accountNote,slipPayer,payerBefore,payerAfter,payerFirst});
  if(autoRun)void autoAssign(slipAmount!).then(outcome=>{if(outcome==='empty'||outcome==='failed')setRecognition(old=>old?.receiptId===id&&old.phase==='done'?{...old,autoOutcome:outcome}:old)});
 }
 function result(data:any){
  if(data.kind==='recorded'){if(data.originalOutcome.status==='rejected')setError(savedRejectionMessage({data},thai));setOutcome(data.originalOutcome);setState(data.originalOutcome.status);if(!queueEnabled||data.originalOutcome.status==='posted')clearPending();if(data.originalOutcome.status==='posted'&&notifiedPosted.current!==requestId.current){notifiedPosted.current=requestId.current;
   // R078 follow-up: applied and its receipt stored now (this screen closes once the payment is announced).
   void confirmOwnPayment(access,requestId.current,command.current?.receiptId?{receiptId:command.current.receiptId,file:localImage,descriptor:receiptDescriptor.current}:undefined);(onPosted??access.onPosted)?.(requestId.current);}}
  else if(data.code==='command_conflict'||data.kind==='conflict'){setState('conflict');if(!queueEnabled)clearPending();}
  // W4-UX-02/03: busy is a known non-outcome (nothing applied); the same command is retried, never "outcome unknown".
  else if(data.code==='command_busy'){setState('busy');setError('');}
  else{setState('unknown');setChecked(data.kind==='unresolved');}
 }
 async function confirm(){if(confirming.current)return;confirming.current=true;setReviewing(true);try{await confirmOnce()}finally{confirming.current=false;setReviewing(false)}}
 async function confirmOnce(){
  if((access.offlineOnly||!navigator.onLine)&&!queueEnabled)return;
  if(!command.current && !(await refreshSelection()))return;
  if(!command.current){if(!draft||!validPlan||uploading||preparingReceipt||uploadFailed)return;if(!slipFieldsValid)return;// R118: one version, v11 = the v10 keys with 8-key lines; materialize and principal are empty without a remainder plan
   // (the server then posts the lines as given); payerLines null unless the slip payer is learned.
   command.current={schemaVersion:11,requestId:requestId.current,borrowerId,allocations:allocations.map(line8),cashAccountId:account,paymentDate,amountReceived:received,paymentMethod,notes:notes===''?null:notes,receiptId:receipt??(queueEnabled&&localImage?crypto.randomUUID():null),bankReference:bankTransfer&&referenceText?referenceText:null,transferTime:bankTransfer&&transferTime?transferTime:null,
    payerLines:payerLearns?{before:recognized!.payerBefore??null,after:recognized!.payerAfter!}:null,materialize:materialize.map(row=>({...row})),principal:principalEntries.map(row=>({...row}))};}
  if(queueEnabled){
   clearTimeout(autosaveTimer.current);autosaveSuspended.current=true;await autosaveChain.current;
   try{
    const existing=await access.offline!.pending(requestId.current);
    if(!existing){await access.offline!.savePending(requestId.current,{domain:'payment',recoveryKind:'payment',command:command.current,...(localImage&&!receipt?{receipt:{id:command.current!.receiptId!,image:localImage,borrowerId}}:{})});}
    await access.offline!.remove('draft',borrowerId).catch(()=>{});
    retainPending();setState('queued');setError('');window.dispatchEvent(new Event('mw-offline-saved'));
    const outcome=await syncSavedRequest(access,requestId.current);
    if(outcome.kind==='blocked'){setState('rejected');setError(savedRejectionMessage(outcome,thai));}
    else if(isBusyOutcome(outcome)){setState('busy');setError('');}
    else if(outcome.data)result(outcome.data);
   }catch{setStorageBlocked(true);setState('unknown');setChecked(false);retainPending();setError(t('The confirmed payment could not be saved on this device. Keep this reference and retry only this same request after checking its status.','บันทึกคำขอรับชำระที่ยืนยันในอุปกรณ์ไม่สำเร็จ เก็บหมายเลขอ้างอิงและลองเฉพาะคำขอเดิมหลังตรวจสอบสถานะ'));}
   return;
  }
  clearTimeout(autosaveTimer.current);await autosaveChain.current;
  try{if(access.offline){await access.offline.savePending(requestId.current,command.current);await access.offline.remove('draft',borrowerId)}}catch{setStorageBlocked(true);setState('unknown');setChecked(false);retainPending();setError(t('The original command is locked. Storage could not be completed and no payment was sent by this attempt. Keep the reference, check status, and retry only this same command.','คำขอเดิมถูกล็อก บันทึกในอุปกรณ์ไม่สำเร็จและครั้งนี้ยังไม่ได้ส่งรับชำระ เก็บหมายเลขอ้างอิง ตรวจสอบสถานะ แล้วลองเฉพาะคำขอเดิม'));return;}
  checkOperation.current++;setChecking(false);retainPending();setState('sending');setChecked(false);setError('');const current=generation.current;
  try{const {data}=await call('/api/payment-commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command.current)});if(current===generation.current)result(data)}
  catch{if(current===generation.current)setState('unknown');}
 }
 const resultNow=useRef(result);resultNow.current=result;
 // R225 B4 (Chase): a sheet closed with Done while its payment waited on this device still announces the post when it syncs
 // (onPosted: the borrower's banner), as the page did. The announcement is bound to this owner's repository and dropped on
 // sign-out or an owner or environment change (posted-announcements.ts); the payment and its queue are untouched.
 const queuedAtClose=useRef({sheet,state,onPosted:onPosted??access.onPosted,repository:access.offline});queuedAtClose.current={sheet,state,onPosted:onPosted??access.onPosted,repository:access.offline};
 useEffect(()=>()=>{const last=queuedAtClose.current;if(last.sheet&&last.state==='queued'&&last.onPosted&&last.repository)announceWhenPosted(last.repository,requestId.current,last.onPosted)},[]);
 useEffect(()=>{const completed=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail?.requestId===requestId.current){if(detail.kind==='blocked'){setState('rejected');setError(savedRejectionMessage(detail,thaiNow.current));}else if(detail.data)resultNow.current(detail.data)}};window.addEventListener('mw-offline-sync-outcome',completed);return()=>window.removeEventListener('mw-offline-sync-outcome',completed)},[]);
 async function check(){
  if(checkingRef.current)return;checkingRef.current=true;
  const current=generation.current,operation=++checkOperation.current;setChecking(true);setError('');setChecked(false);
  try{const {response,data}=await call('/api/payment-commands/'+requestId.current);if(current!==generation.current||operation!==checkOperation.current)return;if(!response.ok)throw Error();result(data)}
  catch{if(current===generation.current&&operation===checkOperation.current)setError(t('Status is unavailable. Keep this reference and check again.','ไม่สามารถตรวจสอบสถานะได้ เก็บหมายเลขอ้างอิงนี้และลองอีกครั้ง'));}
  finally{if(current===generation.current&&operation===checkOperation.current){checkingRef.current=false;setChecking(false);}}
 }
 // biome-ignore lint/correctness/useExhaustiveDependencies: loads the stored receipt once the payment is posted (state is the trigger); localImage, access and t are read at that moment on purpose
 useEffect(()=>{
  if(state!=='posted'||!command.current?.receiptId)return;
  const current=generation.current,controller=new AbortController();let objectUrl:string|undefined,active=true;
  const timer=setTimeout(()=>controller.abort(),15000);setReceiptReadError('');
  void(async()=>{
   try{
    // R078 follow-up: the picked file is shown when it is byte-identical to the stored receipt (upload sha256 and
    // size); otherwise the verified copy is downloaded once and shared with the payment result and the offline seed.
    const image=await verifiedOwnReceipt(access,requestId.current,command.current!.receiptId!,{file:localImage,descriptor:receiptDescriptor.current});if(!image)throw Error();if(current!==generation.current||controller.signal.aborted)return;
    objectUrl=URL.createObjectURL(image);setVerifiedPreview(objectUrl);
   }catch{if(current===generation.current&&active)setReceiptReadError(t('Payment remains Posted. The receipt could not be loaded.','ผลรับชำระยังคงบันทึกแล้ว แต่ไม่สามารถโหลดหลักฐานได้'));}
   finally{clearTimeout(timer);}
  })();
  return()=>{active=false;clearTimeout(timer);controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[state]);

 // R101 wording (Echo W-01, W-02, W-03, A-01).
 const nextChargeBadge=t('Next charge · not yet due','งวดถัดไป · ยังไม่ครบกำหนด');
 const nextChargeHelp=t('Not yet due: confirming creates this charge and pays it.','ยังไม่ครบกำหนด: เมื่อยืนยัน ระบบจะสร้างรายการเรียกเก็บนี้และรับชำระทันที');
 const nextChargeLabel=t(', next charge, not yet due',' งวดถัดไป ยังไม่ครบกำหนด');
 // R110 wording (Echo RP-1 to RP-7).
 const partialBadge=t('Partial','ชำระบางส่วน');
 const num=(value:string|undefined)=>whole(value)?BigInt(value as string).toLocaleString(thai?'th-TH':'en-US'):'—';
 const runText=(run:ForwardRow[])=>dateRange(run[0].chargeDate,run.at(-1)!.chargeDate,thai)+' · '+num(runAmount(run[0]))+(run.length>1?' × '+run.length:'');
 const throughText=(paidThrough:Record<string,string>)=>{const days=Object.values(paidThrough).sort();return days.length?t('paid through ','ชำระถึง ')+shortDate(days.at(-1),thai):''};
 const forwardPreview=(value:NonNullable<Remainder['forward']>)=>value.rows.length?[forwardRuns(value.rows).map(run=>dateRange(run[0].chargeDate,run.at(-1)!.chargeDate,thai)+' ('+(run[0].partial?num(whole(run[0].principal)&&whole(run[0].interest)?(BigInt(run[0].principal)+BigInt(run[0].interest)).toString():'0')+', '+t('partial','ชำระบางส่วน'):num(runAmount(run[0]))+' × '+run.length)+')').join(', '),throughText(value.paidThrough)].filter(Boolean).join(', '):t('No future charge can be paid','ไม่มีงวดที่ชำระล่วงหน้าได้');
 // R114 (2): the remainder short of a loan's payoff remainder says how much more closes it ("฿<more> more closes <loan>").
 const moreCloses=(loanId:string,more:string)=>t(money(more)+' more closes '+loanLabel(loanId),'อีก '+money(more)+' จะปิด '+loanLabel(loanId));
 const shortOfPayoff=(option:PrincipalOption|undefined)=>option&&whole(option.payoffRemainder??undefined)&&remainder&&BigInt(remainder.amount)<BigInt(option.payoffRemainder as string)?(BigInt(option.payoffRemainder as string)-BigInt(remainder.amount)).toString():null;
 // R114 (2): beside each Split part: the plan's "more" for a part that does not settle the loan, else the remainder short of
 // its payoff, else what closes it.
 const splitHint=(row:PrincipalOption)=>{const blocked=plan?.blocked.find(item=>item.loanId===row.loanId&&item.reason==='needs_gap_interest'&&whole(item.more));
  if(blocked)return moreCloses(row.loanId,blocked.more as string);const short=shortOfPayoff(row);if(short)return moreCloses(row.loanId,short);
  return whole(row.payoffRemainder??undefined)?t(money(row.payoffRemainder as string)+' closes this loan','ยอด '+money(row.payoffRemainder as string)+' ปิดสินเชื่อนี้'):'';};
 const principalPreview=(option:PrincipalOption|undefined)=>option&&shortOfPayoff(option)?moreCloses(option.loanId,shortOfPayoff(option) as string):!option?t('No loan can take a principal repayment','ไม่มีสินเชื่อที่รับชำระเงินต้นได้'):option.settles?t('This settles the loan','ยอดนี้ปิดสินเชื่อได้'):option.entry?num(option.entry.outstandingBefore)+' → '+num(option.entry.outstandingAfter)+', '+t('new interest ','ดอกเบี้ยใหม่ ')+num(option.entry.dailyAfter)+t('/day','/วัน'):'';
 const loanLabel=(loanId:string)=>planLoans[loanId]??remainder?.loans[loanId]??loanId;
 const planLoanCount=plan?new Set([...plan.principal.map(row=>row.loanId),...Object.keys(plan.paidThrough)]).size:0;
 // RP-6 summary: per loan "Paid through <date>", or after a principal repayment "Next charge <date · amount>" with the new
 // outstanding principal and daily interest.
 const planSummary=plan?[...plan.principal.filter(entry=>entry.kind!=='settle').map(entry=>(planLoanCount>1?loanLabel(entry.loanId)+': ':'')+(plan.paidThrough[entry.loanId]?'':t('Next charge ','งวดถัดไป ')+shortDate(entry.nextChargeDate,thai)+' · '+money(entry.nextChargeAmount??'')+' · ')
   +t('Outstanding ','เงินต้นคงเหลือ ')+num(entry.outstandingBefore)+' → '+num(entry.outstandingAfter)+' · '+t('new interest ','ดอกเบี้ยใหม่ ')+num(entry.dailyAfter)+t('/day','/วัน')),
  ...Object.entries(plan.paidThrough).sort(([a],[b])=>a.localeCompare(b)).map(([loan,day])=>(planLoanCount>1?loanLabel(loan)+': ':'')+t('Paid through ','ชำระถึง ')+shortDate(day,thai))].join(' · '):'';
 // R113 (Archie D3): one line per loan the payment closes, with its payoff and the referral rebate its close creates.
 const settledEntries=plan?plan.principal.filter(entry=>entry.kind==='settle'):[];
 const owedSoFar=new Map<string,bigint>();
 const closeLines=settledEntries.map(entry=>{const close=plan?.closes[entry.loanId];const payoff=close?.payoff??entry.payoff;
  const parts=[whole(entry.accruedInterest)&&entry.accruedInterest!=='0'?t('gap interest ','ดอกเบี้ยค้าง ')+money(entry.accruedInterest):'',whole(entry.charges)&&entry.charges!=='0'?t('charges ','รายการเรียกเก็บ ')+money(entry.charges as string):''].filter(Boolean);
  // R129 (V137): the rebate is pending payment, "Rebate ฿300 pending to Mai (฿900 owed)" (owed: the referrer's pending total
  // before this payment plus every pending rebate of this payment to them so far); no total from a server before V137.
  // R218 (V166): a payment that closes a loan never offsets its rebate, so an older server's `offset` flag is not shown.
  const r=close?.rebate;let owed:bigint|null=null;
  if(r&&whole(r.amount)&&whole(r.owedBefore)){const key=r.referrerId??r.referrer;owed=(owedSoFar.get(key)??BigInt(r.owedBefore as string))+BigInt(r.amount);owedSoFar.set(key,owed);}
  const rebate=r&&whole(r.amount)?t('Rebate '+money(r.amount)+' pending to '+r.referrer+(owed!=null?' ('+money(String(owed))+' owed)':''),'ค่าแนะนำ '+money(r.amount)+' ค้างจ่ายให้ '+r.referrer+(owed!=null?' (รวมค้างจ่าย '+money(String(owed))+')':'')):'';
  return {loanId:entry.loanId,text:t('Closes ','ปิด ')+loanLabel(entry.loanId)+(whole(payoff)?' · '+t('payoff ','ยอดปิด ')+money(payoff as string):'')+(parts.length?' ('+parts.join(', ')+')':''),rebate};});
 const openLoans=remainder?Object.keys(remainder.loans).length:0;
 const closesSummary=settledEntries.length>1||(settledEntries.length>0&&openLoans>0&&settledEntries.length===openLoans)?t('Closes '+settledEntries.length+(settledEntries.length===1?' loan':' loans'),'ปิด '+settledEntries.length+' สินเชื่อ')+(settledEntries.length===openLoans?' · '+t('outstanding ','เงินต้นคงเหลือ ')+money('0'):''):'';
 const blockedSettle=plan?plan.blocked.find(row=>unsettled.includes(row.loanId)):undefined;
 const chosenLabel=purpose==='forward'?t('Pay forward','ชำระล่วงหน้า'):purpose==='principal'?t('Repay principal','ชำระเงินต้น'):purpose==='split'?t('Split','แบ่งชำระ'):'';
 // RP-2/RP-3: one hint slot for what still blocks Review.
 const remainderHint=!remainderShown?'':planBusy?t('Preparing the plan…','กำลังเตรียมแผน…'):!purpose?t('Choose how to use the remainder before review.','เลือกวิธีใช้ยอดคงเหลือก่อนตรวจสอบ')
  :plan&&unsettled.length>0?(blockedSettle?.reason==='needs_gap_interest'&&whole(blockedSettle.more)?t(money(blockedSettle.more as string)+' more closes '+loanLabel(blockedSettle.loanId)+'.','อีก '+money(blockedSettle.more as string)+' จะปิด '+loanLabel(blockedSettle.loanId))
   :blockedSettle?.reason==='exceeds'?t('More than '+loanLabel(blockedSettle.loanId)+' needs to close.','เกินยอดที่ใช้ปิด '+loanLabel(blockedSettle.loanId))
   :blockedSettle?.reason==='date'?t('A loan closes on the business day only.','ปิดสินเชื่อได้เฉพาะวันทำการปัจจุบัน')
   :t('This settles the loan. Use Close Loan.','ยอดนี้ปิดสินเชื่อได้ กรุณาใช้ ปิดสินเชื่อ'))
  :plan&&plan.uncovered!=='0'?t(money(plan.uncovered)+' is beyond the next 93 days and cannot be allocated.','ยอด '+money(plan.uncovered)+' เกินช่วง 93 วันข้างหน้า ไม่สามารถจัดสรรได้')
  :purpose!=='forward'&&!principalOption?t('No loan can take a principal repayment.','ไม่มีสินเชื่อที่รับชำระเงินต้นได้')
  :purpose==='split'&&!plan?t('Enter the principal part, then apply.','กรอกส่วนเงินต้น แล้วกดใช้'):'';
 const remainderHelp=remainderShown&&remainderBlocked&&!!remainderHint;
 // UXR-FORM-02 (R185): once an amount is entered, one line under the summary says what still keeps Review disabled: the
 // unallocated remainder (unless the Remainder block is asking for it) and the receiving account.
 const unallocated=integer(received)&&BigInt(total)>0n?BigInt(total)-allocated:0n,needsAllocation=unallocated>0n&&!remainderShown,needsAccount=integer(received)&&BigInt(total)>0n&&!account;
 const reviewBlockedReason=needsAllocation&&needsAccount?t('To review: allocate the remaining '+money(unallocated.toString())+' and choose a receiving account.','ก่อนตรวจสอบ: จัดสรรยอดคงเหลือ '+money(unallocated.toString())+' และเลือกบัญชีรับชำระ'):needsAllocation?t('To review: allocate the remaining '+money(unallocated.toString())+'.','ก่อนตรวจสอบ: จัดสรรยอดคงเหลือ '+money(unallocated.toString())):needsAccount?t('To review: choose a receiving account.','ก่อนตรวจสอบ: เลือกบัญชีรับชำระ'):'';
 // One allocation row; a next charge carries the badge after the loan key and the not-yet-due suffix on its labels. A remainder
 // plan's lines are the server's: they are shown, not edited (Change reopens the choice).
 // R118 (Echo LC-PAY-1/4): a third Late charge input only on a charge that carries one; other rows keep today's markup.
 const allocationRow=(row:ChargeRow,projected:boolean,partial=false)=>{const line=allocations.find(line=>line.chargeId===row.id),suffix=projected?nextChargeLabel:'',locked=!!plan,lateShown=lateOf(row)!=='0'||(line?.lateCharge??'0')!=='0';return <article className="payment-allocation-row" key={row.id}><div><label><input type="checkbox" disabled={locked} aria-label={t('Allocate to ','จัดสรรให้ ')+row.loanDisplayKey+' '+row.chargeDate+suffix} aria-describedby={projected?'next-charge-help':undefined} checked={!!line} onChange={event=>toggleLine(row,event.target.checked)}/><span>{displayValue(row.chargeDate)}</span></label><strong>{row.loanDisplayKey}</strong>{projected&&<small className="next-charge-badge">{nextChargeBadge}</small>}{partial&&<small className="next-charge-badge">{partialBadge}</small>}{blockedLines.includes(row.id)&&<span role="status">{t('Unavailable — remove this allocation before review','รายการใช้ไม่ได้ กรุณานำยอดจัดสรรนี้ออกก่อนตรวจสอบ')}</span>}</div><label><span>{t('Principal','เงินต้น')} ({t('Max','สูงสุด')} {money(row.principalRemaining)})</span><input disabled={locked} aria-label={t('Principal for ','เงินต้นสำหรับ ')+row.loanDisplayKey+' '+row.chargeDate+suffix} inputMode="numeric" value={line?.principal??'0'} onChange={event=>editLine(row,'principal',event.target.value)}/></label><label><span>{t('Interest','ดอกเบี้ย')} ({t('Max','สูงสุด')} {money(row.interestRemaining)})</span><input disabled={locked} aria-label={t('Interest for ','ดอกเบี้ยสำหรับ ')+row.loanDisplayKey+' '+row.chargeDate+suffix} inputMode="numeric" value={line?.interest??'0'} onChange={event=>editLine(row,'interest',event.target.value)}/></label>{lateShown&&<label className="late-charge-input"><span>{t('Late charge','ค่าปรับล่าช้า')} ({t('Max','สูงสุด')} {money(lateOf(row))})</span><input disabled={locked} aria-label={t('Late charge for ','ค่าปรับล่าช้าสำหรับ ')+row.loanDisplayKey+' '+row.chargeDate+suffix} inputMode="numeric" value={line?.lateCharge??'0'} onChange={event=>editLine(row,'lateCharge',event.target.value)}/></label>}</article>};
 const planRow=(id:string)=>selectionRows.find(row=>row.id===id)??{id,chargeDate:'',loanDisplayKey:'',amountRemaining:'0',principalRemaining:'0',interestRemaining:'0'};
 const forwardRow=(row:ForwardRow)=>allocationRow(planRow(row.chargeId),true,row.partial);
 const presentRows=plan?selectionRows.filter(row=>row.chargeDate<=businessDate).sort((a,b)=>b.chargeDate.localeCompare(a.chargeDate)||(b.id<a.id?-1:b.id>a.id?1:0)):[];
 // RP-7: the review lists the same lines, a run collapsed, with the summary line.
 const reviewLine=(row:Allocation)=><li key={row.chargeId}>{selectionRows.find(charge=>charge.id===row.chargeId)?.loanDisplayKey||t('Loan unavailable','ไม่มีข้อมูลสินเชื่อ')} · {displayValue(row.chargeDate)} · {t('Principal','เงินต้น')} {money(row.principal)} · {t('Interest','ดอกเบี้ย')} {money(row.interest)}{(row.lateCharge??'0')!=='0'&&<> · <span className="nowrap">{t('Late charge','ค่าปรับล่าช้า')} {money(row.lateCharge as string)}</span></>}{projectedIds.has(row.chargeId)&&<small className="next-charge-badge next-charge-badge-line">{nextChargeBadge}</small>}{forwardLines.some(line=>line.chargeId===row.chargeId&&line.partial)&&<small className="next-charge-badge next-charge-badge-line">{partialBadge}</small>}</li>;
 // R225 B4: one Review control; in the sheet it sits in the sheet's bar (Cancel | Receive Payment | Review), same name and guards.
 const reviewButton=<button type="button" className="secondary-button payment-review-button" aria-label={t('Review Payment','ตรวจสอบการรับชำระ')} aria-describedby={[remainderHelp?'remainder-help':'',reviewBlockedReason?'review-help':''].filter(Boolean).join(' ')||undefined} disabled={(!queueEnabled&&(access.offlineOnly||!online))||!validPlan||!account||recognition?.phase==='reading'||uploading||preparingReceipt||uploadFailed||!slipFieldsValid||new TextEncoder().encode(notes).length>65536||notes.includes('\0')} onClick={()=>void review()}><Icon name="review"/><span>{t('Review','ตรวจสอบ')}</span></button>;
 // R225 (UX-APPLE-A11Y-04): the button says what it copies (its visible word stays in the name).
 const copyReference=<button type="button" className="secondary-button" aria-label={t('Copy Request Reference','คัดลอกหมายเลขอ้างอิงคำขอ')} onClick={()=>void navigator.clipboard?.writeText(requestId.current)}>{t('Copy','คัดลอก')}</button>;
 // R225 B4 (decision 8, UX-APPLE-FEEDBACK-02): in the sheet, a bar maps the states (Cancel | Receive Payment | Review; Back |
 // Review Payment) and a result ends in one success moment: the symbol (a check when posted, a clock when saved for sync), the
 // amount, the borrower and Done. Done runs onBack, Back runs Edit; Escape presses whichever of them is marked
 // data-sheet-cancel (Sheet.tsx), so the leave guards (disabled while sending or unknown) are the same. R228 B4: Cancel
 // deletes the draft; Escape and swipe-down press the hidden [data-sheet-dismiss] control beside it, which only leaves.
 // The sheet's saved moment: posted (check mark) or saved on this device (clock; it turns to the check mark if the sync
 // that follows posts it while the sheet is open).
 const finished=state==='posted'||state==='queued',savedCommand=command.current;
 // UX-R225-B4-01: in the sheet each step change (Review, back to the entry, the result) moves focus to that step's heading;
 // a saved payment that posts while the sheet is open keeps focus where it is (its status block announces the change).
 // UX-R225-B4-13 (B5): when the sheet opens, focus goes to its heading (not the first control, Cancel).
 const sheetTitle=useRef<HTMLHeadingElement>(null),savedTitle=useRef<HTMLHeadingElement>(null),shownStep=useRef(state),sheetOpened=useRef(false);
 useEffect(()=>{const previous=shownStep.current,opening=sheet&&!sheetOpened.current;shownStep.current=state;if(sheet)sheetOpened.current=true;if(!sheet||!opening&&(previous===state||previous==='queued'&&state==='posted'))return;
  const target=state==='posted'||state==='queued'?savedTitle.current:state==='review'||state==='edit'||opening?sheetTitle.current:null;target?.focus({preventScroll:true})},[state,sheet]);
 // R228 B4: the bar's Cancel. An untouched entry (no draft), or a step other than the entry (loading, a load error, a rejected
 // command), leaves at once. An entry with input or a restored draft asks first (UX-R228-B4-04, orchestrator; the shared
 // DiscardDraftConfirm action sheet): Keep Draft leaves and keeps it, Discard Draft runs discardAndLeave, and dismissing the
 // question returns to the form. Swipe-down and Escape press the dismiss control instead (Sheet.tsx prefers
 // [data-sheet-dismiss]), and Back runs onBack, so those leave and keep the draft. Both stay disabled while the payment is
 // sending or its outcome is unknown.
 const cancelSheet=()=>{if(cancelling.current)return;if(state==='edit'&&!command.current&&edited)setAskDiscard(true);else onBack()};
 // Keep Draft: the last input is saved first (the 400 ms autosave may still be waiting), then the sheet leaves; a failed save
 // keeps the sheet open with the draft save message.
 async function keepAndLeave(){
  if(cancelling.current)return;cancelling.current=true;
  try{
   if(state==='edit'&&!command.current&&!autosaveSuspended.current&&draft&&access.offline){
    clearTimeout(autosaveTimer.current);
    try{await autosaveChain.current.catch(()=>{});await access.offline.saveDraft(borrowerId,latestDraft.current)}
    catch(error){setDraftSaveFailed(draftFailure(error));return}
   }
   onBack();
  }finally{cancelling.current=false}
 }
 // Discard Draft: Clear Draft's steps (stop the autosave, wait for a save in flight, remove the draft) without resetting the
 // form it is leaving, so the sheet slides away as it was; a failed delete keeps the sheet open with the message.
 async function discardAndLeave(){
  if(cancelling.current)return;cancelling.current=true;
  try{
   if(state==='edit'&&!command.current){
    autosaveSuspended.current=true;clearTimeout(autosaveTimer.current);uploadGeneration.current++;
    try{await autosaveChain.current.catch(()=>{});await access.offline?.remove('draft',borrowerId)}
    catch{autosaveSuspended.current=false;setError(t('The draft could not be cleared.','ล้างร่างไม่สำเร็จ'));return}
   }
   onBack();
  }finally{cancelling.current=false}
 }
 const sheetBar=sheet&&<div className="sheet-bar"><div className="sheet-bar-leading">{state==='review'?<button type="button" className="sheet-bar-button" data-sheet-cancel="" disabled={reviewing} onClick={()=>{reviewOperation.current++;setState('edit')}}>{t('Back','กลับ')}</button>:!finished&&<><button type="button" className="sheet-bar-button" disabled={['sending','unknown'].includes(state)} onClick={cancelSheet}>{t('Cancel','ยกเลิก')}</button>{/* UX-R228-B4-01: never shown (live-style.css), never a tab stop, hidden from assistive technology; Sheet.tsx clicks it. */}<button type="button" hidden tabIndex={-1} aria-hidden="true" data-sheet-dismiss="" disabled={['sending','unknown'].includes(state)} onClick={onBack}/>{askDiscard&&<DiscardDraftConfirm thai={thai} onClose={()=>setAskDiscard(false)} onKeep={()=>void keepAndLeave()} onDiscard={()=>void discardAndLeave()}/>}</>}</div><h2 ref={sheetTitle} tabIndex={-1} className="sheet-bar-title">{state==='review'?t('Review Payment','ตรวจสอบการรับชำระ'):finished?'':t('Receive Payment','รับชำระ')}</h2><div className="sheet-bar-trailing">{state==='edit'&&draft&&reviewButton}</div></div>;
 const savedMoment=sheet&&finished&&<div role="status" className={'payment-saved '+(state==='posted'?'is-posted':'is-queued')}><span className="payment-saved-symbol" aria-hidden="true"><Icon name={state==='posted'?'confirm':'clock'}/></span><h3 ref={savedTitle} tabIndex={-1} className="payment-saved-title">{state==='posted'?t('Payment Saved','บันทึกการรับชำระแล้ว'):t('Saved on This Device','บันทึกไว้ในอุปกรณ์แล้ว')}</h3>{savedCommand&&<p className="payment-saved-amount">{money(savedCommand.amountReceived)}</p>}{draft&&<p className="payment-saved-borrower">{draft.borrower.displayName}</p>}{savedCommand&&<p className="payment-saved-meta">{savedCommand.paymentMethod==='Cash'?t('Cash','เงินสด'):t('Bank Transfer','โอนเงิน')}{draft?.accounts.find(row=>row.id===savedCommand.cashAccountId)?.label?' · '+draft.accounts.find(row=>row.id===savedCommand.cashAccountId)!.label:''}</p>}{state==='posted'&&!access.offlineOnly&&<button type="button" className="text-action payment-saved-details" aria-expanded={sheetDetails} onClick={()=>setSheetDetails(value=>!value)}>{t('Payment Details','รายละเอียดรับชำระ')}</button>}{state==='posted'&&receiptReadError&&<p role="status">{receiptReadError}</p>}</div>;
 // UX-R225-B4-03/04: Done is the result's last control; a saved-for-sync payment says it will sync right above it.
 const savedDone=sheet&&finished&&<div className="payment-saved-end">{state==='queued'&&<p className="payment-saved-sync">{t('Will sync when connected','จะซิงค์เมื่อเชื่อมต่อ')}</p>}<button type="button" className="payment-saved-done" data-sheet-cancel="" onClick={onBack}>{t('Done','เสร็จสิ้น')}</button></div>;
 const content=<section onChangeCapture={()=>{autosaveSuspended.current=false;edit()}} className={'selected-payment'+(sheet?' in-sheet':'')} aria-label={t('Selected charges payment','รับชำระรายการที่เลือก')}>
 {sheetBar}{savedMoment}

 <div className="payment-context">{<HeaderBack navigationKey="payment-receiving" priority={sheet?1000:undefined} disabled={['sending','unknown'].includes(state)} className="secondary-button icon-action" aria-label={t('Back to Collection','กลับไปที่งานติดตาม')} title={t('Back to Collection','กลับไปที่งานติดตาม')} onClick={onBack}><Icon name="back"/></HeaderBack>}<strong>{draft?.borrower.displayName??t('Receive Payment','รับชำระ')}</strong>{state==='edit'&&<div className="borrower-direct-actions"><RecordAction icon="clear" className="secondary-button" onClick={()=>void discardDraft()}>{t('Clear Draft','ล้างร่าง')}</RecordAction></div>}</div>
 {savedAt&&<p>{t('Offline saved copy — not current','สำเนาออฟไลน์ — ไม่ใช่ข้อมูลปัจจุบัน')}: {displayTimestamp(savedAt)}</p>}
 {error&&<p role="alert">{error}</p>}{draftSaveFailed&&['edit','review'].includes(state)&&<p role="alert">{draftSaveFailed==='limit'?draftLimitMessage(thai):t('Changes are not saved on this device. Keep this form open.','การเปลี่ยนแปลงยังไม่ถูกบันทึกในอุปกรณ์ โปรดเปิดหน้านี้ไว้')}</p>}

 {state==='edit'&&draft&&<>

 {slipPayer&&<p className="field-summary">{t('Payer on slip: ','ผู้โอนในสลิป: ')}<strong className="field-summary-value">{slipPayer}</strong></p>}
 {payerLearns&&<p className="field-help" role="status">{recognized?.payerFirst?t("Will be saved as this borrower's payer name.",'จะบันทึกเป็นชื่อผู้โอนของผู้กู้รายนี้'):t('Will be added as another payer for this borrower.','จะเพิ่มเป็นผู้โอนอีกคนของผู้กู้รายนี้')}</p>}
 <label className="payment-received-input"><span className="field-title">{t('Amount received','ยอดรับชำระ')}</span><input required inputMode="numeric" enterKeyHint="next" value={received} onChange={event=>{recognitionTouched.current.add('amount');legacyDraft.current=false;reviewOperation.current++;setAutoEmpty(false);if(remainder||plan)clearRemainder();setReceived(event.target.value)}}/></label>
 {recognized?.filled?.includes('amount')&&received===recognized.slipAmount&&<p className="field-help">{t('Filled from slip.','กรอกจากสลิป')}</p>}
 {amountMismatch&&<p className="field-help recognition-note" role="status">{t('Slip shows a different amount: ','สลิปแสดงยอดที่ต่างกัน: ')}{money(recognized!.slipAmount!)}. <button type="button" className="secondary-button" onClick={()=>{edit();legacyDraft.current=false;reviewOperation.current++;if(remainder||plan)clearRemainder();setReceived(recognized!.slipAmount!)}}>{t('Use Slip Amount','ใช้ยอดตามสลิป')}</button></p>}
 {/* RP-4/RP-10: offline above the due amount, one message (it also explains Auto-assign) with its button below. */}
 {dueOnlyOffered&&<div className="due-only-offline"><p className="field-help" id="auto-assign-help" role="status">{t('Paying forward or repaying principal needs a connection. You can still receive the due amount now.','การชำระล่วงหน้าหรือชำระเงินต้นต้องเชื่อมต่ออินเทอร์เน็ต ยังรับชำระเฉพาะยอดครบกำหนดได้')}</p><button type="button" className="secondary-button" onClick={useDueAmount}>{t('Use Due Amount','ใช้ยอดครบกำหนด')}</button></div>}
 {autoBlocked&&!dueOnlyOffered&&<p className="field-help" id="auto-assign-help">{access.offlineOnly||!online?t('Auto-assign needs a connection. Allocate each charge below.','การจัดสรรอัตโนมัติต้องเชื่อมต่ออินเทอร์เน็ต กรุณาจัดสรรแต่ละรายการด้านล่าง'):t('Enter the amount received to use Auto-assign.','กรอกยอดรับชำระก่อน จึงจะใช้การจัดสรรอัตโนมัติได้')}</p>}
 <div className="payment-selection-header allocation-summary"><button type="button" className="secondary-button allocation-auto-button" disabled={autoBlocked} aria-describedby={autoBlocked?'auto-assign-help':undefined} onClick={()=>void autoAssign()}>{t('Auto-assign','จัดสรรอัตโนมัติ')}</button><button type="button" className="secondary-button icon-action" aria-label={t('Clear Allocations','ล้างการจัดสรร')} title={t('Clear Allocations','ล้างการจัดสรร')} onClick={()=>{edit();reviewOperation.current++;legacyDraft.current=false;clearRemainder();setAllocations([]);setSelected([]);setSelectionRows([]);setUnavailableLines([]);setChangedBalances(null);setAllMode(false)}}><Icon name="clear"/></button><output aria-live="polite"><span>{t('Received','รับชำระ')}<strong>{money(total)}</strong></span><span>{t('Allocated','จัดสรรแล้ว')}<strong>{money(allocated.toString())}</strong></span><span>{t('Remaining','คงเหลือ')}<strong>{money((BigInt(total)-allocated).toString())}</strong></span></output>{!sheet&&reviewButton}</div>
 {reviewBlockedReason&&<p id="review-help" className="review-help" role="status">{reviewBlockedReason}</p>}
 {autoEmpty&&recognized?.autoOutcome!=='empty'&&<p className="field-help" role="status">{t('No charges are due by today, so Auto-assign allocated nothing. Allocate each charge below.','ไม่มีรายการครบกำหนดภายในวันนี้ จึงไม่ได้จัดสรรอัตโนมัติ กรุณาจัดสรรแต่ละรายการด้านล่าง')}</p>}
 {/* R110 RP-1/RP-5: the Remainder block (nothing preselected), collapsed to the choice and Change once its plan is usable. */}
 {remainderShown&&(choosing||!plan||planBusy)&&<fieldset ref={remainderFieldset} className="loan-type-options remainder-options"><legend>{t('Remainder ','ยอดคงเหลือ ')+money(remainder!.amount)}</legend>
  <label><input type="radio" name="remainder-purpose" value="forward" checked={purpose==='forward'} onChange={()=>choose('forward')}/><span>{t('Pay forward','ชำระล่วงหน้า')}</span>{remainder!.forward&&<small>{forwardPreview(remainder!.forward)}</small>}</label>
  <label><input type="radio" name="remainder-purpose" value="principal" checked={purpose==='principal'} onChange={()=>choose('principal')}/><span>{t('Repay principal','ชำระเงินต้น')}</span>{remainder!.principal.length>0&&<small>{remainder!.repay?.settles.length?t('Closes ','ปิด ')+remainder!.repay.settles.map(loanLabel).join(', '):principalPreview(principalOption)}</small>}</label>
  <label><input type="radio" name="remainder-purpose" value="split" checked={purpose==='split'} onChange={()=>choose('split')}/><span>{t('Split','แบ่งชำระ')}</span><small>{t('Enter the principal part; the rest pays forward.','กรอกส่วนเงินต้น ส่วนที่เหลือชำระล่วงหน้า')}</small></label>
  {((purpose==='principal'&&!remainder!.repay)||(purpose==='split'&&remainder!.principal.length<=1))&&remainder!.principal.length>1&&<label><span className="field-title">{t('Loan','สินเชื่อ')}</span><select value={principalOption?.loanId??''} onChange={event=>{const option=remainder!.principal.find(row=>row.loanId===event.target.value);setPrincipalLoan(event.target.value);if(purpose==='principal'&&option)void loadPlan({forward:false,principal:[{loanId:option.loanId,amount:option.amount}],loans:null});}}>{remainder!.principal.map(row=><option key={row.loanId} value={row.loanId}>{loanLabel(row.loanId)}</option>)}</select></label>}
  {purpose==='split'&&remainder!.principal.length>1&&<div className="remainder-split">{remainder!.principal.map(row=><label key={row.loanId}><span className="field-title">{t('Principal part · ','ส่วนเงินต้น · ')+loanLabel(row.loanId)}</span><input inputMode="numeric" value={splitAmounts[row.loanId]??''} onChange={event=>setSplitAmounts(old=>({...old,[row.loanId]:event.target.value}))}/>{splitHint(row)&&<small data-split-hint={row.loanId}>{splitHint(row)}</small>}</label>)}<button type="button" className="secondary-button" disabled={planBusy} onClick={applySplit}>{t('Apply','ใช้')}</button></div>}
  {purpose==='split'&&remainder!.principal.length<=1&&principalOption&&<div className="remainder-split"><label><span className="field-title">{t('Principal part','ส่วนเงินต้น')}</span><input inputMode="numeric" value={splitAmount} onChange={event=>setSplitAmount(event.target.value)}/></label><button type="button" className="secondary-button" disabled={planBusy||!whole(splitAmount)||BigInt(whole(splitAmount)?splitAmount:'0')<=0n||BigInt(whole(splitAmount)?splitAmount:'0')>=BigInt(remainder!.amount)} onClick={applySplit}>{t('Apply','ใช้')}</button></div>}
 </fieldset>}
 {remainderShown&&plan&&!choosing&&!planBusy&&<p className="field-summary remainder-choice">{t('Remainder ','ยอดคงเหลือ ')+money(remainder!.amount)}: <strong className="field-summary-value">{chosenLabel}</strong> <button ref={changeButton} type="button" className="secondary-button" onClick={changeChoice}>{t('Change','เปลี่ยน')}</button></p>}
 {remainderShown&&remainderHint&&<p className="field-help" id="remainder-help" role="status" data-remainder-state={remainderBlocked?'blocked':'ready'}>{remainderHint}</p>}
 {/* R114 (1): a blocked remainder plan (a Split that does not settle, an uncovered amount) shows only its hint, never the plan's
  "Paid through" or "Closes" lines; data-remainder-state is the e2e hook. */}
 {remainderShown&&plan&&!remainderBlocked&&planSummary&&<p className="field-summary remainder-summary" aria-live="polite">{planSummary}</p>}
 {remainderShown&&plan&&!remainderBlocked&&closeLines.map(line=><p key={line.loanId} className="field-summary remainder-closes">{line.text}{line.rebate&&<><br/>{line.rebate}</>}</p>)}
 {remainderShown&&plan&&!remainderBlocked&&closesSummary&&<p className="field-summary remainder-closes-summary"><strong className="field-summary-value">{closesSummary}</strong></p>}

 {changedBalances&&changedBalances.operation===reviewOperation.current&&changedBalances.generation===generation.current&&!command.current&&<button type="button" className="secondary-button" onClick={useCurrentBalances}>{t('Use Current Balances','ใช้ยอดคงเหลือปัจจุบัน')}</button>}
 {/* biome-ignore lint/a11y/noNoninteractiveTabindex lint/a11y/useSemanticElements: keyboard-scrollable allocation region; tabIndex lets keyboard users scroll it and the div keeps the existing scroll styling */}<div className="payment-charge-scroll" role="region" tabIndex={0} aria-label={t('Payment allocation','จัดสรรการรับชำระ')}>{plan?<>{presentRows.map(row=>allocationRow(row,false))}{forwardLines.length>0&&<p className="field-help next-charge-help" id="next-charge-help">{nextChargeHelp}</p>}{forwardRuns(forwardLines).map(run=>run.length===1?forwardRow(run[0]):<details className="forward-run" key={run[0].chargeId}><summary>{runText(run)} <small className="next-charge-badge">{nextChargeBadge}</small></summary>{run.map(forwardRow)}</details>)}</>:draft.charges.map(row=>allocationRow(row,false))}{!plan&&staleProjected.length>0&&<>{staleProjected.map(id=>{const line=allocations.find(line=>line.chargeId===id)!;return allocationRow(selectionRows.find(row=>row.id===id)??{id,chargeDate:line.chargeDate,loanDisplayKey:'',amountRemaining:'0',principalRemaining:line.expectedPrincipalRemaining,interestRemaining:line.expectedInterestRemaining},true)})}</>}</div>
 <CompactPager busy={paging} previous={pageIndex>0?()=>void chargePage(pageIndex-1):undefined} next={draft.nextCursor?()=>void chargePage(pageIndex+1):undefined} previousLabel={t('Previous Charge Page','หน้ารายการก่อนหน้า')} nextLabel={t('Next Charge Page','หน้ารายการถัดไป')}/>
 <label><span className="field-title">{t('Payment method','วิธีชำระเงิน')}</span><select required value={paymentMethod==='Net-off at Disbursement'?'':paymentMethod} onChange={event=>{recognitionTouched.current.add('method');reviewOperation.current++;setPaymentMethod(event.target.value as Command['paymentMethod'])}}><option value="" disabled>{t('Choose payment method','เลือกวิธีชำระเงิน')}</option><option value="Bank Transfer">{t('Bank Transfer','โอนเงิน')}</option><option value="Cash">{t('Cash','เงินสด')}</option></select></label>
 {slipDate&&paymentDate===slipDate&&<p className="field-summary">{t('Payment date','วันที่รับชำระ')}: <strong className="field-summary-value">{displayValue(paymentDate)}</strong> ({t('slip','สลิป')}){paymentDate!==draft.businessDate&&<> · {t('business date','วันทำการ')} {displayValue(draft.businessDate)}</>}</p>}
 <label><span className="field-title">{t('Receiving account','บัญชีรับชำระ')}</span><select required value={account} aria-invalid={!!fieldNotes.account} onChange={event=>{recognitionTouched.current.add('account');accountChosen.current=true;setAccount(event.target.value)}}><option value="">{t('Select account','เลือกบัญชี')}</option>{draft.accounts.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
 {accountMismatch&&<p className="field-help recognition-note" role="status">{t('Slip shows a different account: ','สลิปแสดงบัญชีที่ต่างกัน: ')}{draft.accounts.find(row=>row.id===recognized!.slipAccountId)?.label}. <button type="button" className="secondary-button" onClick={()=>{edit();accountChosen.current=true;setAccount(recognized!.slipAccountId!)}}>{t('Use Slip Account','ใช้บัญชีตามสลิป')}</button></p>}
 {fieldNotes.account&&<p className="field-help recognition-note slip-not-read" role="status">{fieldNotes.account}</p>}
 {bankTransfer&&<>
 <label><span className="field-title">{t('Bank reference','เลขอ้างอิงธนาคาร')}</span><input className="slip-reference" inputMode="text" enterKeyHint="next" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={120} value={bankReference} aria-invalid={referenceText!==''&&!/^[A-Z0-9]{6,100}$/.test(referenceText)} onChange={event=>{recognitionTouched.current.add('reference');setBankReference(event.target.value)}}/></label>
 {fieldNotes.reference&&<p className="field-help recognition-note" role="status">{fieldNotes.reference}</p>}
 {referenceText!==''&&!/^[A-Z0-9]{6,100}$/.test(referenceText)&&<p className="field-help">{t('Use 6–100 letters or digits, or leave it empty.','ใช้ตัวอักษรหรือตัวเลข 6–100 ตัว หรือเว้นว่าง')}</p>}
 {duplicateReference&&<p className="field-help" role="status">{t('This reference is already on a recorded payment.','เลขอ้างอิงนี้มีอยู่ในรายการรับชำระที่บันทึกแล้ว')}</p>}
 </>}
 <label><span className="field-title">{t('Notes','หมายเหตุ')}</span><textarea value={notes} onChange={event=>setNotes(event.target.value)}/></label>
 {/* R076: recognition messages sit directly above the receipt preview so they are seen with the slip. */}
 {/* R142-UX-05/08: one status element whose text each stage replaces (Uploading → Reading → result); never moves focus. */}
 <ReceiptStatus tone={statusEmpty?null:!stage&&notReadWarning?'warning':receiptTone(stage,recognition?.phase)} className={!stage&&recognized?'recognition-note':undefined}>{stage?stageText:(recognition?.phase==='failed'?t('Slip not read — enter details manually.','อ่านสลิปไม่ได้ — กรุณากรอกรายละเอียดเอง'):recognition?.phase==='unconfirmed'?t('The slip does not show a completed transfer — enter details manually.','สลิปไม่แสดงการโอนที่สำเร็จ — กรุณากรอกรายละเอียดเอง'):recognized?<>{recognized.filled?.length?<>{t('From slip','จากสลิป')}{recognized.provider?` (${recognized.provider})`:''}: {recognized.filled.map(field=>({amount:t('amount','ยอด'),account:t('account','บัญชี'),reference:t('reference','เลขอ้างอิง'),date:t('date','วันที่')})[field]).join(', ')}. {t('Check before review.','ตรวจสอบก่อนกดตรวจสอบรายการ')}</>:notReadText?t('Slip read. Check before review.','อ่านสลิปแล้ว ตรวจสอบก่อนกดตรวจสอบรายการ'):t('Slip read; no empty fields to fill. Check before review.','อ่านสลิปแล้ว ไม่มีช่องว่างให้กรอก ตรวจสอบก่อนกดตรวจสอบรายการ')}{notReadText?' '+notReadText:''}{recognized.autoSkipped?' '+t('Auto-assign skipped: allocations already entered.','ไม่ได้จัดสรรอัตโนมัติ เพราะมีการจัดสรรอยู่แล้ว'):''}{recognized.autoOutcome==='empty'?' '+t('Auto-assign found no charges due by today — allocate below.','ไม่มีรายการครบกำหนดภายในวันนี้ให้จัดสรรอัตโนมัติ — กรุณาจัดสรรด้านล่าง'):recognized.autoOutcome==='failed'?' '+t('Auto-assign did not run — use Auto-assign or allocate below.','จัดสรรอัตโนมัติไม่สำเร็จ — กด จัดสรรอัตโนมัติ หรือจัดสรรด้านล่าง'):''}</>:null)}</ReceiptStatus>
 {typeof recognized?.dateNotUsed==='string'&&<p className="field-help" role="status">{recognized.dateNotUsed?endSentence(`${t('Slip date not used: ','ไม่ได้ใช้วันที่ตามสลิป: ')}${displayValue(recognized.dateNotUsed)}`):t('Slip date not used.','ไม่ได้ใช้วันที่ตามสลิป')}</p>}
 <ReceiptPicker thai={thai} attached={!!(receipt||localImage||uploadFailed||uploading)} preview={preview} busy={uploading} onPreparing={setPreparingReceipt} onPick={file=>void upload(file)} onRemove={()=>{edit();uploadGeneration.current++;dropSlipFields();setReceipt(null);setLocalImage(null);setPreview(null);setUploadFailed(false);setUploading(false);setError('');setRecognition(null);setSlipDate(null);setTransferTime('')}}/>
 {localImage&&!receipt&&!access.offlineOnly&&<button type="button" className="secondary-button" disabled={uploading} onClick={()=>void upload(new File([localImage],'receipt',{type:localImage.type}))}>{t('Upload Saved Receipt','อัปโหลดหลักฐานที่บันทึกไว้')}</button>}

 </>}
 {state==='review'&&draft&&<><ul>{(plan?allocations.filter(row=>row.chargeDate<=businessDate):allocations).map(reviewLine)}{plan&&forwardRuns(forwardLines).map(run=>run.length===1?reviewLine(allocations.find(line=>line.chargeId===run[0].chargeId)!):<li key={run[0].chargeId}><details className="forward-run"><summary>{runText(run)} <small className="next-charge-badge next-charge-badge-line">{nextChargeBadge}</small></summary><ul>{run.map(row=>reviewLine(allocations.find(line=>line.chargeId===row.chargeId)!))}</ul></details></li>)}</ul>{plan&&planSummary&&<p className="field-summary remainder-summary">{planSummary}</p>}{projectedAllocated&&<p className="field-help">{nextChargeHelp}</p>}<p className="field-summary">{t('Amount to receive','ยอดรับชำระ')}: <strong className="field-summary-value">{money(total)}</strong></p><p className="field-summary">{t('Receiving account','บัญชีรับชำระ')}: <strong className="field-summary-value">{draft.accounts.find(row=>row.id===account)?.label}</strong>{accountByHand&&<small className="slip-by-hand">{accountByHand}</small>}</p><p className="field-summary">{t('Payment date','วันที่รับชำระ')}: <strong className="field-summary-value">{displayValue(paymentDate)}</strong>{paymentDate!==draft.businessDate&&<> ({t('slip','สลิป')}) · {t('business date','วันทำการ')} {displayValue(draft.businessDate)}</>}</p>{bankTransfer&&referenceText&&<p className="field-summary">{t('Bank reference','เลขอ้างอิงธนาคาร')}: <strong className="field-summary-value">{referenceText}</strong></p>}{payerLearns&&<p className="field-summary">{t('Payer added: ','เพิ่มผู้โอน: ')}<strong className="field-summary-value">{slipPayer}</strong></p>}<p className="field-summary">{t('Payment method','วิธีชำระเงิน')}: <strong className="field-summary-value">{paymentMethod==='Cash'?t('Cash','เงินสด'):t('Bank Transfer','โอนเงิน')}</strong></p>{notes&&<><p className="field-summary">{t('Notes','หมายเหตุ')}:</p><pre>{notes}</pre></>}{preview&&<img className="payment-receipt-preview" src={preview} alt={t('Selected receipt','หลักฐานที่เลือก')}/>}{queueEnabled&&!online&&<p className="field-help" role="status">{t('Offline: this payment will be saved on this device and sent when you reconnect. Receipt upload and notifications happen after it syncs.','ออฟไลน์: รายการรับชำระนี้จะบันทึกไว้ในอุปกรณ์และส่งเมื่อกลับมาเชื่อมต่อ การอัปโหลดหลักฐานและการแจ้งเตือนจะเกิดขึ้นหลังซิงค์')}</p>}{duplicateReference&&<p className="field-help" role="status">{t('This reference is already on a recorded payment.','เลขอ้างอิงนี้มีอยู่ในรายการรับชำระที่บันทึกแล้ว')}</p>}{accountMismatch&&<p className="field-help">{t('Slip shows a different account: ','สลิปแสดงบัญชีที่ต่างกัน: ')}{draft.accounts.find(row=>row.id===recognized!.slipAccountId)?.label}.</p>}{amountMismatch&&<p className="field-help">{t('Slip shows a different amount: ','สลิปแสดงยอดที่ต่างกัน: ')}{money(recognized!.slipAmount!)}.</p>}{/* UX-R225-B4-10 (B5): in the sheet the bar's Back returns to the entry, so Review shows Confirm alone, full width. */}<div className={'payment-review-actions'+(sheet?' in-sheet':'')}>{!sheet&&<button type="button" className="secondary-button" disabled={reviewing} onClick={()=>{reviewOperation.current++;setState('edit')}}>{t('Edit','แก้ไข')}</button>}<button type="button" className="secondary-button payment-confirm-button" disabled={reviewing||(!queueEnabled&&(access.offlineOnly||!online))} onClick={()=>void confirm()}>{/* PAY-REVIEW-01: icon + text like Review */}<Icon name="confirm"/><span>{queueEnabled?online?t('Confirm Payment','ยืนยันรับชำระ'):t('Save for Sync','บันทึกไว้รอซิงค์'):t('Confirm Payment Online','ยืนยันรับชำระขณะออนไลน์')}</span></button></div></>}

 {state==='queued'&&<>{!sheet&&<p role="status">{t('Saved on this device. Will sync when connected.','บันทึกในอุปกรณ์แล้ว จะซิงค์เมื่อเชื่อมต่อ')}</p>}{access.openSaved&&<button type="button" className="secondary-button" onClick={access.openSaved}>{t('Open Saved Changes','เปิดรายการที่บันทึก')}</button>}</>}
 {state==='busy'&&<><p role="status">{t('Busy — not saved yet','ระบบกำลังยุ่ง — ยังไม่ได้บันทึก')}</p><p>{t('Nothing was applied. Retrying automatically.','ยังไม่มีการบันทึกรายการ กำลังลองใหม่อัตโนมัติ')}</p>{command.current&&<button type="button" className="secondary-button" disabled={reviewing||access.offlineOnly||!online} onClick={()=>void confirm()}>{t('Retry Same Command','ลองคำขอเดิมอีกครั้ง')}</button>}</>}
 {state==='unknown'&&<><h3>{t('Outcome unknown','ยังไม่ทราบผลการรับชำระ')}</h3><p>{t('A missing response does not mean the payment failed. Check the original request.','ไม่ได้รับคำตอบไม่ได้หมายความว่าการรับชำระล้มเหลว ตรวจสอบคำขอเดิม')}</p><button type="button" className="secondary-button" disabled={checking||access.offlineOnly||!online} onClick={()=>void check()}>{t('Check Status','ตรวจสอบสถานะ')}</button>{command.current&&<button type="button" className="secondary-button" disabled={checking||access.offlineOnly||!checked||!online} onClick={()=>void confirm()}>{t('Retry Same Command','ลองคำขอเดิมอีกครั้ง')}</button>}</>}
 {state==='posted'&&!sheet&&<><h3>{t('Original payment recorded as Posted','บันทึกผลคำขอเดิมว่ารับชำระแล้ว')}</h3>{command.current&&<><p>{draft?.borrower.displayName}</p><p className="field-summary">{t('Amount received','ยอดรับชำระ')}: <strong className="field-summary-value">{money(command.current.amountReceived)}</strong></p><p>{draft?.accounts.find(row=>row.id===command.current?.cashAccountId)?.label}</p><span className="visually-hidden">{t('Notes','หมายเหตุ')}</span><pre>{command.current.notes}</pre></>}{verifiedPreview&&<img className="payment-receipt-preview" src={verifiedPreview} alt={t('Verified uploaded receipt','หลักฐานที่อัปโหลดและตรวจสอบแล้ว')}/>} {receiptReadError&&<p role="status">{receiptReadError}</p>}</>}{state==='rejected'&&<h3>{t('Payment could not be applied','ดำเนินการรับชำระไม่สำเร็จ')}</h3>}{state==='conflict'&&<h3>{t('Request identity conflict — do not resend changed details','คำขอขัดแย้ง — อย่าส่งรายละเอียดที่เปลี่ยนแล้วซ้ำ')}</h3>}
 {outcome&&(sheet?<p className="field-summary">{t('Recorded','บันทึกเมื่อ')}: <span className="field-summary-value">{displayValue(outcome.recordedAt)}</span></p>:<p>{displayValue(outcome.recordedAt)}</p>)}{state==='posted'&&!access.offlineOnly&&(!sheet||sheetDetails)&&<PaymentResult access={access} requestId={requestId.current} thai={thai} receipt={command.current?.receiptId?{receiptId:command.current.receiptId,file:localImage,descriptor:receiptDescriptor.current}:undefined}/>}{(storageBlocked||['sending','unknown','conflict'].includes(state))?<p>{t('Request Reference','หมายเลขอ้างอิงคำขอ')}: <code>{requestId.current}</code> {copyReference}</p>:['queued','busy','posted','rejected'].includes(state)&&<details className="request-reference"><summary>{t('Request Reference','หมายเลขอ้างอิงคำขอ')}</summary><code>{requestId.current}</code> {copyReference}</details>}{storageBlocked&&<p>{t('This browser cannot retain the reference. Copy it before leaving.','เบราว์เซอร์นี้เก็บหมายเลขอ้างอิงไม่ได้ กรุณาคัดลอกก่อนออก')}</p>}{savedDone}
 </section>;
 return sheet?<Sheet label={t('Receive Payment','รับชำระ')} className="payment-sheet">{content}</Sheet>:content;
}


