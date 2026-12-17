import {Icon} from './Icon';
import {HeaderBack} from './HeaderBack';
import {useState} from 'react';
import {PaymentGroups,type PaymentTree} from './PaymentGroups';
import {useContextRefresh} from './context-refresh';
import {PaymentRecord} from './PaymentRecord';
import type {CommandAccess} from './SelectedCharges';
import {useListReturn} from './list-return';
export function BorrowerPayments({access,borrowerId,label,thai,onBack}:{access:CommandAccess;borrowerId:string;label:string;thai:boolean;onBack:()=>void}){
 const [selected,setSelected]=useState<string|null>(null),[epoch,setEpoch]=useState(0),[tree,setTree]=useState<PaymentTree>(()=>({[JSON.stringify([borrowerId,'months'])]:{open:true,items:[],next:null,page:0,cursors:[undefined],busy:false,error:false}}));
 const paymentReturn=useListReturn();// R131: Back from a payment returns to its row in the history
 useContextRefresh(!selected,thai?'รีเฟรชประวัติรับชำระ':'Refresh Payment History',()=>setEpoch(value=>value+1));
 if(selected)return <PaymentRecord access={access} id={selected} thai={thai} onBack={()=>{setSelected(null);setEpoch(value=>value+1);paymentReturn.restore()}}/>;
 return <section className="borrower-payment-history payment-directory" aria-label={thai?'ประวัติรับชำระ':'Payment History'}><div className="related-loans-heading root-record-heading"><HeaderBack navigationKey="borrower-payments" barTitle={thai?'ประวัติรับชำระ':'Payment History'} className="icon-action" aria-label={thai?'กลับไปที่สรุปผู้กู้':'Back to Borrower Summary'} onClick={onBack}><Icon name="back"/></HeaderBack><h2>{label}</h2></div><PaymentGroups hideBorrowerHeading access={access} query="" items={[{borrowerId,borrowerDisplayName:label}]} epoch={epoch} tree={tree} setTree={setTree} onOpen={value=>{paymentReturn.leave(value);setSelected(value)}} thai={thai}/></section>;
}
