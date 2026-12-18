// R225 B5 CHART-01: the analytics share charts are horizontal bar lists (label, bar, value and share), sorted largest
// first. Import-free so the unit test can load it. A share is the row's part of the whole total and is shown only when
// the total is complete and positive (no unknown or negative rows); the bar length is relative to the largest positive
// row, so the longest bar fills the track. Unknown (null) rows sort last and draw no bar.
export type BarInput={key:string;label:string;value:string|number|null};
export type BarRow={key:string;label:string;value:number|null;share:number|null;length:number};
const amount=(value:string|number|null)=>value===null||value===''||!Number.isFinite(Number(value))?null:Number(value);
export function barShares(items:readonly BarInput[],total:string|number|null|undefined,complete:boolean):BarRow[]{
 const whole=total===undefined?null:amount(total),shared=complete&&whole!==null&&whole>0;
 const rows=items.map((item,index)=>({item,index,value:amount(item.value)}));
 rows.sort((a,b)=>a.value===null&&b.value===null?a.index-b.index:a.value===null?1:b.value===null?-1:b.value-a.value||a.index-b.index);
 const largest=Math.max(0,...rows.map(row=>row.value??0));
 return rows.map(({item,value})=>({key:item.key,label:item.label,value,share:shared&&value!==null?value/(whole as number):null,length:largest>0&&value!==null&&value>0?value/largest:0}));
}
