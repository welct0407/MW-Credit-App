import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {OfflinePreparation} from './offline-dataset';
import {pausedSections,shortSectionName} from './paused-sections';
import {ACTIVITY_SETTLE_IDLE,activityLabelParts,settleActivity,type HeaderActivity} from './header-activity';

const STALE_MS=10*60*1000,NOT_STARTED_MS=2000,ANNOUNCE_MS=5000;
const clock=(thai:boolean,at:number)=>new Intl.DateTimeFormat(thai?'th-TH':'en-GB',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at));
/** The status left of the header refresh icon (owner, 17 October 2026: one refresh icon does everything).
 * While the first download runs, or a sync started with the refresh icon (mw-offline-prepare with
 * detail.all) is checking its domains, it shows a progress bar and percentage; then the time of the
 * last completed check, "Updated HH:MM", or "Saved data from HH:MM" after ~10 minutes. Failed domains
 * read "Cash not updated" (several: "Update failed") until a check succeeds. Automatic checks (poll,
 * focus) stay quiet and only move the time. R133: while the refresh icon spins (activity, header-activity.ts) the cell
 * names what it waits for ("Connecting…", "Signing in…", "Saving…", "Reading receipt…", "Loading…") in the normal colour,
 * after a 200 ms spin and for at least 600 ms; the progress bar still wins, and the activity comes before a failure, an
 * incomplete download and the time. The activity also shows before the session is ready (visible false), where the time
 * and failures of an earlier scope never do. It is text, not a control. */
export function SyncStatus({preparation,thai,visible,activity=null}:{preparation:OfflinePreparation;thai:boolean;visible:boolean;activity?:HeaderActivity|null}){
 const [,tick]=useState(0),[requestedAt,setRequestedAt]=useState<number|null>(null),seenPending=useRef(false);
 const [announcement,setAnnouncement]=useState(''),wasSyncing=useRef(false),fullSync=useRef(false),texts=useRef({start:'',outcome:''}),clearTimer=useRef<ReturnType<typeof setTimeout>>(undefined);
 useEffect(()=>{const timer=setInterval(()=>tick(value=>value+1),30000);return()=>clearInterval(timer)},[]);
 // UX-HSYNC-04 (R171): the minute tick is throttled while the page is hidden, so a return re-renders at once and
 // "Saved data from HH:MM" (or "Updated HH:MM") is right immediately.
 useEffect(()=>{const shown=()=>{if(document.visibilityState!=='hidden')tick(value=>value+1)};document.addEventListener('visibilitychange',shown);return()=>document.removeEventListener('visibilitychange',shown)},[]);
 useEffect(()=>{const manual=(event:Event)=>{if((event as CustomEvent).detail?.full&&navigator.onLine)fullSync.current=true;if((event as CustomEvent).detail?.all&&navigator.onLine)setRequestedAt(current=>{if(current===null)seenPending.current=false;return current??Date.now()})};window.addEventListener('mw-offline-prepare',manual);return()=>window.removeEventListener('mw-offline-prepare',manual)},[]);
 useEffect(()=>{
  if(requestedAt===null)return;
  // Finished once the data domains it queued are checked: a check that was already in flight
  // and completes first does not end it, and a queued domain waiting for a screen read still counts.
  if(preparation.domainsPending)seenPending.current=true;
  if(seenPending.current?!preparation.domainsPending:Date.now()-requestedAt>=NOT_STARTED_MS){setRequestedAt(null);return}
  if(seenPending.current)return;
  const timer=setTimeout(()=>setRequestedAt(null),NOT_STARTED_MS-(Date.now()-requestedAt));return()=>clearTimeout(timer);
 },[requestedAt,preparation.domainsPending]);
 const t=(en:string,th:string)=>thai?th:en,at=preparation.lastChecked;
 // UX-HOLD-07: the first download ends with the data domains; receipts that still download (or retry) do not hold the bar.
 const firstDownload=preparation.syncActive&&(!preparation.dataReady||preparation.foreground),syncing=firstDownload||requestedAt!==null&&navigator.onLine;
 // The bar covers the label only where it shows (the session is ready or a sync runs); a covered label is not held.
 const shownActivity=useSettledActivity(activity,visible&&syncing);
 const failed=preparation.updateFailed?preparation.failedDomains.split(',').filter(Boolean):[],names=pausedSections(preparation.failedDomains,thai),short=failed.length?shortSectionName(failed[0],thai):'';
 // HDR-SYNC-04: one failed section shows its short name; the hidden detail then carries only the advice, several sections list the full names.
 const failedText=failed.length>1?t('Update failed','อัปเดตไม่สำเร็จ'):t(short+' not updated','ยังไม่อัปเดต '+short),failedDetail=failed.length>1?t('Not updated: '+names+'. Saved data is still available; refresh to try again.','ยังไม่อัปเดต: '+names+' ข้อมูลที่บันทึกยังใช้ได้ รีเฟรชเพื่อลองอีกครั้ง'):t('Saved data is still available; refresh to try again.','ข้อมูลที่บันทึกยังใช้ได้ รีเฟรชเพื่อลองอีกครั้ง');
 const incomplete=at===null&&preparation.state==='incomplete',incompleteDetail=t('Saved data is not complete yet; refresh to continue.','ข้อมูลที่บันทึกยังไม่ครบ รีเฟรชเพื่อทำต่อ');
 const stale=at!==null&&Date.now()-at>=STALE_MS,time=at===null?'':clock(thai,at),timeText=stale?t('Saved data from '+time,'ข้อมูล ณ '+time):t('Updated '+time,'อัปเดต '+time);
 // HDR-SYNC-03: one hidden live region that is never re-mounted receives only transitions: "Syncing…" when a tap-started sync
 // or the first download begins, then its outcome (the time, or the failure sentence). Minute ticks and quiet automatic checks
 // never write to it, and the visible variants carry no role.
 texts.current={start:t('Syncing…','กำลังซิงค์…'),outcome:failed.length?failedText+'. '+failedDetail:incomplete?t('Download incomplete','ดาวน์โหลดไม่ครบ')+'. '+incompleteDetail:at===null?'':fullSync.current?t('Full sync complete · '+timeText,'ซิงค์ทั้งหมดเสร็จแล้ว · '+timeText):timeText};
 // Each announcement is cleared after ~5 s (like the synced toast), so it is not read twice and a stale time is never re-read.
 useEffect(()=>{const text=syncing&&!wasSyncing.current?texts.current.start:!syncing&&wasSyncing.current?texts.current.outcome:null;wasSyncing.current=syncing;if(text===null)return;if(!syncing)fullSync.current=false;setAnnouncement(text);clearTimeout(clearTimer.current);clearTimer.current=setTimeout(()=>setAnnouncement(''),ANNOUNCE_MS)},[syncing]);
 useEffect(()=>()=>clearTimeout(clearTimer.current),[]);
 const region=<span className="visually-hidden sync-announcement" role="status" aria-live="polite">{announcement}</span>;
 // Text only (no role): the hidden region above keeps the only announcements; the refresh button carries the same text.
 // SYNC-ACT-UX-16: the Thai object word (ใบเสร็จ, ระบบ) stays on one line, as a failed section name does.
 const [activityLead,activityObject]=shownActivity?activityLabelParts(shownActivity,thai):['',''];
 const activityText=shownActivity&&<>{region}<span className="live-sync-status activity">{activityLead}{activityObject&&<span className="sync-section">{activityObject}</span>}</span></>;
 if(!visible)return activityText||region;
 // HDR-SYNC-PCT-01: the percentage sits above the bar (owner, 17 October 2026), so it comes first in the DOM.
 if(syncing){const percent=Math.floor(preparation.progress);
  return <>{region}<span className="live-sync-status syncing"><span className="header-load-percent" aria-hidden="true">{percent}%</span><progress className="header-load-progress" max={100} value={percent} aria-label={t('Sync progress','ความคืบหน้าการซิงค์')}/></span></>}
 if(activityText)return activityText;
 // HDR-SYNC-01/02/09: Thai keeps the section name, and "ไม่ครบ", on one line (.sync-section); the advice is visually hidden detail, not a title.
 if(failed.length)return <>{region}<span className="live-sync-status failed">{failed.length>1||!thai?failedText:<>ยังไม่อัปเดต <span className="sync-section">{short}</span></>}<span className="visually-hidden">{' '+failedDetail}</span></span></>;
 if(incomplete)return <>{region}<span className="live-sync-status failed">{thai?<>ดาวน์โหลด<span className="sync-section">ไม่ครบ</span></>:'Download incomplete'}<span className="visually-hidden">{' '+incompleteDetail}</span></span></>;
 if(at===null)return region;
 return <>{region}<span className={'live-sync-status'+(stale?' stale':'')}>{timeText}</span></>;
}
/** R133: the activity as settleActivity shows it (200 ms delay, 600 ms hold; nothing while the bar covers it); the layout effect
 * swaps it before paint. */
