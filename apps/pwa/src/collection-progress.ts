// R225 B4 (decision 10): the Dashboard's Remaining to Collect figure and its progress line, client-side only. It reads the
// same /api/collection pages the Collection board reads (cached and offline through the board's own key) and takes one row
// per status: every row of a status carries its group's totals (groupRemaining, groupCollected), so one row per status sums
// the board. R225 B5 (owner, Will, 17 December 2026):
//  - remaining (the lead figure) is today's collection work: groupRemaining of Not Paid and Partially Paid only; Overdue and
//    Long overdue are not in it.
//  - collected ("฿X collected today") is groupCollected of every status, money recovered from Overdue and Long overdue
//    included.
//  - dues (today's dues) is remaining plus groupCollected of Not Paid, Partially Paid and Fully Paid (a borrower who pays
//    everything today moves to Fully Paid, so that group keeps today's full payments in the dues).
//  - fraction is collected ÷ dues, not clamped: above 1 when overdue money is recovered (the old collected ÷ (collected +
//    remaining) could never pass 1). recovered is groupCollected of Overdue and Long overdue, exact (the money recovered from
//    overdue today; collected − dues would net it against the remaining). With no dues, fraction is null and
//    recoveryOnly says whether anything was collected (all of it recovered from overdue).
// Exact decimals (no floating point) for the amounts; a missing or null total of a status a figure uses makes that figure
// Unavailable (collected uses every status). The status sets are the named constants below. No imports, so the unit test
// loads it as is.

export type ProgressRow={status:string;groupRemaining?:string|null;groupCollected?:string|null};
export type CollectionPage={items:ProgressRow[];nextCursor?:string|null};
/** remaining/collected/dues/recovered: exact decimal text, or null when unavailable (recovered: Overdue and Long overdue
 * collected today). fraction: collected ÷ dues (may exceed 1), or null when unavailable or when there are no dues. recoveryOnly:
 * no dues but money collected. */
export type CollectionProgress={remaining:string|null;collected:string|null;dues:string|null;fraction:number|null;recovered:string|null;recoveryOnly:boolean;statuses:number};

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

/** One row per status (the first seen), then the sums over each figure's statuses, the fraction and the over-dues part. A
 * figure with none of its statuses on the board is ฿0. */
export function collectionProgress(rows:readonly ProgressRow[]):CollectionProgress{
 const first=new Map<string,ProgressRow>();for(const row of rows)if(!first.has(row.status))first.set(row.status,row);
 const groups=[...first.values()],sum=(statuses:readonly string[]|null,total:(row:ProgressRow)=>string|null|undefined)=>{const included=statuses?groups.filter(row=>statuses.includes(row.status)):groups;return included.length?sumDecimals(included.map(total)):'0'};
 const remaining=sum(REMAINING_STATUSES,row=>row.groupRemaining),collected=sum(null,row=>row.groupCollected),dueCollected=sum(DUE_COLLECTED_STATUSES,row=>row.groupCollected);
 const dues=remaining===null||dueCollected===null?null:sumDecimals([remaining,dueCollected]);
 const recovered=sum(RECOVERED_STATUSES,row=>row.groupCollected),known=collected!==null&&dues!==null,hasDues=known&&positive(dues!);
 return {remaining,collected,dues,fraction:hasDues?fractionOf(collected!,dues!):null,recovered,recoveryOnly:known&&!hasDues&&positive(collected!),statuses:groups.length};
}

/** collected ÷ dues, not clamped above (recovered overdue money takes it past 1), never below 0; null without dues. */
export function fractionOf(collected:string,dues:string):number|null{
 const c=Math.max(0,Number(collected)),d=Number(dues);
 return d>0&&Number.isFinite(d)&&Number.isFinite(c)?c/d:null;
}

/** Reads every page (following nextCursor; at most `limit` pages, then the figure is unavailable rather than partial). */
export async function readCollectionProgress(read:(path:string)=>Promise<CollectionPage>,base='/api/collection?limit=100',limit=50):Promise<CollectionProgress>{
 const rows:ProgressRow[]=[];let cursor:string|null|undefined;
 for(let page=0;page<limit;page++){
  const result=await read(base+(cursor?'&cursor='+encodeURIComponent(cursor):''));rows.push(...(result.items??[]));cursor=result.nextCursor;
  if(!cursor)return collectionProgress(rows);
 }
 return {remaining:null,collected:null,dues:null,fraction:null,recovered:null,recoveryOnly:false,statuses:0};
}
