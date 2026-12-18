import {useId,useLayoutEffect,useRef} from 'react';
import {flushSync} from 'react-dom';
import {focusQuietly,lastActivated,markQuiet} from './quiet-focus';
/** R225 B8 (Echo, item 3): one row of a sheet with several actions. A disabled row stays listed, greyed, with its reason
 * (note) under the label and as its title. */
export type SheetAction={label:string;destructive?:boolean;disabled?:boolean;title?:string;note?:string;onSelect:()=>void};
type Single={message:string;action:string;cancel:string;onAction:()=>void;onCancel:()=>void};
type Several={message?:string;label:string;actions:SheetAction[];cancel:string;onCancel:()=>void};
/**
 * R225 B6 (UX-R225-B6-20): an iOS action sheet that confirms a destructive action, such as Sign Out. A modal dialog (focus
 * trap, inert page, no back swipe: swipe-back.ts sees the open dialog); under 768 px it rises from the bottom as two groups
 * (the question with the red action, then Cancel), from 768 px it is a centred alert. Cancel has the focus at first, so
 * Enter or Space never signs out by accident; Escape and a tap outside the groups cancel. Focus returns to the opener.
 * R225 B8: with actions (a menu such as the loan's "···"), the first group holds the message and the plain rows, the second
 * the destructive rows, the third Cancel. Choosing a row closes the sheet first (onCancel), then runs the row's own handler,
 * so a confirmation it asks for never sits over the sheet.
 */
export function ActionSheet(props:Single|Several){
 const {cancel,onCancel}=props,several='actions' in props;
 const dialog=useRef<HTMLDialogElement>(null),cancelButton=useRef<HTMLButtonElement>(null),messageId=useId();
 const latest=useRef(onCancel);latest.current=onCancel;
 // Two presses in one task (before the sheet unmounts) act once, as a real double tap does.
 const acted=useRef(false);
 useLayoutEffect(()=>{
  const node=dialog.current;if(!node)return;
  // A tap on a button does not focus it in WebKit: the opener is then the control that was just activated (R225 B8: the
  // bar's "···").
  const focused=document.activeElement instanceof HTMLElement&&document.activeElement!==document.body?document.activeElement:null,activated=lastActivated();
  const opener=focused??(activated?.isConnected?activated:null);
  try{node.showModal()}catch{node.setAttribute('open','')}
  cancelButton.current?.focus({preventScroll:true});
  const cancelEvent=(event:Event)=>{event.preventDefault();latest.current()};
  node.addEventListener('cancel',cancelEvent);
  return()=>{node.removeEventListener('cancel',cancelEvent);if(node.open){/* UX-R225-B6-05b: close() refocuses the opener itself; after a tap, no ring. */markQuiet(opener);node.close()}
   requestAnimationFrame(()=>{if(opener?.isConnected&&!opener.closest('[inert]')&&(document.activeElement===document.body||!document.activeElement||document.activeElement===opener))focusQuietly(opener)})};
 },[]);
 const choose=(action:SheetAction)=>{if(acted.current||action.disabled)return;acted.current=true;flushSync(()=>latest.current());action.onSelect()};
 const row=(action:SheetAction)=>{/* The note's id by position: a label has spaces, which aria-describedby would read as several ids. The row's name stays
  its label; the note is its description. */const noteId=action.note&&several?`${messageId}-note-${props.actions.indexOf(action)}`:undefined;return <button key={action.label} type="button" className={'action-sheet-button'+(action.destructive?' action-sheet-destructive':'')} disabled={action.disabled} title={action.title} aria-label={noteId?action.label:undefined} aria-describedby={noteId} onClick={()=>choose(action)}><span>{action.label}</span>{action.note&&<small id={noteId} className="action-sheet-note">{action.note}</small>}</button>};
 const plain=several?props.actions.filter(action=>!action.destructive):[],destructive=several?props.actions.filter(action=>action.destructive):[];
 // A press on the dialog itself (the dimmed area or the gap between the groups, never a control) cancels.
 // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard's way out is Escape (the dialog's cancel event) or the Cancel button
 return <dialog ref={dialog} className={'action-sheet'+(several?' action-sheet-menu':'')} aria-describedby={props.message?messageId:undefined} aria-label={several?props.label:props.action} onClick={event=>{if(event.target===event.currentTarget)latest.current()}}>
  {several?<>{(props.message||plain.length>0)&&<div className="action-sheet-group">{props.message&&<p id={messageId} className="action-sheet-message">{props.message}</p>}{plain.map(row)}</div>}{destructive.length>0&&<div className="action-sheet-group">{destructive.map(row)}</div>}</>
   :<div className="action-sheet-group"><p id={messageId} className="action-sheet-message">{props.message}</p><button type="button" className="action-sheet-button action-sheet-destructive" onClick={()=>{if(acted.current)return;acted.current=true;props.onAction()}}>{props.action}</button></div>}
  <div className="action-sheet-group"><button ref={cancelButton} type="button" className="action-sheet-button action-sheet-cancel" onClick={()=>latest.current()}>{cancel}</button></div>
 </dialog>;
}
