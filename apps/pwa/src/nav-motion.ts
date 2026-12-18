// R225 B6 (UX-R225-B6-01, owner: "the old text still shows until the animation is done"): the push into a page opened from
// More and the Back out of it, without the View Transition API. The browser's snapshots were transparent and, in WebKit,
// blended and painted out of order, so the leaving page showed through the arriving one for the whole slide. Here the
// leaving page is a still copy of the shell in a closed shadow root (inert, hidden from assistive technology and from
// queries) with the document's own styles and an opaque background; the arriving page is the live page itself, so its
// title, Back label and content are right from the first frame.
// Push: the live page slides in from the right above the copy, which moves 30% left and dims. Back: the copy slides out to
// the right above the live page, which comes in from 30% left. The large title cross-fades in place. Reduced motion: the
// copy fades out in 0.2 s above the live page. The copy is removed the moment the motion ends.
import {flushSync} from 'react-dom';
import {focusQuietly,lastActivated} from './quiet-focus';
import {swipeBackCommitting} from './swipe-back';
export type NavMotion='push'|'back';
export const NAV_MOTION_MS=420;
const EASE='cubic-bezier(.2,.8,.2,1)',FADE_MS=200;
let sheetCache:{key:string;sheet:CSSStyleSheet}|null=null;
let current:{finish:()=>void}|null=null;

// WebKit's CSSOM writes a shorthand that uses var() (border: 1px solid var(--separator)) as longhands with empty values,
// and its own value is lost, so a copy built from the CSSOM would miss those borders and backgrounds. The copy is built from
// each sheet's source instead: a <style>'s text, or a stylesheet file's text, fetched once (the service worker holds it);
// until that arrives, the CSSOM text. The app's CSS has no relative url() (data: URLs only), so the base URL does not matter.
const sources=new Map<string,string>(),pending=new Set<string>();
function sourceOf(sheet:CSSStyleSheet):string|null{
 const owner=sheet.ownerNode;if(owner instanceof HTMLStyleElement)return owner.textContent;
 const href=sheet.href;if(!href)return null;
 const known=sources.get(href);if(known!==undefined)return known;
 if(!pending.has(href)){pending.add(href);fetch(href,{credentials:'same-origin'}).then(response=>response.ok?response.text():Promise.reject(new Error(String(response.status)))).then(text=>{sources.set(href,text)},()=>{/* the CSSOM text stays */})}
 return null;
}
/** The document's rules as one constructed sheet (rebuilt when the stylesheets change). A rule that depends on the root's
 * state (:root[data-text-size=larger] .sheet-bar), which never matches inside a shadow tree, is written for the host, and
 * the host carries the root's data attributes (copyRoot), so the copy is laid out as the page is. The tokens on :root
 * itself reach the copy by inheritance. */
export function documentSheet():CSSStyleSheet|null{
 const sheets=Array.from(document.styleSheets);let count=0;
 const rules=sheets.map(sheet=>{try{const list=Array.from(sheet.cssRules);count+=list.length;return sourceOf(sheet)??list.map(rule=>rule.cssText).join('\n')}catch{return ''}});
 const key=sheets.length+':'+count+':'+sources.size;if(sheetCache?.key===key)return sheetCache.sheet;
 const text=rules.join('\n').replace(/:root((?:\[[^\]]*\]|:not\([^)]*\))*)/g,(_,more:string)=>more?':host('+more+')':':root')
  // A copy is never in the top layer: a sheet's copy carries data-copy-modal for the rules written for :modal.
  .replace(/:modal\b/g,'[data-copy-modal]');
 try{const sheet=new CSSStyleSheet();sheet.replaceSync(text);sheetCache={key,sheet};return sheet}catch{return null}
}
let stillSheet:CSSStyleSheet|null=null;
/** The page's sheet plus one rule: nothing in a still copy transitions (WebKit styles a new shadow tree once without its
 * adopted sheet, so every button would fade in from the browser's grey for 0.15 s). */