function useSettledActivity(activity:HeaderActivity|null,covered:boolean){
 const settled=useRef(ACTIVITY_SETTLE_IDLE),[,rerender]=useState(0);
 useLayoutEffect(()=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  const step=()=>{timer=undefined;const {state,wakeAt}=settleActivity(settled.current,activity,Date.now(),{covered}),changed=state.shown!==settled.current.shown;settled.current=state;if(changed)rerender(value=>value+1);if(wakeAt!==null)timer=setTimeout(step,Math.max(0,wakeAt-Date.now()))};
  step();return()=>clearTimeout(timer);
 },[activity,covered]);
 return settled.current.shown;
}
/** SYNC-UX-07/R01/R06: a brief notice when changes that waited in the queue reach
 * the server. The live region stays mounted (empty when idle) so it is announced. */
export function SyncedToast({thai}:{thai:boolean}){
 const [count,setCount]=useState(0);
 useEffect(()=>{
  let batch=0,hide:ReturnType<typeof setTimeout>|undefined,flush:ReturnType<typeof setTimeout>|undefined;
  const synced=()=>{batch++;clearTimeout(flush);flush=setTimeout(()=>{setCount(batch);batch=0;clearTimeout(hide);hide=setTimeout(()=>setCount(0),4000)},1500)};
  window.addEventListener('mw-offline-synced',synced);
  return()=>{window.removeEventListener('mw-offline-synced',synced);clearTimeout(flush);clearTimeout(hide)};
 },[]);
 return <p role="status" aria-live="polite" className={'sync-toast'+(count?'':' idle')}>{count?thai?'ซิงค์รายการที่บันทึกไว้แล้ว '+count+' รายการ':count+' saved '+(count===1?'change':'changes')+' synced':''}</p>;
}
