import {useRef,useState} from 'react';
import {ActionSheet} from './ActionSheet';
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
 * form keeps its own text-style Cancel (className; hidden under 900 px) with the same behaviour (R225 B10 L2).
 * R228 B4 (UX-R228-B4-04, orchestrator): with `confirm` (a form with input or a restored draft: Close Loan, payment correction,
 * rollover and Charge pass their first-input flag) Cancel first asks Discard Draft or Keep Draft (DiscardDraftConfirm);
 * without it (an untouched form, or a form that does not pass it) Cancel deletes and leaves at once, as before. */
export function DraftCancel({thai,disabled,confirm,discard,onBack,onError,className='secondary-button draft-cancel'}:{thai:boolean;disabled?:boolean;confirm?:boolean;discard:()=>Promise<void>;onBack:()=>void;onError:(message:string)=>void;className?:string}){
 const t=(en:string,th:string)=>thai?th:en;
 // R225 B10 (L1): one cancel at a time, so a double tap runs discard and onBack once; a failure lets it be tried again.
 const running=useRef(false),[busy,setBusy]=useState(false),[asking,setAsking]=useState(false);
 const cancel=()=>{if(running.current)return;running.current=true;setBusy(true);void discard().then(onBack,()=>{running.current=false;setBusy(false);onError(t('Draft could not be cleared.','ล้างร่างไม่ได้'))})};
 return <><button type="button" className={className} disabled={disabled||busy} onClick={()=>{if(confirm){if(!running.current)setAsking(true)}else cancel()}}>{t('Cancel','ยกเลิก')}</button>
  {asking&&<DiscardDraftConfirm thai={thai} onClose={()=>setAsking(false)} onKeep={onBack} onDiscard={cancel}/>}</>;
}
/** R228 B4 (UX-R228-B4-04, orchestrator): the two-choice question behind a draft form's Cancel, in the app's action sheet
 * (ActionSheet: a modal dialog, Cancel focused first, Escape or a tap outside returns to the form). Keep Draft leaves and keeps
 * the draft; Discard Draft (red) deletes it and leaves. The sheet closes before either runs. */
export function DiscardDraftConfirm({thai,onClose,onKeep,onDiscard}:{thai:boolean;onClose:()=>void;onKeep:()=>void;onDiscard:()=>void}){
 const t=(en:string,th:string)=>thai?th:en;
 return <ActionSheet label={t('Unsaved draft','ร่างที่ยังไม่บันทึก')} message={t('Keep this draft to finish later, or discard it?','เก็บร่างนี้ไว้ทำต่อภายหลัง หรือทิ้งร่าง')} cancel={t('Cancel','ยกเลิก')} onCancel={onClose}
  actions={[{label:t('Keep Draft','เก็บร่างไว้'),onSelect:onKeep},{label:t('Discard Draft','ทิ้งร่าง'),destructive:true,onSelect:onDiscard}]}/>;
}
