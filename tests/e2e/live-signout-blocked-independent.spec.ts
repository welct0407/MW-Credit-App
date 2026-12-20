import {test,expect,type Page,emitSyntheticUser,layout,stacked} from './fixtures/test';
import {openMore,signOut} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
// APP-OFFLINE-02 / APP-UX-SETTINGS-05: while unsynced saved requests exist the Sign out button is disabled and described by a note
// ("N saved change(s) not synced yet…"), with "Sync Now" and "Review Saved Changes" beside it below a divider; logout() re-checks and fails closed. A denied (403) session keeps the
// saved-changes screen reachable, and a same-UID re-sign-in gets a working repository without a reload.
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=5400+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-signout-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(40000);
const auth=`let listener;export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function getAuth(){return {}};export async function setPersistence(){};const user={uid:'synthetic',getIdToken:async()=>'synthetic'};export function onAuthStateChanged(a,fn){listener=fn;window.emitUser=()=>fn(user);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener(user)};export async function signOut(){window.signouts=(window.signouts||0)+1;listener(null)};`;
const identity={issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic'},id='44444444-4444-4444-8444-444444444444';
const pendingRows=(page:Page)=>page.evaluate(async(identity:{issuer:string;uid:string})=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return ownerOfflineRepository(identity).list('pending')},identity);
const seedPending=(page:Page)=>page.evaluate(async({identity,id}:{identity:{issuer:string;uid:string};id:string})=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');const repo=ownerOfflineRepository(identity);await repo.authorize();await repo.savePending(id,{domain:'borrower',command:{requestId:id,operation:'borrower.update',targetId:'synthetic-target',expectedVersion:'a'.repeat(64),predecessorRequestId:null,receiptId:null,inputs:{note:'unsynced'}}})},{identity,id});
// The account controls: on the More tab up to 1050px (on the status card when the workspace is blocked, R225 B3); in the sidebar above, which starts as the 72px icon rail from 1051 to
// 1199px (iPad landscape), where the sign-out note is only a title, so the sidebar is expanded as a touch user would.
const expand=(page:Page)=>page.getByRole('button',{name:/^(Expand Navigation|ขยายเมนู)$/});
const collapse=(page:Page)=>page.getByRole('button',{name:/^(Collapse Navigation|ย่อเมนู)$/});
async function account(page:Page){if(stacked(page))await openMore(page);else if(await expand(page).count())await expand(page).click()}
// IPAD-NAV-01: from 1051 to 1199px the expanded sidebar overlays the page and a tap outside it collapses it again.
async function closeAccount(page:Page){
 if(stacked(page))return;
 if(layout(page)!=='compact'||!await collapse(page).count())return;
 const {width,height}=page.viewportSize()!;await page.mouse.click(width-8,height-8);
 await expect(expand(page)).toBeVisible();await expect(page.locator('.live-body')).toHaveClass(/nav-collapsed/);
}
type Routes={posts:string[];statusGets:number;status:number;applied:boolean};
async function setup(page:Page):Promise<Routes>{
 const routes:Routes={posts:[],statusGets:0,status:200,applied:false};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>r.fulfill({status:routes.status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,source:'dev',items:[],nextCursor:null,asOf:'2026-10-15T05:00:00Z'})}));
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>{const path=new URL(r.request().url()).pathname,method=r.request().method();
  if(routes.status!==200)return r.fulfill({status:routes.status,contentType:'application/json',body:'{"ok":false,"code":"access_denied"}'});
  if(path==='/api/operations'&&method==='POST'){routes.posts.push(path);return routes.applied?r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"recorded","originalOutcome":{"status":"applied","code":null}}'}):r.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"code":"command_unavailable"}'})}
  if(path==='/api/operations/'+id){routes.statusGets++;return r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"unresolved","safeToUseNewRequestId":false}'})}
  if(path==='/api/preferences')return r.fulfill({contentType:'application/json',body:'{"ok":true,"item":{"language":null}}'});
  if(path==='/api/dashboard')return r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})});
  return r.fulfill({contentType:'application/json',body:'{"ok":true,"items":[],"nextCursor":null}'})});
 await page.goto(base);return routes;
}
test('sign-out is blocked with sync and review affordances until the saved request is gone',async({page,context})=>{
 const routes=await setup(page);await seedPending(page);
 await emitSyntheticUser(page);
 await account(page);
 const blocked=page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true});
 await expect(blocked).toBeVisible();await expect(blocked).toBeDisabled();await expect(blocked).toHaveAttribute('aria-disabled','true');
 await expect(blocked).toHaveAccessibleDescription('1 saved change not synced yet. Sync before signing out.');
 await expect(page.getByText('1 saved change not synced yet. Sync before signing out.',{exact:true}).filter({visible:true})).toBeVisible();
 // Distinct accessible names: the header affordance never collides with the saved-changes screen's own "Sync Now".
 await expect(page.getByRole('button',{name:'Sync Now',exact:true})).toHaveCount(0);
 const syncSaved=page.getByRole('button',{name:/^Sync Now, 1 saved change$/}).filter({visible:true});await expect(syncSaved).toBeVisible();await expect(syncSaved).toHaveText('Sync Now');
 // A divider and at least 12px separate the language choice from the sign-out group. In More (under 1051 px, R225 UX-R225-B4-05) the order is
 // Sync now, Review, then the note and Sign out last; the sidebar keeps note, Sync now, Sign out, Review.
 const group=page.locator('.live-account-signout-group').filter({visible:true});await expect(group).toHaveCSS('border-top-style','solid');expect(parseFloat(await group.evaluate(e=>getComputedStyle(e).paddingTop))+parseFloat(await group.evaluate(e=>getComputedStyle(e).marginTop))).toBeGreaterThanOrEqual(12);
 expect(await group.locator(':scope > *').evaluateAll(es=>es.map(e=>e.className))).toEqual(await page.evaluate(()=>innerWidth<1051)?['secondary-button live-account-sync-now','secondary-button live-account-review-saved','live-account-signout-note','secondary-button live-account-signout']:['live-account-signout-note','secondary-button live-account-sync-now','secondary-button live-account-signout','secondary-button live-account-review-saved']);
 await expect(page.getByRole('button',{name:'Review Saved Changes',exact:true}).filter({visible:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).signouts??0)).toBe(0);expect(await pendingRows(page)).toHaveLength(1);
 // Offline: the affordance reports that it is waiting for a connection instead of staying silent.
 // Going offline re-renders the shell (mobile closes the drawer); reopen the account area before using the affordance.
 await context.setOffline(true);await account(page);await syncSaved.click();await expect(page.getByText('Waiting for a connection. Saved changes remain on this device.',{exact:true}).filter({visible:true})).toBeVisible();await context.setOffline(false);
 await account(page);await syncSaved.click();
 // The row cannot be applied (503) so it stays queued and the saved-changes screen opens with its reason.
 await expect(page.getByRole('region',{name:'Saved unsynced changes'})).toBeVisible();await expect.poll(()=>routes.posts.length).toBeGreaterThan(0);
 // The header names the Saved changes page while it is open, not the section it was opened from.
 await expect(page.locator('.topbar h1')).toHaveText('Saved Changes');expect(routes.statusGets).toBeGreaterThan(0);
 expect(await pendingRows(page)).toHaveLength(1);expect(await page.evaluate(()=>(window as any).signouts??0)).toBe(0);
 await page.evaluate(async({identity,id}:{identity:{issuer:string;uid:string};id:string})=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository(identity).remove('pending',id)},{identity,id});
 await account(page);
 const enabled=page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true});await expect(enabled).toBeVisible();await expect(enabled).toBeEnabled();
 await expect(page.getByRole('button',{name:'Review Saved Changes',exact:true})).toHaveCount(0);
 await closeAccount(page);
 await signOut(page);
 await expect(page.getByRole('heading',{name:'Sign in to continue',exact:true})).toBeVisible();expect(await page.evaluate(()=>(window as any).signouts)).toBe(1);
});
test('denied session keeps saved changes reviewable and a same-UID re-sign-in syncs them without a reload',async({page})=>{
 const routes=await setup(page);routes.status=403;await seedPending(page);
 await emitSyntheticUser(page);
 await expect(page.getByRole('heading',{name:'This account does not have access',exact:true})).toBeVisible();
 await expect.poll(async()=>(await pendingRows(page)).length).toBe(1);
 await account(page);
 const blocked=page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true});await expect(blocked).toBeVisible();await expect(blocked).toBeDisabled();await expect(blocked).toHaveAccessibleDescription(/^1 saved change not synced yet/);
 await page.getByRole('button',{name:'Review Saved Changes',exact:true}).filter({visible:true}).click();
 const region=page.getByRole('region',{name:'Saved unsynced changes',exact:true});await expect(region).toBeVisible();await expect(region).toContainText(id);
 await expect(page.locator('.topbar h1')).toHaveText('Saved Changes');
 await expect(region.getByText('Connect to verify this account before accessing saved records.',{exact:true})).toBeVisible();
 await expect(region.getByRole('button',{name:'Remove saved change',exact:true})).toHaveCount(0);
 // Membership is restored and the same UID signs in again: the saved request must sync with the fresh repository.
 routes.status=200;routes.applied=true;
 await page.getByRole('button',{name:'Continue with Google',exact:true}).click();
 await expect.poll(()=>routes.posts.length,{timeout:15000}).toBe(1);
 await expect.poll(async()=>(await pendingRows(page)).length).toBe(0);
 await account(page);await expect(page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true})).toBeEnabled();
});
test('sign-out fails closed when the pending list cannot be read',async({page})=>{
 await setup(page);
 await emitSyntheticUser(page);
 await account(page);await expect(page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true})).toBeEnabled();await closeAccount(page);
 await page.evaluate(()=>{IDBObjectStore.prototype.getAll=()=> {throw new DOMException('synthetic storage failure','InvalidStateError')}});
 await signOut(page);
 await expect(page.getByRole('heading',{name:'Sign-out could not be completed',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).signouts??0)).toBe(0);
});

