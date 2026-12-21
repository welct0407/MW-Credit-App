import {chooseLanguage,chooseLanguagePreservingForm,routeSyntheticPreferences,paymentPosted,paymentInSheet,leavePayment,paymentQueued,editPayment} from './live-controls';
function preparedWire(value:any){const{data,...metadata}=value;return{...metadata,schemaVersion:2,generation:'fixture-'+value.domain,nextCursor:null,patches:Object.entries(data??{}).map(([key,value])=>({key,mode:'replace',value}))}}

import {test,expect,logicTier,LOGIC_TIER} from './fixtures/test';
import {spawn,type ChildProcess} from 'node:child_process';
import sharp from 'sharp';
import {randomBytes,createHash} from 'node:crypto';
let server:ChildProcess;let base:string;let serverLog="";
test.beforeAll(async({},info)=>{
 const port=5800+info.workerIndex;base=`http://127.0.0.1:${port}`;
 server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-${port}-${Date.now()}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_FIXTURE_BORROWER_ID:'4G-UI-B'},stdio:'pipe'});
 server.stdout?.on("data",data=>{serverLog+=String(data)});server.stderr?.on("data",data=>{serverLog+=String(data)});
 await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return0()}},{timeout:20000}).toBe(200);
});
function return0(){return 0}
test.afterAll(()=>server?.kill()); test.afterEach(async({},info)=>{if(info.status!==info.expectedStatus)console.log(serverLog)});
const authMock=`let listener;export const browserLocalPersistence='local';export const inMemoryPersistence='memory';export const browserPopupRedirectResolver={};export function initializeAuth(a,o){if(o.persistence!=='local')throw Error('persistence');return {}};export function getAuth(){return {}};export async function setPersistence(a,p){if(p!=='local')throw Error('persistence');}export function onAuthStateChanged(a,fn){listener=fn;fn(null);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener({uid:'synthetic-owner',getIdToken:async()=>{if(globalThis.__g07PendingReferenceTokenGate)await globalThis.__g07PendingReferenceTokenGate;return 'synthetic-bearer'}})};export async function signOut(){listener(null)};`;
test.use({timezoneId:'America/Los_Angeles'});test.setTimeout(60000);

const borrower={id:'4G-UI-B',displayName:'Synthetic borrower / ผู้กู้จำลอง',status:'not_paid',amountDue:'330',amountCollected:'0',amountRemaining:'330'};
const draft={ok:true,mode:'synthetic-only',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',borrower:{id:borrower.id,displayName:borrower.displayName},charges:Array.from({length:100},(_,i)=>({id:'synthetic-charge-'+i,chargeDate:'2026-10-07',loanDisplayKey:'Synthetic loan / เงินกู้จำลอง '+i,amountRemaining:i===0?'110':'220',principalRemaining:i===0?'100':'200',interestRemaining:i===0?'10':'20'})),accounts:[{id:'synthetic-account',label:'Synthetic receiving account'}]};
async function setup(page:any,empty=false){
 await page.route('**/deps/firebase_app.js*',(r:any)=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));
 await page.route('**/deps/firebase_auth.js*',(r:any)=>r.fulfill({contentType:'text/javascript',body:authMock}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async(r:any)=>r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:'2026-10-08',timezone:'Asia/Bangkok',asOf:'2026-10-08T05:00:00Z',items:empty||r.request().url().includes('/charges')||r.request().url().includes('/upcoming')?[]:[borrower],borrower,nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})}));
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');await page.getByRole('button',{name:'Collection',exact:true}).click();
}
// Use the actual desktop account control without cancelling the retained child form.
async function openSavedPayments(page:any){
 const viewport=page.viewportSize()!;if(viewport.width<=1050)await page.setViewportSize({...viewport,width:1440});
 await page.getByRole('button',{name:/^(?:Waiting to sync|Saved changes: none)/}).filter({visible:true}).first().click();
 if(viewport.width<=1050)await page.setViewportSize(viewport);
}
function replyDraft(route:any){
 const path=new URL(route.request().url()).pathname;
 const input=path.endsWith('/review')?route.request().postDataJSON():null;
 const charges=input?draft.charges.filter(row=>input.allocations.some((line:any)=>line.chargeId===row.id)):draft.charges;
 return route.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges,total:charges.reduce((sum,row)=>sum+BigInt(row.amountRemaining),0n).toString()})});
}
test('G06 bounded list preserves notes, total, scroll and bilingual review at 320/390/desktop',async({page},info)=>{
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>replyDraft(r));
 await page.route('https://mw-credit-app-command-dev-test.run.app/api/operations/*',r=>r.request().method()==='GET'?r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}}):r.fallback());
 /* Registered once, after the catch-all so it wins, and kept across the widths: the language choice persists through GET /api/preferences, a status-first read of the request, a preference.update command and its reconciliation read; a draft body in their place makes the app roll the language back to English or keep the preference pending with the language controls blocked. */await routeSyntheticPreferences(page);
 for(const width of [320,390,1440]){
 await page.setViewportSize({width,height:850});
 await setup(page);await page.locator('.collection-tile-main').first().click();await expect(page.getByRole('button',{name:'Receive Payment',exact:true}),await page.locator('body').innerText()).toBeVisible({timeout:8000});await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');
 const region=page.getByRole('region',{name:'Payment allocation',exact:true});await expect(region.getByRole('checkbox')).toHaveCount(100);
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('330');await region.getByRole('checkbox').first().check();await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Synthetic preserved notes');
 await region.evaluate(el=>el.scrollTop=el.scrollHeight);const scroll=await region.evaluate(el=>el.scrollTop);
 await region.getByRole('checkbox').last().check();expect(await region.evaluate(el=>el.scrollTop)).toBe(scroll);
 await expect(page.locator('output')).toContainText('Allocated฿330');await expect(page.getByRole('textbox',{name:'Notes',exact:true})).toHaveValue('Synthetic preserved notes');
 await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(page.locator('.selected-payment')).toContainText('Synthetic preserved notes');await expect(page.locator('.selected-payment')).toContainText('฿330');
 await editPayment(page);await chooseLanguagePreservingForm(page,'ไทย');await expect(page.getByRole('region',{name:'จัดสรรการรับชำระ'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'test-results/r052-payment-command-api/ui-'+info.project.name+'-'+width+'-th.png',fullPage:true});
 }
});
test('G07 queued unknown outcome keeps immutable request and reconciles before retry without Collection row',async({page})=>{
 const posts:any[]=[],events:string[]=[];let recorded=false;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
 const path=new URL(r.request().url()).pathname;
 if(path.includes('payment-drafts'))return replyDraft(r);
 if(/^\/api\/payment-commands\/[^/]+$/.test(path)&&r.request().method()==='GET'){
 events.push('status:'+path.split('/').at(-1));return r.fulfill({json:recorded?{ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment'}}:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
 }
 if(path==='/api/payment-commands'&&r.request().method()==='POST'){const body=r.request().postDataJSON();events.push('post:'+body.requestId);posts.push(body);return r.abort('failed')}
 return r.fulfill({json:{ok:true,items:[]}});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Immutable synthetic note');
 await page.getByRole('button',{name:'Review Payment'}).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();
 await paymentQueued(page);await expect.poll(()=>posts.length).toBe(1);
 const original=posts[0];expect(original).toMatchObject({amountReceived:'110',notes:'Immutable synthetic note'});
 const pending=await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'}).list('pending'))[0].value.command});expect(pending).toEqual(original);
 await openSavedPayments(page);await page.getByRole('button',{name:'Sync Now',exact:true}).click();await expect.poll(()=>posts.length).toBe(2);expect(posts[1]).toEqual(original);
 expect(events).toEqual(['status:'+original.requestId,'post:'+original.requestId,'status:'+original.requestId,'post:'+original.requestId]);
 recorded=true;await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>r.fulfill({json:{ok:true,source:'dev',timezone:'Asia/Bangkok',items:[],nextCursor:null,businessDate:draft.businessDate,asOf:draft.asOf}}));
 await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock.replace('fn(null)',"fn({uid:'synthetic-owner',getIdToken:async()=>'synthetic-bearer'})")}));await page.reload();await expect(page.locator('.live-body')).toBeVisible();
 await openSavedPayments(page);await expect(page.getByText('No unsynced changes.',{exact:true})).toBeVisible();expect(posts).toHaveLength(2);expect(events.at(-1)).toBe('status:'+original.requestId);
});

