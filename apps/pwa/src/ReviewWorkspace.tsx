import React,{useEffect,useRef,useState} from 'react';
import {useAppUpdateBlock} from './app-update-safety';
import {BorrowerTypeahead,type BorrowerOption} from './BorrowerTypeahead';
import {useContextRefresh} from './context-refresh';
import {displayTimestamp} from './display-date';
import {wholeBaht} from './display-money';
import {HeaderBack} from './HeaderBack';
import {Icon,type IconName} from './Icon';
import {readCachedBlob,readCachedJson} from './read-cache';
import type {CommandAccess} from './SelectedCharges';
import {LIST_POLL_MS,NOT_USED,PILL,POLL_MS,RECHECK_CODE,REVIEW_PATH,answerOutcome,answerRequest,awaitingResult,canAnswer,createAnswer,decidedBy,doneGroups,doneLine,isReviewItem,itemPath,lateBanner,listPollDue,mineLine,mineState,mineWord,waitingSeen,offers,optionChoices,resultWord,reviewListResult,shouldPoll,timeLeft,todoCount,todoGroups,waitingLine,
 type AnswerOutcome,type ReviewAnswer,type ReviewItem} from './review-items';

// R202 Review page (UX_Design.md): the reviewer's requests and held slips, the same ones the agent sent to Instagram. The
// first answer, here or there, settles a request. An answer is online only: it is sent directly, never stored in the offline
// queue, and a result that is not known is checked again under the same request id.
type Access=Pick<CommandAccess,'origin'|'token'|'authFailure'|'offline'|'offlineOnly'|'awaitStartup'>;
type Summary={reviewer:boolean;count?:number};
type Action={code:string;heading:string;lines:string[];button:string;danger?:boolean;borrowerId?:string;confirm:boolean};
const bangkok=(options:Intl.DateTimeFormatOptions,locale='en-GB')=>new Intl.DateTimeFormat(locale,{timeZone:'Asia/Bangkok',...options});
const clock=(value:string|null|undefined)=>{const ms=value?Date.parse(value):Number.NaN;return Number.isFinite(ms)?bangkok({hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(ms):''};
const dayKey=(ms:number)=>bangkok({year:'numeric',month:'2-digit',day:'2-digit'},'en-CA').format(ms);
const dayTitle=(day:string,now:number,thai:boolean)=>{const date=bangkok({day:'numeric',month:'short'},thai?'th-TH':'en-GB').format(Date.parse(day+'T12:00:00+07:00'));
 return day===dayKey(now)?(thai?'วันนี้ ':'Today, ')+date:day===dayKey(now-86400000)?(thai?'เมื่อวาน ':'Yesterday, ')+date:date};
/** A 403 on a review read means "not a reviewer", never "signed out": only 401 reaches the session. */
const reviewAccess=(access:Access):Access=>({...access,authFailure:status=>{if(status===401)access.authFailure(401)}});

// One object URL per slip for the signed-in reviewer, so a row's thumbnail, the detail and the viewer share one read.
const images=new Map<string,string>();let imagesOwner='';
function ownImages(owner:string){if(owner===imagesOwner)return;for(const url of images.values())URL.revokeObjectURL(url);images.clear();imagesOwner=owner}
function useReceipt(access:Access,item:ReviewItem|null,attempt=0){
 const id=item?.hasImage?item.id:null,[state,setState]=useState<{id:string|null;url:string|null;failed:boolean}>({id,url:id?images.get(id)??null:null,failed:false});
 // biome-ignore lint/correctness/useExhaustiveDependencies: reads once per slip and retry; access is rebuilt every render
 useEffect(()=>{if(!id){setState({id:null,url:null,failed:false});return}const saved=images.get(id);if(saved&&!attempt){setState({id,url:saved,failed:false});return}
  let active=true;const controller=new AbortController();setState({id,url:null,failed:false});
  const show=(blob:Blob)=>{if(!active)return;const previous=images.get(id);if(previous)URL.revokeObjectURL(previous);const url=URL.createObjectURL(blob);images.set(id,url);setState({id,url,failed:false})};
  void(async()=>{try{const {response,data}=await readCachedBlob(reviewAccess(access),itemPath(id)+'/receipt',{signal:controller.signal,onCached:show});if(!response.ok)throw Error();show(data)}catch{if(active&&!images.has(id))setState({id,url:null,failed:true})}})();
  return()=>{active=false;controller.abort()}},[id,attempt]);
 return state.id===id?state:{id,url:null,failed:false};
}
function useOnline(access:Access){const [online,setOnline]=useState(()=>navigator.onLine);useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}},[]);return online&&!access.offlineOnly}

const borrowerOf=(item:ReviewItem,thai:boolean)=>(thai?item.facts.borrowerName?.th||item.facts.borrowerName?.en:item.facts.borrowerName?.en||item.facts.borrowerName?.th)||(thai?'ไม่ทราบผู้กู้':'Borrower not known');
const amountOf=(item:ReviewItem)=>item.facts.amount==null||item.facts.amount===''?'—':wholeBaht(item.facts.amount);
const transferOf=(item:ReviewItem,thai:boolean)=>[item.facts.transferAt?displayTimestamp(item.facts.transferAt,thai):'',item.facts.account].filter(Boolean).join(' · ');
const linesOf=(value:{en:string[];th:string[]}|undefined,thai:boolean)=>((thai?value?.th:value?.en)??[]).filter(line=>typeof line==='string'&&line.trim());

