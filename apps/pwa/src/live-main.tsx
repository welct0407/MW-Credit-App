// First: the troubleshooting event log listens before anything else can fail.
import {recordClientEvent} from './client-events';
import {recordStartupMark,setStartupTimingPersistence,sinceAppStart} from './startup-timing';
import {usePreferenceSave} from './preference-save';
import {Icon} from './Icon';
import {BorrowerLead} from './ListLead';
import {clearAvatarPhotos} from './avatar-photos';
import {forgetCollectionProgress} from './collection-progress';
import {IgAccountsToConfirm,IgConfirmRow,useIgPendingCount} from './IgAccountsToConfirm';
import {chatDevice,chatPurpose,chooseChat,rowChatLinks} from './ig-group-url';
import {useHeldChatLinks} from './held-chat-links';
import {startOfflinePreparation,subscribeOfflinePreparation,getOfflinePreparation} from './offline-dataset';
import {subscribeOfflineDataset,readCachedJson,subscribeCachedReadFailure,hasCachedReadFailure,hasReadRefreshFailure,clearCachedReadFailures} from './read-cache';
import {useWorkspaceGestures} from './workspace-gestures';
import {WaitingToSyncButton,usePendingSnapshot} from './WaitingToSyncButton';
import {SyncStatus,SyncedToast} from './SyncStatus';
import {DataCheckIndicator,DataCheckToast,DATA_CHECK_WARNING_ID,revealWhenShown} from './DataCheck';
import {startSavedRequestSync,syncSavedRequests} from './offline-sync';
import {dropPostedAnnouncements} from './posted-announcements';
import {signOutGuard,syncNowLabel} from './sign-out-guard';
import {ActionSheet} from './ActionSheet';
import {signInFailureMessage} from './sign-in-failure';
import {Notifications} from './Notifications';
import {About} from './About';
import {PaymentRecord as NotificationPaymentRecord} from './PaymentRecord';
import {liveOfflineEnabled,applicationEnvironment,commandOriginAllowed,chatOriginAllowed,liveConfiguration,firebaseIssuer} from './environment';
import {RecordAction} from './RecordAction';
import {HeaderBack,currentHeaderBack,useHeaderBack} from './HeaderBack';
import {HeaderAction,HeaderActionButtons,useHeaderActions} from './HeaderAction';
import {useBarTaps} from './bar-taps';
import {appUpdateSafe} from './app-update-safety';
import {useSwipeBack,replaceBackTransition,swipeBackCommitting} from './swipe-back';
import {TITLE_INK_MARGIN,finishNavMotion,pushRecord,runNavMotion} from './nav-motion';
import {focusQuietly} from './quiet-focus';
import type {ManagementSection} from './ManagementWorkspace';
import {managementViews,workspaceViews,visibleRoutes,liveTitle,LiveBrand,navigationLayout,navigationGroupOf,accountsToConfirmAfter,type NavigationRoute,type NavigationGroup,type NavigationGroupId,type NavigationEntry} from './live/LiveHeader';
import {MoreView} from './live/MoreView';
import {REVIEW_PATH,countBadge,navLabel,reviewListResult,todoCount} from './review-items';
import {StartupStatus} from './live/StartupStatus';
import {businessWorkspaceView,loadManagement,preloadManagementWhenIdle} from './live/WorkspaceViews';
import {limitAppZoom} from './zoom-guard';
import {SharedBorrowerDetail,BorrowerUpcoming} from './SharedBorrowerDetail';
import {flushSync} from 'react-dom';
import {displayDate} from './display-date';
import {LoanForm} from './LoanForm';
import {LoanRecord as FullLoanRecord} from './LoanRecord';
import {BorrowerRecord} from './BorrowerRecord';
import {BorrowerAiSettings} from './BorrowerAiSettings';
import {refreshSnapshot,subscribeRefresh,useContextRefresh} from './context-refresh';
import {PaymentResult} from './PaymentResult';
import {useSyncExternalStore} from 'react';
import {activitySnapshot,activityKindSnapshot,subscribeActivity,beginRequest} from './request-activity';
import {activityLabel,headerActivity} from './header-activity';
import {borrowerCount,borrowerRange} from './borrower-count';
import {CompactPager} from './CompactPager';
import {SelectedCharges,type CommandAccess} from './SelectedCharges';
import {ownerOfflineRepository} from './owner-offline';
import {OfflinePayments} from './OfflinePayments';
import { ErrorReference, ListPlaceholder, LoadFailure, responseReference, type ReadFailure } from './ReadFailure';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {startTitleBar,usePwa} from './usePwa';
import {useOnline} from './online-status';
import { createRoot } from 'react-dom/client';
import { initializeApp } from 'firebase/app';
import { initializeAuth, browserPopupRedirectResolver, GoogleAuthProvider, browserLocalPersistence, inMemoryPersistence, onAuthStateChanged, signInWithPopup, signOut, type Auth } from 'firebase/auth';
import {persistedSessionIdentity,provisionalUser,unconfirmedSession,type SessionUser} from './provisional-session';
import {applyThemeColour,readThemeMirror,validThemeColour,writeThemeMirror} from './theme-colour';
import {applyTextSize,readTextSize} from './text-size';
import './tokens.css';
import './style.css';
import './live-style.css';
// R225 B7 Liquid Glass: placed after live-style.css; the material is tokens.css only.
import './glass.css';
import {installFieldClearance} from './field-clearance';
import {syncAppBadge} from './app-badge';
import { CollectionRecords, type CollectionReadError } from './CollectionRecords';
import { LoanRecords, type LoanRecord, type LoanPageResult, type LoanDetailResult } from './LoanRecords';
import { useListReturn } from './list-return';
// R225 B9 (Chase L3): a focused field clears a form's floating action bar.
installFieldClearance();

const logo = applicationEnvironment==='prod'?new URL('./assets/loan-manager-logo-prod-pink.png',import.meta.url).href:new URL('./assets/loan-manager-logo-dev-orange.png',import.meta.url).href;
// R161: chatUrl, chatInviteUrl and chatDmUrl, the borrower's chat links (only when set, valid and readable): the list tile
// and the read-only detail open one (chooseChat).
type Borrower = { id: string; name: string | null; borrowerDisplayName: string; totalProfitEarned: string | null; createdDate: string | null; hasActiveLoan: boolean | null; outstandingPrincipal: string | null; note: string | null; chatUrl?: string; chatInviteUrl?: string; chatDmUrl?: string; /** R226 B11: the primary Instagram photo's version, or null. */ avatarVersion?: string | null };
type PageResult = { ok: true; source: 'dev'|'prod'; items: Borrower[]; nextCursor: string | null; asOf: string; businessDate: string };
type DetailResult = { ok: true; source: 'dev'|'prod'; item: Borrower };
const configuration=()=>liveConfiguration(import.meta.env);
// V169: the persisted account's theme colour (its localStorage mirror) is painted before the first render; any doubt keeps
// the environment look. The App applies the server value once preferences arrive and clears the variables on sign-out.
try{const identity=persistedSessionIdentity(configuration().firebase.apiKey??'');if(identity)applyThemeColour(readThemeMirror(identity.uid))}catch{/* No colour: the environment look. */}
// R237: the title bar takes that colour now, before DOMContentLoaded (see startTitleBar).
startTitleBar();
// R225: this device's Text Size is applied before the first render too (Default on any doubt).
applyTextSize(readTextSize());
const businessWorkspace=import.meta.env.VITE_COMMAND_MODE==='dev-owner-testing'||(applicationEnvironment==='prod'&&import.meta.env.VITE_COMMAND_MODE==='production-business');
// R090: the Chat item exists only in a build that names a valid chat service origin (rollback is one build variable).
// R202: the reviewer remembered on this device (a user id), so the Review button shows on an offline start.
// R225 B6 (Chase, B6a check): one hint per user (mw-review-reviewer:<uid>), so a second user's 403 no longer clears the first
// user's hint; the downgrade rules are unchanged and sign-out keeps it (each user only ever reads their own). The single
// device-wide key of earlier versions (its value a uid) becomes that user's key once.
const REVIEWER_HINT='mw-review-reviewer',hintKey=(uid:string)=>REVIEWER_HINT+':'+uid;
try{const legacy=localStorage.getItem(REVIEWER_HINT);if(legacy){localStorage.setItem(hintKey(legacy),'1');localStorage.removeItem(REVIEWER_HINT)}}catch{/* the hint is optional */}
const reviewerHint=(uid:string|null|undefined)=>{if(!uid)return false;try{return localStorage.getItem(hintKey(uid))==='1'}catch{return false}};
const anyReviewerHint=()=>{try{for(let index=0;index<localStorage.length;index++)if(localStorage.key(index)?.startsWith(REVIEWER_HINT+':'))return true}catch{/* the hint is optional */}return false};
const setReviewerHint=(uid:string,reviewer:boolean)=>{try{if(reviewer)localStorage.setItem(hintKey(uid),'1');else localStorage.removeItem(hintKey(uid))}catch{/* the hint is optional */}};
const ReviewWorkspace=React.lazy(()=>import('./ReviewWorkspace').then(module=>({default:module.ReviewWorkspace})));
const chatOrigin:string|null=chatOriginAllowed(import.meta.env.VITE_CHAT_API_ORIGIN??'')?import.meta.env.VITE_CHAT_API_ORIGIN:null;
const ChatWorkspace=React.lazy(()=>import('./chat/ChatWorkspace').then(module=>({default:module.ChatWorkspace})));
// R106: records a confirmed chat change opened from its card (the chat thread stays mounted behind them).
const ChatChargeRecord=React.lazy(()=>import('./ChargeRecord').then(module=>({default:module.ChargeRecord})));
const ChatExpenseRecords=React.lazy(()=>import('./ExpenseRecords').then(module=>({default:module.ExpenseRecords})));
/** R246 (UX-R246-01): the read-only pages a tap on the active bottom tab leaves by their own header Back, one level a tap.
 * A list of what may leave, so a new page stays put until it is added. */
const tabBackPages=new Set(['borrower-record','borrower-detail','borrower-payments','loan-record','legacy-loan-detail','payment-record','payment-history-detail','charge-record','upcoming-date','collection-charge-detail']);
const CHAT_RECORD_TYPES=['payment','loan','borrower','charge','expense'];

