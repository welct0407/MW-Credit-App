import {subscribeOfflineDataset,readCachedJson} from './read-cache';
import {replaceBackTransition} from './swipe-back';
import {BorrowerRecord} from './BorrowerRecord';import {BorrowerPayments} from './BorrowerPayments';import {LoanRecords,loanDisplayKey,type LoanRecord as LoanRow} from './LoanRecords';import {LoanRecord} from './LoanRecord';import {LoanForm} from './LoanForm';import {beginRequest} from './request-activity';import {useContextRefresh} from './context-refresh';import type {CommandAccess} from './SelectedCharges';
import {HeaderBack} from './HeaderBack';
import {useEffect,useRef,useState} from 'react';
import {UpcomingCharges,type UpcomingSummary,type UpcomingDetail} from './UpcomingCharges';
import {responseReference,type ReadFailure} from './ReadFailure';
import {useListReturn} from './list-return';
import {pushRecord} from './nav-motion';
/** commandAccess (R104), when the session has one, lets a next projected charge be recorded from the date detail. */
export function BorrowerUpcoming({access,id,thai,commandAccess}:{access:Pick<CommandAccess,'token'|'authFailure'|'offlineOnly'|'offline'>;id:string;thai:boolean;commandAccess?:CommandAccess}){
 const [summary,setSummary]=useState<UpcomingSummary|null>(null),[detail,setDetail]=useState<UpcomingDetail|null>(null),[selectedDate,setSelectedDate]=useState<string|null>(null),[page,setPage]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState<ReadFailure|null>(null);
 const generation=useRef(0),cursors=useRef<(string|undefined)[]>([undefined]),pending=useRef<AbortController|null>(null),receivedAt=useRef(0);
 const today=()=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());return ['year','month','day'].map(type=>parts.find(part=>part.type===type)!.value).join('-')};
 async function load(date:string|null=null,cursor?:string,index=0){
  const current=++generation.current;pending.current?.abort();const controller=new AbortController();pending.current=controller;
  setBusy(true);setError(null);setSelectedDate(date);if(date!==selectedDate)setDetail(null);
  const done=beginRequest();
  try{
   const day=date?summary?.businessDate??today():today(),params=new URLSearchParams({businessDate:day});if(date){params.set('limit','25');if(cursor)params.set('cursor',cursor)}
   const {response,data}=await readCachedJson<any>({...access,origin:import.meta.env.VITE_API_ORIGIN},'/api/borrowers/'+encodeURIComponent(id)+'/upcoming'+(date?'/'+encodeURIComponent(date):'')+'?'+params,{signal:controller.signal,onCached:data=>{if(current!==generation.current||data.businessDate!==day)return;if(date){if(index===0)cursors.current=[undefined];cursors.current[index]=cursor;setPage(index);setDetail(data)}else{setSummary(data);receivedAt.current=performance.now();setPage(0);cursors.current=[undefined]}setBusy(false)}});
   if(current!==generation.current)return;
   if(response.status===401||response.status===403)access.authFailure(response.status);
   if(current!==generation.current)return;
   if(!response.ok||!data.ok){setError({code:data.code??'unavailable',reference:responseReference(response)});return}
   if(data.businessDate!==day){setError({code:'business_date_changed'});return}
   if(date){if(index===0)cursors.current=[undefined];cursors.current[index]=cursor;setPage(index);setDetail(data)}else{setSummary(data);receivedAt.current=performance.now();setPage(0);cursors.current=[undefined]}
  }catch{if(current===generation.current)setError({code:'unavailable'})}finally{done();if(current===generation.current)setBusy(false)}
 }
 // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per borrower id (id is the reset trigger); load is recreated every render and listing it would refetch on every render
 useEffect(()=>{void load();return()=>{generation.current++;pending.current?.abort()}},[id]);
 useEffect(()=>{const invalidate=()=>{receivedAt.current=-Infinity};document.addEventListener('visibilitychange',invalidate);return()=>document.removeEventListener('visibilitychange',invalidate)},[]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: live upcoming summary and dates subscription; access is rebuilt every render, so access.offline (the signed-in offline repository) is the identity that resubscribes, and today is a per-render date helper used only as a fallback
 useEffect(()=>{if(busy)return;const readAccess={...access,origin:import.meta.env.VITE_API_ORIGIN},base='/api/borrowers/'+encodeURIComponent(id)+'/upcoming';const stops=[subscribeOfflineDataset<UpcomingSummary>(readAccess,base,value=>{setSummary(value);receivedAt.current=performance.now()})];if(selectedDate){const params=new URLSearchParams({limit:'25',businessDate:summary?.businessDate??today()}),cursor=cursors.current[page];if(cursor)params.set('cursor',cursor);stops.push(subscribeOfflineDataset<UpcomingDetail>(readAccess,base+'/'+encodeURIComponent(selectedDate)+'?'+params,setDetail,undefined,{hold:true}))}return()=>stops.forEach(stop=>{stop()});},[access.offline,id,selectedDate,page,busy,summary?.businessDate]);
 function openDate(date:string){const preview=summary?.businessDate===today()&&performance.now()-receivedAt.current<60000?summary.previews?.find(item=>item.dueDate===date):undefined;if(!preview){void load(date);return}generation.current++;pending.current?.abort();setBusy(false);setError(null);setSelectedDate(date);setDetail(preview);setPage(0);cursors.current=[undefined]}
 function retry(){void load(error?.code==='business_date_changed'||error?.code==='not_found'?null:selectedDate)}
 function back(){generation.current++;pending.current?.abort();setBusy(false);setError(null);setSelectedDate(null);setDetail(null);setPage(0)}
 return <>{busy&&<p role="status">{thai?'กำลังโหลดยอดเรียกเก็บล่วงหน้า…':'Loading upcoming charges…'}</p>}
 {selectedDate&&!detail&&<HeaderBack navigationKey="upcoming-date" type="button" className="secondary-button" aria-label={thai?'กลับไปที่สรุปผู้กู้':'Back to Borrower Summary'} onClick={back}>{thai?'กลับไปที่สรุปผู้กู้':'Back to Borrower Summary'}</HeaderBack>}
 <UpcomingCharges thai={thai} access={commandAccess} borrowerId={id} summary={selectedDate?null:summary} detail={detail} page={page+1} busy={busy} error={error} onDate={openDate} onBack={back} onRefresh={retry} onDetailRefresh={retry} onNext={()=>{if(detail?.nextCursor)void load(selectedDate,detail.nextCursor,page+1)}} onPrevious={page>0?()=>void load(selectedDate,cursors.current[page-1],page-1):undefined}/></>;
}
export function SharedBorrowerDetail({access,id,label,thai,onBack,onSaved,backLabel,focusIgPending=false}:{access:CommandAccess;id:string;label?:string;thai:boolean;onBack:()=>void;onSaved?:(id:string|null)=>void;backLabel?:string;focusIgPending?:boolean}){
 const [history,setHistory]=useState(false),[newLoan,setNewLoan]=useState(false),[loan,setLoan]=useState<string|null>(null),[version,setVersion]=useState(0),[items,setItems]=useState<LoanRow[]>([]),[next,setNext]=useState<string|null>(null),[page,setPage]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(false),generation=useRef(0),cursors=useRef<(string|undefined)[]>([undefined]);
 // R131: Back from a loan or the payment history returns to where the borrower page was.
 const loanReturn=useListReturn(),historyReturn=useListReturn();
 async function load(cursor?:string,index=0){const current=++generation.current,done=beginRequest(),controller=new AbortController();setBusy(true);setError(false);try{const {response,data}=await readCachedJson<any>({...access,origin:import.meta.env.VITE_API_ORIGIN},'/api/borrowers/'+encodeURIComponent(id)+'/loans?limit=25'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{signal:controller.signal,onCached:data=>{if(current===generation.current){if(index===0)cursors.current=[undefined];cursors.current[index]=cursor;setPage(index);setItems(data.items);setNext(data.nextCursor);setBusy(false)}}});if(response.status===401||response.status===403)access.authFailure(response.status);if(!response.ok)throw Error();if(current!==generation.current)return;if(index===0)cursors.current=[undefined];cursors.current[index]=cursor;setPage(index);setItems(data.items);setNext(data.nextCursor)}catch{if(current===generation.current)setError(true)}finally{done();if(current===generation.current)setBusy(false)}}
 // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per borrower id (id is the reset trigger); load is recreated every render and listing it would refetch on every render
 useEffect(()=>{void load();return()=>{generation.current++}},[id]);useContextRefresh(!history&&!newLoan&&!loan,thai?'โหลดสินเชื่อที่เกี่ยวข้อง':'Refresh Related Loans',()=>void load());
 // biome-ignore lint/correctness/useExhaustiveDependencies: live borrower loans subscription; access is rebuilt every render, so access.offline (the signed-in offline repository) is the identity that resubscribes
 useEffect(()=>{if(busy)return;const cursor=cursors.current[page];return subscribeOfflineDataset<any>(access,'/api/borrowers/'+encodeURIComponent(id)+'/loans?limit=25'+(cursor?'&cursor='+encodeURIComponent(cursor):''),data=>{setItems(data.items);setNext(data.nextCursor)},undefined,{hold:true});},[access.offline,id,page,busy]);
 if(loan){const row=items.find(entry=>entry.id===loan);return <LoanRecord access={access} id={loan} thai={thai} preview={row?loanDisplayKey(row):undefined} onBack={()=>{setLoan(null);void load(cursors.current[page],page);loanReturn.restore()}}/>}
 if(newLoan)return <LoanForm access={access} borrowerId={id} borrowerLabel={label??items[0]?.borrowerDisplayName??''} thai={thai} onBack={()=>setNewLoan(false)} onSaved={value=>{replaceBackTransition("borrower-record");setNewLoan(false);setLoan(value)}}/>;
 if(history)return <BorrowerPayments access={access} borrowerId={id} label={label??items[0]?.borrowerDisplayName??(thai?'ผู้กู้':'Borrower')} thai={thai} onBack={()=>{setHistory(false);historyReturn.restore()}}/>;
 return <BorrowerRecord key={id+':'+version} access={access} id={id} displayName={label} thai={thai} onBack={onBack} backLabel={backLabel} focusIgPending={focusIgPending} onNewLoan={()=>setNewLoan(true)} onHistory={()=>{historyReturn.leave(null);setHistory(true)}} onSaved={value=>{onSaved?.(value);if(value){setVersion(old=>old+1);void load()}else onBack()}} related={<><BorrowerUpcoming key={id} access={access} commandAccess={access} id={id} thai={thai}/><LoanRecords thai={thai} page={page+1} items={items} selected={null} busy={busy} loading={busy} error={error?{code:'unavailable'}:null} nextCursor={next} listAsOf="" detailAsOf="" onSelect={value=>pushRecord(()=>{loanReturn.leave(value);setLoan(value)})} onBack={()=>{}} onRefresh={()=>void load(cursors.current[page],page)} onPrevious={page>0?()=>void load(cursors.current[page-1],page-1):undefined} onNext={()=>{if(next)void load(next,page+1)}}/></>}/>;
}