function Thumb({access,item}:{access:Access;item:ReviewItem}){const receipt=useReceipt(access,item);
 return <span className="review-thumb" aria-hidden="true">{receipt.url?<img src={receipt.url} alt=""/>:<Icon name="review"/>}</span>}
function Pill({item,thai}:{item:ReviewItem;thai:boolean}){const label=PILL[item.kind];return <span className={'review-pill review-pill-'+item.kind}>{thai?label.th:label.en}</span>}
/** R215 (MINE-02, MINE-05): the pill of an open item, the same on its row and its detail. My own answer: solid green with a
 * tick, "You approved"; another reviewer's answer still with the agent: grey with their name; otherwise the kind. */
function StatePill({item,thai}:{item:ReviewItem;thai:boolean}){const own=mineState(item),other=item.decision.by?.name;
 if(own==='mine-waiting')return <span className="review-pill review-pill-mine"><Icon name="confirm"/>{mineLine(item,thai,'')}</span>;
 if(own==='other-waiting'&&other)return <span className="review-pill review-pill-other"><Icon name="clock"/>{thai?other+' ตอบแล้ว':other+' answered'}</span>;
 return <Pill item={item} thai={thai}/>}

function Viewer({url,item,thai,actions,onClose}:{url:string;item:ReviewItem;thai:boolean;actions:React.ReactNode;onClose:()=>void}){
 const t=(en:string,th:string)=>thai?th:en,dialog=useRef<HTMLDialogElement>(null),[turn,setTurn]=useState(0),[zoom,setZoom]=useState(false),tapped=useRef(0);
 useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close()}},[]);
 return <dialog ref={dialog} className="review-viewer" aria-label={t('Receipt full screen','สลิปเต็มจอ')} onClose={onClose}>
  <div className="review-viewer-bar"><button type="button" aria-label={t('Close','ปิด')} title={t('Close','ปิด')} onClick={onClose}><Icon name="close"/></button><span className="review-viewer-title">{borrowerOf(item,thai)} · {amountOf(item)}</span>
   <button type="button" aria-label={t('Rotate','หมุน')} title={t('Rotate','หมุน')} onClick={()=>setTurn(value=>(value+90)%360)}><Icon name="refresh"/></button>
   <button type="button" aria-pressed={zoom} aria-label={t('Zoom','ขยาย')} title={t('Zoom','ขยาย')} onClick={()=>setZoom(value=>!value)}><Icon name={zoom?'decrease':'increase'}/></button></div>
  {/* A double tap on the picture toggles the zoom; the Zoom button above is the keyboard control (the picture is out of the tab order). */}
  <div className={'review-viewer-stage'+(zoom?' zoomed':'')}><button type="button" tabIndex={-1} className="review-viewer-image" aria-label={t('Receipt image; double tap to zoom','ภาพสลิป แตะสองครั้งเพื่อขยาย')} onClick={()=>{const now=Date.now();if(now-tapped.current<350){setZoom(value=>!value);tapped.current=0}else tapped.current=now}}><img src={url} alt="" style={{transform:'rotate('+turn+'deg)'}}/></button></div>
  <div className="review-viewer-sheet"><p className="review-viewer-facts"><strong>{amountOf(item)}</strong> · {borrowerOf(item,thai)}<br/>{transferOf(item,thai)}</p><div className="review-viewer-actions">{actions}</div></div>
 </dialog>;
}

