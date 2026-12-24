import {test,expect,devices,runsOnce,type Page,type CDPSession,type Route} from './fixtures/test';
import {chooseLanguage} from './live-controls';
import {expenseFullC,record as fullRecord} from './fixtures/phase5-borrower';
import {encodeDeltaChunk} from '../../services/api/offline-dataset-delta.mjs';
import {spawn,type ChildProcess} from 'node:child_process';
// R246 (owner: "when i switch quickly among pages in the app, the app doesn't capture all my taps, and i had to tap again").
// Every test puts a finger down and up through the DevTools protocol, so the app's touch handlers and the browser's own tap
// recognition both run; element.click() would skip them. Chromium at the iPhone's size: WebKit has no such input. The two
// "ghost click" tests hold what must stay blocked: a click that no new touch made, right after a swipe or a pull.
const IPHONE=devices['iPhone 13'].userAgent,SIZE={width:390,height:760};
test.use({viewport:SIZE,isMobile:true,hasTouch:true,deviceScaleFactor:2,userAgent:IPHONE,actionTimeout:8000});
test.setTimeout(60000);

let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{if(!runsOnce(info))return;const port=9300+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/rapid-taps-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:30000}).toBe(200)});
test.afterAll(()=>server?.kill());

const auth=`let listener;const user={uid:'rapid-taps-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('rapid-taps-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('rapid-taps-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('rapid-taps-owner');listener(null)};`;
const identity={issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'rapid-taps-owner'};
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),asOf=today+'T00:00:00Z';
const envelope={ok:true,source:'dev',businessDate:today,timezone:'Asia/Bangkok',asOf,horizonEnd:'2099-01-01',reviewRequired:false,nextCursor:null};
const statuses=['not_paid','partially_paid','overdue','long_overdue','fully_paid'];
const board=Array.from({length:60},(_,i)=>({id:'rt-'+i,displayName:'Synthetic borrower '+i,status:statuses[Math.floor(i/12)],overdueDays:null,amountDue:'13',amountCollected:'3',amountRemaining:'10'}));
const borrowers=board.map(row=>({id:row.id,name:row.displayName,borrowerDisplayName:row.displayName,createdDate:null,hasActiveLoan:true,outstandingPrincipal:'110',totalProfitEarned:'0'}));
const loans=(id:string)=>Array.from({length:8},(_,i)=>({id:id+'-L'+i,borrowerId:id,borrowerDisplayName:'Synthetic',originalDailyInterestRate:'2',loanDate:today,dueDate:today,closeDate:null,loanType:'ดอกเบี้ยรายวัน',status:'ยังไม่ปิดยอด',principalAmount:'100',outstandingPrincipal:'100',totalPrincipalReceived:'0',totalInterestReceived:'0',totalAmountReceived:'0',defaulted:false,autoChargeEnabled:true}));
const charges=(id:string)=>Array.from({length:40},(_,i)=>({id:id+'-c'+i,loanId:id+'-L0',loanDisplayKey:'Synthetic loan '+i,chargeDate:today,paymentStatus:'ยังไม่ชำระ',paymentDate:null,amountRemaining:'110',totalPaid:'0',receivedToday:'0'}));

const expenses=Array.from({length:25},(_,i)=>({...expenseFullC,id:'rt-e'+i,payeeName:'Synthetic payee '+i,expenseDate:today}));

/** What the synthetic services do: delay (ms) before every read's answer, and the version and rows of the saved data. */
type Net={delay:number;dataset:boolean;version:string;collection:typeof board;synced:number};
type Point={x:number;y:number};
type Phone={page:Page;net:Net;cdp:CDPSession;tabs:Record<'Dashboard'|'Collection'|'Borrowers'|'More',Point>};
const pause=(ms:number)=>new Promise(done=>setTimeout(done,ms));