// DB-LOCK-01 / W4-UX-02: a 409 command_busy is a known non-outcome. The form shows the busy state (not
// "Outcome unknown", not a rejection) and the coordinator resends the identical request automatically.
test('W4 busy command shows the busy state and is retried automatically with the same request',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const posts:any[]=[],events:string[]=[];let recorded=false;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
 const path=new URL(r.request().url()).pathname;
 if(path.includes('payment-drafts'))return replyDraft(r);
 if(/^\/api\/payment-commands\/[^/]+$/.test(path)&&r.request().method()==='GET'){events.push('status');return r.fulfill({json:recorded?{ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment',recordedAt:'2026-10-08T05:00:00Z'}}:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});}
 if(path==='/api/payment-commands'&&r.request().method()==='POST'){const body=r.request().postDataJSON();posts.push(body);events.push('post');if(posts.length===1)return r.fulfill({status:409,contentType:'application/json',body:JSON.stringify({ok:false,code:'command_busy'})});recorded=true;return r.fulfill({json:{ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment',code:null,recordedAt:'2026-10-08T05:00:00Z'}}})}
 return r.fulfill({json:{ok:true,items:[]}});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 await page.getByRole('button',{name:'Review Payment'}).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();
 await expect(page.getByRole('status').filter({hasText:'Busy — not saved yet'})).toBeVisible();await expect(page.getByText('Nothing was applied. Retrying automatically.',{exact:true})).toBeVisible();
 await expect(page.getByText('Outcome unknown')).toHaveCount(0);await expect(page.getByText(/Could not apply/)).toHaveCount(0);await expect(page.getByRole('button',{name:'Retry Same Command',exact:true})).toBeEnabled();
 await expect.poll(()=>posts.length,{timeout:15000}).toBe(2);expect(posts[1]).toEqual(posts[0]);expect(events.slice(0,3)).toEqual(['status','post','status']);
 await paymentPosted(page,'banner');await expect(page.getByText('Busy — not saved yet')).toHaveCount(0);
});

test('G07 removed delayed upload cannot revive receipt and Posted retains notes despite receipt GET failure',async({page})=>{
 let releaseUpload:(()=>void)|undefined,postedBody:any,receiptGets=0,posts=0,oldReceiptId:string|undefined,oldUploadSettled=false;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
 const path=new URL(r.request().url()).pathname;
 if(path.includes('payment-drafts'))return replyDraft(r);
 if(path.endsWith('/result'))return r.fulfill({contentType:'application/json',body:JSON.stringify({originalCommand:postedBody,originalOutcome:{status:'posted'},currentSource:'present',payment:{status:'Posted',paymentDate:'2026-10-08',amountReceived:'110',postedAmount:'110',notes:'Posted synthetic notes',receiptReference:'manual-receipts/dev/pwa/'+postedBody.requestId.replaceAll('-','')+'/'+postedBody.receiptId.replaceAll('-','')+'.png',receiptAt:'now'},allocations:[],repayments:[],cashMovements:[],history:{recordedAt:'now'}})});
 // R075: the body-less slip recognition POST is not an upload.
 if(path.endsWith('/recognition'))return r.fulfill({json:{ok:true,status:'unavailable',reason:'disabled',suggestion:null,warnings:[]}});
 if(path.includes('/receipts/')){
  if(r.request().method()==='GET'){receiptGets++;return r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,code:'receipt_unavailable'})})}
  const held=!releaseUpload;if(held){oldReceiptId=path.split('/').at(-1);await new Promise<void>(resolve=>releaseUpload=resolve)}
  await r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,receipt:{receiptId:path.split('/').at(-1)}})}).catch(()=>{});if(held)oldUploadSettled=true;return;
 }
 if(r.request().method()==='GET')return r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
 if(path!=='/api/payment-commands')return r.fulfill({json:{ok:true}});
 posts++;postedBody=r.request().postDataJSON();await r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment',code:null,recordedAt:'2026-10-08T05:00:00Z'}})});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Posted synthetic notes');
 const input=page.locator('input[type=file]');const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVhQAAAAASUVORK5CYII=','base64');
 await input.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:png});await expect.poll(()=>!!releaseUpload).toBe(true);
 await expect(input).toHaveCount(0);await page.getByRole('button',{name:'Remove Receipt',exact:true}).click();await expect(input).toHaveCount(1);
 releaseUpload!();await expect.poll(()=>oldUploadSettled).toBe(true);await expect(page.locator('.payment-receipt-preview')).toHaveCount(0);await expect(page.getByText('Uploading receipt…',{exact:true})).toHaveCount(0);
 await input.setInputFiles({name:'invalid.heic',mimeType:'image/heic',buffer:Buffer.from('invalid')});
 await expect(page.getByText('Uploading receipt…',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Remove Receipt',exact:true}).click();
 await input.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:png});
 // R231: attaching a slip empties the receiving account; the unreadable slip leaves it empty until chosen by hand.
 await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Review Payment'}).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();
 // R225 B4: Payment details is on the sheet's Payment Saved screen, as on the pane's banner.
 await paymentPosted(page,'banner',{keepOpen:true});await page.getByRole('button',{name:'Payment Details',exact:true}).click();await expect(page.getByText('Current receipt could not be verified. Recorded payment is unchanged.')).toBeVisible();
 await expect(page.getByRole('region',{name:'Payment result details'})).toContainText('Posted synthetic notes');await expect(page.getByRole('region',{name:'Payment result details'})).toContainText('฿110');
 expect(posts).toBe(1);expect(receiptGets).toBe(1);expect(postedBody.receiptId).toMatch(/^[0-9a-f-]{36}$/);expect(postedBody.receiptId).not.toBe(oldReceiptId);
 expect(await page.evaluate(()=>sessionStorage.getItem('mw-credit.pending-command'))).toBeNull();
});

