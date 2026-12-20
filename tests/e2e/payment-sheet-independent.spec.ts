import {test,expect,deviceClass,touchDevice,touchSession,type Page} from './fixtures/test';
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
async function setup(page:Page,board:unknown[]=borrowers){
 const state:Fixture={posts:[],result:'full'};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const u=new URL(r.request().url()),charges=u.pathname.endsWith('/charges'),upcoming=u.pathname.endsWith('/upcoming');
  return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:draft.businessDate,timezone:'Asia/Bangkok',asOf:draft.asOf,items:upcoming?[]:charges?due.map(x=>({...x,loanId:'sheet-L',paymentStatus:'ยังไม่ชำระ',paymentDate:null,totalPaid:'0',receivedToday:'0'})):board,borrower:borrowers[0],nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})})});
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
// R228 B4: the sheet bar's Cancel and the discard question it opens (DiscardDraftConfirm, an action sheet).
const cancelIn=(page:Page)=>sheet(page).locator('.sheet-bar-leading > button.sheet-bar-button');
const discardSheet=(page:Page)=>page.locator('dialog.action-sheet');
const draftCount=(page:Page)=>page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'payment-sheet-owner'}).list('draft')).length});
const draftAmount=(page:Page)=>page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'payment-sheet-owner'}).list('draft'))[0]?.value?.received??null});
async function openBorrower(page:Page){await openDestination(page,'Collection');await page.locator('.collection-tile-main').filter({hasText:'Sheet synthetic borrower'}).click();await expect(receive(page)).toBeVisible()}
async function openSheet(page:Page){await receive(page).click();await expect(sheet(page)).toBeVisible();await expect(amount(page)).toBeVisible();await sheet(page).evaluate(e=>Promise.all(e.getAnimations().map(a=>a.finished)))}
async function fillPayment(page:Page,value='10'){await amount(page).fill(value);await page.locator('.payment-allocation-row').first().getByRole('textbox',{name:/Principal for/}).fill(value);await page.getByRole('combobox',{name:/^Payment method(?: \*)?$/}).selectOption('Cash');const account=page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});if(!await account.inputValue())await account.selectOption('sheet-A');await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Sheet synthetic note')}

