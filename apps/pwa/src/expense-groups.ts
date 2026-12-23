import {moneySum} from './referrer-text';
/** R241: pure helpers of the Expenses list grouped by payee (unit-tested in tests/unit/expense-groups.test.mjs). */
/** What an expense still owes: the pending amount (a part-settled rebate's rest), else the amount. */
export const owedAmount=(row:any):string=>String(row.pendingAmount??row.amount??0);
/** One payee's rows; name is null for the rows without a payee. total is what they still owe, exact in satang. */
export type ExpenseGroup={key:string;name:string|null;total:string;rows:any[]};
/** The list by payee: a borrower by id, a typed name by its trimmed text whatever the case, and the rows without either last.
 * Most owed first, then by name; the rows keep the list's order (newest first). `nameOf` is the tile's payee name in the
 * viewer's language; a group reads the name of its newest row. */
export function groupByPayee(rows:any[],nameOf:(row:any)=>string|null):ExpenseGroup[]{
 const groups=new Map<string,{key:string;name:string|null;rows:any[]}>();
 for(const row of rows){
  const typed=String(row.payeeName??'').trim(),key=row.payeeBorrowerId?'borrower:'+row.payeeBorrowerId:typed?'name:'+typed.toLowerCase():'';
  const group=groups.get(key);
  if(group)group.rows.push(row);else groups.set(key,{key,name:key?nameOf(row)?.trim()||row.payeeBorrowerId||typed:null,rows:[row]});
 }
 return [...groups.values()].map(group=>({...group,total:moneySum(group.rows.map(owedAmount))}))
  .sort((a,b)=>(a.key?0:1)-(b.key?0:1)||Number(b.total)-Number(a.total)||(a.name??'').localeCompare(b.name??'')||(a.key<b.key?-1:1));
}
