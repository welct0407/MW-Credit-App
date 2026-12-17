// R225 B4 (decision 10): the Dashboard's Remaining to Collect figure and its progress line, client-side only. It reads the
// same /api/collection pages the Collection board reads (cached and offline through the board's own key) and takes one row
// per status: every row of a status carries its group's totals (groupRemaining, groupCollected), so one row per status sums
// the board. Exact decimals (no floating point) for the amounts; a missing or null group total makes the figure Unavailable.
// The line is collected ÷ (collected + remaining). Collected is cash received today (R097) and can include paying forward,
// so collected + remaining is not the amount due and is never shown as "of ฿X". No imports, so the unit test loads it as is.

export type ProgressRow={status:string;groupRemaining?:string|null;groupCollected?:string|null};
export type CollectionPage={items:ProgressRow[];nextCursor?:string|null};
/** remaining/collected: exact decimal text, or null when unavailable. fraction: 0..1, or null when there is nothing to show
 * (an unavailable total, or nothing collected and nothing remaining). */
export type CollectionProgress={remaining:string|null;collected:string|null;fraction:number|null;statuses:number};

const DECIMAL=/^-?\d+(?:\.\d+)?$/;
/** Exact sum of API decimal strings; null when any value is missing or not a decimal. */
export function sumDecimals(values:readonly(string|null|undefined)[]):string|null{
 if(values.some(value=>typeof value!=='string'||!DECIMAL.test(value)))return null;
 const texts=values as string[],scale=Math.max(0,...texts.map(value=>(value.split('.')[1]??'').length));
 const units=(value:string)=>{const [whole,fraction='']=value.replace('-','').split('.'),amount=BigInt(whole+fraction.padEnd(scale,'0'));return value.startsWith('-')?-amount:amount};
 const total=texts.reduce((sum,value)=>sum+units(value),0n),digits=(total<0n?-total:total).toString().padStart(scale+1,'0');
 return (total<0n?'-':'')+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits);
}

/** One row per status (the first seen), then the sums and the line. */
export function collectionProgress(rows:readonly ProgressRow[]):CollectionProgress{
 const first=new Map<string,ProgressRow>();for(const row of rows)if(!first.has(row.status))first.set(row.status,row);
 const groups=[...first.values()],remaining=groups.length?sumDecimals(groups.map(row=>row.groupRemaining)):'0',collected=groups.length?sumDecimals(groups.map(row=>row.groupCollected)):'0';
 return {remaining,collected,fraction:remaining===null||collected===null?null:fractionOf(collected,remaining),statuses:groups.length};
}

/** collected ÷ (collected + remaining), clamped to 0..1; null when the total is zero (an empty line, never NaN). */
export function fractionOf(collected:string,remaining:string):number|null{
 const c=Math.max(0,Number(collected)),r=Math.max(0,Number(remaining)),total=c+r;
 return total>0&&Number.isFinite(total)?Math.min(1,c/total):null;
}

/** Reads every page (following nextCursor; at most `limit` pages, then the figure is unavailable rather than partial). */
export async function readCollectionProgress(read:(path:string)=>Promise<CollectionPage>,base='/api/collection?limit=100',limit=50):Promise<CollectionProgress>{
 const rows:ProgressRow[]=[];let cursor:string|null|undefined;
 for(let page=0;page<limit;page++){
  const result=await read(base+(cursor?'&cursor='+encodeURIComponent(cursor):''));rows.push(...(result.items??[]));cursor=result.nextCursor;
  if(!cursor)return collectionProgress(rows);
 }
 return {remaining:null,collected:null,fraction:null,statuses:0};
}
