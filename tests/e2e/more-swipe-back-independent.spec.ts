import {test,expect,touchSession,stacked,touchDevice,type Page} from './fixtures/test';
import {chooseLanguage} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
// R225 B5 owner feedback (Chase's diagnosis): a page opened from More (a More destination or a Management section) returns to
// More with the app's own back swipe, at the Safari edge and mid-screen, as "Back to More" does. The swipe-back scope keeps one
// More stack while the view changes inside it (live-main.tsx), so the frames are kept; a bottom tab switch is a new scope and
// never creates a swipe-back. Real touch on the touch projects (WebKit: synthetic touch records, tests/e2e/fixtures/test.ts).
const BD='2026-11-05',ASOF='2026-11-05T05:00:00Z';
const auth=`let listener;const user={uid:'more-swipe-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('more-swipe-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('more-swipe-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('more-swipe-owner');listener(null)};`;
async function signIn(page:Page,base:string){
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));
 await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 const envelope={ok:true,source:'dev',businessDate:BD,timezone:'Asia/Bangkok',asOf:ASOF,horizonEnd:'2027-02-05',reviewRequired:false};
 const json=(r:import('@playwright/test').Route,body:unknown)=>r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)}).catch(()=>{});
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>json(r,{...envelope,items:[],nextCursor:null}));
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>{const path=new URL(r.request().url()).pathname,method=r.request().method();
  return json(r,path==='/api/preferences'?{ok:true,item:{id:'R-partner',version:'b'.repeat(64),language:null,statementAccountId:'A-cash',statementDate:null},accounts:[{id:'A-cash',label:'Business Cash'}],dates:[BD]}
   :path==='/api/cash-statements'?{summary:{openingBalance:'20000',moneyIn:'5000',moneyOut:'1000',netMovement:'4000',closingBalance:'24000',transactionCount:2},items:[{id:'C-1',date:BD,timestamp:BD+' 10:00:00',transactionType:'Payment Details',amount:'5000',balanceAfter:'25000',paymentId:'P-1',borrowerLabel:'Somchai'},{id:'C-2',date:BD,timestamp:BD+' 11:00:00',transactionType:'Expense',amount:'-1000',balanceAfter:'24000',counterpartyText:'Office supplies'}],nextCursor:null}
   :path==='/api/expense-options'?{ok:true,businessDate:BD,categories:[],accounts:[]}
   :path==='/api/cash-overview'?{dashboard:{},balances:[],accounts:[]}
   :path==='/api/dashboard'?{collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]}
   :path.startsWith('/api/operations/')&&method==='GET'?{ok:true,kind:'unresolved',safeToUseNewRequestId:false}
   :{ok:true,items:[],nextCursor:null})});
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
}
// /api/preferences carries the active cash accounts and the statement dates (services/business/preferences.mjs) and
// /api/cash-overview its dashboard object; Cash reads both (a fixture without them crashes Cash, the real services send them).
/** A rightward swipe from x (the Safari edge at 12, or mid-screen), the way a finger moves. */
async function swipe(page:Page,x:number,at?:number){
 // On the page's own content (a short synthetic page leaves the lower half outside the workspace).
 const main=(await page.locator('main[data-workspace]').boundingBox())!,session=await touchSession(page),y=at??Math.round(main.y+Math.min(main.height/2,120)),w=page.viewportSize()!.width;
 // The page push is a 420 ms view transition (data-nav-motion on <html> until it finishes). While it runs, Chromium hit-tests
 // touches to the transition overlay (the root), not the app, so a swipe begun then is not the app's: wait for it to end.
 await expect(page.locator('html')).not.toHaveAttribute('data-nav-motion',/./);
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
 for(let i=1;i<=6;i++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+w*.6*i/6,y}]});
 await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 await expect(page.locator('[data-back-transition]')).toHaveCount(0);await session.detach();
}
/** R225 B6: what the back swipe draws. The layer behind (the screen it returns to) and the last position of the moving layer:
 *  a committed swipe ends off-screen to the right, a cancelled one springs back to 0. */
