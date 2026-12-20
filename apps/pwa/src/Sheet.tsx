import type React from 'react';
import {focusQuietly,markQuiet} from './quiet-focus';
import {runSheetExit} from './sheet-exit';
import {useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {republishHeaderBack} from './HeaderBack';
// R225 B4 (decision 8, UX-APPLE-FEEDBACK-02): a modal sheet. showModal() gives the focus trap, the inert page behind and
// Escape; Escape (the dialog's cancel event) is never a dismiss of its own: it presses the sheet's Cancel control
// ([data-sheet-cancel]), or its dismiss control ([data-sheet-dismiss], R228 B4) when it has one, when that is shown and
// enabled, so the same leave, draft and disabled guards run. No backdrop dismiss.
// Under 768 px it is a bottom sheet (with a grabber), from 768 px a centred form sheet (live-style.css). Focus returns to the
// control that opened it.
// R225 B5 (owner, Will): swipe down to dismiss, iOS-style, on the modal sheet only (useSheetDismiss below); the page's back
// swipe stays blocked while it is open (modalOpen() in swipe-back.ts).
// A window widened to 1051 px or more while the sheet is open (an iPad split view, a desktop window) shows the same dialog
// without the modal, in the page as the pane is, so the sidebar and header work again; narrowed, it is modal again. The
// content stays mounted throughout: its state (and an in-flight command) is never reset by a resize.
const WIDE='(min-width: 1051px)';
const subscribeWide=(change:()=>void)=>{const query=window.matchMedia(WIDE);query.addEventListener('change',change);return()=>query.removeEventListener('change',change)};
const wideNow=()=>window.matchMedia(WIDE).matches;
/** Touches that belong to a control or to a sideways or inner scroll are never taken by the dismiss gesture. */
function claimed(target:EventTarget|null,sheet:HTMLElement){
 if(!(target instanceof Element))return true;
 // R228 B4: a dialog opened over the sheet (the discard question) keeps its own touches.
 if(target.closest('dialog')!==sheet)return true;
 for(let node:Element|null=target;node&&node!==sheet;node=node.parentElement){
  if(node.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],audio,video'))return true;
  const style=getComputedStyle(node);
  if(node.scrollWidth>node.clientWidth+1&&/^(auto|scroll)$/.test(style.overflowX))return true;
  if(node.scrollTop>0&&/^(auto|scroll)$/.test(style.overflowY))return true;
 }
 return false;
}
/** R225 B5 (owner, Will): swipe down to dismiss the modal sheet. One finger; it starts on the grabber or the bar, or anywhere in
 * the body while the sheet is scrolled to the top, and locks only when the move is clearly down (dy > 10 and dy > 1.5·|dx|), so
 * sideways and scrolling gestures, fields, sliders and selects keep theirs. The sheet follows the finger (the translate
 * property, so the opening animation's transform is untouched). A release at 35% of the sheet's height, or faster than
 * 0.5 px/ms after 60 px, presses the sheet's Cancel control ([data-sheet-cancel]) exactly as Escape does, so the leave, draft,
 * busy and disabled guards run unchanged; when that control is missing or disabled (a payment being sent), or a guard keeps
 * the sheet open (its confirm answered No), the sheet springs back to rest. Reduced motion: no animation. */
/** R228 B4: the control Escape and swipe-down press: the sheet's dismiss control ([data-sheet-dismiss]) when the content has
 * one, so a Cancel that deletes a draft can sit beside a dismiss that keeps it, else its Cancel ([data-sheet-cancel]). */
function dismissControl(node:HTMLElement){return node.querySelector<HTMLButtonElement>('[data-sheet-dismiss]')??node.querySelector<HTMLButtonElement>('[data-sheet-cancel]')}
function useSheetDismiss(dialog:React.RefObject<HTMLDialogElement|null>,wide:boolean){
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node||wide)return;
  type Drag={id:number;x:number;y:number;dy:number;locked:boolean;lastY:number;lastTime:number;velocity:number};
  let drag:Drag|null=null,settle=0;
  const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  const place=(dy:number,animate:boolean)=>{window.clearTimeout(settle);node.style.transition=animate&&!still()?'translate 260ms cubic-bezier(.2, .8, .2, 1)':'';node.style.translate=dy>0?'0 '+dy+'px':'';
   if(animate&&!still())settle=window.setTimeout(()=>{node.style.transition=''},280)};
  const rest=()=>place(0,true);
  const start=(event:TouchEvent)=>{
   const touch=event.touches[0];drag=null;
   let modal=false;try{modal=node.matches(':modal')}catch{modal=false}
   if(event.touches.length!==1||!touch||!modal||claimed(event.target,node))return;
   const top=event.target instanceof Element&&!!event.target.closest('.sheet-grabber,.sheet-bar');
   if(!top&&node.scrollTop>0)return;
   drag={id:touch.identifier,x:touch.clientX,y:touch.clientY,dy:0,locked:false,lastY:touch.clientY,lastTime:performance.now(),velocity:0};
  };
  const move=(event:TouchEvent)=>{
   const current=drag,touch=current&&Array.from(event.touches).find(point=>point.identifier===current.id);
   if(!current||!touch)return;if(event.touches.length!==1){drag=null;if(current.locked)rest();return}
   const dx=touch.clientX-current.x,dy=touch.clientY-current.y;
   if(!current.locked){
    if(dy>10&&dy>1.5*Math.abs(dx))current.locked=true;
    else{if(Math.abs(dx)>10||dy<-10)drag=null;
     // Still deciding: a move that is heading down would only rubber-band a sheet at its top, so it is held back (sideways
     // and upward moves keep their default).
     else if(dy>0&&dy>1.5*Math.abs(dx)&&event.cancelable)event.preventDefault();
     return}
   }
   if(event.cancelable)event.preventDefault();
   const now=performance.now();if(now>current.lastTime)current.velocity=(touch.clientY-current.lastY)/(now-current.lastTime);
   current.lastY=touch.clientY;current.lastTime=now;current.dy=Math.max(0,dy);place(current.dy,false);
  };
  const end=(event:TouchEvent)=>{
   const current=drag;drag=null;if(!current?.locked)return;
   if(event.type==='touchcancel'){rest();return}
   const commit=current.dy>=node.getBoundingClientRect().height*.35||current.velocity>0.5&&current.dy>=60;
   const control=dismissControl(node);
   if(!commit||!control||control.disabled){rest();return}
   control.click();
   // A guard that kept the sheet (or a Back that only changed the step) leaves it open: back to rest.
   queueMicrotask(()=>{if(node.isConnected&&node.open)rest()});
  };
  node.addEventListener('touchstart',start,{passive:true});node.addEventListener('touchmove',move,{passive:false});
  node.addEventListener('touchend',end);node.addEventListener('touchcancel',end);
  return()=>{window.clearTimeout(settle);node.removeEventListener('touchstart',start);node.removeEventListener('touchmove',move);node.removeEventListener('touchend',end);node.removeEventListener('touchcancel',end);node.style.translate='';node.style.transition=''};
 },[dialog,wide]);
}
export function Sheet({label,className,children}:{label:string;className?:string;children:React.ReactNode}){
 const dialog=useRef<HTMLDialogElement>(null),wide=useSyncExternalStore(subscribeWide,wideNow,()=>false);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node)return;
  const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const cancel=(event:Event)=>{event.preventDefault();const control=dismissControl(node);if(control&&!control.disabled)control.click()};
  node.addEventListener('cancel',cancel);
  // R225 B6 (UX-R225-B6-04): it slides down as it goes (sheet-exit.ts).
  return()=>{node.removeEventListener('cancel',cancel);if(node.open){runSheetExit(node);/* UX-R225-B6-05b: close() refocuses the opener itself; after a tap, no ring. */markQuiet(opener);node.close()}republishHeaderBack();
   // After the sheet's own Done or Cancel, focus goes back to what opened it, when that is still on the page.
   requestAnimationFrame(()=>{if(opener?.isConnected&&!opener.closest('[inert]')&&(document.activeElement===document.body||!document.activeElement||document.activeElement===opener))focusQuietly(opener)})};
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
 useSheetDismiss(dialog,wide);
 return <dialog ref={dialog} className={'sheet'+(className?' '+className:'')} aria-label={label}><div className="sheet-grabber" aria-hidden="true"/>{children}</dialog>;
}