export function copySheets():CSSStyleSheet[]|null{
 const sheet=documentSheet();if(!sheet)return null;
 if(!stillSheet)try{stillSheet=new CSSStyleSheet();stillSheet.replaceSync('*, *::before, *::after { transition: none !important; }')}catch{return [sheet]}
 return [sheet,stillSheet];
}
/** The root's data attributes (Text Size and the like) on a shadow host; data-nav-motion stays on the live page only. */
export function copyRoot(host:HTMLElement){
 for(const attribute of Array.from(document.documentElement.attributes))if(attribute.name.startsWith('data-')&&attribute.name!=='data-nav-motion'&&!host.hasAttribute(attribute.name))host.setAttribute(attribute.name,attribute.value);
}
/** Whether this browser can run the motion (Web Animations, closed shadow roots and constructed sheets). */
export function navMotionSupported(){
 return typeof Element!=='undefined'&&typeof Element.prototype.animate==='function'&&typeof Element.prototype.attachShadow==='function'&&typeof CSSStyleSheet!=='undefined'&&'adoptedStyleSheets' in Document.prototype;
}
/** Ends a running push or Back at once (its copy removed, the live page where it belongs): a tab switch, a swipe or a
 * review visit during the motion must not leave the next page sliding. */
/** R225 B8: Thai marks above the large title's line box reach this far above it (px); the title collapses that much early. */
export const TITLE_INK_MARGIN=4;
export function finishNavMotion(){current?.finish()}
/** Runs change() (which must render the new page synchronously) inside the push or Back motion. */
// R225 B6 (Chase, B6a check): the tapped row leaves the page with the push, so focus fell to <body>. After a push the new page's
// heading takes focus; after Back the row that opened the page does (where list-return has not already placed it); both
// without a ring after a tap (quiet-focus.ts), so VoiceOver and the keyboard continue from the right place.
type Origin={record:string|null;label:string;kind:string};
const origins:Origin[]=[];
const originOf=(element:HTMLElement|null):Origin|null=>element?{record:element.closest('[data-record-id]')?.getAttribute('data-record-id')??null,label:(element.getAttribute('aria-label')??element.textContent??'').trim(),kind:(element.getAttribute('class')??'').trim().split(/\s+/)[0]??''}:null;
const lost=()=>{const active=document.activeElement;return !active||active===document.body||!active.isConnected};
function placeFocus(motion:NavMotion,origin:Origin|null){
 requestAnimationFrame(()=>{
  if(!lost())return;
  const main=document.querySelector<HTMLElement>('.live-shell main');if(!main)return;
  if(motion==='back'&&origin){
   const found=[...Array.from(main.querySelectorAll<HTMLElement>(origin.record?'[data-record-id]':'button,a[href],[role="button"]')),/* R225 B8: a page control the bar holds ("+", "···") */...(origin.record?[]:Array.from(document.querySelectorAll<HTMLElement>('.topbar .live-header-action')))].find(node=>origin.record?node.getAttribute('data-record-id')===origin.record:(node.getAttribute('aria-label')??node.textContent??'').trim()===origin.label&&(!origin.kind||node.classList.contains(origin.kind)));
   const target=found&&!found.matches('button,a[href],[tabindex]')?found.querySelector<HTMLElement>('button,a[href]')??found:found;
   if(target){focusQuietly(target);return}
  }
  const heading=Array.from(main.querySelectorAll<HTMLElement>('h1,h2,h3')).find(node=>node.getClientRects().length>0&&!node.closest('[aria-hidden="true"]'))??document.querySelector<HTMLElement>('.topbar .live-bar-title h1');
  if(!heading)return;if(!heading.hasAttribute('tabindex'))heading.tabIndex=-1;focusQuietly(heading);
 });
}
let changing=false;
/** Runs change() (which must render the new page synchronously) inside the push or Back motion. changed(), when given, says
 * whether change() moved to another page; when it did not (a guard kept the page), nothing moves. A motion started inside
 * change() (a Back that itself calls changeView) is part of this one. */