test('the header refresh also wakes the saved-change sync while changes are saved on this device',async({page})=>{
 await setup(page);await seedPending(page);
 // Counted only while the tap is being handled, so a lease renewal after a later screen read does not satisfy it.
 // The all-domain prepare is dispatched before the wake, so the wake joins that cycle rather than starting a partial one.
 await page.evaluate(()=>{const w=window as any;w.__inTap=[];window.addEventListener('click',()=>{w.__tap=true;setTimeout(()=>{w.__tap=false})},true);window.addEventListener('mw-offline-queued',()=>{if(w.__tap)w.__inTap.push('queued')});window.addEventListener('mw-offline-prepare',e=>{if(w.__tap&&(e as CustomEvent).detail?.all)w.__inTap.push('prepare-all')})});
 await emitSyntheticUser(page);
 const refresh=page.locator('button.collection-update');await expect(refresh).toBeEnabled();
 await refresh.click();expect(await page.evaluate(()=>(window as any).__inTap)).toEqual(['prepare-all','queued']);
});
// IPAD-NAV-05: from 1051 to 1199px (iPad landscape) the expanded sidebar is scrolled down to reach Review saved changes;
// Review collapses it, and the icon rail comes back at its top, not at the expanded scroll position that hid the first icons.
// R226 B11: with Sign Out pinned at the foot, the navigation rows scroll inside the panel, so the rows' list is what scrolls.
test('iPad landscape: Review saved changes collapses the sidebar and the icon rail starts at its top',async({page})=>{
 await setup(page);await seedPending(page);await emitSyntheticUser(page);
 test.skip(layout(page)!=='compact','The overlaying sidebar of 1051-1199px');
 await account(page);const rail=page.locator('#live-desktop-navigation > .live-vertical-nav'),review=page.getByRole('button',{name:'Review Saved Changes',exact:true}).filter({visible:true});
 await expect(review).toBeVisible();await rail.evaluate(e=>{e.scrollTop=e.scrollHeight});expect(await rail.evaluate(e=>e.scrollTop),'the expanded sidebar scrolls').toBeGreaterThan(0);
 await review.click();await expect(page.getByRole('region',{name:'Saved unsynced changes',exact:true})).toBeVisible();
 await expect(page.locator('.live-body')).toHaveClass(/nav-collapsed/);await expect.poll(()=>rail.evaluate(e=>e.scrollTop)).toBe(0);
 await expect(page.locator('.topbar h1')).toHaveText('Saved Changes');
});
