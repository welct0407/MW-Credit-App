import {useEffect} from 'react';

/**
 * R246 (owner: "the app doesn't capture all my taps, and i had to tap again"): the bottom tabs and the header Back act when the
 * finger lifts, not on the browser's click. A browser makes no click from a tap that stops a coasting page, nor from two
 * thumbs that overlap, so those taps were lost. The lifted finger presses the button itself (button.click()), so the page's
 * handler, the back swipe's bookkeeping (swipe-back.ts) and the last activated control (quiet-focus.ts) see one ordinary
 * click. A mouse, a pen, the keyboard and VoiceOver bring no touch: their click is untouched.
 * UX-R246-02: the control under the finger carries data-pressed from the first touch for as long as lifting there would press
 * it (glass.css). :active is no such sign: a browser may set it late, or keep it after a slide off or a cancelled touchend.
 */
const CONTROLS='.live-bottom-nav button,.topbar .has-back';
/** How far (px) the finger may drift between down and up; it must also lift over the same control. */
const DRIFT=20;
/** How long a click the browser still makes from a handled touch (its touchend could not be cancelled) is that same tap. */
const LEFTOVER_MS=700;
/** A touch that starts on the tab bar or a header button belongs to that control: no back swipe or pull starts there. */
export const onBarControl=(target:EventTarget|null)=>target instanceof Element&&!!target.closest('.live-bottom-nav,.topbar button,.topbar a');
const controlOf=(target:EventTarget|null)=>target instanceof Element?target.closest<HTMLButtonElement>(CONTROLS):null;

export function installBarTaps(){
 const down=new Map<number,{button:HTMLButtonElement;x:number;y:number}>();let leftover=0;
 // Any new press (a finger, a mouse, a pen) starts with a pointerdown, so a genuine next tap is never taken for the leftover.
 const pointer=()=>{leftover=0};
 /** Whether lifting the finger here presses the control it went down on. */
 const over=({button,x,y}:{button:HTMLButtonElement;x:number;y:number},touch:Touch)=>!button.disabled&&Math.hypot(touch.clientX-x,touch.clientY-y)<=DRIFT&&controlOf(document.elementFromPoint(touch.clientX,touch.clientY))===button;
 const lift=(id:number)=>{const from=down.get(id);down.delete(id);from?.button.removeAttribute('data-pressed');return from};
 const start=(event:TouchEvent)=>{
  // Only new fingers are down: an earlier touch whose end was lost (its control left the page) is forgotten.
  if(event.touches.length===event.changedTouches.length)for(const id of Array.from(down.keys()))lift(id);
  for(const touch of Array.from(event.changedTouches)){const button=controlOf(touch.target);if(button&&!button.disabled){down.set(touch.identifier,{button,x:touch.clientX,y:touch.clientY});button.setAttribute('data-pressed','')}}
 };
 const move=(event:TouchEvent)=>{for(const touch of Array.from(event.changedTouches)){const from=down.get(touch.identifier);if(from)from.button.toggleAttribute('data-pressed',over(from,touch))}};
 const cancel=(event:TouchEvent)=>{for(const touch of Array.from(event.changedTouches))lift(touch.identifier)};
 const end=(event:TouchEvent)=>{
  for(const touch of Array.from(event.changedTouches)){
   const from=lift(touch.identifier);if(!from||!over(from,touch))continue;
   const {button}=from;
   // Two fingers on one control are one tap.
   for(const [id,other] of down)if(other.button===button)down.delete(id);
   // Cancelling the touchend cancels the browser's click. While the page scrolls it cannot be cancelled; that click is dropped,
   // whatever is under it by then: the press may have put another page or control there. With another finger still down there is none.
   if(event.cancelable)event.preventDefault();leftover=event.touches.length?0:performance.now()+LEFTOVER_MS;
   // The cancelled touch would also have taken the focus from a field, which closes the phone's keyboard.
   const active=document.activeElement;if(active instanceof HTMLElement&&active!==button)active.blur();
   button.click();
  }
 };
 // A keyboard or VoiceOver click has no pointer (detail 0, no pointer type) and a mouse names itself: neither is the leftover.
 const click=(event:MouseEvent)=>{
  const {pointerType}=event as PointerEvent;if(!leftover||!event.isTrusted||event.detail===0||(pointerType!==undefined&&pointerType!=='touch'))return;
  const own=performance.now()<leftover;leftover=0;if(own){event.preventDefault();event.stopImmediatePropagation()}
 };
 document.addEventListener('pointerdown',pointer,{capture:true,passive:true});
 document.addEventListener('touchstart',start,{capture:true,passive:true});
 document.addEventListener('touchmove',move,{capture:true,passive:true});
 document.addEventListener('touchcancel',cancel,{capture:true,passive:true});
 document.addEventListener('touchend',end,{capture:true,passive:false});
 document.addEventListener('click',click,{capture:true});
 return()=>{
  document.removeEventListener('pointerdown',pointer,{capture:true});document.removeEventListener('touchstart',start,{capture:true});
  document.removeEventListener('touchmove',move,{capture:true});document.removeEventListener('touchcancel',cancel,{capture:true});document.removeEventListener('touchend',end,{capture:true});document.removeEventListener('click',click,{capture:true});
 };
}
export function useBarTaps(){useEffect(installBarTaps,[])}
