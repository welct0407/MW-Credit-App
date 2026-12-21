import {chooseLanguagePreservingForm,signOut} from './live-controls';
import {test,expect,deviceClass,layout,stacked,logicTier,LOGIC_TIER} from './fixtures/test';
import {spawn,type ChildProcess} from 'node:child_process';
let server:ChildProcess;let base:string;let serverLog="";
test.beforeAll(async({},info)=>{
 const port=5500+info.workerIndex;base=`http://127.0.0.1:${port}`;
 server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-${port}-${Date.now()}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app'},stdio:'pipe'});
 server.stdout?.on("data",data=>{serverLog+=String(data)});server.stderr?.on("data",data=>{serverLog+=String(data)});
 await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return0()}},{timeout:20000}).toBe(200);
});
function return0(){return 0}
test.afterAll(()=>server?.kill()); test.afterEach(async({},info)=>{if(info.status!==info.expectedStatus)console.log(serverLog)});
const authMock=`let listener;export const browserLocalPersistence='local';export const inMemoryPersistence='memory';export const browserPopupRedirectResolver={};export function initializeAuth(a,o){if(o.persistence!=='local')throw Error('persistence');return {}};export function getAuth(){return {}};export async function setPersistence(a,p){if(p!=='local')throw Error('persistence');}export function onAuthStateChanged(a,fn){listener=fn;fn(null);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener({uid:'synthetic-owner',getIdToken:async()=>'synthetic-bearer'})};export async function signOut(){listener(null)};`;
test.use({timezoneId:'America/Los_Angeles'});
// R102: rows 18-20 are long_overdue (8+ days); 21+ stay fully_paid. R137: row 18 last paid 8 days ago, row 19 never paid
// (9 days since the first charge), row 20 is a cached pre-R137 row without the field. R190 tile text: overdueDays gives the
// late part (rows 14-17: 2 days late, no payment count), the payment count the paid / never paid part.
const statuses=['not_paid','partially_paid','overdue','long_overdue','fully_paid'];
const rows=Array.from({length:27},(_,i)=>({id:'private-board-'+i,displayName:'ผู้กู้ตัวอย่าง - Synthetic '+i,status:i>=21?'fully_paid':i>=18?'long_overdue':statuses[Math.floor(i/7)],overdueDays:i>=18&&i<21?i-10:i>=14&&i<18?2:null,...(i===18?{sinceLastPaymentDays:8,neverPaid:false}:i===19?{sinceLastPaymentDays:9,neverPaid:true}:i===20?{}:{sinceLastPaymentDays:null,neverPaid:null}),amountDue:i>=21?'0':'13.75',amountCollected:i>=21?'0':'3.25',amountRemaining:i>=21?'0':'10.50',prepaidToday:i===22?'100':'0',prepaidOnly:i===22,...(i===22?{prepaidPaymentDate:'2026-10-05'}:{}),...(i>=21?{groupRemaining:'0',groupCollected:'0'}:{})}));
const charges=Array.from({length:27},(_,i)=>({id:'private-charge-'+i,loanId:'private-loan',loanDisplayKey:'ผู้กู้ตัวอย่างชื่อยาว - Long synthetic borrower English name-฿12,000-07/10-2%',chargeDate:'2026-10-07',paymentStatus:'ชำระบางส่วน',paymentDate:null,amountRemaining:i===0?null:'10.50',totalPaid:'0',receivedToday:'-2.50',...(i===1?{paymentStatus:'ชำระแล้ว',paymentDate:'2026-10-06',amountRemaining:'0',totalPaid:'10.50',receivedToday:'0'}:i===2?{paymentStatus:'ชำระแล้ว',paymentDate:'2026-10-07',amountRemaining:'0',totalPaid:'10.50',receivedToday:'10.50'}:{})}));
test('R115 Collection loads one board of up to 100 borrowers; more than 100 shows the board pager; a first-page 400 stays an error',async({page},info)=>{
 if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});let more=false,firstPage400=false;const board:string[]=[];
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const u=new URL(r.request().url());
  if(u.pathname==='/api/collection'){board.push(u.search);
   await r.fulfill({status:firstPage400?400:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(firstPage400?{ok:false,code:'invalid_request'}:{ok:true,source:'dev',businessDate:'2026-10-07',timezone:'Asia/Bangkok',asOf:'2026-10-07T05:00:00Z',items:rows.slice(0,Number(u.searchParams.get('limit'))),nextCursor:more?'synthetic-next':null})}).catch(()=>{});return;}
  await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,source:'dev',businessDate:'2026-10-07',asOf:'2026-10-07T05:00:00Z',horizonEnd:'2027-01-07',reviewRequired:false,items:[]})}).catch(()=>{});});
 await page.goto(base);await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).click();
 // All 27 rows (more than the former 25-row page) in one board, a count line, no board pager.
 await expect(page.locator('.collection-compact-tile')).toHaveCount(27);await expect(page.locator('.collection-workspace .list-count')).toHaveText('27 borrowers');
 // COLL-3: the count line lines up with the Left/Right line below it.
 expect(Math.abs((await page.locator('.collection-workspace .list-count').boundingBox())!.x-(await page.locator('.collection-workspace .list-meaning-legend').boundingBox())!.x)).toBeLessThan(1);
 expect(board).toEqual(['?limit=100']);await expect(page.getByRole('button',{name:/Collection page$/})).toHaveCount(0);await expect(page.locator('.collection-workspace .list-more')).toHaveCount(0);
 // COLL-2 (phone): the page scrolls, not an inner list; the last row clears the bottom bar.
 // Below the 1200px section scrollers the page scrolls, not the list, and the last tile clears the bottom navigation.
 if(layout(page)!=='desktop'){const panel=page.locator('.collection-workspace .list-panel');expect(await panel.evaluate(e=>e.scrollHeight<=e.clientHeight+1)).toBe(true);await page.locator('.collection-compact-tile').last().scrollIntoViewIfNeeded();await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));const last=(await page.locator('.collection-compact-tile').last().boundingBox())!,bar=await page.locator('.live-bottom-nav').boundingBox();if(bar)expect(last.y+last.height).toBeLessThanOrEqual(bar.y)}
 // R131: a server that still has more rows: the board pager (next only on page 1) and the page range, no hint line.
 more=true;await page.getByRole('button',{name:'Refresh Collection — return to first page'}).click();await expect(page.getByRole('button',{name:'Next Borrowers Page',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Previous Borrowers Page',exact:true})).toHaveCount(0);await expect(page.locator('.collection-workspace .list-count')).toHaveText('Borrowers 1–27');await expect(page.locator('.collection-workspace .list-more')).toHaveCount(0);
 // A 400 on the board read stays an error.
 firstPage400=true;await page.getByRole('button',{name:'Refresh Collection — return to first page'}).click();
 await expect(page.getByRole('heading',{name:'Collection is unavailable'})).toBeVisible();
});
test('Collection board child pages financial display rollover errors and route/logout races',async({page},info)=>{
 if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});async function navigate(name:string){await page.getByRole('button',{name,exact:true}).click();} let code=200,businessDate='2026-10-07',hold=false,release:(()=>void)|undefined;const paths:string[]=[];
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const u=new URL(r.request().url());if(u.pathname.endsWith('/upcoming')){await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,source:'dev',businessDate,asOf:'2026-10-07T05:00:00Z',horizonEnd:'2027-01-07',reviewRequired:false,items:[]})});return;}paths.push(u.pathname+u.search);expect(r.request().method()).toBe('GET');const collection=u.pathname.startsWith('/api/collection'),child=u.pathname.endsWith('/charges');const status=collection?code:200;const day=businessDate;if(collection&&hold)await new Promise<void>(resolve=>release=resolve);const source=child?charges:rows,limit=Number(u.searchParams.get('limit')??25),start=u.searchParams.has('cursor')?Number(u.searchParams.get('cursor')):0;const items=collection?source.slice(start,start+limit):[];await r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(status===200?{ok:true,source:'dev',businessDate:day,timezone:'Asia/Bangkok',asOf:'2026-10-07T05:00:00Z',items,borrower:rows[0],nextCursor:collection&&start+limit<source.length?String(start+limit):null}:{ok:false,code:status===409?'business_date_changed':'source_unavailable'})}).catch(()=>{})});
 await page.goto(base);await page.getByRole('button',{name:'Continue with Google'}).click();await navigate('Collection');await expect(page.locator('.collection-compact-tile')).toHaveCount(27);await expect(page.locator('.collection-compact-tile').first()).toContainText('฿11');await expect(page.locator('.collection-compact-tile.collection-status-fully_paid').first()).toContainText('฿0');{const prepaid=page.locator('.collection-compact-tile').nth(22);await expect(prepaid.locator('.collection-tile-status')).toContainText('Paid in advance');await expect(prepaid.locator('.collection-tile-status')).toContainText(/05[ -]Oct/);await expect(page.locator('.collection-compact-tile').nth(21).locator('.collection-tile-status')).not.toContainText('Paid in advance');await expect(prepaid.locator('.collection-tile-paid-value')).toHaveText('฿100');await expect(page.locator('.record-group-heading.collection-status-fully_paid')).toContainText('Collected ฿0');await expect(page.locator('.collection-compact-tile').nth(21).locator('.collection-tile-status')).toHaveText('Fully paid');await expect(page.locator('.collection-compact-tile').nth(18).locator('.collection-tile-status')).toHaveText('Long overdue · 8 days late · paid 8d ago');await expect(page.locator('.collection-compact-tile').nth(19).locator('.collection-tile-status')).toHaveText('Long overdue · 9 days late · never paid');await expect(page.locator('.collection-compact-tile').nth(20).locator('.collection-tile-status')).toHaveText('Long overdue · 10 days late');await expect(page.locator('.collection-compact-tile').nth(14).locator('.collection-tile-status')).toHaveText('Overdue · 2 days late');{// R225 B5 owner feedback (Will): the borrower name and the remaining amount take the row's status colour again (R224), with
  // the status line; ฿0 keeps the label colour; Collected today is positive above ฿0. Light roles from tokens.css.
  const tile=(index:number)=>page.locator('.collection-compact-tile').nth(index),colour=async(index:number)=>Promise.all([tile(index).locator('.collection-tile-main > strong'),tile(index).locator('.collection-tile-remaining'),tile(index).locator('.collection-tile-status')].map(part=>part.evaluate(node=>getComputedStyle(node).color)));
  expect(await colour(14)).toEqual(Array(3).fill('rgb(123, 31, 162)'));expect(await colour(18)).toEqual(Array(3).fill('rgb(55, 71, 79)'));
  const notPaid=page.locator('.collection-compact-tile.collection-status-not_paid').first();await expect(notPaid.locator('.collection-tile-main > strong')).toHaveCSS('color','rgb(179, 38, 30)');await expect(notPaid.locator('.collection-tile-remaining')).toHaveCSS('color','rgb(179, 38, 30)');
  const paid=page.locator('.collection-compact-tile.collection-status-fully_paid').filter({has:page.locator('.positive-paid')}).first();await expect(paid.locator('.collection-tile-main > strong')).toHaveCSS('color','rgb(20, 108, 46)');await expect(paid.locator('.collection-tile-paid .positive-paid')).toHaveCSS('color','rgb(20, 108, 46)');
  await expect(page.locator('.collection-compact-tile.collection-status-fully_paid .collection-tile-remaining .zero-currency').first()).toHaveCSS('color','rgb(28, 28, 30)');}await expect(page.locator('.record-group-heading.collection-status-long_overdue>span')).toHaveText('Long Overdue');await expect(page.locator('.record-group-heading.collection-status-long_overdue>span')).toHaveCSS('color','rgb(55, 71, 79)')}await expect(page.getByRole('button',{name:/Collection page$/})).toHaveCount(0);await expect(page.locator('.collection-workspace .list-count')).toHaveText('27 borrowers');await page.getByRole('button',{name:'Refresh Collection — return to first page'}).click();await expect(page.locator('.collection-compact-tile')).toHaveCount(27);
 await page.locator('.collection-tile-main').first().click();await expect(page.locator('.collection-charge')).toHaveCount(10);await expect(page.locator('.collection-charge').first()).toContainText('Unavailable');await expect(page.locator('.charge-prepaid-note')).toHaveCount(1);await expect(page.locator('.collection-charge').nth(1).locator('.charge-prepaid-note')).toHaveText('Paid in advance · 06-Oct');await page.locator('.charge-tile-action').first().click();await expect(page.getByRole('article',{name:'Charge Detail',exact:true})).toContainText('-฿3');await page.getByRole('button',{name:'Back to Charges',exact:true}).click();await page.getByRole('button',{name:'Next Charges Page',exact:true}).click();await expect(page.locator('.collection-charge')).toHaveCount(10);await page.getByRole('button',{name:'Next Charges Page',exact:true}).click();await expect(page.locator('.collection-charge')).toHaveCount(7);await expect(page.getByRole('button',{name:'Next Charges Page',exact:true})).toHaveCount(0);expect(await page.locator('body').innerText()).not.toMatch(/private-(board|charge|loan)|THB/);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`test-results/r052-collection-read/${info.project.name}-TRIM-regression-en.png`,fullPage:true});await chooseLanguagePreservingForm(page,'ไทย');await expect(page.getByRole('region',{name:'พื้นที่งานติดตาม'})).toContainText('ยอดเรียกเก็บวันนี้');await page.screenshot({path:`test-results/r052-collection-read/${info.project.name}-TRIM-regression-th.png`,fullPage:true});await chooseLanguagePreservingForm(page,'EN');
 // The live-dev shell keeps verified reads in the owner's offline store; a 5xx refresh then shows the saved charges
 // (APP-OFFLINE saved-read fallback) with the refresh marked failed. Wait for the saved response so the outcome is deterministic.
 await expect.poll(()=>page.evaluate(async()=>{const names=(await indexedDB.databases()).map(d=>d.name!).filter(n=>n.startsWith('mw-credit-dev-owner:'));for(const name of names){const db=await new Promise<IDBDatabase>((resolve,reject)=>{const q=indexedDB.open(name);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});const keys=await new Promise<IDBValidKey[]>(resolve=>{const q=db.transaction('records').objectStore('records').getAllKeys();q.onsuccess=()=>resolve(q.result)});db.close();if(keys.some(key=>String(key).startsWith('cache:')&&String(key).includes('/charges?limit=10')))return true}return false})).toBe(true);
 code=503;const unavailable=page.waitForResponse(r=>r.url().includes('/charges?limit=10')&&r.status()===503);await page.getByRole('button',{name:'First Charges Page / Refresh'}).click();await (await unavailable).finished();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','error');await expect(page.getByText('Showing saved data. Refresh when connected to get the latest.')).toBeVisible();await expect(page.locator('.collection-charge')).toHaveCount(10);await expect(page.getByRole('region',{name:'Collection charge details'})).toContainText(rows[0].displayName);code=200;const restored=page.waitForResponse(r=>r.url().includes('/charges?limit=10')&&r.status()===200);await page.getByRole('button',{name:'First Charges Page / Refresh'}).click();await (await restored).finished();await expect(page.locator('.collection-charge')).toHaveCount(10);await expect(page.locator('.collection-update .live-status-text')).toHaveText('Ready');
 code=409;await page.getByRole('button',{name:'Next Charges Page'}).click();await expect(page.getByRole('heading',{name:'The business date has changed'})).toBeVisible();await expect(page.locator('.collection-compact-tile,.collection-charge')).toHaveCount(0);code=200;await page.getByRole('button',{name:'Refresh Collection',exact:true}).click();await expect(page.locator('.collection-compact-tile')).toHaveCount(27);await expect(page.locator('.collection-update .live-status-text')).toHaveText('Ready');businessDate='2026-10-08';await page.locator('.collection-tile-main').first().click();await expect(page.getByRole('heading',{name:'The business date has changed'})).toBeVisible();await expect(page.locator('.collection-charge')).toHaveCount(0);await page.getByRole('button',{name:'Refresh Collection',exact:true}).click();await expect(page.locator('.collection-compact-tile')).toHaveCount(27);
 hold=true;await page.locator('.collection-tile-main').first().click();await expect.poll(()=>!!release).toBe(true);await navigate('Borrowers');hold=false;release!();await expect(page.locator('.collection-charge,.collection-compact-tile')).toHaveCount(0);await navigate('Collection');await expect(page.locator('.collection-compact-tile')).toHaveCount(27);hold=true;release=undefined;await page.getByRole('button',{name:'Refresh Collection — return to first page'}).click();await expect.poll(()=>!!release).toBe(true);await signOut(page);release!();await expect(page.getByRole('heading',{name:'Sign in to continue',exact:true})).toBeVisible();await expect(page.locator('.collection-charge,.collection-compact-tile')).toHaveCount(0);expect(paths.filter(x=>x.includes('/loans')).length).toBe(0);
});
// R131 (owner, 6 November 2026): beyond 100 borrowers the Collection board pages like the Borrowers list: previous/next at the
// end of the board, the page range in the count line, the search kept across pages, each page from the top, and Back from a
// borrower on page 2 returns to that tile on page 2.
test('Collection board pager: next and previous 100-borrower pages keep the search and return to the opened tile',async({page},info)=>{
 if(deviceClass(info)!=='tablet')await page.setViewportSize({width:deviceClass(info)==='phone'?390:1440,height:900});
 const board=Array.from({length:150},(_,i)=>({id:'board-'+i,displayName:'ผู้กู้ '+i+' - Board '+i,status:'not_paid',overdueDays:null,amountDue:'10',amountCollected:'0',amountRemaining:'10'}));
 const envelope={ok:true,source:'dev',businessDate:'2026-10-07',timezone:'Asia/Bangkok',asOf:'2026-10-07T05:00:00Z'};const requests:URLSearchParams[]=[];
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const u=new URL(r.request().url());let body:any={...envelope,horizonEnd:'2027-01-07',reviewRequired:false,items:[],nextCursor:null};
  if(u.pathname==='/api/collection'){requests.push(u.searchParams);const q=(u.searchParams.get('q')??'').toLowerCase(),list=board.filter(x=>x.displayName.toLowerCase().includes(q)),start=u.searchParams.get('cursor')==='board-2'?100:0;body={...envelope,items:list.slice(start,start+100),nextCursor:list.length>start+100?'board-2':null}}
  else{const charges=/^\/api\/collection\/(board-\d+)\/charges$/.exec(u.pathname);if(charges)body={...envelope,borrower:board.find(x=>x.id===charges[1]),items:[],nextCursor:null}}
  await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)}).catch(()=>{})});
 await page.goto(base);await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).click();
 const tile='.collection-tile-main',count=page.locator('.collection-workspace .list-count'),next=page.getByRole('button',{name:'Next Borrowers Page',exact:true}),previous=page.getByRole('button',{name:'Previous Borrowers Page',exact:true});
 const top=()=>page.evaluate(()=>window.scrollY+(document.querySelector('.collection-workspace .list-panel') as HTMLElement).scrollTop);
 await expect(page.locator(tile)).toHaveCount(100);await expect(count).toHaveText('Borrowers 1–100');await expect(previous).toHaveCount(0);await expect(page.locator('.collection-workspace .list-more')).toHaveCount(0);
 await next.scrollIntoViewIfNeeded();expect(await top()).toBeGreaterThan(300);await next.click();
 await expect(page.locator(tile)).toHaveCount(50);await expect(page.locator(tile).first()).toContainText('Board 100');await expect(count).toHaveText('Borrowers 101–150');
 expect(requests.at(-1)!.get('cursor')).toBe('board-2');await expect(next).toHaveCount(0);await expect(previous).toBeVisible();await expect.poll(top).toBeLessThan(200);
 // Back from a borrower opened on page 2 returns to that tile on page 2 (the desktop board stays beside the detail).
 const row=page.locator(tile+'[data-record-id="board-140"]');await row.scrollIntoViewIfNeeded();await page.waitForTimeout(100);const before=await row.evaluate(e=>e.getBoundingClientRect().top);
 await row.click();await expect(page.getByRole('button',{name:'Back to Collection',exact:true})).toBeVisible();
 if(!stacked(page))await expect(page.locator(tile)).toHaveCount(50);
 await page.getByRole('button',{name:'Back to Collection',exact:true}).click();
 await expect(page.locator(tile)).toHaveCount(50);await expect(count).toHaveText('Borrowers 101–150');await expect(row).toBeFocused();
 await expect.poll(async()=>Math.abs(await row.evaluate(e=>e.getBoundingClientRect().top)-before)).toBeLessThanOrEqual(3);
 await previous.scrollIntoViewIfNeeded();await previous.click();await expect(page.locator(tile)).toHaveCount(100);await expect(count).toHaveText('Borrowers 1–100');expect(requests.at(-1)!.has('cursor')).toBe(false);await expect.poll(top).toBeLessThan(200);
 // A search keeps its query on the next page; a new search starts again at page 1; one page has no pager and the plain count.
 await page.getByRole('button',{name:'Search Borrowers',exact:true}).click();const input=page.getByRole('searchbox',{name:'Search Thai or English name',exact:true});await input.fill('Board');await page.getByRole('searchbox').press('Enter');
 await expect(page.locator(tile)).toHaveCount(100);await page.getByRole('button',{name:'Cancel Search',exact:true}).click();await next.scrollIntoViewIfNeeded();await next.click();await expect(page.locator(tile)).toHaveCount(50);
 expect(requests.at(-1)!.get('q')).toBe('Board');expect(requests.at(-1)!.get('cursor')).toBe('board-2');
 await page.getByRole('button',{name:'Search Borrowers',exact:true}).click();await input.fill('Board 14');await page.getByRole('searchbox').press('Enter');
 await expect(page.locator(tile)).toHaveCount(11);expect(requests.at(-1)!.has('cursor')).toBe(false);await page.getByRole('button',{name:'Cancel Search',exact:true}).click();await expect(previous).toHaveCount(0);await expect(next).toHaveCount(0);await expect(count).toHaveText('11 borrowers');
 // A refresh returns to page 1.
 await page.getByRole('button',{name:'Search Borrowers',exact:true}).click();await page.getByRole('button',{name:'Clear Search',exact:true}).click();await page.getByRole('button',{name:'Cancel Search',exact:true}).click();
 await expect(page.locator(tile)).toHaveCount(100);await next.scrollIntoViewIfNeeded();await next.click();await expect(count).toHaveText('Borrowers 101–150');
 await page.getByRole('button',{name:'Refresh Collection — return to first page'}).click();await expect(count).toHaveText('Borrowers 1–100');expect(requests.at(-1)!.has('cursor')).toBe(false);
});

