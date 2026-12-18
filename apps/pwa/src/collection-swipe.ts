import {useEffect,type RefObject} from 'react';

/** R225 B9 swipe pilot (owner, Will: item 6). The one switch: false removes the gesture and its revealed button, and the
 * Collection rows are exactly as without the pilot (the Receive button in the row always stays). */
export const COLLECTION_SWIPE_RECEIVE=true;

/** Width of the revealed Receive action, px. */
export const SWIPE_ACTION_WIDTH=88;

/** A Collection row swiped left shows Receive. Touch only (a mouse or a pen never starts it), phone and iPad portrait only
 * (up to 1050 px), leftward only (the left edge and rightward swipes belong to the back swipe), clearly horizontal only
 * (|dx| > 2|dy| over the first 10 px; any other start belongs to the scroll for the whole touch), one open row at a time,
 * closed by a scroll, a tap elsewhere or a swipe back. The swipe never commits anything: the revealed button opens the same
 * payment sheet as the row's own Receive button. Rows opt in with data-swipe-ready; the state is kept on the row element
 * (data-swipe and --swipe-x), so no render runs during the gesture. */
export function useCollectionSwipe(panel:RefObject<HTMLElement|null>,enabled:boolean){
 useEffect(()=>{
  const root=panel.current;
  if(!enabled||!root)return;
  let open:HTMLElement|null=null;
  let gesture:{row:HTMLElement;id:number;x:number;y:number;base:number;locked:boolean;dx:number}|null=null;
  // The click that follows a touch which only closed a row arrives within a few hundred ms; later clicks are the user's own.
  let suppressUntil=0;
  const suppress=()=>{suppressUntil=performance.now()+600};
  const narrow=()=>matchMedia('(max-width: 1050px)').matches;
  const set=(row:HTMLElement,x:number,moving:boolean)=>{
   row.style.setProperty('--swipe-x',x+'px');
   if(moving)row.setAttribute('data-swipe','moving');else if(x<0)row.setAttribute('data-swipe','open');else row.removeAttribute('data-swipe');
  };
  const close=(row=open)=>{if(!row)return;set(row,0,false);row.style.removeProperty('--swipe-x');if(open===row)open=null};
  const start=(event:TouchEvent)=>{
   gesture=null;suppressUntil=0;
   const touch=event.touches[0];
   if(event.touches.length!==1||!touch||!narrow()||!(event.target instanceof Element))return;
   const row=event.target.closest<HTMLElement>('.collection-compact-tile[data-swipe-ready]');
   // A touch anywhere but the open row (or its revealed button) only closes that row; the tap does nothing else.
   if(open&&row!==open){close();suppress();return}
   if(!row)return;
   // On the open row a rightward swipe closes it; the back swipe must not start under it.
   if(open===row)event.stopPropagation();
   gesture={row,id:touch.identifier,x:touch.clientX,y:touch.clientY,base:open===row?-SWIPE_ACTION_WIDTH:0,locked:false,dx:0};
  };
  const move=(event:TouchEvent)=>{
   const current=gesture;if(!current)return;
   const touch=Array.from(event.touches).find(item=>item.identifier===current.id);
   if(!touch||event.touches.length!==1){gesture=null;if(current.locked)settle(current);return}
   const dx=touch.clientX-current.x,dy=Math.abs(touch.clientY-current.y);
   if(!current.locked){
    // The direction is decided once, over the first 10 px of movement (Chase L1: a 100 x 60 px diagonal opened a row). Only a
    // clearly horizontal movement (|dx| > 2|dy|, under about 27 degrees) takes the swipe: leftward from a closed row, either
    // way from the open row. Anything else is left to the vertical scroll (or the back swipe) for the rest of the touch.
    if(Math.max(Math.abs(dx),dy)<10)return;
    if(Math.abs(dx)<=2*dy||(current.base===0&&dx>0)){gesture=null;return}
    current.locked=true;
    if(open&&open!==current.row)close();
   }
   if(event.cancelable)event.preventDefault();
   event.stopPropagation();
   current.dx=dx;
   set(current.row,Math.max(-SWIPE_ACTION_WIDTH,Math.min(0,current.base+dx)),true);
  };
  const settle=(current:NonNullable<typeof gesture>)=>{
   const x=Math.max(-SWIPE_ACTION_WIDTH,Math.min(0,current.base+current.dx));
   if(x<=-SWIPE_ACTION_WIDTH/2){set(current.row,-SWIPE_ACTION_WIDTH,false);open=current.row}else close(current.row);
  };
  const end=(event:TouchEvent)=>{
   const current=gesture;gesture=null;
   if(!current?.locked)return;
   // Cancelling the touchend also cancels the click a browser would make from it.
   if(event.cancelable)event.preventDefault();
   settle(current);
  };
  // The click after a touch that only closed a row is not a tap on what lies under the finger; a tap on the open row's
  // content only closes it.
  const click=(event:MouseEvent)=>{
   const target=event.target instanceof Element?event.target:null;
   if(performance.now()<suppressUntil){suppressUntil=0;event.preventDefault();event.stopPropagation();return}
   if(open&&target&&!target.closest('.collection-swipe-receive')){
    if(open.contains(target)){event.preventDefault();event.stopPropagation()}
    close();
   }else if(open&&target?.closest('.collection-swipe-receive'))queueMicrotask(()=>close());
  };
  const scroll=()=>{if(open&&!gesture?.locked)close()};
  const outside=(event:Event)=>{if(open&&event.target instanceof Node&&!root.contains(event.target))close()};
  root.addEventListener('touchstart',start,{passive:true});
  root.addEventListener('touchmove',move,{passive:false});
  root.addEventListener('touchend',end,{passive:false});
  const cancel=()=>{const current=gesture;gesture=null;if(current?.locked)close(current.row)};
  root.addEventListener('touchcancel',cancel);
  root.addEventListener('click',click,true);
  window.addEventListener('scroll',scroll,{passive:true,capture:true});
  document.addEventListener('pointerdown',outside,true);
  window.addEventListener('resize',scroll);
  return ()=>{
   root.removeEventListener('touchstart',start);root.removeEventListener('touchmove',move);root.removeEventListener('touchend',end);root.removeEventListener('touchcancel',cancel);
   root.removeEventListener('click',click,true);window.removeEventListener('scroll',scroll,{capture:true});
   document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',scroll);
   close();
  };
 },[panel,enabled]);
}
