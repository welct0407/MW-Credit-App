import {beginRequest} from './request-activity';
import {sendOnlineOnly,type OnlineOnlyResult} from './offline-sync';
import type {CommandAccess} from './SelectedCharges';

/** R226 B11 (V170): one Instagram account of a borrower on the record (details.igAccounts): linked by position (the first is
 * the primary) then pending (flagged by Muse, waiting for Confirm or Not Theirs). */
export type IgAccount={id:string;username:string;primary:boolean;state:'linked'|'pending';hasPhoto:boolean};
export type IgOperation='borrower.ig-account-link'|'borrower.ig-account-unlink'|'borrower.ig-account-set-primary'|'borrower.ig-account-confirm'|'borrower.ig-account-reject';
/** B11 follow-up (orchestrator, departure 3; client side only, pwa_ig_username_v1 unchanged): a pasted profile link
 * ((https://)(www. or m.)instagram.com/<name>, a trailing slash, query or fragment dropped) becomes <name>, and a leading "@"
 * is dropped; any other value comes back unchanged, so the server still refuses a real invalid username. */
const IG_PROFILE_URL=/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#\s]+)\/?(?:[?#]\S*)?$/i;
export function igUsernameFromInput(value:string):string{
 const text=value.trim(),url=IG_PROFILE_URL.exec(text);
 return url?url[1].replace(/^@+/,''):text.startsWith('@')?text.replace(/^@+/,''):value;
}
/** The service's rule (services/business/ig-accounts.mjs, pwa_ig_username_v1): trim, drop leading "@", lower case; a pasted
 * profile link is reduced to its username first (igUsernameFromInput). */
export const normalizeIgUsername=(value:string)=>igUsernameFromInput(value).trim().toLowerCase();
export const validIgUsername=(value:string)=>/^[a-z0-9._]{1,30}$/.test(value)&&!/^\.+$/.test(value);
export function igAccountsOf(details:any):IgAccount[]|null{
 const list=details?.igAccounts;
 return Array.isArray(list)?list.filter((row:any)=>row&&typeof row.id==='string'&&typeof row.username==='string'&&(row.state==='linked'||row.state==='pending')):null;
}
/** One account operation as a governed command: online only (never queued), the borrower as target, the list version. */
export function igCommand(operation:IgOperation,borrowerId:string,expectedVersion:string,inputs:{username:string}|{accountId:string}){
 return {requestId:crypto.randomUUID(),operation,targetId:borrowerId,expectedVersion,predecessorRequestId:null,inputs,receiptId:null};
}
export async function sendIgCommand(access:CommandAccess,command:ReturnType<typeof igCommand>,check=false):Promise<OnlineOnlyResult>{
 const done=beginRequest('save');try{return await sendOnlineOnly(access,command,{check})}finally{done()}
}
/** The reason an account operation was refused (EN, TH); null leaves the generic rejection text. */
export function igRejectionText(code:string|undefined,thai:boolean):string{
 const t=(en:string,th:string)=>thai?th:en;
 switch(code){
  case 'invalid_reference':return t('This Instagram account is already linked to another borrower.','บัญชี Instagram นี้เชื่อมกับผู้กู้รายอื่นแล้ว');
  case 'source_conflict':return t('The accounts changed since this page was opened. They have been reloaded; try again.','บัญชีเปลี่ยนไปหลังจากเปิดหน้านี้ โหลดใหม่แล้ว โปรดลองอีกครั้ง');
  case 'not_found':return t('This account or borrower no longer exists.','ไม่พบบัญชีหรือผู้กู้รายนี้แล้ว');
  case 'invalid_request':return t('Enter a valid Instagram username.','โปรดใส่ชื่อผู้ใช้ Instagram ที่ถูกต้อง');
  case 'command_busy':return t('Busy — nothing was changed. Try again.','ระบบไม่ว่าง — ยังไม่ได้เปลี่ยนแปลง โปรดลองอีกครั้ง');
  default:return t('The change was not made.','ยังไม่ได้เปลี่ยนแปลง');
 }
}
export type PendingIgAccount={id:string;borrowerId:string;username:string;borrowerName:string|null;borrowerDescription:string|null;firstSeenAt:string|null;lastSeenAt:string|null;avatarVersion?:string|null};
/** Will's flagged accounts (GET /api/ig-accounts/pending, the command service): null when they cannot be read now. */
export async function readPendingIgAccounts(access:CommandAccess,signal?:AbortSignal):Promise<{count:number;items:PendingIgAccount[]}|null>{
 // Owner sessions only (the route answers 403 to any other); a 403 here is not a sign-in failure.
 if(!access.ownerTesting||!navigator.onLine||access.offlineOnly)return null;
 const done=beginRequest('read'),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000),abort=()=>controller.abort();
 signal?.addEventListener('abort',abort);
 try{
  const token=await access.token();
  const response=await fetch(access.origin+'/api/ig-accounts/pending',{headers:{Authorization:'Bearer '+token},signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error'});
  if(response.status===401){access.authFailure(401);return null}
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data||!Array.isArray(data.items))return null;
  return {count:Number(data.count)||0,items:data.items};
 }catch{return null}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);done()}
}
