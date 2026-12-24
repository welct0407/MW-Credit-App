import {useEffect,useId,useRef,useState} from 'react';
import {ActionSheet} from './ActionSheet';
import {useAppUpdateBlock} from './app-update-safety';
import {Sheet} from './Sheet';
import {Icon} from './Icon';
import {igDmUrl} from './ig-group-url';
import {focusQuietly} from './quiet-focus';
import {igCommand,igRejectionText,normalizeIgUsername,sendIgCommand,validIgUsername,type IgAccount,type IgOperation} from './ig-accounts';
import type {CommandAccess} from './SelectedCharges';

/**
 * R226 B11 (Archie's design, section 3): the borrower's Instagram accounts on the record, an inset group of rows
 * ("@username", "Primary" on the first) with a ··· menu each (Make Primary, Open Chat, Unlink with a confirm), then Add
 * Account (a sheet with one field). Accounts Muse flagged in the borrower's group chat follow under Needs Confirmation with
 * Confirm and Not Theirs. Every change is one governed operation, online only (never queued: the list version is a live
 * read); an unknown outcome is checked under the same request before anything else (Check Again). After each change the
 * record is read again (onChanged), which brings the new list, its version and the Instagram Username. The group sits
 * inside the record's form, so the sheet holds no form of its own (Enter in the field adds).
 * B11 fixes (Echo UX-01..12): a row stays on one line (the username ellipsizes); Confirm is the tinted labelled capsule and
 * Not Theirs the quiet one in red, which asks first like Unlink; the field has the focus when Add Account opens and Add
 * Account has it back after an add; from 1051 px the inline sheet sits under the Add Account row and its refusal scrolls into
 * view; opened from Accounts to Confirm (focusPending), the page scrolls to Needs Confirmation and focuses its heading.
 */
