/** R243 default losses paid back (V174, V175): what the figures and the accounting entries show (pure; unit-tested). */
const GROSS:Record<string,string>={principalWriteOffsMtd:'principalWriteOffsGrossMtd',principalWriteOffs:'principalWriteOffsGross'};
/** Write-offs are shown gross with the losses paid back on their own line, so gross profit - expenses - write-offs + recovered =
 * net profit on screen. The server's principalWriteOffs(Mtd) is net of recoveries; a response from before V175 has no gross and
 * no recovery, and shows as before. */
export function withGrossWriteOffs<T extends Record<string,any>>(source:T):T{
 const shown:Record<string,any>={...source};
 for(const [key,gross] of Object.entries(GROSS))if(source[gross]!==undefined)shown[key]=source[gross];
 return shown as T;
}
/** A "Loss recovered" line is shown only above 0. */
export const recoveryHidden=(key:string,source:Record<string,any>)=>['principalRecoveriesMtd','principalRecoveries','defaultRecovered'].includes(key)&&!(Number(source[key])>0);
/** Whether a default loss was posted, which the loan record says even when all of it was paid back; a read from before V174
 * carries only the amount. */
export const hasDefaultLoss=(item:Record<string,any>|null|undefined)=>item?.hasDefaultLoss??Number(item?.defaultLoss??0)>0;
/** The label and positive amount of a default-accounting entry (entryKind from the server), or null for an ordinary charge or
 * repayment. */
export function lossEntry(row:{entryKind?:string|null;principal?:string|null},thai:boolean):{label:string;amount:string|null}|null{
 if(row.entryKind!=='loss'&&row.entryKind!=='recovery')return null;
 return {label:row.entryKind==='recovery'?(thai?'หนี้สูญได้รับคืน':'Loss recovered'):(thai?'หนี้สูญเงินต้น':'Principal loss'),amount:row.principal==null?null:row.principal.replace(/^-/,'')};
}
