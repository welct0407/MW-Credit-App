// R225 B1 (UX-APPLE-A11Y-01, A11Y-04, FEEDBACK-01): the in-app Text Size reaches every text through the type tokens and
// is kept per device before the first render; the Collection list shows placeholder rows, not its empty sentence, until the
// board's first answer; a failed first Borrowers read with nothing saved shows its own
// failure state inside the shell (UX-R225-B1-02); and a Cash holder toggle has a name even without a label. Synthetic data, mocked sign-in and APIs.
import {test,expect,deviceClass} from './fixtures/test';
import {spawn,type ChildProcess} from 'node:child_process';
let server:ChildProcess;let base:string;let serverLog='';
test.beforeAll(async({},info)=>{
 const port=8800+info.workerIndex;base=`http://127.0.0.1:${port}`;
 server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-${port}-${Date.now()}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app'},stdio:'pipe'});
 server.stdout?.on('data',data=>{serverLog+=String(data)});server.stderr?.on('data',data=>{serverLog+=String(data)});
 await expect.poll(async()=>{try{return (await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200);
});
test.afterAll(()=>server?.kill());test.afterEach(async({},info)=>{if(info.status!==info.expectedStatus)console.log(serverLog)});
const authMock=`let listener;export const browserLocalPersistence='local';export const inMemoryPersistence='memory';export const browserPopupRedirectResolver={};export function initializeAuth(a,o){if(o.persistence!=='local')throw Error('persistence');return {}};export function getAuth(){return {}};export async function setPersistence(a,p){if(p!=='local')throw Error('persistence');}export function onAuthStateChanged(a,fn){listener=fn;fn(null);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener({uid:'synthetic-owner',getIdToken:async()=>'synthetic-bearer'})};export async function signOut(){listener(null)};`;
const envelope={ok:true,source:'dev',businessDate:'2026-10-07',timezone:'Asia/Bangkok',asOf:'2026-10-07T05:00:00Z'};
const row={id:'synthetic-board-1',displayName:'ผู้กู้ตัวอย่างชื่อยาวมาก - Synthetic borrower with a long English name',status:'not_paid',overdueDays:null,amountDue:'1234567',amountCollected:'0',amountRemaining:'1234567',groupRemaining:'1234567',groupCollected:'0'};
async function mock(page:any,board:()=>Promise<any[]>,borrowersStatus:()=>number=()=>200,borrowerItems:any[]=[]){
 await page.route('**/deps/firebase_app.js*',(r:any)=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));
 await page.route('**/deps/firebase_auth.js*',(r:any)=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async(r:any)=>{const path=new URL(r.request().url()).pathname;if(path==='/api/borrowers'&&borrowersStatus()!==200)return r.fulfill({status:borrowersStatus(),contentType:'application/json',headers:{'access-control-allow-origin':'*','x-request-id':'synthetic-borrowers-failure'},body:JSON.stringify({ok:false,error:'unavailable'})});const items=path==='/api/collection'?await board():path==='/api/borrowers'?borrowerItems:[];await r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({...envelope,items,nextCursor:null})})});
}
const signIn=async(page:any)=>{await page.getByRole('button',{name:'Continue with Google'}).click();await page.getByRole('button',{name:'Collection',exact:true}).click()};