test('Receive Payment opens as a modal sheet with focus inside; Escape leaves and keeps the draft; Cancel asks Keep or Discard (R228 B4)',async({page},info)=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await setup(page);await openBorrower(page);await openSheet(page);
 expect(await sheet(page).evaluate(e=>e.matches(':modal'))).toBe(true);
 expect(await sheet(page).evaluate(e=>e.contains(document.activeElement))).toBe(true);
 // The page behind is inert: the borrower's own Receive Payment button cannot be reached.
 await expect(sheet(page).getByRole('heading',{name:'Receive Payment',exact:true})).toBeVisible();
 if(deviceClass(info)==='tablet'){const box=(await sheet(page).boundingBox())!,width=page.viewportSize()!.width;expect(box.width).toBeLessThanOrEqual(560);expect(Math.abs(box.x+box.width/2-width/2)).toBeLessThanOrEqual(1)}
 else{/* R225 B7 (spec 7): the phone sheet is an inset glass panel, 6 px from the sides and the bottom edge */const box=(await sheet(page).boundingBox())!,viewport=page.viewportSize()!;expect(Math.round(box.x)).toBe(6);expect(Math.round(box.width)).toBe(viewport.width-12);expect(Math.round(box.y+box.height)).toBe(viewport.height-6)}
 // Escape with an amount entered: the sheet closes, the borrower stays, and the autosaved draft brings the amount back.
 await amount(page).fill('10');await expect.poll(()=>draftAmount(page)).toBe('10');await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await openSheet(page);await expect(amount(page)).toHaveValue('10');
 // R228 B4 (UX-R228-B4-04, orchestrator): with a restored draft or input, Cancel asks first in the app's action sheet: the
 // question with Keep Draft, then Discard Draft (red), then Cancel (focused first). Dismissing it returns to the form.
 await cancelIn(page).click();const ask=discardSheet(page);await expect(ask).toBeVisible();
 expect(await ask.locator('.action-sheet-group').evaluateAll(groups=>groups.map(g=>Array.from(g.querySelectorAll('button')).map(b=>b.textContent)))).toEqual([['Keep Draft'],['Discard Draft'],['Cancel']]);
 await expect(ask.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();await expect(ask.getByRole('button',{name:'Discard Draft',exact:true})).toHaveClass(/action-sheet-destructive/);
 await ask.getByRole('button',{name:'Cancel',exact:true}).click();await expect(ask).toHaveCount(0);await expect(sheet(page)).toBeVisible();await expect(amount(page)).toHaveValue('10');
 await cancelIn(page).click();await expect(ask).toBeVisible();await page.keyboard.press('Escape');await expect(ask).toHaveCount(0);await expect(sheet(page)).toBeVisible();expect(await draftAmount(page)).toBe('10');
 // Keep Draft leaves and keeps the draft, the last input included (saved before leaving, inside the 400 ms).
 await amount(page).fill('25');await cancelIn(page).click();await ask.getByRole('button',{name:'Keep Draft',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 expect(await draftAmount(page)).toBe('25');await openSheet(page);await expect(amount(page)).toHaveValue('25');
 // Discard Draft deletes it and leaves; the next open starts from the defaults.
 await cancelIn(page).click();await ask.getByRole('button',{name:'Discard Draft',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await expect.poll(()=>draftCount(page)).toBe(0);
 await openSheet(page);await expect(amount(page)).toHaveValue('');await page.waitForTimeout(1000);expect(await draftCount(page)).toBe(0);
 // An untouched form (no draft) leaves at once, without the question.
 await cancelIn(page).click();await expect(sheet(page)).toHaveCount(0);await expect(ask).toHaveCount(0);await expect(receive(page)).toBeVisible();expect(await draftCount(page)).toBe(0);
});
// R228 B4 (UX-R228-B4-01): the dismiss control Escape and swipe-down press is never shown, never a tab stop and hidden from
// assistive technology, so the bar holds Cancel, the title and Review only, and the title is not squeezed at 320 px.
test('R228 B4 the sheet dismiss control is invisible, not focusable and takes no room from the title at 320 px, English and Thai',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await page.setViewportSize({width:320,height:700});
 await setup(page);await openBorrower(page);await openSheet(page);
 const dismiss=sheet(page).locator('[data-sheet-dismiss]');await expect(dismiss).toHaveCount(1);await expect(dismiss).toBeHidden();
 expect(await dismiss.evaluate(e=>({display:getComputedStyle(e).display,tabIndex:(e as HTMLElement).tabIndex,hidden:e.getAttribute('aria-hidden'),width:e.getBoundingClientRect().width}))).toEqual({display:'none',tabIndex:-1,hidden:'true',width:0});
 await cancelIn(page).focus();await page.keyboard.press('Tab');expect(await page.evaluate(()=>document.activeElement?.hasAttribute('data-sheet-dismiss'))).toBe(false);
 // The title keeps the width it has without the control (HEAD's bar: English "Receive Payment" is already cut at 320 px by
 // Cancel and Review, Thai fits); the control was a 30 px box that cut it to "R…".
 const room=()=>sheet(page).locator('.sheet-bar').evaluate(bar=>{const title=bar.querySelector('.sheet-bar-title') as HTMLElement,control=bar.querySelector('[data-sheet-dismiss]') as HTMLElement,width=title.clientWidth;
  const parent=control.parentElement!,next=control.nextSibling;control.remove();const without=title.clientWidth;parent.insertBefore(control,next);return {text:title.textContent,same:width===without,fits:title.scrollWidth<=title.clientWidth}});
 expect(await room()).toMatchObject({text:'Receive Payment',same:true});
 // Escape still presses the dismiss control: the sheet leaves.
 await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0);
 await chooseLanguage(page,'ไทย');await page.locator('.collection-receive-button').click();await expect(sheet(page)).toBeVisible();await expect(cancelIn(page)).toHaveText('ยกเลิก');
 expect(await room()).toEqual({text:'รับชำระ',same:true,fits:true});
});
// R228 B4 (owner): opening Receive Payment and leaving makes no draft (it was saved 400 ms after the form loaded, with the
// receiving account filled in); a typed amount is still kept when the Partner leaves without Cancel. The sheet leaves by
// Escape (its dismiss control), the pane from 1051 px by Back to Collection.
test('R228 B4 opening Receive Payment and leaving makes no draft; a typed amount is kept by Back and comes back',async({page})=>{
 await setup(page);await openBorrower(page);
 const inSheet=paymentInSheet(page);
 const open=async()=>{if(inSheet)await openSheet(page);else{await receive(page).click();await expect(amount(page)).toBeVisible()}};
 const leave=async()=>{if(inSheet){await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0)}else await page.getByRole('button',{name:'Back to Collection',exact:true}).click();await expect(receive(page)).toBeVisible()};
 await open();await page.waitForTimeout(1000);expect(await draftCount(page)).toBe(0);
 await leave();await page.waitForTimeout(500);expect(await draftCount(page)).toBe(0);
 await open();await amount(page).fill('30');await expect.poll(()=>draftAmount(page)).toBe('30');await leave();
 await open();await expect(amount(page)).toHaveValue('30');expect(await draftCount(page)).toBe(1);
});

test('Back from Review returns to the entry with its values; Confirm Payment posts exactly one command, a double tap included; Done returns focus',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);
 const bar=sheet(page).locator('.sheet-bar');
 // UX-R225-B4-13 (B5): the sheet opens with focus on its heading, not on Cancel.
 await expect(bar.getByRole('heading',{name:'Receive Payment',exact:true})).toBeFocused();
 await fillPayment(page);
 await bar.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(bar.getByRole('heading',{name:'Review Payment',exact:true})).toBeVisible();
 // UX-R225-B4-01: each step change moves focus to that step's heading.
 await expect(bar.getByRole('heading',{name:'Review Payment',exact:true})).toBeFocused();
 await bar.getByRole('button',{name:'Back',exact:true}).click();await expect(amount(page)).toHaveValue('10');await expect(page.getByRole('textbox',{name:'Notes',exact:true})).toHaveValue('Sheet synthetic note');
 await bar.getByRole('button',{name:'Review Payment',exact:true}).click();const confirm=sheet(page).getByRole('button',{name:'Confirm Payment',exact:true});await expect(confirm).toBeEnabled();
 // UX-R225-B4-10 (B5): Review has no Edit (the bar's Back returns to the entry) and Confirm Payment spans the row.
 await expect(sheet(page).getByRole('button',{name:'Edit',exact:true})).toHaveCount(0);
 expect(await confirm.evaluate(button=>{const b=getComputedStyle(button),p=getComputedStyle(button.parentElement!);const outer=button.getBoundingClientRect().width+parseFloat(b.marginLeft)+parseFloat(b.marginRight),inner=button.parentElement!.clientWidth-parseFloat(p.paddingLeft)-parseFloat(p.paddingRight);return Math.abs(outer-inner)})).toBeLessThanOrEqual(1);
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
 await sheet(page).getByRole('button',{name:'Payment Details',exact:true}).click();await expect(sheet(page).getByRole('heading',{name:'Allocations',exact:true})).toBeVisible();await expect(sheet(page).locator('.payment-result')).toContainText('Matches original payment');
 expect(s.posts).toHaveLength(1);expect(s.posts[0]).toMatchObject({amountReceived:'10',paymentMethod:'Cash',notes:'Sheet synthetic note',allocations:[{chargeId:'sheet-C0',principal:'10',interest:'0'}]});
 // One success moment: no "Payment received" banner after a sheet result.
 await expect(page.locator('.payment-success')).toHaveCount(0);
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);
 await expect(receive(page)).toBeFocused();expect(s.posts).toHaveLength(1);
});

