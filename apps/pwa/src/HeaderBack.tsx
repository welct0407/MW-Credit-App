import type React from 'react';
import {createContext,useContext,useEffect,useLayoutEffect,useRef,useSyncExternalStore} from 'react';
const NavigationScope=createContext('');
export function BackNavigationScope({name,children}:{name:string;children:React.ReactNode}){const parent=useContext(NavigationScope);return <NavigationScope.Provider value={parent+'/'+name}>{children}</NavigationScope.Provider>}
type Entry={token:symbol;navigationKey:string;node:HTMLSpanElement;priority:number;barTitle?:string;holdsTab?:boolean;props:React.ButtonHTMLAttributes<HTMLButtonElement>};
// R225 B3 (UX-APPLE-NAV-03): barTitle is the record a child screen shows in the bar; display only, Back itself is unchanged.
// R246: holdsTab, a read-only page that must stay when the active bottom tab is tapped (a save in flight, a result to read).
type BackAction={token:symbol;navigationKey:string;label:string|undefined;disabled:boolean;holdsTab?:boolean;barTitle?:string;inSheet:boolean;run:React.MouseEventHandler<HTMLButtonElement>};
const entries=new Map<symbol,Entry>(),listeners=new Set<()=>void>();let snapshot:BackAction|null=null;
function publish(){
 const visible=[...entries.values()].filter(entry=>{for(let node:HTMLElement|null=entry.node.parentElement;node;node=node.parentElement){if(node.hidden||getComputedStyle(node).display==='none')return false}return entry.node.isConnected});
 visible.sort((a,b)=>b.priority-a.priority);const chosen=visible[0],label=chosen?.props['aria-label'],disabled=Boolean(chosen?.props.disabled);
 // R225 B6 (UX-R225-B6-04): a sheet covers the page but not its bar: a Back inside a sheet with no title of its own keeps the
 // title of the page behind (the borrower's name, not "Collection").
 const inSheet=(entry:Entry)=>!!entry.node.closest('dialog'),barTitle=chosen?.barTitle??(chosen&&inSheet(chosen)?visible.find(entry=>!inSheet(entry))?.barTitle:undefined);
 if(snapshot?.token===chosen?.token&&snapshot?.navigationKey===chosen?.navigationKey&&snapshot?.label===label&&snapshot?.disabled===disabled&&snapshot?.barTitle===barTitle&&snapshot?.holdsTab===chosen?.holdsTab||!snapshot&&!chosen)return;
 snapshot=chosen?{token:chosen.token,navigationKey:chosen.navigationKey,label,disabled,barTitle,holdsTab:chosen.holdsTab,inSheet:inSheet(chosen),run:event=>{const current=entries.get(chosen.token);if(current&&!current.props.disabled)current.props.onClick?.(event)}}:null;listeners.forEach(fn=>{fn()});
}
/** R225 B4: a Back entry that becomes visible without a render of its own (a modal sheet opening around it) is published again. */
export function republishHeaderBack(){publish()}
/** The Back entry shown now (R225 B6: a push or Back motion asks after the change whether it moved to another page). */
export const currentHeaderBack=()=>snapshot;
export function useHeaderBack(){useEffect(()=>{window.addEventListener('resize',publish);return()=>window.removeEventListener('resize',publish)},[]);return useSyncExternalStore(fn=>{listeners.add(fn);return()=>{listeners.delete(fn)}},()=>snapshot,()=>null)}
/** Keep existing page-specific leave/disabled guards; only relocate their control. */
export function HeaderBack({priority,navigationKey,barTitle,holdsTab,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{priority?:number;navigationKey:string;barTitle?:string;holdsTab?:boolean}){
 const scope=useContext(NavigationScope);navigationKey=scope?scope+'/'+navigationKey:navigationKey;
 const node=useRef<HTMLSpanElement>(null),token=useRef(Symbol('header-back'));
 // biome-ignore lint/correctness/useExhaustiveDependencies: registers the header Back entry once per mount; the update effect below keeps props and navigationKey current, and priority is fixed at registration
 useLayoutEffect(()=>{if(!node.current)return;let depth=0;for(let parent:HTMLElement|null=node.current.parentElement;parent;parent=parent.parentElement)depth++;
 entries.set(token.current,{token:token.current,navigationKey,node:node.current,priority:priority??depth,barTitle,holdsTab,props});publish();return()=>{entries.delete(token.current);publish()}},[]);
 useLayoutEffect(()=>{const entry=entries.get(token.current);if(entry){entry.props=props;entry.navigationKey=navigationKey;entry.barTitle=barTitle;entry.holdsTab=holdsTab;publish()}});
 return <span ref={node} hidden data-header-back=""/>;
}
