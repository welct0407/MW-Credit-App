import {test,expect,devices,runsOnce,type Page,type CDPSession,type Route} from './fixtures/test';
import {chooseLanguage} from './live-controls';
import {record as fullRecord,expenseFullC} from './fixtures/phase5-borrower';
import {spawn,type ChildProcess} from 'node:child_process';
// R246 (Echo UX-R246-01 to 03): a tap on the active bottom tab goes back one level from a read-only page, by that page's own
// header Back; a form, a confirmation and a request in flight stay as they are; and a tab shows its press. Touches go through
// the DevTools protocol (Chromium at the iPhone's size), as in rapid-taps.spec.ts. Synthetic data; nothing is posted.
const SIZE={width:390,height:760};
test.use({viewport:SIZE,isMobile:true,hasTouch:true,deviceScaleFactor:2,userAgent:devices['iPhone 13'].userAgent,actionTimeout:8000});
test.setTimeout(60000);
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{if(!runsOnce(info))return;const port=9700+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/active-tab-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:30000}).toBe(200)});
test.afterAll(()=>server?.kill());
const auth=`let listener;const user={uid:'active-tab-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('active-tab-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('active-tab-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('active-tab-owner');listener(null)};`;
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),asOf=today+'T00:00:00Z',version='a'.repeat(64);
const envelope={ok:true,source:'dev',businessDate:today,timezone:'Asia/Bangkok',asOf,horizonEnd:'2099-01-01',reviewRequired:false,nextCursor:null};
const borrower={id:'at-1',name:'Synthetic borrower',displayName:'Synthetic borrower',borrowerDisplayName:'Synthetic borrower',createdDate:null,hasActiveLoan:true,outstandingPrincipal:'110',totalProfitEarned:'0',status:'not_paid',overdueDays:null,amountDue:'13',amountCollected:'3',amountRemaining:'10'};
const loan={id:'at-L',borrowerId:'at-1',borrowerDisplayName:'Synthetic borrower',originalDailyInterestRate:'2',loanDate:today,dueDate:today,closeDate:null,loanType:'ดอกเบี้ยรายวัน',status:'ยังไม่ปิดยอด',principalAmount:'100',outstandingPrincipal:'100',totalPrincipalReceived:'0',totalInterestReceived:'0',totalAmountReceived:'0'};
const charge={id:'at-C',loanId:'at-L',loanDisplayKey:'Synthetic loan',chargeDate:today,paymentStatus:'ยังไม่ชำระ',paymentDate:null,amountRemaining:'110',totalPaid:'0',receivedToday:'0'};
const payment={id:'at-P',paymentDate:today,amountReceived:'400',status:'Posted',accountLabel:'Synthetic account',notes:null,receiptReference:null};
const pause=(ms:number)=>new Promise(done=>setTimeout(done,ms));
type Point={x:number;y:number};
/** The lists' rows: the figure every row shows, which a refresh raises; slow: the path of a list whose next reads take 1.5 s. */
let page:Page,cdp:CDPSession,writes:string[],held:(()=>void)|undefined,hold:boolean,long:boolean,figure:string,slow:string;
const rowsNow=()=>long?Array.from({length:40},(_,i)=>({...borrower,id:'at-'+(i+1),name:'Synthetic borrower '+(i+1),displayName:'Synthetic borrower '+(i+1),borrowerDisplayName:'Synthetic borrower '+(i+1),outstandingPrincipal:figure,amountRemaining:figure})):[borrower];
const expensesNow=()=>Array.from({length:25},(_,i)=>({...expenseFullC,id:'at-e'+i,payeeName:'Synthetic payee '+i,expenseDate:today,amount:figure+'.00'}));
const tabs={} as Record<'Collection'|'Borrowers',Point>;
const tab=(name:string)=>page.locator('nav.live-bottom-nav').getByRole('button',{name,exact:true});
const back=(name:string)=>page.locator('header.topbar').getByRole('button',{name,exact:true});
const root=(selector:string)=>page.locator('#root '+selector);
async function centre(target:ReturnType<Page['locator']>):Promise<Point>{const box=(await target.boundingBox())!;return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}}
const touch=(type:'touchStart'|'touchMove'|'touchEnd',touchPoints:Point[]=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
async function rest(){await expect(page.locator('[data-back-transition],[data-nav-layer],[data-sheet-exit]')).toHaveCount(0);await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);await pause(400)}
async function tapAt(at:Point){await touch('touchStart',[at]);await pause(50);await touch('touchEnd')}
async function tap(name:keyof typeof tabs){await tapAt(tabs[name]);await expect(tab(name)).toHaveAttribute('aria-current','page')}
/** The active tab does nothing here: the page's own Back is still the one shown after the taps. */
async function stays(name:keyof typeof tabs,label:string){await tap(name);await pause(300);await tap(name);await pause(300);await expect(back(label)).toBeVisible()}
async function openBorrower(){await tap('Borrowers');const row=root('.borrower-tile-main').first();await expect(row).toBeEnabled();await rest();await row.click();await expect(back('Back to Borrowers')).toBeVisible();await rest()}
async function openLoan(){await openBorrower();await root('.loan-record').first().click();await expect(back('Back to Loans')).toBeVisible();await rest()}