// R163 (owner testing): the receipts read always asks for Bangkok today, a day change never empties the shown receipts, and a
// saved answer of another day never starts the early upcoming read. These cases need the owner-testing workspace
// (VITE_COMMAND_MODE=dev-owner-testing), so they run on their own dev server.
test.describe('R163 Collection receipts and the business date',()=>{
 let ownerServer:ChildProcess,ownerBase='',ownerLog='';
 test.beforeAll(async({},info)=>{
  const port=5700+info.workerIndex;ownerBase=`http://127.0.0.1:${port}`;
  ownerServer=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-owner-${port}-${Date.now()}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});
  ownerServer.stdout?.on('data',data=>{ownerLog+=String(data)});ownerServer.stderr?.on('data',data=>{ownerLog+=String(data)});
  await expect.poll(async()=>{try{return(await fetch(ownerBase)).status}catch{return 0}},{timeout:20000}).toBe(200);
 });
 test.afterAll(()=>ownerServer?.kill());test.afterEach(async({},info)=>{if(info.status!==info.expectedStatus)console.log(ownerLog)});
 const readOrigin='https://mw-credit-app-read-dev-test.run.app',commandOrigin='https://mw-credit-app-command-dev-test.run.app',cors={'access-control-allow-origin':'*'};
 const day={yesterday:'2026-10-06',today:'2026-10-07',next:'2026-10-08'};
 // Bangkok is UTC+7: 2026-10-07 12:00 Bangkok, and one minute before the next midnight.
 const noon=new Date('2026-10-07T05:00:00Z'),beforeMidnight=new Date('2026-10-07T16:59:00Z'),afterMidnight=new Date('2026-10-07T17:00:30Z');
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 /** The servers: the read origin answers the board, a borrower's charges and the upcoming read for `server.day`; the command
  * origin answers receipts through `server.receipts` (a handler) and everything else with an empty ok answer. */
 function serve(){
  const server={day:day.today,hold:null as null|Promise<void>,holdCharges:null as null|Promise<void>,upcoming:[] as string[],receipts:[] as URL[],receiptsAnswer:(_count:number):{status:number;body:any}=>({status:200,body:{ok:true,businessDate:'',items:[{id:'R-1',paymentDate:'2026-10-05',amount:'10',manualReceiptPresent:true,agentReceiptPresent:false,receiptAt:'2026-10-07T05:00:00Z'}],nextCursor:null}}),holdReceipts:null as null|Promise<void>,answered:[] as string[]};
  const row={id:'board-1',displayName:'ผู้กู้ตัวอย่าง - Synthetic 1',status:'partially_paid',overdueDays:null,amountDue:'20',amountCollected:'10',amountRemaining:'10'};
  const charge={id:'charge-1',loanId:'loan-1',loanDisplayKey:'Synthetic loan',chargeDate:'2026-10-05',paymentStatus:'ชำระบางส่วน',paymentDate:null,amountRemaining:'10',totalPaid:'10',receivedToday:'0'};
  const envelope=()=>({ok:true,source:'dev',businessDate:server.day,timezone:'Asia/Bangkok',asOf:server.day+'T05:00:00Z'});
  const install=async(page:import('@playwright/test').Page)=>{
   await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
   await page.route(readOrigin+'/**',async r=>{
    const u=new URL(r.request().url());let body:any={...envelope(),horizonEnd:'2027-01-07',reviewRequired:false,items:[],nextCursor:null};
    if(u.pathname.endsWith('/upcoming')){server.upcoming.push(u.searchParams.get('businessDate')??'');body={...body,businessDate:u.searchParams.get('businessDate')??server.day,borrower:row}}
    else if(u.pathname.endsWith('/charges')){if(server.holdCharges)await server.holdCharges;body={...envelope(),borrower:row,items:[charge],nextCursor:null}}
    else if(u.pathname==='/api/collection'){if(server.hold)await server.hold;body={...envelope(),items:[row],nextCursor:null}}
    await r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify(body)}).catch(()=>{});
   });
   await page.route(commandOrigin+'/**',async r=>{
    const u=new URL(r.request().url());
    if(u.pathname.endsWith('/receipt'))return r.fulfill({contentType:'image/png',headers:cors,body:png}).catch(()=>{});
    if(u.pathname.endsWith('/collection-receipts')){
     server.receipts.push(u);if(server.holdReceipts&&server.receipts.length>1)await server.holdReceipts;
     const answer=server.receiptsAnswer(server.receipts.length);server.answered.push(String(answer.status));
     return r.fulfill({status:answer.status,contentType:'application/json',headers:cors,body:JSON.stringify(answer.status===200?{...answer.body,businessDate:u.searchParams.get('businessDate')}:{ok:false,code:answer.status===409?'business_date_changed':'source_unavailable'})}).catch(()=>{});
    }
    if(u.pathname==='/api/dashboard')return r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})}).catch(()=>{});
    // GET /api/preferences (and anything else): a full versioned preference, as the real read returns it, so a language save
    // builds its command instead of throwing and rolling Thai back to English (the R208 Thai check was flaky on that).
    return r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'p',version:'0'.repeat(63)+'1',language:'English',statementAccountId:null,statementDate:null},items:[],accounts:[],dates:[]})}).catch(()=>{});
   });
  };
  return {server,install,charge};
 }
 async function openBorrower(page:import('@playwright/test').Page){
  await page.setViewportSize({width:1440,height:900});await page.goto(ownerBase);await page.getByRole('button',{name:'Continue with Google'}).click();
  await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).first().click();
  await page.locator('.collection-tile-main').first().click();
 }
 const receiptsRegion=(page:import('@playwright/test').Page)=>page.getByRole('region',{name:'Collection receipts'});
 const errorHeading=(page:import('@playwright/test').Page)=>page.getByRole('heading',{name:/^(Collection is unavailable|The business date has changed)$/});
 const bangkokDays=(urls:URL[])=>urls.map(url=>url.searchParams.get('businessDate'));

 // R201 (owner report): a tap on the left of a charge tile opened nothing. The full-width late-charge line and the loan link's
 // box covered it. Real taps at points of the tile: the date, 2px above and below the wrapped loan name's box, the blank left of the late-charge
 // button and the amounts open the charge; only the loan name (its box, at least 44px tall) opens the loan; the late-charge button keeps its own tap.
 test('R201 a tap anywhere on a charge tile opens the charge; only the loan name opens the loan; the late-charge button keeps its tap',async({page},info)=>{
  const {install,charge}=serve();charge.loanDisplayKey='ผู้กู้ตัวอย่างชื่อยาว - Long synthetic borrower English name with a second long synthetic family name-฿12,000-07/10-2%';await install(page);
  if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});
  await page.goto(ownerBase);await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).first().click();await page.locator('.collection-tile-main').first().click();
  const tile=page.locator('.collection-charge-row').first(),late=tile.locator('.charge-late-line').getByRole('button',{name:/^Increase late charge by 50/});await expect(late).toBeVisible();
  // Points of the tile once it stops moving (the reads around it may still shift the list).
  const points=async()=>{await tile.scrollIntoViewIfNeeded();await expect.poll(async()=>{const a=await tile.boundingBox();await page.waitForTimeout(150);const b=await tile.boundingBox();return !!a&&!!b&&a.x===b.x&&a.y===b.y&&a.height===b.height}).toBe(true);return tile.evaluate(el=>{const at=(r:DOMRect,x:number,y:number)=>({x:Math.round(x-r.left),y:Math.round(y-r.top)}),box=el.getBoundingClientRect(),q=(s:string)=>el.querySelector(s)!.getBoundingClientRect();
   const range=document.createRange();range.selectNodeContents(el.querySelector('.charge-loan-text')!);const lines=[...range.getClientRects()].filter(r=>r.width>0),link=q('.charge-loan-link'),button=q('.charge-late-line button'),line=q('.charge-late-line'),steps=[...el.querySelectorAll('.charge-late-line button')].at(-1)!.getBoundingClientRect(),dateBox=q('.charge-row-left>strong'),right=q('.charge-row-right');
   return {date:at(box,dateBox.left+dateBox.width/2,dateBox.top+dateBox.height/2),/* R225 B6 (two-line rows): the late-charge steps start the second line on the left, so its blank part is after them. */lateBlank:at(box,(steps.right+Math.min(line.right,right.left))/2,button.top+button.height/2),amounts:at(box,right.left+right.width/2,right.top+right.height/2),name:at(box,lines[0].left+Math.min(20,lines[0].width/2),lines[0].top+lines[0].height/2),late:at(box,button.left+button.width/2,button.top+button.height/2),aboveName:at(box,link.left+10,link.top-2),belowName:at(box,link.left+10,link.bottom+2),lineCount:new Set(lines.map(r=>Math.round(r.bottom))).size,linkHeight:link.height,nameBox:q('.charge-loan-text')}})};
  // The name wraps on every layout; 2px above and below its box opens the charge (the target never reaches past the box).
  let p=await points();expect(p.lineCount).toBeGreaterThan(1);expect(p.linkHeight).toBeGreaterThanOrEqual(44);expect(Math.abs(p.nameBox.height-p.linkHeight)).toBeLessThan(1);
  for(const name of ['date','aboveName','belowName','lateBlank','amounts'] as const){
   await tile.click({position:p[name]});await expect(page.getByRole('button',{name:'Back to Charges'}),name).toBeVisible();
   await page.getByRole('button',{name:'Back to Charges'}).click();await expect(tile).toBeVisible();p=await points();
  }
  // The +50 Late Charge button is what the point at its centre hits (R225 B6: the inline steps are back).
  expect(await tile.evaluate((el,pt)=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.left+pt.x,r.top+pt.y)?.closest('button')?.getAttribute('aria-label')},p.late)).toMatch(/^Increase late charge by 50/);
  // The loan link keeps its name, its keyboard stop and a tap target at least 44px tall; a tap on the name opens the loan.
  const link=tile.getByRole('button',{name:charge.loanDisplayKey,exact:true});expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);await link.focus();await expect(link).toBeFocused();
  await tile.click({position:p.name});await expect(page.getByRole('button',{name:'Back to Loans'})).toBeVisible();
 });
 test('a saved answer of yesterday with a live answer of today: receipts ask for today, no upcoming read for yesterday, no error',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
  const {server,install}=serve();await page.clock.install({time:noon});await install(page);
  // First visit: the server is still on yesterday (as an old saved answer would be); wait until the charges answer is saved.
  server.day=day.yesterday;await openBorrower(page);await expect(page.locator('.collection-charge')).toHaveCount(1);
  await expect.poll(()=>page.evaluate(async()=>{const names=(await indexedDB.databases()).map(d=>d.name!).filter(n=>n.startsWith('mw-credit-dev-owner:'));for(const name of names){const db=await new Promise<IDBDatabase>((resolve,reject)=>{const q=indexedDB.open(name);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});const keys=await new Promise<IDBValidKey[]>(resolve=>{const q=db.transaction('records').objectStore('records').getAllKeys();q.onsuccess=()=>resolve(q.result)});db.close();if(keys.some(key=>String(key).startsWith('cache:')&&String(key).includes('/charges?limit=10')))return true}return false})).toBe(true);
  // Reload on the new day: the saved charges (yesterday) show first while the live charges answer (today) is held.
  await expect.poll(()=>server.upcoming.includes(day.yesterday)).toBe(true);await page.waitForTimeout(300);
  server.day=day.today;server.upcoming.length=0;server.receipts.length=0;let release:()=>void=()=>{};server.holdCharges=new Promise<void>(resolve=>{release=resolve});
  await page.reload();await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).first().click();await page.locator('.collection-tile-main').first().click();
  await expect(page.locator('.collection-charge')).toHaveCount(1);await expect(receiptsRegion(page).locator('.collection-receipt-card')).toHaveCount(1);
  expect(server.upcoming,'the saved answer of yesterday starts no upcoming read').not.toContain(day.yesterday);
  release();await expect.poll(()=>server.upcoming.includes(day.today)).toBe(true);
  expect(server.upcoming).not.toContain(day.yesterday);expect(bangkokDays(server.receipts).every(value=>value===day.today),JSON.stringify(bangkokDays(server.receipts))).toBe(true);
  await expect(errorHeading(page)).toHaveCount(0);await expect(receiptsRegion(page).getByRole('alert')).toHaveCount(0);
 });

 test('a receipts 409 business_date_changed is asked again once, silently',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
  const {server,install}=serve();await page.clock.install({time:noon});await install(page);
  server.receiptsAnswer=count=>count===1?{status:409,body:{}}:{status:200,body:{ok:true,items:[{id:'R-1',paymentDate:'2026-10-05',amount:'10',manualReceiptPresent:true,agentReceiptPresent:false,receiptAt:'2026-10-07T05:00:00Z'}],nextCursor:null}};
  await openBorrower(page);
  await expect(receiptsRegion(page).locator('.collection-receipt-card')).toHaveCount(1);
  expect(server.receipts.length,'one request, one silent retry').toBe(2);expect(bangkokDays(server.receipts)).toEqual([day.today,day.today]);expect(server.answered).toEqual(['409','200']);
  await expect(page.getByText('Receipts unavailable.')).toHaveCount(0);await expect(receiptsRegion(page).getByRole('alert')).toHaveCount(0);
 });

 test('a second 409 shows the alert; Retry receipts asks for today again and recovers',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
  const {server,install}=serve();await page.clock.install({time:noon});await install(page);
  server.receiptsAnswer=()=>({status:409,body:{}});
  await openBorrower(page);
  await expect(page.getByText('Receipts unavailable.')).toBeVisible();expect(server.receipts.length).toBe(2);
  const before=server.receipts.length;server.receiptsAnswer=()=>({status:200,body:{ok:true,items:[{id:'R-1',paymentDate:'2026-10-05',amount:'10',manualReceiptPresent:true,agentReceiptPresent:false,receiptAt:'2026-10-07T05:00:00Z'}],nextCursor:null}});
  await page.getByRole('button',{name:'Retry Receipts'}).click();
  await expect(receiptsRegion(page).locator('.collection-receipt-card')).toHaveCount(1);await expect(page.getByText('Receipts unavailable.')).toHaveCount(0);
  expect(server.receipts.length).toBe(before+1);expect(bangkokDays(server.receipts.slice(before))).toEqual([day.today]);
 });

 test('across Bangkok midnight, coming back to the app reloads the receipts quietly and the shown ones stay',async({page})=>{
  const {server,install}=serve();await page.clock.install({time:beforeMidnight});await install(page);
  await openBorrower(page);
  await expect(receiptsRegion(page).locator('.collection-receipt-card')).toHaveCount(1);expect(bangkokDays(server.receipts)).toEqual([day.today]);
  // The day turns while the app is in the background; the new day's answer is held so the intermediate state can be seen.
  let release:()=>void=()=>{};server.holdReceipts=new Promise<void>(resolve=>{release=resolve});
  await page.clock.setSystemTime(afterMidnight);
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(()=>server.receipts.length).toBe(2);expect(bangkokDays(server.receipts)).toEqual([day.today,day.next]);
  await expect(receiptsRegion(page).locator('.collection-receipt-card'),'the shown receipts stay while the new day loads').toHaveCount(1);await expect(page.getByText('Receipts unavailable.')).toHaveCount(0);
  release();await expect(receiptsRegion(page).locator('.collection-receipt-card')).toHaveCount(1);await expect(page.getByText('Receipts unavailable.')).toHaveCount(0);
  // A second return on the same day asks nothing more.
  await expect.poll(()=>server.answered.length).toBe(2);await page.waitForTimeout(300);
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await page.waitForTimeout(300);expect(server.receipts.length).toBe(2);
 });
 // R199 (owner, 3 December 2026; Echo COL-NUM-1 to 5, LT-1 to 8, COL-LT-1): Outstanding principal is the fourth number (from
 // the borrower record), and the recent payment lights sit under the numbers, oldest first. The phone keeps its own window
 // (2x2 numbers); the computer takes 1440px (four across).
 async function openR199(page:import('@playwright/test').Page,info:import('@playwright/test').TestInfo){
  if(deviceClass(info)==='computer')await page.setViewportSize({width:1440,height:900});
  await page.goto(ownerBase);await page.getByRole('button',{name:'Continue with Google'}).click();
  await page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true}).first().click();
  await page.locator('.collection-tile-main').first().click();await expect(page.locator('.collection-charge')).toHaveCount(1);
  // R225 B6 (UX-R225-B6-03): the record slides in on a phone; layouts are measured once it rests.
  await expect.poll(()=>page.evaluate(()=>!document.documentElement.hasAttribute('data-nav-motion')&&!document.querySelector('[data-nav-layer]'))).toBe(true);
 }
 const numbers=(page:import('@playwright/test').Page)=>page.locator('.collection-amounts > div');
 const lightsRegion=(page:import('@playwright/test').Page)=>page.getByRole('region',{name:'Recent Payments',exact:true});
 test('R199 R208 R211 six numbers, Outstanding principal, Closing amount today then Proposed account, and the recent payment lights oldest first with dates and a legend',async({page},info)=>{
  const {install}=serve();await page.clock.install({time:noon});await install(page);const records:string[]=[];
  const lights=[{date:'2026-10-02',status:'on_time'},{date:'2026-10-03',status:'late'},{date:'2026-10-06',status:'overdue'}];
  await page.route(commandOrigin+'/api/borrower-records/**',r=>{records.push(new URL(r.request().url()).pathname);return r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'board-1',name:'ผู้กู้ตัวอย่าง',version:'a'.repeat(64),details:{outstandingPrincipal:'12500.00',paymentLights:lights}}})}).catch(()=>{})});
  await openR199(page,info);
  // R208: a fifth number, Closing amount today, after Outstanding principal; R211: the sixth item, Proposed account
  // (Unavailable both: this record has neither field).
  await expect(numbers(page)).toHaveCount(6);
  await expect(numbers(page).locator('dt')).toHaveText(['Amount due','Collected today','Remaining to collect','Outstanding principal','Closing amount today','Proposed account']);
  await expect(numbers(page).nth(4).locator('dd')).toHaveText('Unavailable');await expect(numbers(page).nth(5).locator('dd')).toHaveText('Unavailable');
  await expect(numbers(page).nth(3).locator('dd')).toHaveText('฿12,500');expect(records.length).toBeGreaterThan(0);expect(new Set(records)).toEqual(new Set(['/api/borrower-records/board-1']));
  // Layout (R208, R211): three across above 600px (today's three, then the two balances and the proposed account), two
  // across at 600px and below (2+2+2); the numbers of a row share one bottom line, labels left aligned.
  const boxes=await numbers(page).locator('dd').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:r.x,bottom:Math.round(r.bottom)}}));
  const wide=await page.evaluate(()=>innerWidth>600);
  if(wide){expect(new Set(boxes.slice(0,3).map(box=>box.bottom)).size).toBe(1);expect(new Set(boxes.slice(3,6).map(box=>box.bottom)).size).toBe(1);expect(boxes[3].bottom).toBeGreaterThan(boxes[0].bottom);expect(Math.abs(boxes[0].x-boxes[3].x)).toBeLessThan(1);expect(Math.abs(boxes[2].x-boxes[5].x)).toBeLessThan(1)}
  else{expect(boxes[0].bottom).toBe(boxes[1].bottom);expect(boxes[2].bottom).toBe(boxes[3].bottom);expect(boxes[4].bottom).toBe(boxes[5].bottom);expect(boxes[2].bottom).toBeGreaterThan(boxes[0].bottom);expect(boxes[4].bottom).toBeGreaterThan(boxes[2].bottom);expect(Math.abs(boxes[0].x-boxes[2].x)).toBeLessThan(1);expect(Math.abs(boxes[0].x-boxes[4].x)).toBeLessThan(1);expect(Math.abs(boxes[1].x-boxes[5].x)).toBeLessThan(1)}
  // The lights: under the numbers and above the chat summary and today's charges; one per date, oldest first.
  const region=lightsRegion(page);await expect(region).toBeVisible();await expect(region.getByRole('heading',{name:'Recent Payments',level:4})).toBeVisible();
  const items=region.locator('ol.payment-lights > li');await expect(items).toHaveCount(3);
  await expect(items.locator('.payment-light')).toHaveClass([/payment-light-on-time/,/payment-light-late/,/payment-light-overdue/]);
  await expect(items.locator('.payment-light-date')).toHaveText(['02 Oct','03 Oct','06 Oct']);
  await expect(items.nth(1)).toHaveAttribute('title','03 Oct, paid late');await expect(items.nth(2).locator('.visually-hidden')).toHaveText(', overdue');
  expect(await items.locator('.payment-light').evaluateAll(nodes=>nodes.map(node=>{const s=getComputedStyle(node);return [s.width,s.height,s.backgroundColor]}))).toEqual([['24px','24px','rgb(46, 157, 103)'],['24px','24px','rgb(230, 162, 60)'],['24px','24px','rgb(229, 96, 90)']]);
  await expect(region.locator('.payment-lights-legend')).toHaveText(/On time.*Late.*Overdue/);
  const amountsBox=(await page.locator('.collection-amounts').boundingBox())!,lightsBox=(await region.boundingBox())!,charges=(await page.locator('.collection-charges-heading').boundingBox())!;
  expect(lightsBox.y).toBeGreaterThanOrEqual(amountsBox.y+amountsBox.height-1);expect(charges.y).toBeGreaterThanOrEqual(lightsBox.y+lightsBox.height-1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/r199-collection-lights/${info.project.name}-en.png`,fullPage:true});
  // Thai: the label and the short Thai month (the Thai words are unit-tested in tests/unit/payment-lights.test.mjs).
  await chooseLanguagePreservingForm(page,'ไทย');
  await expect(page.locator('.collection-amounts > div').nth(3).locator('dt')).toHaveText('เงินต้นคงค้าง');
  await expect(page.getByRole('region',{name:'การรับชำระล่าสุด',exact:true}).locator('.payment-light-date').first()).toHaveText('02 ต.ค.');
 });
 test('R199 a failed borrower record read: Outstanding principal and the lights show Unavailable; the charges and Receive still work',async({page},info)=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
  const {install}=serve();await page.clock.install({time:noon});await install(page);
  await page.route(commandOrigin+'/api/borrower-records/**',r=>r.fulfill({status:503,contentType:'application/json',headers:cors,body:JSON.stringify({ok:false,code:'source_unavailable'})}).catch(()=>{}));
  await openR199(page,info);
  await expect(numbers(page)).toHaveCount(6);await expect(numbers(page).nth(3).locator('dd')).toHaveText('Unavailable');await expect(numbers(page).nth(4).locator('dd')).toHaveText('Unavailable');await expect(numbers(page).nth(5).locator('dd')).toHaveText('Unavailable');await expect(numbers(page).nth(0).locator('dd')).toHaveText('฿20');
  const region=lightsRegion(page);await expect(region).toContainText('Unavailable');await expect(region.locator('ol.payment-lights')).toHaveCount(0);
  await expect(page.locator('.collection-charge')).toHaveCount(1);
  await page.getByRole('button',{name:'Receive Payment',exact:true}).click();
  await expect(page.getByRole('region',{name:'Selected charges payment',exact:true})).toBeVisible();
 });
 test('R199 a borrower record without lights (no eligible due date yet, or a service without the field)',async({page},info)=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
  const {install}=serve();await page.clock.install({time:noon});await install(page);let details:any={outstandingPrincipal:'0.00',paymentLights:[]};
  await page.route(commandOrigin+'/api/borrower-records/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'board-1',version:'a'.repeat(64),details}})}).catch(()=>{}));
  await openR199(page,info);
  await expect(numbers(page).nth(3).locator('dd')).toHaveText('฿0');await expect(lightsRegion(page)).toContainText('No due dates yet');await expect(lightsRegion(page).locator('.payment-lights-legend')).toHaveCount(0);
  details={outstandingPrincipal:'100.00'};await page.getByRole('button',{name:'Back to Collection',exact:true}).first().click();await page.locator('.collection-tile-main').first().click();
  await expect(numbers(page).nth(3).locator('dd')).toHaveText('฿100');await expect(lightsRegion(page)).toContainText('Unavailable');
 });
 // R206 (owner, 4 December 2026; Echo BCG-UX-1 to BCG-UX-7): the BCG category (details.bcgCategory) as a pill at the right
 // of the borrower name, on the name's line, never pushing the header wider than the screen (mobile-webkit in CI); none
 // for a record without the field. The labels are unit-tested in tests/unit/bcg-category.test.mjs.
 // R207 (owner, 4 December 2026; Echo direction A): the inline icon replaces the emoji; pill 36px tall with a 24px icon on a
 // phone, 40px with a 28px icon from 768px, and the 32px icon alone in the Collection pane at 480px and below.
 test('R206 R207 the BCG category pill (icon and label) sits on the name line at its right end, the header does not overflow; kept without the field, hidden by null',async({page},info)=>{
  const {install}=serve();await page.clock.install({time:noon});await install(page);let details:any={outstandingPrincipal:'12500.00',paymentLights:[],bcgCategory:'cash_cow'};
  await page.route(commandOrigin+'/api/borrower-records/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'board-1',version:'a'.repeat(64),details}})}).catch(()=>{}));
  await openR199(page,info);
  const badge=page.locator('.collection-context .borrower-bcg-badge');
  await expect(badge).toBeVisible();await expect(badge).toHaveText('Cash Cow');
  const icon=badge.locator('svg.bcg-icon[data-category="cash_cow"]');await expect(icon).toBeVisible();await expect(icon).toHaveAttribute('aria-hidden','true');
  const size=async(locator:import('@playwright/test').Locator)=>{const box=(await locator.boundingBox())!;return [Math.round(box.width),Math.round(box.height)]};
  await expect(page.getByRole('img',{name:'BCG category: Cash Cow',exact:true})).toBeVisible();await expect(badge).toHaveAttribute('title','BCG category: Cash Cow');
  const name=(await page.locator('.collection-context .collection-name-link').boundingBox())!,pill=(await badge.boundingBox())!,context=(await page.locator('.collection-context').boundingBox())!;
  expect(pill.x).toBeGreaterThanOrEqual(name.x+name.width-1);expect(pill.y).toBeLessThan(name.y+name.height);expect(pill.y+pill.height).toBeGreaterThan(name.y);
  expect(pill.x+pill.width).toBeLessThanOrEqual(context.x+context.width+1);expect(pill.height).toBeGreaterThanOrEqual(26);
  expect(await badge.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  // BCG-UX-8, R207: at 480px and below the pane shows the 32px icon alone, the label kept for the accessible name; wider, the
  // pill with a near-black label (36px and a 24px icon below 768px, else 40px and 28px).
  const narrow=await page.evaluate(()=>innerWidth<=480),wide=await page.evaluate(()=>innerWidth>=768);
  if(narrow){expect(await size(badge)).toEqual([32,32]);expect(await size(icon)).toEqual([32,32]);await expect(badge.locator('.bcg-badge-label')).toHaveText('Cash Cow')}
  else{expect(await size(icon)).toEqual(wide?[28,28]:[24,24]);expect((await size(badge))[1]).toBe(wide?40:36);expect(pill.width).toBeGreaterThan(60);await expect(badge.locator('.bcg-badge-label')).toHaveCSS('color','rgb(28, 28, 30)')}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/r206-collection-bcg/${info.project.name}-en.png`,fullPage:true});
  // A record answered without the field (a write response, a failed view read) keeps the known category; an explicit null
  // (outside the cohort) hides it.
  const reopen=async(next:any)=>{details=next;await page.getByRole('button',{name:'Back to Collection',exact:true}).first().click();await page.locator('.collection-tile-main').first().click();await expect(numbers(page).nth(3).locator('dd')).toHaveText(next.outstandingPrincipal==='12500.00'?'฿12,500':'฿13,000')};
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[]});await expect(badge).toHaveText('Cash Cow');await expect(badge).toHaveAttribute('title','BCG category: Cash Cow');
  await reopen({outstandingPrincipal:'12500.00',paymentLights:[],bcgCategory:null});await expect(badge).toHaveCount(0);
  // The borrower page (opened from the name): the pill on the name line, 36px with a 24px icon on a phone, 40px and 28px
  // from 768px (the label is 15px, then 17px from 768px: R225 type scale); the dog icon.
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[],bcgCategory:'dog'});await page.locator('.collection-context .collection-name-link').click();
  const page2=page.locator('.borrower-record .borrower-bcg-badge');await expect(page2).toHaveText('Dog');await expect(page2.locator('svg.bcg-icon[data-category="dog"]')).toBeVisible();
  expect((await size(page2))[1]).toBe(wide?40:36);await expect(page2.locator('.bcg-badge-label')).toHaveCSS('color','rgb(28, 28, 30)');await expect(page2.locator('.bcg-badge-label')).toHaveCSS('font-size',wide?'17px':'15px');expect(await size(page2.locator('svg.bcg-icon'))).toEqual(wide?[28,28]:[24,24]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/r206-collection-bcg/${info.project.name}-borrower.png`});
 });
 // R208 (owner, 4 December 2026; Archie, Echo): Closing amount today (details.closingAmountToday), the amount that closes all
 // the borrower's open loans today, right after Outstanding principal: ฿0 without an open loan, Unavailable for null or a
 // record never read with the field; a record answered without the field keeps the known amount (as R206); the fifth
 // number shares the second row with Outstanding principal above 600px (R211: and the third row with Proposed account at
// 600px and below).
 test('R208 Closing amount today after Outstanding principal: the amount, ฿0, Unavailable for null, kept without the field, the layout',async({page},info)=>{
  const {install}=serve();await page.clock.install({time:noon});await install(page);let details:any={outstandingPrincipal:'12500.00',paymentLights:[],closingAmountToday:'23450'};
  await page.route(commandOrigin+'/api/borrower-records/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'board-1',version:'a'.repeat(64),details}})}).catch(()=>{}));
  await openR199(page,info);
  await expect(numbers(page)).toHaveCount(6);
  await expect(numbers(page).locator('dt')).toHaveText(['Amount due','Collected today','Remaining to collect','Outstanding principal','Closing amount today','Proposed account']);
  const closing=numbers(page).nth(4).locator('dd');await expect(closing).toHaveText('฿23,450');await expect(numbers(page).nth(3).locator('dd')).toHaveText('฿12,500');
  const boxes=await numbers(page).evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right)}}));
  const list=(await page.locator('.collection-amounts').boundingBox())!;
  if(await page.evaluate(()=>innerWidth>600)){expect(boxes[3].y).toBe(boxes[4].y);expect(boxes[3].y).toBeGreaterThan(boxes[0].y);expect(boxes[4].x).toBe(boxes[1].x)}
  // R211: the sixth item (Proposed account) now shares the third row at 600px and below, at its right edge.
  else{expect(boxes[4].y).toBeGreaterThan(boxes[3].y);expect(boxes[4].x).toBe(boxes[0].x);expect(boxes[5].y).toBe(boxes[4].y);expect(Math.abs(boxes[5].right-(list.x+list.width))).toBeLessThan(2)}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/r208-collection-closing/${info.project.name}-en.png`,fullPage:true});
  const reopen=async(next:any,principal:string)=>{details=next;await page.getByRole('button',{name:'Back to Collection',exact:true}).first().click();await page.locator('.collection-tile-main').first().click();await expect(numbers(page).nth(3).locator('dd')).toHaveText(principal)};
  // Answered without the field (a write response or a failed quote read): the known amount stays.
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[]},'฿13,000');await expect(closing).toHaveText('฿23,450');
  // No open loan: ฿0 in the zero style; then an explicit null: Unavailable.
  await reopen({outstandingPrincipal:'12500.00',paymentLights:[],closingAmountToday:'0'},'฿12,500');await expect(closing).toHaveText('฿0');await expect(closing).toHaveClass(/zero-currency/);
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[],closingAmountToday:null},'฿13,000');await expect(closing).toHaveText('Unavailable');await expect(closing).toHaveClass(/collection-amount-unavailable/);
  await chooseLanguagePreservingForm(page,'ไทย');await expect(page.locator('.collection-amounts > div').nth(4).locator('dt')).toHaveText('ยอดปิดวันนี้');
 });
 // R211 (owner, 5 December 2026; Archie, Echo R211-PAY-UX-1 to 6): Proposed account (details.proposedPaymentAccount), the
 // account the daily charge generation proposed for today's transfer, the sixth item after Closing amount today: the
 // account label as plain text (normal weight, wrapping), "No proposal today" in grey for null, Unavailable for a record
 // never read with the field; a record answered without the field keeps the known value (as R208); 3+3 above 600px and
 // 2+2+2 at 600px and below.
 test('R211 Proposed account after Closing amount today: the label, No proposal today, Unavailable, kept without the field, the layout',async({page},info)=>{
  const {install}=serve();await page.clock.install({time:noon});await install(page);
  const account={bank:'TTB',accountId:'CA-TTB',label:'Synthetic Lisa TTB'};
  let details:any={outstandingPrincipal:'12500.00',paymentLights:[],closingAmountToday:'23450',proposedPaymentAccount:account};
  await page.route(commandOrigin+'/api/borrower-records/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,item:{id:'board-1',version:'a'.repeat(64),details}})}).catch(()=>{}));
  await openR199(page,info);
  await expect(numbers(page)).toHaveCount(6);
  await expect(numbers(page).nth(5).locator('dt')).toHaveText('Proposed account');
  const proposed=numbers(page).nth(5).locator('dd');await expect(proposed).toHaveText('Synthetic Lisa TTB');
  await expect(numbers(page).nth(4).locator('dd')).toHaveText('฿23,450');
  // A text value: normal weight, no tabular figures, wrapping allowed (R211-PAY-UX-3).
  expect(await proposed.evaluate(node=>{const s=getComputedStyle(node);return [s.fontWeight,s.fontVariantNumeric,s.whiteSpace]})).toEqual(['400','normal','normal']);
  const boxes=await numbers(page).evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right)}}));
  const list=(await page.locator('.collection-amounts').boundingBox())!;
  if(await page.evaluate(()=>innerWidth>600)){expect(boxes[5].y).toBe(boxes[3].y);expect(boxes[5].x).toBe(boxes[2].x);expect(boxes[3].y).toBeGreaterThan(boxes[0].y)}
  else{expect(boxes[5].y).toBe(boxes[4].y);expect(boxes[5].y).toBeGreaterThan(boxes[3].y);expect(boxes[5].x).toBe(boxes[1].x);expect(Math.abs(boxes[5].right-(list.x+list.width))).toBeLessThan(2)}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/r211-collection-proposed/${info.project.name}-en.png`,fullPage:true});
  const reopen=async(next:any,principal:string)=>{details=next;await page.getByRole('button',{name:'Back to Collection',exact:true}).first().click();await page.locator('.collection-tile-main').first().click();await expect(numbers(page).nth(3).locator('dd')).toHaveText(principal)};
  // Answered without the field (a write response or a failed proposal read): the known account stays.
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[],closingAmountToday:'23450'},'฿13,000');await expect(proposed).toHaveText('Synthetic Lisa TTB');
  // A long label wraps inside its cell; the page never scrolls sideways.
  await reopen({outstandingPrincipal:'12500.00',paymentLights:[],closingAmountToday:'23450',proposedPaymentAccount:{bank:'SCB',accountId:'CA-SCB',label:'Synthetic Dad SCB savings account for the daily transfers'}},'฿12,500');
  await expect(proposed).toHaveText('Synthetic Dad SCB savings account for the daily transfers');
  expect(await proposed.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  // An explicit null: no proposal today, in grey (R211-PAY-UX-4).
  await reopen({outstandingPrincipal:'13000.00',paymentLights:[],closingAmountToday:'23450',proposedPaymentAccount:null},'฿13,000');
  await expect(proposed).toHaveText('No proposal today');await expect(proposed).toHaveClass(/collection-proposal-none/);await expect(proposed).toHaveCSS('color','rgb(95, 95, 100)');
  await page.screenshot({path:`test-results/r211-collection-proposed/${info.project.name}-none.png`,fullPage:true});
  // Thai is not asserted here; Echo checked both Thai strings on desktop.
 });
});
// R182 (COL-OVD-01, COL-TOP-01): the overdue tile text and the active Collection tab going to the top of the board.
const r182Row=(id:string,name:string,status:string,extra:Record<string,unknown>={})=>({id,displayName:name,status,overdueDays:status.endsWith('overdue')?3:null,amountDue:'13.75',amountCollected:'3.25',amountRemaining:'10.50',prepaidToday:'0',prepaidOnly:false,...extra});
async function r182Shell(page:import('@playwright/test').Page,board:(u:URL)=>unknown,detail?:(u:URL)=>unknown){
 const envelope={ok:true,source:'dev',businessDate:'2026-10-07',timezone:'Asia/Bangkok',asOf:'2026-10-07T05:00:00Z'};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const u=new URL(r.request().url());
  const body=u.pathname==='/api/collection'?{...envelope,...(board(u) as object)}:u.pathname.endsWith('/charges')&&detail?{...envelope,...(detail(u) as object)}:{...envelope,horizonEnd:'2027-01-07',reviewRequired:false,items:[]};
  await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)}).catch(()=>{})});
 await page.goto(base);await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).click();
}
// R208: without command access the pane keeps today's three numbers (no Outstanding principal, no Closing amount today;
// R211: no Proposed account) and reads no borrower record.
test('R208 R211 without command access: three numbers, no Closing amount today nor Proposed account, no borrower record read',async({page},info)=>{
 if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});const records:string[]=[];
 page.on('request',request=>{if(request.url().includes('/api/borrower-records/'))records.push(request.url())});
 const row=r182Row('r208-1','Synthetic R208','partially_paid');
 await r182Shell(page,()=>({items:[row],nextCursor:null}),()=>({borrower:row,items:[{id:'r208-charge',loanId:'r208-loan',loanDisplayKey:'Synthetic loan',chargeDate:'2026-10-07',paymentStatus:'รอชำระ',paymentDate:null,amountRemaining:'10.50',totalPaid:'0',receivedToday:'0'}],nextCursor:null}));
 await page.locator('.collection-tile-main').first().click();await expect(page.locator('.collection-charge')).toHaveCount(1);
 await expect(page.locator('.collection-amounts > div dt')).toHaveText(['Amount due','Collected today','Remaining to collect']);
 await expect(page.getByText('Closing amount today',{exact:true})).toHaveCount(0);await expect(page.getByText('Proposed account',{exact:true})).toHaveCount(0);expect(records).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('R190 the Overdue and Long overdue tile text: status, days late, and when the borrower last paid; a missing value drops only its part',async({page},info)=>{
 if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});
 const items=[r182Row('o-12','Late one paid twelve','overdue',{overdueDays:1,sinceLastPaymentDays:12,neverPaid:false}),r182Row('o-yesterday','Late twenty paid yesterday','overdue',{overdueDays:20,sinceLastPaymentDays:1,neverPaid:false}),
  r182Row('o-today','Late three paid today','overdue',{overdueDays:3,sinceLastPaymentDays:0,neverPaid:false}),r182Row('o-never','Never paid','overdue',{overdueDays:6,sinceLastPaymentDays:8,neverPaid:true}),
  r182Row('o-null','No usable count','overdue',{overdueDays:4,sinceLastPaymentDays:null,neverPaid:null}),r182Row('o-old','Older payload','overdue'),
  r182Row('o-nolate','No usable late days','overdue',{overdueDays:null,sinceLastPaymentDays:5,neverPaid:false}),
  r182Row('l-ten','Long ten','long_overdue',{overdueDays:9,sinceLastPaymentDays:10,neverPaid:false}),r182Row('l-never','Long never paid','long_overdue',{overdueDays:12,sinceLastPaymentDays:14,neverPaid:true}),
  r182Row('l-old','Long older payload','long_overdue',{overdueDays:12})];
 await r182Shell(page,()=>({items,nextCursor:null}));
 const status=page.locator('.collection-compact-tile .collection-tile-status');await expect(status).toHaveCount(10);
 await expect(status).toHaveText(['Overdue · 1 day late · paid 12 days ago','Overdue · 20 days late · paid yesterday','Overdue · 3 days late · paid today','Overdue · 6 days late · never paid','Overdue · 4 days late','Overdue · 3 days late','Overdue · paid 5 days ago',
  'Long overdue · 9 days late · paid 10d ago','Long overdue · 12 days late · never paid','Long overdue · 12 days late']);
 // Each part is its own span; a missing count or late value leaves out only its own part.
 await expect(status.nth(0).locator('.collection-tile-status-part')).toHaveText(['Overdue','1 day late','paid 12 days ago']);await expect(status.nth(4).locator('.collection-tile-status-part')).toHaveText(['Overdue','4 days late']);await expect(status.nth(9).locator('.collection-tile-status-part')).toHaveText(['Long overdue','12 days late']);
 // No sideways page scroll at 320px.
 await page.setViewportSize({width:320,height:700});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await chooseLanguagePreservingForm(page,'ไทย');
 await expect(status).toHaveText(['เกินกำหนด · ช้า 1 วัน · ชำระล่าสุด 12 วันก่อน','เกินกำหนด · ช้า 20 วัน · ชำระล่าสุดเมื่อวาน','เกินกำหนด · ช้า 3 วัน · ชำระล่าสุดวันนี้','เกินกำหนด · ช้า 6 วัน · ยังไม่เคยชำระ','เกินกำหนด · ช้า 4 วัน','เกินกำหนด · ช้า 3 วัน','เกินกำหนด · ชำระล่าสุด 5 วันก่อน',
  'เกินกำหนดนาน · ช้า 9 วัน · ชำระ 10 วันก่อน','เกินกำหนดนาน · ช้า 12 วัน · ยังไม่เคยชำระ','เกินกำหนดนาน · ช้า 12 วัน']);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
// R190: the longest English and Thai tile at 320px. A line break may fall only at a separator: every part is one unbroken line
// (white-space:nowrap, one client rect), the text wraps onto a second line between parts, nothing is clipped, and the page does not
// scroll sideways. Written for the iPhone WebKit project (mobile-webkit, CI), where line breaking differs most; it holds on every project.
test('R190 the longest tile text wraps only between parts at 320px, in English and Thai',async({page})=>{
 const items=[r182Row('long-overdue-en','Longest overdue','overdue',{overdueDays:365,sinceLastPaymentDays:365,neverPaid:false}),r182Row('long-long-en','Longest long overdue','long_overdue',{overdueDays:365,sinceLastPaymentDays:365,neverPaid:false})];
 await page.setViewportSize({width:320,height:700});
 await r182Shell(page,()=>({items,nextCursor:null}));
 const status=page.locator('.collection-compact-tile .collection-tile-status');await expect(status).toHaveCount(2);
 const measure=(index:number)=>status.nth(index).evaluate(e=>{const parts=[...e.querySelectorAll<HTMLElement>('.collection-tile-status-part')],box=e.getBoundingClientRect();
  return {count:parts.length,nowrap:parts.every(part=>getComputedStyle(part).whiteSpace==='nowrap'),oneLine:parts.every(part=>part.getClientRects().length===1),inside:parts.every(part=>part.getBoundingClientRect().right<=box.right+1),
   lines:new Set(parts.map(part=>Math.round(part.getBoundingClientRect().top))).size,pageFits:document.documentElement.scrollWidth<=innerWidth}});
 // A rendered line never starts with the separator dot: the dot sits on the same line as the text before it (COL-LATE-03).
 const dotsStartNoLine=(index:number)=>status.nth(index).evaluate(e=>{const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);const marks:{ch:string;top:number|null}[]=[];
  for(let node=walker.nextNode() as Text|null;node;node=walker.nextNode() as Text|null)for(let i=0;i<node.data.length;i++){const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);const rect=range.getClientRects()[0];marks.push({ch:node.data[i],top:rect?Math.round(rect.top):null})}
  const bad:number[]=[];let previous:number|null=null;marks.forEach((mark,i)=>{if(mark.ch==='·'&&mark.top!==null&&previous!==null&&Math.abs(mark.top-previous)>2)bad.push(i);if(mark.top!==null&&mark.ch.trim()!=='')previous=mark.top});
  return {dots:marks.filter(mark=>mark.ch==='·').length,bad}});
 const english=await Promise.all([measure(0),measure(1)]);
 await expect(status).toHaveText(['Overdue · 365 days late · paid 365 days ago','Long overdue · 365 days late · paid 365d ago']);
 await chooseLanguagePreservingForm(page,'ไทย');
 await expect(status).toHaveText(['เกินกำหนด · ช้า 365 วัน · ชำระล่าสุด 365 วันก่อน','เกินกำหนดนาน · ช้า 365 วัน · ชำระ 365 วันก่อน']);
 const thai=await Promise.all([measure(0),measure(1)]);
 for(const index of [0,1])expect(await dotsStartNoLine(index)).toEqual({dots:2,bad:[]});
 for(const result of [...english,...thai])expect(result).toMatchObject({count:3,nowrap:true,oneLine:true,inside:true,pageFits:true});
 // The text really wraps at this width (otherwise the check above proves nothing), and only between parts.
 for(const result of [english[0],thai[0]])expect(result.lines).toBeGreaterThan(1);
});
test('R182 tapping the active Collection tab goes to the top: page 1 again from a later page with the search kept, a scroll only on page 1, and out of an open borrower on the stacked layout',async({page},info)=>{
 if(info.project.name.startsWith('desktop'))await page.setViewportSize({width:1440,height:900});
 const requests:URLSearchParams[]=[],charges:string[]=[];
 const all=Array.from({length:130},(_,i)=>r182Row('top-'+i,'Board '+String(i).padStart(3,'0'),'not_paid'));
 await r182Shell(page,u=>{requests.push(u.searchParams);const second=u.searchParams.get('cursor')==='board-2';return {items:second?all.slice(100):all.slice(0,100),nextCursor:second?null:'board-2'}},
  u=>{charges.push(u.pathname);return {borrower:all[40],items:[{id:'top-charge',loanId:'top-loan',loanDisplayKey:'Synthetic loan',chargeDate:'2026-10-07',paymentStatus:'รอชำระ',paymentDate:null,amountRemaining:'10.50',totalPaid:'0',receivedToday:'0'}],nextCursor:null}});
 const tile='.collection-compact-tile',count=page.locator('.collection-workspace .list-count'),tab=page.getByRole('button',{name:'Collection',exact:true}).filter({visible:true});
 const position=()=>page.evaluate(()=>[Math.round(scrollY),Math.round(document.querySelector('.collection-workspace .list-panel')!.scrollTop)]);
 const scrollDown=async()=>{await page.evaluate(()=>{const panel=document.querySelector('.collection-workspace .list-panel')!;panel.scrollTop=panel.scrollHeight;scrollTo(0,document.documentElement.scrollHeight)});expect((await position()).some(value=>value>200)).toBe(true)};
 await expect(page.locator(tile)).toHaveCount(100);
 // A search, then page 2, scrolled down.
 await page.getByRole('button',{name:'Search Borrowers',exact:true}).click();await page.getByRole('searchbox',{name:'Search Thai or English name',exact:true}).fill('Board');await page.getByRole('searchbox').press('Enter');
 await expect.poll(()=>requests.at(-1)!.get('q')).toBe('Board');await page.getByRole('button',{name:'Cancel Search',exact:true}).click();
 const next=page.getByRole('button',{name:'Next Borrowers Page',exact:true});await next.scrollIntoViewIfNeeded();await next.click();await expect(count).toHaveText('Borrowers 101–130');
 await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
 // The tab on a later page: page 1 again, search kept, at the top; focus stays on the tab.
 await tab.click();await expect(count).toHaveText('Borrowers 1–100');expect([requests.at(-1)!.get('q'),requests.at(-1)!.has('cursor')]).toEqual(['Board',false]);
 await expect.poll(position).toEqual([0,0]);await expect(tab).toBeFocused();
 // Let the page-1 reload settle before scrolling: its own scroll to the top runs one animation frame after the rows render, so
 // wait for the rows, two frames and the top position (no fixed sleep); a scroll made inside that frame would be reset.
 await expect(page.locator(tile)).toHaveCount(100);await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));await expect.poll(position).toEqual([0,0]);
 // The tab on page 1: a scroll to the top only, no read.
 await scrollDown();const reads=requests.length;await tab.click();await expect.poll(position).toEqual([0,0]);expect(requests.length).toBe(reads);await expect(page.locator(tile)).toHaveCount(100);
 // An open borrower: the stacked layout returns to the board at the top; wider layouts keep the selection and scroll the list.
 await page.locator(tile).nth(40).scrollIntoViewIfNeeded();await page.locator('.collection-tile-main').nth(40).click();await expect(page.locator('.collection-charge')).toHaveCount(1);expect(charges.length).toBeGreaterThan(0);
 const before=requests.length;
 if(stacked(page)){await expect(page.locator(tile).first()).toBeHidden();await tab.click();await expect(page.locator(tile+'.selected')).toHaveCount(0);await expect(page.locator(tile).first()).toBeVisible();await expect(page.locator('.collection-charge')).toHaveCount(0)}
 else{await scrollDown();await tab.click();await expect(page.locator(tile+'.selected')).toHaveCount(1);await expect(page.locator('.collection-charge')).toHaveCount(1)}
 await expect.poll(position).toEqual([0,0]);expect(requests.length).toBe(before);
});