async function recordLayers(page:Page){await page.evaluate(()=>{const w=window as any;w.__moves=[];w.__behind=null;for(const o of (w.__observers??[]) as MutationObserver[])o.disconnect();
 const moves=new MutationObserver(records=>{for(const r of records){const n=r.target as HTMLElement;if(n.dataset?.backLayer==='current')w.__moves.push(n.style.transform)}});moves.observe(document.body,{subtree:true,attributes:true,attributeFilter:['style']});
 const behind=new MutationObserver(()=>{const layer=document.querySelector('[data-back-layer="previous"]');if(layer&&w.__behind===null)w.__behind={managementList:!!layer.querySelector('.more-group-list'),moreRoot:!!layer.querySelector('.live-more-nav:not(.more-group-list)'),section:!!layer.querySelector('main[data-workspace="management"]')}});behind.observe(document.body,{childList:true});w.__observers=[moves,behind]})}
const layers=(page:Page)=>page.evaluate(()=>{const w=window as any;return {behind:w.__behind,last:w.__moves.at(-1) as string|undefined}});
const bar=(page:Page)=>page.locator('nav.live-bottom-nav'),more=(page:Page)=>page.locator('section.more-view'),moreRow=(page:Page,name:string)=>more(page).locator('.live-more-nav').getByRole('button',{name,exact:true});
async function openMore(page:Page){await bar(page).getByRole('button',{name:/^More(,|$)/}).click();await expect(more(page)).toBeVisible()}

