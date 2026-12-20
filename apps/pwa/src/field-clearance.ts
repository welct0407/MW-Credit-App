/** R225 B9 (Chase L3; owner, Will: a field you tap never ends up behind the button). Up to 1050 px a form's action bar
 * (.form-sticky-actions) floats over the form's own fields, sticky above the tab bar. A field that gains focus behind it (or
 * within 8 px of its top) is scrolled up until it clears the bar's top by 8 px. The browser's own focus scroll runs first
 * (two frames); when the on-screen keyboard covers the bar, the keyboard's own scroll owns the field and nothing is done.
 * The field's top never goes under the top bar. */
const GAP=8;
const FIELD='input:not([type=hidden]),select,textarea,[contenteditable]:not([contenteditable=false])';

function scroller(node:HTMLElement):HTMLElement|null{
 for(let parent=node.parentElement;parent&&parent!==document.body&&parent!==document.documentElement;parent=parent.parentElement){
  const style=getComputedStyle(parent);
  if(/^(auto|scroll)$/.test(style.overflowY)&&parent.scrollHeight>parent.clientHeight+1)return parent;
 }
 return null;
}

/** Scrolls `field` clear of its form's floating bar; returns the distance scrolled (0 when nothing was needed). */
export function clearFieldOfBar(field:HTMLElement):number{
 const bar=field.closest('form')?.querySelector<HTMLElement>('.form-sticky-actions');
 if(!bar||bar.contains(field)||getComputedStyle(bar).position!=='sticky')return 0;
 const barBox=bar.getBoundingClientRect(),box=field.getBoundingClientRect();
 if(!barBox.height||!box.height)return 0;
 const view=window.visualViewport,visibleBottom=view?view.offsetTop+view.height:window.innerHeight;
 if(barBox.top>=visibleBottom-1)return 0;
 const over=box.bottom-(barBox.top-GAP);
 if(over<=0)return 0;
 const header=document.querySelector('.live-shell .topbar')?.getBoundingClientRect().bottom??0;
 const distance=Math.min(over,Math.max(0,box.top-header-GAP));
 if(distance<=0)return 0;
 const owner=scroller(field);
 if(owner)owner.scrollTop+=distance;else window.scrollBy(0,distance);
 return distance;
}

// PR #477 (R105 on iPad portrait WebKit): a failed Save scrolls its message into view and focuses the failing field without
// scrolling (UX-NUM-05); the clearance then scrolled that field clear of the bar two frames later and took the message out
// of view on a short screen. Such a focus is not a tap: it keeps the view the form placed.
let inPlace:HTMLElement|null=null;
/** Focuses `field` (preventScroll) and skips the clearance scroll for that focus: the caller has placed the view itself. */
export function focusInPlace(field:HTMLElement|null|undefined){
 if(!field)return;inPlace=field;
 try{field.focus({preventScroll:true})}finally{inPlace=null}
}

let installed=false;
export function installFieldClearance(){
 if(installed||typeof window==='undefined'||typeof document==='undefined')return;installed=true;
 document.addEventListener('focusin',event=>{
  const target=event.target;
  if(!(target instanceof HTMLElement)||target===inPlace||!target.matches(FIELD)||!matchMedia('(max-width: 1050px)').matches)return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(document.activeElement===target)clearFieldOfBar(target)}));
 },true);
}
