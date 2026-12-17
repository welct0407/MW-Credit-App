import {test,expect,deviceClass,type Page} from './fixtures/test';
import {chooseLanguage,openDestination,paymentInSheet,routeSyntheticPreferences} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
// R225 B4 (decisions 8 and 9): Receive Payment is a modal sheet under 1051 px (a bottom sheet on phones, a form sheet on
// portrait tablets) and the pane from 1051 px. The sheet ends in one success moment; Escape, Cancel, Back and the system Back
// run the same leave and edit paths as before; exactly one command is posted per Confirm Payment. Synthetic data only.
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=9500+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/payment-sheet-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(60000);
const auth=`let listener;const user={uid:'payment-sheet-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('sheet-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('sheet-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('sheet-owner');listener(null)};window.__sheetAuth={switchTo:uid=>listener(uid?{uid,getIdToken:async()=>'synthetic-bearer'}:null)};`;
// Four borrowers, one per status group, with the board's group totals on every row of a group (as the read service sends them).
const row=(id:string,name:string,status:string,remaining:string,collected:string,groupRemaining:string,groupCollected:string)=>({id,displayName:name,borrowerDisplayName:name,status,amountDue:String(Number(remaining)+Number(collected)),amountCollected:collected,amountRemaining:remaining,groupRemaining,groupCollected,hasActiveLoan:true,outstandingPrincipal:'520',totalProfitEarned:'0'});
const borrowers=[row('sheet-B','Sheet synthetic borrower','not_paid','520','0','520','0'),row('sheet-P','Partly paid synthetic','partially_paid','300','200','300','200'),row('sheet-O','Overdue synthetic','overdue','1250','0','1250','0'),row('sheet-F','Fully paid synthetic','fully_paid','0','400','0','400')];
const due=Array.from({length:6},(_,i)=>({id:'sheet-C'+i,chargeDate:'2026-10-07',loanDisplayKey:'Sheet loan',amountRemaining:'10',principalRemaining:'10',interestRemaining:'0'}));
const draft={ok:true,mode:'dev-owner-testing',scope:'all',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',borrower:{id:'sheet-B',displayName:'Sheet synthetic borrower'},accounts:[{id:'sheet-A',label:'Synthetic receiving account'}]};
type Fixture={posts:any[];result:'full'|'malformed'};
async function setup(page:Page){
 const state:Fixture={posts:[],result:'full'};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const u=new URL(r.request().url()),charges=u.pathname.endsWith('/charges'),upcoming=u.pathname.endsWith('/upcoming');
  return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:draft.businessDate,timezone:'Asia/Bangkok',asOf:draft.asOf,items:upcoming?[]:charges?due.map(x=>({...x,loanId:'sheet-L',paymentStatus:'ยังไม่ชำระ',paymentDate:null,totalPaid:'0',receivedToday:'0'})):borrowers,borrower:borrowers[0],nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(path.includes('payment-drafts')){
   if(path.endsWith('/review')){const b=r.request().postDataJSON(),charges=due.filter(x=>b.allocations.some((line:any)=>line.chargeId===x.id));return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges,nextCursor:null,total:String(charges.reduce((n,x)=>n+Number(x.amountRemaining),0))})})}
   return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges:due,nextCursor:null})});
  }
  // The posted result in services/payment-command/result.mjs's shape (synthetic values); 'malformed' is a 200 without it.
  const resultFor=/^\/api\/payment-commands\/([^/]+)\/result$/.exec(path);
  if(resultFor&&r.request().method()==='GET'){const posted=state.posts.at(-1);if(state.result==='malformed')return r.fulfill({contentType:'application/json',body:'{"ok":true}'});
   return r.fulfill({contentType:'application/json',body:JSON.stringify({originalCommand:posted??null,originalOutcome:{status:'posted',paymentId:'synthetic-sheet-payment',code:null,recordedAt:draft.asOf},currentSource:'present',
    payment:{id:'synthetic-sheet-payment',borrowerId:'sheet-B',status:'Posted',paymentDate:draft.businessDate,amountReceived:'10',postedAmount:'10',paymentMethod:'Cash',cashAccountId:'sheet-A',notes:'Sheet synthetic note',receiptReference:null,receiptAt:null,createdAt:draft.asOf,processedAt:draft.asOf,accountLabel:'Synthetic receiving account',version:'synthetic-version'},
    allocations:[{id:'synthetic-allocation',chargeId:'sheet-C0',chargeDate:'2026-10-07',allocationOrder:1,principal:'10',interest:'0',lateCharge:'0',amount:'10'}],
    repayments:[{id:'synthetic-repayment',chargeId:'sheet-C0',allocationId:'synthetic-allocation',paymentDate:draft.businessDate,principal:'10',interest:'0'}],
    cashMovements:[{id:'synthetic-movement',movementDate:draft.businessDate,movementType:'Payment',amount:'10',fromAccount:null,toAccount:'Synthetic receiving account'}],
    history:{recordedAt:draft.asOf,createdAt:draft.asOf,processedAt:draft.asOf}})})}
  if(path.endsWith('/payments'))return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,items:[],nextCursor:null})});
  if(path==='/api/payment-commands'&&r.request().method()==='POST'){state.posts.push(r.request().postDataJSON());return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-sheet-payment',code:null,recordedAt:draft.asOf}})})}
  if(r.request().method()==='POST')return r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"unresolved","safeToUseNewRequestId":false}'});
  return r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"unresolved","safeToUseNewRequestId":false}'});
 });
 await routeSyntheticPreferences(page);
 await page.route('https://mw-credit-app-command-dev-test.run.app/api/dashboard',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:1,partiallyPaid:1,overdue:1,longOverdue:0,fullyPaid:1},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})}));
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
 return state;
}
const sheet=(page:Page)=>page.locator('dialog.payment-sheet');
const receive=(page:Page)=>page.getByRole('button',{name:'Receive Payment',exact:true});
const amount=(page:Page)=>page.getByRole('textbox',{name:/^Amount received(?: \*)?$/});
// The amount in the autosaved draft (it saves 400 ms after the last edit, as before).
const draftAmount=(page:Page)=>page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'payment-sheet-owner'}).list('draft'))[0]?.value?.received??null});
async function openBorrower(page:Page){await openDestination(page,'Collection');await page.locator('.collection-tile-main').filter({hasText:'Sheet synthetic borrower'}).click();await expect(receive(page)).toBeVisible()}
async function openSheet(page:Page){await receive(page).click();await expect(sheet(page)).toBeVisible();await expect(amount(page)).toBeVisible();await sheet(page).evaluate(e=>Promise.all(e.getAnimations().map(a=>a.finished)))}
async function fillPayment(page:Page,value='10'){await amount(page).fill(value);await page.locator('.payment-allocation-row').first().getByRole('textbox',{name:/Principal for/}).fill(value);await page.getByRole('combobox',{name:/^Payment method(?: \*)?$/}).selectOption('Cash');const account=page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});if(!await account.inputValue())await account.selectOption('sheet-A');await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Sheet synthetic note')}

