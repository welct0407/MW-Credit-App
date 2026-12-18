import {Icon} from './Icon';
import {ListPlaceholder} from './ReadFailure';
import {HeaderBack} from './HeaderBack';
import {RecordAction} from './RecordAction';
import {OperationConfirm} from './OperationConfirm';
import {ExpenseRecords} from './ExpenseRecords';
import {PaymentRecord} from './PaymentRecord';
import {LoanRecord} from './LoanRecord';
import {SharedBorrowerDetail} from './SharedBorrowerDetail';
import {RebateSettlementForm} from './RebateSettlementForm';
import {wholeBaht} from './display-money';
import {displayDate,displayDateWithYear,displayTimestamp} from './display-date';
import {borrowerLabel} from './borrower-label';
import {invalidateCachedReads,readCachedJson} from './read-cache';
import {useContextRefresh} from './context-refresh';
import {useDatasetRefresh} from './dataset-refresh';
import React,{useEffect,useRef,useState} from 'react';
import {ListLead} from './ListLead';
import {useListReturn} from './list-return';
import type {CommandAccess} from './SelectedCharges';
import {historyKind,keepTogether,matchesReferrer,refereeBreakdown,wholeAmount,OFFSET_TO_LOAN,type Referee,type SettleStart} from './referrer-text';
type Referrer={id:string;name:string|null;description:string|null;terms:{rate:number;cap:number;custom:boolean};referredCount:number;unpaidAmount:string;unpaidCount:number;oldestUnpaidCloseDate:string|null;accruingAmount:string;accruingLoanCount:number;paidToDate:string;offsetToDate:string};
type Related={kind:'expense'|'payment'|'borrower'|'loan';id:string};
/**
 * R129 (V137): the Referrers page. The list (every borrower who referred someone: what each is owed and is accruing), a
 * referrer's detail (tiles, referred borrowers, unpaid rebates, open referred loans, settlement history, Pay rebates) and one settlement (its
 * rebates and Delete). Reads are the hybrid cache (saved first, then a refresh in place); nothing here is queued offline.
 */
/** Opened in place from another page (the Borrower page, an expense's settlement), onExit and exitLabel are that page's Back
 * until the user navigates within Referrers (Echo NAV-1). */
/** R141 (owner, 11 November 2026): opened from the Cash Position "Rebates payable" line with owed, the list shows only the
 * referrers still owed rebates (owed=1) with the server's total; onExit and exitLabel are then the list's Back. */