test('Offline, Confirm saves on this device and the sheet shows the clock state',async({page,context})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review Payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 await context.setOffline(true);
 await sheet(page).getByRole('button',{name:'Save for Sync',exact:true}).click();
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
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review Payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 // Review: the request is the bar's Back, to the entry with its values.
 await page.keyboard.press('Escape');await expect(sheet(page)).toBeVisible();await expect(amount(page)).toHaveValue('10');
 // Entry: the request is Cancel; the sheet closes and the borrower stays open.
 await page.keyboard.press('Escape');await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
 await expect(page.getByRole('region',{name:'Collection charge details'})).toContainText('Sheet synthetic borrower');
});

// R225 B5 (owner, Will): swipe down dismisses the modal sheet, iOS-style, through the same path as Escape: the dismiss control
// ([data-sheet-dismiss], R228 B4) when the sheet has one, else [data-sheet-cancel].
// Touch projects only (WebKit: synthetic touch records, tests/e2e/fixtures/test.ts); the moves are dispatched quickly, so a
// short drag stays under 60 px to test the distance rule alone.
async function dragSheet(page:Page,from:'bar'|'body',distance:number){
 const box=await sheet(page).boundingBox(),bar=await sheet(page).locator('.sheet-bar').boundingBox(),session=await touchSession(page);
 // The body point: plain text below the bar, never a field or a control (those keep their own gestures).
 const plain=from==='body'?await sheet(page).evaluate(e=>{const top=e.querySelector('.sheet-bar')!.getBoundingClientRect().bottom;for(const node of Array.from(e.querySelectorAll<HTMLElement>('p,h3,dt,span'))){const r=node.getBoundingClientRect();if(r.width<20||r.top<top+8||r.bottom>innerHeight-8)continue;const x=r.left+Math.min(r.width/2,20),y=r.top+r.height/2,hit=document.elementFromPoint(x,y);if(hit&&(hit===node||node.contains(hit))&&!hit.closest('input,select,textarea,button,a,label,[contenteditable]'))return {x,y}}return null}):null;
 if(from==='body')expect(plain).not.toBeNull();
 const x=Math.round(plain?.x??box!.x+box!.width/2),y=Math.round(plain?.y??bar!.y+bar!.height/2),dy=Math.round(distance);
 await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
 for(let i=1;i<=8;i++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+dy*i/8}]});
 const during=await sheet(page).evaluate(e=>e.isConnected?getComputedStyle(e).translate:null);
 await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();return during;
}
const atRest=(page:Page)=>expect.poll(()=>sheet(page).evaluate(e=>[e.style.translate,getComputedStyle(e).translate])).toEqual(['','none']);
test.describe('swipe down to dismiss the Receive Payment sheet',()=>{
 test.beforeEach(async({page},info)=>{test.skip(!touchDevice(info)||!paymentInSheet(page),'a touch layout with the sheet (under 1051 px)');await setup(page);await openBorrower(page);await openSheet(page)});
 test('a long swipe from the bar closes the sheet as Escape does, back to the borrower; a short drag springs back',async({page})=>{
  const height=(await sheet(page).boundingBox())!.height;
  expect(await dragSheet(page,'bar',50)).not.toBe('none');await expect(sheet(page)).toBeVisible();await atRest(page);
  await dragSheet(page,'bar',height*.6);await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeVisible();
  await expect(page.getByRole('region',{name:'Collection charge details'})).toContainText('Sheet synthetic borrower');
 });
 test('R228 B4 a swipe down leaves and keeps the typed draft (only Cancel deletes it)',async({page})=>{
  await amount(page).fill('40');await expect.poll(()=>draftAmount(page)).toBe('40');
  const height=(await sheet(page).boundingBox())!.height;await dragSheet(page,'bar',height*.6);await expect(sheet(page)).toHaveCount(0);
  await openSheet(page);await expect(amount(page)).toHaveValue('40');expect(await draftCount(page)).toBe(1);
 });
 test('from the body: closes at the top; scrolled down, the drag is the scroll\'s and the sheet stays',async({page})=>{
  const height=(await sheet(page).boundingBox())!.height;
  await sheet(page).evaluate(e=>{e.scrollTop=120});expect(await sheet(page).evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
  expect(await dragSheet(page,'body',height*.6)).toBe('none');await expect(sheet(page)).toBeVisible();await atRest(page);
  await sheet(page).evaluate(e=>{e.scrollTop=0});await dragSheet(page,'body',height*.6);await expect(sheet(page)).toHaveCount(0);
 });
 test('while Cancel is disabled (as while a payment is being sent) the sheet springs back and stays',async({page})=>{
  // SelectedCharges disables the sheet's Cancel and its dismiss control while sending or unknown; the queued path makes that
  // window too short to hold here, so the dismiss control (the one the swipe presses) is disabled directly, as it is then.
  await sheet(page).locator('[data-sheet-dismiss]').evaluate(e=>{(e as HTMLButtonElement).disabled=true});
  const height=(await sheet(page).boundingBox())!.height;expect(await dragSheet(page,'bar',height*.6)).not.toBe('none');
  await expect(sheet(page)).toBeVisible();await atRest(page);await expect(amount(page)).toBeVisible();
 });
 test('a guard that asks first: its prompt shows, and when it keeps the sheet the sheet returns to rest',async({page})=>{
  // The Cancel control's own guard runs on the click the swipe makes; a guard here is a capturing listener that asks first.
  await sheet(page).evaluate(e=>e.addEventListener('click',event=>{if(event.target instanceof Element&&event.target.closest('[data-sheet-dismiss]')&&!window.confirm('Leave this payment?')){event.preventDefault();event.stopImmediatePropagation()}},true));
  const asked:string[]=[];page.on('dialog',dialog=>{asked.push(dialog.message());void dialog.dismiss()});
  const height=(await sheet(page).boundingBox())!.height;await dragSheet(page,'bar',height*.6);
  await expect.poll(()=>asked).toEqual(['Leave this payment?']);await expect(sheet(page)).toBeVisible();await atRest(page);
 });
});

// R225 B6 (UX-R225-B6-04): the bar behind the open sheet keeps the borrower's name (it said "Collection"), and Cancel slides
// the sheet down: a still, inert copy moves off the bottom over a fading backdrop and is gone when the slide ends.
test('the bar keeps the borrower behind the sheet, and the sheet slides down when it closes',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await setup(page);await openBorrower(page);const title=page.locator('.topbar .live-record-title');const behind=await title.textContent();expect(behind).toContain('Sheet synthetic borrower');
 await openSheet(page);await expect(title).toHaveText(behind!);
 await page.evaluate(()=>{const w=window as any;w.__exit=[];const original=Element.prototype.animate;Element.prototype.animate=function(this:Element,...args:any[]){const animation=(original as any).apply(this,args);if(document.querySelector('[data-sheet-exit]')){animation.pause();w.__exit.push({animation,frames:JSON.stringify(args[0])})}return animation}});
 const top=(await sheet(page).boundingBox())!.y;
 await sheet(page).getByRole('button',{name:'Cancel',exact:true}).click();await expect(sheet(page)).toHaveCount(0);
 const layer=page.locator('[data-sheet-exit]');await expect(layer).toHaveCount(1);expect(await layer.evaluate(e=>({inert:(e as HTMLElement).inert,hidden:e.getAttribute('aria-hidden')}))).toEqual({inert:true,hidden:'true'});
 const exit=await page.evaluate(()=>(window as any).__exit.map((entry:any)=>entry.frames));expect(exit).toHaveLength(2);
 expect(exit[0]).toBe(JSON.stringify([{transform:'none'},{transform:'translateY('+(page.viewportSize()!.height-top)+'px)'}]));expect(exit[1]).toBe(JSON.stringify([{opacity:1},{opacity:0}]));
 await page.evaluate(()=>{for(const entry of (window as any).__exit)entry.animation.play()});await expect(layer).toHaveCount(0);
 await expect(receive(page)).toBeVisible();await expect(title).toHaveText(behind!);
});
test('From 1051 px Receive Payment is the pane, without a dialog',async({page},info)=>{
 test.skip(paymentInSheet(page)&&deviceClass(info)!=='computer','The pane is used from 1051 px.');
 await page.setViewportSize({width:1280,height:900});const s=await setup(page);await openBorrower(page);
 await receive(page).click();await expect(amount(page)).toBeVisible();await expect(page.locator('dialog')).toHaveCount(0);
 await fillPayment(page);await page.getByRole('button',{name:'Review Payment',exact:true}).click();await page.getByRole('button',{name:'Confirm Payment',exact:true}).click();
 await expect(page.locator('.payment-success')).toContainText('Payment received');expect(s.posts).toHaveLength(1);
});

