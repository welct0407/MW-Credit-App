import {useEffect,useRef,useState} from 'react';
import {Icon} from './Icon';
import {BorrowerLead} from './ListLead';
import {useContextRefresh} from './context-refresh';
import {borrowerLabel} from './borrower-label';
import {readPendingIgAccounts,type PendingIgAccount} from './ig-accounts';
import {SharedBorrowerDetail} from './SharedBorrowerDetail';
import type {CommandAccess} from './SelectedCharges';

/** R226 B11: the number of accounts Muse flagged (null until read or when it cannot be read). Read when active turns on
 * (More shows; from 1051 px the sidebar), when reread changes (the sidebar's list closed) and when the app comes back to the
 * foreground or online; never polled. */
export function useIgPendingCount(access:CommandAccess|undefined,active:boolean,reread=false){
 const [count,setCount]=useState<number|null>(null),latest=useRef(access);latest.current=access;
 const owner=!!access?.ownerTesting,scope=access?.offline?.scopeName??'';
 // biome-ignore lint/correctness/useExhaustiveDependencies: scope (the signed-in repository) re-reads the count for another user and reread after the list closes; the access itself is read from the ref
 useEffect(()=>{
  if(!active||!owner){setCount(null);return}
  const controller=new AbortController();
  const read=()=>{const current=latest.current;if(!current||document.visibilityState==='hidden')return;void readPendingIgAccounts(current,controller.signal).then(result=>{if(!controller.signal.aborted&&result)setCount(result.count)})};
  read();window.addEventListener('online',read);document.addEventListener('visibilitychange',read);
  return()=>{controller.abort();window.removeEventListener('online',read);document.removeEventListener('visibilitychange',read)};
 },[active,owner,scope,reread]);
 return count;
}
/** The More row "Accounts to Confirm" with its count; nothing at zero or while unknown. */
export function IgConfirmRow({count,thai,onOpen}:{count:number|null;thai:boolean;onOpen:()=>void}){
 if(!count||count<1)return null;
 const t=(en:string,th:string)=>thai?th:en,label=t('Accounts to Confirm','บัญชีที่รอยืนยัน');
 return <div className="more-nav-group ig-confirm-group"><nav className="live-more-nav more-group-list" aria-label={label}><button type="button" className="ig-confirm-row" aria-label={label+', '+count} onClick={onOpen}><span className="live-nav-icon" aria-hidden="true"><Icon name="borrowers"/></span><span className="live-nav-label">{label}</span><span className="ig-confirm-count">{count}</span><Icon className="more-row-chevron" name="next"/></button></nav></div>;
}
/**
 * R226 B11 (design, section 3): Will's flagged accounts, by borrower (not the Review page, which is reviewer-gated and fed by
 * the agent). A borrower opens its record, where Needs Confirmation has Confirm and Not Theirs; Back returns here and the
 * list is read again. B11 fixes (Echo UX-04, UX-10): a borrower opens at Needs Confirmation; a row shows the borrower's photo
 * when there is one and the name in semibold; the header's refresh reads this list again.
 */
export function IgAccountsToConfirm({access,thai}:{access:CommandAccess;thai:boolean}){
 const t=(en:string,th:string)=>thai?th:en;
 const [items,setItems]=useState<PendingIgAccount[]|null>(null),[failed,setFailed]=useState(false),[open,setOpen]=useState<{id:string;label:string}|null>(null),[revision,setRevision]=useState(0);
 // biome-ignore lint/correctness/useExhaustiveDependencies: read once per revision (on mount and after a borrower is closed); access is rebuilt every render and is read at that moment
 useEffect(()=>{const controller=new AbortController();setFailed(false);void readPendingIgAccounts(access,controller.signal).then(result=>{if(controller.signal.aborted)return;if(result)setItems(result.items);else setFailed(true)});return()=>controller.abort()},[revision]);
 useContextRefresh(!open,t('Refresh Accounts to Confirm','รีเฟรชบัญชีที่รอยืนยัน'),()=>setRevision(value=>value+1));
 if(open)return <SharedBorrowerDetail access={access} id={open.id} label={open.label} thai={thai} focusIgPending backLabel={t('Back to Accounts to Confirm','กลับไปที่บัญชีที่รอยืนยัน')} onBack={()=>{setOpen(null);setRevision(value=>value+1)}}/>;
 const groups=new Map<string,{label:string;rows:PendingIgAccount[]}>();
 for(const row of items??[]){const label=borrowerLabel(row.borrowerName,row.borrowerDescription,t('Unnamed borrower','ไม่ระบุชื่อผู้กู้'));if(!groups.has(row.borrowerId))groups.set(row.borrowerId,{label,rows:[]});groups.get(row.borrowerId)!.rows.push(row)}
 return <section className="ig-confirm-view" aria-label={t('Accounts to Confirm','บัญชีที่รอยืนยัน')} aria-busy={items===null&&!failed}>
  <h2 className="visually-hidden">{t('Accounts to Confirm','บัญชีที่รอยืนยัน')}</h2>
  <p className="field-help ig-confirm-help">{t('Instagram accounts seen in a borrower\'s group chat. Open the borrower to confirm or reject each one.','บัญชี Instagram ที่พบในแชทกลุ่มของผู้กู้ เปิดผู้กู้เพื่อยืนยันหรือปฏิเสธแต่ละบัญชี')}</p>
  {items===null&&!failed&&<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>}
  {failed&&<div role="alert"><p>{t('Accounts to confirm could not be read. Check the connection and try again.','อ่านบัญชีที่รอยืนยันไม่ได้ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง')}</p><button type="button" className="secondary-button" onClick={()=>setRevision(value=>value+1)}>{t('Try Again','ลองอีกครั้ง')}</button></div>}
  {items&&!items.length&&<p className="live-empty">{t('No accounts to confirm.','ไม่มีบัญชีที่รอยืนยัน')}</p>}
  {groups.size>0&&<ul className="ig-confirm-list">{[...groups].map(([id,group])=><li key={id} className="ig-confirm-borrower"><button type="button" className="ig-confirm-open" data-record-id={id} aria-label={t('Open '+group.label+', '+group.rows.length+(group.rows.length===1?' account':' accounts'),'เปิด '+group.label+' '+group.rows.length+' บัญชี')} onClick={()=>setOpen({id,label:group.label})}><BorrowerLead access={access} id={id} version={group.rows.find(row=>row.avatarVersion)?.avatarVersion} name={group.label}/><span><strong>{group.label}</strong><span className="row-caption">{group.rows.map(row=>'@'+row.username).join(', ')}</span></span><Icon className="more-row-chevron" name="next"/></button></li>)}</ul>}
 </section>;
}
