import {test,expect,type Page} from './fixtures/test';
import {chooseLanguagePreservingForm,routeSyntheticPreferences,paymentPosted,leavePayment,paymentScope,paymentQueued} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
import {mkdirSync} from 'node:fs';
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=7100+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/unified-independent-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(45000);
// Explicit synthetic auth/HTTP seams; this file never claims actual Firebase SDK/offline worker proof.
const auth=`let listener;const user={uid:'unified-independent-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('unified-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('unified-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('unified-owner');listener(null)};`;
const borrower={id:'uni-B',displayName:'Unified ผู้กู้จำลอง / Synthetic borrower',borrowerDisplayName:'Unified ผู้กู้จำลอง / Synthetic borrower',status:'not_paid',amountDue:'215',amountCollected:'0',amountRemaining:'215',hasActiveLoan:true,outstandingPrincipal:'230',totalProfitEarned:'0'};
const primary=[{id:'uni-new-z',chargeDate:'2026-10-08',loanDisplayKey:'Newest Z / เงินกู้จำลอง',principalRemaining:'80',interestRemaining:'20',amountRemaining:'100'},{id:'uni-new-a',chargeDate:'2026-10-08',loanDisplayKey:'Newest A / เงินกู้จำลอง',principalRemaining:'60',interestRemaining:'10',amountRemaining:'70'},{id:'uni-old',chargeDate:'2026-10-07',loanDisplayKey:'Older / เงินกู้จำลอง',principalRemaining:'40',interestRemaining:'5',amountRemaining:'45'},{id:'uni-future',chargeDate:'2026-10-09',loanDisplayKey:'Future / เงินกู้จำลอง',principalRemaining:'50',interestRemaining:'7',amountRemaining:'57'}];
const fillers=Array.from({length:30},(_,i)=>({id:'uni-fill'+i,chargeDate:'2026-10-09',loanDisplayKey:'Future filler '+i,principalRemaining:'1',interestRemaining:'0',amountRemaining:'1'}));
const rows=[...primary,...fillers];
const draft={ok:true,mode:'dev-owner-testing',scope:'all',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',borrower:{id:borrower.id,displayName:borrower.displayName},accounts:[{id:'uni-A',label:'Synthetic receiving account'},{id:'uni-A2',label:'Second synthetic account'}]};
const plan=(row:typeof primary[number],p:string,i:string)=>({chargeId:row.id,principal:p,interest:i,expectedPrincipalRemaining:row.principalRemaining,expectedInterestRemaining:row.interestRemaining,chargeDate:row.chargeDate});
type State={dispatchOrder:string[],posts:any[],autos:any[],reviews:any[],holdAuto:boolean,holdReview:boolean,releaseAuto?:()=>void,releaseReview?:()=>void,reviewStatus:number,lost:boolean,reviewRows?:typeof rows};
async function setup(page:Page,{preferred,keepEmpty=false}:{preferred?:string;keepEmpty?:boolean}={}){
 const state:State={dispatchOrder:[],posts:[],autos:[],reviews:[],holdAuto:false,holdReview:false,reviewStatus:200,lost:false};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const u=new URL(r.request().url()),charges=u.pathname.endsWith('/charges'),upcoming=u.pathname.endsWith('/upcoming');return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:draft.businessDate,timezone:'Asia/Bangkok',asOf:draft.asOf,items:upcoming?[]:charges?primary.map(x=>({...x,loanId:'uni-L',paymentStatus:'ยังไม่ชำระ',paymentDate:null,totalPaid:'0',receivedToday:'0'})):[borrower],borrower,nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(path.includes('/payment-drafts/')){
   if(path.endsWith('/auto-assign')){const body=r.request().postDataJSON();state.autos.push(body);if(state.holdAuto)await new Promise<void>(resolve=>state.releaseAuto=resolve);let remain=BigInt(body.amountReceived);const allocations=[];for(const row of [primary[0],primary[1],primary[2]]){const interest=remain<BigInt(row.interestRemaining)?remain:BigInt(row.interestRemaining);remain-=interest;const principal=remain<BigInt(row.principalRemaining)?remain:BigInt(row.principalRemaining);remain-=principal;if(principal+interest>0n)allocations.push(plan(row,principal.toString(),interest.toString()))}return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges:rows,allocations,amountReceived:body.amountReceived,allocated:(BigInt(body.amountReceived)-remain).toString(),unallocated:remain.toString(),nextCursor:null})}).catch(()=>{})}
   if(path.endsWith('/review')){const body=r.request().postDataJSON();state.reviews.push(body);if(state.holdReview)await new Promise<void>(resolve=>state.releaseReview=resolve);return r.fulfill({status:state.reviewStatus,contentType:'application/json',body:JSON.stringify(state.reviewStatus===200?{...draft,charges:rows.filter(row=>(body.allocations?.map((line:any)=>line.chargeId)??body.selectedChargeIds).includes(row.id)),allocations:body.allocations,total:body.amountReceived,nextCursor:null}:{ok:false,code:'plan_changed',charges:state.reviewRows??rows,businessDate:draft.businessDate})}).catch(()=>{})}
   const cursor=Number(u.searchParams.get('cursor')||0);return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,...(preferred?{preferredReceivingAccountId:preferred}:{}),charges:rows.slice(cursor,cursor+25),nextCursor:cursor+25<rows.length?String(cursor+25):null})});
  }
  if(path.endsWith('/payments'))return r.fulfill({contentType:'application/json',body:'{"ok":true,"items":[],"nextCursor":null}'});
  if(/\/api\/payment-commands\/[^/]+$/.test(path)&&r.request().method()==='GET')state.dispatchOrder.push('status');
  if(path.endsWith('/api/payment-commands')&&r.request().method()==='POST'){state.dispatchOrder.push('post');state.posts.push(r.request().postDataJSON());if(state.lost)return r.abort('failed');return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-unified',code:null,recordedAt:draft.asOf}})});}
  return r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"unresolved","safeToUseNewRequestId":false}'});
 });
 await routeSyntheticPreferences(page);await page.route('https://mw-credit-app-command-dev-test.run.app/api/dashboard',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})}));await page.goto(base);await expect(page.getByRole('button',{name:/Google/})).toBeVisible();await page.getByRole('button',{name:/Google/}).click();await chooseLanguagePreservingForm(page,'EN');await page.getByRole('button',{name:'Collection',exact:true}).click();await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toBeVisible();const account=page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});/* R231: the account always opens empty. */await expect(account).toHaveValue('');if(!keepEmpty)await account.selectOption('uni-A');return state;
}
const rowFor=(page:Page,key:string)=>page.locator('.payment-allocation-row').filter({hasText:key});
async function manual(page:Page){await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('130');await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('80');await rowFor(page,'Future /').getByRole('textbox',{name:/Principal for/}).fill('50');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled()}
async function drafts(page:Page){return page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'unified-independent-owner'}).list('draft')})}

