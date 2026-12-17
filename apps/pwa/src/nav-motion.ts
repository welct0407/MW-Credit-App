// R225 B6 (UX-R225-B6-01, owner: "the old text still shows until the animation is done"): the push into a page opened from
// More and the Back out of it, without the View Transition API. The browser's snapshots were transparent and, in WebKit,
// blended and painted out of order, so the leaving page showed through the arriving one for the whole slide. Here the
// leaving page is a still copy of the shell in a closed shadow root (inert, hidden from assistive technology and from
// queries) with the document's own styles and an opaque background; the arriving page is the live page itself, so its
// title, Back label and content are right from the first frame.
// Push: the live page slides in from the right above the copy, which moves 30% left and dims. Back: the copy slides out to
// the right above the live page, which comes in from 30% left. The large title cross-fades in place. Reduced motion: the
// copy fades out in 0.2 s above the live page. The copy is removed the moment the motion ends.
export type NavMotion='push'|'back';
export const NAV_MOTION_MS=420;
const EASE='cubic-bezier(.2,.8,.2,1)',FADE_MS=200;
let sheetCache:{key:string;sheet:CSSStyleSheet}|null=null;
let current:{finish:()=>void}|null=null;

/** The document's rules as one constructed sheet (rebuilt when the stylesheets change). */
function documentSheet():CSSStyleSheet|null{
 const sheets=Array.from(document.styleSheets);let count=0;
 const rules=sheets.map(sheet=>{try{const list=Array.from(sheet.cssRules);count+=list.length;return list.map(rule=>rule.cssText).join('\n')}catch{return ''}});
 const key=sheets.length+':'+count;if(sheetCache?.key===key)return sheetCache.sheet;
 try{const sheet=new CSSStyleSheet();sheet.replaceSync(rules.join('\n'));sheetCache={key,sheet};return sheet}catch{return null}
}
/** Whether this browser can run the motion (Web Animations, closed shadow roots and constructed sheets). */
export function navMotionSupported(){
 return typeof Element!=='undefined'&&typeof Element.prototype.animate==='function'&&typeof Element.prototype.attachShadow==='function'&&typeof CSSStyleSheet!=='undefined'&&'adoptedStyleSheets' in Document.prototype;
}
/** Ends a running push or Back at once (its copy removed, the live page where it belongs): a tab switch, a swipe or a
 * review visit during the motion must not leave the next page sliding. */
export function finishNavMotion(){current?.finish()}
/** Runs change() (which must render the new page synchronously) inside the push or Back motion. */
export function runNavMotion(motion:NavMotion,change:()=>void){
 current?.finish();
 const shell=document.querySelector<HTMLElement>('.live-shell'),main=shell?.querySelector<HTMLElement>('main');
 const sheet=shell&&main&&navMotionSupported()?documentSheet():null;
 if(!shell||!main||!sheet){change();return}
 const rect=shell.getBoundingClientRect(),width=main.getBoundingClientRect().width||rect.width;
 // The still copy of the leaving page, where it is on screen now.
 const host=document.createElement('div');host.dataset.navLayer=motion;host.inert=true;host.setAttribute('aria-hidden','true');
 Object.assign(host.style,{position:'fixed',inset:'0',overflow:'hidden',pointerEvents:'none',zIndex:motion==='push'?'30':'37'});
 const root=host.attachShadow({mode:'closed'});root.adoptedStyleSheets=[sheet];
 const copy=shell.cloneNode(true) as HTMLElement,source=[shell,...Array.from(shell.querySelectorAll<HTMLElement>('*'))],copies=[copy,...Array.from(copy.querySelectorAll<HTMLElement>('*'))];
 const scrolls=source.map(element=>[element.scrollLeft,element.scrollTop] as const);
 for(const node of copies)node.removeAttribute('id');
 Object.assign(copy.style,{position:'absolute',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',margin:'0',background:'var(--bg-grouped)'});
 // The real bars stay on top and still; the copy's own bars are not drawn.
 for(const bar of Array.from(copy.querySelectorAll<HTMLElement>('.topbar,.live-bottom-nav,.live-desktop-nav')))bar.style.visibility='hidden';
 root.append(copy);document.body.append(host);
 copies.forEach((node,index)=>{const [left,top]=scrolls[index];if(left||top){node.scrollLeft=left;node.scrollTop=top}});
 const html=document.documentElement;html.dataset.navMotion=motion;
 change();
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches,timing={duration:reduced?FADE_MS:NAV_MOTION_MS,easing:reduced?'ease':EASE};
 const animations:Animation[]=[];
 const live=shell.querySelector<HTMLElement>('main')??main,oldTitle=copy.querySelector<HTMLElement>('.large-title'),newTitle=live.querySelector<HTMLElement>('.large-title');
 if(reduced)animations.push(copy.animate([{opacity:1},{opacity:0}],timing));
 else if(motion==='push'){
  animations.push(live.animate([{transform:'translateX('+width+'px)'},{transform:'none'}],timing));
  animations.push(copy.animate([{transform:'none',opacity:1},{transform:'translateX('+(-0.3*width)+'px)',opacity:.6}],timing));
 }else{
  animations.push(copy.animate([{transform:'none'},{transform:'translateX('+width+'px)'}],timing));
  animations.push(live.animate([{transform:'translateX('+(-0.3*width)+'px)',opacity:.6},{transform:'none',opacity:1}],timing));
 }
 // The large title stays in place and cross-fades: each one cancels its page's movement and fades.
 if(!reduced){
  const pageOffset=(page:'live'|'copy',at:'start'|'end')=>motion==='push'?(page==='live'?(at==='start'?width:0):(at==='start'?0:-0.3*width)):(page==='copy'?(at==='start'?0:width):(at==='start'?-0.3*width:0));
  // Same timing as the pages, so the counter-movement cancels theirs at every frame (the middle keyframes set opacity only).
  if(oldTitle)animations.push(oldTitle.animate([{transform:'translateX('+(-pageOffset('copy','start'))+'px)',opacity:1},{opacity:0,offset:.35},{transform:'translateX('+(-pageOffset('copy','end'))+'px)',opacity:0}],timing));
  if(newTitle)animations.push(newTitle.animate([{transform:'translateX('+(-pageOffset('live','start'))+'px)',opacity:0},{opacity:0,offset:.3},{transform:'translateX('+(-pageOffset('live','end'))+'px)',opacity:1}],timing));
 }
 let done=false;
 const finish=()=>{if(done)return;done=true;if(current?.finish===finish)current=null;for(const animation of animations)animation.cancel();host.remove();if(html.dataset.navMotion===motion)delete html.dataset.navMotion};
 current={finish};
 Promise.all(animations.map(animation=>animation.finished)).then(finish,finish);
}
