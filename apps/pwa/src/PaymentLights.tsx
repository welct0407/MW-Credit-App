import {useEffect,useId,useState} from 'react';
import {Icon} from './Icon';
import {displayDate} from './display-date';
import {readCachedJson,subscribeOfflineDataset} from './read-cache';
import type {CommandAccess} from './SelectedCharges';
import {keepBcgDetails} from './bcg-category';
import {keepClosingAmount} from './closing-amount';
import {keepProposedAccount} from './proposed-account';
import {paymentLightClass,paymentLightDateParts,paymentLightIcon,paymentLightsState,paymentLightWords,type PaymentLightStatus} from './payment-lights';

/** R199 (owner, 3 December 2026; Echo LT-1 to LT-8): the recent payment status lights, one per each of the latest seven
 * eligible charge due dates, oldest first (details.paymentLights of the borrower record). Display only.
 * lights: the field as read (undefined while loading or when the record has none); loading: the read has not answered.
 * level: the heading level (Collection h4 like a label, the Borrower page h3 like "Loan summary"). */
export function PaymentLights({lights,loading=false,thai,level}:{lights:unknown;loading?:boolean;thai:boolean;level:3|4}){
 const t=(en:string,th:string)=>thai?th:en,id=useId(),state=paymentLightsState(lights,loading),Heading=level===3?'h3':'h4';
 const legend:[PaymentLightStatus,string][]=[['on_time',t('On time','ตรงเวลา')],['late',t('Late','ล่าช้า')],['overdue',t('Overdue','ค้างชำระ')]];
 return <section className={'payment-lights-section payment-lights-level-'+level} aria-labelledby={id} aria-busy={state.kind==='loading'||undefined}>
  <Heading id={id} className="payment-lights-heading">{t('Recent Payments','การรับชำระล่าสุด')}</Heading>
  <div className="payment-lights-body">
   {state.kind==='lights'?<>
    <ol className="payment-lights">{state.lights.map(light=>{const [day,month]=paymentLightDateParts(displayDate(light.date,thai)),words=paymentLightWords(light.status,thai);
     return <li key={light.date} title={day+' '+month+', '+words} data-status={light.status}><span className={paymentLightClass(light.status)}><Icon name={paymentLightIcon[light.status]}/></span><span className="payment-light-date"><span>{day}</span> <span>{month}</span></span><span className="visually-hidden">, {words}</span></li>})}</ol>
    <div className="payment-lights-legend" aria-hidden="true">{legend.map(([status,label])=><span key={status}><span className={paymentLightClass(status)}><Icon name={paymentLightIcon[status]}/></span>{label}</span>)}</div>
   </>:state.kind==='empty'?<div className="payment-lights-note">{t('No due dates yet','ยังไม่มีงวดที่ครบกำหนด')}</div>:state.kind==='unavailable'?<div className="payment-lights-note">{t('Unavailable','ไม่มีข้อมูล')}</div>:null}
  </div>
 </section>;
}

/** R199 (Archie): the Collection borrower's record details (outstandingPrincipal, paymentLights; R206 bcgCategory, R208
 * closingAmountToday; R211 proposedPaymentAccount), read only with a command
 * access: the saved answer paints first, then the network answer; the offline dataset keeps it current. details is
 * undefined while loading, null when the record is missing or could not be read (the numbers and lights show Unavailable;
 * the charges and Receive do not depend on it). reload: a new value reads again (the Collection refresh). */
export function useBorrowerRecordDetails(access:CommandAccess|undefined,id:string|undefined,reload=0){
 const [state,setState]=useState<{key:string;details:any|null|undefined}>({key:'',details:undefined});
 const key=access&&id?id:'';
 // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the borrower and the offline scope; access is recreated every render
 useEffect(()=>{
  if(!access||!id){setState({key:'',details:undefined});return}
  const path='/api/borrower-records/'+encodeURIComponent(id),controller=new AbortController();let active=true,shown=false;
  // R206: details answered without bcgCategory keep the category known for this borrower (keepBcgDetails); R208: the same
  // for closingAmountToday (keepClosingAmount); R211: and for proposedPaymentAccount (keepProposedAccount).
  const show=(details:any)=>{if(active){shown=true;setState(current=>{const previous=current.key===id?current.details:undefined;return {key:id,details:details&&typeof details==='object'?keepProposedAccount(keepClosingAmount(keepBcgDetails(details,previous),previous),previous):null}})}};
  setState(current=>current.key===id?current:{key:id,details:undefined});
  const stop=subscribeOfflineDataset<any>(access,path,data=>{if(data?.item)show(data.item.details)});
  readCachedJson<any>(access,path,{signal:controller.signal,onCached:data=>{if(data?.item)show(data.item.details)}}).then(({response,data})=>{if(response.ok&&data?.item)show(data.item.details);else if(active&&!shown)show(null)},()=>{if(active&&!shown)show(null)});
  return()=>{active=false;controller.abort();stop()};
 },[access?.offline,key,reload]);
 return {details:state.key===key?state.details:undefined,loading:!!key&&(state.key!==key||state.details===undefined)};
}
