// R225 B4 (decision 10): the Dashboard's Remaining to Collect figure and its progress line, client-side only. It reads the
// same /api/collection pages the Collection board reads (cached and offline through the board's own key) and takes one row
// per status: every row of a status carries its group's totals (groupRemaining, groupCollected), so one row per status sums
// the board. R225 B5 (owner, Will, 17 December 2026) and R227 B1 (owner, 20 December 2026; Archie's spec: the card shows
// today's dues progress only, recovery apart):
//  - remaining ("Left to collect") is today's collection work: groupRemaining of Not Paid and Partially Paid only; Overdue
//    and Long overdue are not in it.
//  - dueCollected ("Collected") is groupCollected of Not Paid, Partially Paid and Fully Paid: the money collected against
//    today's dues (a borrower who pays everything today moves to Fully Paid, so that group keeps today's full payments).
//  - dues (today's dues) is remaining plus dueCollected.
//  - fraction is dueCollected ÷ dues, clamped to 0..1; null without dues. Recovery never changes it.
//  - recovered is groupCollected of Overdue and Long overdue, exact: the money recovered from overdue today, shown on its own
//    row. The board's all-status collected total is not on the card (Received › Total stays the one total-cash figure).
// Exact decimals (no floating point) for the amounts; a missing or null total of a status a figure uses makes that figure
// Unavailable (and dues and the fraction with it, for remaining and dueCollected). The status sets are the named constants
// below. No imports, so the unit test loads it as is.

export type ProgressRow={status:string;groupRemaining?:string|null;groupCollected?:string|null};
export type CollectionPage={items:ProgressRow[];nextCursor?:string|null};
/** remaining/dueCollected/dues/recovered: exact decimal text, or null when unavailable (recovered: Overdue and Long overdue
 * collected today). fraction: dueCollected ÷ dues clamped to 0..1, or null when unavailable or when there are no dues. */
export type CollectionProgress={remaining:string|null;dueCollected:string|null;dues:string|null;fraction:number|null;recovered:string|null;statuses:number};

/** The statuses whose groupRemaining is Remaining to Collect Today. */
export const REMAINING_STATUSES:readonly string[]=['not_paid','partially_paid'];
/** The statuses whose groupCollected counts toward today's dues (with the remaining amount). */
export const DUE_COLLECTED_STATUSES:readonly string[]=['not_paid','partially_paid','fully_paid'];
/** The statuses whose groupCollected is money recovered from overdue. */
export const RECOVERED_STATUSES:readonly string[]=['overdue','long_overdue'];

const DECIMAL=/^-?\d+(?:\.\d+)?$/;
/** Exact sum of API decimal strings; null when any value is missing or not a decimal. */
export function sumDecimals(values:readonly(string|null|undefined)[]):string|null{
 if(values.some(value=>typeof value!=='string'||!DECIMAL.test(value)))return null;
 const texts=values as string[],scale=Math.max(0,...texts.map(value=>(value.split('.')[1]??'').length));
 const units=(value:string)=>{const [whole,fraction='']=value.replace('-','').split('.'),amount=BigInt(whole+fraction.padEnd(scale,'0'));return value.startsWith('-')?-amount:amount};
 const total=texts.reduce((sum,value)=>sum+units(value),0n),digits=(total<0n?-total:total).toString().padStart(scale+1,'0');
 return (total<0n?'-':'')+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits);
}
const positive=(value:string)=>!value.startsWith('-')&&/[1-9]/.test(value);

/** One row per status (the first seen), then the sums over each figure's statuses, the fraction and the recovered amount. A
 * figure with none of its statuses on the board is ฿0. */
export function collectionProgress(rows:readonly ProgressRow[]):CollectionProgress{
 const first=new Map<string,ProgressRow>();for(const row of rows)if(!first.has(row.status))first.set(row.status,row);
 const groups=[...first.values()],sum=(statuses:readonly string[],total:(row:ProgressRow)=>string|null|undefined)=>{const included=groups.filter(row=>statuses.includes(row.status));return included.length?sumDecimals(included.map(total)):'0'};
 const remaining=sum(REMAINING_STATUSES,row=>row.groupRemaining),dueCollected=sum(DUE_COLLECTED_STATUSES,row=>row.groupCollected);
 const dues=remaining===null||dueCollected===null?null:sumDecimals([remaining,dueCollected]);
 const recovered=sum(RECOVERED_STATUSES,row=>row.groupCollected);
 return {remaining,dueCollected,dues,fraction:dues!==null&&dueCollected!==null&&positive(dues)?fractionOf(dueCollected,dues):null,recovered,statuses:groups.length};
}

/** collected ÷ dues, clamped to 0..1; null without dues. */
export function fractionOf(collected:string,dues:string):number|null{
 const c=Number(collected),d=Number(dues);
 return d>0&&Number.isFinite(d)&&Number.isFinite(c)?Math.min(1,Math.max(0,c/d)):null;
}

/** Reads every page (following nextCursor; at most `limit` pages, then the figure is unavailable rather than partial). */
export async function readCollectionProgress(read:(path:string)=>Promise<CollectionPage>,base='/api/collection?limit=100',limit=50):Promise<CollectionProgress>{
 const rows:ProgressRow[]=[];let cursor:string|null|undefined;
 for(let page=0;page<limit;page++){
  const result=await read(base+(cursor?'&cursor='+encodeURIComponent(cursor):''));rows.push(...(result.items??[]));cursor=result.nextCursor;
  if(!cursor)return collectionProgress(rows);
 }
 return {remaining:null,dueCollected:null,dues:null,fraction:null,recovered:null,statuses:0};
}
