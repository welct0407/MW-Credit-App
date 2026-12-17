import {copyRoot,copySheets,navMotionSupported} from './nav-motion';
/**
 * R225 B6 (UX-R225-B6-04): a modal sheet slides down when it closes (it rose on opening but went in one frame). React removes
 * the dialog in the same commit, so what slides is a still copy: the sheet as it was on screen (from where a swipe left it,
 * with its scroll position and field values) in a closed shadow root that is inert and hidden from assistive technology and
 * queries, inside copies of its ancestors (display: contents, so their selectors still apply), over a fading backdrop. The
 * copy is removed when the slide ends. Reduced motion, a non-modal sheet (1051 px and wider) or no support: it goes at once.
 */
export const SHEET_EXIT_MS=300;
export function runSheetExit(dialog:HTMLDialogElement){
 let modal=false;try{modal=dialog.matches(':modal')}catch{modal=false}
 if(!modal||!dialog.isConnected||!navMotionSupported()||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const sheets=copySheets();if(!sheets)return;
 const rect=dialog.getBoundingClientRect();if(!rect.height)return;
 const host=document.createElement('div');host.dataset.sheetExit='';host.inert=true;host.setAttribute('aria-hidden','true');
 Object.assign(host.style,{position:'fixed',inset:'0',overflow:'hidden',pointerEvents:'none',zIndex:'60'});copyRoot(host);
 const root=host.attachShadow({mode:'closed'});root.adoptedStyleSheets=sheets;
 const backdrop=document.createElement('div');Object.assign(backdrop.style,{position:'fixed',inset:'0',background:'rgba(0, 0, 0, .4)'});root.append(backdrop);
 // The ancestors' tags, classes and data attributes, so "main[data-workspace] .x" and ".live-shell .sheet-bar-title" still match.
 let parent:Node=root;
 const chain:Element[]=[];for(let node=dialog.parentElement;node&&node!==document.body&&node!==document.documentElement;node=node.parentElement)chain.unshift(node);
 for(const ancestor of chain){const copy=document.createElement(ancestor.tagName.toLowerCase());for(const attribute of Array.from(ancestor.attributes))if(attribute.name!=='id'&&attribute.name!=='style')copy.setAttribute(attribute.name,attribute.value);copy.style.display='contents';parent.appendChild(copy);parent=copy}
 const copy=dialog.cloneNode(true) as HTMLDialogElement;
 const sources=[dialog,...Array.from(dialog.querySelectorAll<HTMLElement>('*'))],copies=[copy,...Array.from(copy.querySelectorAll<HTMLElement>('*'))];
 const scrolls=sources.map(node=>[node.scrollLeft,node.scrollTop] as const);
 sources.forEach((node,index)=>{const target=copies[index];if(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement||node instanceof HTMLSelectElement)(target as HTMLInputElement).value=node.value});
 for(const node of copies)node.removeAttribute('id');
 copy.setAttribute('open','');copy.setAttribute('data-copy-modal','');
 Object.assign(copy.style,{position:'fixed',inset:'auto',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',margin:'0',maxWidth:'none',maxHeight:'none',animation:'none',translate:'none',transition:'none'});
 parent.appendChild(copy);document.body.append(host);
 copies.forEach((node,index)=>{const [left,top]=scrolls[index];if(left||top){node.scrollLeft=left;node.scrollTop=top}});
 const timing={duration:SHEET_EXIT_MS,easing:'cubic-bezier(.4, 0, 1, 1)',fill:'forwards' as const};
 const animations=[copy.animate([{transform:'none'},{transform:'translateY('+(window.innerHeight-rect.top)+'px)'}],timing),backdrop.animate([{opacity:1},{opacity:0}],timing)];
 // A swipe that already moved the sheet is part of the rect (translate), so the slide continues from where the finger left it.
 let done=false;const finish=()=>{if(done)return;done=true;host.remove()};
 Promise.all(animations.map(animation=>animation.finished)).then(finish,finish);
}
