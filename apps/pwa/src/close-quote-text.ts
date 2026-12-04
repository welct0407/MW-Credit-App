// R209 (V159): the texts of the one closing quote on Close loan: why a loan cannot close (the preview's 422 reason), the
// basis of the amount under the heading, and the late-charge row.
type Text=(en:string,th:string)=>string;
const lang=(thai:boolean):Text=>(en,th)=>thai?th:en;
const GENERIC:[string,string]=['This loan cannot be reviewed for closing. Check the current terms and charge balances.','ไม่สามารถตรวจสอบยอดปิด ตรวจสอบเงื่อนไขและยอดเรียกเก็บปัจจุบัน'];
const REFUSALS:Record<string,[string,string]>={
 defaulted:['A defaulted loan or a loan with a principal loss cannot be closed.','สินเชื่อที่ผิดนัดหรือมีหนี้สูญเงินต้นปิดไม่ได้'],
 closed:['This loan is already closed.','สินเชื่อนี้ปิดแล้ว'],
 type:['This loan type cannot be closed here.','ปิดสินเชื่อประเภทนี้ที่นี่ไม่ได้'],
 date:['The loan starts after today and cannot be closed yet.','สินเชื่อเริ่มหลังวันนี้ ยังปิดไม่ได้'],
 terms:['The loan terms are incomplete. Check the principal, due date and daily payment.','เงื่อนไขสินเชื่อไม่ครบ ตรวจสอบเงินต้น วันครบกำหนด และยอดผ่อนรายวัน'],
 nothing:['Nothing is left to pay on this loan.','สินเชื่อนี้ไม่มียอดคงเหลือ'],
 reconcile:GENERIC,
};
/** The message of a close preview that failed: the reason of a 422 refusal, else the general one. */
export function closeRefusalText(status:number,data:unknown,thai:boolean):string{
 const reason=status===422&&data&&typeof data==='object'?(data as {reason?:unknown}).reason:null;
 const [en,th]=typeof reason==='string'&&Object.hasOwn(REFUSALS,reason)?REFUSALS[reason]:GENERIC;
 return lang(thai)(en,th);
}
/** The basis line under the heading; '' for a preview without one (before V159) or an instalment with no day left. */
export function closeBasisText(basis:unknown,thai:boolean):string{
 const t=lang(thai),kind=basis&&typeof basis==='object'?(basis as {kind?:unknown}).kind:null;
 if(kind==='accrued')return t('Interest accrued to today','ดอกเบี้ยคิดถึงวันนี้');
 if(kind==='billed')return t('Interest billed to date','ดอกเบี้ยที่เรียกเก็บถึงวันนี้');
 if(kind!=='schedule')return '';
 const remaining=(basis as {remaining?:unknown}).remaining;
 if(typeof remaining!=='number'||!Number.isInteger(remaining)||remaining<=0)return '';
 return t(`Includes interest of ${remaining} remaining instalment${remaining===1?'':'s'}`,`รวมดอกเบี้ยงวดที่เหลือ ${remaining} งวด`);
}
/** The late-charge row is shown only for a positive amount. */
export const showLateCharge=(value:unknown)=>typeof value==='string'&&/^\d+(?:\.\d{1,2})?$/.test(value)&&Number(value)>0;