test.beforeEach(async({page:opened},info)=>{test.skip(!runsOnce(info),'Chromium touch input at the iPhone size; once');
 page=opened;writes=[];held=undefined;hold=false;long=false;figure='110';slow='';
 await page.addInitScript(()=>Object.defineProperty(Navigator.prototype,'standalone',{configurable:true,get:()=>true}));
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));
 await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 const json=(r:Route,body:unknown)=>r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)}).catch(()=>{});
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const path=new URL(r.request().url()).pathname,rows=rowsNow();if(path===slow)await pause(1500);
  return json(r,{...envelope,borrower,borrowerId:borrower.id,item:borrower,items:path.endsWith('/charges')?[charge]:path.endsWith('/loans')?[loan]:path.endsWith('/upcoming')?[]:rows})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{const url=new URL(r.request().url()),path=url.pathname;
  if(path.endsWith('offline-dataset'))return r.fulfill({status:503,json:{ok:false,code:'unavailable'}}).catch(()=>{});
  if(r.request().method()!=='GET'&&path.startsWith('/api/operations'))writes.push(path);
  if(path==='/api/loan-options'){if(hold)await new Promise<void>(done=>{held=done});return json(r,{ok:true,businessDate:today,accounts:[]})}
  if(path==='/api/expense-records'){const items=expensesNow();if(path===slow)await pause(1500);return json(r,{ok:true,asOf,businessDate:today,nextCursor:null,items})}
  if(path.startsWith('/api/expense-records/'))return json(r,{ok:true,asOf,businessDate:today,item:expensesNow().find(row=>path.endsWith('/'+row.id))});
  if(path.startsWith('/api/borrower-records/'))return json(r,{ok:true,asOf,businessDate:today,item:{...fullRecord,id:borrower.id,name:'Synthetic borrower'}});
  if(/^\/api\/loan-records\/[^/]+$/.test(path))return json(r,{ok:true,asOf,businessDate:today,item:{id:loan.id,borrowerId:borrower.id,borrowerDisplayName:'Synthetic borrower',version,principal:'100',originalRate:'1',loanDate:today,status:'ยังไม่ปิดยอด',type:'ดอกเบี้ยรายวัน',autoChargeEnabled:true,defaulted:false}});
  if(path.startsWith('/api/payment-records/'))return json(r,{ok:true,asOf,businessDate:today,item:{...payment,version,allocations:[],repayments:[],cashMovements:[]}});
  if(path==='/api/payment-records')return json(r,{ok:true,nextCursor:null,items:url.searchParams.has('month')?[payment]:[{month:today.slice(0,7),amountReceived:'400'}]});
  return json(r,path==='/api/preferences'?{ok:true,item:{id:'P',version:'b'.repeat(64),language:null,statementAccountId:null,statementDate:null},accounts:[],dates:[]}
   :path==='/api/dashboard'?{collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]}:{ok:true,items:[],nextCursor:null})});
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');cdp=await page.context().newCDPSession(page);
 for(const name of ['Collection','Borrowers'] as const)tabs[name]=await centre(tab(name));
});