for(const width of [1440,390,320])test(`U10 compact top amount and persistent summary while the allocation list scrolls ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:900});const s=await setup(page);await manual(page);
 for(const language of ['EN','ไทย'] as const){await chooseLanguagePreservingForm(page,language);const top=page.getByRole('textbox',{name:new RegExp('^'+(language==='EN'?'Amount received':'ยอดรับชำระ')+'(?: \\*)?$')});await expect(page.locator('.header-load-status')).toHaveCount(0);await expect(page.locator('.collection-update')).toHaveAttribute('aria-busy','false');await top.scrollIntoViewIfNeeded();const summary=page.locator('.allocation-summary'),before=await summary.boundingBox();expect(before!.y).toBeGreaterThanOrEqual(0);expect(before!.y+before!.height).toBeLessThan(900);const region=page.getByRole('region',{name:language==='EN'?'Payment allocation':'จัดสรรการรับชำระ',exact:true});if(width>1050){const bounds=await region.boundingBox();expect(bounds!.height).toBeLessThan(650);await region.evaluate(e=>e.scrollTop=e.scrollHeight);const after=await summary.boundingBox();expect(after!.y).toBe(before!.y);expect(await region.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);}else{/* APP-UX-RECEIVE-02: phones scroll the sheet (R225 B4), not a nested list; the summary stays pinned under the sheet's bar. */expect(await region.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThanOrEqual(1);const sheet=page.locator('dialog.payment-sheet');/* Scroll 200px past the point where the summary sticks (a fixed 600px fell short when the Thai text above it wraps to more lines), then read until two frames agree. */await sheet.evaluate(e=>{const m=e.querySelector('.allocation-summary')!.getBoundingClientRect(),box=e.getBoundingClientRect();e.scrollTop+=m.top-box.top+200});const gap=()=>sheet.evaluate(e=>new Promise<number>(resolve=>requestAnimationFrame(()=>{const b=e.querySelector('.sheet-bar')!.getBoundingClientRect(),m=e.querySelector('.allocation-summary')!.getBoundingClientRect();resolve(Math.round((m.top-b.bottom)*10)/10)})));let previous=await gap(),current=await gap();for(let i=0;i<20&&current!==previous;i++){previous=current;current=await gap()}expect(Math.abs(current)).toBeLessThanOrEqual(1);}expect(await page.locator('body').evaluate(e=>e.scrollWidth)).toBeLessThanOrEqual(width);await region.evaluate(e=>e.scrollTop=0);mkdirSync('test-results/r052-unified-receiving',{recursive:true});await page.screenshot({path:`test-results/r052-unified-receiving/independent-top-${info.project.name}-${width}-${language==='EN'?'en':'th'}.png`});}
 expect(s.posts).toHaveLength(0);
});

test('U3/U4 exact manual future and amount changes keep splits and block inequality/caps',async({page})=>{
 const s=await setup(page);await manual(page);await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('129');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('130');await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('81');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('80');await page.getByRole('combobox',{name:/^Payment method(?: \*)?$/}).selectOption('Cash');await page.getByRole('textbox',{name:/^Notes(?: \*)?$/}).fill('manual ไทย\nfuture exact');await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeEnabled();expect(s.reviews[0].amountReceived).toBe('130');expect(s.reviews[0].allocations).toHaveLength(2);expect(s.reviews[0].allocations).toEqual(expect.arrayContaining([expect.objectContaining({chargeId:'uni-new-z',principal:'80',interest:'0'}),expect.objectContaining({chargeId:'uni-future',principal:'50',interest:'0'})]));expect(s.posts).toHaveLength(0);await page.getByRole('button',{name:/^Confirm payment$/i}).click();await paymentPosted(page);expect(s.posts).toHaveLength(1);expect(s.posts[0]).toMatchObject({schemaVersion:11,paymentMethod:'Cash',bankReference:null,transferTime:null,notes:'manual ไทย\nfuture exact',amountReceived:'130'});expect(s.posts[0]).not.toHaveProperty('allocationMethod');expect(s.posts[0]).not.toHaveProperty('selectedChargeIds');
});

test('U2/U10 Auto fills same editable plan and replacement requires explicit confirmation',async({page})=>{
 const s=await setup(page);await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('130');await page.getByRole('button',{name:'Auto-assign',exact:true}).click();await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Interest for/})).toHaveValue('20');await expect(rowFor(page,'Newest A').getByRole('textbox',{name:/Principal for/})).toHaveValue('20');await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('70');await rowFor(page,'Newest A').getByRole('textbox',{name:/Principal for/}).fill('30');let prompted=false;page.once('dialog',async dialog=>{prompted=true;await dialog.dismiss()});await page.getByRole('button',{name:'Auto-assign',exact:true}).click();expect(prompted).toBe(true);await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('70');expect(s.posts).toHaveLength(0);
});

test('U11 delayed Auto cannot replace a newer manual edit',async({page})=>{
 const s=await setup(page);await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('130');s.holdAuto=true;await page.getByRole('button',{name:'Auto-assign',exact:true}).click();await expect.poll(()=>!!s.releaseAuto).toBe(true);await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('70');s.holdAuto=false;s.releaseAuto!();await expect(page.locator('.topbar')).toContainText('Ready');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('70');expect(s.posts).toHaveLength(0);
});

test('U5/U11 immediate held review uses only header busy and stale result cannot enable Confirm',async({page})=>{
 const s=await setup(page);await manual(page);s.holdReview=true;await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeVisible();await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeDisabled();await expect(page.locator('.topbar')).toContainText('Loading');await expect(page.locator('main').getByText(/^Loading…$|Checking current|Checking saved/)).toHaveCount(0);s.reviewStatus=409;s.holdReview=false;s.releaseReview!();await expect(paymentScope(page).getByRole('alert')).toContainText(/plan changed/i);await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toHaveCount(0);await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');expect(s.posts).toHaveLength(0);
});

test('U10/U11 autosave retains exact plan/account/method/Thai Notes and reconnect never posts',async({page,context})=>{
 const s=await setup(page);await manual(page);await page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/}).selectOption('uni-A2');await page.getByRole('combobox',{name:/^Payment method(?: \*)?$/}).selectOption('Cash');await page.getByRole('textbox',{name:/^Notes(?: \*)?$/}).fill('preserved ไทย\noffline plan');await expect.poll(async()=> (await drafts(page))[0]?.value?.received).toBe('130');const saved=(await drafts(page))[0].value;expect(saved).toMatchObject({received:'130',account:'uni-A2',accountChosen:true,paymentMethod:'Cash',notes:'preserved ไทย\noffline plan',allocations:[{chargeId:'uni-new-z',principal:'80',interest:'0',expectedPrincipalRemaining:'80',expectedInterestRemaining:'20'},{chargeId:'uni-future',principal:'50',interest:'0'}]});await context.setOffline(true);await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/}).fill('79');await expect.poll(async()=> (await drafts(page))[0]?.value?.allocations.find((line:any)=>line.chargeId==='uni-new-z')?.principal).toBe('79');await context.setOffline(false);page.once('dialog',dialog=>void dialog.accept());await page.reload();await page.getByRole('button',{name:'Collection',exact:true}).click();await page.locator('.collection-tile-main').first().click();await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('79');/* R231: a draft account chosen by hand is restored. */await expect(page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/})).toHaveValue('uni-A2');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();expect(s.posts).toHaveLength(0);expect(s.autos).toHaveLength(0);
});

test('U6/U11 automatic unknown v6 retry preserves the frozen exact original payload',async({page,context})=>{
 const s=await setup(page);await manual(page);s.lost=true;await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeEnabled();await page.getByRole('button',{name:/^Confirm payment$/i}).click();await paymentQueued(page);await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toHaveCount(0);await expect.poll(()=>s.posts.length).toBeGreaterThanOrEqual(2);await context.setOffline(true);const original=s.posts[0];expect(s.posts.every(value=>JSON.stringify(value)===JSON.stringify(original))).toBe(true);expect(s.dispatchOrder.slice(0,4)).toEqual(['status','post','status','post']);const pending=await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'unified-independent-owner'}).list('pending')});expect(pending).toHaveLength(1);expect(pending[0].value.command).toEqual(original);
});

test('U5 explicit current-balance adoption preserves paid plan and requires fresh review',async({page})=>{
 const s=await setup(page);await manual(page);s.reviewStatus=409;s.reviewRows=rows.map(row=>row.id==='uni-new-z'?{...row,principalRemaining:'85',amountRemaining:'105'}:row);await page.getByRole('button',{name:'Review Payment',exact:true}).click();await page.getByRole('button',{name:'Use Current Balances',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toHaveValue('130');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toHaveCount(0);s.reviewStatus=200;await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toBeEnabled();expect(s.reviews).toHaveLength(2);expect(s.reviews[1].allocations.find((line:any)=>line.chargeId==='uni-new-z')).toMatchObject({principal:'80',interest:'0',expectedPrincipalRemaining:'85'});expect(s.posts).toHaveLength(0);
});
for(const scenario of ['over-cap','missing'])test('U5 adopted '+scenario+' line preserves money but blocks Review',async({page})=>{
 const s=await setup(page);await manual(page);s.reviewStatus=409;s.reviewRows=scenario==='over-cap'?rows.map(row=>row.id==='uni-new-z'?{...row,principalRemaining:'79',amountRemaining:'99'}:row):rows.filter(row=>row.id!=='uni-future');await page.getByRole('button',{name:'Review Payment',exact:true}).click();await page.getByRole('button',{name:'Use Current Balances',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toHaveValue('130');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await expect(rowFor(page,'Future /').getByRole('textbox',{name:/Principal for/})).toHaveValue('50');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();expect(s.posts).toHaveLength(0);
});

test('U11 late409 after scope cancellation cannot expose adoption or Confirm',async({page})=>{
 const s=await setup(page);await manual(page);s.holdReview=true;s.reviewStatus=409;await page.getByRole('button',{name:'Review Payment',exact:true}).click();await expect.poll(()=>!!s.releaseReview).toBe(true);await leavePayment(page);s.holdReview=false;s.releaseReview!();await expect(page.getByRole('button',{name:'Receive Payment',exact:true})).toBeVisible();await expect(page.locator('.topbar')).toContainText('Ready');await expect(page.getByRole('button',{name:'Use Current Balances',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toHaveCount(0);expect(s.posts).toHaveLength(0);
});

test('U10 old unsent v5 draft converts only with fresh components and visible review notice',async({page})=>{
 const s=await setup(page);await leavePayment(page);await page.evaluate(async row=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');const repo=ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'unified-independent-owner'});await repo.saveDraft('uni-B',{formVersion:5,notes:'legacy ไทย',account:'uni-A2',paymentMethod:'Net-off at Disbursement',selectionRows:[{...row,principalRemaining:undefined,interestRemaining:undefined}],selectedChargeIds:[row.id],allMode:false,scope:'all',image:null})},primary[0]);await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(paymentScope(page).getByRole('alert')).toContainText('conversion review');await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toHaveValue('100');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Principal for/})).toHaveValue('80');await expect(rowFor(page,'Newest Z').getByRole('textbox',{name:/Interest for/})).toHaveValue('20');expect(s.reviews[0]).toMatchObject({selectedChargeIds:['uni-new-z'],allocationMethod:'Single Full'});await expect(page.getByRole('textbox',{name:/^Notes(?: \*)?$/})).toHaveValue('legacy ไทย');/* R231: a draft saved before R231 may hold the borrower default: its account restores blank. */const account=page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});await expect(account).toHaveValue('');const method=page.getByRole('combobox',{name:/^Payment method(?: \*)?$/});await expect(method.locator('option').filter({hasText:'Net-off at Disbursement'})).toHaveCount(0);await expect(method).toHaveValue('');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();expect((await drafts(page))[0].value.paymentMethod).toBe('Net-off at Disbursement');await method.selectOption('Cash');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeDisabled();await account.selectOption('uni-A2');await expect(page.getByRole('button',{name:'Review Payment',exact:true})).toBeEnabled();expect(s.posts).toHaveLength(0);await expect(page.getByRole('button',{name:/^Confirm payment$/i})).toHaveCount(0);
});

test('U10 submitted old v5 pending is never converted and automatically retries exact original UUID',async({page,context})=>{
 const s=await setup(page);await leavePayment(page);s.lost=true;const old={schemaVersion:5,requestId:'ca7762ab-4e22-4b46-b7fc-6fac1981c6a3',borrowerId:'uni-B',selectedChargeIds:['uni-new-z'],cashAccountId:'uni-A',paymentDate:draft.businessDate,amountReceived:'100',paymentMethod:'Net-off at Disbursement',allocationMethod:'Single Full',notes:'submitted old',receiptId:null};await page.evaluate(async command=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'unified-independent-owner'}).savePending(command.requestId,command);window.dispatchEvent(new Event('mw-offline-saved'))},old);await expect.poll(()=>s.posts.length).toBeGreaterThanOrEqual(2);await context.setOffline(true);expect(s.posts.every(command=>JSON.stringify(command)===JSON.stringify(old))).toBe(true);expect(s.dispatchOrder.slice(0,4)).toEqual(['status','post','status','post']);expect(s.reviews).toHaveLength(0);await expect(page.getByRole('button',{name:'Use Current Balances',exact:true})).toHaveCount(0);
});
// R075 follow-up (owner iPhone report): recognition-filled receiving page at 390px never overflows sideways, the
// sticky summary sits flush under the header (also after a padding-only header change such as the startup update
// status line), Auto-assign that finds no due charges says so, and the slip transfer time is carried without a field.
async function recognizeSlip(page:Page,suggestion:Record<string,unknown>,{emptyAuto=false,warnings=[{code:'reference_exists'}] as {code:string}[]}={}){
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{const p=new URL(r.request().url()).pathname;
  if(p.endsWith('/recognition'))return r.fulfill({json:{ok:true,status:'recognized',provider:'gemini',model:'synthetic-flash',suggestion:{paymentMethod:'Bank Transfer',...suggestion},warnings}});
  if(p.includes('/receipts/')&&r.request().method()==='POST')return r.fulfill({json:{ok:true,receipt:{receiptId:p.split('/').at(-1)}}});
  if(emptyAuto&&p.endsWith('/auto-assign'))return r.fulfill({json:{...draft,charges:[],allocations:[],amountReceived:'1600',allocated:'0',unallocated:'1600'}});
  return r.fallback()});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ZkAAAAASUVORK5CYII=','base64');
 await page.locator('.receipt-control input[type=file]').setInputFiles({name:'slip.png',mimeType:'image/png',buffer:png});
 await expect(page.locator('.receipt-status.recognition-note').filter({hasText:'From slip'})).toBeVisible({timeout:15000});
}
test('R075 iPhone width: recognized receiving page has no horizontal overflow and the summary sticks flush under the header',async({page})=>{
 await page.setViewportSize({width:390,height:800});const s=await setup(page);
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:'uni-A2',bankReference:'AB12345678901234567890CDEFGHIJKLMNOPQRSTUVWXYZ0123456789',paymentDate:'2026-10-08',transferTime:'09:41'});
 // R231: attaching the slip emptied the account picked in setup, so the slip's account fills it (no mismatch).
 await expect(page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/})).toHaveValue('uni-A2');await expect(page.getByRole('button',{name:'Use Slip Account'})).toHaveCount(0);await expect(page.getByText('This reference is already on a recorded payment.')).toBeVisible();
 await expect(page.locator('input[type=time]')).toHaveCount(0);await expect(page.locator('.receipt-status.recognition-note').filter({hasText:'From slip'})).not.toContainText('time');
 await expect.poll(()=>s.autos.length).toBe(1);
 const overflow=()=>page.evaluate(()=>({doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,width:window.innerWidth,clip:getComputedStyle(document.documentElement).overflowX,overscroll:getComputedStyle(document.documentElement).overscrollBehaviorX}));
 const o=await overflow();expect(o.doc).toBeLessThanOrEqual(o.width);expect(o.body).toBeLessThanOrEqual(o.width);expect(o.clip).toBe('clip');expect(o.overscroll).toBe('none');
 // R225 B4: at 390 px receiving is a sheet; the summary sticks under the sheet's bar as the sheet scrolls.
 const flush=async()=>{await page.evaluate(()=>{document.querySelector('dialog.payment-sheet')!.scrollTop=600});await expect.poll(()=>page.evaluate(()=>Math.round(document.querySelector('dialog.payment-sheet .allocation-summary')!.getBoundingClientRect().top-document.querySelector('dialog.payment-sheet .sheet-bar')!.getBoundingClientRect().bottom))).toBe(0)};
 await flush();
 // A padding-only header change (the startup "Checking app…" line) must re-measure both ways.
 await page.evaluate(()=>{const status=document.createElement('span');status.className='app-update-status';status.id='synthetic-status';status.textContent='Checking app…';document.querySelector('.topbar .live-header-actions')!.prepend(status)});await flush();
 await page.evaluate(()=>document.getElementById('synthetic-status')!.remove());await flush();
 await expect.poll(async()=>(await drafts(page))[0]?.value.transferTime).toBe('09:41');
 await page.getByRole('button',{name:'Remove Receipt'}).click();await expect.poll(async()=>(await drafts(page))[0]?.value.transferTime).toBe('');
});
test('R075 slip Auto-assign that finds no due charges says so instead of leaving ฿0 allocated silently',async({page})=>{
 await page.setViewportSize({width:390,height:800});await setup(page);
 await recognizeSlip(page,{amountReceived:'1600',cashAccountId:null,bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'10:05'},{emptyAuto:true});
 await expect(page.locator('.receipt-status.recognition-note').filter({hasText:'From slip'})).toContainText('Auto-assign found no charges due by today — allocate below.');
 await expect(page.locator('.allocation-summary output')).toContainText('Allocated฿0');
 // R231: no recipient number on the slip: the account (emptied by the attach) stays empty with the not-read note.
 await expect(page.getByText('Account not read from slip — choose the receiving account.')).toBeVisible();await expect(page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/})).toHaveValue('');
});
// R076 (owner PROD report) and R231 (owner, 21 December 2026; incident: an 800 payment sent to Lisa recorded under SCB
// because the borrower default stayed selected after an unmatched read): the account starts empty and is never the
// borrower default; attaching a slip empties it; the slip's matched account fills it; an account picked while the slip is
// read stays with a visible mismatch note; an unread (unmatched, ambiguous or failed) account stays empty with an alert
// note and Review disabled until it is chosen; every recognition message sits directly above the receipt preview.
const accountSelect=(page:Page)=>page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});
const referenceBox=(page:Page)=>page.locator('input.slip-reference');
const reviewPayment=(page:Page)=>page.getByRole('button',{name:'Review Payment',exact:true});
const slipBanner=(page:Page)=>page.locator('.receipt-status.recognition-note').filter({hasText:'From slip'});
const accountNotRead='Account not read from slip — choose the receiving account.',referenceNotRead='Reference not read from slip — enter it or leave empty.';
const slipFile=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7ZkAAAAASUVORK5CYII=','base64');
async function aboveReceipt(page:Page,message:ReturnType<Page['locator']>){
 expect(await message.evaluate(node=>!!(node.compareDocumentPosition(document.querySelector('.receipt-control')!)&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
 const [note,image]=[await message.boundingBox(),await page.locator('.payment-receipt-preview').boundingBox()];expect(note!.y+note!.height).toBeLessThanOrEqual(image!.y);
}
async function confirmPosted(page:Page,s:State){await reviewPayment(page).click();await page.getByRole('button',{name:/^Confirm payment$/i}).click();await paymentPosted(page);await expect.poll(()=>s.posts.length).toBe(1);return s.posts[0]}
test('R231 a draft still carrying preferredReceivingAccountId opens with an empty account and Review disabled; the recognized slip fills it',async({page})=>{
 const s=await setup(page,{preferred:'uni-A',keepEmpty:true});await expect(accountSelect(page)).toHaveValue('');
 await page.getByRole('textbox',{name:/^Amount received(?: \*)?$/}).fill('160');await page.getByRole('button',{name:'Auto-assign',exact:true}).click();await expect(page.locator('.allocation-summary output')).toContainText('Allocated฿160');
 await expect(reviewPayment(page)).toBeDisabled();await expect(page.locator('#review-help')).toContainText('choose a receiving account');
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:'uni-A2',bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'});
 await expect(accountSelect(page)).toHaveValue('uni-A2');await expect(slipBanner(page)).toContainText('account, reference, date.');await expect(slipBanner(page)).not.toContainText('Not read');
 await expect(page.locator('p.receipt-status.recognition-note')).toHaveAttribute('data-tone','success');
 await expect(page.getByRole('button',{name:'Use Slip Account'})).toHaveCount(0);await expect(page.getByText(accountNotRead)).toHaveCount(0);await expect(accountSelect(page)).not.toHaveAttribute('aria-invalid','true');
 await aboveReceipt(page,slipBanner(page));
 expect(await confirmPosted(page,s)).toMatchObject({cashAccountId:'uni-A2',bankReference:'SYN1234567'});
});
test('R231 an account picked while the slip is read stays, with the mismatch note and Use Slip Account; Review waits for the read',async({page})=>{
 await setup(page,{keepEmpty:true});let release!:()=>void;const held=new Promise<void>(resolve=>release=resolve);
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{const p=new URL(r.request().url()).pathname;
  if(p.endsWith('/recognition')){await held;return r.fulfill({json:{ok:true,status:'recognized',provider:'gemini',suggestion:{paymentMethod:'Bank Transfer',amountReceived:'160',cashAccountId:'uni-A2',bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'},warnings:[]}}).catch(()=>{})}
  if(p.includes('/receipts/')&&r.request().method()==='POST')return r.fulfill({json:{ok:true,receipt:{receiptId:p.split('/').at(-1)}}});
  return r.fallback()});
 await page.locator('.receipt-control input[type=file]').setInputFiles({name:'slip.png',mimeType:'image/png',buffer:slipFile});
 await expect(page.locator('p.receipt-status')).toContainText(/reading slip/i);await accountSelect(page).selectOption('uni-A');await expect(reviewPayment(page)).toBeDisabled();
 release();await expect(slipBanner(page)).toBeVisible({timeout:15000});
 await expect(accountSelect(page)).toHaveValue('uni-A');await expect(slipBanner(page)).not.toContainText('account');
 const mismatch=page.locator('.recognition-note').filter({hasText:'Slip shows a different account: Second synthetic account.'});await expect(mismatch).toBeVisible();
 await expect.poll(async()=>(await page.locator('.allocation-summary output').textContent())??'').toContain('Allocated฿160');await expect(reviewPayment(page)).toBeEnabled();
 await mismatch.getByRole('button',{name:'Use Slip Account'}).click();await expect(accountSelect(page)).toHaveValue('uni-A2');await expect(mismatch).toHaveCount(0);
});
for(const [code,extra] of [['account_unmatched',''],['account_ambiguous',' (matches more than one account)']])test('R231 '+code+' leaves the account empty with the not-read note and Review disabled; a hand pick enables Review and is posted',async({page})=>{
 // The account picked in setup (before the slip) is emptied by the attach.
 const s=await setup(page);await expect(accountSelect(page)).toHaveValue('uni-A');
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:null,bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'},{warnings:[{code}]});
 const text=accountNotRead.replace(' —',extra+' —'),note=page.locator('.recognition-note.slip-not-read[role=status]').filter({hasText:text});
 await expect(note).toBeVisible();await expect(accountSelect(page)).toHaveValue('');await expect(accountSelect(page)).toHaveAttribute('aria-invalid','true');
 // The note follows the Receiving account field; the banner names what was not read, in the warning tone, above the preview.
 expect(await note.evaluate(node=>node.previousElementSibling?.querySelector('.field-title')?.textContent)).toBe('Receiving account');
 await expect(slipBanner(page)).toContainText('amount, reference, date. Check before review. Not read: account.');await expect(page.locator('p.receipt-status.recognition-note')).toHaveAttribute('data-tone','warning');await aboveReceipt(page,slipBanner(page));
 await expect.poll(async()=>(await page.locator('.allocation-summary output').textContent())??'').toContain('Allocated฿160');await expect(reviewPayment(page)).toBeDisabled();
 await accountSelect(page).selectOption('uni-A2');await expect(note).toHaveCount(0);await expect(accountSelect(page)).not.toHaveAttribute('aria-invalid','true');await expect(reviewPayment(page)).toBeEnabled();
 // OCR-UX-18: once picked by hand the summary says so, in the neutral tone.
 await expect(slipBanner(page)).toContainText('Check before review. Account chosen by hand.');await expect(slipBanner(page)).not.toContainText('Not read');await expect(page.locator('p.receipt-status.recognition-note')).toHaveAttribute('data-tone','success');
 // OCR-UX-16: the review names the hand choice with the Receiving account row.
 await reviewPayment(page).click();await expect(page.locator('.selected-payment p.field-summary').filter({hasText:'Receiving account'}).locator('.slip-by-hand')).toHaveText('Account chosen by hand (not from slip).');
 await page.getByRole('button',{name:/^Confirm payment$/i}).click();await paymentPosted(page);await expect.poll(()=>s.posts.length).toBe(1);expect(s.posts[0].cashAccountId).toBe('uni-A2');
});
test('R231 slip A recognized, then an unreadable slip B: account and reference are emptied with their notes',async({page})=>{
 await setup(page);
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:'uni-A2',bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'});
 await expect(accountSelect(page)).toHaveValue('uni-A2');await expect(referenceBox(page)).toHaveValue('SYN1234567');
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',r=>new URL(r.request().url()).pathname.endsWith('/recognition')?r.fulfill({status:503,json:{ok:false,status:'unavailable'}}):r.fallback());
 await page.getByRole('button',{name:'Remove Receipt'}).click();
 await page.locator('.receipt-control input[type=file]').setInputFiles({name:'slip-b.png',mimeType:'image/png',buffer:slipFile});
 await expect(page.locator('p.receipt-status')).toContainText('Slip not read — enter details manually.');
 await expect(accountSelect(page)).toHaveValue('');await expect(referenceBox(page)).toHaveValue('');
 await expect(page.getByText(accountNotRead)).toBeVisible();await expect(page.getByText(referenceNotRead)).toBeVisible();/* OCR-UX-17: the optional reference is noted neutrally, never marked invalid. */await expect(page.locator('.recognition-note').filter({hasText:referenceNotRead})).not.toHaveClass(/slip-not-read/);await expect(referenceBox(page)).not.toHaveAttribute('aria-invalid','true');
 await expect(reviewPayment(page)).toBeDisabled();
 await referenceBox(page).fill('MINE123456');await expect(page.getByText(referenceNotRead)).toHaveCount(0);
});
test('R231 D1 removing a read slip empties the account and reference it filled; a hand-picked account and a typed reference stay',async({page})=>{
 await setup(page);
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:'uni-A2',bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'});
 await expect(accountSelect(page)).toHaveValue('uni-A2');await expect(referenceBox(page)).toHaveValue('SYN1234567');
 await expect.poll(async()=>(await page.locator('.allocation-summary output').textContent())??'').toContain('Allocated฿160');await expect(reviewPayment(page)).toBeEnabled();
 await page.getByRole('button',{name:'Remove Receipt'}).click();
 await expect(accountSelect(page)).toHaveValue('');await expect(referenceBox(page)).toHaveValue('');await expect(reviewPayment(page)).toBeDisabled();
 await expect(page.getByText(accountNotRead)).toHaveCount(0);
 // A second read slip, then a hand pick and a typed reference: Remove keeps both.
 await recognizeSlip(page,{amountReceived:'160',cashAccountId:'uni-A2',bankReference:'SYN1234567',paymentDate:'2026-10-08',transferTime:'09:41'});
 await accountSelect(page).selectOption('uni-A');await referenceBox(page).fill('MINE123456');
 await page.getByRole('button',{name:'Remove Receipt'}).click();
 await expect(accountSelect(page)).toHaveValue('uni-A');await expect(referenceBox(page)).toHaveValue('MINE123456');await expect(reviewPayment(page)).toBeEnabled();
});
test('R231 a draft saved before R231 restores a blank account, never the account it holds',async({page})=>{
 const s=await setup(page);await leavePayment(page);
 await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'unified-independent-owner'}).saveDraft('uni-B',{formVersion:6,domain:'payment',label:'Unified',notes:'pre-R231 ไทย',account:'uni-A2',selectionRows:[],selectedChargeIds:[],allMode:false,scope:'all',paymentMethod:'Bank Transfer',received:'',allocations:[],image:null,bankReference:'',transferTime:'',slipDate:null})});
 await page.getByRole('button',{name:'Receive Payment',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Notes(?: \*)?$/})).toHaveValue('pre-R231 ไทย');
 await expect(accountSelect(page)).toHaveValue('');expect(s.posts).toHaveLength(0);
});