test('Dashboard Remaining to Collect equals the Not Paid and Partially Paid group totals on the Collection board, with the percent of today\'s dues',async({page})=>{
 await setup(page);await openDestination(page,'Collection');await expect(page.locator('.record-group-heading')).toHaveCount(4);
 const digits=(text:string)=>Number(text.replace(/[^0-9.]/g,''));
 // Owner (R225 B5): Overdue and Long overdue are left out of Remaining to Collect Today; Fully Paid adds only to collected.
 const included=await page.locator('.record-group-heading:is(.collection-status-not_paid,.collection-status-partially_paid) strong').allInnerTexts();
 const boardRemaining=included.filter(text=>text.startsWith('Remaining')).reduce((sum,text)=>sum+digits(text),0);
 const boardCollected=(await page.locator('.record-group-heading.collection-status-fully_paid strong').allInnerTexts()).reduce((sum,text)=>sum+digits(text),0);
 expect(boardRemaining).toBe(820);expect(boardCollected).toBe(400);
 await openDestination(page,'Dashboard');
 await expect(page.locator('.dashboard-lead-figure')).toHaveText(/^฿/);
 expect(digits(await page.locator('.dashboard-lead-figure').innerText())).toBe(boardRemaining);
 // R227 B1 (owner, 20 December 2026; Archie's spec): Collected is the Not Paid, Partially Paid and Fully Paid collected amounts
 // (600; Overdue's ฿0 is recovery, not dues); today's dues are the remaining plus that (820 + 600 = 1,420), so 600 ÷ 1,420 is
 // 42%. Collected and Left to collect over the bar, then the percent of today's dues; nothing recovered, so no recovery row.
 await expect(page.getByRole('region',{name:"Today's Dues",exact:true})).toBeVisible();
 await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveText('฿600');await expect(page.locator('.dashboard-lead-collected')).toHaveText('42% of ฿1,420 due today');
 await expect(page.locator('.dashboard-progress')).toHaveAttribute('aria-hidden','true');await expect(page.locator('.dashboard-progress-over, .dashboard-lead-recovered')).toHaveCount(0);
});