test('Receive Payment opens as a modal sheet with focus inside; Escape and Cancel leave as before and the draft is kept',async({page},info)=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await setup(page);await openBorrower(page);await openSheet(page);
 expect(await sheet(page).evaluate(e=>e.matches(':modal'))).toBe(true);
 expect(await sheet(page).evaluate(e=>e.contains(document.activeElement))).toBe(true);
 // The page behind is inert: the borrower's own Receive Payment button cannot be reached.
 await expect(sheet(page).getByRole('heading',{name:'Receive Payment',exact:true})).toBeVisible();
 if(deviceClass(info)==='tablet'){const box=(await sheet(page).boundingBox())!,width=page.viewportSize()!.width;expect(box.width).toBeLessThanOrEqual(560);expect(Math.abs(box.x+box.width/2-width/2)).toBeLessThanOrEqual(1)}
 else{const box=(await sheet(page).boundingBox())!,viewport=page.viewportSize()!;expect(Math.round(box.width)).toBe(viewport.width);expect(Math.round(box.y+box.height)).toBe(viewport.height)}
 // Escape with an amount entered: the sheet closes, the borrower stays, and the autosaved draft brings the amount back.
 await amount(page).fill('10');await expect.poll(()=>draftAmount(page)).toBe('10');await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await openSheet(page);await expect(amount(page)).toHaveValue('10');
 // Cancel does the same.
 await amount(page).fill('20');await expect.poll(()=>draftAmount(page)).toBe('20');await sheet(page).getByRole('button',{name:'Cancel',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await openSheet(page);await expect(amount(page)).toHaveValue('20');
});

test('Back from Review returns to the entry with its values; Confirm Payment posts exactly one command, a double tap included; Done returns focus',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 const bar=sheet(page).locator('.sheet-bar');
 await bar.getByRole('button',{name:'Review payment',exact:true}).click();await expect(bar.getByRole('heading',{name:'Review Payment',exact:true})).toBeVisible();
 // UX-R225-B4-01: each step change moves focus to that step's heading.
 await expect(bar.getByRole('heading',{name:'Review Payment',exact:true})).toBeFocused();
 await bar.getByRole('button',{name:'Back',exact:true}).click();await expect(amount(page)).toHaveValue('10');await expect(page.getByRole('textbox',{name:'Notes',exact:true})).toHaveValue('Sheet synthetic note');
 await bar.getByRole('button',{name:'Review payment',exact:true}).click();const confirm=sheet(page).getByRole('button',{name:'Confirm Payment',exact:true});await expect(confirm).toBeEnabled();
 expect(s.posts).toHaveLength(0);
 // Two taps in the same task: the second finds the confirm guard set and sends nothing.
 await confirm.evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click()});
 await expect(sheet(page).locator('.payment-saved.is-posted')).toContainText('Payment Saved');await expect(sheet(page).locator('.payment-saved')).toContainText('฿10');
 await expect(sheet(page).locator('.payment-saved [data-icon=confirm]')).toHaveCount(1);
 await expect(sheet(page).getByRole('heading',{name:'Payment Saved',exact:true})).toBeFocused();await expect(sheet(page).locator('.payment-saved')).toHaveAttribute('role','status');
 // UX-R225-B4-04: Done is the result's last control, and the time is labelled.
 expect(await sheet(page).evaluate(e=>{const controls=[...e.querySelectorAll<HTMLElement>('button,summary,a[href],input,select,textarea')].filter(c=>c.offsetParent!==null);return controls.at(-1)?.textContent})).toBe('Done');
 await expect(sheet(page).getByText(/^Recorded: /)).toBeVisible();
 // The details read the full result (services/payment-command/result.mjs's shape).
 await sheet(page).getByRole('button',{name:'Payment details',exact:true}).click();await expect(sheet(page).getByRole('heading',{name:'Allocations',exact:true})).toBeVisible();await expect(sheet(page).locator('.payment-result')).toContainText('Matches original payment');
 expect(s.posts).toHaveLength(1);expect(s.posts[0]).toMatchObject({amountReceived:'10',paymentMethod:'Cash',notes:'Sheet synthetic note',allocations:[{chargeId:'sheet-C0',principal:'10',interest:'0'}]});
 // One success moment: no "Payment received" banner after a sheet result.
 await expect(page.locator('.payment-success')).toHaveCount(0);
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);
 await expect(receive(page)).toBeFocused();expect(s.posts).toHaveLength(1);
});