/** R218: initialPay opens Pay rebates as soon as the referrer is read (the close result's "Allocate"). */
export function ReferrerRecords({access,thai,initialReferrerId,initialSettlementId,initialPay,onExit,exitLabel,owed}:{access:CommandAccess;thai:boolean;readOrigin?:string;initialReferrerId?:string;initialSettlementId?:string;initialPay?:SettleStart;onExit?:()=>void;exitLabel?:string;owed?:boolean}){
 const t=(en:string,th:string)=>thai?th:en;
 const [entry,setEntry]=useState(!!onExit&&!!(initialReferrerId||initialSettlementId)),exit=entry&&onExit?onExit:null;
 const [list,setList]=useState<{items:Referrer[];businessDate:string;filter?:{owed:boolean;total?:{count:number;amount:string}}}|null>(null),[query,setQuery]=useState('');
 const [referrerId,setReferrerId]=useState<string|null>(initialReferrerId??null),[detail,setDetail]=useState<any>(null);
 const [settlementId,setSettlementId]=useState<string|null>(initialSettlementId??null),[settlement,setSettlement]=useState<any>(null);
 const [paying,setPaying]=useState(false),[deleting,setDeleting]=useState<any>(null),[related,setRelated]=useState<Related|null>(null);
 // R218: how Pay rebates opens (the "Offset to referrer's loan" shortcut of one rebate); null: every rebate, paid to the referrer.
 const [payStart,setPayStart]=useState<SettleStart|null>(null),pendingPay=useRef<SettleStart|null>(initialPay??null);
 const startPaying=(start:SettleStart|null)=>{setPayStart(start);setPaying(true)};
 useEffect(()=>{if(pendingPay.current&&detail?.referrer?.id===referrerId){const start=pendingPay.current;pendingPay.current=null;setPayStart(start);setPaying(true)}},[detail,referrerId]);
 const [error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false),generation=useRef(0);
 // R131: Back returns to the opened row of the list, of a referrer and of a settlement; the three share this section, so an
 // opened page starts at the top of it.
 const listReturn=useListReturn(),detailReturn=useListReturn(),settlementReturn=useListReturn();
 const owedRef=useRef(!!owed),[owedShown,setOwedShown]=useState(!!owed),listExit=!!onExit&&!initialReferrerId&&!initialSettlementId;
 const offline=access.offlineOnly||!navigator.onLine,networkTitle=t('Needs the network','ต้องเชื่อมต่ออินเทอร์เน็ต');
 async function read(path:string,apply:(data:any)=>void,failure:string,policy?:'network-only'){
  const current=++generation.current,controller=new AbortController();setBusy(true);setError(null);
  try{const {response,data}=await readCachedJson<any>(access,path,{signal:controller.signal,...(policy?{policy}:{}),onCached:data=>{if(current===generation.current){apply(data);setBusy(false)}}});
   if(current!==generation.current)return;if(response.status===404){apply(null);setError(t('No longer available.','ไม่พบรายการนี้แล้ว'));return;}if(!response.ok)throw Error();apply(data);}
  catch{if(current===generation.current)setError(failure)}finally{if(current===generation.current)setBusy(false)}}
 const loadList=(policy?:'network-only')=>read(owedRef.current?'/api/referrers?owed=1':'/api/referrers',setList,t('Referrers unavailable.','ไม่สามารถโหลดผู้แนะนำ'),policy);
 const loadDetail=(id:string,policy?:'network-only')=>read('/api/referrers/'+encodeURIComponent(id),setDetail,t('Referrer details unavailable.','ไม่สามารถโหลดรายละเอียดผู้แนะนำ'),policy);
 const loadSettlement=(id:string,policy?:'network-only')=>read('/api/rebate-settlements/'+encodeURIComponent(id),data=>setSettlement(data?.item??null),t('Settlement details unavailable.','ไม่สามารถโหลดรายการจ่าย'),policy);
 const reload=(policy?:'network-only')=>settlementId?loadSettlement(settlementId,policy):referrerId?loadDetail(referrerId,policy):loadList(policy);
 // biome-ignore lint/correctness/useExhaustiveDependencies: one read per page (list, a referrer, a settlement); the loaders are recreated every render
 useEffect(()=>{void reload();return()=>{generation.current++}},[referrerId,settlementId]);
 useContextRefresh(!paying&&!deleting&&!related,t('Refresh Referrers','รีเฟรชผู้แนะนำ'),()=>void reload());
 // R140 (owner, 11 November 2026): a write elsewhere (an expense, a payment, a settlement) refreshes the open page, and Back
 // from a related record or a form reloads once if one happened while it was on top.
 useDatasetRefresh(access,'records',!paying&&!deleting&&!related,()=>void reload());
 // Back from a referrer returns to the list where it was (the Borrowers page pattern).
 const openReferrer=(id:string,target:EventTarget)=>{listReturn.leave(target,{top:true});setEntry(false);setDetail(null);setReferrerId(id)};
 const closeReferrer=()=>{if(exit){exit();return;}generation.current++;setDetail(null);setReferrerId(null);setError(null);listReturn.restore()};
 const openSettlement=(id:string,target:EventTarget)=>{detailReturn.leave(target,{top:true});setEntry(false);setSettlement(null);setSettlementId(id)};
 // A settlement opened from a referrer's page returns to that page (and its row); one opened on its own goes to its referrer.
 const closeSettlement=()=>{if(exit){exit();return;}generation.current++;const back=settlement?.referrerId??null;setSettlement(null);setSettlementId(null);setError(null);if(back&&!referrerId){detailReturn.cancel();setDetail(null);setReferrerId(back)}else detailReturn.restore()};
 // A related record replaces the page; Back returns to the row it was opened from (a settlement's or a referrer's).
 const openRelated=(value:Related,target:EventTarget)=>{(settlementId?settlementReturn:detailReturn).leave(target);setRelated(value)};
 const closeRelated=()=>{setRelated(null);(settlementId?settlementReturn:detailReturn).restore()};
 const termsLine=(row:Referrer)=>row.terms.custom?t('Custom terms '+row.terms.rate+'%, max '+wholeBaht(row.terms.cap),'เงื่อนไขเฉพาะ '+row.terms.rate+'% สูงสุด '+wholeBaht(row.terms.cap))
  :t('Default terms ('+row.terms.rate+'%, max '+wholeBaht(row.terms.cap)+')','เงื่อนไขเริ่มต้น ('+row.terms.rate+'% สูงสุด '+wholeBaht(row.terms.cap)+')');
 const unpaidLine=(row:Referrer)=>t('Unpaid '+wholeBaht(row.unpaidAmount),'ค้างจ่าย '+wholeBaht(row.unpaidAmount))+(row.unpaidCount>0?' · '+t(row.unpaidCount+(row.unpaidCount===1?' rebate':' rebates'),row.unpaidCount+' รายการ')+(row.oldestUnpaidCloseDate?' · '+t('since ','ตั้งแต่ ')+displayDate(row.oldestUnpaidCloseDate,thai):''):'');
 const accruingLine=(row:Referrer)=>row.accruingLoanCount===0?t('No open loans','ไม่มีสินเชื่อที่ยังไม่ปิด'):t('Accruing '+wholeBaht(row.accruingAmount)+' · '+row.accruingLoanCount+(row.accruingLoanCount===1?' open loan':' open loans'),'กำลังสะสม '+wholeBaht(row.accruingAmount)+' · '+row.accruingLoanCount+' สินเชื่อ');
 const methodLabel=(value:string)=>value==='Cash'?t('Cash','เงินสด'):t('Bank transfer','โอนเงิน');
 const failure=error&&<p role="alert">{error}<button type="button" className="text-action" onClick={()=>void reload()}>{t('Retry','ลองอีกครั้ง')}</button></p>;
 if(related?.kind==='expense')return <ExpenseRecords access={access} thai={thai} initialId={related.id} onBack={closeRelated} backLabel={t('Back to Referrer','กลับไปที่ผู้แนะนำ')}/>;
 if(related?.kind==='payment')return <PaymentRecord access={access} id={related.id} thai={thai} onBack={closeRelated} backLabel={t('Back to Referrer','กลับไปที่ผู้แนะนำ')}/>;
 if(related?.kind==='borrower')return <SharedBorrowerDetail access={access} id={related.id} thai={thai} onBack={closeRelated} backLabel={t('Back to Referrer','กลับไปที่ผู้แนะนำ')}/>;
 if(related?.kind==='loan')return <LoanRecord access={access} id={related.id} thai={thai} onBack={closeRelated} backLabel={t('Back to Referrer','กลับไปที่ผู้แนะนำ')}/>;
 if(paying&&detail)return <RebateSettlementForm access={access} thai={thai} detail={detail} start={payStart} onBack={()=>setPaying(false)} onDone={()=>{setPaying(false);if(referrerId)void loadDetail(referrerId,'network-only')}}/>;
 if(deleting&&settlement)return <OperationConfirm access={access} command={deleting} domain="referrer" label={t('Delete Settlement','ลบรายการจ่าย')} thai={thai} onBack={()=>setDeleting(null)}
  onBlocked={code=>{if(code==='source_conflict'||code==='dependency_conflict')void loadSettlement(settlement.id,'network-only')}}
  rejectionText={code=>code==='dependency_conflict'?t("This offset can't be deleted now: the referrer's loan was defaulted or closed by hand after it, or the rebate of the loan it closed is already settled. Undo that first.",'ลบการหักนี้ไม่ได้ในตอนนี้: สินเชื่อผู้แนะนำถูกตัดหนี้สูญหรือปิดเองภายหลัง หรือค่าแนะนำของสินเชื่อที่การหักนี้ปิดถูกจ่ายแล้ว ให้ยกเลิกรายการนั้นก่อน'):null}
  onApplied={()=>{void invalidateCachedReads(access);const back=settlement.referrerId;setEntry(false);setDeleting(null);setSettlement(null);setSettlementId(null);setDetail(null);setReferrerId(back);void loadDetail(back,'network-only')}}>
  {/* REF-05: the amount returns to unpaid on its rebates; an offset also removes the payment on the referrer's loan. */}
  <p className="destructive-note" role="note">{settlement.destination==='offset'?t('Delete offset '+wholeBaht(settlement.amount)+'? '+wholeBaht(settlement.amount)+' returns to unpaid. The payment on '+(settlement.offsetLoanLabel??"the referrer's loan")+' is removed and its charges become unpaid again.',
    'ลบการหัก '+wholeBaht(settlement.amount)+'? ยอด '+wholeBaht(settlement.amount)+' กลับเป็นค้างจ่าย และลบรายการชำระของ '+(settlement.offsetLoanLabel??'สินเชื่อผู้แนะนำ')+' ค่างวดจะกลับเป็นค้างชำระ')
   :t('Delete settlement '+wholeBaht(settlement.amount)+'? '+wholeBaht(settlement.amount)+' returns to unpaid on '+settlement.rebates.length+(settlement.rebates.length===1?' rebate':' rebates')+'. The cash entry is removed.',
    'ลบรายการจ่าย '+wholeBaht(settlement.amount)+'? ยอด '+wholeBaht(settlement.amount)+' ของค่าแนะนำ '+settlement.rebates.length+' รายการจะกลับเป็นค้างจ่าย และลบรายการเงินสด')}</p></OperationConfirm>;
 if(settlementId){const s=settlement;
  return <section className="borrower-record referrer-records" aria-busy={busy}><div className="related-loans-heading"><HeaderBack navigationKey="rebate-settlement" className="icon-action" aria-label={exit&&exitLabel?exitLabel:t('Back to Referrer','กลับไปที่ผู้แนะนำ')} onClick={closeSettlement}><Icon name="back"/></HeaderBack><h2>{t('Rebate Settlement','รายการจ่ายค่าแนะนำ')}</h2>
   {s&&<RecordAction icon="delete" className="icon-action destructive-action" disabled={busy||offline||!!s.deleteBlocked} title={offline?networkTitle:undefined} aria-label={s.destination==='offset'?t('Delete Offset','ลบการหัก'):t('Delete Settlement','ลบรายการจ่าย')} onClick={()=>setDeleting({requestId:crypto.randomUUID(),operation:'rebate-settlement.delete',targetId:s.id,expectedVersion:s.version,predecessorRequestId:null,receiptId:null,inputs:{}})}/>}</div>
   {/* REF-05: why Delete is unavailable, next to it, where the page can know (the command refuses the same). */}
   {s?.deleteBlocked&&<p className="field-help referrer-delete-blocked" role="note">{s.deleteBlocked==='rebate_settled'?t("Can't delete: the rebate of the loan this offset closed is settled. Delete that settlement first.",'ลบไม่ได้: ค่าแนะนำของสินเชื่อที่การหักนี้ปิดถูกจ่ายแล้ว ให้ลบรายการจ่ายนั้นก่อน')
    :s.deleteBlocked==='loan_closed_manually'?t("Can't delete: the referrer's loan was closed by hand after this offset. Reopen it first.",'ลบไม่ได้: สินเชื่อผู้แนะนำถูกปิดเองหลังการหักนี้ ให้เปิดสินเชื่อก่อน'):t("Can't delete: the referrer's loan was defaulted after this offset. Undo the default first.",'ลบไม่ได้: สินเชื่อผู้แนะนำถูกตัดหนี้สูญหลังการหักนี้ ให้ยกเลิกการตัดหนี้สูญก่อน')}</p>}
   {/* REF-04: Settle by; an offset has no account, method or reference rows, and links its payment. */}
   {failure}{s&&<><dl>{([[t('Date','วันที่'),displayDateWithYear(s.settlementDate,thai)],[t('Referrer','ผู้แนะนำ'),s.referrerLabel],[t('Amount','จำนวนเงิน'),wholeBaht(s.amount)],
     [t('Settle by','ชำระโดย'),s.destination==='offset'?t('Offset to '+(s.offsetLoanLabel??"referrer's loan")+(s.paidThrough?', '+keepTogether('paid through '+displayDate(s.paidThrough,false)):''),'หักกับ '+(s.offsetLoanLabel??'สินเชื่อผู้แนะนำ')+(s.paidThrough?' '+keepTogether('ชำระถึง '+displayDate(s.paidThrough,true)):'')):t('Payment to referrer','จ่ายเงินให้ผู้แนะนำ')],
     ...(s.destination==='offset'?[]:[[t('Paying account','บัญชีที่จ่าย'),s.accountLabel??'—'],[t('Method','วิธีจ่าย'),methodLabel(s.paymentMethod)],[t('Bank reference','เลขอ้างอิงธนาคาร'),s.bankReference??'—']]),
     [t('Notes','หมายเหตุ'),s.notes??'—'],[t('Created by','ผู้สร้าง'),s.createdBy],[t('Created at','สร้างเมื่อ'),displayTimestamp(s.createdAt)]] as [string,string][]).map(([k,v])=><div key={k}><dt>{k}</dt><dd className="borrower-field-value">{v}</dd></div>)}</dl>
   {s.destination==='offset'&&s.offsetPaymentId&&<p className="referrer-terms-link"><button type="button" className="text-action" data-record-id={'offset:'+s.offsetPaymentId} onClick={event=>openRelated({kind:'payment',id:s.offsetPaymentId},event.currentTarget)}>{t('Offset Payment','รายการหักชำระ')}</button></p>}
   <h3>{s.destination==='offset'?t('Rebates Offset','ค่าแนะนำที่หัก'):t('Rebates Paid','ค่าแนะนำที่จ่าย')}</h3>{s.rebates.map((r:any)=><button type="button" className="borrower-card referrer-line" key={r.expenseId} data-record-id={r.expenseId} onClick={event=>openRelated({kind:'expense',id:r.expenseId},event.currentTarget)}><span>{r.loanDisplayKey??r.borrowerLabel}<small>{displayDate(r.closeDate,thai)}{Number(r.offsetAmount)>0?' · '+t(wholeBaht(r.offsetAmount)+' offset','หัก '+wholeBaht(r.offsetAmount)):''}{r.partial?' · '+t('part of ','บางส่วนของ ')+wholeBaht(r.amount):''}</small></span><strong>{wholeBaht(r.appliedAmount??r.paidAmount)}</strong></button>)}</>}</section>;}
 if(referrerId){const d=detail,r:Referrer|undefined=d?.referrer;
  const tiles=r?[[t('Unpaid','ค้างจ่าย'),r.unpaidAmount],[t('Accruing on open loans','กำลังสะสมจากสินเชื่อที่ยังไม่ปิด'),r.accruingAmount],[t('Paid to date','จ่ายแล้วทั้งหมด'),r.paidToDate],[t('Settled by offset','หักกับสินเชื่อแล้ว'),r.offsetToDate]]:[];
  return <section className="borrower-record referrer-records" aria-busy={busy}><div className="related-loans-heading"><HeaderBack navigationKey="referrer-record" className="icon-action" aria-label={exit&&exitLabel?exitLabel:t('Back to Referrers','กลับไปที่รายชื่อผู้แนะนำ')} barTitle={r?borrowerLabel(r.name,r.description):undefined} onClick={closeReferrer}><Icon name="back"/></HeaderBack><h2>{r?borrowerLabel(r.name,r.description):t('Referrer','ผู้แนะนำ')}</h2></div>
   {failure}{r&&<>
   <div className="referrer-tiles">{tiles.map(([label,value])=><div className="referrer-tile" key={label}><span>{label}</span><strong>{wholeBaht(value)}</strong></div>)}</div>
   <p className="field-help referrer-terms">{termsLine(r)}</p><p className="referrer-terms-link"><button type="button" className="text-action" data-record-id={'referrer:'+r.id} onClick={event=>openRelated({kind:'borrower',id:r.id},event.currentTarget)}>{t('Borrower Record','ข้อมูลผู้กู้')}</button></p>
   {Number(r.unpaidAmount)>0&&<button type="button" className="referrer-pay" disabled={busy||offline} title={offline?networkTitle:undefined} onClick={()=>startPaying(null)}>{t('Pay Rebates '+wholeBaht(r.unpaidAmount),'จ่ายค่าแนะนำ '+wholeBaht(r.unpaidAmount))}</button>}
   <h3>{t('Referred Borrowers','ผู้ที่แนะนำ')+' · '+(d.referees?.length??0)}</h3>{d.referees?.length?d.referees.map((p:Referee)=>{const b=refereeBreakdown(p,thai,wholeBaht);
    return <button type="button" className="borrower-card referrer-line referrer-referee" key={p.borrowerId} data-record-id={p.borrowerId} onClick={event=>openRelated({kind:'borrower',id:p.borrowerId},event.currentTarget)}><span>{p.borrowerLabel}<small>{b.loans} · <span className={b.rebates?undefined:'muted'}>{b.rebates??t('No rebates yet','ยังไม่มีค่าแนะนำ')}</span></small></span></button>}):<p>{t('No referred borrowers','ยังไม่มีผู้ที่แนะนำ')}</p>}
   <h3>{t('Unpaid Rebates','ค่าแนะนำค้างจ่าย')}</h3>{d.unpaid.length?d.unpaid.map((u:any)=><div className="referrer-unpaid-rebate" key={u.expenseId}><button type="button" className="borrower-card referrer-line" data-record-id={u.expenseId} onClick={event=>openRelated({kind:'expense',id:u.expenseId},event.currentTarget)}><span>{u.loanDisplayKey??u.borrowerLabel}<small>{displayDate(u.closeDate,thai)} · {t('rebate ','ค่าแนะนำ ')+wholeBaht(u.amount)}{Number(u.offsetAmount)>0?' · '+t(wholeBaht(u.offsetAmount)+' offset','หัก '+wholeBaht(u.offsetAmount)):''}{wholeAmount(u.settledAmount)>0?' · '+t(wholeBaht(u.settledAmount)+' settled','ชำระแล้ว '+wholeBaht(u.settledAmount)):''}</small></span><strong>{wholeBaht(u.pendingAmount)}</strong></button>
    {/* R218: each unpaid rebate can be offset to the referrer's loan in one tap (Pay rebates, this rebate, offset selected). */}
    {d.settleOptions?.offset?.available&&<button type="button" className="text-action referrer-offset-shortcut" disabled={busy||offline} title={offline?networkTitle:undefined} onClick={()=>startPaying({destination:'offset',expenseId:u.expenseId})}>{t(OFFSET_TO_LOAN.en,OFFSET_TO_LOAN.th)}</button>}</div>):<p>{t('No unpaid rebates','ไม่มีค่าแนะนำค้างจ่าย')}</p>}
   <h3>{t('Unsettled on Open Loans','สะสมจากสินเชื่อที่ยังไม่ปิด')}</h3><p className="field-help">{t('Estimated at the current terms from interest and late charges already received. The rebate is booked when the loan closes.','ประมาณจากดอกเบี้ยและค่าปรับที่รับแล้วตามเงื่อนไขปัจจุบัน ค่าแนะนำจะบันทึกเมื่อปิดสินเชื่อ')}</p>
   {d.accruing.length?d.accruing.map((a:any)=><button type="button" className="borrower-card referrer-line" key={a.loanId} data-record-id={a.loanId} onClick={event=>openRelated({kind:'loan',id:a.loanId},event.currentTarget)}><span>{a.loanDisplayKey??a.borrowerLabel}<small>{displayDate(a.loanDate,thai)} · {t('received ','รับแล้ว ')+wholeBaht(a.profitToDate)}</small></span><strong>{wholeBaht(a.estimatedRebate)}</strong></button>):<p>{t('No open referred loans','ไม่มีสินเชื่อที่แนะนำและยังไม่ปิด')}</p>}
   <h3>{t('Settlement History','ประวัติการจ่าย')}</h3>{d.history.length?d.history.map((h:any)=>{const kind=historyKind(h),rebates=t(h.rebateCount+(h.rebateCount===1?' rebate':' rebates'),h.rebateCount+' รายการ')+(h.partialCount>0?t(' ('+h.partialCount+' in part)',' (บางส่วน '+h.partialCount+')'):'');
     // REF-02: a payment to the referrer, an offset settlement (its rebate count tells it from an offset made at a close).
     const text=kind==='settlement'?t('Paid ','จ่าย ')+wholeBaht(h.amount)+' · '+rebates+(h.accountLabel?' · '+h.accountLabel:'')+' · '+methodLabel(h.paymentMethod)+(h.bankReference?' · '+t('ref ','อ้างอิง ')+h.bankReference:'')
     :kind==='settlement-offset'?t('Offset '+wholeBaht(h.amount)+' to '+(h.offsetLoanLabel??'—'),'หัก '+wholeBaht(h.amount)+' กับ '+(h.offsetLoanLabel??'—'))+' · '+rebates
     :h.kind==='offset'?t('Offset '+wholeBaht(h.amount)+' to '+(h.offsetLoanLabel??'—'),'หัก '+wholeBaht(h.amount)+' กับ '+(h.offsetLoanLabel??'—')):t('Paid at close '+wholeBaht(h.amount),'จ่ายแล้วตอนปิด '+wholeBaht(h.amount));
    const open=(target:EventTarget)=>h.kind==='settlement'?openSettlement(h.settlementId,target):h.kind==='offset'?openRelated({kind:'payment',id:h.offsetPaymentId},target):openRelated({kind:'expense',id:h.expenseId},target),key=h.kind+':'+(h.settlementId??h.offsetPaymentId??h.expenseId);
    return <button type="button" className="borrower-card referrer-line" key={key} data-record-id={key} onClick={event=>open(event.currentTarget)}><span>{text}<small>{displayDate(h.date,thai)}</small></span></button>}):<p>{t('No settlements yet','ยังไม่มีการจ่าย')}</p>}
   </>}</section>;}
 const rows=(list?.items??[]).filter(row=>matchesReferrer(row,query));
 const owedTotal=owedShown?list?.filter?.total??null:null;
 const clearOwed=()=>{owedRef.current=false;setOwedShown(false);setList(null);void loadList()};
 return <section className="borrower-record referrer-records" aria-busy={busy}>{listExit&&onExit&&<HeaderBack navigationKey="referrers-owed" aria-label={exitLabel??t('Back','กลับ')} onClick={onExit}/>}<div className="section-heading root-record-heading"><h2 className="repeats-title">{t('Referrers','ผู้แนะนำ')}</h2></div>
  {owedShown&&<fieldset className="expense-filter-bar" aria-label={t('Filter','ตัวกรอง')}><span className="rebate-chip rebate-chip-pending">{t('Owed rebates','ค้างจ่ายค่าแนะนำ')}</span>{owedTotal&&<span className="expense-filter-total">{t(owedTotal.count+(owedTotal.count===1?' referrer':' referrers')+' · '+wholeBaht(owedTotal.amount),owedTotal.count+' ผู้แนะนำ · '+wholeBaht(owedTotal.amount))}</span>}<button type="button" className="icon-action expense-filter-clear" aria-label={t('Clear Filter','ล้างตัวกรอง')} title={t('Clear Filter','ล้างตัวกรอง')} disabled={busy} onClick={clearOwed}><Icon name="close"/></button></fieldset>}
  <label className="referrer-search"><span className="field-title">{t('Search referrers','ค้นหาผู้แนะนำ')}</span><input type="search" value={query} autoComplete="off" onChange={event=>setQuery(event.target.value)}/></label>
  {failure}{list&&<p className="field-help" role="status">{t(rows.length+(rows.length===1?' referrer':' referrers'),'ผู้แนะนำ '+rows.length+' ราย')}</p>}
  {/* R186: a row stays enabled during a background re-read of the list (the refresh after a language save): opening a referrer
     supersedes that read (generation), so a tap is never dropped, as Clear filter in Expenses (R185). */}
  {/* R225 B9: two groups, Owed and Settled (the list comes unpaid first, so a heading goes where the group changes); each row
     leads with the referrer's initial and says how many borrowers they referred (referredCount, already in the list). */}
  {rows.map((row,index)=>{const owed=Number(row.unpaidAmount)>0;return <React.Fragment key={row.id}>{(index===0||Number(rows[index-1].unpaidAmount)>0!==owed)&&<h3 className={'record-group-heading referrer-group-heading '+(owed?'group-owed':'group-settled')}>{owed?t('Owed','ค้างจ่าย'):t('Settled','ไม่มียอดค้าง')}</h3>}<button type="button" className="borrower-card referrer-row list-row" data-record-id={row.id} onClick={event=>openReferrer(row.id,event.currentTarget)}><ListLead name={borrowerLabel(row.name,row.description)}/><span className="referrer-row-name">{borrowerLabel(row.name,row.description)}{row.terms.custom&&<small>{row.terms.rate}% · {t('max ','สูงสุด ')+wholeBaht(row.terms.cap)}</small>}{typeof row.referredCount==='number'&&<small className="referrer-row-count">{t(row.referredCount+(row.referredCount===1?' borrower':' borrowers'),'ผู้กู้ '+row.referredCount+' ราย')}</small>}</span>
   <span className="referrer-row-figures"><span className={Number(row.unpaidAmount)>0?'referrer-unpaid':'referrer-unpaid muted'}>{unpaidLine(row)}</span><span className={row.accruingLoanCount===0?'muted':undefined}>{accruingLine(row)}</span></span></button></React.Fragment>})}
  {/* R225 (UX-APPLE-FEEDBACK-01): placeholder rows until the list's first answer. */}
  {!list&&!error&&<ListPlaceholder/>}
  {list&&!rows.length&&!busy&&<p className={owedShown&&!query?'live-empty':undefined} role={owedShown&&!query?'status':undefined}>{query?t('No referrers match.','ไม่พบผู้แนะนำที่ตรงกัน'):owedShown?t('No rebates owed.','ไม่มีค่าแนะนำค้างจ่าย'):t('No referrers yet.','ยังไม่มีผู้แนะนำ')}</p>}</section>;
}