// R227 B1 (owner, 20 December 2026; Archie's spec): money recovered from Overdue is apart from today's dues. The board below has
// remaining ฿200 (Not Paid and Partially Paid), collected against the dues ฿700 (Not Paid 0, Partially Paid 300, Fully
// Paid 400) and dues ฿900 (200 + 700): 77%, the bar 77% wide; the ฿600 collected from Overdue is its own row and never
// moves the bar. Synthetic rows.
test('Dashboard recovery is separate: the bar and percent are today\'s dues only, and the money recovered from overdue has its own row',async({page})=>{
 await setup(page,[row('over-B','Over synthetic not paid','not_paid','100','0','100','0'),row('over-P','Over synthetic partly paid','partially_paid','100','300','100','300'),row('over-O','Over synthetic overdue','overdue','900','600','900','600'),row('over-F','Over synthetic fully paid','fully_paid','0','400','0','400')]);
 await openDestination(page,'Dashboard');
 await expect(page.locator('.dashboard-lead-figure')).toHaveText('฿200');
 await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveText('฿700');await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveCSS('color','rgb(20, 108, 46)');await expect(page.locator('.dashboard-lead-collected')).toHaveText('77% of ฿900 due today');
 const bar=page.locator('.dashboard-progress');await expect(bar).toHaveAttribute('aria-hidden','true');await expect(page.locator('.dashboard-progress-over')).toHaveCount(0);
 const [track,fill,count]=await bar.evaluate(node=>{const span=node.firstElementChild as HTMLElement;return [node.getBoundingClientRect().width,span.getBoundingClientRect().width,node.children.length]});
 expect(count).toBe(1);expect(Math.abs(fill-track*0.77)).toBeLessThan(1);
 const recovered=page.locator('.dashboard-lead-recovered');await expect(recovered.locator('span')).toHaveText('Recovered from overdue');await expect(recovered.locator('strong')).toHaveText('฿600');
 await expect(page.locator('.dashboard-lead-note')).toHaveCount(0);
});
test('Dashboard with no dues but money recovered from overdue: nothing due today, no bar, and the recovery row',async({page})=>{
 await setup(page,[row('recovery-O','Recovery synthetic overdue','overdue','900','250','900','250')]);
 await openDestination(page,'Dashboard');
 await expect(page.locator('.dashboard-lead-figure')).toHaveText('฿0');
 await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveText('฿0');await expect(page.locator('.dashboard-lead-collected')).toHaveText('Nothing due today');
 // Echo UX-R227-B1-02: ฿0 collected is in the label colour, not the positive green (above ฿0 it stays green).
 const tone=(selector:string)=>page.locator(selector).evaluate(node=>getComputedStyle(node).color);
 expect(await tone('.dashboard-lead-collected-figure strong')).toBe(await tone('.dashboard-lead-figure'));expect(await tone('.dashboard-lead-collected-figure strong')).not.toBe('rgb(20, 108, 46)');
 await expect(page.locator('.dashboard-progress')).toHaveCount(0);
 const recovered=page.locator('.dashboard-lead-recovered');await expect(recovered.locator('span')).toHaveText('Recovered from overdue');await expect(recovered.locator('strong')).toHaveText('฿250');
});

