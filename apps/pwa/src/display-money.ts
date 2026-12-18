const whole=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
/** One app-wide money form: sign before the symbol, whole baht ("-฿1,200"); a value that rounds to zero reads "฿0". */
export const wholeBaht=(value:unknown)=>{if(value==null)return '—';const n=Number(value),text='฿'+whole.format(Math.abs(n));return n<0&&text!=='฿0'?'-'+text:text};
/** R194: an expense line as a cost (positive = cost): a net credit reads "+฿100" in the positive role (not "-฿100"), a cost
 * in the negative role, a value that rounds to ฿0 in the label colour; a missing value keeps "—" and no colour. R225 B2: the
 * colours are role tokens (tokens.css), so dark appearance supplies its own values. */
export const costBaht=(cost:unknown)=>{const text=wholeBaht(cost);return text[0]==='-'?'+'+text.slice(1):text};
export const costTone=(cost:unknown)=>{if(cost==null)return undefined;const text=wholeBaht(cost);return text==='฿0'?'var(--label)':text[0]==='-'?'var(--positive)':'var(--negative)'};
export const sharePercent=(value:unknown)=>value==null?'—':new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2}).format(Number(value));