export function runNavMotion(motion:NavMotion,change:()=>void,changed?:()=>boolean){
 if(changing){change();return}
 const origin=motion==='push'?originOf(lastActivated()):origins.pop()??null;
 if(motion==='push'&&origin)origins.push(origin);if(origins.length>20)origins.shift();
 const run=()=>{changing=true;try{change()}finally{changing=false}};
 current?.finish();
 const shell=document.querySelector<HTMLElement>('.live-shell'),main=shell?.querySelector<HTMLElement>('main');
 // Pages push and go Back on the phone and tablet layout (the tab bar); from 1051 px a record opens beside its list.
 const sheets=shell&&main&&navMotionSupported()&&matchMedia('(max-width: 1050px)').matches?copySheets():null;
 // A back swipe has already moved the page: the change runs without a second slide (swipe-back.ts), focus still follows.
 if(!shell||!main||!sheets||swipeBackCommitting()){run();placeFocus(motion,origin);return}
 const rect=shell.getBoundingClientRect(),width=main.getBoundingClientRect().width||rect.width;
 // The still copy of the leaving page, where it is on screen now.
 const host=document.createElement('div');host.dataset.navLayer=motion;host.inert=true;host.setAttribute('aria-hidden','true');
 Object.assign(host.style,{position:'fixed',inset:'0',overflow:'hidden',pointerEvents:'none',zIndex:motion==='push'?'30':'37'});
 copyRoot(host);const root=host.attachShadow({mode:'closed'});root.adoptedStyleSheets=sheets;
 const copy=shell.cloneNode(true) as HTMLElement,source=[shell,...Array.from(shell.querySelectorAll<HTMLElement>('*'))],copies=[copy,...Array.from(copy.querySelectorAll<HTMLElement>('*'))];
 const scrolls=source.map(element=>[element.scrollLeft,element.scrollTop] as const);
 for(const node of copies)node.removeAttribute('id');
 Object.assign(copy.style,{position:'absolute',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',margin:'0',background:'var(--bg-grouped)'});
 // The real bars stay on top and still; the copy's own bars are not drawn.
 for(const bar of Array.from(copy.querySelectorAll<HTMLElement>('.topbar,.live-bottom-nav,.live-desktop-nav')))bar.style.visibility='hidden';
 root.append(copy);document.body.append(host);
 copies.forEach((node,index)=>{const [left,top]=scrolls[index];if(left||top){node.scrollLeft=left;node.scrollTop=top}});
 const leavingCollapsed=shell.hasAttribute('data-title-collapsed');
 const html=document.documentElement;html.dataset.navMotion=motion;
 try{run()}catch(error){host.remove();delete html.dataset.navMotion;throw error}
 if(changed&&!changed()){host.remove();delete html.dataset.navMotion;if(motion==='back'&&origin)origins.push(origin);return}
 placeFocus(motion,origin);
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
 // The large title stays in place and cross-fades: each one cancels its page's movement and fades. R225 B8 (Thai ghost
 // title): a title that has reached the transparent bar is collapsed and hidden (live-main.tsx, glass.css), and stays hidden
 // through the motion: the leaving one is not faded back in, the arriving one is held at 0 until its collapse is known.
 const barBottom=shell.querySelector<HTMLElement>('.topbar')?.getBoundingClientRect().bottom??0;
 const oldShown=!!oldTitle&&!leavingCollapsed,newShown=!!newTitle&&newTitle.getBoundingClientRect().top>=barBottom+TITLE_INK_MARGIN;
 if(!reduced){
  const pageOffset=(page:'live'|'copy',at:'start'|'end')=>motion==='push'?(page==='live'?(at==='start'?width:0):(at==='start'?0:-0.3*width)):(page==='copy'?(at==='start'?0:width):(at==='start'?-0.3*width:0));
  // Same timing as the pages, so the counter-movement cancels theirs at every frame (the middle keyframes set opacity only).
  if(oldTitle&&oldShown)animations.push(oldTitle.animate([{transform:'translateX('+(-pageOffset('copy','start'))+'px)',opacity:1},{opacity:0,offset:.35},{transform:'translateX('+(-pageOffset('copy','end'))+'px)',opacity:0}],timing));
  if(newTitle)animations.push(newTitle.animate([{transform:'translateX('+(-pageOffset('live','start'))+'px)',opacity:0},{opacity:0,offset:.3},{transform:'translateX('+(-pageOffset('live','end'))+'px)',opacity:newShown?1:0}],timing));
 }
 let done=false;
 const finish=()=>{if(done)return;done=true;if(current?.finish===finish)current=null;for(const animation of animations)animation.cancel();host.remove();if(html.dataset.navMotion===motion)delete html.dataset.navMotion};
 current={finish};
 Promise.all(animations.map(animation=>animation.finished)).then(finish,finish);
}
/** R225 B6 (UX-R225-B6-03): a record opened from a row (Collection or Borrowers to a borrower, a borrower to a loan) pushes as
 * a More page does. change() holds the opener's state updates; they render at once (flushSync) inside the motion. */
export function pushRecord(change:()=>void){
 if(changing){change();return}
 runNavMotion('push',()=>flushSync(change));
}