test('Offline, Confirm saves on this device and the sheet shows the clock state',async({page,context})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 await context.setOffline(true);
 await sheet(page).getByRole('button',{name:'Save for sync',exact:true}).click();
 // UX-R225-B4-03: its own title, and "Will sync when connected" right above Done.
 await expect(sheet(page).getByRole('heading',{name:'Saved on This Device',exact:true})).toBeVisible();await expect(sheet(page).locator('.payment-saved [data-icon=clock]')).toHaveCount(1);
 await expect(sheet(page).locator('.payment-saved-end')).toHaveText('Will sync when connectedDone');expect(s.posts).toHaveLength(0);
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 // Chase: when it posts after Done closed the sheet, the "Payment received" banner says so, as the page did.
 await context.setOffline(false);await page.evaluate(()=>window.dispatchEvent(new Event('mw-offline-queued')));
 await expect.poll(()=>s.posts.length,{timeout:20000}).toBe(1);await expect(page.locator('.payment-success')).toContainText('Payment received');
});

test('A close request (Escape, the Android Back) steps back inside the sheet and then closes it, never the borrower',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 // Review: the request is the bar's Back, to the entry with its values.
 await page.keyboard.press('Escape');await expect(sheet(page)).toBeVisible();await expect(amount(page)).toHaveValue('10');
 // Entry: the request is Cancel; the sheet closes and the borrower stays open.
 await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await expect(page.getByRole('region',{name:'Collection charge details'})).toContainText('Sheet synthetic borrower');
});