function App() {
  useEffect(()=>limitAppZoom(),[]);
  const pwa = usePwa();
  const pwaLatest=useRef(pwa);pwaLatest.current=pwa;
  // R083: one startup gate. Network reads and writes wait while the build check runs (saved data shows meanwhile)
  // and through an upgrade (a reload blocked by a form ends ready); a failed or offline check rejects them.
  const startupGate=useRef<{wait:Promise<void>;resolve:()=>void;reject:(error:Error)=>void}|null>(null);
  // R132: past the build check, a provisional session (the saved workspace shown before Firebase confirms the persisted
  // user) also waits for that confirmation; the read deadline in read-cache.ts starts only after this gate.
  const sessionGate=()=>unconfirmedSession(currentUser.current)?.ready;
  const awaitStartup=()=>{const startup=pwaLatest.current.startup;if(startup==='ready')return Promise.resolve().then(sessionGate);if(startup!=='checking'&&startup!=='upgrading')return Promise.reject(Error('startup_pending'));
    if(!startupGate.current){let resolve!:()=>void,reject!:(error:Error)=>void;const wait=new Promise<void>((done,fail)=>{resolve=()=>done();reject=fail});startupGate.current={wait,resolve,reject}}return startupGate.current.wait.then(sessionGate)};
  useEffect(()=>{const gate=startupGate.current;if(!gate||pwa.startup==='checking'||pwa.startup==='upgrading')return;startupGate.current=null;if(pwa.startup==='ready')gate.resolve();else gate.reject(Error('startup_pending'))},[pwa.startup]);
  const startupHeld=['checking','upgrading','error'].includes(pwa.startup);
  const [authRevision,setAuthRevision]=useState(0);
  const offlineBlocked = useRef(!navigator.onLine);
  const [thai, setThai] = useState(false);
  const languageRevision=useRef(0),preferenceOwner=useRef<string|null>(null);
  const [updateNavigation]=useState(()=>{try{const value=JSON.parse(sessionStorage.getItem('mw-app-update-navigation')??'null');sessionStorage.removeItem('mw-app-update-navigation');return value as {view?:string;management?:string}|null}catch{return null}});
  const [managementSection,setManagementSection]=useState<ManagementSection>(managementViews.some(item=>item.id===updateNavigation?.management)?updateNavigation!.management as ManagementSection:'cash-accounts'),[openGroups,setOpenGroups]=useState<readonly NavigationGroupId[]>([]);
  const [collectionTop, setCollectionTop] = useState(0);
  const [view, setView] = useState<'borrowers' | 'collection' | 'expenses' | 'referrers' | 'cash' | 'dashboard' | 'upcoming' | 'loans' | 'payments' | 'management' | 'notifications' | 'about' | 'chat' | 'review' | 'more'>(()=>{const saved=updateNavigation?.view;return saved==='about'?saved:saved&&(saved!=='chat'||chatOrigin)&&(saved!=='review'||anyReviewerHint())&&workspaceViews.some(item=>item.id===saved)?saved as typeof workspaceViews[number]['id']:businessWorkspace?'dashboard':'borrowers'});
  const [searchOpen, setSearchOpen] = useState(false);
  // R131: Back from a loan or payment opened in Notifications returns to its row; the list stays mounted (hidden) meanwhile.
  const notificationReturn = useListReturn();
  // biome-ignore lint/correctness/useExhaustiveDependencies: view is the trigger (a saved Notifications position never applies to another view); notificationReturn is a stable ref object
  useEffect(() => { notificationReturn.cancel(); }, [view]);
  const [chatTitle,setChatTitle]=useState('');
  // R090 batch 2 (B3): a chat-reply notification tap opens that thread (same nonce pattern as Notifications' openRequest).
  const [chatOpen,setChatOpen]=useState<{threadId:string;nonce:number}|null>(null);
  // R202: the Review page exists for a reviewer only. The list read decides (403 or 404: no page); the count is its open items.
  const [review,setReview]=useState<{reviewer:boolean;count:number}>({reviewer:false,count:0}),[reviewItem,setReviewItem]=useState<string|null>(null);
  // R215 (LINK): a visit to one borrower's Collection details from a review item. The view is Collection (title and bottom bar
  // follow), the Review page stays mounted but hidden, and the shell owns the Back ("Back to review") for the visit. Any other
  // navigation ends the visit. No history entry: Back and the app's own swipe return to the item.
  const [reviewVisit,setReviewVisit]=useState<{borrowerId:string;name:string;nonce:number}|null>(null),reviewReturn=useListReturn();
  const [searchDraft, setSearchDraft] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const searchQuery = useRef('');
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTimerGeneration = useRef(0);
  const [searchPending, setSearchPending] = useState(false);
  const [searchComposing, setSearchComposing] = useState(false);
  const composing = useRef(false);
  const cancelSearchTimer = () => {
    searchTimerGeneration.current++;
    if (searchTimer.current !== null) clearTimeout(searchTimer.current);
    searchTimer.current = null; setSearchPending(false);
  };
  const finishSearchNavigation = () => { cancelSearchTimer(); composing.current = false; setSearchComposing(false); setSearchDraft(searchQuery.current); setSearchOpen(false); };
  const searchInput = useRef<HTMLInputElement | null>(null);
  const searchToggle = useRef<HTMLButtonElement | null>(null);
  const resetSearch = () => { cancelSearchTimer(); composing.current = false; setSearchComposing(false); searchQuery.current = ''; setAppliedQuery(''); setSearchDraft(''); setSearchOpen(false); };
  useLayoutEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);
  const [collectionRefresh, setCollectionRefresh] = useState(0);
  const [postedNotice,setPostedNotice]=useState<string|null>(null),[postedDetails,setPostedDetails]=useState(false);
  const activeBack=useHeaderBack();
  // R225 B8: the page controls a page hands to the bar ("···", "+"), shown under 1051 px only.
  const headerActions=useHeaderActions();
  const activeRefresh=useSyncExternalStore(subscribeRefresh,refreshSnapshot);
  const pendingActivity=useSyncExternalStore(subscribeActivity,activitySnapshot),requestKind=useSyncExternalStore(subscribeActivity,activityKindSnapshot);
  const borrowerCursors=useRef<(string|undefined)[]>([undefined]),loanCursors=useRef<(string|undefined)[]>([undefined]);
  const [collectionStatus, setCollectionStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  // R225 B3 (UX-APPLE-NAV-02): the header button is Back only; the drawer it opened is gone (More holds its controls).
  const barBack = useRef<HTMLButtonElement | null>(null);
  const largeTitle=useRef<HTMLDivElement|null>(null),[titleCollapsed,setTitleCollapsed]=useState(false);
  // From 1051 px the sidebar lists every route and there is no More; under it the tab bar ends with More.
  const [wide,setWide]=useState(()=>matchMedia('(min-width:1051px)').matches);
  useEffect(()=>{const query=matchMedia('(min-width:1051px)');const changed=()=>setWide(query.matches);query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed)},[]);
  const refreshButton=useRef<HTMLButtonElement|null>(null);
  const workspace=useRef<HTMLElement|null>(null),searchBack=useRef<HTMLButtonElement|null>(null),searchBackToken=useRef(Symbol('search-back'));

  const topbar = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const header = topbar.current;
    if (!header) return;
    const measure = () => { (header.closest('.live-shell') as HTMLElement | null)?.style.setProperty('--live-header-height', `${header.getBoundingClientRect().height}px`); };
    measure();
    // Border box: padding-only changes (e.g. the startup update status line) must re-measure, or sticky
    // children under the header keep a stale offset and leave a gap below it.
    const observer = new ResizeObserver(measure); observer.observe(header, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);
  const [navigationCollapsed, setNavigationCollapsed] = useState(()=>matchMedia('(min-width:768px) and (max-width:1199px)').matches);
  useEffect(()=>{const tablet=matchMedia('(min-width:768px) and (max-width:1199px)');const entered=()=>{if(tablet.matches)setNavigationCollapsed(true)};tablet.addEventListener('change',entered);return()=>tablet.removeEventListener('change',entered)},[]);
  const collapseTabletNavigation=()=>{if(matchMedia('(min-width:768px) and (max-width:1199px)').matches)setNavigationCollapsed(true)};
  // IPAD-NAV-05: from 1051 to 1199px the rail opens at its top after collapsing, not at the expanded sidebar's scroll position.
  useLayoutEffect(()=>{if(!navigationCollapsed)return;const rail=document.getElementById('live-desktop-navigation');if(!rail)return;if(matchMedia('(min-width:1051px) and (max-width:1199px)').matches)rail.scrollTop=0;/* R226 B11: the rows scroll inside the panel (Sign Out pinned at its foot) and keep an expanded scroll position at every width, so the rail starts at their top */const rows=rail.querySelector<HTMLElement>(':scope > .live-vertical-nav');if(rows)rows.scrollTop=0},[navigationCollapsed]);
  // IPAD-NAV-01: from 1051 to 1199px the expanded sidebar overlays the page; a tap or click outside it (not in a dialog)
  // collapses it to the icon rail. At 1200px and wider it is a layout column and stays as chosen.
  useEffect(()=>{if(navigationCollapsed)return;const overlay=matchMedia('(min-width:1051px) and (max-width:1199px)');const outside=(event:PointerEvent)=>{if(overlay.matches&&event.target instanceof Element&&!event.target.closest('#live-desktop-navigation,dialog'))setNavigationCollapsed(true)};document.addEventListener('pointerdown',outside,true);return()=>document.removeEventListener('pointerdown',outside,true)},[navigationCollapsed]);
  const [languageChoices, setLanguageChoices] = useState(false);
  const languageToggle = useRef<HTMLButtonElement | null>(null);
  const languagePanel = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => { if (languageChoices && navigationCollapsed) languagePanel.current?.querySelector('button')?.focus(); }, [languageChoices, navigationCollapsed]);
  const t = (en: string, th: string) => thai ? th : en;
  const [auth, setAuth] = useState<Auth | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  // R132: re-renders when a provisional session settles (the header leaves "Connecting…"); user, status and authRevision stay.
  const [,sessionSettled]=React.useReducer((value:number)=>value+1,0);
  const awaitingSession=!!unconfirmedSession(user);
  // A keep-pending purge invalidates the current repository instance; the next sign-in event (same UID included) gets a fresh one without a reload.
  const [repositoryRevision,setRepositoryRevision]=useState(0),purgeTask=useRef<Promise<void>>(Promise.resolve());
  const offlineRepository=/* biome-ignore lint/correctness/useExhaustiveDependencies: repositoryRevision deliberately rebuilds the repository after a reset; user is captured by uid so a refreshed user object does not rebuild it */ useMemo(()=>user?ownerOfflineRepository({issuer:firebaseIssuer,uid:user.uid}):null,[user?.uid,repositoryRevision]);
  const cachedReadFailure=useSyncExternalStore(subscribeCachedReadFailure,()=>!!offlineRepository&&hasCachedReadFailure(offlineRepository.scopeName));
  const readRefreshFailed=useSyncExternalStore(subscribeCachedReadFailure,()=>!!offlineRepository&&hasReadRefreshFailure(offlineRepository.scopeName));
  const offlinePreparation=useSyncExternalStore(subscribeOfflinePreparation,()=>getOfflinePreparation(offlineRepository?.scopeName));
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears cached read failures only when a completed preparation check is recorded (lastChecked) or the scope changes; re-running on state, updating or updateFailed changes would also clear a fresh refresh failure the user must still see
  useEffect(()=>{if(offlinePreparation.lastChecked!==null&&offlinePreparation.state==='ready'&&!offlinePreparation.updateFailed&&!offlinePreparation.updating)clearCachedReadFailures(offlineRepository?.scopeName)},[offlineRepository?.scopeName,offlinePreparation.lastChecked]);
  const offlineRepositoryRef=useRef(offlineRepository);offlineRepositoryRef.current=offlineRepository;
  // R225 B4 (Chase): leaving a repository (sign-out, owner change, environment change) drops the payment announcements armed
  // with it, so a payment queued by one owner never announces to another (posted-announcements.ts).
  useEffect(()=>{const repository=offlineRepository;return()=>{if(repository)dropPostedAnnouncements(repository)}},[offlineRepository]);
  const purgeKeepPending=(repository=offlineRepositoryRef.current)=>{if(!repository)return;purgeTask.current=repository.purge({keepPending:true}).catch(()=>{})};
  const pendingSnapshot=usePendingSnapshot(offlineRepository),pendingCount=pendingSnapshot.count,pendingVisible=pendingSnapshot.visible,signOutControl=signOutGuard(pendingCount,thai,pendingVisible);
  const [syncingNow,setSyncingNow]=useState(false),[syncFeedback,setSyncFeedback]=useState('');
  // Sync state and failures show beside the refresh icon (SyncStatus); there is no separate paused banner or Retry.
  const online=useOnline();
  // sw.js asks each open tab for its running entry on activation so that build's cache is kept (R072).
  // APP-OFFLINE-05: a notification tap in an open tab arrives from sw.js; it opens in place, or waits while a form or command is active.
  const [incomingNotification,setIncomingNotification]=useState<{eventId:string;nonce:number}|null>(null),[notificationRequest,setNotificationRequest]=useState<{eventId:string;nonce:number}|null>(null);
  useEffect(()=>{if(!('serviceWorker' in navigator))return;const receive=(event:MessageEvent)=>{const data=event.data;if(data?.type==='GET_CLIENT_ENTRY'){event.ports[0]?.postMessage({entry:Array.from(document.scripts).map(script=>new URL(script.src||location.href)).find(url=>url.origin===location.origin&&/^\/assets\/[^/]+\.js$/.test(url.pathname))?.pathname??null});return}if(data?.type!=='NOTIFICATION_OPEN'||typeof data.eventId!=='string'||!/^[a-f0-9-]{36}$/.test(data.eventId))return;event.ports[0]?.postMessage({handled:true});setIncomingNotification({eventId:data.eventId,nonce:Date.now()})};navigator.serviceWorker.addEventListener('message',receive);return()=>navigator.serviceWorker.removeEventListener('message',receive)},[]);
  const [appUpdated,setAppUpdated]=useState(false);
  useEffect(()=>{let updated=false;try{updated=sessionStorage.getItem('mw-app-updated')==='1';sessionStorage.removeItem('mw-app-updated')}catch{/* The notice is optional. */}if(!updated)return;const show=setTimeout(()=>setAppUpdated(true),300),hide=setTimeout(()=>setAppUpdated(false),4300);return()=>{clearTimeout(show);clearTimeout(hide)}},[]);
  // Like the workspace buttons, it closes the expanded tablet sidebar (768-1199px), which overlays the screen it opens.
  const openSavedChanges=()=>{collapseTabletNavigation();setSavedPayments(true)};
  // UX-RECON-06: the header indicator opens the Saved changes page at the data-check line.
  const openDataCheck=()=>{openSavedChanges();revealWhenShown('#'+DATA_CHECK_WARNING_ID)};
  const [fullLoan,setFullLoan]=useState<string|null>(null);
  const [_borrowerRecordRevision,_setBorrowerRecordRevision]=useState(0);
  const [_borrowerHistory,setBorrowerHistory]=useState<string|null>(null);
  const [notificationPayment,setNotificationPayment]=useState<string|null>(null);
  const [chatRecord,setChatRecord]=useState<{type:string;id:string}|null>(null);
  // CW2-02: where the chat was (page and message-list scroll, the Open record button) when a record opened from it.
  const chatReturn=useRef<{pageY:number;listTop:number;focus:Element|null}|null>(null),chatRecordView=useRef<HTMLDivElement|null>(null);
  const openChatRecord=(record:{type:string;id:string})=>{
   if(!CHAT_RECORD_TYPES.includes(record.type))return;
   chatReturn.current={pageY:window.scrollY,listTop:document.querySelector('.chat-messages')?.scrollTop??0,focus:document.activeElement};
   setChatRecord({type:record.type,id:record.id});
  };
  const closeChatRecord=()=>{
   const saved=chatReturn.current;chatReturn.current=null;setChatRecord(null);
   if(!saved)return;
   requestAnimationFrame(()=>{
    const list=document.querySelector('.chat-messages');if(list)list.scrollTop=saved.listTop;
    window.scrollTo(0,saved.pageY);
    if(saved.focus instanceof HTMLElement&&saved.focus.isConnected)focusQuietly(saved.focus);
   });
  };
  // CW2-02: the record's heading takes focus once it renders (the record loads its data first).
  useEffect(()=>{
   const host=chatRecordView.current;if(!chatRecord||!host)return;
   window.scrollTo(0,0);
   const focusHeading=()=>{const heading=host.querySelector<HTMLElement>('h1,h2');if(!heading)return false;if(!heading.hasAttribute('tabindex'))heading.tabIndex=-1;heading.focus({preventScroll:true});return true};
   if(focusHeading())return;
   const observer=new MutationObserver(()=>{if(focusHeading())observer.disconnect()});observer.observe(host,{childList:true,subtree:true});
   const timer=setTimeout(()=>observer.disconnect(),5000);
   return()=>{observer.disconnect();clearTimeout(timer)};
  },[chatRecord]);
  const [newLoan,setNewLoan]=useState<{borrowerId:string;label:string}|null>(null);
  const [borrowerEditor,setBorrowerEditor]=useState<string|null|undefined>(undefined);
  // R210: Borrowers > AI settings (Echo AIM-01, Archie D6), opened from the Borrower directory heading.
  const [aiSettings,setAiSettings]=useState(false);
  const [borrowerPayment,setBorrowerPayment]=useState<string|null>(null);
 const [savedPayments,setSavedPayments]=useState(false);
 // R226 B11: More's "Accounts to Confirm" list is open (under 1051 px, over More as Saved Changes is).
 const [igConfirm,setIgConfirm]=useState(false);
  const [aboutOverlay,setAboutOverlay]=useState(false),aboutTrigger=useRef<string|null>(null);
  const [status, setStatus] = useState('initializing');
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears cached read failures on every navigation (view, back key, section and user are the triggers); the repository scope is read at that moment
  useLayoutEffect(()=>{clearCachedReadFailures(offlineRepository?.scopeName)},[view,activeBack?.navigationKey,managementSection,user?.uid]);
  // R225 B10a: the sidebar opens the group that holds the current page (a restored section, or one chosen from elsewhere); the
  // person can still close it.
  const currentGroup=navigationGroupOf(view,managementSection);
  useEffect(()=>{if(currentGroup)setOpenGroups(value=>value.includes(currentGroup)?value:[...value,currentGroup])},[currentGroup]);
  // R225 B6 (UX-R225-B6-09, owner Will: Chat showed in Review's place): the reviewer remembered on this device for this user
  // decides the tab set from the first frame after sign-in, before the session is ready and the list read answers; a 403 or
  // 404 removes the hint (applyReview), so the tabs change only on the service's own answer.
  const reviewer=review.reviewer||reviewerHint(user?.uid);
  const routeOptions={businessWorkspace,chat:!!chatOrigin,reviewer};
  const tabIds=visibleRoutes('mobile-bottom',routeOptions).map(route=>route.id) as string[];
  // R225 B5 (owner feedback, Chase's diagnosis): More and every page opened from it (a More destination, Management and its
  // sections) are one swipe-back scope, so the frames survive the view change from More to the destination and the swipe
  // returns to More as "Back to More" does. A bottom-tab view is its own scope (a tab switch never creates a swipe-back); wide
  // layouts have no More.
  // A Review visit (a review item's borrower in Collection) stays in the scope Review was opened in: the More stack when Review
  // is a More row, else its own 'review' scope as before.
  const moreStack=!wide&&(view==='more'||!tabIds.includes(view)||!!reviewVisit&&!tabIds.includes('review'));
  // R246: the bottom tabs and the header Back act when the finger lifts.
  useBarTaps();
  useSwipeBack(workspace,searchOpen?searchBack:barBack,searchOpen?{token:searchBackToken.current,navigationKey:'search',disabled:false}:activeBack,(user?.uid??'')+':'+(moreStack?'more-stack':reviewVisit?'review':view)+':'+(status==='ready'?'ready':'unavailable'));
  const [temporarySignIn, setTemporarySignIn] = useState(false);
  const [signInError,setSignInError]=useState<{code?:string}|null>(null);
  const signingOut = useRef(false);
  const authInstance = useRef<Auth | null>(null);
  const [rootError, setRootError] = useState<ReadFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Borrower[]>([]);
  // R225 (UX-APPLE-FEEDBACK-01): the borrower list's first answer (saved or fresh) since it was last cleared; until then it
  // shows placeholder rows, not "No visible borrower records."
  const [borrowersAnswered, setBorrowersAnswered] = useState(false),borrowersAnsweredNow=useRef(false),borrowerListShown=useRef('');
  const [borrowersCut,setBorrowersCut]=useState(false),borrowerAgain=useRef<{cursor?:string;page:number;query:string}>({page:1,query:''}),borrowerTried=useRef(-1);
  const markBorrowersAnswered=(value:boolean)=>{borrowersAnsweredNow.current=value;setBorrowersAnswered(value)};
  // UX-R225-B1-09: a fresh borrower read is still running (an empty saved answer alone keeps the placeholder rows).
  const [borrowerReading, setBorrowerReading] = useState(false),borrowerRead=useRef(0);
  // R225 (UX-APPLE-FEEDBACK-03, UX-R225-B1-02): the list's first read since it was cleared failed with nothing saved, inside the
  // shown workspace: one failure state with Try Again in the list (the shell and tab bar stay) instead of the whole-screen card.
  // A refresh of a list already shown keeps the earlier behaviour.
  const [borrowerFailure, setBorrowerFailure] = useState<ReadFailure|null>(null);
  // R161: the borrower tiles' chat buttons follow the device rule (once per render); when any tile on the page shows one,
  // every tile reserves the same actions width (live-style.css borrower-list-chat), so names wrap alike.
  const borrowerChatDevice = chatDevice();
  // A row without server links takes the ones derived from the held borrower records (offline bundle, v12).
  const heldChats = useHeldChatLinks(offlineRepository);
  const borrowerChat = (row: Borrower) => chooseChat(rowChatLinks(row, heldChats.get(row.id)), borrowerChatDevice);
  const borrowerListChat = items.some(row => borrowerChat(row) !== null);
  const [selected, setSelected] = useState<Borrower | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [_asOf, setAsOf] = useState('');
  const [borrowerPage, setBorrowerPage] = useState(1);
  const [loanPage, setLoanPage] = useState(1);
  const listPanel = useRef<HTMLElement | null>(null);
  const detailPanel = useRef<HTMLElement | null>(null);
  // The list and detail panels scroll themselves only from 1200px (live-style.css); below, the page scrolls: stacked (1050px
  // and below) the panel is brought to the top, and side by side (1051-1199px) both panels start at the top of the page.
  // R225 B8 (owner, Will, Thai ghost title): a page with a large title starts at the page top, its title and search showing;
  // bringing the panel to the top put the large title under the transparent bar after a tab switch.
  const resetScroll = (element: HTMLElement | null) => { if (!element) return; element.scrollTop = 0; if (window.innerWidth >= 1200) return; if (window.innerWidth > 1050 || document.querySelector('.live-shell main > .large-title-block')) window.scrollTo({ top: 0 }); else element.scrollIntoView({ block: 'start' }); };
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [selectedLoan, setSelectedLoan] = useState<LoanRecord | null>(null);
  const [loanCursor, setLoanCursor] = useState<string | null>(null);
  const [loanAsOf, setLoanAsOf] = useState('');
  const [loanDetailAsOf, setLoanDetailAsOf] = useState('');
  const [loanLoading, setLoanLoading] = useState(false);
  const [loanError, setLoanError] = useState<ReadFailure<'not_found' | 'unavailable'> | null>(null);
  const previousLoan = useRef<string | null>(null);
  const [loanPageRevision, setLoanPageRevision] = useState(0);
  // R131 LRP-BOR-1: Back from a loan returns to the opened loan row (not to the Related loans heading).
  const loanReturn = useListReturn(), loanBack = useRef(false), loansUnread = useRef(false);
  const scrollRelated = () => {
    const panel = detailPanel.current;
    const related = panel?.querySelector<HTMLElement>('.related-loans');
    if (!panel || !related) return;
    if (window.innerWidth >= 1200) panel.scrollTop += related.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientTop;
    else related.scrollIntoView({ block: 'start' });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls the related pane when the selected loan changes; scrollRelated is recreated every render
  useLayoutEffect(() => {
    // Replacement views must start at their heading, within the detail pane only; Back from a loan returns to its row instead.
    if (selectedLoan || (previousLoan.current && !loanBack.current)) scrollRelated();
    loanBack.current = false;
    previousLoan.current = selectedLoan?.id ?? null;
  }, [selectedLoan]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls the related pane when the loan page changes; scrollRelated is recreated every render
  useLayoutEffect(() => {
    if (loanPageRevision > 0) scrollRelated();
  }, [loanPageRevision]);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const pendingReads=useRef(new Set<AbortController>());
  const config = useRef<ReturnType<typeof configuration> | null>(null);
  const currentUser = useRef<SessionUser | null>(null);
  const clearLoans = () => { setLoans([]); setSelectedLoan(null); setLoanCursor(null); setLoanAsOf(''); setLoanDetailAsOf(''); setLoanLoading(false); setLoanError(null); setLoanPage(1); };
  const cancelPending = () => { generation.current++;for(const controller of pendingReads.current)controller.abort();pendingReads.current.clear();pending.current?.abort(); pending.current = null; setBusy(false); };
  const clear = () => { setReviewVisit(null);setNewLoan(null);setFullLoan(null);setBorrowerEditor(undefined);setAiSettings(false);setPostedNotice(null);setPostedDetails(false);setSavedPayments(false); setBorrowerPayment(null); setRootError(null); cancelPending(); clearLoans(); setItems([]); markBorrowersAnswered(false); setBorrowerFailure(null); setBorrowerReading(false); setSelected(null); setNextCursor(null); setAsOf(''); setBorrowerPage(1); };
  // R115 BOR-3, R131: Back from a borrower returns to the opened tile in the list (page scroll on phones, the list pane on
  // desktop), and only Back does: opening a borrower always starts at the top of its page (LRP-BOR-2).
  const borrowerReturn = useListReturn();
  const closeBorrower = () => { cancelPending(); clearLoans(); setSelected(null); borrowerReturn.restore(); };
  const shownBorrower = useRef<string | null>(null);
  // The opened borrower's id is the trigger; a refreshed record of the same borrower keeps its place.
  useLayoutEffect(() => {
    const id = selected?.id ?? null;
    if (id && id !== shownBorrower.current) { if (detailPanel.current) detailPanel.current.scrollTop = 0; if (window.scrollY !== 0) window.scrollTo(0, 0); }
    shownBorrower.current = id;
  }, [selected?.id]);
  const failLoans = (failure: ReadFailure<'not_found' | 'unavailable'>) => { clearLoans(); setLoanError(failure); };
  // biome-ignore lint/correctness/useExhaustiveDependencies: one online/offline listener pair per mount; cancelPending, clear and resetSearch only reset refs and state
  useEffect(() => {
    const disconnected = () => {
      offlineBlocked.current = true;
      if(liveOfflineEnabled&&currentUser.current){cancelPending();setStatus(previous=>previous==='ready'?'ready':'offline');}
      else {resetSearch();clear(); setCollectionStatus('idle'); setStatus('offline');}
    };
    let checkingConnection=false;
    const connected=()=>{
      if(!liveOfflineEnabled||!navigator.onLine||checkingConnection)return;
      const blocked=offlineBlocked.current;offlineBlocked.current=false;
      if(pwaLatest.current.startup==='offline')pwaLatest.current.retryStartup();
      if(blocked){setAuthRevision(value=>value+1);return;}
      const repository=offlineRepositoryRef.current;if(!repository)return;
      checkingConnection=true;void repository.syncAuthorized().then(authorized=>{if(!authorized&&offlineRepositoryRef.current===repository)setAuthRevision(value=>value+1)}).catch(()=>{}).finally(()=>{checkingConnection=false});
    };
    const visible=()=>{if(document.visibilityState==='visible')connected()};
    window.addEventListener('offline', disconnected);
    window.addEventListener('online', connected);window.addEventListener('focus',connected);window.addEventListener('pageshow',connected);document.addEventListener('visibilitychange',visible);
    if (offlineBlocked.current) disconnected();
    return () => {window.removeEventListener('offline', disconnected);window.removeEventListener('online',connected);window.removeEventListener('focus',connected);window.removeEventListener('pageshow',connected);document.removeEventListener('visibilitychange',visible)};
  }, []);
  async function expireSession(failure: ReadFailure | null = null) {
    purgeKeepPending();
    resetSearch(); signingOut.current = true;
    clear(); currentUser.current = null; setUser(null); setStatus('signing_out');
    try {
      if (!authInstance.current) throw new Error('auth_unavailable');
      await signOut(authInstance.current);
      signingOut.current = false; setRootError(offlineBlocked.current ? null : failure); setStatus(offlineBlocked.current ? 'offline' : 'expired');
    } catch { setStatus('sign_out_error'); }
  }
  async function request<T>(signedInUser: SessionUser, path: string, localError?: (failure: ReadFailure<'not_found' | 'unavailable'>) => void, onDateChanged?: (failure: ReadFailure<'business_date_changed'>) => void, onCached?: (value:T)=>void): Promise<T | null> {
    if (pwa.startup!=='ready'&&pwa.startup!=='checking'&&pwa.startup!=='upgrading'&&!(liveOfflineEnabled&&pwa.startup==='offline')) return null;
    const controller = new AbortController();pendingReads.current.add(controller); pending.current = controller;
    const revision = generation.current;
    setRootError(null); setBusy(true);
    try {
      const repository=offlineRepositoryRef.current;
      const {response,data:result,fromCache}=await readCachedJson<any>({origin:config.current!.apiOrigin,offline:repository??undefined,awaitStartup,token:async()=>{await awaitStartup();if(currentUser.current!==signedInUser)throw Error('Session unavailable');return signedInUser.getIdToken()},authFailure:code=>{if(code===401)void expireSession();else {purgeKeepPending(repository);clear();setStatus('denied')}}},path,{signal:controller.signal,onCached:value=>{if(!controller.signal.aborted&&revision===generation.current&&currentUser.current===signedInUser&&value.ok===true&&value.source===applicationEnvironment){setStatus('ready');setBusy(false);onCached?.(value)}}});
      if (controller.signal.aborted || revision !== generation.current || currentUser.current !== signedInUser) return null;
      if (!response.ok) {
        if (response.status === 401) { await expireSession({ code: 'session_invalid', reference: responseReference(response) }); return null; }
        if (response.status === 409 && onDateChanged) { onDateChanged({ code: 'business_date_changed', reference: responseReference(response) }); return null; }
        if (localError && response.status !== 401 && response.status !== 403) { localError({ code: response.status === 404 ? 'not_found' : 'unavailable', reference: responseReference(response), status: response.status }); return null; }
        if (response.status === 403) {purgeKeepPending();resetSearch();}
        clear(); setRootError({ code: response.status === 403 ? 'access_denied' : 'unavailable', reference: responseReference(response) });
        setStatus(response.status === 401 ? 'expired' : response.status === 403 ? 'denied' : 'error');
        return null;
      }
      if (controller.signal.aborted || revision !== generation.current || currentUser.current !== signedInUser) return null;
      if (result.ok !== true || result.source !== applicationEnvironment) throw new Error('invalid_response');
      if(!fromCache)void repository?.authorize().catch(()=>{});
      setStatus('ready');
      return result as T;
    } catch (error) {
      // R083: a read stopped by the startup gate with no saved data keeps the shown workspace (the startup banner explains).
      if (error instanceof Error && error.message === 'startup_pending') return null;
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      if (!controller.signal.aborted && revision === generation.current && ['auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-disabled'].includes(code)) { await expireSession(); return null; }
      if (!controller.signal.aborted && revision === generation.current) { if (localError) localError({ code: 'unavailable' }); else { clear(); setStatus('error'); } }
      return null;
    } finally {pendingReads.current.delete(controller);if(revision===generation.current&&!pendingReads.current.size)setBusy(false); }
  }
  const collectionRequest = <T,>(path: string, onError: (failure: ReadFailure<CollectionReadError>) => void, onCached?: (value:T)=>void) => user
    ? request<T>(user, path, onError, failure => onError(failure),onCached) : Promise.resolve(null);
  // R225 B3 (UX-APPLE-MOTION-01, decision 12): a tab switch does not move; a More row pushes its screen in from the right and
  // Back to More slides it out (0.42 s); reduced motion fades both in 0.2 s (nav-motion.ts, data-nav-motion on the root).
  function changeView(next: 'borrowers' | 'collection' | 'expenses' | 'referrers' | 'cash' | 'dashboard' | 'upcoming' | 'loans' | 'payments' | 'management' | 'notifications' | 'about' | 'chat' | 'review' | 'more', /** R215: open Collection as a review visit to this borrower. */ visit?: {borrowerId:string;name:string}, motion:'push'|'back'|'none'='none') {
    {
      // R215: every navigation but the visit itself ends a review visit (the Collection button then shows the board).
      const visiting=!!reviewVisit;if(visiting&&!visit)reviewReturn.cancel();
      if(next==='review')setReviewItem(null);
      // R246 (UX-R246-01, -03): the active bottom tab goes back one level from a read-only page, by pressing its header Back, so
      // whatever holds Back holds here too. A form (a new borrower, an edit), Receive Payment, a result and a save not settled stay.
      if(next===view&&!visiting&&!visit&&!wide){
        if(activeBack&&tabBackPages.has(activeBack.navigationKey.split('/').at(-1)??'')){if(!activeBack.holdsTab&&appUpdateSafe())barBack.current?.click();return}
        if(borrowerEditor!==undefined||borrowerPayment||fullLoan)return;
      }
      setBorrowerEditor(undefined);setIgConfirm(false);
    setNotificationPayment(null);
    // R182 (COL-TOP-01): the active Collection tab tapped again goes to the top of its list, also from an open borrower.
    if (next === view && !visiting && !visit && !savedPayments && !igConfirm && !borrowerPayment && !fullLoan && !notificationPayment) {
      if (next === 'collection') setCollectionTop(value => value + 1);
      return;
    }
    resetSearch(); setCollectionStatus('idle');
    // UX-R225-B3-01: where More was when this page was opened from it, read at the tap (before any later scroll event).
    if(view==='more'&&!savedPayments&&!igConfirm)moreScroll.current=window.scrollY;
    const change=()=>{flushSync(()=>{clear();if(visit)setReviewVisit({...visit,nonce:Date.now()});setView(next)});if(next==='borrowers'&&user)void load(user)};
    // R225 B5: a back swipe has already moved the page, so its Back runs without the motion (swipe-back.ts).
    if(visit||motion==='none'||swipeBackCommitting()){finishNavMotion();change();return;}
    // R225 B6 (UX-R225-B6-01): the push and Back are nav-motion.ts (no View Transition API; see there why).
    runNavMotion(motion,change);
    }
  }
  async function load(signedInUser: SessionUser, cursor?: string, page = 1, query = searchQuery.current) {
    if(page===1)borrowerCursors.current=[undefined];borrowerCursors.current[page-1]=cursor;
    cancelPending(); clearLoans(); setSelected(null); setBorrowersCut(false);const revision=generation.current;
    // R246: a refresh of the page on screen leaves its rows under the finger; another page, search or visit starts at the top.
    const shown=query+'|'+page;if(!borrowersAnsweredNow.current||borrowerListShown.current!==shown)requestAnimationFrame(() => resetScroll(listPanel.current));
    const apply=(result:PageResult)=>{borrowerListShown.current=shown;markBorrowersAnswered(true);setItems(result.items);setNextCursor(result.nextCursor);setAsOf(result.asOf);setBorrowerPage(page)};
    const read=++borrowerRead.current,firstInShell=status==='ready'&&!borrowersAnsweredNow.current;setBorrowerReading(true);setBorrowerFailure(null);
    const result = await request<PageResult>(signedInUser, '/api/borrowers?limit=100' + (query ? '&q=' + encodeURIComponent(query) : '') + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),firstInShell?failure=>{if(read===borrowerRead.current)setBorrowerFailure(failure)}:undefined,undefined,apply);
    if(read===borrowerRead.current)setBorrowerReading(false);
    if(result)apply(result);
    // R246: a row opened during a refresh cut it short: that page is read again (the effect below). A page turn is not.
    else if(revision!==generation.current&&read===borrowerRead.current&&(page===1||shown===borrowerListShown.current)){borrowerAgain.current={cursor,page,query};setBorrowersCut(true)}
  }
  /** R246: the list again, quietly and in place: no open borrower is closed, and only a failure with the list on screen counts. */
  async function readBorrowersAgain(signedInUser: SessionUser) {
    const {cursor,page,query}=borrowerAgain.current,shown=query+'|'+page;
    const apply=(result:PageResult)=>{borrowerListShown.current=shown;markBorrowersAnswered(true);setItems(result.items);setNextCursor(result.nextCursor);setAsOf(result.asOf);setBorrowerPage(page)};
    const result=await request<PageResult>(signedInUser,'/api/borrowers?limit=100'+(query?'&q='+encodeURIComponent(query):'')+(cursor?'&cursor='+encodeURIComponent(cursor):''),selected?()=>{}:undefined,undefined,apply);
    if(result){setBorrowersCut(false);apply(result)}
  }
  // Once the borrower's own reads are done, or at Back when they were cut too: one try each (generation).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the end of a read (busy) and Back (selected) are the triggers; readBorrowersAgain is recreated every render
  useEffect(()=>{if(!borrowersCut||busy||!user||status!=='ready'||view!=='borrowers'||borrowerTried.current===generation.current)return;borrowerTried.current=generation.current;void readBorrowersAgain(user)},[borrowersCut,busy,selected?.id,view,status,user]);
  async function loadLoans(signedInUser: SessionUser, borrowerId: string, cursor?: string, page = 1, scrollToLoans = false, /** R246: read again in place after a loan opened during the read. */ quiet = false) {
    if(page===1)loanCursors.current=[undefined];loanCursors.current[page-1]=cursor;loansUnread.current=true;
    if(!quiet){setLoans([]); setSelectedLoan(null); setLoanError(null); setLoanCursor(null); setLoanAsOf(''); setLoanDetailAsOf(''); setLoanLoading(true);}
    const revision = generation.current;
    const apply=(value:LoanPageResult)=>{if(revision!==generation.current)return;setLoans(value.items);setLoanCursor(value.nextCursor);setLoanAsOf(value.asOf);setLoanPage(page);setLoanLoading(false)};
    const result = await request<LoanPageResult>(signedInUser, '/api/borrowers/' + encodeURIComponent(borrowerId) + '/loans?limit=25' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), quiet?()=>{}:failLoans,undefined,apply);
    if (revision !== generation.current) return;
    loansUnread.current=false;setLoanLoading(false);
    if (result) { apply(result); if (scrollToLoans) setLoanPageRevision(value => value + 1); }
  }
  async function openBorrower(row: Borrower) {
    if (!user) return;
    // R131 LRP-BOR-4: the borrower page (and its Back, header or swipe) opens at once from the list row, which has the detail's
    // shape; the detail read then refreshes it, and a failed read closes it again as before. Its loans show as loading (not "No
    // loans") until loadLoans answers.
    cancelPending(); clearLoans(); setSelected(row); setLoanLoading(true);
    const revision = generation.current;
    const detail = await request<DetailResult>(user, '/api/borrowers/' + encodeURIComponent(row.id),undefined,undefined,value=>{if(revision===generation.current)setSelected(value.item)});
    if (detail) { setSelected(detail.item); requestAnimationFrame(() => resetScroll(detailPanel.current)); await loadLoans(user, detail.item.id); }
    else if (revision === generation.current) { setSelected(null); setLoanLoading(false); }
  }
  async function openLoan(id: string) {
    if (!user || !selected) return;
    // R246: the loan rows stay live while they refresh; that read ends here, so its late failure cannot close this loan.
    cancelPending(); setSelectedLoan(null); setLoanError(null); setLoanDetailAsOf(''); setLoanLoading(true);
    const revision = generation.current;
    const result = await request<LoanDetailResult>(user, '/api/borrowers/' + encodeURIComponent(selected.id) + '/loans/' + encodeURIComponent(id), failLoans,undefined,value=>{if(revision===generation.current){setSelectedLoan(value.item);setLoanDetailAsOf(value.asOf);setLoanLoading(false)}});
    if (revision !== generation.current) return;
    setLoanLoading(false);
    if (result) { setSelectedLoan(result.item); setLoanDetailAsOf(result.asOf); }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Firebase auth bootstrap once per mount; clear, purgeKeepPending and resetSearch only reset refs and state
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let disposed = false;
    try {
      config.current = configuration();
      // Probe only our random, non-sensitive marker; Firebase owns all auth storage.
      const marker = 'mw-credit-storage-probe-' + crypto.randomUUID();
      let localAvailable = false;
      try {
        localStorage.setItem(marker, '1');
        localAvailable = localStorage.getItem(marker) === '1';
      } catch { /* A restricted browser uses an explicitly labelled temporary session. */ }
      finally { try { localStorage.removeItem(marker); } catch { /* Storage may be blocked. */ } }
      setTemporarySignIn(!localAvailable);
      let instance: Auth;
      try {
        instance = initializeAuth(initializeApp(config.current.firebase), {
          persistence: localAvailable ? browserLocalPersistence : inMemoryPersistence,
          popupRedirectResolver: browserPopupRedirectResolver,
        });
      } catch { setStatus(offlineBlocked.current ? 'offline' : 'auth_unavailable'); return; }
      authInstance.current = instance;
      setAuth(instance);
      // R132: Firebase reports a persisted user only after network calls; the saved identity starts a provisional session now
      // (saved workspace with a lease; reads and writes wait at awaitStartup until the observer confirms the same account).
      const identity=localAvailable?persistedSessionIdentity(config.current.firebase.apiKey??''):null;
      if(identity){const session=provisionalUser(identity);currentUser.current=session;setUser(session);setSignInError(null);setStatus(offlineBlocked.current?'offline':'loading');recordClientEvent({kind:'session',code:'provisional',message:sinceAppStart()+'ms'});}
      unsubscribe = onAuthStateChanged(instance, next => {
        if (disposed || (signingOut.current && next)) return;
        // The same account confirms the provisional session in place (no reload); another account or none rejects it and
        // continues below as a switch or a sign-out.
        const session=unconfirmedSession(currentUser.current);
        if(session){const confirmed=!!next&&session.confirm(next);if(!confirmed)session.reject(Error('Session unavailable'));sessionSettled();const at=sinceAppStart();recordClientEvent({kind:'session',code:confirmed?'confirmed':'rejected',message:at+'ms'});if(confirmed){recordStartupMark('sessionConfirmedMs',at);return;}}
        if(!next||currentUser.current&&currentUser.current.uid!==next.uid)purgeKeepPending();
        if(next&&offlineRepositoryRef.current?.revoked())void purgeTask.current.then(()=>{if(!disposed)setRepositoryRevision(value=>value+1)});
        if (offlineBlocked.current) { clear();currentUser.current=next;setUser(next);setStatus('offline');return; }
        resetSearch(); clear(); currentUser.current = next; setUser(next);setAuthRevision(value=>value+1);
        if (next) { setSignInError(null); setView(businessWorkspace?'dashboard':'borrowers'); setStatus('loading'); } else setStatus('signed_out');
      }, () => { const session=unconfirmedSession(currentUser.current);if(session){session.reject(Error('Session unavailable'));currentUser.current=null;setUser(null);sessionSettled();recordClientEvent({kind:'session',code:'rejected',message:sinceAppStart()+'ms'});} if (!disposed && !offlineBlocked.current) { clear(); setStatus('auth_unavailable'); } });
    } catch { setStatus(offlineBlocked.current ? 'offline' : 'unavailable'); }
    return () => { disposed = true; unsubscribe?.(); generation.current++;for(const controller of pendingReads.current)controller.abort();pendingReads.current.clear();pending.current?.abort(); };
  }, []);
  // R083: while the build check runs, a device-authorized session shows its saved workspace; reads wait at the startup gate.
  // The borrower list loaded then completes itself once the check is ready, so it is not loaded twice.
  const loadedWhileChecking=useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the workspace once per user, startup phase and repository, and again when authRevision changes (the re-auth trigger); load is recreated every render
  useEffect(()=>{if(!user)return;let active=true;const loaded=loadedWhileChecking.current;if(pwa.startup!=='upgrading')loadedWhileChecking.current=false;if(liveOfflineEnabled&&(offlineBlocked.current||pwa.startup==='offline')){void offlineRepository?.syncAuthorized().then(authorized=>{if(!active||currentUser.current!==user)return;if(authorized){setStatus('ready');if(!businessWorkspace)void load(user)}else setStatus('offline')});return()=>{active=false}}
    if(pwa.startup==='checking'){if(!(liveOfflineEnabled&&offlineRepository))return;void offlineRepository.syncAuthorized().then(authorized=>{if(!active||!authorized||currentUser.current!==user)return;setStatus('ready');if(!businessWorkspace){loadedWhileChecking.current=true;void load(user)}}).catch(()=>{});return()=>{active=false}}
    if(pwa.startup!=='ready')return;const proceed=()=>{if(businessWorkspace)setStatus('ready');else if(!loaded)void load(user)};
    // R132: a provisional session shows the saved workspace at once when the device lease is valid; without one it stays
    // "Connecting…" until Firebase confirms the account. Its reads wait at awaitStartup either way.
    const session=unconfirmedSession(user);if(!session){proceed();return}
    void(async()=>{const authorized=liveOfflineEnabled&&!!offlineRepository&&await offlineRepository.syncAuthorized().catch(()=>false);if(!active||currentUser.current!==user)return;if(!authorized){recordClientEvent({kind:'session',code:'no-lease',message:sinceAppStart()+'ms'});await session.ready}if(active&&currentUser.current===user)proceed()})().catch(()=>{});return()=>{active=false}},[user,pwa.startup,authRevision,offlineRepository]);
  async function login() {
    if (!auth || offlineBlocked.current) return;
    clear(); setSignInError(null); setStatus('signing_in');
    try { const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' }); await signInWithPopup(auth, provider); }
    catch (error) { clear(); const code=typeof error==='object'&&error!==null&&'code' in error?String(error.code):undefined; recordClientEvent({kind:'sign-in',code:code??'unknown'}); setSignInError({code}); setStatus(offlineBlocked.current ? 'offline' : 'signed_out'); }
  }
  const [confirmSignOut,setConfirmSignOut]=useState<string|null>(null);
  async function logout() {
    // Unsynced saved requests are never discarded by sign-out; the button is disabled while they exist and this re-check enforces it (fail closed).
    let pendingRows:unknown[];try{pendingRows=await offlineRepositoryRef.current?.list('pending')??[]}catch{setStatus('sign_out_error');return;}
    if(pendingRows.length){openSavedChanges();return;}
    void offlineRepositoryRef.current?.purge();
    unconfirmedSession(currentUser.current)?.reject(Error('Session unavailable'));
    resetSearch(); signingOut.current = true;
    clear(); currentUser.current = null; setUser(null); setStatus('signing_out');
    try {
      if (!auth) throw new Error('auth_unavailable');
      await signOut(auth);
      signingOut.current = false; setStatus(offlineBlocked.current ? 'offline' : 'signed_out');
    } catch { setStatus('sign_out_error'); }
  }
  const money = (value: string | null) => value === null ? t('Unavailable', 'ไม่มีข้อมูล') : new Intl.NumberFormat(thai ? 'th-TH' : 'en-TH', { style: 'currency', currency: 'THB', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Number(value));
  const date = (value: string | null) => value === null ? t('Unavailable', 'ไม่มีข้อมูล') : displayDate(value);
  useContextRefresh(status==='ready'&&view==='borrowers'&&!!selected&&!businessWorkspace&&!borrowerPayment&&!savedPayments&&borrowerEditor===undefined&&!aiSettings&&!newLoan&&!fullLoan&&!notificationPayment,t('First Loans Page / Refresh','หน้าแรกของสินเชื่อ / รีเฟรช'),()=>{if(user&&selected)void loadLoans(user,selected.id,undefined,1,true)});
  const [refreshFeedback,setRefreshFeedback]=useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears refresh feedback on navigation; view and the back key are the triggers
  useEffect(()=>{setRefreshFeedback('')},[view,activeBack?.navigationKey]);
  function refreshCurrentScreen(){
    pwa.checkUpdate();
    // One refresh icon does everything: it also wakes the saved-change coordinator (startSavedRequestSync) to send
    // saved changes, and syncs every local dataset domain; like the 30-second poll this runs beside an open edit.
    // The all-domain prepare goes first so the queued wake (resume) joins that cycle instead of starting a partial one.
    window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}}));
    if(pendingCount>0)window.dispatchEvent(new Event('mw-offline-queued'));
    const editing=!!workspace.current?.querySelector('form input:not([type="hidden"]):not(:disabled):not([readonly]),form textarea:not(:disabled):not([readonly]),form select:not(:disabled),.selected-payment');
    if(editing&&(!activeRefresh||activeRefresh.priority<10)){setRefreshFeedback(t('Your edits are kept. Finish this change before refreshing its source.','เก็บข้อมูลที่แก้ไขไว้แล้ว ทำรายการนี้ให้เสร็จก่อนรีเฟรชข้อมูลต้นทาง'));return;}
    setRefreshFeedback('');clearCachedReadFailures(offlineRepository?.scopeName);if(activeRefresh){activeRefresh.run();return;}
    if(!activeBack&&!searchOpen&&!savedPayments&&borrowerEditor===undefined&&!aiSettings&&!newLoan&&!fullLoan&&!borrowerPayment){if(view==='collection'){setCollectionRefresh(value=>value+1);return;}if(view==='borrowers'&&user){void load(user);return;}}
    setRefreshFeedback(t('This screen has no refreshable data. Your current entries are kept.','หน้านี้ไม่มีข้อมูลที่ต้องรีเฟรช เก็บข้อมูลที่กรอกไว้แล้ว'));
  }
  // SETTINGS-02: once the signed-out card shows, it carries the language choice; the menu stays only where it holds more (installed app, Back).
  const signedOutCard=!user&&!['loading','initializing','signing_in','signing_out'].includes(status)&&!['checking','upgrading','error'].includes(pwa.startup);
  // HDR-SYNC-05: while offline the banner explains an unavailable screen or a saved-data read, so the icon does not turn red
  // (read-cache.ts records no refresh failure for an offline read; a failure that persists shows again once online).
  const loadedState = awaitingSession ? 'loading' : pendingActivity>0 ? 'loading' : readRefreshFailed ? 'error' : ['loading', 'initializing', 'signing_in', 'signing_out'].includes(status) ? 'loading' : status !== 'ready' ? ['error', 'denied', 'sign_out_error', 'auth_unavailable', 'unavailable'].includes(status) ? 'error' : 'idle' : view === 'collection' ? collectionStatus : busy ? 'loading' : 'success';
  const headerState = loadedState==='error'&&!online ? 'idle' : loadedState;
  // R133 SYNC-ACT-UX-1: what the spinning refresh icon waits for, from the same inputs as headerState (null unless it spins).
  const activity=headerActivity({awaitingSession,status,requestKind,headerState});
  // R133 troubleshooting: startup steps of this launch (startup-timing.ts; each is recorded once).
  useEffect(()=>{if(pwa.startup!=='checking')recordStartupMark('startupCheckDone')},[pwa.startup]);
  // Stored only while a user session exists; a signed-out app keeps no storage (sign-out removes the key).
  const signedIn=!!user;
  useEffect(()=>{if(signedIn)setStartupTimingPersistence(true);else if(!['initializing','loading','signing_in'].includes(status))setStartupTimingPersistence(false)},[signedIn,status]);
  useEffect(()=>{if(status!=='ready')return;recordStartupMark('workspaceFirstRender');if(awaitingSession)recordStartupMark('provisionalShown')},[status,awaitingSession]);
  useEffect(()=>{if(offlinePreparation.lastChecked!==null)recordStartupMark('firstSyncDone')},[offlinePreparation.lastChecked]);
  const refreshPull=useWorkspaceGestures(workspace,{refreshing:headerState==='loading',scope:(user?.uid??'')+':'+view+':'+(activeBack?.navigationKey??'root')+':'+searchOpen+':'+status,refreshButtonRef:refreshButton,refreshIdentity:activeRefresh});
  // R225 B5 (owner, Will; reverses B3 decision 5 for reviewers): Review stays a tab and carries its own count; for a reviewer
  // Chat is the first More row (visibleRoutes), and the More tab carries no count. Chat has no unread mark to move with it.
  const navigation = (location: 'desktop' | 'mobile-bottom' | 'more') => {
    if (status !== 'ready') return null;
    // R225 B10a (owner, Will): the Cash page and the Management sections are rows of their groups (navigationLayout): in More
    // each group is its own inset list under a section title (moreGroups); in the sidebar each is one collapsible group.
    const routes:NavigationRoute[] = visibleRoutes(location,routeOptions);
    const items=location==='mobile-bottom'?routes.map(route=>({kind:'route' as const,route})):navigationLayout(routes,location==='more'?!!commandAccess:true).filter(item=>location!=='more'||item.kind==='route');
    // RV-NAV-03: the Review button carries the count (up to 9, then 9+) and names it.
    const routeName=(route:NavigationRoute)=>route.id==='review'?navLabel(review.count,thai):t(route.en,route.th);
    // Exactly one tab is current: its own view, or More for a view that is not a tab (a More row and what it opened).
    const current=(route:NavigationRoute)=>location==='mobile-bottom'?(route.id==='more'?view==='more'||!tabIds.includes(view):view===route.id):view===route.id&&route.id!=='management'&&!(location==='desktop'&&igConfirm);
    const open=(route:NavigationRoute)=>{collapseTabletNavigation();changeView(route.id,undefined,location==='more'?'push':'none')};
    const count=(route:NavigationRoute)=>route.id==='review'&&review.count>0;
    // UX-R225-B10-02: in the icon rail every group is closed (one icon, no row icons under it); its icon opens the full
    // sidebar with that group expanded.
    const groupOpen=(group:NavigationGroup)=>!navigationCollapsed&&openGroups.includes(group.id);
    const toggle=(group:NavigationGroup)=>{const opening=!groupOpen(group);if(opening&&group.entries.some(entry=>entry.kind==='section'))void loadManagement().catch(()=>{});if(navigationCollapsed){setNavigationCollapsed(false);setOpenGroups([group.id]);return}setOpenGroups(value=>opening?value.includes(group.id)?value:[...value,group.id]:value.filter(id=>id!==group.id))};
    if (!items.length) return null;
    // R226 B11 (Echo UX-05): from 1051 px "Accounts to Confirm" is a sidebar row with its count, only above zero; it opens the
    // same list in the main pane (igConfirm), as More's row does on a phone. R228 B3 (Echo UX-R228-B3-01): it stands where More
    // has it, after Upcoming Charges and before the Cash group (accountsToConfirmAfter), no longer after Review or at the end.
    const igLabel=t('Accounts to Confirm','บัญชีที่รอยืนยัน');
    const igRow=location==='desktop'&&commandAccess&&igPendingCount!==null&&igPendingCount>0?<button type="button" key="ig-confirm" className="ig-confirm-nav" aria-label={igLabel+', '+igPendingCount} title={igLabel} aria-current={igConfirm?'page':undefined} onClick={()=>{collapseTabletNavigation();setIgConfirm(true)}}><span className="live-nav-icon" aria-hidden="true"><Icon name="borrowers"/><span className="live-nav-count">{countBadge(igPendingCount)}</span></span><span className="live-nav-label">{igLabel}</span></button>:null;
    const igIndex=accountsToConfirmAfter(items);
    return <nav className={location === 'mobile-bottom' ? 'live-bottom-nav' : location==='more' ? 'live-more-nav' : 'live-vertical-nav'} aria-label={location==='more'?t('More destinations','รายการเพิ่มเติม'):t('Workspace navigation', 'เมนูพื้นที่ทำงาน')}>{items.map((item,index)=>item.kind==='route'?<React.Fragment key={item.route.id}><button type="button" key={item.route.id} aria-label={routeName(item.route)} title={routeName(item.route)} aria-current={current(item.route) ? 'page' : undefined} onClick={() => open(item.route)}><span className="live-nav-icon" aria-hidden="true"><Icon name={item.route.icon}/>{count(item.route)&&<span className="live-nav-count">{countBadge(review.count)}</span>}</span><span className="live-nav-label">{t(item.route.en, item.route.th)}</span>{location==='more'&&<Icon className="more-row-chevron" name="next"/>}</button>{index===igIndex&&igRow}</React.Fragment>:<React.Fragment key={'group-'+item.group.id}><button type="button" className="nav-group-toggle" data-group={item.group.id} aria-label={t(item.group.en,item.group.th)} title={t(item.group.en,item.group.th)} aria-expanded={groupOpen(item.group)} onClick={()=>toggle(item.group)}>{/* UX-R225-B10-01: expanded, the toggle is a group header (no icon, grey, chevron at the end); the icon is the rail's only. */}<span className="live-nav-icon nav-group-icon" aria-hidden="true"><Icon name={item.group.icon}/></span><span className="live-nav-label">{t(item.group.en,item.group.th)}</span><Icon className="nav-disclosure-icon" name={groupOpen(item.group)?'up':'down'}/></button>{groupOpen(item.group)&&item.group.entries.map(entry=>groupEntry(entry,'desktop'))}</React.Fragment>)}{igIndex<0&&igRow}</nav>;
  };
  // One row of a navigation group. A section opens Management on it; from More it is a More destination (push) and its Back
  // returns to More with More's scroll position; the Cash page opens as its route does.
  const groupEntry=(entry:NavigationEntry,location:'desktop'|'more')=>{
    const label=entry.kind==='route'?t(entry.route.en,entry.route.th):t(entry.section.en,entry.section.th),icon=entry.kind==='route'?entry.route.icon:entry.section.icon;
    const isCurrent=location==='desktop'&&!igConfirm&&(entry.kind==='route'?view===entry.route.id:view==='management'&&managementSection===entry.section.id);
    const choose=()=>{collapseTabletNavigation();if(entry.kind==='route'){changeView(entry.route.id,undefined,location==='more'?'push':'none');return}if(location==='more')void loadManagement().catch(()=>{});setManagementSection(entry.section.id);changeView('management',undefined,location==='more'?'push':'none')};
    return <button type="button" className="management-nav-item nav-group-item" key={entry.kind==='route'?entry.route.id:entry.section.id} aria-label={label} title={label} aria-current={isCurrent?'page':undefined} onClick={choose}><span className="live-nav-icon" aria-hidden="true"><Icon name={icon}/></span><span className="live-nav-label">{label}</span>{location==='more'&&<Icon className="more-row-chevron" name="next"/>}</button>;
  };
  // R225 B10a (owner, Will): More lists each group as its own inset list under a plain section title (B9 did this for Management).
  const moreGroups=()=>status==='ready'?navigationLayout(visibleRoutes('more',routeOptions),!!commandAccess).flatMap(item=>item.kind==='group'?[item.group]:[]).map(group=><div className="more-nav-group" data-group={group.id} key={group.id}><h2 className="more-section-title" id={'more-group-'+group.id}>{t(group.en,group.th)}</h2><nav className="live-more-nav more-group-list" aria-labelledby={'more-group-'+group.id}>{group.entries.map(entry=>groupEntry(entry,'more'))}</nav></div>):null;
  const chooseLanguage = (value: boolean, compact: boolean) => {
    if(preferenceSave.blocked)return;
    if(value===thai){if(compact){setLanguageChoices(false);languageToggle.current?.focus({preventScroll:true})}return;}
    const previous=thai,revision=++languageRevision.current,repository=commandAccess?.offline,owner=currentUser.current;setThai(value); document.documentElement.lang = value ? 'th' : 'en';
    if(commandAccess)void preferenceSave.save({language:value?'ไทย':'English'}).catch(()=>{if(languageRevision.current!==revision||offlineRepositoryRef.current!==repository||currentUser.current!==owner)return;setThai(previous);document.documentElement.lang=previous?'th':'en'});
    if (compact) { setLanguageChoices(false); languageToggle.current?.focus({ preventScroll: true }); }
  };
  // R225 B8 (Echo, item 4): Cancel (and Escape, and the edge swipe) closes the search; focus goes quietly back to the field.
  function closeSearch() { finishSearchNavigation(); requestAnimationFrame(() => focusQuietly(searchToggle.current)); }
  function submitSearch(raw: string, reportInvalid = true) {
    cancelSearchTimer();
    if (composing.current || offlineBlocked.current || status !== 'ready') return;
    const query = raw.trim();
    if (raw.length > 512 || /[\u0000-\u001f\u007f]/u.test(raw) || [...query].length > 100) {
      searchInput.current?.setCustomValidity(t('Use up to 100 characters without control characters.', 'ใช้ไม่เกิน 100 ตัวอักษรและไม่ใช้อักขระควบคุม'));
      if (reportInvalid) searchInput.current?.reportValidity(); return;
    }
    searchInput.current?.setCustomValidity('');
    if (query === searchQuery.current) return;
    clear(); searchQuery.current = query; setAppliedQuery(query);
    if (view === 'collection') setCollectionRefresh(value => value + 1);
    else if (view==='borrowers'&&user) void load(user, undefined, 1, query);
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: debounced search per draft, open, composing, status, user and view (user and view are reset triggers); cancelSearchTimer and submitSearch are recreated every render
  useEffect(() => {
    cancelSearchTimer();
    if (!searchOpen || status !== 'ready' || searchComposing || searchDraft.trim() === searchQuery.current) return;
    const timerGeneration = searchTimerGeneration.current;
    setSearchPending(true);
    searchTimer.current = setTimeout(() => {
      if (timerGeneration !== searchTimerGeneration.current || composing.current || offlineBlocked.current) return;
      submitSearch(searchDraft, false);
    }, 300);
    return cancelSearchTimer;
  }, [searchDraft, searchOpen, searchComposing, status, user, view]);
  // R072: About is available signed in or out. Outside the signed-in workspace it opens over the current card with a Back (Escape and browser Back too).
  const aboutTransient=['loading','initializing','signing_in','signing_out'].includes(status)||['checking','upgrading'].includes(pwa.startup);
  const aboutTopLevel=status==='ready'&&!!user&&!['checking','upgrading','error'].includes(pwa.startup),showAboutOverlay=aboutOverlay&&!aboutTopLevel&&!aboutTransient;
  // UX-RECON-02: the data-check line links to About, at Troubleshooting.
  const openTroubleshooting=()=>{openAbout('data-check');revealWhenShown('.about-troubleshooting')};
  const openAbout=(trigger:string)=>{if(aboutTopLevel){changeView('about',undefined,trigger==='more'?'push':'none');return}aboutTrigger.current=trigger;try{history.pushState({mwAbout:true},'')}catch{/* Back still works from the header. */}setAboutOverlay(true)};
  const closeAbout=()=>{if(history.state?.mwAbout)history.back();else setAboutOverlay(false)};
  // biome-ignore lint/correctness/useExhaustiveDependencies: closeAbout reads only history and a state setter.
  useEffect(()=>{if(!aboutOverlay)return;const popped=()=>setAboutOverlay(false),onEscape=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return;event.preventDefault();closeAbout()};
    window.addEventListener('popstate',popped);document.addEventListener('keydown',onEscape);return()=>{window.removeEventListener('popstate',popped);document.removeEventListener('keydown',onEscape)}},[aboutOverlay]);
  // A session that restores while About is open closes it and pops its history entry, so browser Back is not spent on it.
  useEffect(()=>{if(!aboutTopLevel||!aboutOverlay)return;setAboutOverlay(false);try{if(history.state?.mwAbout)history.back()}catch{}},[aboutTopLevel,aboutOverlay]);
  const aboutWasOpen=useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus returns only when the overlay closes.
  useEffect(()=>{if(showAboutOverlay){aboutWasOpen.current=true;return}if(!aboutWasOpen.current)return;aboutWasOpen.current=false;if(aboutTopLevel)return;
    const triggers=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-about-trigger]')).filter(button=>button.getClientRects().length>0);(triggers.find(button=>button.dataset.aboutTrigger===aboutTrigger.current)??triggers[0])?.focus()},[showAboutOverlay]);
  useEffect(()=>{if(pwa.startup==='error')recordClientEvent({kind:'startup',code:'error'})},[pwa.startup]);
  const aboutButton=(icon:boolean,place:string)=>!aboutTransient&&<button type="button" className={'secondary-button'+(icon?' live-account-icon':'')} data-about-trigger={place} aria-label={t('About','เกี่ยวกับ')} title={t('About','เกี่ยวกับ')} aria-current={showAboutOverlay||aboutTopLevel&&view==='about'?'page':undefined} onClick={()=>openAbout(place)}>{icon?<Icon name="about"/>:t('About','เกี่ยวกับ')}</button>;
  // R225 B3 (decision 5): the drawer's account controls now live in More (signed in, under 1051 px) and on the status card
  // (every other state under 1051 px: signed out, install prompt, update waiting, denied, offline, startup); the sidebar keeps
  // its own from 1051 px. On a card that already has its own language choice or About, those are left out here.
  const accountControls = (compact:boolean,place:'sidebar'|'more'|'card',card:{about:boolean;language?:boolean}={about:true}) => {
    const wrapMore=(content:React.ReactNode)=>place==='more'?<div className="more-group">{content}</div>:content;
    const signOutNote=!compact && signOutControl.note && <p id={'signout-note-'+place} className="live-account-signout-note">{signOutControl.note}</p>;
    const reviewSaved=pendingVisible>0 && <button type="button" className="secondary-button live-account-review-saved" aria-label={t('Review Saved Changes','ตรวจรายการที่บันทึก')} title={t('Review Saved Changes','ตรวจรายการที่บันทึก')} onClick={openSavedChanges}>{compact ? <Icon name="waiting"/> : t('Review Saved Changes','ตรวจรายการที่บันทึก')}</button>;
    // The expanded desktop sidebar has no spare height (1280×800), so About sits as an icon beside the language choice; from
    // R225 B10 (three group headers in place of Cash and Management) Notifications sits there too, so Sign Out stays in view.
    // Saved changes and Notifications close the 1051-1199 px overlay sidebar, as its rows do, so it does not cover the page.
    const notificationsButton=(icon:boolean)=>status==='ready'&&user&&import.meta.env.VITE_NOTIFICATIONS==='enabled'&&<button type="button" className={'secondary-button'+(icon?' live-account-icon':'')} aria-label={t('Notifications','การแจ้งเตือน')} title={t('Notifications','การแจ้งเตือน')} aria-current={view==='notifications'?'page':undefined} onClick={()=>{if(place==='sidebar')collapseTabletNavigation();changeView('notifications')}}>{icon?<Icon name="notifications"/>:t('Notifications','การแจ้งเตือน')}</button>;
    const aboutBesideLanguage=place==='sidebar'&&!compact&&status==='ready'&&!!user,languageGroup=(place==='card'?card.language??!!user:!signedOutCard||place==='sidebar')&&(!compact || languageChoices) && /* biome-ignore lint/a11y/noNoninteractiveElementInteractions lint/a11y/useSemanticElements: the language choices are a group of buttons; Escape on the group closes the compact language panel */<div ref={compact ? languagePanel : undefined} id={compact ? 'live-language-choices' : undefined} className="language" aria-label={t('Language', 'ภาษา')} role="group" onKeyDown={event => { if (compact && event.key === 'Escape') { event.preventDefault(); setLanguageChoices(false); languageToggle.current?.focus({ preventScroll: true }); } }}><button type="button" disabled={preferenceSave.blocked} onClick={() => chooseLanguage(false, compact)} aria-pressed={!thai}>EN</button><button type="button" disabled={preferenceSave.blocked} onClick={() => chooseLanguage(true, compact)} aria-pressed={thai}>ไทย</button></div>;
    return <div className="live-account-controls">
    {/* UX-R225-B3-03: in More the app's controls are one grouped list (rows), and Sign out (with what guards it) the last group. */}
    {wrapMore(<>
    {status==='ready'&&user&&<WaitingToSyncButton repository={offlineRepository} thai={thai} compact={compact} dataCheck={!!offlinePreparation.dataCheckDomains} onClick={()=>{if(place==='more')moreScroll.current=window.scrollY;if(place==='sidebar')collapseTabletNavigation();setSavedPayments(true)}}/>}
    {!aboutBesideLanguage&&notificationsButton(compact)}
    {!aboutBesideLanguage&&(place!=='card'||card.about)&&aboutButton(compact,place)}
    {compact && <button type="button" ref={languageToggle} className="secondary-button live-account-icon" aria-label={t('Language', 'ภาษา')} title={t('Language', 'ภาษา')} aria-expanded={languageChoices} aria-controls="live-language-choices" onClick={() => setLanguageChoices(value => !value)}><Icon name="language"/></button>}
    {preferenceSave.message&&<p role="status">{preferenceSave.message}</p>}{aboutBesideLanguage?<div className="live-account-row">{languageGroup}{notificationsButton(true)}{aboutButton(true,place)}</div>:languageGroup}
    {pwa.canonical && <div className="live-pwa-controls">
      {pwa.canInstall && !pwa.standalone && <button type="button" className="secondary-button" aria-label={t('Install App', 'ติดตั้งแอป')} title={t('Install App', 'ติดตั้งแอป')} onClick={() => void pwa.install()}>{compact ? <Icon name="install"/> : t('Install App', 'ติดตั้งแอป')}</button>}
      {!pwa.canInstall && !pwa.standalone && <details><summary aria-label={t('Installation Help', 'วิธีติดตั้ง')} title={t('Installation Help', 'วิธีติดตั้ง')}>{compact ? <Icon name="details"/> : t('Installation Help', 'วิธีติดตั้ง')}</summary><p>{thai?<><strong>iPhone หรือ iPad (Safari):</strong> แตะปุ่มแชร์ แล้วเลือก <strong>เพิ่มไปยังหน้าจอโฮม</strong> แล้วแตะ <strong>เพิ่ม</strong> จากนั้นเปิด MW Credit จากไอคอนใหม่ การแจ้งเตือนใช้ได้เฉพาะเมื่อเปิดจากไอคอนนี้</>:<><strong>iPhone or iPad (Safari):</strong> tap the Share button, then <strong>Add to Home Screen</strong>, then <strong>Add</strong>. Open MW Credit from the new icon; notifications only work from there.</>}</p><p>{t('Other browsers: use the browser menu, then Install or Add to Home Screen.','เบราว์เซอร์อื่น: ใช้เมนูของเบราว์เซอร์ แล้วเลือกติดตั้งหรือเพิ่มไปยังหน้าจอโฮม')}</p></details>}
      {(pwa.waiting || pwa.reloadAvailable) && <button type="button" className="secondary-button" disabled={pwa.startup!=='ready'||pwa.activating||!pwa.safe} aria-label={pwa.reloadAvailable ? t('Reload App', 'โหลดแอปใหม่') : t('Update and Reload', 'อัปเดตและโหลดใหม่')} title={pwa.reloadAvailable ? t('Reload App', 'โหลดแอปใหม่') : t('Update and Reload', 'อัปเดตและโหลดใหม่')} onClick={pwa.update}>{compact ? <Icon name="app-update"/> : pwa.reloadAvailable ? t('Reload App', 'โหลดแอปใหม่') : t('Update and Reload', 'อัปเดตและโหลดใหม่')}</button>}
      {pwa.unavailable && <p role="status">{t('Install or update is currently unavailable. You can keep using the online app.', 'ยังไม่สามารถติดตั้งหรืออัปเดตได้ คุณยังใช้แอปออนไลน์ต่อได้')}</p>}
    </div>}
    </>)}
    {user && <div className="live-account-signout-group">
    {place!=='more'&&signOutNote}
    {pendingVisible>0 && commandAccess && <button type="button" className="secondary-button live-account-sync-now" disabled={syncingNow} aria-label={syncNowLabel(pendingVisible,thai)} title={syncNowLabel(pendingVisible,thai)} onClick={()=>void syncNow()}>{compact ? <Icon name="sync"/> : t('Sync Now','ซิงค์ตอนนี้')}</button>}
    {pendingVisible>0 && syncFeedback && <p role="status">{syncFeedback}</p>}
    {/* UX-R225-B4-05: in More the group reads Sync now, Review saved changes, then Sign Out last. */}
    {place==='more'&&reviewSaved}
    {place==='more'&&signOutNote}
    <button type="button" className="secondary-button live-account-signout" disabled={signOutControl.disabled} aria-disabled={signOutControl.disabled} aria-label={signOutControl.label} aria-describedby={!compact&&signOutControl.note?'signout-note-'+place:undefined} title={compact&&signOutControl.note?signOutControl.note:signOutControl.label} onClick={()=>setConfirmSignOut(place)}>{compact ? <Icon name="signout"/> : signOutControl.label}</button>
    {/* R225 B6 (UX-R225-B6-20): Sign Out asks first, in an action sheet; Cancel is the default. */}
    {confirmSignOut===place&&<ActionSheet message={t('Sign out of MW Credit on this device?','ออกจากระบบ MW Credit บนอุปกรณ์นี้หรือไม่')} action={signOutControl.label} cancel={t('Cancel','ยกเลิก')} onCancel={()=>setConfirmSignOut(null)} onAction={()=>{setConfirmSignOut(null);void logout()}}/>}
    {place!=='more'&&reviewSaved}
    </div>}
  </div>;};
  const commandAccess:CommandAccess|undefined=user && commandOriginAllowed(import.meta.env.VITE_COMMAND_API_ORIGIN||'') && (businessWorkspace||import.meta.env.VITE_COMMAND_FIXTURE_BORROWER_ID) ? {origin:import.meta.env.VITE_COMMAND_API_ORIGIN,fixtureBorrowerId:import.meta.env.VITE_COMMAND_FIXTURE_BORROWER_ID??'',ownerTesting:businessWorkspace,offline:offlineRepository??undefined,openSaved:openSavedChanges,...(liveOfflineEnabled?{prepareSync:prepareQueuedSync}:{}),onPosted:id=>{clear();setView('collection');setCollectionRefresh(value=>value+1);setPostedNotice(id)},awaitStartup,token:async()=>{await awaitStartup();if(pwaLatest.current.startup!=='ready'||offlineBlocked.current||currentUser.current!==user)throw Error('Session unavailable');return user.getIdToken()},authFailure:code=>{if(code===401)void expireSession();else {purgeKeepPending();clear();setStatus('denied')}}} : undefined;
  const upcomingAccess=(signedInUser:SessionUser)=>({offline:offlineRepository??undefined,awaitStartup,token:async()=>{await awaitStartup();if(pwaLatest.current.startup!=='ready'||offlineBlocked.current||currentUser.current!==signedInUser)throw Error('Session unavailable');return signedInUser.getIdToken()},authFailure:(code:number)=>{if(code===401)void expireSession();else{purgeKeepPending();clear();setStatus('denied')}}});
  const chatAccess=user&&chatOrigin?{origin:chatOrigin,...upcomingAccess(user)}:undefined;
  const preparationAccess=useRef(commandAccess);preparationAccess.current=commandAccess;
  // R226 B11: the count of accounts Muse flagged, read while More's list shows (its row is hidden at zero).
  // From 1051 px the sidebar row is always there (read again each time the list closes); on a phone, while More's list shows.
  const igPendingCount=useIgPendingCount(commandAccess,status==='ready'&&(wide||view==='more'&&!igConfirm&&!savedPayments),wide&&igConfirm);
  // R226 B11: the avatar photos (blob URLs in memory) leave with the signed-in user; R228 B2: so does the Dashboard's
  // remembered Today's Dues figure (another user's scope never matches it either).
  useEffect(()=>{if(!user){clearAvatarPhotos();forgetCollectionProgress()}},[user]);
  const troubleshootingContext=()=>({pwa,status,rootError,signInErrorCode:signInError?.code??null,uid:user?.uid??null,hasCommandAccess:!!commandAccess,repository:offlineRepository,preparation:offlineRepository?offlinePreparation:null});
  // biome-ignore lint/correctness/useExhaustiveDependencies: borrower list and detail subscriptions keyed by the repository and the narrow selections (selected?.id, selectedLoan?.id); commandAccess, selected and selectedLoan are recreated every render and must not resubscribe on each one
  useEffect(()=>{
    if(!commandAccess||status!=='ready'||view!=='borrowers'||busy)return;
    const cursor=borrowerCursors.current[borrowerPage-1],stops=[subscribeOfflineDataset<PageResult>(commandAccess,'/api/borrowers?limit=100'+(appliedQuery?'&q='+encodeURIComponent(appliedQuery):'')+(cursor?'&cursor='+encodeURIComponent(cursor):''),value=>{markBorrowersAnswered(true);setItems(value.items);setNextCursor(value.nextCursor);setAsOf(value.asOf)},undefined,{hold:()=>listPanel.current})];
    if(selected){const base='/api/borrowers/'+encodeURIComponent(selected.id),loanCursor=loanCursors.current[loanPage-1];stops.push(subscribeOfflineDataset<DetailResult>(commandAccess,base,value=>setSelected(value.item)));stops.push(subscribeOfflineDataset<LoanPageResult>(commandAccess,base+'/loans?limit=25'+(loanCursor?'&cursor='+encodeURIComponent(loanCursor):''),value=>{setLoans(value.items);setLoanCursor(value.nextCursor);setLoanAsOf(value.asOf)},undefined,{hold:()=>detailPanel.current}));if(selectedLoan)stops.push(subscribeOfflineDataset<LoanDetailResult>(commandAccess,base+'/loans/'+encodeURIComponent(selectedLoan.id),value=>{setSelectedLoan(value.item);setLoanDetailAsOf(value.asOf)}))}
    return()=>stops.forEach(stop=>{stop()});
  },[offlineRepository,status,view,appliedQuery,borrowerPage,loanPage,selected?.id,selectedLoan?.id,busy]);
  // R132: preparation also waits until a provisional session is confirmed, so its request timeouts do not run meanwhile.
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts offline preparation once per user, repository and the ready-and-not-held startup gate (and a confirmed session); commandAccess is rebuilt every render and the token is read through preparationAccess
  useEffect(()=>{if(status!=='ready'||startupHeld||awaitingSession||!commandAccess||!liveOfflineEnabled)return;return startOfflinePreparation({...commandAccess,token:async()=>{const access=preparationAccess.current;if(!access)throw Error('Session unavailable');return access.token()},authFailure:code=>preparationAccess.current?.authFailure(code)},{readOrigin:import.meta.env.VITE_API_ORIGIN})},[user?.uid,offlineRepository,status==='ready'&&!startupHeld&&!awaitingSession]);
  const preparingSync=useRef<{repository:typeof offlineRepository;task:Promise<void>}|null>(null);
  async function prepareQueuedSync(){
    const repository=offlineRepository;
    if(!liveOfflineEnabled||!repository||!user||currentUser.current!==user||!navigator.onLine)throw Error('Connection required');
    offlineBlocked.current=false;
    // R083: a queued sync waits for the startup check; an offline or failed check is retried and this attempt stops.
    if(pwaLatest.current.startup==='offline'||pwaLatest.current.startup==='error')pwaLatest.current.retryStartup();
    await awaitStartup();
    if(await repository.syncAuthorized())return;
    if(preparingSync.current?.repository===repository)return preparingSync.current.task;
    const task=(async()=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);try{
      const token=await user.getIdToken();if(currentUser.current!==user||offlineRepositoryRef.current!==repository||controller.signal.aborted)throw Error('Session unavailable');
      const response=await fetch(import.meta.env.VITE_COMMAND_API_ORIGIN+'/api/preferences',{headers:{Authorization:'Bearer '+token},signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
      if(currentUser.current!==user||offlineRepositoryRef.current!==repository)throw Error('Session unavailable');
      if(response.status===401||response.status===403){commandAccess?.authFailure(response.status);throw Error('Authentication required')}
      if(!response.ok)throw Error('Connection unavailable');await repository.authorize();
    }finally{clearTimeout(timer)}})();
    preparingSync.current={repository,task};try{await task}finally{if(preparingSync.current?.task===task)preparingSync.current=null}
  }
  const preferenceSave=usePreferenceSave(commandAccess,thai);
  // V169 theme colour: an optimistic choice (of this account) while its save runs, else a queued (not blocked) preference that carries
  // themeColour, else the server value read for this account, else the account's mirror. Applied on <html> and mirrored per
  // account; sign-out clears the variables and keeps the mirror.
  const themeUid=user?.uid??null,[themeServer,setThemeServer]=useState<{uid:string;value:string|null}|null>(null),[themeChoice,setThemeChoice]=useState<{uid:string;value:string|null}|null>(null);
  const themeMirror=useMemo(()=>themeUid?readThemeMirror(themeUid):null,[themeUid]),themeInputs=preferenceSave.pending?.command?.inputs;
  const pendingTheme:string|null|undefined=!preferenceSave.pendingBlocked&&themeInputs&&Object.hasOwn(themeInputs,'themeColour')&&(themeInputs.themeColour===null||validThemeColour(themeInputs.themeColour))?themeInputs.themeColour:undefined;
  const effectiveTheme=!themeUid?null:themeChoice?.uid===themeUid?themeChoice.value:pendingTheme!==undefined?pendingTheme:themeServer?.uid===themeUid?themeServer.value:themeMirror;
  const themeRow=useRef<{uid:string;requestId:string;value:string|null}|null>(null),themeShownFor=useRef<string|null>(null);
  if(themeUid&&pendingTheme!==undefined)themeRow.current={uid:themeUid,requestId:preferenceSave.pending.command.requestId,value:pendingTheme};
  useLayoutEffect(()=>{
    if(themeUid){applyThemeColour(effectiveTheme);writeThemeMirror(themeUid,effectiveTheme);themeShownFor.current=themeUid;return}
    // Signed out (or the start found no session): clear, but not before the provisional session of the first render arrives.
    if(themeShownFor.current!==null||status!=='initializing'){applyThemeColour(null);themeShownFor.current=null}
  },[themeUid,effectiveTheme,status]);
  // A queued theme that syncs later (another tab or the background sync) becomes the server value.
  useEffect(()=>{if(!themeUid)return;const synced=(event:Event)=>{const detail=(event as CustomEvent).detail,row=themeRow.current;if(detail?.kind==='synced'&&row&&row.uid===themeUid&&detail.requestId===row.requestId)setThemeServer({uid:row.uid,value:row.value})};window.addEventListener('mw-offline-sync-outcome',synced);return()=>window.removeEventListener('mw-offline-sync-outcome',synced)},[themeUid]);
  async function chooseTheme(value:string|null){
    const owner=user;if(!owner||!commandAccess?.ownerTesting||preferenceSave.blocked||(value!==null&&!validThemeColour(value)))return;
    setThemeChoice({uid:owner.uid,value});
    try{const result=await preferenceSave.save({themeColour:value});if(result.kind==='synced'&&currentUser.current===owner)setThemeServer({uid:owner.uid,value})}
    catch{/* The hook shows why; the server value shows again. */}
    finally{setThemeChoice(current=>current?.uid===owner.uid?null:current)}
  }
  const appearance=user&&commandAccess?.ownerTesting?{value:effectiveTheme,choose:(value:string|null)=>{void chooseTheme(value)},disabled:preferenceSave.blocked,message:preferenceSave.message,messageError:preferenceSave.messageError}:undefined;
  useEffect(()=>{const language=preferenceSave.pending?.command?.inputs?.language;if(language){languageRevision.current++;setThai(language==='ไทย');document.documentElement.lang=language==='ไทย'?'th':'en'}},[preferenceSave.pending]);
  const latestCommandAccess=useRef(commandAccess);latestCommandAccess.current=commandAccess;
  // R202: who sees Review. A reviewer's list read answers {ok,reviewer:true,items}; 403 (not a reviewer) and 404 (switch off)
  // remove the page; no answer (offline, 5xx) keeps the last known state, remembered per signed-in user for offline starts.
  const applyReview=(summary:{reviewer:boolean;count?:number})=>{const uid=currentUser.current?.uid;if(uid)setReviewerHint(uid,summary.reviewer);
    setReview(previous=>summary.reviewer?{reviewer:true,count:summary.count??previous.count}:{reviewer:false,count:0});
    if(summary.reviewer&&typeof summary.count==='number')syncAppBadge(summary.count);
    if(!summary.reviewer){setReviewItem(null);setReviewVisit(null);setView(current=>current==='review'?(businessWorkspace?'dashboard':'borrowers'):current)}};
  const latestApplyReview=useRef(applyReview);latestApplyReview.current=applyReview;
  // R225 B10a (owner, Will; option A): the app icon badge is the Review count while signed in (app-badge.ts); cleared at zero,
  // for a non-reviewer and on sign-out.
  const signedInUid=user?.uid;
  useEffect(()=>{syncAppBadge(signedInUid&&review.reviewer?review.count:0)},[signedInUid,review.reviewer,review.count]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: probes once per signed-in user, ready session and view change, and on return to the app; commandAccess is rebuilt every render and is read through latestCommandAccess
  useEffect(()=>{
    // R225 B6 (UX-R225-B6-09): the tab set stays as it was known for this user while the session or command access is (re)starting; only a signed-out or other user, or the service's own 403/404, takes Review away.
    if(status!=='ready'||!user||!commandAccess){if(!reviewerHint(user?.uid))setReview({reviewer:false,count:0});return}
    let active=true;const hinted=reviewerHint(user.uid);
    if(hinted)setReview(previous=>previous.reviewer?previous:{reviewer:true,count:0});else if(!review.reviewer)setView(current=>current==='review'?(businessWorkspace?'dashboard':'borrowers'):current);
    const probe=async()=>{const access=latestCommandAccess.current;if(!active||!access||access.offlineOnly||!navigator.onLine||document.visibilityState!=='visible'||(view==='review'||!!reviewVisit)&&review.reviewer)return;
      try{const response=await fetch(access.origin+REVIEW_PATH,{headers:{Authorization:'Bearer '+await access.token()},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
        const result=reviewListResult(response.status,await response.json().catch(()=>null));if(active&&result)latestApplyReview.current(result.reviewer?{reviewer:true,count:todoCount(result.items)}:{reviewer:false})}catch{/* no answer decides nothing */}};
    void probe();window.addEventListener('focus',probe);document.addEventListener('visibilitychange',probe);
    return()=>{active=false;window.removeEventListener('focus',probe);document.removeEventListener('visibilitychange',probe)};
  },[status==='ready',user?.uid,!!commandAccess,view,review.reviewer,!!reviewVisit]);
  // R215: Back from the visit (the header control, or the swipe that clicks it): the same review item, where it was left.
  const closeReviewVisit=()=>{flushSync(()=>{setCollectionStatus('idle');setReviewVisit(null);setView('review')});reviewReturn.restore()};
  async function syncNow(){
    const access=latestCommandAccess.current;if(!access||syncingNow)return;setSyncingNow(true);setSyncFeedback('');
    try{const result=await syncSavedRequests(access);window.dispatchEvent(new Event('mw-offline-saved'));if(result.reason==='offline'){setSyncFeedback(t('Waiting for a connection. Saved changes remain on this device.','รอการเชื่อมต่อ รายการที่บันทึกยังอยู่บนอุปกรณ์'));return;}if(result.reason==='connection'&&pwaLatest.current.startup!=='ready'){setSyncFeedback(t('Checking the app version. Try again in a moment.','กำลังตรวจสอบเวอร์ชันแอป โปรดลองอีกครั้งในอีกสักครู่'));return;}if(result.remaining>0)openSavedChanges();}catch{}
    finally{setSyncingNow(false)}
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts saved-request sync once per signed-in user, repository and ready startup; the callbacks read the latest commandAccess through latestCommandAccess, so listing commandAccess would restart the sync every render
  useEffect(()=>{
    if(!liveOfflineEnabled||status!=='ready'||pwa.startup!=='ready'||awaitingSession||!commandAccess?.offline)return;
    const initial=commandAccess;
    return startSavedRequestSync({...initial,prepareSync:()=>{const current=latestCommandAccess.current;if(!current||current.offline!==initial.offline)throw Error('Session unavailable');return current.prepareSync?.()??Promise.resolve()},token:()=>{const current=latestCommandAccess.current;if(!current||current.offline!==initial.offline)throw Error('Session unavailable');return current.token()},authFailure:code=>{const current=latestCommandAccess.current;if(current&&current.offline===initial.offline)current.authFailure(code)}});
  },[user?.uid,offlineRepository,status,pwa.startup,awaitingSession]);
  // R106: a chat record closes when the screen leaves chat or the signed-in user changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: view and user?.uid are the reset triggers
  useEffect(()=>{setChatRecord(null)},[view,user?.uid]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears notification state when the signed-in user changes; user?.uid is the reset trigger
  useEffect(()=>{setNotificationPayment(null);setIncomingNotification(null);setNotificationRequest(null)},[user?.uid]);
  const notificationsEnabled=import.meta.env.VITE_NOTIFICATIONS==='enabled';
  const openNotification=(request:{eventId:string;nonce:number})=>{setIncomingNotification(null);changeView('notifications');setNotificationRequest(request)};
  // biome-ignore lint/correctness/useExhaustiveDependencies: route only on arrival, session readiness or when the form blocker clears.
  useEffect(()=>{if(incomingNotification&&notificationsEnabled&&status==='ready'&&commandAccess&&pwa.safe)openNotification(incomingNotification)},[incomingNotification,status,!!commandAccess,pwa.safe]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: preloads management once when the session becomes ready with command access; the gate expressions are the triggers, not commandAccess identity
  useEffect(()=>status==='ready'&&businessWorkspace&&commandAccess?preloadManagementWhenIdle():undefined,[status==='ready',!!commandAccess]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads preferences once per user and ready status, and again when authRevision changes (the re-auth trigger); commandAccess is rebuilt every render and is read through refs
  useEffect(()=>{
    if(!user){preferenceOwner.current=null;return;}
    if(status!=='ready'||!commandAccess?.ownerTesting)return;
    const applyPreference=preferenceOwner.current!==user.uid;preferenceOwner.current=user.uid;
    let active=true;const revision=languageRevision.current,done=beginRequest(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    const current=()=>active&&currentUser.current===user&&offlineRepositoryRef.current===commandAccess.offline&&revision===languageRevision.current;
    const pendingLanguage=async()=>{const rows=await commandAccess.offline?.list('pending');return rows?.find(row=>row.value.command?.operation==='preference.update')?.value.command.inputs.language};
    const apply=(language:string|undefined)=>{if(current()&&applyPreference&&['English','ไทย'].includes(language??'')){setThai(language==='ไทย');document.documentElement.lang=language==='ไทย'?'th':'en'}};
    void(async()=>{try{
      const saved=await commandAccess.offline?.snapshot<{language:string}>('preference-language');
      const queued=await pendingLanguage();
      if(await commandAccess.offline?.authorized())apply(queued??saved?.value.language);
      const {response,data,fromCache}=await readCachedJson<any>(commandAccess,'/api/preferences',{signal:controller.signal});
      if(!active||!response.ok)return;
      // Pending selection may predate this effect or arrive during the read.
      const latestQueued=await pendingLanguage();
      const value=latestQueued??(fromCache&&saved?saved.value.language:data.item?.language);
      if(current()&&!latestQueued&&!fromCache&&['English','ไทย'].includes(value))await commandAccess.offline?.saveSnapshot('preference-language',{charges:[],language:value});
      // V169: a server read (not the cached dataset, which may predate a synced change) sets the theme unless a preference waits.
      if(active&&currentUser.current===user&&!fromCache&&data.item&&Object.hasOwn(data.item,'themeColour')&&!(await commandAccess.offline?.list('pending'))?.some(row=>row.value.command?.operation==='preference.update'))setThemeServer({uid:user.uid,value:validThemeColour(data.item.themeColour)?data.item.themeColour:null});
      if(active&&liveOfflineEnabled&&!fromCache)await commandAccess.offline?.authorize();
      apply(value);
    }catch{}finally{clearTimeout(timer);done()}})();
    return()=>{active=false;controller.abort()};
  },[user,status,authRevision]);
  // R083: the saved workspace stays during the check and an upgrade. A failed check keeps it, with a banner, only when
  // it was shown during the check; otherwise the startup card replaces it as before.
  // R132 (STARTUP-UX-4): with no saved copy to show, an unconfirmed session shows a plain "Connecting…" card after 300 ms
  // (no sign-in button while Firebase confirms); a confirmed session's first load keeps the header-only spinner.
  const connectingWait=status==='initializing'||status==='loading'&&awaitingSession,[connectingShown,setConnectingShown]=useState(false);
  useEffect(()=>{if(!connectingWait){setConnectingShown(false);return}const timer=setTimeout(()=>setConnectingShown(true),300);return()=>clearTimeout(timer)},[connectingWait]);
  const workspaceVisible=!!user&&status==='ready',workspaceShown=useRef(false);
  if(!workspaceVisible)workspaceShown.current=false;else if(pwa.startup==='checking')workspaceShown.current=true;
  const startupCard=['checking','upgrading'].includes(pwa.startup)&&!workspaceVisible||pwa.startup==='error'&&!(workspaceVisible&&workspaceShown.current);
  const businessView=commandAccess?businessWorkspaceView({view,managementSection,access:commandAccess,thai,query:appliedQuery,readOrigin:import.meta.env.VITE_API_ORIGIN,onLanguage:value=>{setThai(value);document.documentElement.lang=value?'th':'en'}}):null;
  // UXR-A11Y-02 (R185): the skip link moves focus to the page without a URL fragment, so the history (Back) is unchanged;
  // main is focusable only while it holds that focus.
  // R225 B3 (UX-APPLE-NAV-03, decision 6): one h1 stays in the bar with today's names; a presentational large title opens each
  // top-level screen under 1051 px, and the bar title fades in once it scrolls under the bar (IntersectionObserver, no scroll
  // listener). Child screens show the record's name in the bar (HeaderBack barTitle) and no large title.
  const barTitle=showAboutOverlay?t('About','เกี่ยวกับ'):user&&savedPayments?t('Saved Changes','รายการที่บันทึก'):user&&igConfirm&&(wide||view==='more')?t('Accounts to Confirm','บัญชีที่รอยืนยัน'):user?liveTitle(view,managementSection,t):t('MW Credit','MW สินเชื่อ');
  // A More destination's own Back to More does not make it a child screen: it keeps its large title and its search.
  // R225 B6 (UX-R225-B6-03): Back from a record slides as Back from a More page does; a Back inside a sheet, the back swipe
  // (which has already moved the page; nav-motion.ts) and a Back a guard keeps (the same Back entry stays) do not move.
  const runBack=(event:React.MouseEvent<HTMLButtonElement>)=>{const back=activeBack;if(!back)return;
    if(back.inSheet){back.run(event);return}
    runNavMotion('back',()=>flushSync(()=>back.run(event)),()=>{const now=currentHeaderBack();return now?.token!==back.token||now?.navigationKey!==back.navigationKey})};
  // R225 B6 (UX-R225-B6-12): a Management section opened from the Management list (its own Back step since B6a) is a More page
  // too, with its large title.
  const childBack=!!activeBack&&activeBack.navigationKey!=='more';
  // R225 B6 (UX-R225-B6-12): every More destination, Chat and Saved Changes included, opens with the large title; the page
  // does not repeat it as a heading of its own (About and Saved Changes keep theirs for assistive technology only).
  const largeTitleShown=status==='ready'&&!!user&&!childBack&&!showAboutOverlay&&!startupCard;
  // UX-APPLE-NAV-05 (decision 13): the DEV tag (environment colour, not the user's tint) beside the large and the bar title.
  // R225 B6 (owner, Will): no DEV tag beside the titles; the app icon and theme colour tell the environments apart.
  // NAV-03 (decision 7): the search form moves from the bar to under the large title; same form, handlers and names.
  // R225 B6 (UX-R225-B6-15): the borrower-name search shows only on the pages it filters (Management sections and Referrers,
  // which has its own field, never used it).
  const searchable=status==='ready'&&['borrowers','collection','loans','payments'].includes(view)&&!savedPayments&&(!childBack||wide);
  // R225 B8 (owner, Will, Thai ghost title): the large title collapses as soon as any of it reaches the bar, not once all of it
  // has gone under; collapsed, it is hidden (glass.css), so the transparent bar's bottom fade never shows a second title
  // behind the logo. TITLE_INK_MARGIN covers Thai marks drawn above the line box.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-observes when the large title mounts or the layout changes (shown, view and width are the triggers); the node is read from the ref
  useEffect(()=>{const node=largeTitle.current;if(!node){setTitleCollapsed(false);return}const height=Math.round(topbar.current?.getBoundingClientRect().height??56);const observer=new IntersectionObserver(([entry])=>setTitleCollapsed(!entry.isIntersecting||entry.intersectionRatio<.98),{rootMargin:`-${height+TITLE_INK_MARGIN}px 0px 0px 0px`,threshold:[0,.98,1]});observer.observe(node);return()=>observer.disconnect()},[largeTitleShown,view,wide]);
  // A destination opened from More (or that is not a tab) has Back to More under 1051 px; a record's own Back wins (priority).
  // A More destination (a row, or Saved changes opened over More) has Back to More, below any Back of its own.
  const backToMore=status==='ready'&&!!user&&!wide&&!showAboutOverlay&&(view==='more'?savedPayments||igConfirm:!tabIds.includes(view));
  // UX-R225-B3-01: a page opened from a scrolled More starts at the top; coming back to More returns to where it was. The
  // position is kept while More shows (listener removed in the same commit that leaves it, before any clamping scroll).
  const onMoreList=!wide&&view==='more'&&!savedPayments&&!igConfirm&&!showAboutOverlay,moreScroll=useRef(0),wasOnMoreList=useRef(onMoreList);
  useLayoutEffect(()=>{if(!onMoreList)return;const save=()=>{moreScroll.current=window.scrollY};window.addEventListener('scroll',save,{passive:true});return()=>window.removeEventListener('scroll',save)},[onMoreList]);
  useLayoutEffect(()=>{const was=wasOnMoreList.current;wasOnMoreList.current=onMoreList;if(was===onMoreList)return;if(was)window.scrollTo(0,0);else window.scrollTo(0,moreScroll.current)},[onMoreList]);
  // From 1051 px there is no More: a More view shows the first route instead.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the width or view changes; changeView is recreated every render
  useEffect(()=>{if(wide&&view==='more')changeView(businessWorkspace?'dashboard':'collection')},[wide,view]);
  const skipToContent=(event:React.MouseEvent<HTMLAnchorElement>)=>{event.preventDefault();const target=workspace.current;if(!target)return;target.setAttribute('tabindex','-1');target.addEventListener('blur',()=>target.removeAttribute('tabindex'),{once:true});target.focus()};
  return <div className="app-shell live-shell" data-preview-theme={applicationEnvironment} data-title-collapsed={!largeTitleShown||titleCollapsed?'':undefined} data-pull-phase={refreshPull?.phase} style={{'--workspace-pull':(refreshPull?.distance??0)+'px'} as React.CSSProperties}>{/* biome-ignore lint/a11y/useValidAnchor: a skip link is a link; its click moves focus without the #main fragment, which would add a Back entry to the app's own history */}<a className="skip-link" href="#main" onClick={skipToContent}>{t('Skip to content','ข้ามไปยังเนื้อหา')}</a><div className="workspace">
    <div className="workspace-pull-feedback" role="status" aria-live="polite" aria-atomic="true">{refreshPull&&refreshPull.phase!=='settling'&&<span className={'workspace-pull-cue'+(refreshPull.armed?' armed':'')}><Icon name={refreshPull.phase==='refreshing'||refreshPull.armed?'refresh':'down'}/><span>{refreshPull.phase==='refreshing'?t('Refreshing…','กำลังรีเฟรช…'):refreshPull.armed?t('Release to refresh','ปล่อยเพื่อรีเฟรช'):t('Pull to refresh','ดึงลงเพื่อรีเฟรช')}</span></span>}</div>
    <header ref={topbar} className="topbar">
    {activeBack&&<button type="button" ref={barBack} className="live-menu-toggle secondary-button has-back" disabled={activeBack.disabled} aria-label={activeBack.label} onClick={event=>runBack(event)}><Icon name="back"/></button>}
    <LiveBrand logo={logo} alt={t('MW Credit','MW สินเชื่อ')} title={barTitle} query={view==='chat'&&user&&!showAboutOverlay?chatTitle:appliedQuery} recordTitle={activeBack?.barTitle} child={!!activeBack}/>
    <div className={"live-header-actions"+(!wide&&headerActions.length?" has-page-actions":"")}>{(pwa.activating||pwa.reloading||pwa.startup==='upgrading'||pwa.startup==='checking'&&!workspaceVisible)&&<span className="app-update-status" role="status">{pwa.startup==='checking'?t('Checking app…','กำลังตรวจสอบแอป…'):pwa.activating||pwa.reloading?t('Updating app… you will return to this screen.','กำลังอัปเดตแอป… จะกลับมาที่หน้าจอนี้'):t('Updating app…','กำลังอัปเดตแอป…')}</span>}<span className="header-sync-cell"><SyncStatus preparation={offlinePreparation} thai={thai} visible={status==='ready'||offlinePreparation.syncActive} activity={activity}/></span>{status==='ready'&&user&&<DataCheckIndicator preparation={offlinePreparation} thai={thai} onOpen={openDataCheck}/>}{!wide&&status==='ready'&&<HeaderActionButtons actions={headerActions}/>}{(user||headerState==='loading')&&<button type="button" ref={refreshButton} className={"live-header-refresh collection-update"+(headerState==='error'?' refresh-failed':'')} data-refresh-state={headerState} aria-busy={headerState==='loading'} disabled={status!=='ready'||startupHeld||headerState==='loading'} aria-label={activeRefresh?.label??(view === 'collection' ? t('Refresh Collection — return to first page', 'รีเฟรชงานติดตาม — กลับหน้าแรก') : t('Refresh Borrowers — return to first page', 'รีเฟรชผู้กู้ — กลับหน้าแรก'))} title={headerState==='error'?t('Refresh failed — tap to retry','รีเฟรชไม่สำเร็จ — แตะเพื่อลองอีกครั้ง'):activeRefresh?.label??(view === 'collection' ? t('Refresh Collection — return to first page', 'รีเฟรชงานติดตาม — กลับหน้าแรก') : t('Refresh Borrowers — return to first page', 'รีเฟรชผู้กู้ — กลับหน้าแรก'))} onClick={refreshCurrentScreen}><span aria-hidden="true" className={headerState==='loading'?'collection-spinner':''}>{headerState!=='loading'&&<Icon name="refresh"/>}</span>{headerState==='error'&&<span className="refresh-failure-badge" aria-hidden="true"><Icon name="warning"/></span>}<span className="live-status-text" role="status" aria-live="polite">{refreshFeedback||(headerState==='loading'?activityLabel(activity,thai):headerState==='error'?t('Could not update','อัปเดตไม่สำเร็จ'):t('Ready','พร้อม'))}</span></button>}</div>
  </header><div className={'live-body ' + (navigationCollapsed ? 'nav-collapsed' : '')}><aside id="live-desktop-navigation" className="live-desktop-nav"><div className="live-nav-collapse-row"><button type="button" className="live-nav-collapse" aria-expanded={!navigationCollapsed} aria-controls="live-desktop-navigation" aria-label={navigationCollapsed ? t('Expand Navigation', 'ขยายเมนู') : t('Collapse Navigation', 'ย่อเมนู')} title={navigationCollapsed ? t('Expand Navigation', 'ขยายเมนู') : t('Collapse Navigation', 'ย่อเมนู')} onClick={() => setNavigationCollapsed(value => !value)}><Icon name={navigationCollapsed?'panel-open':'panel-close'}/></button></div>{navigation('desktop')}{accountControls(navigationCollapsed,'sidebar')}</aside><main ref={workspace} id="main" data-workspace={view} data-management-section={managementSection} onClickCapture={event => { if (searchOpen && event.target instanceof Element && event.target.closest('button:not(:disabled)') && !event.target.closest('.live-search')) finishSearchNavigation(); }}>
    {/* R225 B9 (owner): a Management section opened from More's Management group is a More destination like the others: its
        Back (and the back swipe) returns to More. */}
    {backToMore&&<HeaderBack navigationKey="more" priority={0} aria-label={t('Back to More','กลับไปที่เพิ่มเติม')} onClick={()=>{if(view==='more'){setSavedPayments(false);setIgConfirm(false)}else changeView('more',undefined,'back')}}/>}
    {(largeTitleShown||searchable)&&<div className="large-title-block">{largeTitleShown&&<div ref={largeTitle} className="large-title" aria-hidden="true"><span className="large-title-text">{barTitle}</span></div>}{searchable&&(searchOpen?/* biome-ignore lint/a11y/noNoninteractiveElementInteractions lint/a11y/useSemanticElements: role=search marks the search form as the search landmark; the native search element is not used yet and the form handles Enter and composition keys */<form className="live-search" role="search" aria-label={t('Borrower name search', 'ค้นหาชื่อผู้กู้')} onSubmit={event => { event.preventDefault(); submitSearch(searchDraft); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } if (event.key === 'Enter' && (event.nativeEvent.isComposing || composing.current)) event.preventDefault(); }}>
        {/* R225 B8 (Echo, item 4): the open field keeps the closed field's place and shape: the search glyph (the spinner while
            loading) at the left, Clear only with text; Enter or the keyboard's Search key submits (no Submit button); the text
            Cancel replaces Back from Search with the same handler (the edge swipe uses it as its Back). */}
        <span className="live-search-box"><span aria-hidden="true" className={'live-search-glyph'+(searchPending || headerState === 'loading' ? ' collection-spinner' : '')}>{!(searchPending || headerState === 'loading')&&<Icon name="search"/>}</span>
        <input ref={searchInput} type="search" enterKeyHint="search" aria-label={t('Search Thai or English name', 'ค้นหาชื่อไทยหรืออังกฤษ')} placeholder={t('Thai or English name', 'ชื่อไทยหรืออังกฤษ')} value={searchDraft} maxLength={512} onCompositionStart={() => { composing.current = true; setSearchComposing(true); cancelSearchTimer(); }} onCompositionEnd={event => { composing.current = false; setSearchComposing(false); setSearchDraft(event.currentTarget.value); }} onChange={event => { cancelSearchTimer(); event.target.setCustomValidity(''); setSearchDraft(event.target.value); }} />
        {searchDraft&&<button type="button" className="live-search-clear" aria-label={t('Clear Search', 'ล้างการค้นหา')} title={t('Clear Search', 'ล้างการค้นหา')} onClick={() => { composing.current = false; setSearchComposing(false); setSearchDraft(''); submitSearch(''); searchInput.current?.focus(); }}><Icon name="clear"/></button>}</span>
        <button ref={searchBack} type="button" className="live-search-cancel" aria-label={t('Cancel Search', 'ยกเลิกการค้นหา')} onClick={closeSearch}>{t('Cancel', 'ยกเลิก')}</button>
        <span className="live-status-text" role="status" aria-live="polite">{searchPending || headerState === 'loading' ? t('Loading…', 'กำลังโหลด…') : headerState === 'error' ? t('Could not update', 'อัปเดตไม่สำเร็จ') : t('Updated', 'อัปเดตแล้ว')}</span>
      </form>:<button type="button" ref={searchToggle} className="live-search-field" aria-label={t('Search Borrowers', 'ค้นหาผู้กู้')} title={t('Search Borrowers', 'ค้นหาผู้กู้')} onClick={() => { setSearchDraft(searchQuery.current); setSearchOpen(true); }}><Icon name="search"/><span>{appliedQuery||t('Thai or English name', 'ชื่อไทยหรืออังกฤษ')}</span></button>)}</div>}
    {refreshFeedback&&<p role="status" className="refresh-feedback">{refreshFeedback}</p>}
    {status==='ready'&&<SyncedToast thai={thai}/>}{status==='ready'&&user&&<DataCheckToast preparation={offlinePreparation} thai={thai}/>}<p role="status" className={'sync-toast'+(appUpdated?'':' idle')}>{appUpdated?t('App updated.','อัปเดตแอปแล้ว'):''}</p>
    {pwa.updateReady&&pwa.safe&&<output className="app-update-banner"><span>{t('A new version is ready.','มีเวอร์ชันใหม่พร้อมใช้')}</span><button type="button" className="secondary-button" onClick={pwa.update}>{t('Reload Now','โหลดใหม่เลย')}</button><button type="button" className="secondary-button" onClick={pwa.dismissUpdate}>{t('Later','ไว้ทีหลัง')}</button></output>}
    {pwa.startup==='error'&&!startupCard&&!showAboutOverlay&&<output className="app-update-banner startup-error-banner"><span>{t("Couldn't check the app version. Changes are paused.",'ตรวจสอบเวอร์ชันแอปไม่สำเร็จ หยุดการบันทึกไว้ก่อน')}</span><button type="button" className="secondary-button" onClick={pwa.retryStartup}>{t('Retry','ลองอีกครั้ง')}</button><button type="button" className="secondary-button" data-about-trigger="startup" onClick={()=>openAbout('startup')}>{t('About','เกี่ยวกับ')}</button></output>}
    {status==='ready'&&incomingNotification&&notificationsEnabled&&!pwa.safe&&<p role="status" className="offline-preparation-status notification-waiting-status">{t('A notification is waiting. Finish or leave this form to open it.','มีการแจ้งเตือนรออยู่ ทำรายการนี้ให้เสร็จหรือออกจากหน้านี้เพื่อเปิด')}<button type="button" onClick={()=>openNotification(incomingNotification)}>{t('Open Notification','เปิดการแจ้งเตือน')}</button></p>}
    {status==='ready'&&liveOfflineEnabled&&!online&&<p role="status" className="offline-mode-status">{t('You are offline. Payments and changes are saved on this device and sync when you reconnect.','ขณะนี้ออฟไลน์ รายการรับชำระและการแก้ไขจะบันทึกไว้ในอุปกรณ์นี้ และซิงค์เมื่อกลับมาเชื่อมต่อ')}</p>}
    {status==='ready'&&cachedReadFailure&&!(view==='borrowers'&&borrowerFailure&&!items.length)&&<p role="status" className="cached-read-status">{t('Showing saved data. Refresh when connected to get the latest.','กำลังแสดงข้อมูลที่บันทึกไว้ รีเฟรชเมื่อเชื่อมต่อเพื่อรับข้อมูลล่าสุด')}</p>}
    {temporarySignIn && <p role="status" className="live-scope">{t('This browser cannot remember sign-in; you will need to sign in again after refreshing.', 'เบราว์เซอร์นี้ไม่สามารถจดจำการลงชื่อเข้าใช้ได้ คุณต้องลงชื่อเข้าใช้อีกครั้งหลังรีเฟรช')}</p>}
    {status==='ready'&&postedNotice&&<div className="payment-success" role="status">{t('Payment received','รับชำระแล้ว')} <button type="button" className="text-action" onClick={()=>setPostedDetails(value=>!value)}>{t('Payment Details','รายละเอียดรับชำระ')}</button></div>}{status==='ready'&&postedNotice&&postedDetails&&commandAccess&&<PaymentResult access={commandAccess} requestId={postedNotice} thai={thai}/>}
    {showAboutOverlay?<><HeaderBack navigationKey="about" aria-label={user?t('Back','กลับ'):t('Back to Sign-in','กลับไปที่หน้าลงชื่อเข้าใช้')} onClick={closeAbout}><Icon name="back"/></HeaderBack><About pwa={pwa} thai={thai} email={user?.email??null} signedIn={!!user} logo={logo} hasCommandAccess={!!commandAccess} pendingVisible={pendingVisible} online={online} troubleshooting={troubleshootingContext} appearance={appearance}/></>:startupCard?<><StartupStatus startup={pwa.startup} t={t} canUseSaved={!!user} onRetry={pwa.retryStartup} onAbout={()=>openAbout('startup')} onUseSaved={()=>{offlineBlocked.current=true;setStatus('offline');pwa.continueSavedOffline()}}/><div className="card-account-controls">{accountControls(false,'card',{about:false})}</div></>:status === 'ready' ? notificationPayment&&commandAccess ? <NotificationPaymentRecord access={commandAccess} id={notificationPayment} thai={thai} onBack={()=>{setNotificationPayment(null);notificationReturn.restore()}}/> : newLoan&&commandAccess ? <LoanForm access={commandAccess} borrowerId={newLoan.borrowerId} borrowerLabel={newLoan.label} thai={thai} onBack={()=>setNewLoan(null)} onSaved={id=>{replaceBackTransition('root');setNewLoan(null);setFullLoan(id)}}/> : fullLoan&&commandAccess ? <FullLoanRecord access={commandAccess} id={fullLoan} thai={thai} onBack={()=>{setFullLoan(null);notificationReturn.restore()}}/> : borrowerEditor!==undefined&&commandAccess ? <BorrowerRecord key={borrowerEditor??'new'} access={commandAccess} id={borrowerEditor??undefined} thai={thai} chat={chatAccess} onBack={()=>setBorrowerEditor(undefined)} onSaved={()=>{setBorrowerEditor(undefined);if(user)void load(user)}}/> : aiSettings&&commandAccess ? <BorrowerAiSettings access={commandAccess} thai={thai} onBack={()=>{setAiSettings(false);borrowerReturn.restore()}}/> : savedPayments&&commandAccess ? <OfflinePayments access={commandAccess} thai={thai} onTroubleshooting={openTroubleshooting}/> : borrowerPayment&&commandAccess ? <SelectedCharges access={commandAccess} borrowerId={borrowerPayment} thai={thai} onBack={()=>setBorrowerPayment(null)}/> : igConfirm&&commandAccess&&(wide||view==='more') ? <IgAccountsToConfirm access={commandAccess} thai={thai}/> : view==='more' ? <MoreView thai={thai}>{navigation('more')}<IgConfirmRow count={igPendingCount} thai={thai} onOpen={()=>{moreScroll.current=window.scrollY;setIgConfirm(true)}}/>{moreGroups()}{accountControls(false,'more')}</MoreView> : view==='notifications' ? null : view==='about' ? <About pwa={pwa} thai={thai} email={user?.email??null} signedIn={!!user} logo={logo} hasCommandAccess={!!commandAccess} pendingVisible={pendingVisible} online={online} onReviewSaved={openSavedChanges} troubleshooting={troubleshootingContext} appearance={appearance}/> : view==='chat' ? chatAccess ? <React.Suspense fallback={<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>}>{chatRecord&&commandAccess&&<div ref={chatRecordView} className="chat-record-view">{(()=>{const back=closeChatRecord,backLabel=t('Back to Chat','กลับไปที่แชท');return chatRecord.type==='payment'?<NotificationPaymentRecord access={commandAccess} id={chatRecord.id} thai={thai} onBack={back} backLabel={backLabel}/>:chatRecord.type==='loan'?<FullLoanRecord access={commandAccess} id={chatRecord.id} thai={thai} onBack={back} backLabel={backLabel}/>:chatRecord.type==='borrower'?<SharedBorrowerDetail access={commandAccess} id={chatRecord.id} thai={thai} onBack={back} backLabel={backLabel}/>:chatRecord.type==='charge'?<ChatChargeRecord access={commandAccess} id={chatRecord.id} thai={thai} onBack={back} backLabel={backLabel}/>:<ChatExpenseRecords access={commandAccess} thai={thai} initialId={chatRecord.id} readOrigin={import.meta.env.VITE_API_ORIGIN} onBack={back} backLabel={backLabel}/>})()}</div>}<div hidden={!!chatRecord&&!!commandAccess} className="chat-record-host"><ChatWorkspace access={chatAccess} thai={thai} onTitle={setChatTitle} openRequest={chatOpen} onOpenRecord={commandAccess?openChatRecord:undefined} canOpenRecord={record=>!!commandAccess&&CHAT_RECORD_TYPES.includes(record.type)}/></div></React.Suspense> : null : view==='review'||reviewVisit&&view==='collection' ? commandAccess&&reviewer&&user ? <React.Suspense fallback={<p className="live-empty" role="status">{t('Loading…','กำลังโหลด…')}</p>}>{/* R215: the host is always there, so the Review page keeps its place in the tree (and its state) while Collection shows. */}<div className="review-host" hidden={view!=='review'}><ReviewWorkspace access={commandAccess} thai={thai} owner={user.uid} selectedId={reviewItem} onSelect={setReviewItem} onSummary={applyReview} onReceive={borrowerId=>{if(borrowerId)setBorrowerPayment(borrowerId);else changeView('collection')}} visible={view==='review'} onCollection={(borrower,target)=>{reviewReturn.leave(target);changeView('collection',{borrowerId:borrower.id,name:borrower.name})}}/></div>{reviewVisit&&view==='collection'&&<><HeaderBack navigationKey="review-collection" aria-label={t('Back to Review','กลับไปที่การตรวจสลิป')} onClick={closeReviewVisit}><Icon name="back"/></HeaderBack><CollectionRecords key={'review-visit:'+reviewVisit.nonce} origin={reviewVisit} topToken={collectionTop} thai={thai} request={collectionRequest} cancel={cancelPending} onStatus={setCollectionStatus} refreshToken={collectionRefresh} query={appliedQuery} commandAccess={commandAccess} /></>}</React.Suspense> : null : businessView ? businessView : view === 'collection' ? <CollectionRecords topToken={collectionTop} thai={thai} request={collectionRequest} cancel={cancelPending} onStatus={setCollectionStatus} refreshToken={collectionRefresh} query={appliedQuery} commandAccess={commandAccess} /> : <div className={'work-grid ' + (selected ? 'has-detail' : '')}>{/* biome-ignore lint/a11y/noNoninteractiveTabindex: the borrower list and detail panels on this line are keyboard-scrollable; tabIndex lets keyboard users scroll them */}<section ref={listPanel} tabIndex={0} className={'list-panel borrower-directory'+(borrowerListChat?' borrower-list-chat'+(commandAccess?.ownerTesting?' borrower-list-command':''):'')} aria-label={t('Borrower list', 'รายชื่อผู้กู้')}><div className="section-heading root-record-heading"><h2>{t('Borrower Directory', 'รายชื่อผู้กู้')}</h2>{commandAccess?.ownerTesting&&<><RecordAction icon="collection" className="icon-action" aria-label={t('AI Settings','ตั้งค่า AI')} title={t('AI Settings','ตั้งค่า AI')} onClick={event=>{borrowerReturn.leave(event.currentTarget);setAiSettings(true)}}/>{/* R225 B8: under 1051 px Add Borrower is the bar "+"; wide, it stays in the heading. */wide?<RecordAction icon="add" className="icon-action" aria-label={t('Add Borrower','เพิ่มผู้กู้')} title={t('Add Borrower','เพิ่มผู้กู้')} onClick={()=>setBorrowerEditor(null)}></RecordAction>:<HeaderAction kind="add" icon="add" label={t('Add Borrower','เพิ่มผู้กู้')} onClick={()=>setBorrowerEditor(null)}/>}</>}</div>{items.length>0&&<p className="list-count">{borrowerPage>1||nextCursor?borrowerRange(borrowerPage,items.length,thai):borrowerCount(items.length,thai)}</p>}<p className="list-meaning-legend list-column-headers"><span>{t('Principal outstanding','เงินต้นคงค้าง')}</span><span>{t('Interest earned','ดอกเบี้ยที่ได้รับ')}</span></p>{items.length ? items.map((row, index) => <React.Fragment key={row.id}>{(index === 0 || items[index - 1].hasActiveLoan !== row.hasActiveLoan) && <h3 className={'record-group-heading ' + (row.hasActiveLoan === true ? 'group-active' : row.hasActiveLoan === false ? 'group-inactive' : 'group-unknown')}>{row.hasActiveLoan === true ? t('Active Borrowers', 'ผู้กู้ที่มีสินเชื่อ') : row.hasActiveLoan === false ? t('Inactive Borrowers', 'ผู้กู้ที่ไม่มีสินเชื่อ') : t('Loan status unavailable', 'ไม่มีข้อมูลสถานะสินเชื่อ')}{/* R225 B9: the group's count, only while the whole list is on one page (a paged count would be the page's only). */borrowerPage===1&&!nextCursor&&<> <span className="record-group-count">{items.filter(other=>other.hasActiveLoan===row.hasActiveLoan).length}</span></>}</h3>}<article className={'borrower-tile list-row '+(row.hasActiveLoan===false?'inactive ':'')+(selected?.id===row.id?'selected':'')}><button type="button" className="borrower-tile-main" data-record-id={row.id} onClick={event=>{const opener=event.currentTarget;pushRecord(()=>{setBorrowerHistory(null);borrowerReturn.leave(opener,{top:false});void openBorrower(row)})}}><BorrowerLead access={commandAccess} id={row.id} version={row.avatarVersion} name={row.borrowerDisplayName??row.name}/><span><strong>{row.borrowerDisplayName??row.name??t('Unnamed borrower','ไม่ระบุชื่อผู้กู้')}</strong><span title={t('Principal outstanding','เงินต้นคงค้าง')}><span className="row-caption">{t('Principal','เงินต้น')} </span>{money(row.outstandingPrincipal)}</span></span><strong className={row.totalProfitEarned==null?'':Number(row.totalProfitEarned)>0?'profit-positive':Number(row.totalProfitEarned)<0?'profit-negative':''} title={t('Total Interest Earned','ดอกเบี้ยรวมที่ได้รับ')}>{money(row.totalProfitEarned??null)}</strong></button>{(()=>{/* R161 (owner, 15 November 2026): the chat button left of New loan, a sibling of the tile button; group or direct message. */const chat=borrowerChat(row),label=row.borrowerDisplayName??row.name??t('Unnamed borrower','ไม่ระบุชื่อผู้กู้'),purpose=chat?chatPurpose(chat.kind,thai):'';return chat||commandAccess?.ownerTesting?<div className="borrower-tile-actions">{chat&&<a className={'borrower-tile-chat'+(chat.kind==='dm'?' chat-link-dm':'')} href={chat.href} target="_blank" rel="noopener noreferrer" aria-label={purpose+', '+label} title={purpose}><Icon name="chat"/></a>}{commandAccess?.ownerTesting&&<button type="button" className="secondary-button icon-action" aria-label={t('New Loan for ','สินเชื่อใหม่สำหรับ ')+label} onClick={()=>setNewLoan({borrowerId:row.id,label})}><Icon name="new-loan"/></button>}</div>:null})()}</article></React.Fragment>) : borrowerFailure ? <LoadFailure thai={thai} title={t('Couldn’t load borrowers','โหลดรายชื่อผู้กู้ไม่ได้')} failure={borrowerFailure} busy={busy} onRetry={()=>{if(user)void load(user)}}/> : busy || !borrowersAnswered || borrowerReading ? <ListPlaceholder/> : <p className="live-empty">{appliedQuery ? t('No matching borrowers.', 'ไม่พบผู้กู้ที่ตรงกับการค้นหา') : t('No visible borrower records.', 'ไม่พบรายการผู้กู้ที่แสดงได้')}</p>}{/* R115, R131: pages of up to 100 borrowers (the API cap) with previous/next at the end; the search query stays applied
      across pages, and a new search, view change or refresh starts again at page 1. */}<CompactPager busy={busy} page={borrowerPage} previous={borrowerPage>1?()=>{if(user)void load(user,borrowerCursors.current[borrowerPage-2],borrowerPage-1)}:undefined} next={nextCursor?()=>{if(user)void load(user,nextCursor,borrowerPage+1)}:undefined} previousLabel={t('Previous Borrowers Page','หน้าผู้กู้ก่อนหน้า')} nextLabel={t('Next Borrowers Page','หน้าผู้กู้ถัดไป')}/></section><section ref={detailPanel} tabIndex={0} className={'detail-panel ' + (!selected ? 'unselected' : '')} aria-label={t('Borrower details', 'รายละเอียดผู้กู้')}>{selected ? commandAccess?.ownerTesting ? <SharedBorrowerDetail key={selected.id} access={commandAccess} id={selected.id} label={selected.borrowerDisplayName??selected.name??undefined} thai={thai} onBack={closeBorrower}/> : <><HeaderBack navigationKey="borrower-detail" className="back-button icon-action" aria-label={t('Back to List','กลับไปที่รายการ')} onClick={closeBorrower}><Icon name="back"/></HeaderBack>{(()=>{/* R161 (UX-R161-RO-01): a read-only user's borrower details (no New loan): the chat button on the name's line, right. */const chat=borrowerChat(selected),purpose=chat?chatPurpose(chat.kind,thai):'',name=<h2>{selected.borrowerDisplayName??selected.name}</h2>;return chat?<div className="borrower-readonly-heading">{name}<a className={'borrower-detail-chat'+(chat.kind==='dm'?' chat-link-dm':'')} href={chat.href} target="_blank" rel="noopener noreferrer" aria-label={purpose} title={purpose}><Icon name="chat"/></a></div>:name})()}<div className="detail-amounts"><div><span>{t('Principal outstanding','เงินต้นคงค้าง')}</span><strong>{money(selected.outstandingPrincipal)}</strong></div></div><p>{t('Created','วันที่สร้าง')} · {date(selected.createdDate)}</p>{selected.note&&<div className="issue-note"><strong>{t('Borrower note','หมายเหตุผู้กู้')}</strong><p>{selected.note}</p></div>}{user&&!selectedLoan&&<BorrowerUpcoming key={selected.id} id={selected.id} thai={thai} access={upcomingAccess(user)} commandAccess={commandAccess}/>}<LoanRecords thai={thai} page={loanPage} items={loans} selected={selectedLoan} busy={busy} loading={loanLoading} error={loanError} nextCursor={loanCursor} listAsOf={loanAsOf} detailAsOf={loanDetailAsOf} onSelect={id => { loanReturn.leave(id, { top: false }); void openLoan(id); }} onBack={() => { cancelPending(); loanBack.current = true; setSelectedLoan(null); setLoanDetailAsOf(''); setLoanError(null); setLoanLoading(false); loanReturn.restore(); if(user&&loansUnread.current)void loadLoans(user,selected.id,loanCursors.current[loanPage-1],loanPage,false,true); }} onRefresh={() => user && void loadLoans(user, selected.id, undefined, 1, true)} onPrevious={loanPage>1?()=>{if(user)void loadLoans(user,selected.id,loanCursors.current[loanPage-2],loanPage-1,true)}:undefined} onNext={() => user && loanCursor && void loadLoans(user, selected.id, loanCursor, loanPage + 1, true)} /></> : <p>{t('Select a borrower to view details.', 'เลือกผู้กู้เพื่อดูรายละเอียด')}</p>}</section></div> : ['loading','initializing','signing_in','signing_out'].includes(status) ? connectingWait&&connectingShown ? <><section className="access-blocked" role="status" aria-busy="true"><h2>{t('Connecting…','กำลังเชื่อมต่อ…')}</h2></section>{/* R225 B3: the drawer's controls (language, Saved changes, Sign out) stay reachable while the session connects. */<div className="card-account-controls">{accountControls(false,'card',{about:true,language:true})}</div>}</> : null : <section className="access-blocked" role="status"><h2>{status === 'offline' ? t('Connection required', 'ต้องเชื่อมต่ออินเทอร์เน็ต') : status === 'sign_out_error' ? t('Sign-out could not be completed', 'ไม่สามารถออกจากระบบได้สำเร็จ') : status === 'signing_out' ? t('Signing out…', 'กำลังออกจากระบบ…') : status === 'auth_unavailable' ? t('Sign-in is unavailable in this browser', 'ไม่สามารถลงชื่อเข้าใช้ในเบราว์เซอร์นี้ได้') : status === 'unavailable' ? t(applicationEnvironment==='prod'?'Production connection is not configured':'DEV connection is not configured',applicationEnvironment==='prod'?'ยังไม่ได้ตั้งค่าการเชื่อมต่อระบบจริง':'ยังไม่ได้ตั้งค่าการเชื่อมต่อ DEV') : status === 'denied' ? t('This account does not have access', 'บัญชีนี้ไม่มีสิทธิ์เข้าถึง') : status === 'expired' ? t('Please sign in again', 'กรุณาลงชื่อเข้าใช้อีกครั้ง') : status === 'error' ? t('Unable to load borrower records', 'ไม่สามารถโหลดข้อมูลผู้กู้ได้') : ['loading', 'initializing', 'signing_in'].includes(status) ? t('Connecting…', 'กำลังเชื่อมต่อ…') : t('Sign in to continue', 'ลงชื่อเข้าใช้เพื่อดำเนินการต่อ')}</h2><ErrorReference failure={rootError} thai={thai} />{status!=='offline'&&savedPayments&&user&&offlineRepository&&commandOriginAllowed(import.meta.env.VITE_COMMAND_API_ORIGIN||'')&&<OfflinePayments thai={thai} access={{origin:import.meta.env.VITE_COMMAND_API_ORIGIN,fixtureBorrowerId:import.meta.env.VITE_COMMAND_FIXTURE_BORROWER_ID??'',ownerTesting:businessWorkspace,offline:offlineRepository,offlineOnly:true,token:async()=>{throw Error('Offline')},authFailure:()=>{}}}/>}{status === 'offline' && <>{user&&offlineRepository&&commandOriginAllowed(import.meta.env.VITE_COMMAND_API_ORIGIN||'')&&<OfflinePayments thai={thai} access={commandAccess??{origin:import.meta.env.VITE_COMMAND_API_ORIGIN,fixtureBorrowerId:import.meta.env.VITE_COMMAND_FIXTURE_BORROWER_ID??'',ownerTesting:businessWorkspace,offline:offlineRepository,offlineOnly:true,token:async()=>{throw Error('Offline')},authFailure:()=>{}}}/>}<p>{t('Reconnect to load current records.', 'เชื่อมต่ออีกครั้งเพื่อโหลดข้อมูลปัจจุบัน')}</p><button type="button" className="secondary-button" onClick={() => window.location.reload()}>{t('Reconnect', 'เชื่อมต่ออีกครั้ง')}</button></>}{status === 'sign_out_error' && <button type="button" className="secondary-button" onClick={logout}>{t('Retry Sign Out', 'ลองออกจากระบบอีกครั้ง')}</button>}{status === 'auth_unavailable' && <button type="button" className="secondary-button" onClick={() => window.location.reload()}>{t('Retry Sign-in Setup', 'ลองตั้งค่าการลงชื่อเข้าใช้อีกครั้ง')}</button>}{['signed_out', 'expired', 'denied'].includes(status) && <button type="button" className="primary-button sign-in-button" onClick={login}>{t('Continue with Google', 'ดำเนินการต่อด้วย Google')}</button>}{['signed_out', 'expired', 'denied'].includes(status) && signInError && (()=>{const failure=signInFailureMessage(signInError.code,thai);return <p role="alert" className="sign-in-failure">{failure.text}{failure.code&&<> <code>{failure.code}</code></>}</p>})()}{!user && <fieldset className="language access-language" aria-label={t('Language', 'ภาษา')}><button type="button" disabled={preferenceSave.blocked} onClick={() => chooseLanguage(false, false)} aria-pressed={!thai}>EN</button><button type="button" disabled={preferenceSave.blocked} onClick={() => chooseLanguage(true, false)} aria-pressed={thai}>ไทย</button></fieldset>}{!user&&<button type="button" className="text-action access-about" data-about-trigger="card" onClick={()=>openAbout('card')}>{t('About','เกี่ยวกับ')}</button>}{status === 'error' && user && <button type="button" className="secondary-button" onClick={() => { if (view === 'collection') { clear(); setStatus('ready'); setCollectionRefresh(value => value + 1); } else void load(user); }}>{t('Try Again', 'ลองอีกครั้ง')}</button>}<div className="card-account-controls">{accountControls(false,'card',{about:!!user})}</div></section>}

  {status==='ready'&&commandAccess&&import.meta.env.VITE_NOTIFICATIONS==='enabled'&&<div className="notifications-view" hidden={view!=='notifications'||!!notificationPayment||!!fullLoan}><Notifications visible={view==='notifications'&&!notificationPayment&&!fullLoan} openRequest={notificationRequest} key={user?.uid} access={commandAccess} thai={thai} onTarget={target=>{if(target.kind==='review'){if(!reviewer)return;setNotificationPayment(null);setFullLoan(null);setView('review');setReviewItem(target.id);return}if(target.kind==='chat'){if(!chatOrigin)return;setNotificationPayment(null);setFullLoan(null);setView('chat');setChatOpen({threadId:target.id,nonce:Date.now()});return}if(view==='notifications'&&!notificationPayment&&!fullLoan)notificationReturn.leave(null);else notificationReturn.cancel();setView('notifications');if(target.kind==='loan'){setNotificationPayment(null);setFullLoan(target.id)}else{setFullLoan(null);setNotificationPayment(target.id)}}}/></div>}
  </main></div>{navigation('mobile-bottom')}</div></div>;
}
createRoot(document.getElementById('root')!).render(<App />);
