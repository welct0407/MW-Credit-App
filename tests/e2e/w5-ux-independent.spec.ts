import {test,expect,deviceClass,type Page} from './fixtures/test';
import {chooseLanguage,labelContrast,openDestination,routeSyntheticPreferences,sheetSettled,paymentInSheet,leavePayment,paymentQueued} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
// Wave 5 UX states (APP-UX-RECEIVE-01/03/04/05/06, SETTINGS-01/02/03, NAV-02, APP-OFFLINE-05) on the live-dev shell with synthetic data.
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=6900+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/w5-ux-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing',VITE_NOTIFICATIONS:'enabled'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(60000);
const auth=`let listener;const user={uid:'w5-ux-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('w5-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){const code=window.__signInFailure;if(code){window.__signInFailure=null;throw Object.assign(new Error('synthetic'),{code})}localStorage.setItem('w5-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('w5-owner');listener(null)};`;
const borrower={id:'w5-B',displayName:'W5 Synthetic Borrower',borrowerDisplayName:'W5 Synthetic Borrower',status:'not_paid',amountDue:'60',amountCollected:'0',amountRemaining:'60',hasActiveLoan:true,outstandingPrincipal:'60',totalProfitEarned:'0'};
const charges=Array.from({length:6},(_,i)=>({id:'w5-C'+i,chargeDate:'2026-10-07',loanDisplayKey:'W5 synthetic loan',amountRemaining:'10',principalRemaining:'10',interestRemaining:'0'}));
const draft={ok:true,mode:'dev-owner-testing',scope:'all',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',borrower:{id:borrower.id,displayName:borrower.displayName},accounts:[{id:'w5-A',label:'Synthetic receiving account'}]};
const eventId='00000000-0000-4000-8000-0000000000a5';
type State={posts:any[];notificationReads:string[];statusReads:number};
async function setup(page:Page,signIn=true){
 const state:State={posts:[],notificationReads:[],statusReads:0};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const u=new URL(r.request().url()),list=u.pathname.endsWith('/charges');return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:draft.businessDate,timezone:'Asia/Bangkok',asOf:draft.asOf,items:list?charges.map(x=>({...x,loanId:'w5-L',paymentStatus:'ยังไม่ชำระ',paymentDate:null,totalPaid:'0',receivedToday:'0'})):u.pathname.endsWith('/upcoming')?[]:[borrower],borrower,nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(path.includes('payment-drafts')){if(path.endsWith('/review')){const b=r.request().postDataJSON();const rows=charges.filter(x=>b.allocations.some((line:any)=>line.chargeId===x.id));return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges:rows,nextCursor:null})})}return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges,nextCursor:null})})}
  if(path==='/api/notifications/status'){state.statusReads++;return r.fulfill({contentType:'application/json',body:JSON.stringify({enabled:true,deviceRegistered:false,subscriptionId:null})})}
  if(/^\/api\/notifications\/[a-f0-9-]{36}$/.test(path)){state.notificationReads.push(path);return r.fulfill({contentType:'application/json',body:JSON.stringify({kind:'payment',id:'w5-payment'})})}
  if(path==='/api/dashboard')return r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})});
  if(r.request().method()==='POST'){state.posts.push(r.request().postDataJSON());return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'w5-payment',code:null,recordedAt:draft.asOf}})})}
  return r.fulfill({contentType:'application/json',body:'{"ok":true,"items":[],"nextCursor":null}'});
 });
 await routeSyntheticPreferences(page);
 await page.goto(base);await expect(page.getByRole('button',{name:'Continue with Google',exact:true})).toBeVisible();
 if(signIn){await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await chooseLanguage(page,'EN');}
 return state;
}
async function openReceiving(page:Page){
 await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).click();await page.locator('.collection-tile-main').first().click();
 await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toBeVisible();
}
const notify=(page:Page)=>page.evaluate(id=>new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=event=>resolve(event.data);navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{type:'NOTIFICATION_OPEN',v:1,eventId:id},ports:[channel.port2]}))}),eventId);

