import {useEffect,useRef,useState,type RefObject} from 'react';
import {onBarControl} from './bar-taps';

// R225 B3 (UX-APPLE-NAV-02): the drawer and its edge-open gesture are gone; pull-to-refresh is unchanged.
type Options={refreshing?:boolean;scope:string;refreshIdentity?:unknown;refreshButtonRef:RefObject<HTMLButtonElement|null>};
type Gesture={id:number;x:number;y:number;time:number;scope:string;direction:'refresh'|null;button:HTMLButtonElement|null;top:boolean};
const usable=(button:HTMLButtonElement|null)=>!!button&&!button.disabled&&button.isConnected&&button.getClientRects().length>0;
function startContext(target:EventTarget|null,shell:HTMLElement){
 if(!(target instanceof Element)||target.closest('input,textarea,select,[contenteditable="true"],[role="slider"],audio,video,dialog,[aria-modal="true"]')||window.getSelection()?.toString())return null;
 let top=true;
 for(let node:Element|null=target;node;node=node.parentElement){const style=getComputedStyle(node);
  if(node.scrollWidth>node.clientWidth+1&&/auto|scroll/.test(style.overflowX))return null;
  if(node.scrollHeight>node.clientHeight+1&&/auto|scroll/.test(style.overflowY)&&node.scrollTop>1)top=false;
  if(node===shell)break;
 }
 if((document.scrollingElement?.scrollTop??window.scrollY)>1)top=false;
 return {top};
}
/** Dispatches the current visible actions only after a deliberate, single-direction release. */
export function useWorkspaceGestures(workspaceRef:RefObject<HTMLElement|null>,options:Options){
 const latest=useRef(options);latest.current=options;
 const [pull,setPull]=useState<{distance:number;armed:boolean;phase:'pulling'|'refreshing'|'settling'}|null>(null);
 // biome-ignore lint/correctness/useExhaustiveDependencies: drops the pull indicator when the scope changes; options.scope is the reset trigger
 useEffect(()=>{setPull(null)},[options.scope]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: settles the pull indicator on phase changes only; pull is replaced on every touch move and listing it would restart the timer while dragging
 useEffect(()=>{
  if(!pull||pull.phase==='pulling'||options.refreshing)return;
  const timer=setTimeout(()=>setPull(current=>current?.phase==='refreshing'?{...current,distance:0,phase:'settling'}:null),pull.phase==='refreshing'?100:180);
  return()=>clearTimeout(timer);
 },[pull?.phase,options.refreshing]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: re-binds the touch handlers when the scope or refresh identity changes (both are triggers); the handlers read live options through latest
 useEffect(()=>{
  const shell=workspaceRef.current?.closest<HTMLElement>('.live-shell')??workspaceRef.current;if(!shell)return;
  let gesture:Gesture|null=null,suppressUntil=0;
  const cancel=()=>{setPull(current=>current?.phase==='pulling'?{...current,distance:0,phase:'settling'}:current);gesture=null};
  const start=(event:TouchEvent)=>{cancel();if(event.touches.length!==1||onBarControl(event.target)||document.querySelector('dialog[open],[aria-modal="true"]'))return;const context=startContext(event.target,shell);if(!context)return;const touch=event.touches[0],current=latest.current;gesture={id:touch.identifier,x:touch.clientX,y:touch.clientY,time:performance.now(),scope:current.scope,direction:null,button:current.refreshButtonRef.current,top:context.top}};
  const move=(event:TouchEvent)=>{if(!gesture)return;if(event.touches.length!==1||latest.current.scope!==gesture.scope){cancel();return}const touch=Array.from(event.touches).find(t=>t.identifier===gesture!.id);if(!touch){cancel();return}const dx=touch.clientX-gesture.x,dy=touch.clientY-gesture.y;
   if(!gesture.direction){if(Math.max(Math.abs(dx),Math.abs(dy))<12)return;if(dy>0&&dy>Math.abs(dx)*1.5&&gesture.top&&usable(gesture.button))gesture.direction='refresh';else{cancel();return}}
   if(dy<0||Math.abs(dx)>Math.abs(dy)||gesture.button!==latest.current.refreshButtonRef.current||!usable(gesture.button)||document.querySelector('dialog[open],[aria-modal="true"]')){cancel();return}setPull({distance:Math.min(64,Math.max(0,dy/2)),armed:dy>=96,phase:'pulling'});
   if(event.cancelable)event.preventDefault();
  };
  const end=(event:TouchEvent)=>{const current=gesture;gesture=null;setPull(value=>value?.phase==='pulling'?{...value,distance:0,phase:'settling'}:value);if(!current||event.touches.length||!event.changedTouches.length||event.changedTouches[0].identifier!==current.id||current.scope!==latest.current.scope||performance.now()-current.time>1800&&current.direction!=='refresh'||document.querySelector('dialog[open],[aria-modal="true"]'))return;
   // A quick release can travel beyond the last delivered touchmove. Judge
   // the completed gesture at its final point, including reversal/axis guards.
   const touch=event.changedTouches[0],dx=touch.clientX-current.x,dy=touch.clientY-current.y;
   if(current.direction!=='refresh'||dy<96||Math.abs(dx)>dy)return;
   if(current.button===latest.current.refreshButtonRef.current&&usable(current.button)){if(event.cancelable)event.preventDefault();suppressUntil=0;setPull({distance:56,armed:true,phase:'refreshing'});try{navigator.vibrate?.(12)}catch{/* Haptics are optional; unsupported devices still refresh. */}current.button!.click();suppressUntil=performance.now()+400}
  };
  // Only the pull's own leftover click is blocked: a new press ends the block, so a tap right after a pull counts (R246).
  const press=()=>{suppressUntil=0};
  const click=(event:MouseEvent)=>{if(performance.now()<suppressUntil){event.preventDefault();event.stopImmediatePropagation()}};
  const additional=(event:TouchEvent)=>{if(event.touches.length>1)cancel()};
  shell.addEventListener('touchstart',start,{passive:false});shell.addEventListener('touchmove',move,{passive:false});shell.addEventListener('touchend',end,{passive:false});shell.addEventListener('touchcancel',cancel);shell.addEventListener('pointerdown',press,true);shell.addEventListener('click',click,true);document.addEventListener('touchstart',additional,{passive:true});document.addEventListener('visibilitychange',cancel);window.addEventListener('resize',cancel);
  return()=>{cancel();shell.removeEventListener('touchstart',start);shell.removeEventListener('touchmove',move);shell.removeEventListener('touchend',end);shell.removeEventListener('touchcancel',cancel);shell.removeEventListener('pointerdown',press,true);shell.removeEventListener('click',click,true);document.removeEventListener('touchstart',additional);document.removeEventListener('visibilitychange',cancel);window.removeEventListener('resize',cancel)};
 },[workspaceRef,options.scope,options.refreshIdentity]);
 return pull;
}