// R078 follow-up: an online own payment whose upload descriptor (sha256, size) matches the picked file shows and stores
// the receipt without downloading it; the payment's offline media key holds it with savedAt = receiptAt.
test('An online own payment with a matching receipt is shown and stored for the payment without a download',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVhQAAAAASUVORK5CYII=','base64'),sha256=createHash('sha256').update(png).digest('hex'),receiptAt='2026-10-08T05:00:00.000Z';
 let postedBody:any,receiptGets=0;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const path=new URL(r.request().url()).pathname;
  if(path.includes('payment-drafts'))return replyDraft(r);
  if(path.endsWith('/result'))return r.fulfill({contentType:'application/json',body:JSON.stringify({originalCommand:postedBody,originalOutcome:{status:'posted'},currentSource:'present',payment:{id:'synthetic-payment',borrowerId:borrower.id,status:'Posted',paymentDate:'2026-10-08',amountReceived:'110',postedAmount:'110',notes:null,receiptReference:'manual-receipts/dev/pwa/'+postedBody.requestId.replaceAll('-','')+'/'+postedBody.receiptId.replaceAll('-','')+'.png',receiptAt},allocations:[],repayments:[],cashMovements:[],history:{recordedAt:receiptAt}})});
  if(path.endsWith('/recognition'))return r.fulfill({json:{ok:true,status:'unavailable',reason:'disabled',suggestion:null,warnings:[]}});
  if(path.includes('/receipts/')||path.endsWith('/receipt')){if(r.request().method()==='GET'){receiptGets++;return r.fulfill({body:png,contentType:'image/png'})}return r.fulfill({json:{ok:true,receipt:{receiptId:path.split('/').at(-1),mimeType:'image/png',sizeBytes:png.length,sha256,generation:'1'}}})}
  if(r.request().method()==='GET')return r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
  if(path!=='/api/payment-commands')return r.fulfill({json:{ok:true}});
  postedBody=r.request().postDataJSON();return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment',code:null,recordedAt:receiptAt}})});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 await page.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:png});await expect(page.getByText('Account not read from slip — choose the receiving account.')).toBeVisible();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Review Payment'}).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();
 await paymentPosted(page,'banner');
 const key='blob:https://mw-credit-app-command-dev-test.run.app/api/payment-records/synthetic-payment/receipt?source=manual';
 await expect.poll(()=>page.evaluate(async key=>{const names=await indexedDB.databases();for(const {name} of names){if(!name)continue;const db=await new Promise<IDBDatabase>((resolve,reject)=>{const request=indexedDB.open(name);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});if(!db.objectStoreNames.contains('records')){db.close();continue}const row=await new Promise<any>(resolve=>{const request=db.transaction('records').objectStore('records').get('dataset-media:'+key);request.onsuccess=()=>resolve(request.result);request.onerror=()=>resolve(null)});db.close();if(row)return row.savedAt}return null},key),{timeout:15000}).toBe(Date.parse(receiptAt));
 await page.waitForTimeout(500);expect(receiptGets).toBe(0);
});

