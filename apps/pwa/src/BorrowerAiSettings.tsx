import {useEffect,useId,useRef,useState} from 'react';
import {Icon} from './Icon';
import {HeaderBack} from './HeaderBack';
import {Switch} from './Switch';
import type {CommandAccess} from './SelectedCharges';
import {BORROWER_AI_SETTINGS_PATH,readOfflineDataset,refreshOfflineDataset} from './offline-dataset';
import {subscribeOfflineDataset} from './read-cache';
import {discardSavedRequest,savedRejectionMessage,syncSavedRequest,type SavedSyncResult} from './offline-sync';
import {beginRequest} from './request-activity';
import {useOnline} from './online-status';
import {useContextRefresh} from './context-refresh';
import {AI_FLAGS,aiFlagCommand,aiSettingsGroups,conflictCode,filterAiSettingsRows,pendingByBorrower,shownFlag,type AiFlag,type AiSettingsRow,type PendingState,type SavedRow} from './borrower-ai-settings';

/** Per row, this page's own state: a toggle in flight (the value it shows meanwhile), the last message, and a record read
 * after a save or a conflict (kept until the offline bundle holds a newer version of the borrower than `base`). */
type Local={busy?:{flag:AiFlag;value:boolean};error?:string;notice?:string;override?:{record:any;base:string|null}};
/** A saved change of this page being followed; direct while the toggle that saved it is still sending it (its own result
 * settles it, not the outcome event). */
type Watch={id:string;flag:AiFlag;value:boolean;name:string;direct?:boolean};

/** R210: Borrowers > AI settings (owner request, Archie D3 to D6, Echo AIM-01 to AIM-17). Every borrower of the Borrowers
 * list in its groups, with the AI Collection and AI Messages switches; each switch saves that flag for that borrower through
 * the saved-request queue (borrower.update with only that flag), online at once, offline when connected. */