async function start(page:Page):Promise<Phone>{
 const net:Net={delay:60,dataset:false,version:'a',collection:board,synced:0};
 // The installed Home Screen app.
 await page.addInitScript(()=>Object.defineProperty(Navigator.prototype,'standalone',{configurable:true,get:()=>true}));
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));
 await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 const json=async(r:Route,body:unknown)=>{await pause(net.delay);await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)}).catch(()=>{})};
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const path=new URL(r.request().url()).pathname;
  const child=/^\/api\/(collection|borrowers)\/([^/]+)(?:\/(charges|upcoming|loans))?$/.exec(path);
  if(child){const [,kind,id,tail]=child;return json(r,{...envelope,borrowerId:id,borrower:board.find(row=>row.id===id),item:borrowers.find(row=>row.id===id),items:tail==='charges'?charges(id):tail==='loans'&&kind==='borrowers'?loans(id):[]})}
  return json(r,{...envelope,items:path==='/api/collection'?net.collection:path==='/api/borrowers'?borrowers:[]})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>{const url=new URL(r.request().url()),path=url.pathname,method=r.request().method();
  if(path.endsWith('offline-dataset')){
   if(!net.dataset)return r.fulfill({status:503,json:{ok:false,code:'unavailable'}}).catch(()=>{});
   const body=method==='POST'?r.request().postDataJSON():{},domain=url.searchParams.get('domain')??'notifications',sourceVersion=net.version.repeat(64);
   const data:Record<string,unknown>=domain==='collection'?{items:net.collection,charges:[],borrowerUpcoming:[]}:domain==='records'?{borrowerList:borrowers,borrowers:[],payments:[]}:{};
   const chunk={schemaVersion:2,domain,generation:'g-'+net.version+'-'+domain,startedAt:asOf,asOf,businessDate:today,sourceVersion,patches:Object.entries(data).map(([key,value])=>({key,mode:'replace',value})),complete:true,nextCursor:null,progress:{completed:1,total:1}};
   if(domain==='collection')net.synced++;
   if(method!=='POST')return r.fulfill({json:chunk}).catch(()=>{});
   if(body.sourceVersion===sourceVersion&&!body.need?.length)return r.fulfill({json:{...chunk,schemaVersion:3,patches:[],values:{},unchanged:true}}).catch(()=>{});
   return r.fulfill({json:encodeDeltaChunk(chunk,body.need??[])}).catch(()=>{})}
  const record=/^\/api\/(borrower|loan)-records\/([^/]+)$/.exec(path);
  if(record)return json(r,{ok:true,asOf,businessDate:today,item:record[1]==='borrower'?{...fullRecord,id:record[2],name:'Synthetic '+record[2]}:{id:record[2],borrowerId:'rt-1',borrowerDisplayName:'Synthetic',version:'a'.repeat(64),principal:'100',originalRate:'1',loanDate:today,status:'ยังไม่ปิดยอด',type:'ดอกเบี้ยรายวัน',autoChargeEnabled:true,defaulted:false}});
  const expense=/^\/api\/expense-records(?:\/([^/]+))?$/.exec(path);
  if(expense)return json(r,{ok:true,asOf,businessDate:today,nextCursor:null,...(expense[1]?{item:expenses.find(row=>row.id===expense[1])}:{items:expenses})});
  return json(r,path==='/api/preferences'?{ok:true,item:{id:'P',version:'b'.repeat(64),language:null,statementAccountId:'A',statementDate:null},accounts:[{id:'A',label:'Business Cash'}],dates:[today]}
   :path==='/api/dashboard'?{collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]}
   :path==='/api/expense-options'?{ok:true,businessDate:today,categories:[],accounts:[]}
   :path.startsWith('/api/operations/')?{ok:true,kind:'unresolved',safeToUseNewRequestId:false}:{ok:true,items:[],nextCursor:null})});
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
 const tabs={} as Phone['tabs'];for(const name of ['Dashboard','Collection','Borrowers','More'] as const)tabs[name]=await centre(tab(page,name));
 return {page,net,cdp:await page.context().newCDPSession(page),tabs};
}
const tab=(page:Page,name:string)=>page.locator('nav.live-bottom-nav').getByRole('button',{name,exact:true});
const current=(page:Page,name:string)=>expect(tab(page,name),name+' is the current tab').toHaveAttribute('aria-current','page');
const back=(page:Page,name:string)=>page.locator('header.topbar').getByRole('button',{name,exact:true});
// Inside the app only: a running back swipe holds inert copies of both pages beside it.
const boardRow=(page:Page,index:number)=>page.locator(`#root .collection-tile-main[data-record-id="rt-${index}"]`);
const borrowerRow=(page:Page,index:number)=>page.locator(`#root .borrower-tile-main[data-record-id="rt-${index}"]`);
const moreRow=(page:Page,name:string)=>page.locator('section.more-view').getByRole('button',{name,exact:true});
async function centre(target:ReturnType<Page['locator']>):Promise<Point>{const box=(await target.boundingBox())!;return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}}

