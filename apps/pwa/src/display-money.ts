const whole=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
/** One app-wide money form: sign before the symbol, whole baht ("-฿1,200"); a value that rounds to zero reads "฿0". */
export const wholeBaht=(value:unknown)=>{if(value==null)return '—';const n=Number(value),text='฿'+whole.format(Math.abs(n));return n<0&&text!=='฿0'?'-'+text:text};
/** R194: an expense line as a cost (positive = cost): a net credit reads "+฿100" in profit green #188038 (not "-฿100"),
 * a cost red #b3261e, a value that rounds to ฿0 #222; a missing value keeps "—" and no colour. */
export const costBaht=(cost:unknown)=>{const text=wholeBaht(cost);return text[0]==='-'?'+'+text.slice(1):text};
export const costTone=(cost:unknown)=>{if(cost==null)return undefined;const text=wholeBaht(cost);return text==='฿0'?'#222':text[0]==='-'?'#188038':'#b3261e'};
export const sharePercent=(value:unknown)=>value==null?'—':new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2}).format(Number(value));
