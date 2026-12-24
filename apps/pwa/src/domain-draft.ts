import {useAppUpdateBlock} from './app-update-safety';
import {draftFailure,type DraftFailure} from './draft-state';
import {useEffect,useRef,useState} from 'react';
import type {OwnerOfflineRepository} from './owner-offline';
export type DraftDomain='borrower'|'loan'|'charge'|'expense'|'preference'|'payment'|'management'|'referrer';
/** Five drafts are enforced once by the owner repository, across every domain.
 * R228 B4: `edited` gates every write on the user's first input. A form that fills its own value on open (a preview, a
 * default date) passes false until a field, slip or allocation is changed, so opening and leaving it makes no draft; a
 * restored draft counts as edited. Left out, the draft saves on any change, as before. */
export function useDomainDraft({repository,id,domain,label,value,enabled,restore,recoverNew=false,updateBlocked,edited}:{repository?:OwnerOfflineRepository;id:string;domain:DraftDomain;label:string;value:any;enabled:boolean;updateBlocked?:boolean;recoverNew?:boolean;edited?:boolean;restore:(value:any)=>void}){
 useAppUpdateBlock(updateBlocked??true);
 const [ready,setReady]=useState(false),[error,setError]=useState<DraftFailure|null>(null),serial=useRef(Promise.resolve()),timer=useRef<ReturnType<typeof setTimeout>|null>(null),epoch=useRef(0),suspended=useRef(false),latest=useRef(value),initial=useRef(JSON.stringify(value)),clears=useRef(0),enabledRef=useRef(enabled),restoreRef=useRef(restore),readyRef=useRef(false),committed=useRef({value,label}),editedRef=useRef(edited!==false);
 latest.current=value;enabledRef.current=enabled;restoreRef.current=restore;readyRef.current=ready;editedRef.current=edited!==false;
 const key=domain+':'+id,storageKey=useRef(key),restoredDraft=useRef(false),open=()=>editedRef.current||restoredDraft.current;
 // biome-ignore lint/correctness/useExhaustiveDependencies: restores the draft once per repository and key; domain, recoverNew, id and value are read at that moment on purpose, and re-running would discard the restored draft
 useEffect(()=>{const generation=++epoch.current;setReady(false);setError(null);suspended.current=false;storageKey.current=key;restoredDraft.current=false;void(async()=>{try{if(!repository||!await repository.authorized())return;let row=await repository.draft<any>(key),recoveredNew=false;
 if(!row&&recoverNew){
  const context=(draft:any)=>[draft?.kind??null,draft?.loanId??null,draft?.holderId??null,draft?.fields?.borrowerId??draft?.inputs?.borrowerId??null];
  const pending=await repository.list('pending'),rows=await repository.list('draft');
  row=rows.filter(candidate=>candidate.value?.domain===domain&&candidate.value?.draft&&!candidate.value.draft.source&&!candidate.value.draft.record&&JSON.stringify(context(candidate.value.draft))===JSON.stringify(context(value))&&!pending.some(item=>(item.value?.command??item.value)?.targetId===candidate.value.draft.id)).sort((a,b)=>b.savedAt-a.savedAt)[0]??null;recoveredNew=!!row;
 }
 if(generation!==epoch.current)return;if(row&&row.value.domain===domain&&JSON.stringify(latest.current)===initial.current){restoredDraft.current=true;storageKey.current=row.key.slice('draft:'.length);const restored={...row.value.draft,...(recoveredNew?{id}:{})};initial.current=JSON.stringify(restored);restoreRef.current(restored)}}catch(error){if(generation===epoch.current)setError(draftFailure(error))}finally{if(generation===epoch.current)setReady(true)}})();return()=>{
  // R172: closing the form (or switching key) within the 400 ms autosave delay used to drop the last edit (the timer was
  // cleared and a queued save was skipped by the epoch check). An unsaved change is now saved once more, to the key the
  // form was editing; a frozen or discarded form (submitted or thrown away) never writes a draft again. Chase (R172): on a
  // key change latest already holds the new render's value, so the flush reads the last committed value of the old key.
  const last=committed.current.value;
  const flush=!!repository&&readyRef.current&&enabledRef.current&&!suspended.current&&open()&&JSON.stringify(last)!==initial.current;
  const target=storageKey.current,snapshot=flush?structuredClone(last):null,draftLabel=committed.current.label;
  epoch.current++;if(timer.current)clearTimeout(timer.current);
  if(flush&&repository)serial.current=serial.current.catch(()=>{}).then(async()=>{try{if(!await repository.authorized())return;await repository.saveDraft(target,{domain,label:draftLabel,draft:snapshot});window.dispatchEvent(new Event('mw-offline-saved'))}catch{/* The form is gone: nothing to report the failure to. */}});
 }},[repository,key]);
 // R172: the value and label of the last commit, for the flush above. It runs after the key effect, and every cleanup of a
 // commit runs before any effect body, so on a key change the flush still sees the previous commit (the old key's value).
 useEffect(()=>{committed.current={value,label}});
 function enqueue(){if(!repository||!enabledRef.current||suspended.current||!open())return;const generation=epoch.current,clear=clears.current,snapshot=structuredClone(latest.current);serial.current=serial.current.catch(()=>{}).then(async()=>{if(generation!==epoch.current||clear!==clears.current||suspended.current||!enabledRef.current)return;try{if(!await repository.authorized())throw Error('Offline owner lease expired');if(generation!==epoch.current||clear!==clears.current||suspended.current)return;await repository.saveDraft(storageKey.current,{domain,label,draft:snapshot});if(generation===epoch.current){if(clear===clears.current)initial.current=JSON.stringify(snapshot);setError(null);window.dispatchEvent(new Event('mw-offline-saved'))}}catch(error){if(generation===epoch.current){setError(draftFailure(error));window.dispatchEvent(new Event('mw-offline-save-failed'))}}});}
 /** Removes the stored draft. What the form holds now is the state without a draft, taken here and not when the removal ends:
  * text typed while it runs differs from it, and is saved after the removal (R246: it used to count as saved, and was lost).
  * The removal waits in the same queue as the saves, so an earlier save cannot follow it and a later one cannot precede it. */
 function clearStored(){if(timer.current)clearTimeout(timer.current);clears.current++;initial.current=JSON.stringify(latest.current);const generation=epoch.current,target=storageKey.current,removal=serial.current.catch(()=>{}).then(async()=>{await repository?.remove('draft',target);if(generation===epoch.current)setError(null);window.dispatchEvent(new Event('mw-offline-saved'))});serial.current=removal.catch(()=>{});return removal}
 // biome-ignore lint/correctness/useExhaustiveDependencies: debounces autosave on value changes; enqueue is recreated every render and reads the latest value through refs
 useEffect(()=>{if(!ready||!enabled||suspended.current||!open()||JSON.stringify(value)===initial.current)return;if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(enqueue,400);return()=>{if(timer.current)clearTimeout(timer.current)}},[value,enabled,ready,edited]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: re-registers the offline save listener when the repository or key changes (enqueue closes over both); enqueue itself is recreated every render
 useEffect(()=>{const save=()=>{if(ready&&enabledRef.current&&!suspended.current&&open())enqueue()};window.addEventListener('offline',save);return()=>window.removeEventListener('offline',save)},[ready,repository,key]);
 return {ready,error,restored:restoredDraft.current,key:storageKey.current,async freeze(){suspended.current=true;if(timer.current)clearTimeout(timer.current);await serial.current;},resume(){suspended.current=false;},
  /** Thrown away (Cancel, Clear Draft, recorded): the form is done and saves nothing more unless resume() is called. */
  discard(){suspended.current=true;return clearStored();},
  /** The draft is no longer needed but the form stays open: what is typed from now on is a new draft. */
  restart(){suspended.current=false;void clearStored().catch(()=>{});}};
}