const BACK:Point={x:34,y:28};
const touch=(phone:Phone,type:'touchStart'|'touchMove'|'touchEnd',touchPoints:(Point&{id?:number})[]=[])=>phone.cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
/** A finger down and up, 50 ms, without moving. The point is measured beforehand, so nothing waits for the page to settle. */
async function tap(phone:Phone,at:Point){await touch(phone,'touchStart',[at]);await pause(50);await touch(phone,'touchEnd')}
/** The back swipe, mid-screen, released past the commit distance. */
async function swipeBack(phone:Phone){await touch(phone,'touchStart',[{x:90,y:420}]);for(let i=1;i<=6;i++)await touch(phone,'touchMove',[{x:90+40*i,y:420}]);await touch(phone,'touchEnd')}
async function pullToRefresh(phone:Phone){await touch(phone,'touchStart',[{x:200,y:210}]);for(let i=1;i<=6;i++)await touch(phone,'touchMove',[{x:200,y:210+25*i}]);await touch(phone,'touchEnd')}
/** A flick that leaves the page coasting: resolves while it still scrolls. A flick the browser gave no momentum is repeated. */
async function flick(phone:Phone){
 const y=()=>phone.page.evaluate(()=>new Promise<number>(done=>requestAnimationFrame(()=>done(scrollY))));
 for(let attempt=0;attempt<4;attempt++){
  await touch(phone,'touchStart',[{x:200,y:600}]);for(let i=1;i<=8;i++){await touch(phone,'touchMove',[{x:200,y:600-55*i}]);await pause(4)}await touch(phone,'touchEnd');
  const first=await y(),second=await y();if(await y()>second&&second>first)return;
  await pause(400);
 }
 throw new Error('the page never coasted');
}
/** Lets the page come to rest between the steps that are not under test. */
async function rest(page:Page){await expect(page.locator('[data-back-transition],[data-nav-layer],[data-sheet-exit]')).toHaveCount(0);await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);await pause(550)}
async function openBoard(phone:Phone){await tap(phone,phone.tabs.Collection);await expect(boardRow(phone.page,1)).toBeEnabled();await rest(phone.page)}
async function openBoardRecord(phone:Phone,index=1){await openBoard(phone);await tap(phone,await centre(boardRow(phone.page,index)));await expect(phone.page.locator('.collection-charge-row').first()).toBeVisible();await rest(phone.page)}
async function openMore(phone:Phone){await tap(phone,phone.tabs.More);await expect(phone.page.locator('section.more-view')).toBeVisible();await rest(phone.page)}
async function openExpenses(phone:Phone){await openMore(phone);await tap(phone,await centre(moreRow(phone.page,'Expenses')));await expect(phone.page.locator('main[data-workspace="expenses"]')).toBeVisible();await rest(phone.page)}
/** Borrowers, the first borrower, its first loan: two Backs deep. */
async function openLoan(phone:Phone){const {page}=phone;await tap(phone,phone.tabs.Borrowers);await expect(borrowerRow(page,1)).toBeEnabled();await rest(page);await tap(phone,await centre(borrowerRow(page,1)));
 const loan=page.locator('.loan-record').first();await expect(loan).toBeEnabled();await rest(page);await loan.scrollIntoViewIfNeeded();await rest(page);await tap(phone,await centre(loan));await expect(back(page,'Back to Loans')).toBeVisible();await rest(page)}
