export type DraftFailure='limit'|'authorization'|'storage';
export function draftFailure(error:unknown):DraftFailure{const message=error instanceof Error?error.message:'';return message==='Offline draft limit reached'?'limit':message==='Offline owner lease expired'||message==='Offline owner scope revoked'?'authorization':'storage';}
/** Server-supplied defaults alone are not an unsent user draft. */
export function loanDraftEnabled(edited:boolean,busy:boolean,unknown:boolean,pending:boolean){return edited&&!busy&&!unknown&&!pending;}
/** R221: the form message when the owner repository refuses a sixth draft (owner-offline.ts draftLimit); it names where to remove one. */
export function draftLimitMessage(thai:boolean,thing:{en:string;th:string}={en:'this draft',th:'ร่างนี้'}){
 return thai?`มีร่างที่บันทึกไว้ห้ารายการ ลบหนึ่งรายการที่ รายการที่บันทึก › ร่างที่บันทึกไว้ เพื่อเก็บ${thing.th}บนอุปกรณ์`:`Five drafts are saved. Remove one under Saved changes › Saved drafts to keep ${thing.en} on this device.`;
}
const draftTypes:Record<string,[string,string]>={borrower:['Borrower','ผู้กู้'],loan:['Loan','สินเชื่อ'],charge:['Charge','ยอดเรียกเก็บ'],expense:['Expense','ค่าใช้จ่าย'],payment:['Payment','รับชำระ'],management:['Account','บัญชี'],preference:['Preference','การตั้งค่า'],referrer:['Referrer','ผู้แนะนำ']};
/** The draft's domain; a receiving (payment) draft saved before R221 has none and is recognized by its selection rows. */
export function draftDomain(value:any):string|undefined{return typeof value?.domain==='string'?value.domain:Array.isArray(value?.selectionRows)||typeof value?.formVersion==='number'||typeof value?.borrowerId==='string'&&typeof value?.allocationMethod==='string'?'payment':undefined}
export type SavedDraftRow={key:string;label:string;type:string;savedAt:number;tied:boolean};
/** R222 Saved drafts list: newest first (key order on a tie). key is the repository id without the `draft:` prefix; tied marks a
 * draft kept with a saved change waiting to sync (pendingDraftKeys: offline-sync savedChangeDraftKey of each pending row). */
export function savedDraftRows(drafts:readonly {key:string;savedAt:number;value?:any}[],pendingDraftKeys:Iterable<string|null|undefined>,thai:boolean):SavedDraftRow[]{
 const tied=new Set(pendingDraftKeys);
 return [...drafts].sort((a,b)=>b.savedAt-a.savedAt||a.key.localeCompare(b.key)).map(row=>{
  const key=row.key.startsWith('draft:')?row.key.slice('draft:'.length):row.key,names=draftTypes[draftDomain(row.value)??''];
  const english=names?names[0]+' draft':'Draft',thaiType=names?'ร่าง'+names[1]:'ร่าง',type=thai?thaiType:english,stored=typeof row.value?.label==='string'?row.value.label.trim():'';
  // A form's default label ("Expense draft", in either language) is the type itself, shown once (UX-DRAFTS-02).
  const label=!stored||stored===english||stored===thaiType?type:row.value.label;
  return {key,label,type,savedAt:row.savedAt,tied:tied.has(key)};
 });
}
