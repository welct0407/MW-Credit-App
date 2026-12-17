import {useId,useLayoutEffect,useRef} from 'react';
import {focusQuietly,markQuiet} from './quiet-focus';
/**
 * R225 B6 (UX-R225-B6-20): an iOS action sheet that confirms a destructive action, such as Sign Out. A modal dialog (focus
 * trap, inert page, no back swipe: swipe-back.ts sees the open dialog); under 768 px it rises from the bottom as two groups
 * (the question with the red action, then Cancel), from 768 px it is a centred alert. Cancel has the focus at first, so
 * Enter or Space never signs out by accident; Escape and a tap outside the groups cancel. Focus returns to the opener.
 */
export function ActionSheet({message,action,cancel,onAction,onCancel}:{message:string;action:string;cancel:string;onAction:()=>void;onCancel:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),cancelButton=useRef<HTMLButtonElement>(null),messageId=useId();
 const latest=useRef(onCancel);latest.current=onCancel;
 // Two presses in one task (before the sheet unmounts) act once, as a real double tap does.
 const acted=useRef(false);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node)return;
  const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
  try{node.showModal()}catch{node.setAttribute('open','')}
  cancelButton.current?.focus({preventScroll:true});
  const cancelEvent=(event:Event)=>{event.preventDefault();latest.current()};
  node.addEventListener('cancel',cancelEvent);
  return()=>{node.removeEventListener('cancel',cancelEvent);if(node.open){/* UX-R225-B6-05b: close() refocuses the opener itself; after a tap, no ring. */markQuiet(opener);node.close()}
   requestAnimationFrame(()=>{if(opener?.isConnected&&!opener.closest('[inert]')&&(document.activeElement===document.body||!document.activeElement||document.activeElement===opener))focusQuietly(opener)})};
 },[]);
 // A press on the dialog itself (the dimmed area or the gap between the groups, never a control) cancels.
 // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard's way out is Escape (the dialog's cancel event) or the Cancel button
 return <dialog ref={dialog} className="action-sheet" aria-describedby={messageId} aria-label={action} onClick={event=>{if(event.target===event.currentTarget)latest.current()}}>
  <div className="action-sheet-group"><p id={messageId} className="action-sheet-message">{message}</p><button type="button" className="action-sheet-button action-sheet-destructive" onClick={()=>{if(acted.current)return;acted.current=true;onAction()}}>{action}</button></div>
  <div className="action-sheet-group"><button ref={cancelButton} type="button" className="action-sheet-button action-sheet-cancel" onClick={()=>latest.current()}>{cancel}</button></div>
 </dialog>;
}
