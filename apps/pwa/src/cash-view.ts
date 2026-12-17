export function yesterdayBangkok(now=new Date()){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);const get=(type:string)=>parts.find(row=>row.type===type)!.value;return new Date(Date.UTC(Number(get('year')),Number(get('month'))-1,Number(get('day')))-86400000).toISOString().slice(0,10)}
/** R102 owner decision: the Statement Date on every opening of the Cash page is the Bangkok business day before today;
 * when that day is not offered, the latest offered day before it, else yesterday (the statement read decides). */
export function openingStatementDate(allowed:readonly string[],now=new Date()){const yesterday=yesterdayBangkok(now);if(!allowed.length||allowed.includes(yesterday))return yesterday;const earlier=allowed.filter(day=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&day<yesterday).sort();return earlier.at(-1)??yesterday}
export function previousDay(day:string){return new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10)}
export function statementTime(timestamp:unknown){return typeof timestamp==='string'&&/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(timestamp)?timestamp.slice(11,16):'—'}
/** R225 B5 (UX-R225-B5-07): the statement sends a transaction type code (the cash statement views' "Transaction Type Code";
 * the read adds REBATE_SETTLEMENT). A row shows its name in the viewer's language; a code written in words ("Loan
 * disbursement") reads the same; any other value shows as sent, and a missing one as Other. Presentation only. */
const CASH_TRANSACTION_LABELS:Record<string,[string,string]>={
 LOAN_PAYMENT:['Payment','รับชำระ'],FIRST_DAY_PAYMENT:['First-day Payment','รับชำระวันแรก'],LOAN_DISBURSEMENT:['Loan Disbursement','จ่ายสินเชื่อ'],
 BUSINESS_EXPENSE:['Business Expense','ค่าใช้จ่ายธุรกิจ'],REFERRAL_REBATE:['Referral Rebate','ค่าแนะนำ'],REBATE_SETTLEMENT:['Rebate Settlement','จ่ายค่าแนะนำ'],
 PARTNER_SETTLEMENT:['Partner Settlement','ชำระให้หุ้นส่วน'],ACCOUNT_TRANSFER:['Account Transfer','โอนระหว่างบัญชี'],CASH_TRANSFER:['Cash Transfer','โอนเงินสด'],
 EXPENSE_REIMBURSEMENT:['Expense Reimbursement','คืนค่าใช้จ่าย'],OPENING_BALANCE:['Opening Balance','ยอดยกมา'],MANUAL_CORRECTION:['Manual Correction','ปรับปรุงยอด'],OTHER:['Other','รายการอื่น']
};
export function cashTransactionLabel(value:unknown,thai:boolean){
 if(typeof value!=='string'||!value.trim())return thai?'รายการอื่น':'Other';
 const code=value.trim().toUpperCase().replace(/[\s-]+/g,'_');
 const label=Object.hasOwn(CASH_TRANSACTION_LABELS,code)?CASH_TRANSACTION_LABELS[code]:null;
 return label?label[thai?1:0]:value;
}