test('Text Size: Largest applies at once, is kept for the next start and grows Collection rows without overflow at 440 px',async({page},info)=>{
 test.skip(deviceClass(info)!=='phone','phone layout: the 440 px iPhone width');
 await page.setViewportSize({width:440,height:956});
 await mock(page,async()=>[row]);
 await page.goto(base);await expect(page.getByRole('heading',{name:'Sign in to continue',exact:true})).toBeVisible();
 const bodySize=()=>page.evaluate(()=>Number.parseFloat(getComputedStyle(document.body).fontSize));
 const before=await bodySize();
 await page.locator('.access-blocked').getByRole('button',{name:'About',exact:true}).click();
 const sizes=page.getByRole('group',{name:'Text Size',exact:true});await expect(sizes.getByRole('radio',{name:'Default'})).toBeChecked();
 await sizes.getByRole('radio',{name:'Largest'}).check();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.style.getPropertyValue('--text-scale'))).toBe('1.5');
 expect(await bodySize()).toBeCloseTo(before*1.5,1);
 expect(await page.evaluate(()=>localStorage.getItem('mw-credit:text-size'))).toBe('largest');
 // The next start paints the stored size before the first render.
 await page.reload();expect(await page.evaluate(()=>document.documentElement.getAttribute('data-text-size'))).toBe('largest');
 await signIn(page);const tile=page.locator('.collection-compact-tile');await expect(tile).toHaveCount(1);
 const measure=()=>page.evaluate(()=>{const size=(selector:string)=>Number.parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);return {label:size('.collection-tile-main strong'),value:size('.collection-tile-right strong'),page:document.documentElement.scrollWidth-innerWidth,tile:(()=>{const t=document.querySelector('.collection-compact-tile')!;return t.scrollWidth-t.clientWidth})()}});
 const largest=await measure();
 await page.evaluate(()=>document.documentElement.style.removeProperty('--text-scale'));const normal=await measure();
 expect(largest.label/normal.label).toBeCloseTo(1.5,1);expect(largest.value/normal.value).toBeCloseTo(1.5,1);
 expect(largest.page,'no horizontal page overflow').toBeLessThanOrEqual(0);expect(largest.tile,'no horizontal row overflow').toBeLessThanOrEqual(0);
});

test('Collection: placeholder rows, not the empty sentence, until the board answers',async({page})=>{
 let release:(()=>void)|undefined;
 await mock(page,()=>new Promise<any[]>(done=>{release=()=>done([])}));
 await page.goto(base);await signIn(page);
 await expect.poll(()=>!!release).toBe(true);
 const list=page.getByRole('region',{name:'Collection borrower list',exact:true});
 await expect(list.locator('.list-placeholder-row').first()).toBeVisible();
 await expect(page.getByText('No borrowers in Collection today.',{exact:true})).toHaveCount(0);
 release!();
 await expect(page.getByText('No borrowers in Collection today.',{exact:true})).toBeVisible();
 await expect(list.locator('.list-placeholder')).toHaveCount(0);
});

test('Borrowers: a failed first read with nothing saved keeps the shell and offers Try Again',async({page})=>{
 let borrowers=200;
 const borrower={id:'synthetic-borrower-1',borrowerDisplayName:'Synthetic borrower for the failure state',hasActiveLoan:true,principalOutstanding:'1000',interestEarned:'0'};
 await mock(page,async()=>[row],()=>borrowers,[borrower]);
 await page.goto(base);await signIn(page);
 await expect(page.locator('.collection-compact-tile')).toHaveCount(1);
 borrowers=500;
 const tab=page.getByRole('button',{name:'Borrowers',exact:true}).filter({visible:true});await tab.click();
 const failure=page.getByRole('alert').filter({hasText:'Couldn’t load borrowers'});
 await expect(failure).toBeVisible();await expect(failure).toContainText('Check the connection and try again.');
 // The shell stays: the tab bar is still there, and no whole-screen error card or saved-data banner replaces it.
 await expect(tab).toBeVisible();await expect(page.getByText('Showing saved data. Refresh when connected to get the latest.',{exact:true})).toHaveCount(0);
 await expect(page.getByText('No visible borrower records.',{exact:true})).toHaveCount(0);
 borrowers=200;
 await failure.getByRole('button',{name:'Try Again',exact:true}).click();
 await expect(failure).toHaveCount(0);
 await expect(page.getByText(borrower.borrowerDisplayName,{exact:true}).filter({visible:true}).first()).toBeVisible();
});

test('Cash position: a holder without a label still names its toggle',async({page})=>{
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/back-consumers-harness.tsx"></script>'}));
 await page.route('**/api/**',r=>r.fulfill({json:{items:[],nextCursor:null}}));
 await page.addInitScript(()=>{(window as any).__positionData={businessDate:'2026-10-10',holders:[{id:'holder-empty',label:'',cashIn:'0',cashOut:'0',currentBalance:'0',businessCashHeld:'0',reimbursementDue:null}],accounts:[]}});
 // The holder tree is the wide layout's Position table.
 await page.setViewportSize({width:1440,height:956});
 await page.goto('http://127.0.0.1:4173/');await page.evaluate(()=>(window as any).selectBackCase('cash-position'));
 const toggle=page.locator('.cash-desktop-position .cash-holder-toggle');await expect(toggle).toBeVisible();
 await expect(toggle).toHaveAccessibleName('Show Accounts for Unavailable');await expect(toggle).toHaveAttribute('aria-expanded','false');
});