export function BorrowerIgAccounts({access,borrowerId,thai,accounts,version,disabled=false,focusPending=false,onChanged}:{access:CommandAccess;borrowerId:string;thai:boolean;accounts:IgAccount[];version:string;disabled?:boolean;focusPending?:boolean;onChanged:()=>void}){
 const t=(en:string,th:string)=>thai?th:en,headingId=useId(),pendingId=useId(),fieldId=useId(),helpId=useId();
 const [menu,setMenu]=useState<IgAccount|null>(null),[unlink,setUnlink]=useState<IgAccount|null>(null),[reject,setReject]=useState<IgAccount|null>(null),[adding,setAdding]=useState(false);
 const [typed,setTyped]=useState(''),[fieldError,setFieldError]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[announce,setAnnounce]=useState('');
 // The command whose outcome is not known yet: kept (same request id) until its status is read.
 const [unsettled,setUnsettled]=useState<ReturnType<typeof igCommand>|null>(null),inflight=useRef(false);
 const linked=accounts.filter(row=>row.state==='linked'),pending=accounts.filter(row=>row.state==='pending');
 const blocked=disabled||busy||!!unsettled||!!access.offlineOnly;
 useAppUpdateBlock(adding||busy||!!unsettled);// a typed account, or a change not settled yet, is not dropped by an app update or the active tab (R246)
 const addButton=useRef<HTMLButtonElement>(null),field=useRef<HTMLInputElement>(null),pendingHeading=useRef<HTMLHeadingElement>(null),sheetError=useRef<HTMLParagraphElement>(null),pageError=useRef<HTMLParagraphElement>(null);
 const returnFocus=useRef(false),pendingFocused=useRef(false);
 // UX-06: the field has the focus as Add Account opens (also the inline sheet from 1051 px, which takes no focus itself).
 useEffect(()=>{if(adding)requestAnimationFrame(()=>field.current?.focus())},[adding]);
 // UX-06: after an add, Add Account has the focus back once the record has been read again (it is disabled until then).
 useEffect(()=>{if(!adding&&!blocked&&returnFocus.current){returnFocus.current=false;focusQuietly(addButton.current)}},[adding,blocked]);
 // UX-07: a refusal is scrolled into view (the inline sheet's sits under the field, below the fold on a short window).
 useEffect(()=>{if(error)(adding?sheetError:pageError).current?.scrollIntoView({block:'nearest'})},[error,adding]);
 // UX-04: opened from Accounts to Confirm, once: Needs Confirmation is scrolled to and its heading focused.
 const hasPending=pending.length>0;
 useEffect(()=>{if(focusPending&&hasPending&&!pendingFocused.current){pendingFocused.current=true;const heading=pendingHeading.current;if(heading){heading.scrollIntoView({block:'start'});heading.focus({preventScroll:true})}}},[focusPending,hasPending]);
 const done:Record<IgOperation,(name:string)=>string>={
  'borrower.ig-account-link':name=>t('@'+name+' added','เพิ่ม @'+name+' แล้ว'),
  'borrower.ig-account-unlink':name=>t('@'+name+' unlinked','เลิกเชื่อมบัญชี @'+name+' แล้ว'),
  'borrower.ig-account-set-primary':name=>t('@'+name+' is now the primary account','@'+name+' เป็นบัญชีหลักแล้ว'),
  'borrower.ig-account-confirm':name=>t('@'+name+' confirmed','ยืนยัน @'+name+' แล้ว'),
  'borrower.ig-account-reject':name=>t('@'+name+' marked as not theirs','ระบุว่า @'+name+' ไม่ใช่บัญชีของผู้กู้แล้ว'),
 };
 /** Sends one command (or reads the status of the unsettled one) and answers true when it was applied. */
 async function send(command:ReturnType<typeof igCommand>,name:string,check=false){
  if(inflight.current)return false;inflight.current=true;setBusy(true);setError('');setAnnounce('');
  try{
   const result=await sendIgCommand(access,command,check);
   if(result.kind==='synced'){setUnsettled(null);setAnnounce(done[command.operation as IgOperation](name));onChanged();return true}
   if(result.kind==='blocked'){setUnsettled(null);setError(igRejectionText(result.code,thai));if(result.code==='source_conflict'||result.code==='not_found')onChanged();return false}
   if(result.kind==='busy'){setUnsettled(null);setError(igRejectionText('command_busy',thai));return false}
   if(result.kind==='offline'){if(!check)setUnsettled(null);setError(t('Needs the network. Connect and try again.','ต้องเชื่อมต่ออินเทอร์เน็ต เชื่อมต่อแล้วลองอีกครั้ง'));return false}
   setUnsettled(command);setError(t('The result is not known yet. Check again before making another change; it is checked under the same request.','ยังไม่ทราบผล โปรดตรวจสอบอีกครั้งก่อนเปลี่ยนแปลงอื่น ระบบตรวจสอบด้วยคำขอเดิม'));return false;
  }finally{inflight.current=false;setBusy(false)}
 }
 const act=(operation:IgOperation,account:IgAccount)=>void send(igCommand(operation,borrowerId,version,{accountId:account.id}),account.username);
 async function add(){
  if(blocked)return;
  const username=normalizeIgUsername(typed);
  if(!validIgUsername(username)){setFieldError(t('Use 1 to 30 letters, numbers, periods or underscores.','ใช้ตัวอักษร ตัวเลข จุด หรือขีดล่าง 1 ถึง 30 ตัว'));document.getElementById(fieldId)?.focus();return}
  if(accounts.some(row=>row.username===username&&row.state==='linked')){setFieldError(t('@'+username+' is already linked to this borrower.','@'+username+' เชื่อมกับผู้กู้รายนี้แล้ว'));return}
  setFieldError('');
  if(await send(igCommand('borrower.ig-account-link',borrowerId,version,{username}),username)){returnFocus.current=true;setAdding(false);setTyped('')}
 }
 const openChat=(account:IgAccount)=>{const url=igDmUrl(account.username);if(url)window.open(url,'_blank','noopener,noreferrer')};
 return <section className="ig-accounts" aria-labelledby={headingId} aria-busy={busy}>
  <h3 id={headingId} className="ig-accounts-title">{t('Instagram Accounts','บัญชี Instagram')}</h3>
  <ul className="ig-accounts-group">
   {linked.map(account=><li key={account.id} className="ig-account-row" data-account-id={account.id}>
    <span className="ig-account-name" title={'@'+account.username}>@{account.username}</span>{account.primary&&<span className="ig-account-primary">{t('Primary','บัญชีหลัก')}</span>}
    <button type="button" className="ig-account-more" aria-label={t('Options for @'+account.username,'ตัวเลือกของ @'+account.username)} title={t('Options','ตัวเลือก')} aria-haspopup="dialog" disabled={blocked} onClick={()=>setMenu(account)}><Icon name="more"/></button>
   </li>)}
   <li className="ig-account-row ig-account-add-row"><button ref={addButton} type="button" className="ig-account-add" aria-haspopup="dialog" disabled={blocked} onClick={()=>{setTyped('');setFieldError('');setError('');setAdding(true)}}>{t('Add Account','เพิ่มบัญชี')}</button></li>
  </ul>
  {/* UX-07: from 1051 px the sheet is in the page, so it sits here, under the Add Account row. */}
  {adding&&<Sheet label={t('Add Account','เพิ่มบัญชี')} className="ig-account-sheet"><div className="ig-account-form">
   <div className="sheet-bar"><div className="sheet-bar-leading"><button type="button" className="sheet-bar-button" data-sheet-cancel="" disabled={busy} onClick={()=>{setAdding(false);setError('')}}>{t('Cancel','ยกเลิก')}</button></div><h2 tabIndex={-1} className="sheet-bar-title">{t('Add Account','เพิ่มบัญชี')}</h2><div className="sheet-bar-trailing"><button type="button" className="sheet-bar-button ig-account-add-submit" disabled={busy||!typed.trim()||!!unsettled} onClick={()=>void add()}>{t('Add','เพิ่ม')}</button></div></div>
   <label htmlFor={fieldId}>{t('Instagram Username','ชื่อผู้ใช้ Instagram')}<input ref={field} id={fieldId} type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done" maxLength={40} placeholder="@username" value={typed} disabled={busy} aria-invalid={fieldError?true:undefined} aria-describedby={fieldError||!linked.length?helpId:undefined} onChange={event=>{setTyped(event.target.value);setFieldError('')}} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void add()}}}/></label>
   {/* UX-12: the help line only while the borrower has no account (the first one becomes the primary). */}
   {fieldError?<p className="field-error" id={helpId}>{fieldError}</p>:!linked.length&&<p className="field-help ig-account-help" id={helpId}>{t('This account becomes the borrower\'s primary account.','บัญชีนี้จะเป็นบัญชีหลักของผู้กู้')}</p>}
   {error&&<p ref={sheetError} role="alert" className="ig-accounts-error">{error}</p>}
  </div></Sheet>}
  {pending.length>0&&<>
   <h3 id={pendingId} ref={pendingHeading} tabIndex={-1} className="ig-accounts-title">{t('Needs Confirmation','รอการยืนยัน')}</h3>
   <ul className="ig-accounts-group ig-accounts-pending" aria-labelledby={pendingId}>
    {pending.map(account=><li key={account.id} className="ig-account-row" data-account-id={account.id}>
     <span className="ig-account-name" title={'@'+account.username}>@{account.username}</span>
     <span className="ig-account-decide"><button type="button" className="secondary-button ig-account-confirm" aria-label={t('Confirm @'+account.username,'ยืนยัน @'+account.username)} disabled={blocked} onClick={()=>act('borrower.ig-account-confirm',account)}>{t('Confirm','ยืนยัน')}</button><button type="button" className="secondary-button ig-account-reject" aria-label={t('@'+account.username+' is not theirs','@'+account.username+' ไม่ใช่ของผู้กู้')} aria-haspopup="dialog" disabled={blocked} onClick={()=>setReject(account)}>{t('Not Theirs','ไม่ใช่ของผู้กู้')}</button></span>
    </li>)}
   </ul>
   <p className="field-help ig-accounts-note">{t('Seen in this borrower\'s group chat. Confirm only an account that is theirs.','พบในแชทกลุ่มของผู้กู้รายนี้ ยืนยันเฉพาะบัญชีที่เป็นของผู้กู้')}</p>
  </>}
  {!adding&&error&&<p ref={pageError} role="alert" className="ig-accounts-error">{error}</p>}
  {unsettled&&<p className="ig-accounts-unsettled">{t('Request Reference','รหัสคำขอ')}: <code>{unsettled.requestId}</code> <button type="button" className="secondary-button" disabled={busy||access.offlineOnly} onClick={()=>void send(unsettled,typeof (unsettled.inputs as any).username==='string'?(unsettled.inputs as any).username:accounts.find(row=>row.id===(unsettled.inputs as any).accountId)?.username??'',true)}>{t('Check Again','ตรวจสอบอีกครั้ง')}</button></p>}
  <p role="status" className="visually-hidden">{announce}</p>
  {menu&&<ActionSheet label={'@'+menu.username} message={'@'+menu.username} cancel={t('Cancel','ยกเลิก')} onCancel={()=>setMenu(null)} actions={[
   ...(menu.primary?[]:[{label:t('Make Primary','ตั้งเป็นบัญชีหลัก'),onSelect:()=>act('borrower.ig-account-set-primary',menu)}]),
   {label:t('Open Chat','เปิดแชท'),disabled:!igDmUrl(menu.username),onSelect:()=>openChat(menu)},
   {label:t('Unlink','เลิกเชื่อมบัญชี'),destructive:true,onSelect:()=>setUnlink(menu)},
  ]}/>}
  {unlink&&<ActionSheet message={t('Unlink @'+unlink.username+' from this borrower? Its profile photo is deleted.','เลิกเชื่อมบัญชี @'+unlink.username+' จากผู้กู้รายนี้หรือไม่ รูปโปรไฟล์จะถูกลบ')} action={t('Unlink','เลิกเชื่อมบัญชี')} cancel={t('Cancel','ยกเลิก')} onCancel={()=>setUnlink(null)} onAction={()=>{const account=unlink;setUnlink(null);act('borrower.ig-account-unlink',account)}}/>}
  {/* UX-03: Not Theirs asks first, as Unlink does (a rejected account is never suggested again); Confirm stays one tap. */}
  {reject&&<ActionSheet message={t('Mark @'+reject.username+' as not theirs? It will not be suggested again.','ระบุว่า @'+reject.username+' ไม่ใช่บัญชีของผู้กู้หรือไม่ บัญชีนี้จะไม่ถูกเสนออีก')} action={t('Not Theirs','ไม่ใช่ของผู้กู้')} cancel={t('Cancel','ยกเลิก')} onCancel={()=>setReject(null)} onAction={()=>{const account=reject;setReject(null);act('borrower.ig-account-reject',account)}}/>}
 </section>;
}
