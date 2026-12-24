// R243 default losses paid back (V174, V175): what the accounting entries and the loan record show (pure; unit-tested).
// R245 (owner): the Dashboard, Cash and Analytics write-offs are the server's figure, net of the losses paid back, with no line
// of their own for those, so gross profit - expenses - write-offs = net profit on screen.
/** The loan record's "Loss recovered" line is shown only above 0. */
export const recoveryHidden=(key:string,source:Record<string,any>)=>key==='defaultRecovered'&&!(Number(source[key])>0);
/** Whether a default loss was posted, which the loan record says even when all of it was paid back; a read from before V174
 * carries only the amount. */
export const hasDefaultLoss=(item:Record<string,any>|null|undefined)=>item?.hasDefaultLoss??Number(item?.defaultLoss??0)>0;
/** The label and positive amount of a default-accounting entry (entryKind from the server), or null for an ordinary charge or
 * repayment. */
export function lossEntry(row:{entryKind?:string|null;principal?:string|null},thai:boolean):{label:string;amount:string|null}|null{
 if(row.entryKind!=='loss'&&row.entryKind!=='recovery')return null;
 return {label:row.entryKind==='recovery'?(thai?'หนี้สูญได้รับคืน':'Loss recovered'):(thai?'หนี้สูญเงินต้น':'Principal loss'),amount:row.principal==null?null:row.principal.replace(/^-/,'')};
}