test('from a loan the active Borrowers tab returns to the borrower, then to the list: one level a tap',async()=>{
 await openLoan();await tap('Borrowers');await expect(back('Back to Borrowers')).toBeVisible();await expect(root('.loan-record').first()).toBeVisible();await rest();
 await tap('Borrowers');await expect(page.locator('.has-back')).toHaveCount(0);await expect(root('.borrower-tile-main').first()).toBeVisible();
});
test('from a payment the active Borrowers tab returns to the payment history, the borrower, then the list',async()=>{
 await openBorrower();await page.getByRole('button',{name:'Payment History',exact:true}).click();await expect(back('Back to Borrower Summary')).toBeVisible();await rest();
 await page.locator('.payment-month-group>summary').first().click();await page.locator('.payment-month-group button').first().click();await expect(root('.payment-record')).toBeVisible();await rest();
 await tap('Borrowers');await expect(back('Back to Borrower Summary')).toBeVisible();await rest();
 await tap('Borrowers');await expect(back('Back to Borrowers')).toBeVisible();await rest();
 await tap('Borrowers');await expect(page.locator('.has-back')).toHaveCount(0);
});
test('from a charge the active Collection tab returns to the borrower, then to the board',async()=>{
 await tap('Collection');const row=root('.collection-tile-main').first();await expect(row).toBeEnabled();await rest();await row.click();await expect(back('Back to Collection')).toBeVisible();await rest();
 await root('.collection-charge-row .charge-tile-action').first().press('Enter');await expect(back('Back to Collection')).toHaveCount(0);await rest();
 await tap('Collection');await expect(back('Back to Collection')).toBeVisible();await expect(root('.collection-charge-row').first()).toBeVisible();await rest();
 await tap('Collection');await expect(page.locator('.has-back')).toHaveCount(0);await expect(row).toBeVisible();
});
test('a loan form stays with its text',async()=>{
 await openBorrower();await page.getByRole('button',{name:'New Loan',exact:true}).click();const field=page.getByLabel('Loan Arrangement');await expect(field).toBeEnabled();await field.fill('Synthetic arrangement');await rest();
 await stays('Borrowers','Back to Loan Details');await expect(field).toHaveValue('Synthetic arrangement');expect(writes).toEqual([]);
});
test('the borrower edit form stays with its text, and so does a new borrower',async()=>{
 const name=page.getByRole('textbox',{name:/^Borrower name \(Thai\)(?: \*)?$/});
 await openBorrower();await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await name.fill('Synthetic edit');await stays('Borrowers','Back to Borrowers');await expect(name).toHaveValue('Synthetic edit');
 // Its own Back still leaves it.
 await back('Back to Borrowers').click();await expect(page.locator('.has-back')).toHaveCount(0);await rest();
 await page.getByRole('button',{name:/^(New|Add) Borrower$/}).filter({visible:true}).first().click();await expect(name).toBeEnabled();await name.fill('Synthetic new');await stays('Borrowers','Back to Borrowers');await expect(name).toHaveValue('Synthetic new');expect(writes).toEqual([]);
});
test('a loan action being prepared and its confirmation stay',async()=>{
 await openLoan();hold=true;await back('More Loan Actions').click();await page.getByRole('button',{name:'Generate Charges',exact:true}).filter({visible:true}).click();await expect.poll(()=>!!held).toBe(true);await expect(page.locator('dialog[open]')).toHaveCount(0);await pause(400);
 await stays('Borrowers','Back to Loans');hold=false;held!();await expect(back('Back to Loans')).toHaveCount(0);const heading=page.getByRole('heading',{name:/Generate Charges/});await expect(heading).toBeVisible();
 await tap('Borrowers');await pause(300);await expect(heading).toBeVisible();expect(writes).toEqual([]);
});
// A row opened while its list refreshes stops that read (Chase, R246): the list is read again, in place, never over the record.
for(const [list,path,row,backTo] of [['Collection','/api/collection','.collection-tile-main','Back to Collection'],['Borrowers','/api/borrowers','.borrower-tile-main','Back to Borrowers'],['Expenses','/api/expense-records','.expense-tile','Back to Expenses']] as const)test(`a row opened during a refresh of ${list}: Back shows the new figures, at the same place`,async()=>{
 long=true;if(list==='Expenses'){await page.locator('nav.live-bottom-nav').getByRole('button',{name:'More',exact:true}).click();await page.locator('section.more-view').getByRole('button',{name:'Expenses',exact:true}).click()}else await tap(list);
 const opened=root(row).nth(12);await expect(opened).toBeEnabled();await expect(opened).toContainText('110');await rest();
 await opened.evaluate(node=>scrollBy({top:node.getBoundingClientRect().top-300}));await rest();const top=async()=>Math.round((await opened.boundingBox())!.y),before=await top(),at=await centre(opened);
 figure='777';slow=path;await page.evaluate(async identity=>{const path='/apps/pwa/src/owner-offline.ts',{ownerOfflineRepository}=await import(path);await ownerOfflineRepository(identity).invalidateReads()},{issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'active-tab-owner'});
 const own=(request:{url:()=>string})=>new URL(request.url()).pathname===path,sent=page.waitForRequest(own),cut=page.waitForEvent('requestfailed',own);
 await tapAt(await centre(page.locator('.live-header-refresh')));await expect(page.locator('.live-header-refresh')).toHaveAttribute('aria-busy','true');await sent;await tapAt(at);
 await expect(back(backTo)).toBeVisible();await cut;await pause(1500);await expect(back(backTo)).toBeVisible();
 await back(backTo).click();await expect(page.locator('.has-back')).toHaveCount(list==='Expenses'?1:0);await expect(opened).toContainText('777');await rest();expect(Math.abs(await top()-before)).toBeLessThanOrEqual(1);await expect(opened).toContainText('777');
});
// CI of R246: opening Edit clears an old draft first; text typed while that removal still runs is a draft like any other.
const draftNotes=()=>page.evaluate(async identity=>{const path='/apps/pwa/src/owner-offline.ts',{ownerOfflineRepository}=await import(path);return (await ownerOfflineRepository(identity).list('draft')).map((row:any)=>row.value.draft.fields?.note)},{issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'active-tab-owner'});
const release=()=>page.evaluate(()=>{(window as any).__holdDraft=false});
/** A removal of a draft waits inside its own IndexedDB transaction until released. */
const holdRemoval=()=>page.evaluate(()=>{const w=window as any,remove=IDBObjectStore.prototype.delete;w.__holdDraft=true;w.__heldDrafts=0;
 IDBObjectStore.prototype.delete=function(this:IDBObjectStore,key:any){if(!w.__holdDraft||!String(key).startsWith('draft:'))return remove.call(this,key);w.__heldDrafts++;const wait=()=>{const turn=this.get('draft:none');turn.onsuccess=()=>{if(w.__holdDraft)wait();else remove.call(this,key)};return turn};return wait() as any}});