export function ReviewWorkspace({access,thai,owner,selectedId,onSelect,onSummary,onReceive,onCollection,visible=true}:{access:Access;thai:boolean;owner:string;selectedId:string|null;onSelect:(id:string|null)=>void;onSummary:(summary:Summary)=>void;onReceive:(borrowerId:string|null)=>void;
 /** R215 (LINK): open this borrower's Collection details; the shell keeps this page mounted (visible=false) and returns to `target`. */
 onCollection?:(borrower:{id:string;name:string},target:Element)=>void;visible?:boolean}){
 ownImages(owner);
 const t=(en:string,th:string)=>thai?th:en,mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const [items,setItems]=useState<ReviewItem[]|null>(null),[listError,setListError]=useState(false),[tab,setTab]=useState<'todo'|'done'>('todo'),[now,setNow]=useState(()=>Date.now());
 const [detail,setDetail]=useState<ReviewItem|null>(null),[missing,setMissing]=useState(false),[retry,setRetry]=useState(0),[viewer,setViewer]=useState(false);
 const [picked,setPicked]=useState<string|null>(null),[borrower,setBorrower]=useState<{id:string;name:string;second:string|null}|null>(null);
 const [action,setAction]=useState<Action|null>(null),[busy,setBusy]=useState(false),[unsettled,setUnsettled]=useState(false),[error,setError]=useState(''),[late,setLate]=useState<Extract<AnswerOutcome,{kind:'late'}>|null>(null),[notice,setNotice]=useState('');
 const answer=useRef<ReviewAnswer|null>(null),inflight=useRef(false),listGeneration=useRef(0),itemGeneration=useRef(0),summary=useRef(onSummary);summary.current=onSummary;
 const online=useOnline(access);useAppUpdateBlock(busy||unsettled);
 const item=selectedId?(detail?.id===selectedId?detail:items?.find(row=>row.id===selectedId)??null):null,detailNow=useRef(detail);detailNow.current=detail;
 const receipt=useReceipt(access,item,retry);

 async function loadList(){const current=++listGeneration.current;
  const apply=(data:any,status=200)=>{const result=reviewListResult(status,data);if(!mounted.current||current!==listGeneration.current||!result)return !!result;
   if(!result.reviewer){summary.current({reviewer:false});return true}setItems(result.items);setListError(false);summary.current({reviewer:true,count:todoCount(result.items)});return true};
  // R217 (PR #456, iPad): the saved copy paints only while no list is shown. It can arrive after an answer's own update
  // (settle) when the network read never settles (a 503), and would put the answered row and the old count back.
  // PR #477 (iPhone WebKit): a failed read (5xx) also falls back to the saved copy; with a list shown it is the same stale
  // copy, so it is not applied either (it put the answered row and the old count back after settle): the read failed.
  try{const {response,data,fromCache}=await readCachedJson<any>(reviewAccess(access),REVIEW_PATH,{onCached:data=>{if(itemsNow.current===null)apply(data)}});if(fromCache&&itemsNow.current!==null||!apply(data,response.status))throw Error()}
  catch(caught){if(!mounted.current||current!==listGeneration.current)return;if(caught instanceof Error&&caught.message==='Read authorization denied')summary.current({reviewer:false});else setListError(true)}}
 async function loadItem(id:string){const current=++itemGeneration.current;
  const apply=(data:any)=>{if(mounted.current&&current===itemGeneration.current&&isReviewItem(data?.item)&&data.item.id===id){setDetail(data.item);setMissing(false);return true}return false};
  // R217: likewise the saved copy of an item paints only while that item's detail is not shown (a poll read after an answer).
  try{const {response,data}=await readCachedJson<any>(reviewAccess(access),itemPath(id),{onCached:data=>{if(detailNow.current?.id!==id)apply(data)}});if(!mounted.current||current!==itemGeneration.current)return;if(response.status===404)setMissing(true);else apply(data)}
  catch(caught){if(mounted.current&&current===itemGeneration.current&&caught instanceof Error&&caught.message==='Read authorization denied')summary.current({reviewer:false})}}
 const refresh=()=>{setNow(Date.now());void loadList();if(selectedId)void loadItem(selectedId)},latestRefresh=useRef(refresh);latestRefresh.current=refresh;
 // The list on entry, on return to the app and every 30 seconds while the page is open.
 useEffect(()=>{latestRefresh.current();const again=()=>{if(document.visibilityState==='visible')latestRefresh.current()},timer=setInterval(again,30000);window.addEventListener('focus',again);document.addEventListener('visibilitychange',again);return()=>{clearInterval(timer);window.removeEventListener('focus',again);document.removeEventListener('visibilitychange',again)}},[]);
 // biome-ignore lint/correctness/useExhaustiveDependencies: one detail read per opened item; loadItem is recreated every render
 useEffect(()=>{setDetail(null);setMissing(false);setViewer(false);setPicked(null);setBorrower(null);setAction(null);setUnsettled(false);setError('');setLate(null);setNotice('');setRetry(0);answer.current=null;if(selectedId)void loadItem(selectedId);return()=>{itemGeneration.current++}},[selectedId]);
 // The poll rule: every two seconds (R203; five in R202) while the answer waits for its result; the list follows when the wait ends.
 const polling=shouldPoll(item);
 // biome-ignore lint/correctness/useExhaustiveDependencies: the timer follows the poll rule and the opened item; the loaders are recreated every render
 useEffect(()=>{if(!polling||!selectedId)return;const timer=setInterval(()=>{setNow(Date.now());if(document.visibilityState==='visible'&&navigator.onLine)void loadItem(selectedId)},POLL_MS);return()=>{clearInterval(timer);void loadList()}},[polling,selectedId]);
 // R215: while the list shows a row this user answered under two minutes ago it is read again every five seconds.
 // (The two minutes run from when this device first saw the row waiting, on its own clock.)
 const waitingFirst=useRef<Record<string,number>>({}),itemsNow=useRef(items);itemsNow.current=items;waitingFirst.current=waitingSeen(waitingFirst.current,items??[],Date.now());
 const fastList=visible&&!selectedId&&listPollDue(items??[],Date.now(),waitingFirst.current);
 // biome-ignore lint/correctness/useExhaustiveDependencies: the timer follows the rule above; loadList is recreated every render
 useEffect(()=>{if(!fastList)return;const timer=setInterval(()=>{setNow(Date.now());if(document.visibilityState==='visible'&&navigator.onLine)void loadList()},LIST_POLL_MS);return()=>clearInterval(timer)},[fastList]);
 // R215: during a visit to Collection (visible=false) the header refresh belongs to Collection.
 useContextRefresh(visible&&!action&&!busy,t('Refresh Review','โหลดรายการตรวจสลิปใหม่'),refresh);

 const needsNetwork=t('Needs the network. Connect and confirm again.','ต้องเชื่อมต่ออินเทอร์เน็ต เชื่อมต่อแล้วยืนยันอีกครั้ง');
 async function send(){if(inflight.current||!answer.current)return;if(!navigator.onLine||access.offlineOnly){setError(needsNetwork);return}
  inflight.current=true;setBusy(true);setError('');let outcome:AnswerOutcome;const sent=answer.current;
  try{const {path,body}=answerRequest(sent),response=await fetch(access.origin+path,{method:'POST',headers:{Authorization:'Bearer '+await access.token(),'Content-Type':'application/json'},body,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
   if(response.status===401){access.authFailure(401);return}outcome=answerOutcome(response.status,await response.json().catch(()=>null))}
  catch{outcome={kind:'unknown'}}finally{inflight.current=false;if(mounted.current)setBusy(false)}
  if(!mounted.current||answer.current!==sent)return;
  const settle=(next:ReviewItem|null)=>{answer.current=null;setAction(null);setUnsettled(false);setPicked(null);setBorrower(null);setViewer(false);if(next){setDetail(next);
    // R215 (IMPL-04): the answered row and the counts (tab, bottom bar) follow at once, before the list is read again.
    const list=itemsNow.current?.map(row=>row.id===next.id?next:row);if(list){setItems(list);summary.current({reviewer:true,count:todoCount(list)})}}else void loadItem(sent.itemId);void loadList()};
  if(outcome.kind==='sent'){settle(outcome.item);return}
  if(outcome.kind==='late'){settle(outcome.item);setLate(outcome);return}
  if(outcome.kind==='refused'){settle(outcome.item);setNotice(outcome.code==='borrower_not_eligible'?t('This borrower cannot be used for this slip. Nothing changed.','ใช้ผู้กู้นี้กับสลิปนี้ไม่ได้ ไม่มีการเปลี่ยนแปลง'):outcome.code==='designation_closed'?t('A borrower can no longer be named for this slip. Nothing changed.','ระบุผู้กู้สำหรับสลิปนี้ไม่ได้แล้ว ไม่มีการเปลี่ยนแปลง'):t('This choice is no longer offered; the request changed. Nothing was recorded.','ตัวเลือกนี้ไม่มีแล้ว คำขอมีการเปลี่ยนแปลง ไม่ได้บันทึกรายการ'));return}
  if(outcome.kind==='denied'){summary.current({reviewer:false});return}
  if(outcome.kind==='gone'){settle(null);setNotice(t('This item is no longer listed.','ไม่มีรายการนี้แล้ว'));return}
  if(outcome.kind==='busy'){setUnsettled(false);setError(t('The service is busy. Nothing was applied; confirm again.','ระบบกำลังทำงาน ยังไม่มีการดำเนินการ โปรดยืนยันอีกครั้ง'));return}
  if(outcome.kind==='invalid'){answer.current=null;setUnsettled(false);setError(t('The answer could not be sent. Go back and try again.','ส่งคำตอบไม่ได้ กลับไปแล้วลองอีกครั้ง'));return}
  setUnsettled(true);setError(t('The result is not known yet. Check again before doing anything else; it is checked under the same request.','ยังไม่ทราบผล โปรดตรวจสอบอีกครั้งก่อนทำรายการอื่น ระบบตรวจสอบด้วยคำขอเดิม'));
 }
 /** One request id per confirmed answer: Confirm again and Check again send the same one. */
 function submit(next:Action){if(!item||inflight.current)return;if(!answer.current||answer.current.itemId!==item.id||answer.current.code!==next.code||answer.current.borrowerId!==next.borrowerId)answer.current=createAnswer(item.id,next.code,crypto.randomUUID(),next.borrowerId);void send()}
 const start=(next:Action)=>{setError('');setNotice('');setLate(null);setAction(next);setViewer(false);if(!next.confirm)submit(next)};

 const groups=todoGroups(items??[]),done=doneGroups(items??[],now,dayKey),count=todoCount(items??[]);
 const tabs=<div className="review-tabs" role="tablist" aria-label={t('Review lists','รายการตรวจสลิป')}>{(['todo','done'] as const).map(id=>
  <button key={id} type="button" role="tab" id={'review-tab-'+id} aria-selected={tab===id} aria-controls="review-panel" onClick={()=>setTab(id)}>{id==='todo'?t('To Do','รอตรวจ'):t('Done','เสร็จแล้ว')}{id==='todo'&&count>0&&<span className="review-tab-count">{count}</span>}</button>)}</div>;
 const row=(entry:ReviewItem)=>{const left=timeLeft(entry,now,thai),held=entry.kind==='hold',own=mineState(entry);
  return <li key={entry.id}><button type="button" className="review-row" data-review-id={entry.id} onClick={()=>onSelect(entry.id)}><Thumb access={access} item={entry}/>
   <span className="review-row-main"><strong>{borrowerOf(entry,thai)}</strong><span>{held?linesOf(entry.facts.lines,thai)[0]??(thai?entry.notice.th:entry.notice.en):transferOf(entry,thai)}</span>{awaitingResult(entry)&&<span className="review-row-wait"><Icon name="clock"/>{own==='mine-waiting'?t('Answered ','ตอบเมื่อ ')+clock(entry.decision.requestedAt):t('Answered; result pending','ตอบแล้ว รอผล')}</span>}</span>
   <span className="review-row-side"><StatePill item={entry} thai={thai}/><strong>{amountOf(entry)}</strong>{held?<span>{t('Since ','ตั้งแต่ ')+clock(entry.createdAt)}</span>:left&&own!=='mine-waiting'&&<span className={left.urgent?'review-urgent':undefined}>{left.urgent&&<Icon name="clock"/>}{left.text}</span>}</span></button></li>};
 const doneRow=(entry:ReviewItem)=>{const word=resultWord(entry),mine=mineState(entry)==='mine-applied';
  return <li key={entry.id}><button type="button" className={'review-row review-done-row'+(mine?' review-done-mine':'')} data-review-id={entry.id} onClick={()=>onSelect(entry.id)}><span className={'review-result-icon review-tone-'+word.tone} aria-hidden="true"><Icon name={word.icon as IconName}/></span>
   <span className="review-row-main"><strong>{borrowerOf(entry,thai)} · <span className={'review-tone-'+word.tone}>{thai?word.th:word.en}</span></strong><span>{doneLine(entry,thai,clock(entry.closedAt))}</span></span><span className="review-row-side">{mine&&<span className="review-pill review-pill-mine"><Icon name="confirm"/>{t('Yours','ของคุณ')}</span>}<strong>{amountOf(entry)}</strong></span></button></li>};

 if(!selectedId)return <section className="review-workspace" aria-label={t('Review','ตรวจสลิป')}>{tabs}
  <div id="review-panel" role="tabpanel" aria-labelledby={'review-tab-'+tab}>
  {listError&&<p className="review-banner review-banner-warn" role="alert">{online?t('The list could not be loaded. Refresh to try again.','โหลดรายการไม่ได้ กรุณารีเฟรชเพื่อลองอีกครั้ง'):t('Offline: showing the list saved on this device. Answers need the network.','ออฟไลน์: แสดงรายการที่บันทึกไว้ในอุปกรณ์ การตอบต้องเชื่อมต่ออินเทอร์เน็ต')}</p>}
  {items===null?!listError&&<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>:tab==='todo'?<>
   <p className="review-intro">{t('The same slips as your Instagram, soonest deadline first. Answer here or there; the first answer counts.','สลิปชุดเดียวกับใน Instagram เรียงตามเวลาที่เหลือน้อยที่สุด ตอบในแอปหรือใน Instagram ก็ได้ คำตอบแรกจะถูกใช้')}</p>
   {!groups.needs.length&&!groups.held.length&&!groups.answered.length&&<p className="live-empty review-empty">{t('Nothing to review.','ไม่มีสลิปรอตรวจ')}</p>}
   {groups.needs.length>0&&<><h2 className="record-group-heading">{t('Needs Your Answer','รอคำตอบของคุณ')}</h2><ul className="review-list">{groups.needs.map(row)}</ul></>}
   {groups.held.length>0&&<><h2 className="record-group-heading">{t('Held: Cannot Be Approved','พักไว้: อนุมัติไม่ได้')}</h2><ul className="review-list">{groups.held.map(row)}</ul></>}
   {groups.answered.length>0&&<><h2 className="record-group-heading review-group-mine">{t('Answered by You · Being Applied','คุณตอบแล้ว · กำลังดำเนินการ')}</h2><ul className="review-list">{groups.answered.map(row)}</ul></>}
  </>:<>
   {!done.length&&<p className="live-empty review-empty">{t('Nothing answered in the last 7 days.','ไม่มีรายการที่ตอบแล้วใน 7 วันที่ผ่านมา')}</p>}
   {done.map(group=><React.Fragment key={group.day}><h2 className="record-group-heading">{dayTitle(group.day,now,thai)}</h2><ul className="review-list">{group.items.map(doneRow)}</ul></React.Fragment>)}
   <p className="review-intro">{t('Open a row to see the slip and what was recorded. Older results stay under Payments.','เปิดแถวเพื่อดูสลิปและรายการที่บันทึก ผลที่เก่ากว่านี้อยู่ในหน้ารับชำระ')}</p>
  </>}</div></section>;

 const back=()=>onSelect(null),backLabel=t('Back to List','กลับไปที่รายการ');
 if(!item)return <section className="borrower-record review-detail" aria-label={t('Review item','รายการตรวจสลิป')}><div className="related-loans-heading"><HeaderBack navigationKey="review-detail" className="icon-action" aria-label={backLabel} onClick={back}><Icon name="back"/></HeaderBack><h2>{t('Review','ตรวจสลิป')}</h2></div>
  {missing?<p className="review-banner review-banner-warn" role="alert">{t('This item is no longer listed.','ไม่มีรายการนี้แล้ว')}</p>:<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>}</section>;

 const name=borrowerOf(item,thai),amount=amountOf(item),hold=item.kind==='hold',open=item.state==='open',locked=awaitingResult(item),answering=canAnswer(item);
 const title=hold?t('Held slip','สลิปที่พักไว้'):item.kind==='manual'?t('Record in App','บันทึกเองในแอป'):item.kind==='options'?t('Choose an Option','เลือกวิธี'):item.kind==='close'?t('Approve Loan Close','อนุมัติปิดสินเชื่อ'):t('Approve or reject','อนุมัติหรือปฏิเสธ');
 const approval=item.approvalAction?(thai?item.approvalAction.th:item.approvalAction.en):'';
 const factLines=[name+' · '+amount,transferOf(item,thai)].filter(Boolean);
 const reject:Action=hold?{code:'reject',confirm:true,danger:true,heading:t('Clear this slip? Nothing is recorded. Record it yourself first if it is a real payment.','ล้างสลิปนี้? จะไม่บันทึกรายการ หากเป็นการชำระจริงให้บันทึกเองก่อน'),lines:factLines,button:t('Clear (Reject)','ล้าง (ปฏิเสธ)')}
  :{code:'reject',confirm:true,danger:true,heading:t('Record nothing for this slip?','ไม่บันทึกสลิปนี้?'),lines:factLines,button:t('Reject','ปฏิเสธ')};
 const approve:Action=item.kind==='close'?{code:'yes',confirm:true,heading:approval?t(approval.charAt(0).toUpperCase()+approval.slice(1)+'?',approval+'?'):t('Close the loan now?','ปิดสินเชื่อทันที?'),lines:[...factLines,t('It cannot be reopened here.','เปิดใหม่จากที่นี่ไม่ได้')],button:t('Close Loan','ปิดสินเชื่อ')}
  :{code:'yes',confirm:true,heading:t('Record '+amount+' for '+name+'?','บันทึกการชำระ '+amount+' ของ '+name+'?'),lines:[...factLines,approval&&t('If you approve: ','หากอนุมัติ: ')+approval].filter(Boolean) as string[],button:t('Approve '+amount,'อนุมัติ '+amount)};
 const choices=optionChoices(item),chosen=choices.find(choice=>choice.code===picked)??null,chosenLabel=chosen?(thai?chosen.label.th:chosen.label.en):'';
 // RV-CONF-04: the amount the choice uses and its short name on the button; the card repeats that due today is paid first.
 const remainder=item.facts.remainder?wholeBaht(item.facts.remainder):'',dueFirst=(thai?item.facts.dueFirst?.th:item.facts.dueFirst?.en)??'',chosenShort=chosen?.short?(thai?chosen.short.th:chosen.short.en):'';
 const option:Action|null=chosen?{code:chosen.code,confirm:true,heading:chosenLabel,lines:[...factLines,dueFirst,remainder&&t('Remaining '+remainder+': ','ยอดคงเหลือ '+remainder+': ')+chosenLabel].filter(Boolean) as string[],
  button:remainder&&chosenShort?t('Confirm ','ยืนยัน ')+remainder+': '+chosenShort:t('Confirm: ','ยืนยัน: ')+chosenLabel}:null;
 const recheck=item.choices.find(choice=>choice.code===RECHECK_CODE);
 const designate:Action|null=borrower?{code:'designate',confirm:true,borrowerId:borrower.id,heading:t('Check this slip again for '+borrower.name+'?','ตรวจสลิปนี้ใหม่สำหรับ '+borrower.name+'?'),lines:[...factLines,borrower.second??''].filter(Boolean),button:t('Use This Borrower','ใช้ผู้กู้นี้')}:null;
 const offline=!online,blocked=busy||offline;

 if(action&&(action.confirm||unsettled||error))return <section className="borrower-record review-detail review-confirm" aria-label={action.heading} aria-busy={busy}>
  <div className="related-loans-heading"><HeaderBack navigationKey="review-confirm" className="icon-action" disabled={busy||unsettled} aria-label={t('Back to Details','กลับไปที่รายละเอียด')} onClick={()=>{answer.current=null;setAction(null);setError('')}}><Icon name="back"/></HeaderBack><h2>{action.heading}</h2></div>
  <div className="review-card">{action.lines.map(line=><p key={line}>{line}</p>)}</div>
  {error&&<p role="alert" className="review-banner review-banner-warn">{error}</p>}{offline&&!error&&<p className="field-help" role="status">{needsNetwork}</p>}
  {unsettled&&answer.current&&<p>{t('Request Reference','รหัสคำขอ')}: <code>{answer.current.requestId}</code></p>}
  <div className="form-sticky-actions review-actions"><button type="button" className="secondary-button" disabled={busy||unsettled} onClick={()=>{answer.current=null;setAction(null);setError('')}}>{t('Back','กลับ')}</button>
   <button type="button" className={'review-primary'+(action.danger&&!unsettled?' review-danger':'')} disabled={blocked} onClick={()=>submit(action)}>{unsettled?t('Check Again','ตรวจสอบอีกครั้ง'):action.button}</button></div>
 </section>;

 const who=decidedBy(item),word=resultWord(item),closedAt=clock(item.closedAt),own=mineState(item),ownGreen=own==='mine-waiting'||own==='mine-applied';
 // R215 (LINK): the borrower's Collection details, for an item that names a borrower; never while an answer is being sent.
 const borrowerId=typeof item.facts.borrowerId==='string'?item.facts.borrowerId:'';
 const viewerActions=!answering||hold||item.kind==='options'||item.kind==='manual'?<button type="button" className="secondary-button" onClick={()=>setViewer(false)}>{hold||item.kind==='options'?t('Back to Choices','กลับไปที่ตัวเลือก'):t('Close','ปิด')}</button>
  :<>{offers(item,'reject')&&<button type="button" className="secondary-button review-danger-outline" disabled={blocked} onClick={()=>start(reject)}>{t('Reject','ปฏิเสธ')}</button>}{offers(item,'yes')&&<button type="button" className="review-primary" disabled={blocked} onClick={()=>start(approve)}>{approve.button}</button>}</>;
 const left=open?timeLeft(item,now,thai):null;
 return <section className={'borrower-record review-detail review-detail-'+item.kind} aria-label={title} aria-busy={busy}>
  <div className="related-loans-heading"><HeaderBack navigationKey="review-detail" className="icon-action" disabled={busy} aria-label={backLabel} onClick={back}><Icon name="back"/></HeaderBack><h2>{title}</h2></div>
  <p className="review-status-line">{open?<StatePill item={item} thai={thai}/>:<><span className={'review-pill review-tone-'+word.tone}><Icon name={word.icon as IconName}/>{thai?word.th:word.en}</span>{own==='mine-applied'&&<span className="review-pill review-pill-mine"><Icon name="confirm"/>{t('Yours','ของคุณ')}</span>}</>}{item.flags?.updated&&<span className="review-pill review-pill-updated">{t('Updated request','คำขอที่อัปเดต')}</span>}
   <span className="review-status-rest">{open&&left&&own!=='mine-waiting'&&<><span className={left.urgent?'review-urgent':undefined}>{left.urgent&&<Icon name="clock"/>}{left.text}</span>{' · '}</>}{open&&hold&&t('Since ','ตั้งแต่ ')+clock(item.createdAt)+' · '}{open?t('also on Instagram','อยู่ใน Instagram ด้วย'):closedAt}</span></p>
  <h3 className="review-notice">{thai?item.notice.th:item.notice.en}</h3>
  {late&&<p className="review-banner review-banner-info" role="status"><Icon name="details"/>{lateBanner(late,thai,late.reason==='answered'?clock(late.item?.closedAt??late.item?.decision.completedAt??late.item?.decision.requestedAt):'')}{late.reason==='answered'&&' '+t(NOT_USED.en,NOT_USED.th)}</p>}
  {notice&&<p className="review-banner review-banner-warn" role="alert">{notice}</p>}
  {locked&&<p className={'review-banner review-waiting '+(ownGreen?'review-banner-mine':'review-banner-info')} role="status"><span className="collection-spinner" aria-hidden="true"/>{waitingLine(item,thai,clock(item.decision.requestedAt??item.closedAt),now)}</p>}
  {open&&!locked&&item.decision.state==='refused'&&<p className="review-banner review-banner-warn" role="status">{t('Your earlier answer was not applied. Nothing was recorded.','คำตอบก่อนหน้าไม่ถูกนำไปใช้ ไม่ได้บันทึกรายการ')}</p>}
  {/* R215 (MINE-03): my own answer, said once: this line replaces the banner's "You (in the app) approved" below. */}
  {!open&&!locked&&own==='mine-applied'&&<p className="review-mine-line" role="status"><Icon name="confirm"/>{t('You answered: ','คุณตอบ: ')+mineWord(item,thai)+' · '+clock(item.decision.requestedAt??item.closedAt)}</p>}
  {!open&&!locked&&<div className={'review-banner review-result review-tone-'+word.tone} role="status"><Icon name={word.icon as IconName}/><div><strong>{thai?word.th:word.en}</strong>
   {item.result?.status==='EXPIRED'?<p>{t('Time ran out; nothing recorded. Record it in Receive Payment if needed.','หมดเวลา ยังไม่ได้บันทึกรายการ หากจำเป็นให้บันทึกในรับชำระ')}</p>:<>{!late&&who.channel==='instagram'&&<p>{lateBanner({kind:'late',reason:'answered',item,decidedBy:null,channel:null},thai,closedAt)}</p>}{!(!late&&who.channel==='instagram')&&own!=='mine-applied'&&<p>{doneLine(item,thai,closedAt)}</p>}{own==='mine-unused'&&!(late?.reason==='answered')&&<p>{t(NOT_USED.en,NOT_USED.th)}</p>}{(thai?item.result?.th:item.result?.en)&&<p className="review-result-text">{thai?item.result?.th:item.result?.en}</p>}</>}</div></div>}
  {open&&!answering&&!locked&&<p className="review-banner review-banner-info" role="status">{t('Answers in the app are off for this item now. Answer on Instagram.','ขณะนี้ตอบรายการนี้ในแอปไม่ได้ ให้ตอบทาง Instagram')}</p>}

  <div className="review-card review-receipt">
   <div className="review-receipt-image">{!item.hasImage||receipt.failed?<div className="review-image-missing"><span>{t('Slip image unavailable','ไม่มีภาพสลิป')}</span>{item.hasImage&&<button type="button" className="text-action" onClick={()=>setRetry(value=>value+1)}>{t('Retry','ลองอีกครั้ง')}</button>}</div>
    :receipt.url?<button type="button" className="review-receipt-open" aria-label={t('Open Receipt Full Screen','เปิดสลิปเต็มจอ')} onClick={()=>setViewer(true)}><img src={receipt.url} alt=""/><span>{t('Tap to enlarge','แตะเพื่อขยาย')}</span></button>
    :<div className="review-image-missing" role="status">{t('Loading slip…','กำลังโหลดสลิป…')}</div>}</div>
   <dl className="review-facts">{hold&&<p className="review-unverified">{t('Read from the slip, not verified','อ่านจากสลิป ยังไม่ได้ตรวจสอบ')}</p>}
    <div><dt>{t('Amount','จำนวนเงิน')}</dt><dd className="review-amount">{amount}</dd></div>
    {(item.facts.transferAt||item.facts.account)&&<div><dt>{t('Transferred · into','โอนเมื่อ · เข้าบัญชี')}</dt><dd>{transferOf(item,thai)}</dd></div>}
    {item.facts.bankReference&&<div><dt>{t('Bank reference','เลขอ้างอิงธนาคาร')}</dt><dd className="review-reference">{item.facts.bankReference}</dd></div>}
    <div><dt>{t('Borrower','ผู้กู้')}</dt><dd>{name}{borrowerId&&onCollection&&!busy&&<button type="button" className="text-action review-collection-link" data-record-id={'review-collection:'+item.id} onClick={event=>onCollection({id:borrowerId,name},event.currentTarget)}>{t('Collection Details','รายละเอียดงานติดตาม')}</button>}</dd></div></dl></div>
  {hold?<div className="review-card review-held-reason"><strong>{t('Why it is held','เหตุที่พักไว้')}</strong>{linesOf(item.facts.lines,thai).map(line=><p key={line}>{line}</p>)}{open&&<p>{t('It cannot be approved here.','อนุมัติจากที่นี่ไม่ได้')}</p>}</div>
   :linesOf(item.facts.lines,thai).length>0&&<ul className="review-card review-lines">{linesOf(item.facts.lines,thai).map(line=>linesOf(item.facts.warnLines,thai).includes(line)?<li key={line} className="review-line-warn"><Icon name="warning"/>{line}</li>:<li key={line}>{line}</li>)}</ul>}
  {!hold&&approval&&item.kind!=='options'&&<div className="review-card review-approval"><strong>{t('If you approve:','หากอนุมัติ:')}</strong> {approval}</div>}

  {item.kind==='options'&&choices.length>0&&<fieldset className="review-options" disabled={!answering||busy}><legend>{t('Choose how to use this payment','เลือกวิธีใช้ยอดชำระนี้')}</legend>
   {choices.map(choice=><label key={choice.code} className={'review-option'+(picked===choice.code?' chosen':'')}><input type="radio" name="review-option" value={choice.code} checked={picked===choice.code} onChange={()=>setPicked(choice.code)}/><span>{thai?choice.label.th:choice.label.en}</span></label>)}</fieldset>}
  {linesOf(item.notes,thai).length>0&&<div className="review-notes">{linesOf(item.notes,thai).map(line=><p key={line}>{line}</p>)}</div>}
  {item.kind==='options'&&recheck&&offers(item,RECHECK_CODE)&&<div className="review-recheck"><button type="button" className="secondary-button" disabled={blocked} onClick={()=>start({code:RECHECK_CODE,confirm:false,heading:t('Recheck','ตรวจใหม่'),lines:factLines,button:t('Recheck','ตรวจใหม่')})}>{t('Recheck','ตรวจใหม่')}</button><p className="field-help">{t('Use after you edited the charges in the app','ใช้หลังจากแก้ไขรายการเรียกเก็บในแอปแล้ว')}</p></div>}

  {hold&&answering&&item.designationOpen&&offers(item,'designate')&&item.hasImage&&!receipt.failed&&<div className="review-card review-designate"><h3>{t('Whose payment is this?','การชำระนี้เป็นของใคร?')}</h3>
   <BorrowerTypeahead label={t('Search borrower name','ค้นหาชื่อผู้กู้')} thai={thai} disabled={busy} search={async(text,signal)=>{const {response,data}=await readCachedJson<any>(reviewAccess(access),'/api/borrower-options?q='+encodeURIComponent(text),{signal,policy:'network-only'});return response.ok&&Array.isArray(data?.referrers)?data.referrers as BorrowerOption[]:[]}}
    onChoose={(chosenRow,shown)=>{const first=typeof chosenRow.label==='string'&&chosenRow.label.trim()?chosenRow.label.trim():null,second=typeof chosenRow.description==='string'&&chosenRow.description.trim()?chosenRow.description.trim():null;setBorrower({id:chosenRow.id,name:first??second??shown,second:first?second:null})}}/>
   {borrower&&<p className="review-chosen-borrower" role="status"><strong>{borrower.name}</strong>{borrower.second&&<span>{borrower.second}</span>}</p>}
   <p className="field-help">{t('The slip is checked again for that borrower. A normal payment is recorded straight away; anything else comes back to you as an approval.','ระบบจะตรวจสลิปใหม่สำหรับผู้กู้นั้น การชำระปกติจะบันทึกทันที กรณีอื่นจะกลับมาให้คุณอนุมัติ')}</p>
   <button type="button" className="review-primary" disabled={!designate||blocked} onClick={()=>designate&&start(designate)}>{t('Use This Borrower','ใช้ผู้กู้นี้')}</button></div>}
  {open&&(hold||item.kind==='manual')&&!locked&&<div className="review-own"><button type="button" className="secondary-button review-record-own" disabled={busy} onClick={()=>onReceive(item.facts.borrowerId??null)}>{hold?t('Record It Myself in Receive Payment','บันทึกเองในรับชำระ'):t('Record It in Receive Payment','บันทึกในรับชำระ')}</button>
   <p className="field-help">{t('Enter the slip’s bank reference there','กรอกเลขอ้างอิงธนาคารของสลิปที่นั่นด้วย')}{item.facts.bankReference?' ('+item.facts.bankReference+')':''}{t(', so the duplicate check matches later.',' เพื่อให้ตรวจรายการซ้ำได้ภายหลัง')}</p></div>}
  {hold&&offers(item,'reject')&&<div className="review-own"><button type="button" className="secondary-button review-danger-outline" disabled={blocked} onClick={()=>start(reject)}>{t('Clear from the List (Reject)','ล้างออกจากรายการ (ปฏิเสธ)')}</button><p className="field-help">{t('Clear it after you recorded it yourself, or when it is not a real payment.','ล้างหลังจากบันทึกเองแล้ว หรือเมื่อไม่ใช่การชำระจริง')}</p></div>}
  {offline&&answering&&<p className="field-help review-offline" role="status">{needsNetwork}</p>}
  {(!open||late)&&!locked&&<button type="button" className="secondary-button review-back-list" onClick={back}>{backLabel}</button>}

  {!hold&&answering&&<div className="form-sticky-actions review-actions"><span className="review-actions-note">{t('Nothing is recorded yet','ยังไม่ได้บันทึกรายการ')}</span>
   {offers(item,'reject')&&<button type="button" className="secondary-button review-danger-outline" disabled={blocked} onClick={()=>start(reject)}>{t('Reject','ปฏิเสธ')}</button>}
   {item.kind==='options'?<button type="button" className="review-primary" disabled={!option||blocked} onClick={()=>option&&start(option)}>{option?option.button:t('Choose an Option','เลือกวิธีก่อน')}</button>
    :item.kind!=='manual'&&offers(item,'yes')&&<button type="button" className="review-primary" disabled={blocked} onClick={()=>start(approve)}>{approve.button}</button>}</div>}
  {viewer&&receipt.url&&<Viewer url={receipt.url} item={item} thai={thai} actions={viewerActions} onClose={()=>setViewer(false)}/>}
 </section>;
}
