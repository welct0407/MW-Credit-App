import type React from 'react';
import {useEffect,useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {Icon,type IconName} from './Icon';
import {focusQuietly} from './quiet-focus';
/**
 * R225 B8 (Echo's spec, items 1 and 3): a page hands one of its controls to the top bar, as HeaderBack does for Back. The page
 * renders <HeaderAction/> (a hidden placeholder) and the shell shows the button in .live-header-actions, between the status
 * and Refresh: "···" (kind "more") first, then "+" (kind "add"), at most one of each. Under 1051 px only: from 1051 px the
 * page keeps its own in-place button (useWideLayout tells it which to render) and the bar shows none. The handler, the
 * disabled state and its reason stay the page's own; only where the control is drawn changes.
 */
// R225 B9 (Echo's button spec P1; owner: the word "Edit"): kind "edit" is a record's Edit, drawn as a glass capsule with the
// word ("Edit" / "แก้ไข", the entry's text) between "···" and "+"; its aria-label and title keep the page's full label.
export type HeaderActionKind='more'|'edit'|'add';
type ActionProps={kind:HeaderActionKind;icon:IconName;label:string;text?:string;title?:string;disabled?:boolean;expanded?:boolean;popup?:'dialog';onClick:React.MouseEventHandler<HTMLButtonElement>};
type Entry={token:symbol;node:HTMLSpanElement;props:ActionProps};
export type HeaderActionState={token:symbol;kind:HeaderActionKind;icon:IconName;label:string;text?:string;title?:string;disabled:boolean;expanded?:boolean;popup?:'dialog';run:React.MouseEventHandler<HTMLButtonElement>};
const entries=new Map<symbol,Entry>(),listeners=new Set<()=>void>();let snapshot:HeaderActionState[]=[];
// The bar button that opened a page (an add form, a menu row's form): when its page shows the same action again and focus
// was lost with the page that closed, focus returns to it quietly (Echo: "the bar + is the opener").
let returnTo:{kind:HeaderActionKind;label:string}|null=null;
const shown=(entry:Entry)=>{if(!entry.node.isConnected)return false;for(let node:HTMLElement|null=entry.node.parentElement;node;node=node.parentElement){if(node.hidden||getComputedStyle(node).display==='none')return false}return true};
const same=(a:HeaderActionState,b:HeaderActionState)=>a.token===b.token&&a.kind===b.kind&&a.icon===b.icon&&a.label===b.label&&a.text===b.text&&a.title===b.title&&a.disabled===b.disabled&&a.expanded===b.expanded&&a.popup===b.popup;
function publish(){
 const visible=[...entries.values()].filter(shown);
 const chosen=(['more','edit','add'] as const).map(kind=>visible.filter(entry=>entry.props.kind===kind).pop()).filter((entry):entry is Entry=>!!entry);
 const next=chosen.map(entry=>{const props=entry.props;return {token:entry.token,kind:props.kind,icon:props.icon,label:props.label,text:props.text,title:props.title,disabled:Boolean(props.disabled),expanded:props.expanded,popup:props.popup,run:(event:React.MouseEvent<HTMLButtonElement>)=>{const current=entries.get(entry.token);if(!current||current.props.disabled)return;returnTo={kind:current.props.kind,label:current.props.label};current.props.onClick(event)}}});
 if(next.length===snapshot.length&&next.every((entry,index)=>same(entry,snapshot[index])))return;
 snapshot=next;listeners.forEach(fn=>{fn()});
 const target=returnTo&&next.find(entry=>entry.kind===returnTo?.kind&&entry.label===returnTo.label);
 if(target){returnTo=null;requestAnimationFrame(()=>{const active=document.activeElement;if(active&&active!==document.body&&active.isConnected)return;focusQuietly(document.querySelector<HTMLElement>(`.topbar .live-header-action[data-header-action="${target.kind}"]`))})}
}
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}};
/** The shell's view of the page controls shown in the bar now. */
export function useHeaderActions(){useEffect(()=>{window.addEventListener('resize',publish);return()=>window.removeEventListener('resize',publish)},[]);return useSyncExternalStore(subscribe,()=>snapshot,()=>snapshot)}
/** Whether the wide layout (1051 px and up, the sidebar) is showing: there a page keeps its control in place. */
const wideQuery=typeof window!=='undefined'&&typeof window.matchMedia==='function'?window.matchMedia('(min-width: 1051px)'):null;
export function useWideLayout(){return useSyncExternalStore(fn=>{wideQuery?.addEventListener('change',fn);return()=>wideQuery?.removeEventListener('change',fn)},()=>wideQuery?.matches??false,()=>false)}
/** The page side: registers its control for the bar. Renders a hidden placeholder only. */
export function HeaderAction(props:ActionProps){
 const node=useRef<HTMLSpanElement>(null),token=useRef(Symbol('header-action'));
 // biome-ignore lint/correctness/useExhaustiveDependencies: registers the entry once per mount; the effect below keeps its props current
 useLayoutEffect(()=>{if(!node.current)return;entries.set(token.current,{token:token.current,node:node.current,props});publish();return()=>{entries.delete(token.current);publish()}},[]);
 useLayoutEffect(()=>{const entry=entries.get(token.current);if(entry){entry.props=props;publish()}});
 return <span ref={node} hidden data-header-action-entry=""/>;
}
/** The shell side: the glass bar buttons, in Echo's order (status, "···", Edit, "+", Refresh); round icons, Edit a capsule
 * with its word. */
export function HeaderActionButtons({actions}:{actions:HeaderActionState[]}){
 return <>{actions.map(action=>{const word=action.kind==='edit'&&action.text;return <button key={action.kind} type="button" className={'live-header-action'+(word?' live-header-action-text':'')} data-header-action={action.kind} aria-label={action.label} title={action.title??action.label} disabled={action.disabled} aria-haspopup={action.popup} aria-expanded={action.popup?Boolean(action.expanded):undefined} onClick={action.run}>{word?<span aria-hidden="true">{word}</span>:<Icon name={action.icon}/>}</button>})}</>;
}
/** Tests only: drops every entry. */
export function resetHeaderActions(){entries.clear();returnTo=null;snapshot=[];listeners.forEach(fn=>{fn()})}