const removals=()=>page.evaluate(()=>(window as any).__heldDrafts);
for(const leaves of [false,true])test(`text typed at once after Edit is kept as a draft${leaves?' when the form is left at once':''}`,async()=>{
 await openBorrower();await holdRemoval();await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect.poll(removals).toBe(1);
 const note=page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/});await note.fill('Synthetic quick note');
 if(leaves){await back('Back to Borrowers').click();await expect(page.locator('.has-back')).toHaveCount(0)}else await pause(600);
 await release();await expect.poll(draftNotes).toEqual(['Synthetic quick note']);await pause(600);expect(await draftNotes()).toEqual(['Synthetic quick note']);expect(writes).toEqual([]);
});
test('Cancel while the removal runs brings no draft back, and the next edit is a draft again',async()=>{
 await openBorrower();const edit=page.getByRole('button',{name:'Edit Borrower',exact:true}),note=page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/});
 await edit.click();await note.fill('Synthetic thrown away');await expect.poll(draftNotes).toEqual(['Synthetic thrown away']);
 await holdRemoval();await page.getByRole('button',{name:'Cancel',exact:true}).click();await expect.poll(removals).toBe(1);await pause(600);await release();await expect.poll(draftNotes).toEqual([]);await pause(600);expect(await draftNotes()).toEqual([]);
 await edit.click();await note.fill('Synthetic thrown away');await expect.poll(draftNotes).toEqual(['Synthetic thrown away']);
});
for(const theme of ['light','dark'] as const)test(`a tab is filled at once while the finger is on it and not after it lifts or slides off (${theme})`,async()=>{
 await page.evaluate(value=>{document.documentElement.dataset.theme=value},theme);
 const fill=()=>tab('Collection').evaluate(node=>{const probe=document.createElement('i');probe.style.background='var(--glass-fill-pressed)';node.closest('.live-shell')!.append(probe);const token=getComputedStyle(probe).backgroundColor;probe.remove();const style=getComputedStyle(node);return {pressed:style.backgroundColor===token,clear:/^(transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor),fade:node.getAnimations().length}});
 const on={pressed:true,clear:false,fade:0},at=tabs.Collection;
 await touch('touchStart',[at]);expect(await fill()).toEqual(on);await touch('touchEnd');await expect(tab('Collection')).toHaveAttribute('aria-current','page');await expect.poll(async()=>(await fill()).clear).toBe(true);
 await touch('touchStart',[at]);expect(await fill()).toEqual(on);for(let i=1;i<=5;i++)await touch('touchMove',[{x:at.x,y:at.y-30*i}]);
 await expect.poll(async()=>(await fill()).clear).toBe(true);await touch('touchEnd');await expect.poll(async()=>(await fill()).clear).toBe(true);
 // A pointer resting on a tab does not fill it.
 await page.mouse.move(at.x,at.y);await pause(200);expect((await fill()).clear).toBe(true);
});

