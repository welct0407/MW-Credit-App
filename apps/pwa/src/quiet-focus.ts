/**
 * R225 B6 (UX-R225-B6-05): focus that the app moves back by itself (the opened row after Back or a back swipe, a sheet's
 * opener after it closes) keeps the place for assistive technology and the keyboard, without the focus ring a tap never
 * asked for. WebKit marks such script focus :focus-visible, so after a touch or a pointer press the element carries
 * data-quiet-focus, which hides the ring (live-style.css) and shows the brief grey row highlight instead. A key press, or
 * the element losing focus, removes the mark, so keyboard focus is always drawn. After a key press focus is plain.
 */
let pointerLast=false,listening=false,activated:HTMLElement|null=null;
/** The control the last click (a tap, a pointer or Enter) activated, even if it has since left the page. */
export const lastActivated=()=>activated;
const listen=()=>{
 if(listening||typeof window==='undefined'||typeof window.addEventListener!=='function')return;listening=true;
 const pointer=()=>{pointerLast=true};
 window.addEventListener('pointerdown',pointer,{capture:true,passive:true});
 window.addEventListener('touchstart',pointer,{capture:true,passive:true});
 window.addEventListener('click',event=>{const target=event.target instanceof Element?event.target.closest<HTMLElement>('button,a[href],[role="button"],[tabindex]'):null;if(target)activated=target},{capture:true,passive:true});
 window.addEventListener('keydown',()=>{pointerLast=false;for(const node of Array.from(document.querySelectorAll('[data-quiet-focus]')))node.removeAttribute('data-quiet-focus')},{capture:true});
};
listen();
/** R225 B6 (UX-R225-B6-05b): marks an element quiet ahead of focus the browser moves itself (a modal dialog's close puts focus
 * back on its opener before any script runs), when the last input was a pointer. Returns whether it marked it. */
export function markQuiet(element:HTMLElement|null|undefined){
 if(!element||!pointerLast)return false;
 if(!element.hasAttribute('data-quiet-focus')){element.setAttribute('data-quiet-focus','');element.addEventListener('blur',()=>element.removeAttribute('data-quiet-focus'),{once:true})}
 return true;
}
export function focusQuietly(element:HTMLElement|null|undefined){
 if(!element)return;
 const quiet=markQuiet(element);
 element.focus({preventScroll:true});
 if(quiet&&document.activeElement!==element)element.removeAttribute('data-quiet-focus');
}