export function BorrowerAiSettings({access,thai,onBack}:{access:CommandAccess;thai:boolean;onBack:()=>void}){
 const t=(en:string,th:string)=>thai?th:en,headingId=useId(),online=useOnline(),readOnly=!access.ownerTesting;
 const [rows,setRows]=useState<AiSettingsRow[]|null>(null),[loading,setLoading]=useState(true),[failed,setFailed]=useState(false);
 const [pending,setPending]=useState<Map<string,PendingState[]>>(()=>new Map()),[local,setLocal]=useState<Record<string,Local>>({});
 const [query,setQuery]=useState(''),[announcement,setAnnouncement]=useState('');
 const generation=useRef(0),active=useRef(true),watching=useRef(new Map<string,Watch>()),handled=useRef(new Set<string>()),settling=useRef(new Set<string>()),toggling=useRef(new Set<string>()),rowsRef=useRef<AiSettingsRow[]|null>(null);
 const patch=(id:string,next:Partial<Local>|((prior:Local)=>Local))=>{if(active.current)setLocal(prior=>({...prior,[id]:typeof next==='function'?next(prior[id]??{}):{...(prior[id]??{}),...next}}))};
 const flagName=(flag:AiFlag)=>flag==='aiCollectionEnabled'?'AI Collection':t('AI Messages','ข้อความ AI');
 const nameOf=(row:AiSettingsRow)=>row.name??t('Unnamed borrower','ไม่ระบุชื่อผู้กู้');
 // A newer bundle record of a borrower replaces the record this page read after a save or a conflict.
 const apply=(data:any)=>{if(!active.current||!Array.isArray(data?.items))return;const items=data.items as AiSettingsRow[];rowsRef.current=items;setRows(items);setFailed(false);
  setLocal(prior=>{let changed=false;const next={...prior};for(const row of items){const entry=next[row.id];if(entry?.override&&(row.record?.version??null)!==entry.override.base){next[row.id]={...entry,override:undefined};changed=true}}return changed?next:prior})};
 async function load(){const current=++generation.current;setLoading(true);setFailed(false);
  try{let data=await readOfflineDataset(access,BORROWER_AI_SETTINGS_PATH);
   // No complete offline bundle yet: wait for this domain's preparation when connected (the standard unavailable state otherwise).
   if(!data&&navigator.onLine&&!access.offlineOnly)data=await refreshOfflineDataset(access,BORROWER_AI_SETTINGS_PATH).catch(()=>null);
   if(current!==generation.current||!active.current)return;if(!data){setFailed(true);return}apply(data)}
  catch{if(current===generation.current&&active.current)setFailed(true)}finally{if(current===generation.current&&active.current)setLoading(false)}}
 async function readPending(){try{const list=await access.offline?.list('pending');if(!active.current)return;const next=pendingByBorrower(list as SavedRow[]|undefined);setPending(next);
  // This page's saved changes are watched (their later outcome settles the row); a blocked one is checked and dropped when
  // connected (AIM-16: revert and say why), so the borrower can be changed again.
  for(const [id,entries] of next)for(const entry of entries){if(!entry.fromPage)continue;const flag=AI_FLAGS.find(key=>typeof entry.flags[key]==='boolean');if(!flag)continue;
   if(!watching.current.has(entry.requestId)){const row=rowsRef.current?.find(item=>item.id===id);watching.current.set(entry.requestId,{id,flag,value:entry.flags[flag]===true,name:row?nameOf(row):''})}
   if(entry.state==='blocked'&&!watching.current.get(entry.requestId)?.direct&&!handled.current.has(entry.requestId)&&navigator.onLine&&!access.offlineOnly){handled.current.add(entry.requestId);void settle(entry.requestId,{kind:'blocked',code:entry.code,data:entry.outcome},true)}}
 }catch{/* the saved changes stay as last read */}}
 // biome-ignore lint/correctness/useExhaustiveDependencies: one read and one live subscription per signed-in offline repository; load and apply read refs and are recreated every render
 useEffect(()=>{active.current=true;void load();void readPending();const stop=subscribeOfflineDataset<any>(access,BORROWER_AI_SETTINGS_PATH,apply);return()=>{active.current=false;generation.current++;stop()}},[access.offline]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: listeners added once; readPending and settle read the latest state through refs
 useEffect(()=>{const saved=()=>{void readPending()};const outcome=(event:Event)=>{const detail=(event as CustomEvent).detail;void readPending();if(detail?.requestId&&watching.current.has(detail.requestId)&&!watching.current.get(detail.requestId)?.direct&&detail.code!=='request_discarded'&&(detail.kind==='synced'||detail.kind==='blocked'))void settle(detail.requestId,detail,true)};
  window.addEventListener('mw-offline-saved',saved);window.addEventListener('mw-offline-sync-outcome',outcome);window.addEventListener('online',saved);
  return()=>{window.removeEventListener('mw-offline-saved',saved);window.removeEventListener('mw-offline-sync-outcome',outcome);window.removeEventListener('online',saved)}},[]);
 useContextRefresh(true,t('Refresh AI settings','รีเฟรชการตั้งค่า AI'),()=>{void load();void readPending()},10);
 /** The current borrower record from the command service: the record, null when it no longer exists, undefined when unread. */
 async function readRecord(id:string):Promise<any|null|undefined>{
  if(!navigator.onLine||access.offlineOnly)return undefined;const done=beginRequest('read'),controller=new AbortController(),deadline=Date.now()+15000,timer=setTimeout(()=>controller.abort(),15000);
  try{const token=await access.token();const response=await fetch(access.origin+'/api/borrower-records/'+encodeURIComponent(id),{headers:{'X-MW-Wake-Deadline':String(deadline),Authorization:'Bearer '+token},signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error'});
   if(response.status===401||response.status===403){access.authFailure(response.status);return undefined}if(response.status===404)return null;if(!response.ok)return undefined;const data=await response.json();return data?.item&&typeof data.item.version==='string'?data.item:undefined}
  catch{return undefined}finally{clearTimeout(timer);done()}}
 const bundleVersion=(id:string)=>rowsRef.current?.find(row=>row.id===id)?.record?.version??null;
 /** One outcome of a saved flag change: applied (announce, keep the record as read now), refused (drop the checked change and
  * revert; a conflict re-reads the record and shows it), or still waiting (the row's saved change says what it waits for). */
 async function settle(requestId:string,result:SavedSyncResult,later=false){
  const watch=watching.current.get(requestId);if(!watch||settling.current.has(requestId))return;const {id,flag,value,name}=watch;
  settling.current.add(requestId);try{
  if(result.kind==='synced'){
   watching.current.delete(requestId);
   if(result.data?.originalOutcome?.status&&result.data.originalOutcome.status!=='applied'){patch(id,{busy:undefined,error:t('Not saved. Try again.','ยังไม่ได้บันทึก ลองอีกครั้ง')});return}
   const fresh=await readRecord(id);const base=bundleVersion(id),known=(local[id]?.override?.record??rowsRef.current?.find(row=>row.id===id)?.record)??null;
   const record=fresh??(known?{...known,[flag]:value}:null);
   patch(id,{busy:undefined,error:undefined,notice:undefined,override:record?{record,base}:undefined});
   if(active.current)setAnnouncement(thai?`${flagName(flag)} ${value?'เปิด':'ปิด'}แล้วสำหรับ ${name}`:`${flagName(flag)} ${value?'on':'off'} for ${name}`);
   void readPending();return}
  if(result.kind==='blocked'){
   const code=result.code??result.data?.originalOutcome?.code??result.data?.code;
   // Refused: nothing was applied. The change is checked with the server and dropped, so the switch reverts and can be tapped again.
   const dropped=await discardSavedRequest(access,requestId).catch(()=>null);if(dropped?.result==='discarded'||dropped?.result==='missing')watching.current.delete(requestId);else watch.direct=false;
   if(conflictCode(code)){const fresh=await readRecord(id);patch(id,{busy:undefined,error:undefined,notice:t('Changed elsewhere; reloaded. Tap again if needed.','ข้อมูลเปลี่ยนแล้ว โหลดใหม่แล้ว'),override:fresh?{record:fresh,base:bundleVersion(id)}:undefined})}
   else patch(id,{busy:undefined,notice:undefined,error:later?savedRejectionMessage({code,data:result.data},thai,'borrower.update'):t('Not saved. Try again.','ยังไม่ได้บันทึก ลองอีกครั้ง')});
   void readPending();return}
  watch.direct=false;patch(id,{busy:undefined});void readPending();
  }finally{settling.current.delete(requestId)}
 }
 async function toggle(row:AiSettingsRow,flag:AiFlag,value:boolean){
  const id=row.id,name=nameOf(row);
  // R210-AIM-22 (Chase): a synchronous guard, so two taps before the next render start one change, not two.
  if(readOnly||toggling.current.has(id)||local[id]?.busy||(pending.get(id)?.length??0)>0)return;
  toggling.current.add(id);try{
  patch(id,{busy:{flag,value},error:undefined,notice:undefined});
  let record=local[id]?.override?.record??row.record;
  // D4: online, the record is read first, so the command carries its current fields and version.
  const fresh=await readRecord(id);
  if(fresh===null){patch(id,{busy:undefined,error:t('This borrower does not exist.','ไม่พบผู้กู้รายนี้')});return}
  if(fresh){record=fresh;patch(id,{override:{record:fresh,base:bundleVersion(id)}})}
  if(!record||!Object.hasOwn(record,flag)){patch(id,{busy:undefined,error:t('Not saved. Try again.','ยังไม่ได้บันทึก ลองอีกครั้ง')});return}
  if((record[flag]===true)===value){patch(id,{busy:undefined});return}
  let command:ReturnType<typeof aiFlagCommand>;try{command=aiFlagCommand(record,flag,value,crypto.randomUUID())}catch{patch(id,{busy:undefined,error:t('Not saved. Try again.','ยังไม่ได้บันทึก ลองอีกครั้ง')});return}
  // Saved on this device before it is sent; nothing is sent when that fails (the switch reverts).
  try{if(!access.offline)throw Error('Storage unavailable');await access.offline.savePending(command.requestId,{domain:'borrower',command,borrowerLabel:name,aiSettings:true})}
  catch{patch(id,{busy:undefined,error:t('Not saved. Try again.','ยังไม่ได้บันทึก ลองอีกครั้ง')});return}
  watching.current.set(command.requestId,{id,flag,value,name,direct:true});await readPending();
  let result:SavedSyncResult;try{result=await syncSavedRequest(access,command.requestId,{fresh:true})}catch{result={kind:'queued'}}
  await settle(command.requestId,result);
  }finally{toggling.current.delete(id)}
 }
 async function check(requestId:string,id:string){patch(id,{error:undefined});let result:SavedSyncResult;try{result=await syncSavedRequest(access,requestId)}catch{result={kind:'queued'}}if(watching.current.has(requestId))await settle(requestId,result,true);else void readPending()}
 const visible=rows?filterAiSettingsRows(rows,query):[];
 const groupTitle=(key:string)=>key==='active'?t('Active Borrowers','ผู้กู้ที่มีสินเชื่อ'):key==='inactive'?t('Inactive Borrowers','ผู้กู้ที่ไม่มีสินเชื่อ'):t('Loan status unavailable','ไม่มีข้อมูลสถานะสินเชื่อ');
  // AIM-19: the row's sync or error line first, then the permanent "No Instagram" note when it applies.
  const status=(row:AiSettingsRow)=>{const line=syncLine(row),noInstagram=!String(row.record?.instagramUsername??'').trim();
  return line||noInstagram?<>{line}{noInstagram&&<p className="ai-settings-line">{t('No Instagram','ไม่มี Instagram')}</p>}</>:null};
  const syncLine=(row:AiSettingsRow)=>{const entry=local[row.id]??{},saved=pending.get(row.id)??[],blocked=saved.find(item=>item.state==='blocked'),unknown=saved.find(item=>item.state==='unknown');
  if(entry.error)return <p role="alert" className="ai-settings-line ai-settings-error">{entry.error}</p>;
  if(entry.notice)return <p className="ai-settings-line ai-settings-notice">{entry.notice}</p>;
  if(blocked)return <p role="alert" className="ai-settings-line ai-settings-error">{savedRejectionMessage({code:blocked.code,data:blocked.outcome},thai,blocked.operation)}</p>;
  if(unknown&&!entry.busy)return <p className="ai-settings-line">{t('Outcome unknown','ยังไม่ทราบผล')} <button type="button" className="secondary-button ai-settings-check" disabled={!online||!!access.offlineOnly} onClick={()=>void check(unknown.requestId,row.id)}>{t('Check','ตรวจสอบ')}</button></p>;
  if(saved.length&&!entry.busy)return <p className="ai-settings-line">{t('Waiting to sync','รอซิงค์')}</p>;
  return null};
 const cell=(row:AiSettingsRow,flag:AiFlag)=>{const entry=local[row.id]??{},saved=pending.get(row.id),record=entry.override?.record??row.record,value=entry.busy?.flag===flag?entry.busy.value:shownFlag(record,saved,flag);
  // AIM-20: a record read before V161 carries no AI Messages flag yet.
  if(value===undefined){const unavailable=t('Not available yet','ยังไม่พร้อมใช้งาน');return <td className="ai-settings-cell"><span role="img" title={unavailable} aria-label={unavailable}>—</span></td>}
  return <td className="ai-settings-cell"><Switch checked={value} busy={entry.busy?.flag===flag} disabled={readOnly||!!entry.busy||(saved?.length??0)>0} aria-label={(flag==='aiCollectionEnabled'?'AI Collection':t('AI Messages','ข้อความ AI'))+', '+nameOf(row)} onChange={next=>void toggle(row,flag,next)}/></td>};
 return <section className="standalone-records borrower-ai-settings" aria-labelledby={headingId}>
  <div className="related-loans-heading root-record-heading"><HeaderBack navigationKey="borrower-ai-settings" className="icon-action" aria-label={t('Back to Borrowers','กลับไปที่รายชื่อผู้กู้')} onClick={onBack}><Icon name="back"/></HeaderBack><h2 id={headingId}>{t('AI Settings','ตั้งค่า AI')}</h2></div>
  <label className="ai-settings-search">{t('Search borrowers','ค้นหาผู้กู้')}<input type="search" autoComplete="off" value={query} onChange={event=>setQuery(event.target.value)}/></label>
  {readOnly&&<p className="field-help">{t('View only.','ดูได้อย่างเดียว')}</p>}
  <p className="visually-hidden" role="status" aria-live="polite">{announcement}</p>
  {rows===null?loading?<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>:failed?<div className="live-empty" role="alert"><p>{t('AI settings unavailable. Try again.','ไม่สามารถโหลดการตั้งค่า AI ลองอีกครั้ง')}</p><button type="button" className="secondary-button" onClick={()=>void load()}>{t('Try Again','ลองอีกครั้ง')}</button></div>:null
  :!visible.length?<p className="live-empty">{query.trim()?t('No matching borrowers.','ไม่พบผู้กู้ที่ตรงกับการค้นหา'):t('No visible borrower records.','ไม่พบรายการผู้กู้ที่แสดงได้')}</p>
  :aiSettingsGroups(visible).map(group=><div key={group.key} className="ai-settings-group">
   {/* AIM-04: the group heading carries the column labels on its line (shown); the table's own header row is for assistive technology. */}
   <div className={'record-group-heading ai-settings-heading group-'+group.key}><h3 id={headingId+group.key}>{groupTitle(group.key)} <strong>{group.rows.length}</strong></h3><span className="ai-settings-column" aria-hidden="true">AI Collection</span><span className="ai-settings-column" aria-hidden="true">{t('AI Messages','ข้อความ AI')}</span></div>
   <table className="ai-settings-table" aria-labelledby={headingId+group.key}>{/* AIM-18: the hidden header row sets no widths; the columns do (as the heading grid above). */}<colgroup><col/><col className="ai-settings-col"/><col className="ai-settings-col-last"/></colgroup><thead className="visually-hidden"><tr><th scope="col">{t('Borrower','ผู้กู้')}</th><th scope="col">AI Collection</th><th scope="col">{t('AI Messages','ข้อความ AI')}</th></tr></thead><tbody>
    {group.rows.map(row=><tr key={row.id} data-record-id={row.id} aria-busy={!!local[row.id]?.busy||undefined} className={'ai-settings-row'+(group.key==='inactive'?' inactive':'')}><th scope="row" className="ai-settings-name"><span>{nameOf(row)}</span>{status(row)}</th>{cell(row,'aiCollectionEnabled')}{cell(row,'aiMessagesEnabled')}</tr>)}
   </tbody></table>
  </div>)}
 </section>;
}