/** A new read revision: what an own payment or edit leaves, so the next read has no saved copy and waits for the network. */
const invalidate=(page:Page)=>page.evaluate(async identity=>{const path='/apps/pwa/src/owner-offline.ts',{ownerOfflineRepository}=await import(path);await ownerOfflineRepository(identity).invalidateReads()},identity);

test.describe('rapid taps on the phone',()=>{
 let phone:Phone,page:Page;
 test.beforeEach(async({page:opened},info)=>{test.skip(!runsOnce(info),'Chromium touch input at the iPhone size; once');page=opened;phone=await start(page)});

 test.describe('right after a back swipe',()=>{
  for(const wait of [0,80])test(`a tab tapped ${wait} ms after the swipe opens`,async()=>{
   await openExpenses(phone);await swipeBack(phone);await pause(wait);await tap(phone,phone.tabs.Borrowers);
   await current(page,'Borrowers');await expect(borrowerRow(page,1)).toBeVisible();
  });
  test('a row tapped on the page the swipe returned to opens',async()=>{
   await openBoard(phone);const row=await centre(boardRow(page,2));await tap(phone,await centre(boardRow(page,1)));await expect(page.locator('.collection-charge-row').first()).toBeVisible();await rest(page);
   await swipeBack(phone);await pause(40);await tap(phone,row);
   await expect(page.locator('.live-record-title')).toHaveText('Synthetic borrower 2');
  });
  test('the header Back tapped next goes back once more',async()=>{
   await openLoan(phone);await swipeBack(phone);await pause(40);await tap(phone,BACK);
   await expect(borrowerRow(page,1)).toBeVisible();await expect(page.locator('.has-back')).toHaveCount(0);
  });
  test('a second swipe goes back once more',async()=>{
   await openLoan(phone);await swipeBack(phone);await pause(40);await swipeBack(phone);
   await expect(borrowerRow(page,1)).toBeVisible();await expect(page.locator('.has-back')).toHaveCount(0);
  });
  test('a tab tapped after a swipe that sprang back opens',async()=>{
   await openExpenses(phone);await touch(phone,'touchStart',[{x:90,y:420}]);for(let i=1;i<=4;i++)await touch(phone,'touchMove',[{x:90+10*i,y:420}]);await pause(150);await touch(phone,'touchEnd');
   await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');
  });
  test('a ghost click, with no new touch, is still blocked',async()=>{
   await openBoardRecord(phone);await swipeBack(phone);
   // The click a browser could make from the swipe itself: no pointerdown comes before it.
   await page.evaluate(()=>(document.querySelector('.collection-tile-main[data-record-id="rt-2"]') as HTMLElement).click());
   await rest(page);await expect(page.locator('.has-back')).toHaveCount(0);await expect(boardRow(page,2)).toBeVisible();
  });
 });

 test.describe('right after pull to refresh',()=>{
  test('a tab opens',async()=>{
   await openBoard(phone);await pullToRefresh(phone);await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');
  });
  test('a ghost click, with no new touch, is still blocked',async()=>{
   await openBoard(phone);await pullToRefresh(phone);
   await page.evaluate(()=>(document.querySelector('nav.live-bottom-nav button[aria-label="Borrowers"]') as HTMLElement).click());
   await rest(page);await current(page,'Collection');
  });
 });

 test.describe('while the page is still coasting from a flick',()=>{
  test('a tab opens',async()=>{
   await openBoard(phone);await flick(phone);await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');
  });
  test('the header Back goes back',async()=>{
   await openBoardRecord(phone);await flick(phone);await tap(phone,BACK);await expect(page.locator('.has-back')).toHaveCount(0);await expect(boardRow(page,1)).toBeVisible();
  });
 });

 test('two thumbs: a second tab touched before the first finger lifts opens',async()=>{
  const {Borrowers,Collection}=phone.tabs;
  await touch(phone,'touchStart',[{...Collection,id:1}]);await pause(40);await touch(phone,'touchStart',[{...Collection,id:1},{...Borrowers,id:2}]);await pause(30);
  // CDP lifts the points a touchEnd names: the first finger, then the second.
  await touch(phone,'touchEnd',[{...Collection,id:1}]);await pause(30);await touch(phone,'touchEnd');
  await current(page,'Borrowers');
 });

 // Chromium sends no touchmove inside its 15 px tap slop, WebKit does, so the finger's own drift is dispatched as DOM touches.
 // A cancelled touchmove or touchend is what stops WebKit making the click.
 for(const [direction,dx,dy] of [['sideways',12,0],['down',0,14]] as const)test(`a finger that drifts ${dx||dy} px ${direction} on a tab is still a tap: no gesture takes it`,async()=>{
  await openExpenses(phone);
  const taken=await page.evaluate(({x,y,dx,dy})=>{
   const target=document.elementFromPoint(x,y)!,send=(type:string,px:number,py:number,down:boolean)=>{const point=new Touch({identifier:7,target,clientX:px,clientY:py}),event=new TouchEvent(type,{bubbles:true,cancelable:true,composed:true,touches:down?[point]:[],targetTouches:down?[point]:[],changedTouches:[point]});target.dispatchEvent(event);return event.defaultPrevented};
   send('touchstart',x,y,true);const moved=send('touchmove',x+dx,y+dy,true),layers=document.querySelectorAll('[data-back-transition]').length;return {moved,ended:send('touchend',x+dx,y+dy,false),layers};
  },{...phone.tabs.Borrowers,dx,dy});
  // A fix may open the tab itself on touchend (and cancel the browser's click), so an open tab passes too.
  if(taken.ended)await current(page,'Borrowers');else expect(taken).toEqual({moved:false,ended:false,layers:0});
 });

 test.describe('while data is loading',()=>{
  test('a row tapped while its shown list refreshes opens',async()=>{
   await openBoard(phone);await invalidate(page);phone.net.delay=900;
   // Aimed before the refresh: a refresh leaves the rows where they are, so the finger lands on the row it was meant for.
   const row=await centre(boardRow(page,1));
   await tap(phone,await centre(page.locator('.live-header-refresh')));await expect(page.locator('.live-header-refresh')).toHaveAttribute('aria-busy','true');await tap(phone,row);
   await expect(back(page,'Back to Collection')).toBeVisible({timeout:5000});await expect(page.locator('.live-record-title')).toHaveText('Synthetic borrower 1');
  });
  test('a row tapped while the Expenses list refreshes opens that expense, scrolled down too',async()=>{
   await openExpenses(phone);await page.evaluate(()=>scrollTo(0,500));await rest(page);await invalidate(page);phone.net.delay=900;
   const at={x:195,y:430},id=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest<HTMLElement>('.expense-tile')?.dataset.recordId,at);expect(id).toMatch(/^rt-e\d+$/);
   await tap(phone,await centre(page.locator('.live-header-refresh')));await expect(page.locator('.live-header-refresh')).toHaveAttribute('aria-busy','true');
   const opened=page.waitForRequest(request=>/\/api\/expense-records\/[^/]+$/.test(new URL(request.url()).pathname));await tap(phone,at);
   expect(new URL((await opened).url()).pathname).toBe('/api/expense-records/'+id);await expect(back(page,'Back to Expenses')).toBeVisible();
  });
  test('the Collection tab, tapped while the opened borrower is still loading, returns to the board',async()=>{
   await openBoard(phone);phone.net.delay=900;await tap(phone,await centre(boardRow(page,1)));await expect(back(page,'Back to Collection')).toBeVisible();
   await tap(phone,phone.tabs.Collection);await expect(page.locator('.has-back')).toHaveCount(0);await expect(boardRow(page,1)).toBeVisible();
  });
  test('a sync that arrives between finger down and finger up loses neither a row nor a tab',async()=>{
   phone.net.dataset=true;await openBoard(phone);await page.evaluate(()=>window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}})));await expect.poll(()=>phone.net.synced,{timeout:15000}).toBeGreaterThan(0);await pause(1500);
   const sync=async(at:Point,name:string)=>{
    phone.net.collection=phone.net.collection.map(row=>({...row,displayName:row.displayName.split(' v')[0]+' v'+name}));phone.net.version=name;
    const ready=page.evaluate(()=>new Promise<void>(done=>window.addEventListener('mw-offline-dataset-ready',event=>{const detail=(event as CustomEvent).detail;if(detail?.domain==='collection'&&detail.changed!==false)setTimeout(done,60)})));
    await touch(phone,'touchStart',[at]);await page.evaluate(()=>window.dispatchEvent(new CustomEvent('mw-offline-prepare',{detail:{all:true}})));await ready;await touch(phone,'touchEnd');
   };
   await sync(await centre(boardRow(page,1)),'b');await expect(back(page,'Back to Collection')).toBeVisible();await rest(page);
   await tap(phone,BACK);await rest(page);await sync(phone.tabs.Borrowers,'c');await current(page,'Borrowers');
  });
 });

 test('the Borrowers tab, tapped on an open borrower, returns to the list as the Collection tab does',async()=>{
  await tap(phone,phone.tabs.Borrowers);await expect(borrowerRow(page,1)).toBeEnabled();await rest(page);await tap(phone,await centre(borrowerRow(page,1)));await expect(back(page,'Back to Borrowers')).toBeVisible();await rest(page);
  await tap(phone,phone.tabs.Borrowers);await expect(page.locator('.has-back')).toHaveCount(0);await expect(borrowerRow(page,1)).toBeVisible();
 });

 for(const leave of ['the Borrowers tab','the header Back'] as const)test(`${leave}, tapped with an edit not saved yet and the field focused, loses nothing: Back keeps it as a draft`,async()=>{
  const writes:string[]=[];page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/operations'))writes.push(request.url())});
  const open=async()=>{await tap(phone,await centre(borrowerRow(page,1)));await expect(back(page,'Back to Borrowers')).toBeVisible();await rest(page)};
  await tap(phone,phone.tabs.Borrowers);await expect(borrowerRow(page,1)).toBeEnabled();await rest(page);await open();
  await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
  const name=page.getByRole('textbox',{name:/^Borrower name \(Thai\)(?: \*)?$/}),typed='Synthetic edit not saved';await name.fill(typed);await expect(name).toBeFocused();
  // At once, inside the draft's own 400 ms save delay. The active tab leaves an edit open (UX-R246-01); Back leaves it as a draft.
  if(leave==='the Borrowers tab'){await tap(phone,phone.tabs.Borrowers);await rest(page);await expect(name).toHaveValue(typed)}
  await tap(phone,BACK);
  await expect(page.locator('.has-back')).toHaveCount(0);await expect(borrowerRow(page,1)).toBeVisible();await rest(page);
  await open();await expect(name).toHaveValue(typed);expect(writes).toEqual([]);
 });

 test('a notice shown over the list does not take the tap on the row under it',async()=>{
  await openBoard(phone);await page.evaluate(()=>window.dispatchEvent(new Event('mw-offline-synced')));
  const toast=page.locator('.sync-toast',{hasText:'1 saved change synced'});await expect(toast).toBeVisible({timeout:4000});
  const at=await centre(toast);await page.evaluate(({x,y})=>{const toast=document.elementFromPoint(x,y),row=document.elementsFromPoint(x,y).find(node=>node.closest('.collection-tile-main'))??null;if(!row&&toast){const tile=Array.from(document.querySelectorAll('.collection-tile-main')).map(node=>node.getBoundingClientRect()).find(box=>box.bottom>y);if(tile)window.scrollBy(0,tile.top+tile.height/2-y)}},at);
  await tap(phone,at);await expect(back(page,'Back to Collection')).toBeVisible();
 });

 test.describe('already kept before R246',()=>{
  for(const wait of [0,60,200])test(`tab to tab, ${wait} ms apart`,async()=>{
   for(const name of ['Collection','Borrowers','More','Dashboard','Borrowers','More','Collection'] as const){await tap(phone,phone.tabs[name]);await pause(wait)}
   await current(page,'Collection');await expect(boardRow(page,1)).toBeVisible();await rest(page);await current(page,'Collection');
  });
  for(const wait of [0,120])test(`a tab right after a push or a Back, ${wait} ms later`,async()=>{
   await openMore(phone);await tap(phone,await centre(moreRow(page,'Expenses')));await pause(wait);await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');
   await expect(borrowerRow(page,1)).toBeEnabled();await rest(page);await tap(phone,await centre(borrowerRow(page,1)));await pause(wait);await tap(phone,phone.tabs.Collection);await current(page,'Collection');
   await expect(boardRow(page,1)).toBeEnabled();await rest(page);await tap(phone,await centre(boardRow(page,1)));await expect(back(page,'Back to Collection')).toBeVisible();await rest(page);
   await tap(phone,BACK);await pause(wait);await tap(phone,phone.tabs.More);await current(page,'More');await rest(page);await current(page,'More');await expect(page.locator('.has-back')).toHaveCount(0);
  });
  for(const wait of [0,120])test(`the header Back twice, ${wait} ms apart, goes back twice`,async()=>{
   await openLoan(phone);await tap(phone,BACK);await pause(wait);await tap(phone,BACK);await expect(borrowerRow(page,1)).toBeVisible();await expect(page.locator('.has-back')).toHaveCount(0);
  });
  test('a row, Back and another row in quick succession',async()=>{
   await openBoard(phone);const first=await centre(boardRow(page,1)),second=await centre(boardRow(page,2));
   await tap(phone,first);await pause(60);await tap(phone,BACK);await pause(60);await tap(phone,second);await expect(page.locator('.live-record-title')).toHaveText('Synthetic borrower 2');
  });
  test('a row tapped twice opens once',async()=>{
   await openBoard(phone);const row=await centre(boardRow(page,1));await tap(phone,row);await pause(100);await tap(phone,row);
   await expect(page.locator('.live-record-title')).toHaveText('Synthetic borrower 1');await rest(page);await tap(phone,BACK);await expect(page.locator('.has-back')).toHaveCount(0);await expect(boardRow(page,1)).toBeVisible();
  });
  test('a tab right after About opens or closes, and after a sheet closes',async()=>{
   await openMore(phone);const about=moreRow(page,'About');await about.scrollIntoViewIfNeeded();await rest(page);await tap(phone,await centre(about));await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');await rest(page);await current(page,'Borrowers');
   await openMore(phone);await about.scrollIntoViewIfNeeded();await rest(page);await tap(phone,await centre(about));await expect(back(page,'Back to More')).toBeVisible();await rest(page);await tap(phone,BACK);await tap(phone,phone.tabs.Collection);await current(page,'Collection');await rest(page);await current(page,'Collection');
   await openMore(phone);await page.locator('.live-account-signout').filter({visible:true}).click();const cancel=page.locator('dialog[open]').getByRole('button',{name:'Cancel',exact:true});await expect(cancel).toBeVisible();await rest(page);
   await tap(phone,await centre(cancel));await tap(phone,phone.tabs.Borrowers);await current(page,'Borrowers');
  });
 });
});
