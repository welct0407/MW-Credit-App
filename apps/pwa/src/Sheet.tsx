import type React from 'react';
import {useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {republishHeaderBack} from './HeaderBack';
// R225 B4 (decision 8, UX-APPLE-FEEDBACK-02): a modal sheet. showModal() gives the focus trap, the inert page behind and
// Escape; Escape (the dialog's cancel event) is never a dismiss of its own: it presses the sheet's Cancel control
// ([data-sheet-cancel]) when that is shown and enabled, so the same leave, draft and disabled guards run. No backdrop or swipe
// dismiss. Under 768 px it is a bottom sheet, from 768 px a centred form sheet (live-style.css). Focus returns to the
// control that opened it.
// A window widened to 1051 px or more while the sheet is open (an iPad split view, a desktop window) shows the same dialog
// without the modal, in the page as the pane is, so the sidebar and header work again; narrowed, it is modal again. The
// content stays mounted throughout: its state (and an in-flight command) is never reset by a resize.
const WIDE='(min-width: 1051px)';
const subscribeWide=(change:()=>void)=>{const query=window.matchMedia(WIDE);query.addEventListener('change',change);return()=>query.removeEventListener('change',change)};
const wideNow=()=>window.matchMedia(WIDE).matches;
export function Sheet({label,className,children}:{label:string;className?:string;children:React.ReactNode}){
 const dialog=useRef<HTMLDialogElement>(null),wide=useSyncExternalStore(subscribeWide,wideNow,()=>false);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node)return;
  const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const cancel=(event:Event)=>{event.preventDefault();const control=node.querySelector<HTMLButtonElement>('[data-sheet-cancel]');if(control&&!control.disabled)control.click()};
  node.addEventListener('cancel',cancel);
  return()=>{node.removeEventListener('cancel',cancel);if(node.open)node.close();republishHeaderBack();
   // After the sheet's own Done or Cancel, focus goes back to what opened it, when that is still on the page.
   requestAnimationFrame(()=>{if(opener?.isConnected&&!opener.closest('[inert]')&&(document.activeElement===document.body||!document.activeElement))opener.focus({preventScroll:true})})};
 },[]);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node)return;
  let modal=false;try{modal=node.matches(':modal')}catch{/* No :modal: treat as not modal and show it again. */}
  if(node.open&&modal!==wide)return;
  if(node.open)node.close();
  try{if(wide)node.show();else node.showModal()}catch{node.setAttribute('open','')}
  // The Back entry inside registered while the dialog was still closed (hidden): publish it now that it shows.
  republishHeaderBack();
 },[wide]);
 return <dialog ref={dialog} className={'sheet'+(className?' '+className:'')} aria-label={label}>{children}</dialog>;
}