for(const width of [320,390])test(`G07 receipt picker and large removable preview stay consistent through review ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:850});let uploadId:string|undefined;const posted:any[]=[];
 const receiptImage=await sharp(Buffer.from('<svg width="320" height="480" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="480" fill="#fffef0"/><rect x="24" y="30" width="230" height="22" fill="#333"/><path d="M24 70H296M24 150H296M24 220H296" stroke="#555"/><rect x="24" y="104" width="130" height="18" fill="#333"/><rect x="24" y="174" width="120" height="18" fill="#333"/></svg>')).png().toBuffer();
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const path=new URL(r.request().url()).pathname;if(path.includes('payment-drafts'))return replyDraft(r);
  if(path.endsWith('/recognition'))return r.fulfill({json:{ok:true,status:'unavailable',reason:'disabled',suggestion:null,warnings:[]}});
  if(path.includes('/receipts/')){uploadId=path.split('/').at(-1);return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,receipt:{receiptId:uploadId}})})}
  if(r.request().method()!=='POST')return r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
  if(path!=='/api/payment-commands')return r.fulfill({json:{ok:true}});
  posted.push(r.request().postDataJSON());return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-payment',code:null,recordedAt:'2026-10-08T05:00:00Z'}})});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 const input=page.locator('input[type=file]');expect(await input.evaluate(node=>(node as HTMLInputElement).multiple)).toBe(false);
 await input.setInputFiles({name:'synthetic-receipt.png',mimeType:'image/png',buffer:receiptImage});await expect.poll(()=>uploadId).toBeTruthy();await expect(page.getByText('Account not read from slip — choose the receiving account.')).toBeVisible();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled();await expect(input).toHaveCount(0);
 const image=page.getByRole('img',{name:'Selected receipt',exact:true});await expect(image).toBeVisible();await expect.poll(()=>image.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBe(320);expect((await image.boundingBox())!.width).toBeGreaterThan(width*.75);
 const remove=page.getByRole('button',{name:'Remove Receipt',exact:true});const imageBox=await image.boundingBox(),removeBox=await remove.boundingBox();expect(removeBox!.x+removeBox!.width).toBeGreaterThan(imageBox!.x+imageBox!.width-55);expect(removeBox!.y).toBeLessThan(imageBox!.y+55);await page.screenshot({path:info.outputPath('selected-receipt-edit.png'),fullPage:true});
 await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(image).toBeVisible();expect((await image.boundingBox())!.width).toBeGreaterThan(width*.75);await page.screenshot({path:info.outputPath('selected-receipt-review.png'),fullPage:true});expect(posted).toHaveLength(0);
 await editPayment(page);await remove.click();await expect(image).toHaveCount(0);await expect(input).toHaveCount(1);await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled();expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 await page.getByRole('button',{name:'Review Payment',exact:true}).click();/* PAY-REVIEW-01: Confirm carries an icon beside its text, like Review. */await expect(page.getByRole('button',{name:/^Confirm payment$/i}).locator('svg.app-icon[data-icon=confirm]')).toHaveCount(1);await page.getByRole('button',{name:/^Confirm payment$/i}).click();await paymentPosted(page,'banner');expect(posted).toHaveLength(1);expect(posted[0].receiptId).toBeNull();
});

test('G07 pending-reference storage refusal warns; sign-out is blocked while queued and auth loss keeps the queued payment',async({page})=>{
 let posts=0;let postedBody:any;let sessionLost=false;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
 if(new URL(r.request().url()).pathname.includes('payment-drafts'))return replyDraft(r);
 if(r.request().method()==='POST'){posts++;postedBody=r.request().postDataJSON();return r.abort('failed')}
 if(sessionLost)return r.fulfill({status:401,contentType:'application/json',body:'{"ok":false,"code":"session_invalid"}'});
 await r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
 });
 await setup(page);
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(this===sessionStorage&&key==='mw-credit.pending-command'){
  const fixture=window as any;if(!fixture.__g07PendingReferenceTokenGate)fixture.__g07PendingReferenceTokenGate=new Promise<void>(resolve=>fixture.__g07ReleasePendingReferenceToken=resolve);
  throw new DOMException('blocked','SecurityError');
 }return original.call(this,key,value)}});
 await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 await page.getByRole('button',{name:'Review Payment'}).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();
 await expect(page.getByText('This browser cannot retain the reference. Copy it before leaving.')).toBeVisible();
 expect(posts).toBe(0);expect(await page.evaluate(()=>sessionStorage.getItem('mw-credit.pending-command'))).toBeNull();
 const reference=await page.locator('.selected-payment code').innerText();expect(reference).toMatch(/^[a-f0-9-]{36}$/);
 await page.evaluate(()=>(window as any).__g07ReleasePendingReferenceToken());
 await expect.poll(()=>posts).toBe(1);expect(postedBody.requestId).toBe(reference);
 await paymentQueued(page);
 // APP-OFFLINE-02: the queued payment blocks sign-out; APP-OFFLINE-01: an involuntary 401 expires the session but keeps pending:* rows.
 const viewport=page.viewportSize()!;if(viewport.width<=1050)await page.setViewportSize({...viewport,width:1440});
 const signOut=page.getByRole('button',{name:'Sign Out',exact:true}).filter({visible:true});await expect(signOut).toBeDisabled();await expect(signOut).toHaveAccessibleDescription('1 saved change not synced yet. Sync before signing out.');
 if(viewport.width<=1050)await page.setViewportSize(viewport);
 const pending=()=>page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');const repo=ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'});return {pending:(await repo.list('pending')).map((row:any)=>row.value.command.requestId),authorized:await repo.authorized()}});
 expect((await pending()).pending).toEqual([reference]);
 sessionLost=true;await expect(page.getByRole('heading',{name:'Please sign in again',exact:true})).toBeVisible({timeout:20000});await expect(page.locator('.selected-payment')).toHaveCount(0);
 expect(await pending()).toEqual({pending:[reference],authorized:false});
 expect(posts).toBe(1);
});
test('G07 offline before confirmation retains review without dispatching an unconfirmed payment',async({page,context})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 let posts=0;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
 if(new URL(r.request().url()).pathname.includes('payment-drafts'))return replyDraft(r);
 if(r.request().method()==='POST'){posts++;return r.abort('failed')}
 await r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 await page.getByRole('button',{name:'Review Payment'}).click();await context.setOffline(true);
 await expect(page.locator('.selected-payment')).toBeVisible();await expect(page.getByRole('button',{name:'Save for Sync',exact:true})).toBeEnabled();await expect(page.locator('.selected-payment')).toContainText('฿110');
 expect(posts).toBe(0);await context.setOffline(false);expect(posts).toBe(0);
});

test('Foreground reconnect recovers full authenticated composition after missed online and preserves ready form',async({page,context})=>{
 const events:string[]=[],posted:any[]=[];let authorizationReads=0;
 // Fixture-borrower mode renews through its authenticated borrower read; owner mode may use preferences.
 page.on('request',request=>{const url=new URL(request.url());if(request.method()==='GET'&&request.headers().authorization==='Bearer synthetic-bearer'&&((url.origin==='https://mw-credit-app-read-dev-test.run.app'&&url.pathname==='/api/borrowers')||(url.origin==='https://mw-credit-app-command-dev-test.run.app'&&url.pathname==='/api/preferences')))authorizationReads++});await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{const path=new URL(r.request().url()).pathname;if(path==='/api/preferences'){return r.fulfill({json:{item:{language:'English'}}})}if(path.includes('payment-drafts'))return replyDraft(r);events.push(r.request().method()+' '+path);if(r.request().method()==='POST'){posted.push(r.request().postDataJSON());return r.fulfill({json:{kind:'recorded',originalOutcome:{status:'applied'}}})}return r.fulfill({json:{kind:'unresolved'}})});await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('textbox',{name:'Notes',exact:true}).fill('Preserved during background reconnect');
 await page.evaluate(async()=>{const module=await import('/apps/pwa/src/owner-offline.ts');(window as any).__foregroundRepo=module.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev');await(window as any).__foregroundRepo.authorize()});
 for(const foreground of ['pageshow','visibilitychange','focus']){const initialAuthorizationReads=authorizationReads;await context.setOffline(true);await page.evaluate(async()=>{const fixture=window as any;fixture.__missOnline=(event:Event)=>event.stopImmediatePropagation();window.addEventListener('online',fixture.__missOnline,true);const requestId=crypto.randomUUID();fixture.__foregroundRequest=requestId;await fixture.__foregroundRepo.savePending(requestId,{domain:'borrower',command:{requestId,operation:'borrower.update',targetId:'synthetic',inputs:{note:'Queue from '+requestId},expectedVersion:'a'.repeat(64),receiptId:null}});await new Promise<void>((resolve,reject)=>{const request=indexedDB.open(fixture.__foregroundRepo.scopeName,1);request.onsuccess=()=>{const db=request.result,tx=db.transaction('records','readwrite');tx.objectStore('records').put({key:'lease:owner',kind:'lease',savedAt:Date.now(),value:{verifiedAt:Date.now()-25*60*60*1000}});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(Error('Fixture lease expiration failed'))}})});await context.setOffline(false);await page.evaluate(foreground=>{const fixture=window as any;window.removeEventListener('online',fixture.__missOnline,true);if(foreground==='visibilitychange'){Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'))}else window.dispatchEvent(new Event(foreground))},foreground);await expect.poll(()=>authorizationReads).toBeGreaterThan(initialAuthorizationReads);await expect.poll(()=>page.evaluate(()=>(window as any).__foregroundRepo.syncAuthorized())).toBe(true);await expect.poll(()=>page.evaluate(async()=>(await(window as any).__foregroundRepo.list('pending')).length),{timeout:8000}).toBe(0);await expect(page.getByRole('textbox',{name:'Notes',exact:true})).toHaveValue('Preserved during background reconnect');}
 // R225 B4: the sheet is modal, so the header refresh is out of reach while it is open. On a phone or tablet the sheet is
 // closed first (its draft is kept), the header refresh runs, and Receive Payment brings the same edits back.
 const notes=page.getByRole('textbox',{name:'Notes',exact:true});await expect(notes).toHaveValue('Preserved during background reconnect');
 if(paymentInSheet(page)){await leavePayment(page);await expect(page.locator('dialog.payment-sheet')).toHaveCount(0);await page.locator('.collection-update').click();await expect(page.locator('.refresh-feedback',{hasText:'Your edits are kept'})).toHaveCount(0);await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(page.locator('dialog.payment-sheet')).toBeVisible()}
 else{await page.locator('.collection-update').click();await expect(page.locator('.refresh-feedback')).toContainText('Your edits are kept')}
 await expect(notes).toHaveValue('Preserved during background reconnect');expect(posted).toHaveLength(3);for(const command of posted){const get=events.indexOf('GET /api/operations/'+command.requestId),post=events.indexOf('POST /api/operations',get);expect(get).toBeGreaterThanOrEqual(0);expect(post).toBeGreaterThan(get)}
});

test('Root Collection shows exact saved page before deferred fresh response with loading header and preserves cache on failed refresh',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 // R163: a saved answer starts the early upcoming read only when it carries Bangkok today, so every answer of this test does.
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>r.fulfill({json:{item:{language:'English'}}}));await setup(page);await expect(page.locator('.collection-tile-main')).toContainText(borrower.displayName);await expect(page.locator('.collection-spinner')).toHaveCount(0);await expect(page.locator('.collection-update svg.app-icon[data-icon=refresh]')).toHaveAttribute('data-icon','refresh');await page.getByRole('button',{name:'Borrowers',exact:true}).click();await page.evaluate(async(today)=>{const module=await import('/apps/pwa/src/owner-offline.ts'),repo=module.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev');await repo.authorize();(window as any).__rootCacheSeed=await repo.saveCachedResponse('json:https://mw-credit-app-read-dev-test.run.app/api/collection?limit=100'+'|day='+new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),{format:'json',contentType:'application/json',data:{ok:true,source:'dev',businessDate:today,asOf:'2026-10-14T05:00:00Z',nextCursor:null,items:[{id:'cached',displayName:'Cached IDB collection',status:'not_paid',amountDue:'25',amountCollected:'0',amountRemaining:'25'}]}},await repo.readRevision())},today);
 expect(await page.evaluate(()=>(window as any).__rootCacheSeed)).toBe(true);let heldReads=0;let release!:()=>void;const held=new Promise<void>(resolve=>release=resolve);await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection?**',async r=>{heldReads++;await held;return r.fulfill({json:{ok:true,source:'dev',businessDate:today,asOf:'2026-10-14T06:00:00Z',nextCursor:null,items:[{id:'fresh',displayName:'Fresh IDB collection',status:'not_paid',amountDue:'30',amountCollected:'0',amountRemaining:'30'}]}})});await page.getByRole('button',{name:'Collection',exact:true}).click();await expect.poll(()=>heldReads).toBeGreaterThan(0);await expect(page.locator('.collection-tile-main')).toContainText('Cached IDB collection');await expect(page.locator('.collection-spinner')).toBeVisible();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','loading');await expect(page.locator('.collection-update .collection-spinner')).toBeVisible();await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);await expect(page.locator('.collection-tile-main')).toBeEnabled();release();await expect(page.locator('.collection-tile-main')).toContainText('Fresh IDB collection');await expect(page.locator('.collection-spinner')).toHaveCount(0);
 await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection?**',r=>r.fulfill({status:503,json:{code:'unavailable'}}));await page.locator('.collection-update').click();await expect(page.locator('.collection-tile-main')).toContainText('Fresh IDB collection');await expect(page.locator('.cached-read-status')).toBeVisible();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','error');await expect(page.locator('.refresh-failure-badge')).toBeVisible();await expect(page.locator('.collection-update svg.app-icon[data-icon=refresh]')).toHaveAttribute('data-icon','refresh');await expect(page.locator('.collection-update')).toHaveAttribute('title',/Refresh failed/);await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection?**',r=>r.fulfill({json:{ok:true,source:'dev',businessDate:today,asOf:'2026-10-14T06:00:00Z',nextCursor:null,items:[{id:'fresh',displayName:'Fresh IDB collection',status:'not_paid',amountDue:'30',amountCollected:'0',amountRemaining:'30'}]}}));await page.locator('.collection-update').click();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','success');await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);
 await page.evaluate(async(today)=>{const module=await import('/apps/pwa/src/owner-offline.ts'),repo=module.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev'),envelope={ok:true,source:'dev',businessDate:today,asOf:'2026-10-14T05:00:00Z',nextCursor:null},borrower={id:'fresh',displayName:'Fresh IDB collection',status:'not_paid',amountDue:'30',amountCollected:'0',amountRemaining:'30'};const entries=[['/api/collection/fresh/charges?limit=10',{...envelope,borrower,items:[{id:'cached-charge',loanId:'loan',loanDisplayKey:'Cached loan charge',chargeDate:'2026-10-14',paymentStatus:'Unpaid',paymentDate:null,amountRemaining:'30',totalPaid:'0',receivedToday:'0'}]}],['/api/collection/fresh/upcoming?businessDate='+today,{...envelope,horizonEnd:'2026-11-14',reviewRequired:false,items:[{id:'date',dueDate:'2026-10-15',totalCharge:'9'}]}]];for(const[path,data]of entries)await repo.saveCachedResponse('json:https://mw-credit-app-read-dev-test.run.app'+path+(String(path).includes('businessDate=')?'':'|day='+new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())),{format:'json',contentType:'application/json',data},await repo.readRevision())},today);
 let releaseDetails!:()=>void;const detailsHeld=new Promise<void>(resolve=>releaseDetails=resolve);await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection/fresh/**',async r=>{await detailsHeld;const envelope={ok:true,source:'dev',businessDate:today,asOf:'2026-10-14T06:00:00Z',nextCursor:null};return r.fulfill({json:r.request().url().includes('/upcoming')?{...envelope,horizonEnd:'2026-11-14',reviewRequired:false,items:[{id:'date',dueDate:'2026-10-15',totalCharge:'11'}]}:{...envelope,borrower:{id:'fresh',displayName:'Fresh IDB collection',status:'not_paid',amountDue:'30',amountCollected:'0',amountRemaining:'30'},items:[]}})});await page.locator('.collection-tile-main').click();await expect(page.locator('.charge-tile-action')).toHaveAttribute('aria-label',/Cached loan charge/);await expect(page.locator('.upcoming-date-row')).toContainText('฿9');await expect(page.locator('.upcoming-date-row')).toBeEnabled();await expect(page.locator('.collection-spinner')).toBeVisible();releaseDetails();await expect(page.locator('.upcoming-date-row')).toContainText('฿11');
});

test('Current refresh clears errors from multiple offline pages and keeps a new current failure visible',async({page,context})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>r.fulfill({json:{item:{language:'English'}}}));await setup(page);await expect(page.locator('.collection-tile-main')).toBeVisible();await expect(page.locator('.collection-spinner')).toHaveCount(0);await page.getByRole('button',{name:'Borrowers',exact:true}).click();await expect(page.locator('.collection-spinner')).toHaveCount(0);await page.getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('.collection-tile-main')).toBeVisible();await expect(page.locator('.collection-spinner')).toHaveCount(0);
 // HDR-SYNC-05: while offline the banner explains the saved pages; the failed icon is kept for online failures.
 await context.setOffline(true);await page.getByRole('button',{name:'Borrowers',exact:true}).click();await expect(page.locator('.offline-mode-status')).toBeVisible();await expect(page.locator('.cached-read-status')).toBeVisible();await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);await page.getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('.collection-tile-main')).toBeVisible();await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);await context.setOffline(false);await page.locator('.collection-update').click();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','success');await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);
 await page.route('https://mw-credit-app-read-dev-test.run.app/api/collection?**',r=>r.fulfill({status:503,json:{code:'current_failure'}}));await page.locator('.collection-update').click();await expect(page.locator('.refresh-failure-badge')).toBeVisible();await expect(page.locator('.collection-update')).toHaveAttribute('data-refresh-state','error');
});




// The receipt must fall inside the 30-day offline receipt window (RECEIPT_OFFLINE_DAYS, judged on the Bangkok day of the
// real clock), so its time is taken from now; a fixed date aged out of the window on 14 November 2026 (Bangkok).
const recentReceiptAt=new Date().toISOString();
test('Full app preparation keeps current page usable with header progress then opens unvisited Collection offline',async({page,context},info)=>{
 await page.setViewportSize({width:390,height:844});const directoryBorrower={id:borrower.id,name:'Prepared synthetic borrower',borrowerDisplayName:'Prepared synthetic borrower',totalProfitEarned:'10',createdDate:'2026-10-14',hasActiveLoan:true,outstandingPrincipal:'330',note:null};let releaseRecords!:()=>void,releaseMedia!:()=>void;const recordsHeld=new Promise<void>(r=>releaseRecords=r),mediaHeld=new Promise<void>(r=>releaseMedia=r),prepared:string[]=[];let mediaAsked=false;let releaseUpdate!:()=>void,deltaReads=0,deltaDomains:string[]=[],failUpdate=false,failOnly:string[]|null=null;const checkedDomains=new Set<string>();const updateHeld=new Promise<void>(r=>releaseUpdate=r);
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async route=>{const url=new URL(route.request().url()),domain=url.searchParams.get('domain')??'notifications';if(url.pathname.includes('/receipt')){mediaAsked=true;await mediaHeld;return route.fulfill({body:await sharp({create:{width:20,height:30,channels:3,background:'#f68c18'}}).png().toBuffer(),contentType:'image/png'})}if(!url.pathname.includes('offline-dataset'))return route.fulfill({json:{item:{language:'English'}}});if(route.request().method()==='POST'){deltaReads++;deltaDomains.push(domain);await updateHeld;if(failUpdate&&(!failOnly||failOnly.includes(domain)))return route.fulfill({status:503,json:{code:'unavailable'}});if(!failUpdate)checkedDomains.add(domain);return route.fulfill({json:{schemaVersion:3,domain,complete:true,unchanged:true,sourceVersion:'synthetic-v1',nextCursor:null,asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',patches:[],values:{}}})}prepared.push(domain);if(domain==='records')await recordsHeld;return route.fulfill({json:preparedWire({schemaVersion:1,domain,complete:true,ok:true,sourceVersion:'synthetic-v1',asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',data:domain==='records'?{borrowerList:[directoryBorrower],borrowers:[],payments:[{id:'media',receiptReference:'attached',receiptAt:recentReceiptAt}]}:domain==='collection'?{items:[{...borrower,id:'unvisited',displayName:'Prepared unvisited collection'}],charges:[],borrowerUpcoming:[{borrowerId:'unvisited',scope:'collection',horizonEnd:'2026-11-14',reviewRequired:false,items:[],previews:[]}]}: {}})})});
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>r.fulfill({json:{ok:true,source:'dev',businessDate:'2026-10-14',asOf:'2026-10-14T00:00:00Z',items:[directoryBorrower],nextCursor:null}}));await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');await page.evaluate(async()=>{const m=await import('/apps/pwa/src/owner-offline.ts');await m.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev').authorize();window.dispatchEvent(new Event('mw-offline-prepare'))});await expect.poll(()=>prepared.includes('records')).toBe(true);const progress=page.locator('.header-load-progress');await expect(progress).toBeVisible();await expect(page.locator('.borrower-tile')).toContainText('Prepared synthetic borrower');await expect(page.locator('.borrower-tile')).not.toContainText('NaN');const geometry=await page.evaluate(()=>{const p=document.querySelector('.header-load-progress')!.getBoundingClientRect(),r=document.querySelector('.collection-update')!.getBoundingClientRect();return {left:p.right<=r.left,overflow:document.documentElement.scrollWidth>innerWidth}});expect(geometry).toEqual({left:true,overflow:false});await page.screenshot({path:info.outputPath('header-offline-preparation-390.png')});
 // UX-HOLD-07: the bar ends with the data domains; the receipt still downloading keeps the preparation state 'preparing'.
 const preparationState=()=>page.evaluate(async()=>{const dataset=await import('/apps/pwa/src/offline-dataset.ts'),offline=await import('/apps/pwa/src/owner-offline.ts'),s=dataset.getOfflinePreparation(offline.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev').scopeName);return [s.state,s.dataReady]});
 releaseRecords();await expect.poll(()=>mediaAsked).toBe(true);await expect(progress).toHaveCount(0);expect(await preparationState()).toEqual(['preparing',true]);
 releaseMedia();await expect.poll(preparationState).toEqual(['ready',true]);await expect(progress).toHaveCount(0);await expect(page.locator('.offline-preparation-status')).toHaveCount(0);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));/* Owner 17 Oct 2026: every focus refreshes at once, even right after a completed check; "sync now" (the manual prepare) joins that check, and a background check shows no header progress (SYNC-UX-02). *//* R078: two domains run at once, so notifications checks beside the held records check (and the peers wait for the versions answer): one request per domain, none twice. */await expect.poll(()=>[...deltaDomains].sort()).toEqual(['notifications','records']);await page.evaluate(()=>window.dispatchEvent(new Event('mw-offline-prepare')));await page.waitForTimeout(600);expect([...deltaDomains].sort()).toEqual(['notifications','records']);await expect(progress).toHaveCount(0);await expect(page.locator('.header-load-percent')).toHaveCount(0);await expect(page.getByText('Updating saved data…',{exact:true})).toHaveCount(0);await expect(page.locator('.offline-preparation-status')).toHaveCount(0);await context.setOffline(true);await expect(progress).toHaveCount(0);await expect(page.locator('.header-load-percent')).toHaveCount(0);await context.setOffline(false);await expect(progress).toHaveCount(0);await page.screenshot({path:info.outputPath('header-background-update-390.png')});releaseUpdate();await expect(progress).toHaveCount(0);/* R225 B6a CI: the failures below start from a finished check, whatever order the released check answered in (on a slow
// runner the peers could answer before the server started failing, and a prepare joined the check still running). All five
// domains have answered and the header reads Updated; then a focus, which checks every domain at once, meets the failing
// server. */await expect.poll(()=>[...checkedDomains].sort()).toEqual(['cash','collection','management','notifications','records']);await expect(page.locator('.live-sync-status')).toContainText('Updated');failUpdate=true;const failedFrom=deltaReads;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));/* Owner 17 Oct 2026 (R071): failures show beside the refresh icon; no paused banner or Retry. */await expect(page.locator('.live-sync-status')).toHaveText(/^Update failed/);await expect(progress).toHaveCount(0);await expect(page.locator('.offline-preparation-status')).toHaveCount(0);
 // The header status names one failed section, reads "Update failed" for several (the full names are hidden detail), and returns to the time once they succeed; a plain prepare still retries only failed domains.
 const status=page.locator('.live-sync-status'),reads=async(count:number,action:()=>Promise<unknown>)=>{const from=deltaReads;await action();await expect.poll(()=>deltaReads-from).toBeGreaterThanOrEqual(count);await page.waitForTimeout(600)};
 await expect.poll(()=>deltaReads-failedFrom).toBeGreaterThanOrEqual(5);await page.waitForTimeout(600);failOnly=['cash'];
 await reads(5,()=>page.evaluate(()=>window.dispatchEvent(new Event('mw-offline-prepare'))));await expect(status).toHaveText(/^Cash not updated/);
 failOnly=['cash','records'];await reads(5,()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await expect(status).toHaveText(/^Update failed/);await expect(status.locator('.visually-hidden')).toHaveText('Not updated: Borrowers and loans, Cash. Saved data is still available; refresh to try again.');
 failUpdate=false;await reads(2,()=>page.evaluate(()=>window.dispatchEvent(new Event('mw-offline-prepare'))));await expect(status).toContainText('Updated');
 failUpdate=true;failOnly=['cash'];await reads(5,()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await expect(status).toHaveText(/^Cash not updated/);expect(await status.getAttribute('title')).toBeNull();await expect(page.locator('.offline-preparation-status')).toHaveCount(0);

 await context.setOffline(true);await page.getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('.collection-tile-main')).toContainText('Prepared unvisited collection');await page.locator('.collection-tile-main').click();await expect(page.getByRole('region',{name:'Collection charge details'}).getByRole('button',{name:'Prepared unvisited collection',exact:true})).toBeVisible();
});

test('G07 receipt downscale shows a preparing state and keeps review disabled until the prepared file is attached',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const uploads:{type:string;width:number|undefined}[]=[];
 await page.addInitScript(()=>{const fetch=window.fetch.bind(window);(window as any).__receiptBodies=[];window.fetch=(input:any,init?:RequestInit)=>{if(init?.method==='POST'&&String(input).includes('/receipts/')&&init.body instanceof Blob)(window as any).__receiptBodies.push(init.body);return fetch(input,init)}});
 await page.addInitScript(()=>{const original=window.createImageBitmap.bind(window);(window as any).createImageBitmap=async(...args:any[])=>{await new Promise<void>(resolve=>{(window as any).__releaseBitmap=resolve});return (original as any)(...args)}});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const path=new URL(r.request().url()).pathname;if(path.includes('payment-drafts'))return replyDraft(r);
  if(path.endsWith('/recognition'))return r.fulfill({json:{ok:true,status:'unavailable',reason:'disabled',suggestion:null,warnings:[]}});
  // WebKit does not report Blob request bodies to Playwright; the page-side copy below stands in there.
  if(path.includes('/receipts/')&&r.request().method()==='POST'){const body=r.request().postDataBuffer()??Buffer.from(await page.evaluate(async()=>Array.from(new Uint8Array(await (window as any).__receiptBodies.at(-1).arrayBuffer()))));uploads.push({type:r.request().headers()['content-type'],width:(await sharp(body).metadata()).width});return r.fulfill({json:{ok:true,receipt:{receiptId:path.split('/').at(-1)}}})}
  await r.fulfill({json:{ok:true,kind:'unresolved',safeToUseNewRequestId:false}});
 });
 await setup(page);await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('110');await page.locator('.payment-allocation-row input[type=checkbox]').first().check();
 const review=page.getByRole('button',{name:'Review Payment',exact:true});await expect(review).toBeEnabled();
 const noise=randomBytes(1700*1275*3);
 const photo=await sharp(noise,{raw:{width:1700,height:1275,channels:3}}).png().toBuffer();
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-photo.png',mimeType:'image/png',buffer:photo});
 await expect(page.getByText('Preparing receipt…',{exact:true})).toBeVisible();await expect(review).toBeDisabled();expect(uploads).toHaveLength(0);
 await expect.poll(()=>page.evaluate(()=>typeof (window as any).__releaseBitmap)).toBe('function');await page.evaluate(()=>(window as any).__releaseBitmap());
 // Encoding the 1700×1275 noise photo is CPU-bound; WebKit's software canvas can take several seconds on a loaded runner.
 await expect.poll(()=>uploads.length,{timeout:15000}).toBe(1);await expect(page.getByText('Account not read from slip — choose the receiving account.')).toBeVisible();await expect(review).toBeDisabled();await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('synthetic-account');await expect(review).toBeEnabled();await expect(page.getByText('Preparing receipt…',{exact:true})).toHaveCount(0);
 expect(uploads[0]).toEqual({type:'image/jpeg',width:1600});
});

test('One refresh icon: it delta-syncs every local dataset domain with a progress bar and percentage beside it, then the updated time; failures show there and refresh retries everything',async({page,context})=>{
 await page.setViewportSize({width:390,height:844});const directoryBorrower={id:borrower.id,name:'Prepared synthetic borrower',borrowerDisplayName:'Prepared synthetic borrower',totalProfitEarned:'10',createdDate:'2026-10-14',hasActiveLoan:true,outstandingPrincipal:'330',note:null};
 const posts:string[]=[];let failOnly:string[]=[],hold:Promise<void>|null=null;
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async route=>{const url=new URL(route.request().url()),domain=url.searchParams.get('domain')??'notifications';if(!url.pathname.includes('offline-dataset'))return route.fulfill({json:{item:{language:'English'}}});if(route.request().method()==='POST'){posts.push(domain);await hold;if(failOnly.includes(domain))return route.fulfill({status:503,json:{code:'unavailable'}});return route.fulfill({json:{schemaVersion:3,domain,complete:true,unchanged:true,sourceVersion:'synthetic-v1',nextCursor:null,asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',patches:[],values:{}}})}return route.fulfill({json:preparedWire({schemaVersion:1,domain,complete:true,ok:true,sourceVersion:'synthetic-v1',asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',data:domain==='records'?{borrowerList:[directoryBorrower],borrowers:[],payments:[]}:domain==='collection'?{items:[],charges:[],borrowerUpcoming:[]}:{}})})});
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>r.fulfill({json:{ok:true,source:'dev',businessDate:'2026-10-14',asOf:'2026-10-14T00:00:00Z',items:[directoryBorrower],nextCursor:null}}));
 // R229: the page clock runs in step with real time; each announcement's 5 s clear (ANNOUNCE_MS) is fast-forwarded.
 await page.clock.install();await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
 await page.evaluate(async()=>{const m=await import('/apps/pwa/src/owner-offline.ts');await m.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev').authorize();window.dispatchEvent(new Event('mw-offline-prepare'))});
 const refresh=page.locator('button.collection-update'),status=page.locator('.live-sync-status'),progress=page.locator('.header-load-progress'),all=['records','collection','cash','management','notifications'];
 // HDR-SYNC-03: one hidden live region in the cell, never re-mounted, receives only transitions (the first download announced "Syncing…", then its time).
 const region=page.locator('.header-sync-cell .sync-announcement');await expect(region).toHaveCount(1);await expect(region).toHaveAttribute('aria-live','polite');await expect(region).toHaveText(/^(?:Updated \d\d:\d\d)?$/);const cleared=async()=>{await page.clock.fastForward(5000);await expect.poll(()=>region.textContent(),{timeout:7000}).toBe('')};await cleared();await expect(page.locator('.header-sync-cell [role=status]')).toHaveCount(1);
 await expect(progress).toHaveCount(0);await expect(status).toContainText('Updated');await expect(refresh).toBeEnabled();
 // The status is text, not a second sync control.
 await expect(page.locator('.header-sync-cell button')).toHaveCount(0);await expect(page.getByRole('button',{name:/Sync Now/})).toHaveCount(0);
 const after=async(action:()=>Promise<unknown>)=>{posts.length=0;await action();await expect.poll(()=>[...posts].sort()).toEqual([...all].sort());await page.waitForTimeout(600);expect(posts).toHaveLength(all.length)};
 // A tap delta-checks every domain (POST with the stored cursor); left of the icon a bar and percentage replace the time until the check completes.
 let release!:()=>void;hold=new Promise<void>(resolve=>release=resolve);posts.length=0;await refresh.click();await expect(progress).toBeVisible();await expect(status.locator('.header-load-percent')).toHaveText(/^\d+%$/);await expect(status).not.toContainText('Updated');
 // HDR-SYNC-PCT-01/03/06: the percentage sits above the bar, right-aligned with it, inside the 88px cell and 44px header row; screen readers get "Syncing…" from the region, and the visible variant carries no role.
 await expect(region).toHaveText('Syncing…');expect(await status.getAttribute('role')).toBeNull();await expect(progress).toHaveAttribute('aria-label','Sync progress');
 const geometry=await page.evaluate(()=>{const s=document.querySelector('.live-sync-status')!.getBoundingClientRect(),p=document.querySelector('.header-load-progress')!.getBoundingClientRect(),c=document.querySelector('.header-load-percent')!.getBoundingClientRect(),r=document.querySelector('.collection-update')!.getBoundingClientRect();return {above:c.bottom<=p.top,aligned:Math.abs(c.right-p.right)<=1,height:s.height,width:s.width,left:s.right<=r.left,overflow:document.documentElement.scrollWidth>innerWidth}});
 expect(geometry).toMatchObject({above:true,aligned:true,left:true,overflow:false});expect(geometry.height).toBeLessThanOrEqual(44);expect(geometry.width).toBeLessThanOrEqual(88);
 release();hold=null;await expect.poll(()=>[...posts].sort()).toEqual([...all].sort());await expect(status).toContainText('Updated');await expect(progress).toHaveCount(0);
 // The time is plain text: no role, so the minute ticks are never announced; the region announces the completed sync's time once.
 expect(await status.getAttribute('role')).toBeNull();await expect(region).toHaveText(/^Updated \d\d:\d\d$/);await cleared();
 // Automatic checks stay quiet: the time moves, no bar, nothing announced.
 await after(()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await expect(progress).toHaveCount(0);expect(await region.textContent()).toBe('');
 // A failed domain shows beside the icon (no banner, no title: the detail is hidden text); the refresh checks every domain, not only the failed one, and the time returns.
 const fits=async(text:RegExp)=>{await expect(status).toHaveText(text);const box=await page.evaluate(()=>{const e=document.querySelector('.live-sync-status')!,s=e.getBoundingClientRect(),r=document.querySelector('.collection-update')!.getBoundingClientRect();return {height:s.height,left:s.right<=r.left,clipped:e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1}});expect(box.height).toBeLessThanOrEqual(44);expect(box).toMatchObject({left:true,clipped:false})};
 failOnly=['cash'];await after(()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await fits(/^Cash not updated/);expect(await status.getAttribute('role')).toBeNull();expect(await status.getAttribute('title')).toBeNull();await expect(status.locator('.visually-hidden')).toHaveText('Saved data is still available; refresh to try again.');await expect(page.locator('.offline-preparation-status')).toHaveCount(0);expect(await region.textContent()).toBe('');
 // HDR-SYNC-01: short section names keep the longest ones within two lines of the 88px cell.
 failOnly=['notifications'];await after(()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await fits(/^Notifications not updated/);
 failOnly=['records'];await after(()=>page.evaluate(()=>window.dispatchEvent(new Event('focus'))));await fits(/^Borrowers not updated/);await expect(status.locator('.visually-hidden')).toHaveText('Saved data is still available; refresh to try again.');
 // A tap-started sync that ends in a failure announces the failure sentence; the next successful tap announces the time.
 failOnly=['cash'];await after(()=>refresh.click());await fits(/^Cash not updated/);await expect(region).toHaveText('Cash not updated. Saved data is still available; refresh to try again.');await cleared();
 failOnly=[];await after(()=>refresh.click());await expect(status).toContainText('Updated');await expect(region).toHaveText(/^Updated \d\d:\d\d$/);await cleared();
 // HDR-SYNC-05: a tap while offline shows neither the bar nor the failed icon; the offline banner explains.
 await context.setOffline(true);await expect(page.locator('.offline-mode-status')).toBeVisible();await refresh.click();await page.waitForTimeout(2000);await expect(progress).toHaveCount(0);await expect(status.locator('.header-load-percent')).toHaveCount(0);await expect(refresh).not.toHaveClass(/refresh-failed/);await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);
 // Reconnecting without a tap leaves no stale failure to flash (read-cache records none for an offline read); a real online 5xx still shows the badge until a refresh succeeds.
 await context.setOffline(false);await page.waitForTimeout(2000);await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);await expect(refresh).not.toHaveClass(/refresh-failed/);
 await page.route('https://mw-credit-app-read-dev-test.run.app/api/borrowers**',r=>r.fulfill({status:503,json:{ok:false,code:'unavailable'}}));await refresh.click();await expect(page.locator('.refresh-failure-badge')).toBeVisible();await expect(refresh).toHaveAttribute('data-refresh-state','error');
 await page.unroute('https://mw-credit-app-read-dev-test.run.app/api/borrowers**');await refresh.click();await expect(page.locator('.refresh-failure-badge')).toHaveCount(0);await expect(refresh).toHaveAttribute('data-refresh-state','success');
});

// R163 quiet retry (header): one transient 503 of a data domain is retried once after about 3 s without any header change; two in a
// row show the "not updated" warning once. Statuses and announcements are recorded by a MutationObserver from before the first
// paint, so a flash of a few milliseconds is caught. Also run on the iPhone (mobile-webkit, PLAYWRIGHT_WEBKIT=1).
test('R163 a transient 503 is retried quietly: the header, the progress bar and the announcements stay as they were; two 503s warn once',async({page})=>{
 await page.setViewportSize({width:390,height:844});const directoryBorrower={id:borrower.id,name:'Prepared synthetic borrower',borrowerDisplayName:'Prepared synthetic borrower',totalProfitEarned:'10',createdDate:'2026-10-14',hasActiveLoan:true,outstandingPrincipal:'330',note:null};
 const posts:string[]=[];const failTimes:Record<string,number>={};
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async route=>{const url=new URL(route.request().url()),domain=url.searchParams.get('domain')??'notifications';if(!url.pathname.includes('offline-dataset'))return route.fulfill({json:{item:{language:'English'}}});if(route.request().method()==='POST'){posts.push(domain);if((failTimes[domain]??0)>0){failTimes[domain]--;return route.fulfill({status:503,json:{code:'unavailable'}})}return route.fulfill({json:{schemaVersion:3,domain,complete:true,unchanged:true,sourceVersion:'synthetic-v1',nextCursor:null,asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',patches:[],values:{}}})}return route.fulfill({json:preparedWire({schemaVersion:1,domain,complete:true,ok:true,sourceVersion:'synthetic-v1',asOf:'2026-10-14T00:00:00Z',businessDate:'2026-10-14',data:domain==='records'?{borrowerList:[directoryBorrower],borrowers:[],payments:[]}:domain==='collection'?{items:[],charges:[],borrowerUpcoming:[]}:{}})})});
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>r.fulfill({json:{ok:true,source:'dev',businessDate:'2026-10-14',asOf:'2026-10-14T00:00:00Z',items:[directoryBorrower],nextCursor:null}}));
 await page.addInitScript(()=>{const w=window as any,h={status:[] as string[],announce:[] as string[],bar:0,warnings:0};w.__hdr=h;
  const scan=()=>{const s=document.querySelector('.live-sync-status'),text=s?.textContent?.replace(/\s+/g,' ').trim()??'';if(text&&h.status.at(-1)!==text){h.status.push(text);if(/not updated|Update failed/.test(text)&&!/not updated|Update failed/.test(h.status.at(-2)??''))h.warnings++}
   const a=document.querySelector('.sync-announcement')?.textContent?.trim()??'';if(a&&h.announce.at(-1)!==a)h.announce.push(a);if(document.querySelector('.header-load-progress'))h.bar++};
  new MutationObserver(scan).observe(document,{subtree:true,childList:true,characterData:true,attributes:true});setInterval(scan,50)});
 // R229: the page clock runs in step with real time; after the 1.5 s quiet check the rest of the 3 s hold and each
 // announcement's 5 s clear are fast-forwarded.
 await page.clock.install();await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
 await page.evaluate(async()=>{const m=await import('/apps/pwa/src/owner-offline.ts');await m.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'synthetic-owner'},'dev').authorize();window.dispatchEvent(new Event('mw-offline-prepare'))});
 const refresh=page.locator('button.collection-update'),status=page.locator('.live-sync-status'),progress=page.locator('.header-load-progress'),region=page.locator('.header-sync-cell .sync-announcement');
 await expect(status).toContainText('Updated');await expect(progress).toHaveCount(0);await page.clock.fastForward(5000);await expect.poll(()=>region.textContent(),{timeout:7000}).toBe('');
 const hdr=()=>page.evaluate(()=>({...(window as any).__hdr}));const reset=()=>page.evaluate(()=>{const h=(window as any).__hdr;h.status.length=0;h.announce.length=0;h.bar=0;h.warnings=0});
 const cashPosts=()=>posts.filter(domain=>domain==='cash').length;
 // 1. An automatic check (focus): cash 503 once. Nothing changes in the header; cash is asked twice; the time returns.
 await reset();posts.length=0;failTimes.cash=1;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await expect.poll(cashPosts).toBe(1);await page.waitForTimeout(1500);
 expect(await hdr()).toMatchObject({warnings:0,bar:0,announce:[]});await expect(status).toContainText('Updated');await expect(status).not.toContainText('not updated');
 await page.clock.fastForward(1500);await expect.poll(cashPosts,{timeout:8000}).toBe(2);await page.waitForTimeout(800);
 expect(await hdr()).toMatchObject({warnings:0,bar:0,announce:[]});await expect(status).toContainText('Updated');expect((await hdr()).status.every(text=>/^Updated \d\d:\d\d$/.test(text)),JSON.stringify((await hdr()).status)).toBe(true);
 // 2. A tap: cash 503 once. The bar and percentage stay through the hold and the retry (never dropped and shown again), and the region
 // announces "Syncing…" once and then the time once.
 await reset();posts.length=0;failTimes.cash=1;await refresh.click();await expect(progress).toBeVisible();await expect.poll(cashPosts).toBe(1);
 await page.waitForTimeout(1500);await expect(progress,'the bar is held during the quiet retry').toBeVisible();await expect(status).not.toContainText('Updated');await expect(status).not.toContainText('not updated');
 await page.clock.fastForward(1500);await expect.poll(cashPosts,{timeout:8000}).toBe(2);await expect(status).toContainText('Updated');await expect(progress).toHaveCount(0);
 await expect.poll(async()=>(await hdr()).announce.length).toBe(2);
 const tap=await hdr();expect(tap.warnings).toBe(0);expect(tap.announce[0]).toBe('Syncing…');expect(tap.announce[1]).toMatch(/^Updated \d\d:\d\d$/);expect(tap.status.some(text=>/not updated|failed/i.test(text))).toBe(false);
 await page.clock.fastForward(5000);await expect.poll(()=>region.textContent(),{timeout:7000}).toBe('');
 // 3. Two 503s in a row on a tap: the warning appears once, after the retry, with one announcement of it.
 await reset();posts.length=0;failTimes.cash=2;await refresh.click();await expect.poll(cashPosts).toBe(1);await page.waitForTimeout(1500);await expect(status).not.toContainText('not updated');
 await page.clock.fastForward(1500);await expect.poll(cashPosts,{timeout:8000}).toBe(2);await expect(status).toHaveText(/^Cash not updated/);await page.waitForTimeout(800);
 const two=await hdr();expect(two.warnings).toBe(1);expect(two.announce.filter(text=>/^Cash not updated/.test(text))).toHaveLength(1);expect(cashPosts()).toBe(2);
 // 4. A tap after the failure succeeds and returns the time.
 await reset();posts.length=0;await refresh.click();await expect(status).toContainText('Updated');
});