test('W5 signed-out shell names the product, offers language on the card and explains a failed sign-in',async({page})=>{
 await setup(page,false);const mobile=page.viewportSize()!.width<=1050;
 await expect(page.getByRole('heading',{level:1})).toHaveText('MW Credit');await expect(page.locator('.brand-logo')).toHaveAttribute('alt','MW Credit');
 await expect(page.getByRole('button',{name:/^Refresh /})).toHaveCount(0);await expect(page.getByRole('button',{name:'Open Navigation',exact:true})).toHaveCount(0);
 const card=page.locator('.access-blocked .access-language');if(mobile)await expect(card).toBeVisible();else await expect(card).toBeHidden();
 await chooseLanguage(page,'ไทย');await expect(page.getByRole('heading',{level:1})).toHaveText('MW สินเชื่อ');await expect(page.locator('.brand-logo')).toHaveAttribute('alt','MW สินเชื่อ');await expect(page.getByRole('heading',{name:'ลงชื่อเข้าใช้เพื่อดำเนินการต่อ',exact:true})).toBeVisible();await chooseLanguage(page,'EN');
 await page.evaluate(()=>{(window as any).__signInFailure='auth/popup-blocked'});const google=page.getByRole('button',{name:'Continue with Google',exact:true});await google.click();
 await expect(page.getByRole('alert')).toHaveText('The sign-in window was closed or blocked. Allow pop-ups for this site and try again.');await expect(google).toBeEnabled();
 await page.evaluate(()=>{(window as any).__signInFailure='auth/internal-error'});await google.click();await expect(page.getByRole('alert')).toHaveText('Sign-in did not complete. Try again. auth/internal-error');
 await google.click();await expect(page.getByRole('alert')).toHaveCount(0);await expect(page.getByRole('heading',{level:1})).toHaveText('Dashboard');await expect(page.getByRole('button',{name:/^Refresh /})).toBeVisible();
});