// R228 B2 (owner, 20 December 2026): the Today's Dues bar shows at once: from the saved Collection page (as F11 for
// /api/dashboard), from the session memory on a revisit, and it stays when the network then fails. Synthetic rows; the
// board's own figures are 42% of ฿1,420 (the first Dashboard test above).
const isCollectionRead=(u:URL)=>u.hostname==='mw-credit-app-read-dev-test.run.app'&&u.pathname==='/api/collection';
async function holdCollection(page:Page){
 const state={requests:0,release:()=>{}};const gate=new Promise<void>(done=>{state.release=done});
 await page.route(isCollectionRead,async r=>{state.requests++;await gate;await r.fallback()});return state;
}
const duesLine=(page:Page)=>page.locator('.dashboard-lead-collected');
test('Dashboard Today\'s Dues shows from the saved Collection page before a held read is answered',async({page})=>{
 await setup(page);await openDestination(page,'Collection');await expect(page.locator('.record-group-heading')).toHaveCount(4);
 // A reload clears the session memory; the board's first page stays saved.
 const held=await holdCollection(page);await page.reload();
 await openDestination(page,'Dashboard');
 await expect.poll(()=>held.requests).toBeGreaterThan(0);
 await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');await expect(page.locator('.dashboard-progress')).toBeVisible();
 await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveText('฿600');
 held.release();await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');
});
test('Dashboard Today\'s Dues on a revisit never shows Loading',async({page})=>{
 await setup(page);await openDestination(page,'Dashboard');await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');
 await openDestination(page,'Collection');await expect(page.locator('.record-group-heading')).toHaveCount(4);
 const held=await holdCollection(page);
 await page.evaluate(()=>{const w=window as any;w.__duesLoading=false;const check=()=>{if(document.querySelector('.dashboard-lead-progress')?.textContent?.includes('Loading'))w.__duesLoading=true};
  new MutationObserver(check).observe(document.body,{subtree:true,childList:true,characterData:true});check()});
 await openDestination(page,'Dashboard');await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');
 await expect.poll(()=>held.requests).toBeGreaterThan(0);
 expect(await page.evaluate(()=>(window as any).__duesLoading)).toBe(false);
 held.release();await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');
});
test('Dashboard Today\'s Dues keeps the figure shown when the network read then fails',async({page})=>{
 await setup(page);await openDestination(page,'Dashboard');await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');
 let failed=0;await page.route(isCollectionRead,r=>{failed++;return r.abort('failed')});
 await page.getByRole('button',{name:'Refresh Dashboard'}).first().click();
 await expect.poll(()=>failed).toBeGreaterThan(0);await page.waitForTimeout(500);
 const card=page.locator('.dashboard-lead-progress');
 await expect(duesLine(page)).toHaveText('42% of ฿1,420 due today');await expect(card).not.toContainText('Unavailable');
 await expect(page.locator('.dashboard-lead-collected-figure strong')).toHaveText('฿600');
});

test('A posted result whose body is not the result shape shows the error text, not a blank app',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);s.result='malformed';await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review Payment',exact:true}).click();await sheet(page).getByRole('button',{name:'Confirm Payment',exact:true}).click();
 await expect(sheet(page).locator('.payment-saved.is-posted')).toBeVisible();await sheet(page).getByRole('button',{name:'Payment Details',exact:true}).click();
 await expect(sheet(page).locator('.payment-result [role=alert]').first()).toContainText('Current details could not be loaded');
 await expect(sheet(page).getByRole('button',{name:'Done',exact:true})).toBeVisible();expect(s.posts).toHaveLength(1);
});

