import {useEffect,useRef,useState} from 'react';
import type {CommandAccess} from './SelectedCharges';
import {readCachedJson} from './read-cache';
import {syncSavedRequest,savedRejectionMessage} from './offline-sync';
import {useAppUpdateBlock} from './app-update-safety';
const flights=new Set<string>();
const changed=()=>window.dispatchEvent(new Event('mw-preference-save'));
export function usePreferenceSave(access:CommandAccess|undefined,thai:boolean){
 const [pending,setPending]=useState<any>(null),[pendingBlocked,setPendingBlocked]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState<{en:string;th:string;error?:boolean}|null>(null),generation=useRef(0),hadPending=useRef(false),rowMessage=useRef(false);
 // Keep both languages so a message set before a language switch renders in the new language.
 const t=(en:string,th:string)=>({en,th});
 // Echo THEME-UX-13: a message about a waiting or blocked row (row=true) goes when that row goes; a final outcome of this tab's
 // own save (saved, a refused input, could not save) stays until the next save or the next row message.
 // R225 B5 (THEME-UX-19): error marks a save that failed or was refused (a refused default date or account included); the
 // page shows it in the error colour as an alert. A colour save that completes says "Colour saved." (UX-R225-B5-11).
 const show=(value:{en:string;th:string;error?:boolean}|null,row:boolean)=>{rowMessage.current=row;setMessage(value)};
 useAppUpdateBlock(busy);
 // biome-ignore lint/correctness/useExhaustiveDependencies: watches the pending preference once per repository; t is a per-render translator read when a message is shown
 useEffect(()=>{const current=++generation.current;setPending(null);setPendingBlocked(false);setBusy(false);show(null,false);hadPending.current=false;const refresh=async()=>{const rows=await access?.offline?.list('pending');if(current!==generation.current)return;const row=rows?.find(row=>row.value.command?.operation==='preference.update');setPending(row?.value??null);setPendingBlocked(row?.sync?.state==='blocked');if(!row&&hadPending.current&&rowMessage.current)show(null,false);hadPending.current=!!row;/* This tab's own save in flight keeps the saving message; its outcome sets the final one. */if(row&&!flights.has(access?.offline?.scopeName??''))show(row.sync?.state==='blocked'?t('Preference needs attention in Waiting to sync.','การตั้งค่าต้องตรวจสอบในรายการรอซิงค์'):t('Saved on this device. Waiting to sync.','บันทึกบนอุปกรณ์แล้ว รอซิงค์'),true);};const update=()=>{void refresh().catch(()=>{})};update();window.addEventListener('mw-offline-saved',update);window.addEventListener('mw-preference-save',update);window.addEventListener('mw-offline-sync-outcome',update);return()=>{generation.current++;window.removeEventListener('mw-offline-saved',update);window.removeEventListener('mw-preference-save',update);window.removeEventListener('mw-offline-sync-outcome',update)}},[access?.offline]);
 // V169: themeColour (null or lowercase #rrggbb) goes into the inputs only when the patch has it, so a language or cash default
 // save keeps the stored colour (the server changes theme_colour only when the key is present).
 async function save(patch:{language?:string;statementAccountId?:string|null;statementDate?:string|null;themeColour?:string|null}){
  const repository=access?.offline;if(!access||!repository)throw Error('Preference storage unavailable');const scope=repository.scopeName;
  if(flights.has(scope)||pending)throw Error('A preference is waiting to sync');
  flights.add(scope);setBusy(true);show(Object.hasOwn(patch,'themeColour')?t('Colour applied. Saving to your account…','ใช้สีแล้ว กำลังบันทึกในบัญชีของคุณ…'):t('Saving preferences…','กำลังบันทึกการตั้งค่า…'),false);const current=generation.current;
  try{
   const rows=await repository.list('pending');if(rows.some(row=>row.value.command?.operation==='preference.update'))throw Error('A preference is waiting to sync');
   const {response,data}=await readCachedJson<any>(access,'/api/preferences');if(!response.ok||!data.item?.version)throw Error('Preferences unavailable');
   const item=data.item;
   if(Object.hasOwn(patch,'statementDate')&&patch.statementDate!==item.statementDate&&(!patch.statementDate||!data.dates?.includes(patch.statementDate)))throw Error('invalid_default_date');
   if(Object.hasOwn(patch,'statementAccountId')&&patch.statementAccountId!==item.statementAccountId&&patch.statementAccountId!==null&&!data.accounts?.some((row:any)=>row.id===patch.statementAccountId))throw Error('invalid_default_account');
   const command={requestId:crypto.randomUUID(),operation:'preference.update',targetId:item.id,expectedVersion:item.version,predecessorRequestId:null,inputs:{language:item.language??(thai?'ไทย':'English'),statementAccountId:item.statementAccountId??null,statementDate:item.statementDate??null,...patch},receiptId:null};
   if(current!==generation.current)throw Error('Preference session changed');
   await repository.savePending(command.requestId,{domain:'preference',command});changed();
   const result=await syncSavedRequest(access,command.requestId);
   if(current===generation.current)show(result.kind==='synced'?Object.hasOwn(patch,'themeColour')?t('Colour saved.','บันทึกสีแล้ว'):t('Preferences saved.','บันทึกการตั้งค่าแล้ว'):result.kind==='blocked'?{en:savedRejectionMessage(result,false),th:savedRejectionMessage(result,true),error:true}:t('Saved on this device. Waiting to sync.','บันทึกบนอุปกรณ์แล้ว รอซิงค์'),result.kind!=='synced');
   return {accepted:true,inputs:command.inputs,kind:result.kind};
  }catch(error){
   const code=error instanceof Error?error.message:'';
   if(code==='invalid_default_date'||code==='invalid_default_account'){if(current===generation.current)show({error:true,...(code==='invalid_default_date'?t('Choose a default date from the last 15 days. Report filters can still use other dates.','เลือกวันที่เริ่มต้นภายใน 15 วันล่าสุด ตัวกรองรายงานยังใช้วันที่อื่นได้'):t('Choose an active account for the default.','เลือกบัญชีที่ใช้งานอยู่เป็นค่าเริ่มต้น'))},false);throw error}
   // Echo THEME-UX-14: point to Waiting to sync only when a preference row waits there; otherwise nothing was saved.
   const waiting=await repository.list('pending').then(rows=>rows.some(row=>row.value.command?.operation==='preference.update'),()=>false);
   if(current===generation.current)show({error:true,...(waiting?t('Preferences not saved. Retry after checking Waiting to sync.','ยังไม่บันทึกการตั้งค่า ตรวจสอบรายการรอซิงค์แล้วลองอีกครั้ง'):Object.hasOwn(patch,'themeColour')?t('Could not save the colour. Check your connection and try again.','บันทึกสีไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง'):t('Could not save preferences. Check your connection and try again.','บันทึกการตั้งค่าไม่สำเร็จ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง'))},waiting);
   throw error;
  }
  finally{flights.delete(scope);if(current===generation.current)setBusy(false);changed()}
 }
 return {save,busy,blocked:busy||!!pending,pending,pendingBlocked,message:message?(thai?message.th:message.en):'',messageError:!!message?.error};
}
