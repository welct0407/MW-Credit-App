import {useEffect,useSyncExternalStore} from 'react';
import {commandOriginAllowed} from './environment';
import type {CommandAccess} from './SelectedCharges';

/**
 * R226 B11: the borrower's avatar, the primary Instagram account's profile photo (GET /api/borrowers/{id}/avatar?v=, the
 * command service, the session token). Decorative: the name is beside it. The bytes stay in memory as blob URLs for this
 * signed-in scope only (never in the offline dataset, the read cache or storage); a new scope or sign-out revokes them all.
 * Until a photo is here (no avatarVersion, loading, offline without a copy, any error) the caller shows the initial.
 * At most four reads run at once; a failed read is not retried for this version in this session.
 */
const MAX_BYTES=524288,CONCURRENT=4,VERSION=/^[0-9a-f]{16}$/;
type Entry={state:'loading'|'failed'}|{state:'ready';url:string};
const entries=new Map<string,Entry>(),listeners=new Set<()=>void>();
let scope='',running=0;
const queue:(()=>Promise<void>)[]=[];
const notify=()=>{for(const listener of listeners)listener()};
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}};
const keyOf=(id:string,version:string)=>id+'\u0000'+version;
/** Revokes every photo URL (sign-out, a different signed-in scope). */
export function clearAvatarPhotos(){
 for(const entry of entries.values())if(entry.state==='ready')URL.revokeObjectURL(entry.url);
 entries.clear();queue.length=0;scope='';notify();
}
function allowed(access:CommandAccess){
 const repository=access.offline;if(!repository)return false;
 if(repository.environment==='synthetic'){try{return new URL(access.origin||location.origin).origin===location.origin}catch{return false}}
 return commandOriginAllowed(access.origin,repository.environment);
}
const scopeOf=(access:CommandAccess)=>(access.offline?.scopeName??'')+'\u0000'+access.origin;
function pump(){
 while(running<CONCURRENT&&queue.length){const next=queue.shift()!;running++;void next().finally(()=>{running--;pump()});}
}
async function read(access:CommandAccess,id:string,version:string,key:string,owner:string){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 let entry:Entry={state:'failed'};
 try{
  const token=await access.token();
  const response=await fetch(access.origin+'/api/borrowers/'+encodeURIComponent(id)+'/avatar?v='+version,{headers:{Authorization:'Bearer '+token},signal:controller.signal,credentials:'omit',redirect:'error'});
  const type=response.headers.get('Content-Type')??'';
  if(response.ok&&/^image\/(jpeg|png)$/.test(type)){const blob=await response.blob();if(blob.size>0&&blob.size<=MAX_BYTES)entry={state:'ready',url:URL.createObjectURL(blob.slice(0,blob.size,type))};}
 }catch{/* Decorative: the initial stays. */}finally{clearTimeout(timer)}
 // Signed out or another scope meanwhile: the bytes are dropped.
 if(owner!==scope||entries.get(key)?.state!=='loading'){if(entry.state==='ready')URL.revokeObjectURL(entry.url);return}
 entries.set(key,entry);notify();
}
function request(access:CommandAccess,id:string,version:string){
 const next=scopeOf(access);if(scope&&scope!==next)clearAvatarPhotos();scope=next;
 const key=keyOf(id,version);if(entries.has(key))return;
 entries.set(key,{state:'loading'});const owner=scope;
 queue.push(()=>read(access,id,version,key,owner));pump();
}
/** The photo URL to show for this borrower and avatarVersion, or null (show the initial). */
export function useAvatarPhoto(access:CommandAccess|null|undefined,id:string|null|undefined,version:unknown):string|null{
 const valid=!!access&&!!id&&typeof version==='string'&&VERSION.test(version);
 const key=valid?keyOf(id as string,version as string):'';
 const url=useSyncExternalStore(subscribe,()=>{const entry=key?entries.get(key):undefined;return entry?.state==='ready'?entry.url:null},()=>null);
 // biome-ignore lint/correctness/useExhaustiveDependencies: one read per borrower and version (the key); access is rebuilt every render and is read at that moment
 useEffect(()=>{if(!valid||!access?.ownerTesting||!navigator.onLine||access.offlineOnly||!allowed(access))return;request(access,id as string,version as string)},[key]);
 return url;
}
/** The image failed to decode: back to the initial, no retry for this version. */
export function avatarPhotoFailed(url:string){
 for(const [key,entry] of entries)if(entry.state==='ready'&&entry.url===url){URL.revokeObjectURL(url);entries.set(key,{state:'failed'});notify();}
}
