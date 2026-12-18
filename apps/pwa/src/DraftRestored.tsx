import {useRef,useState} from 'react';
/** R172 UX-DRAFT-01 (Echo): "Restored unsaved draft · Clear draft", first on the expense form, now shared by every form that
 * restores a saved draft (New loan, charge, management record, account openings). Clear draft deletes the draft and closes
 * the form, so the next open starts from the defaults; a failure keeps the form open with the message. */
export function DraftRestored({thai,busy,discard,onBack,onError}:{thai:boolean;busy?:boolean;discard:()=>Promise<void>;onBack:()=>void;onError:(message:string)=>void}){
 const t=(en:string,th:string)=>thai?th:en;
 return <p className="expense-draft-restored">{t('Restored unsaved draft','กู้คืนร่างที่ยังไม่บันทึก')} · <button type="button" className="text-action" disabled={busy} onClick={()=>void discard().then(onBack).catch(()=>onError(t('Draft could not be cleared.','ล้างร่างไม่ได้')))}>{t('Clear Draft','ล้างร่าง')}</button></p>;
}
/** R225 B10a (owner): Cancel beside a draft form's submit, where the borrower and expense forms have it. Back keeps the draft;
 * Cancel deletes it and leaves (the form's own discard, as Clear Draft does). Disabled while the form is busy; the command is
 * sent from the review step (OperationConfirm), which this form is not, so nothing is in flight or unknown here. The expense
 * form keeps its own text-style Cancel (className; hidden under 900 px) with the same behaviour (R225 B10 L2). */
export function DraftCancel({thai,disabled,discard,onBack,onError,className='secondary-button draft-cancel'}:{thai:boolean;disabled?:boolean;discard:()=>Promise<void>;onBack:()=>void;onError:(message:string)=>void;className?:string}){
 const t=(en:string,th:string)=>thai?th:en;
 // R225 B10 (L1): one cancel at a time, so a double tap runs discard and onBack once; a failure lets it be tried again.
 const running=useRef(false),[busy,setBusy]=useState(false);
 const cancel=()=>{if(running.current)return;running.current=true;setBusy(true);void discard().then(onBack,()=>{running.current=false;setBusy(false);onError(t('Draft could not be cleared.','ล้างร่างไม่ได้'))})};
 return <button type="button" className={className} disabled={disabled||busy} onClick={cancel}>{t('Cancel','ยกเลิก')}</button>;
}