test('W5 receiving shows a labelled Review, a hint for Auto-assign, captions in review and says offline before saving',async({page,context})=>{
 const state=await setup(page);await openReceiving(page);
 const review=page.getByRole('button',{name:'Review Payment',exact:true});await expect(review).toHaveText('Review');await sheetSettled(page);const box=(await review.boundingBox())!;expect(box.height).toBeGreaterThanOrEqual(44);expect(box.width).toBeGreaterThanOrEqual(90);
 await expect(page.getByRole('button',{name:'Clear Draft',exact:true})).toHaveText('Clear Draft');
 const auto=page.getByRole('button',{name:'Auto-assign',exact:true});await expect(auto).toBeDisabled();await expect(auto).toHaveAccessibleDescription('Enter the amount received to use Auto-assign.');
 expect(await auto.evaluate(e=>({color:getComputedStyle(e).color,opacity:getComputedStyle(e).opacity}))).toEqual({color:'rgb(95, 95, 100)',opacity:'0.7'/* R225 B7 (spec 3): a disabled glass button is the secondary label at .7 */});
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('10');await expect(auto).toBeEnabled();for(const scheme of ['light','dark'] as const){await page.emulateMedia({colorScheme:scheme});expect(await labelContrast(auto),'UX-R225-B7-01 Auto-assign '+scheme).toBeGreaterThanOrEqual(4.5)}await page.emulateMedia({colorScheme:'light'});await expect(page.locator('#auto-assign-help')).toHaveCount(0);
 await page.locator('.payment-allocation-row input[type=checkbox]').first().check();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('w5-A');await review.click();
 const screen=page.locator('.selected-payment');await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeVisible();
 // R072: Edit and the confirm action share top, bottom and height (no baseline offset on iPhone). R225 B5 (UX-R225-B4-10):
 // in the sheet (under 1051 px) Review has no Edit (the bar's Back edits) and the action is a 44 px full-width button.
 const aligned=async(name:string|RegExp)=>{const action=(await screen.getByRole('button',{name,exact:typeof name==='string'}).boundingBox())!;expect(action.height).toBeGreaterThanOrEqual(44);if(page.viewportSize()!.width<1051){await expect(screen.getByRole('button',{name:'Edit',exact:true})).toHaveCount(0);return}const edit=(await screen.getByRole('button',{name:'Edit',exact:true}).boundingBox())!;expect(Math.abs(edit.y-action.y)).toBeLessThan(0.5);expect(Math.abs(edit.height-action.height)).toBeLessThan(0.5);expect(edit.height).toBeGreaterThanOrEqual(44)};await aligned(/^Confirm payment$/i);
 expect((await screen.innerText()).split('W5 Synthetic Borrower').length-1).toBe(1);for(const caption of ['Receiving account: Synthetic receiving account','Payment date: 08-Oct','Payment method: Bank Transfer'])await expect(screen).toContainText(caption);
 await context.setOffline(true);
 await expect(page.locator('.offline-mode-status')).toHaveText('You are offline. Payments and changes are saved on this device and sync when you reconnect.');await expect(page.locator('.offline-mode-status')).toHaveCSS('font-size','15px');
 await expect(screen.getByText(/^Offline: this payment will be saved on this device/)).toBeVisible();const save=page.getByRole('button',{name:'Save for Sync',exact:true});await expect(save).toBeEnabled();await aligned('Save for Sync');await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toHaveCount(0);
 await context.setOffline(false);await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeEnabled();await expect(page.locator('.offline-mode-status')).toHaveCount(0);expect(state.posts).toEqual([]);
 await context.setOffline(true);await save.click();await paymentQueued(page);
 const reference=screen.locator('details.request-reference');await expect(reference.locator('code')).toBeHidden();/* R225 B6 (UX-R225-B6-21): the app's chevron, not a triangle: no marker before the label, a chevron after it, 44 px. */expect(await reference.locator('summary').evaluate(e=>({before:getComputedStyle(e,'::before').content,after:getComputedStyle(e,'::after').content,list:getComputedStyle(e).listStyleType,height:e.getBoundingClientRect().height>=44}))).toEqual({before:'none',after:'""',list:'none',height:true});await reference.locator('summary').click();await expect(reference.locator('code')).toHaveText(/^[a-f0-9-]{36}$/);
 // R225 (UX-APPLE-A11Y-04): the copy button names what it copies.
 await expect(reference.getByRole('button',{name:'Copy Request Reference',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Open Saved Changes',exact:true}).click();await expect(page.getByRole('region',{name:'Saved unsynced changes',exact:true})).toBeVisible();expect(state.posts).toEqual([]);
 await context.setOffline(false);
});

test('W5 a notification tap waits while a form is open and opens in place otherwise',async({page})=>{
 const state=await setup(page);await openReceiving(page);
 expect(await notify(page)).toEqual({handled:true});
 await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toBeVisible();const waiting=page.locator('.notification-waiting-status');await expect(waiting).toContainText('A notification is waiting. Finish or leave this form to open it.');expect(state.notificationReads).toEqual([]);
 // R225 B4: under 1051 px the form is a modal sheet, so the page behind it (with Open notification) is inert; leaving the
 // sheet makes the app safe and the waiting notification opens by itself.
 if(paymentInSheet(page))await leavePayment(page);else await waiting.getByRole('button',{name:'Open Notification',exact:true}).click();await expect(page.locator('main[data-workspace="notifications"]')).toBeVisible();await expect.poll(()=>state.notificationReads).toEqual(['/api/notifications/'+eventId]);await expect(waiting).toHaveCount(0);
 await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).click();await expect(page.locator('main[data-workspace="collection"]')).toBeVisible();
 expect(await notify(page)).toEqual({handled:true});await expect(page.locator('main[data-workspace="notifications"]')).toBeVisible();await expect.poll(()=>state.notificationReads.length).toBe(2);await expect(waiting).toHaveCount(0);
});

test('W5 Notifications shows its state on open without a tap and never prompts',async({page})=>{
 // iPhone WebKit exposes Notification only to a Home Screen app, not a browser tab: stand one in so the page sees the installed-app API.
 await page.addInitScript(()=>{if(typeof Notification==='undefined')(window as any).Notification=class Notification{};(window as any).permissionRequests=0;Notification.requestPermission=async()=>{(window as any).permissionRequests++;return 'default'};Object.defineProperty(Notification,'permission',{configurable:true,get:()=>(window as any).__permission??'default'})});
 const state=await setup(page);await openDestination(page,'Notifications');
 await expect(page.locator('.notification-state')).toHaveText('On for your account, not on this device.');await expect(page.getByRole('button',{name:'Check Notification Status',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Enable on This Device',exact:true})).toBeVisible();
 expect(state.statusReads).toBeGreaterThanOrEqual(1);expect(await page.evaluate(()=>(window as any).permissionRequests)).toBe(0);
 // A browser-level block wins over the account state.
 await page.evaluate(()=>{(window as any).__permission='denied'});await page.getByRole('button',{name:'Notification History',exact:true}).click();await expect(page.locator('.notification-state')).toHaveText('Blocked by this browser. Allow notifications in site settings.');
});

test('W5 desktop sidebar fits 1280×800 with sign-out separated from language',async({page},info)=>{
 test.skip(deviceClass(info)!=='computer','Desktop sidebar only');await page.setViewportSize({width:1280,height:800});await setup(page);
 const nav=page.locator('.live-desktop-nav');await expect(page.getByRole('button',{name:'Sign Out',exact:true})).toBeVisible();
 expect(await nav.evaluate(e=>e.scrollHeight<=e.clientHeight)).toBe(true);
 const gap=await page.evaluate(()=>{const language=document.querySelector('.live-desktop-nav .language')!.getBoundingClientRect(),group=document.querySelector('.live-desktop-nav .live-account-signout-group')!,signOut=group.querySelector('.live-account-signout')!.getBoundingClientRect();return {space:signOut.top-language.bottom,border:getComputedStyle(group).borderTopStyle}});
 expect(gap.space).toBeGreaterThanOrEqual(12);expect(gap.border).toBe('solid');
 // UX-R225-B7-01: the sidebar's secondary buttons ("Saved changes: none") read at 4.5:1 or better on the glass panel.
 for(const scheme of ['light','dark'] as const){await page.emulateMedia({colorScheme:scheme});for(const button of await nav.locator('.live-account-controls .secondary-button').filter({visible:true}).all())expect(await labelContrast(button),scheme+' '+await button.textContent()).toBeGreaterThanOrEqual(4.5)}
});

// R226 B11 (owner, Will): with a navigation group open (here every group, the tallest case) and one of its pages showing, the
// sidebar's account controls stay pinned at its bottom: Sign Out is in view and is what a tap at its centre reaches.
// R226 B11 (Echo UX-05): with accounts flagged, the sidebar lists "Accounts to Confirm" with its count after Review; it opens
// the list in the main pane, and Sign Out stays pinned at 1280×800 with every group open.
test('W5 desktop sidebar: Accounts to Confirm after Review with its count; Sign Out stays pinned with every group open',async({page},info)=>{
 test.skip(deviceClass(info)!=='computer','Desktop sidebar only');await page.setViewportSize({width:1280,height:800});await page.emulateMedia({colorScheme:'light'});await setup(page,false);
 let pendingReads=0;
 await page.route('https://mw-credit-app-command-dev-test.run.app/api/ig-accounts/pending',r=>{pendingReads++;return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,count:3,items:[
  {id:'w5-p1',borrowerId:'w5-B',username:'synthetic.flagged',borrowerName:'W5 Synthetic Borrower',borrowerDescription:null,firstSeenAt:null,lastSeenAt:null,avatarVersion:null}]})})});
 await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await chooseLanguage(page,'EN');
 const nav=page.locator('.live-desktop-nav'),row=nav.getByRole('button',{name:'Accounts to Confirm, 3',exact:true});
 await expect(row).toBeVisible();await expect(row.locator('.live-nav-count')).toHaveText('3');
 // After Review when the session lists it; this synthetic session is no reviewer, so the row ends the list.
 const place=await row.evaluate(e=>({review:!!e.parentElement!.querySelector(':scope > button[aria-label^="Review"]'),previous:e.previousElementSibling?.getAttribute('aria-label')??'',last:e===e.parentElement!.lastElementChild}));
 if(place.review)expect(place.previous,'the row follows Review').toMatch(/^Review/);else expect(place.last,'without Review the row is last').toBe(true);
 for(const toggle of await nav.locator('.nav-group-toggle').all())if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
 const rows=nav.locator('.live-vertical-nav');await rows.evaluate(e=>{e.scrollTop=0});
 const signOut=nav.getByRole('button',{name:'Sign Out',exact:true});await expect(signOut).toBeVisible();
 const reach=await signOut.evaluate(button=>{const box=button.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return {inside:box.top>=0&&box.bottom<=innerHeight,hit:!!hit&&(hit===button||button.contains(hit))}});
 expect(reach).toEqual({inside:true,hit:true});
 // It opens the same list in the main pane; another sidebar row leaves it.
 await row.scrollIntoViewIfNeeded();await row.click();await expect(row).toHaveAttribute('aria-current','page');
 await expect(page.locator('.ig-confirm-view .ig-confirm-open strong')).toHaveText(['W5 Synthetic Borrower']);
 expect(pendingReads).toBeGreaterThanOrEqual(2);
 await nav.locator('.nav-group-item[aria-label="Partners"]').click();await expect(page.locator('.ig-confirm-view')).toHaveCount(0);await expect(row).not.toHaveAttribute('aria-current','page');
});
test('W5 desktop sidebar keeps Sign Out reachable at 1280×800 with a group open',async({page},info)=>{
 test.skip(deviceClass(info)!=='computer','Desktop sidebar only');await page.setViewportSize({width:1280,height:800});await page.emulateMedia({colorScheme:'light'});await setup(page);
 const nav=page.locator('.live-desktop-nav'),toggles=nav.locator('.nav-group-toggle');
 await expect(toggles.first()).toBeVisible();
 for(const toggle of await toggles.all())if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
 for(const toggle of await toggles.all())await expect(toggle).toHaveAttribute('aria-expanded','true');
 // A page inside a group shows (Partners, which renders on this shell's synthetic answers), the rows scrolled back to their top.
 const row=nav.locator('.nav-group-item[aria-label="Partners"]');const label=await row.getAttribute('aria-label');await row.click();await expect(row).toHaveAttribute('aria-current','page');
 const rows=nav.locator('.live-vertical-nav');
 expect(await rows.evaluate(e=>e.scrollHeight>e.clientHeight),'the open groups overflow the rows').toBe(true);await rows.evaluate(e=>{e.scrollTop=0});
 expect(await nav.evaluate(e=>e.scrollHeight<=e.clientHeight),'the sidebar itself does not scroll').toBe(true);
 const signOut=nav.getByRole('button',{name:'Sign Out',exact:true});await expect(signOut).toBeVisible();
 const reach=await signOut.evaluate(button=>{const box=button.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return {inside:box.top>=0&&box.bottom<=innerHeight,hit:!!hit&&(hit===button||button.contains(hit))}});
 expect(reach,label??'').toEqual({inside:true,hit:true});
 // The rows still scroll above the pinned controls: the last row can be scrolled clear of them.
 await rows.evaluate(e=>{e.scrollTop=e.scrollHeight});const clear=await page.evaluate(()=>{const rows=[...document.querySelectorAll('.live-desktop-nav .nav-group-item')],last=rows[rows.length-1].getBoundingClientRect(),controls=document.querySelector('.live-desktop-nav .live-account-controls')!.getBoundingClientRect();return last.bottom<=controls.top+1});
 expect(clear).toBe(true);
});