test('UX-R225-B4-07: the borrower\'s Receive Payment pill stays on one line in English and Thai',async({page})=>{
 await setup(page);await openBorrower(page);
 for(const language of ['EN','ไทย'] as const){await chooseLanguage(page,language);const button=page.locator('.collection-receive-button');await expect(button).toBeVisible();
  const box=(await button.boundingBox())!,label=await button.locator('.record-action-label').evaluate(e=>e.getClientRects().length);expect(box.height,language).toBeLessThanOrEqual(50);expect(label,language).toBe(1);
  // R225 B6 (owner: "huge on iPhone"): a 44 px capsule in 15 px type that sits beside the heading and never covers it.
  expect(box.height,language).toBeGreaterThanOrEqual(44);expect(await button.locator('.record-action-label').evaluate(e=>getComputedStyle(e).fontSize)).toBe('15px');
  const heading=(await button.locator('xpath=..').locator('h3').boundingBox())!;expect(heading.x+heading.width,language).toBeLessThanOrEqual(box.x+0.5)}
});

// R225 B6 (Chase, B6a check): at the largest Text Size the pill squeezed "Today's Charges" to 0 px and, at 320 px, left the
// screen. The row wraps: at every phone width, size and language the heading keeps its words whole and the button stays on
// screen, beside the heading or under it, never over it.
test('R225 B6: the charges heading and Receive Payment never squeeze or overlap, 320 to 440 px, Default and Largest, English and Thai',async({page})=>{
 test.skip(!paymentInSheet(page),'phone and tablet widths');
 await setup(page);await openBorrower(page);
 for(const size of ['default','largest'] as const)for(const language of ['EN','ไทย'] as const){
  await chooseLanguage(page,language);
  await page.evaluate(size=>{const root=document.documentElement;if(size==='default'){root.removeAttribute('data-text-size');root.style.removeProperty('--text-scale')}else{root.setAttribute('data-text-size',size);root.style.setProperty('--text-scale','1.5')}},size);
  for(const width of [320,360,390,440]){
   await page.setViewportSize({width,height:844});
   const m=await page.locator('.collection-charges-heading').evaluate(row=>{const h=row.querySelector('h3')!,b=row.querySelector('.collection-receive-button')!,hr=h.getBoundingClientRect(),br=b.getBoundingClientRect();
    const words=Math.max(...(h.textContent??'').split(/\s+/).map(word=>{const r=document.createRange();const node=h.firstChild!;const at=(h.textContent??'').indexOf(word);r.setStart(node,at);r.setEnd(node,at+word.length);return r.getBoundingClientRect().width}));
    return {heading:hr.width,words,left:br.left,right:br.right,beside:hr.right<=br.left+0.5,under:br.top>=hr.bottom-0.5}});
   const where=size+' '+language+' '+width;
   expect(m.heading,where).toBeGreaterThanOrEqual(m.words-0.5);expect(m.left,where).toBeGreaterThanOrEqual(0);expect(m.right,where).toBeLessThanOrEqual(width);expect(m.beside||m.under,where).toBe(true);
  }
 }
});
// R225 B6 (UX-R225-B6-13): a charge is two lines (it was about 150 px): the date and loan, then the late charge control, with
// Remaining level with the first line and Paid with the second.
test('R225 B6: each charge row is two lines, Remaining beside the date and Paid beside the late charge control',async({page})=>{
 test.skip(!paymentInSheet(page),'phone and tablet widths');
 await setup(page);await openBorrower(page);const row=page.locator('.collection-charge-row').first();await row.scrollIntoViewIfNeeded();
 const m=await row.evaluate(e=>{const mid=(q:string)=>{const r=e.querySelector(q)!.getBoundingClientRect();return r.top+r.height/2};return {height:e.getBoundingClientRect().height,date:mid('.charge-row-left > strong'),loan:mid('.charge-loan-link'),remaining:mid('.charge-remaining'),late:mid('.charge-late-line > *'),paid:mid('.charge-received')}});
 expect(m.height).toBeLessThanOrEqual(120);
 for(const [a,b] of [[m.date,m.loan],[m.date,m.remaining],[m.late,m.paid]] as const)expect(Math.abs(a-b)).toBeLessThanOrEqual(6);
 expect(m.late-m.date).toBeGreaterThan(30);
});
test('A payment saved on this device, then Done and an owner change: its later outcome never announces to the new owner',async({page,context})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 const s=await setup(page);await openBorrower(page);await openSheet(page);await fillPayment(page);
 await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review Payment',exact:true}).click();await expect(sheet(page).getByRole('button',{name:'Confirm Payment',exact:true})).toBeEnabled();
 await context.setOffline(true);await sheet(page).getByRole('button',{name:'Save for Sync',exact:true}).click();
 await expect(sheet(page).getByRole('heading',{name:'Saved on This Device',exact:true})).toBeVisible();
 const requestId=await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');const rows=await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'payment-sheet-owner'}).list('pending');return (rows[0] as any)?.value?.command?.requestId??null});
 expect(requestId).toBeTruthy();
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);
 // The session ends and another owner signs in on the same page; then the first owner's request reports posted.
 await page.evaluate(()=>(window as any).__sheetAuth.switchTo(null));await expect(page.locator('nav.live-bottom-nav,dialog.payment-sheet')).toHaveCount(0);
 await page.evaluate(()=>(window as any).__sheetAuth.switchTo('payment-sheet-other-owner'));
 await page.evaluate(id=>window.dispatchEvent(new CustomEvent('mw-offline-sync-outcome',{detail:{requestId:id,data:{ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-sheet-payment',code:null,recordedAt:'2026-10-08T05:00:00Z'}}}})),requestId);
 // The new owner's workspace (and its tab bar) can take longer than openDestination's 5 s wait on a loaded runner.
 await context.setOffline(false);await expect(page.locator('nav.live-bottom-nav')).toBeVisible({timeout:20000});await openDestination(page,'Collection');await expect(page.locator('.collection-tile-main').first()).toBeVisible();
 await expect(page.locator('.payment-success')).toHaveCount(0);expect(s.posts).toHaveLength(0);
});

// R225 B6 (UX-R225-B6-05b): the dialog's own close puts focus back on Receive Payment before any script; after a tap on
// Cancel it is already quiet then, so no tint ring shows while the sheet slides down. A key press brings the ring back.
test('R225 B6: Receive Payment has focus again after a tapped Cancel, without a ring',async({page})=>{
 test.skip(!paymentInSheet(page),'The sheet is used under 1051 px.');
 await setup(page);await openBorrower(page);await openSheet(page);
 await page.evaluate(()=>{const w=window as any;w.__ring=[];document.addEventListener('focusin',event=>{const e=event.target as HTMLElement;if(e.closest('dialog'))return;w.__ring.push({quiet:e.hasAttribute('data-quiet-focus'),outline:getComputedStyle(e).outlineStyle})},true)});
 await sheet(page).getByRole('button',{name:'Cancel',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await expect(receive(page)).toBeFocused();
 // Every focus the close moved back to the page (the tap itself focuses Cancel in the sheet), from the first one on, is quiet
 // and draws no outline.
 const ring=await page.evaluate(()=>(window as any).__ring);expect(ring.length).toBeGreaterThan(0);for(const entry of ring)expect(entry).toEqual({quiet:true,outline:'none'});
 await page.keyboard.press('Shift');expect(await receive(page).evaluate(e=>e.hasAttribute('data-quiet-focus'))).toBe(false);
});
// R225 B10a (owner, DEV): after a partial receive, a back swipe on the borrower moved and then snapped back. Done reloads the
// borrower's charges and then the board totals; with both held for 3 s (a slow DEV read), a 60 % swipe during the reload and
// one just after it lands both go back to the board, and the late reload does not reopen the borrower.
for(const [when,wait] of [['during the reload',200],['just after the reload',3050]] as const)test(`R225 B10a: a back swipe ${when} after a partial receive goes back and stays`,async({page},info)=>{
 test.skip(!touchDevice(info)||!paymentInSheet(page),'a touch layout with the sheet (under 1051 px)');
 await setup(page);await openBorrower(page);await openSheet(page);
 await fillPayment(page,'10');await sheet(page).locator('.sheet-bar').getByRole('button',{name:'Review Payment',exact:true}).click();await sheet(page).getByRole('button',{name:'Confirm Payment',exact:true}).click();
 await expect(sheet(page).locator('.payment-saved.is-posted')).toContainText('Payment Saved');
 const held=async(r:import('@playwright/test').Route)=>{await new Promise(done=>setTimeout(done,3000));await r.fallback()};
 await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection/sheet-B/charges*',held);await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection?*',held);
 await sheet(page).getByRole('button',{name:'Done',exact:true}).click();await expect(sheet(page)).toHaveCount(0);await page.waitForTimeout(wait);
 const session=await touchSession(page),w=page.viewportSize()!.width,x=Math.round(w*.3),y=400;
 await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
 for(let i=1;i<=6;i++){await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+w*.6*i/6,y}]});await page.waitForTimeout(40)}
 await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();
 await expect(page.locator('[data-back-transition]')).toHaveCount(0);
 await expect(receive(page)).toBeHidden();await expect(page.locator('.collection-tile-main').first()).toBeVisible();
 await page.waitForTimeout(3500);await expect(receive(page)).toBeHidden();await expect(page.locator('.collection-tile-main').first()).toBeVisible();
});