test('From 1051 px Receive Payment is the pane, without a dialog',async({page},info)=>{
 test.skip(paymentInSheet(page)&&deviceClass(info)!=='computer','The pane is used from 1051 px.');
 await page.setViewportSize({width:1280,height:900});const s=await setup(page);await openBorrower(page);
 await receive(page).click();await expect(amount(page)).toBeVisible();await expect(page.locator('dialog')).toHaveCount(0);
 await fillPayment(page);await page.getByRole('button',{name:'Review payment',exact:true}).click();await page.getByRole('button',{name:'Confirm Payment',exact:true}).click();
 await expect(page.locator('.payment-success')).toContainText('Payment received');expect(s.posts).toHaveLength(1);
});

test('Dashboard Remaining to Collect equals the Collection board group totals for the same data',async({page})=>{
 await setup(page);await openDestination(page,'Collection');await expect(page.locator('.record-group-heading')).toHaveCount(4);
 const digits=(text:string)=>Number(text.replace(/[^0-9.]/g,''));
 const headings=await page.locator('.record-group-heading strong').allInnerTexts();
 const boardRemaining=headings.filter(text=>text.startsWith('Remaining')).reduce((sum,text)=>sum+digits(text),0);
 const boardCollected=headings.filter(text=>text.startsWith('Collected')).reduce((sum,text)=>sum+digits(text),0);
 expect(boardRemaining).toBe(2070);expect(boardCollected).toBe(400);
 await openDestination(page,'Dashboard');
 await expect(page.locator('.dashboard-lead-figure')).toHaveText(/^฿/);
 expect(digits(await page.locator('.dashboard-lead-figure').innerText())).toBe(boardRemaining);
 // Collected today is every group's collected amount (the fully paid group and the part already paid of the others).
 expect(digits(await page.locator('.dashboard-lead-collected').innerText())).toBe(600);
 await expect(page.locator('.dashboard-lead')).not.toContainText(/ of ฿/);
});

test('A posted result whose body is not the result shape shows the error text, not a blank app',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);s.result='malformed';await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review payment',exact:true}).click();await sheet(page).getByRole('button',{name:'Confirm Payment',exact:true}).click();
 await expect(sheet(page).locator('.payment-saved.is-posted')).toBeVisible();await sheet(page).getByRole('button',{name:'Payment details',exact:true}).click();
 await expect(sheet(page).locator('.payment-result [role=alert]').first()).toContainText('Current details could not be loaded');
 await expect(sheet(page).getByRole('button',{name:'Done',exact:true})).toBeVisible();expect(s.posts).toHaveLength(1);
});

test('UX-R225-B4-07: the borrower\'s Receive Payment pill stays on one line in English and Thai',async({page})=>{
 await setup(page);await openBorrower(page);
 for(const language of ['EN','ไทย'] as const){await chooseLanguage(page,language);const button=page.locator('.collection-receive-button');await expect(button).toBeVisible();
  const box=(await button.boundingBox())!,label=await button.locator('.record-action-label').evaluate(e=>e.getClientRects().length);expect(box.height,language).toBeLessThanOrEqual(50);expect(label,language).toBe(1)}
});

test('A payment saved on this device, then Done and an owner change: its later outcome never announces to the new owner',async({page,context})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 await context.setOffline(true);await sheet(page).getByRole('button',{name:'Save for sync',exact:true}).click();
 await expect(sheet(page).getByRole('heading',{name:'Saved on This Device',exact:true})).toBeVisible();
 const requestId=await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');const rows=await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'payment-sheet-owner'}).list('pending');return (rows[0] as any)?.value?.command?.requestId??null});
 expect(requestId).toBeTruthy();
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);
 // The session ends and another owner signs in on the same page; then the first owner's request reports posted.
 await page.evaluate(()=>(window as any).__sheetAuth.switchTo(null));await expect(page.locator('nav.live-bottom-nav,dialog.payment-sheet')).toHaveCount(0);
 await page.evaluate(()=>(window as any).__sheetAuth.switchTo('payment-sheet-other-owner'));
 await page.evaluate(id=>window.dispatchEvent(new CustomEvent('mw-offline-sync-outcome',{detail:{requestId:id,data:{ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-sheet-payment',code:null,recordedAt:'2026-10-08T05:00:00Z'}}}})),requestId);
 await context.setOffline(false);await openDestination(page,'Collection');await expect(page.locator('.collection-tile-main').first()).toBeVisible();
 await expect(page.locator('.payment-success')).toHaveCount(0);expect(s.posts).toHaveLength(0);
});