test.describe('the back swipe on pages opened from More',()=>{
 let server:ChildProcess,base:string;
 test.beforeAll(async({},info)=>{const port=9900+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/more-swipe-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:30000}).toBe(200)});
 test.afterAll(()=>server?.kill());test.setTimeout(90000);test.use({actionTimeout:8000});
 test.beforeEach(async({page},info)=>{test.skip(!touchDevice(info)||!stacked(page),'the tab bar and More are the touch layouts up to 1050 px');await signIn(page,base);await expect(bar(page)).toBeVisible()});

 test('a More destination returns to More with the swipe, from the edge and from mid-screen',async({page})=>{
  for(const [name,workspace,x] of [['Expenses','expenses',12],['Cash Dashboard','cash',Math.round(page.viewportSize()!.width/2)]] as const){
   await openMore(page);await moreRow(page,name).click();await expect(page.locator(`main[data-workspace="${workspace}"]`)).toBeVisible();
   await expect(page.getByRole('button',{name:'Back to More',exact:true})).toBeVisible();await page.waitForTimeout(300);
   await swipe(page,x);await expect(more(page)).toBeVisible();await expect(page.getByRole('button',{name:'Back to More',exact:true})).toHaveCount(0);
  }
 });

 test('a Management section listed in More returns to More with the swipe, More drawn behind it',async({page})=>{
  // R225 B9 (owner): the sections are More rows of their own (no Management drill-in), so a section is one step from More.
  // R225 B10a: in the Cash group.
  await openMore(page);const sections=more(page).getByRole('navigation',{name:'Cash',exact:true}).getByRole('button',{name:'Cash Accounts',exact:true});
  await sections.first().click();await expect(page.locator('main[data-workspace="management"]')).toBeVisible();await page.waitForTimeout(300);
  await expect(page.getByRole('button',{name:'Back to More',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Back to Management',exact:true})).toHaveCount(0);
  await recordLayers(page);await swipe(page,12);await expect(more(page)).toBeVisible();await expect(sections.first()).toBeVisible();
  const drawn=await layers(page);expect(drawn.behind).toEqual({managementList:true,moreRoot:true,section:false});expect(drawn.last).toMatch(/^translate3d\([1-9]/);
  await expect(page.getByRole('button',{name:'Back to More',exact:true})).toHaveCount(0);
 });

 test('a bottom tab switch never creates a swipe-back: the swipe on the new tab stays there',async({page})=>{
  await bar(page).getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('main[data-workspace="collection"]')).toBeVisible();
  await bar(page).getByRole('button',{name:'Borrowers',exact:true}).click();await expect(page.locator('main[data-workspace="borrowers"]')).toBeVisible();await page.waitForTimeout(300);
  await swipe(page,12);await page.waitForTimeout(400);await expect(page.locator('main[data-workspace="borrowers"]')).toBeVisible();
  // From a More destination to a tab: the tab is a new scope, so the swipe does not return to the More page.
  await openMore(page);await moreRow(page,'Expenses').click();await expect(page.locator('main[data-workspace="expenses"]')).toBeVisible();
  await bar(page).getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('main[data-workspace="collection"]')).toBeVisible();await page.waitForTimeout(300);
  await swipe(page,Math.round(page.viewportSize()!.width/2));await page.waitForTimeout(400);
  await expect(page.locator('main[data-workspace="collection"]')).toBeVisible();await expect(more(page)).toHaveCount(0);
 });
 // R225 B9 (owner, iPhone): on Cash a swipe begun mid-screen dragged the cards sideways instead of going back. On phones the
 // page itself (.borrower-record, overflow-y auto, so overflow-x computes to auto) and any table scroller are horizontal
 // scrollers once their content is a few pixels wider, and the swipe refused every touch inside one. A scroller now holds the
 // swipe only while it is scrolled away from its left edge (scrollLeft > 1): at the left edge a rightward drag cannot scroll it.
 async function openCash(page:Page){
  await openMore(page);await moreRow(page,'Cash Dashboard').click();await expect(page.locator('main[data-workspace="cash"] .cash-transactions .cash-row-transaction').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Back to More',exact:true})).toBeVisible();await page.waitForTimeout(300);
 }
 // Content a little wider than the page, as a long unbroken value does: the Cash page becomes a horizontal scroller.
 const widen=(page:Page)=>page.locator('section.cash-workspace').evaluate(node=>{const extra=document.createElement('div');extra.dataset.testWide='';extra.style.cssText='width:calc(100% + 40px);height:1px';node.append(extra);return node.scrollWidth>node.clientWidth+1&&getComputedStyle(node).overflowX});
 const cardY=async(page:Page)=>{const box=(await page.locator('.cash-statement-paper').filter({hasText:'Daily Summary'}).boundingBox())!;return Math.round(box.y+Math.min(box.height/2,80))};
 test('Cash: a mid-screen swipe on the cards goes back while the page scroller is at its left edge',async({page})=>{
  await page.setViewportSize({width:390,height:844});await openCash(page);
  expect(await widen(page)).toBe('auto');expect(await page.locator('section.cash-workspace').evaluate(node=>node.scrollLeft)).toBe(0);
  await swipe(page,Math.round(page.viewportSize()!.width/2),await cardY(page));await expect(more(page)).toBeVisible();
  await expect(page.getByRole('button',{name:'Back to More',exact:true})).toHaveCount(0);
 });
 test('Cash: with the page or the table scrolled right the swipe stays on Cash (it scrolls); the edge swipe is unchanged',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});await openCash(page);const cash=page.locator('section.cash-workspace'),mid=Math.round(page.viewportSize()!.width/2);
  // The page scroller, scrolled right.
  expect(await widen(page)).toBe('auto');await cash.evaluate(node=>{node.scrollLeft=30});expect(await cash.evaluate(node=>node.scrollLeft)).toBeGreaterThan(1);
  await swipe(page,mid,await cardY(page));await page.waitForTimeout(400);
  await expect(page.locator('main[data-workspace="cash"]')).toBeVisible();await expect(more(page)).toHaveCount(0);
  // Chromium's touch scrolls the element natively (WebKit's synthetic touch records do not scroll): the drag moved it left.
  if(!/webkit/.test(info.project.name))expect(await cash.evaluate(node=>node.scrollLeft)).toBeLessThan(30);
  await cash.evaluate(node=>{node.querySelector('[data-test-wide]')?.remove();node.scrollLeft=0});
  // A table scroller (as on wider layouts), scrolled right: the swipe on the table stays too.
  const table=page.locator('.cash-transactions .cash-table-scroll');
  await table.evaluate(node=>{node.style.overflowX='auto';const inner=node.querySelector('table')!;inner.style.minWidth='900px';inner.style.display='table';node.scrollLeft=120});
  expect(await table.evaluate(node=>node.scrollLeft)).toBeGreaterThan(1);
  await page.evaluate(()=>window.scrollTo(0,0));const rowBox=(await table.locator('.cash-row-transaction').first().boundingBox())!;
  await page.evaluate(y=>window.scrollBy(0,y-300),rowBox.y);await page.waitForTimeout(200);
  const y=Math.round((await table.locator('.cash-row-transaction').first().boundingBox())!.y+4);
  await swipe(page,mid,y);await page.waitForTimeout(400);await expect(page.locator('main[data-workspace="cash"]')).toBeVisible();await expect(more(page)).toHaveCount(0);
  // The edge swipe (x 12) is unchanged: it goes back.
  await page.evaluate(()=>window.scrollTo(0,0));await swipe(page,12);await expect(more(page)).toBeVisible();
 });
});
