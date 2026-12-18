import {test,expect,type Page} from './fixtures/test';
import {spawn,type ChildProcess} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {openMore} from './live-controls';
import sharp from 'sharp';
// R202 Review page on a mocked command API (invented borrowers and slips only): a reviewer has the fifth bottom button with
// its count at 360 px, opens a request, sees the slip, approves it through the confirm step, waits for the agent and sees the
// result; a list read answered 403 leaves the four buttons. With REVIEW_SCREENS=<directory> one more test saves every screen
// in English and Thai for the UX review (skipped otherwise).
let server:ChildProcess;let base:string;let serverLog='';
const READ='https://mw-credit-app-read-dev-test.run.app',COMMAND='https://mw-credit-app-command-dev-test.run.app',CHAT='https://mw-credit-app-chat-dev-test.run.app';
test.beforeAll(async({},info)=>{
 const port=5900+info.workerIndex;base=`http://127.0.0.1:${port}`;
 server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-live-review-${port}-${Date.now()}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:READ,VITE_COMMAND_API_ORIGIN:COMMAND,VITE_COMMAND_MODE:'dev-owner-testing',VITE_CHAT_API_ORIGIN:CHAT},stdio:'pipe'});
 server.stdout?.on('data',data=>{serverLog+=String(data)});server.stderr?.on('data',data=>{serverLog+=String(data)});
 await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200);
});
test.afterAll(()=>server?.kill());test.afterEach(async({},info)=>{if(info.status!==info.expectedStatus)console.log(serverLog)});
const authMock=`let listener;export const browserLocalPersistence='local';export const inMemoryPersistence='memory';export const browserPopupRedirectResolver={};export function initializeAuth(a,o){if(o.persistence!=='local')throw Error('persistence');return {}};export function getAuth(){return {}};export async function setPersistence(a,p){if(p!=='local')throw Error('persistence');}export function onAuthStateChanged(a,fn){listener=fn;fn(null);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener({uid:'synthetic-reviewer',getIdToken:async()=>'synthetic-bearer'})};export async function signOut(){listener(null)};`;
const NOW='2026-12-03T07:00:00Z';
type Row=Record<string,any>;
const none={state:'none',code:null,outcome:null,requestedAt:null,completedAt:null,by:null,mine:false};
const ME={partnerId:'P-1',name:'Mint'},KAI={partnerId:'P-2',name:'Kai'};
const item=(id:string,over:Row={}):Row=>({id,kind:'approve',state:'open',createdAt:'2026-12-03T02:02:00Z',expiresAt:'2026-12-03T11:20:00Z',closedAt:null,updatedAt:'2026-12-03T02:02:00Z',hasImage:true,decision:none,answerable:true,codes:['yes','reject'],designationOpen:false,
 notice:{en:'Slip ฿1,100 from Somchai K.: approval needed',th:'สลิป ฿1,100 จาก Somchai K.: รออนุมัติ'},decided:null,result:null,
 facts:{borrowerId:'B-1',borrowerName:{en:'Somchai K.',th:'สมชาย ก.'},amount:'1100',transferAt:'2026-12-03 09:02',account:'KBank ••4821',bankReference:'015337090212345',lines:{en:['Borrower matched by payer name','Receiving account is ours','Not recorded before','฿500 more than what is due today (฿600)'],th:['ชื่อผู้โอนตรงกับผู้กู้','บัญชีรับเงินเป็นของเรา','ยังไม่เคยบันทึก','เกินยอดที่ครบกำหนดวันนี้ ฿500 (฿600)']},warnLines:{en:['฿500 more than what is due today (฿600)'],th:['เกินยอดที่ครบกำหนดวันนี้ ฿500 (฿600)']}},
 approvalAction:{en:'record the full ฿1,100 as Lump Sum',th:'บันทึกยอดเต็ม ฿1,100 เป็น Lump Sum'},choices:[],notes:{en:[],th:[]},flags:{unidentified:false,namedByReviewer:false,updated:false},...over});
const APPROVE='a'.repeat(64),OPTIONS='b'.repeat(64),CLOSE='c'.repeat(64),MANUAL='d'.repeat(64),HOLD='receipt-held:41';
const closed=(id:string,name:string,amount:string,closedAt:string,over:Row):Row=>item(id,{state:'closed',closedAt,codes:[],answerable:false,facts:{...item(id).facts,borrowerName:{en:name,th:name},amount},...over});
const rows=():Row[]=>[
 item(APPROVE),
 item(OPTIONS,{kind:'options',expiresAt:'2026-12-04T01:10:00Z',codes:['1','2','3','reject'],approvalAction:null,notice:{en:'Slip ฿5,000 from Nok S.: choose how to use ฿4,400',th:'สลิป ฿5,000 จาก Nok S.: เลือกวิธีใช้ยอด ฿4,400'},
  facts:{...item(OPTIONS).facts,borrowerId:'B-2',borrowerName:{en:'Nok S.',th:'นก ส.'},amount:'5000',remainder:'4400',dueFirst:{en:'Due today ฿600 is paid first.',th:'หักยอดครบกำหนดวันนี้ ฿600 ก่อน'},transferAt:'2026-12-03 08:10',lines:{en:['Loan: ฿20,000 (1 Nov, 10%)','Due today ฿600 is paid first.'],th:['สัญญา: ฿20,000 (1 พ.ย., 10%)','หักยอดครบกำหนดวันนี้ ฿600 ก่อน']}},
  choices:[{code:'1',label:{en:'pay forward: 4–10 Dec',th:'ชำระล่วงหน้า: 4–10 ธ.ค.'},short:{en:'pay forward',th:'ชำระล่วงหน้า'}},{code:'2',label:{en:'pay principal ฿4,400 → new interest ฿156/day',th:'ชำระเงินต้น ฿4,400 → ดอกเบี้ยใหม่ ฿156/วัน'},short:{en:'reduce principal',th:'ลดเงินต้น'}},{code:'3',label:{en:'recheck',th:'ตรวจใหม่'}},{code:'reject',label:{en:'Reject',th:'ปฏิเสธ'}}],
  notes:{en:['Referral rebate applies when the loan closes.'],th:['ส่วนลดผู้แนะนำจะใช้เมื่อปิดสัญญา']}}),
 item(CLOSE,{kind:'close',expiresAt:'2026-12-04T00:20:00Z',notice:{en:'Slip ฿12,400 from Ploy T.: loan close approval',th:'สลิป ฿12,400 จาก Ploy T.: รออนุมัติปิดสัญญา'},approvalAction:{en:'close loan ฿12,000 (20 Nov, 10%) now',th:'ปิดสัญญา ฿12,000 (20 พ.ย., 10%) ทันที'},
  facts:{...item(CLOSE).facts,borrowerId:'B-3',borrowerName:{en:'Ploy T.',th:'พลอย ท.'},amount:'12400',transferAt:'2026-12-03 07:20',lines:{en:['Pays off the loan in full'],th:['ชำระปิดสัญญาครบถ้วน']}}}),
 item(MANUAL,{kind:'manual',expiresAt:'2026-12-04T00:40:00Z',codes:['reject'],approvalAction:null,notice:{en:'Slip ฿2,750 from Art W.: record it in the app',th:'สลิป ฿2,750 จาก Art W.: บันทึกในแอป'},
  facts:{...item(MANUAL).facts,borrowerId:'B-4',borrowerName:{en:'Art W.',th:'อาร์ต ว.'},amount:'2750',transferAt:'2026-12-03 07:40',lines:{en:['The remainder settles a loan: record in the app'],th:['ยอดคงเหลือปิดสัญญาได้: บันทึกในแอป']}}}),
 item(HOLD,{kind:'hold',expiresAt:null,codes:['reject','designate'],designationOpen:true,approvalAction:null,notice:{en:'Held slip ฿800: borrower not known',th:'สลิปถูกพักไว้ ฿800: ไม่ทราบผู้กู้'},
  facts:{borrowerId:null,borrowerName:null,amount:'800',transferAt:'2026-12-03 09:10',account:'SCB ••9702',bankReference:'2026120309105502',reason:'UNIDENTIFIED',candidateIds:[],lines:{en:['We could not tell which borrower sent this slip.'],th:['ระบบไม่ทราบว่าผู้กู้รายใดส่งสลิปนี้']}}}),
 closed('e'.repeat(64),'Dao P.','600','2026-12-03T06:20:00Z',{decided:{...ME,channel:'app'},decision:{state:'accepted',code:'yes',outcome:null,requestedAt:'2026-12-03T06:19:30Z',completedAt:'2026-12-03T06:20:00Z',by:ME,mine:true},result:{status:'POSTED',en:'Payment recorded: ฿600.',th:'บันทึกการชำระแล้ว: ฿600'}}),
 closed('f'.repeat(64),'Beam T.','2000','2026-12-03T02:48:00Z',{decided:{...KAI,channel:'app'},result:{status:'UNKNOWN',en:'The result is not confirmed. It is being checked.',th:'ยังไม่ยืนยันผล กำลังตรวจสอบ'}}),
 closed('1'.repeat(64),'Noi R.','300','2026-12-03T02:30:00Z',{decided:{...KAI,channel:'instagram'},result:{status:'REJECTED',en:'Rejected. Nothing recorded.',th:'ปฏิเสธแล้ว ไม่ได้บันทึกรายการ'}}),
 closed('receipt-held:30','','450','2026-12-03T01:30:00Z',{kind:'hold',expiresAt:null,decided:{channel:'app'},decision:{state:'accepted',code:'reject',outcome:null,requestedAt:'2026-12-03T01:29:00Z',completedAt:'2026-12-03T01:30:00Z',by:KAI,mine:false},result:{status:'CLEARED'},facts:{borrowerId:null,borrowerName:null,amount:'450',reason:'UNIDENTIFIED',candidateIds:[],lines:{en:['We could not tell which borrower sent this slip.'],th:['ระบบไม่ทราบว่าผู้กู้รายใดส่งสลิปนี้']}}}),
 closed('2'.repeat(64),'Mai W.','900','2026-12-02T03:00:00Z',{decided:{channel:'automatic'},result:{status:'EXPIRED',en:'No answer in 24 hours. Nothing recorded.',th:'ไม่มีคำตอบใน 24 ชั่วโมง ไม่ได้บันทึกรายการ'}}),
];
// R215: Collection on the read API: two borrowers on today's board with one charge each; any other borrower (B-3, B-4) is not
// in Collection today and its details answer 404.
const BOARD:Row[]=[{id:'B-1',displayName:'Somchai K.',status:'not_paid',overdueDays:null,amountDue:'600',amountCollected:'0',amountRemaining:'600'},{id:'B-2',displayName:'Nok S.',status:'partially_paid',overdueDays:null,amountDue:'600',amountCollected:'200',amountRemaining:'400'}];
const chargeOf=(id:string):Row=>({id:'C-'+id,loanId:'L-'+id,loanDisplayKey:BOARD.find(row=>row.id===id)!.displayName+'-฿20,000-01/11-10%',chargeDate:'2026-12-03',paymentStatus:'รอชำระ',paymentDate:null,amountRemaining:'600',totalPaid:'0',receivedToday:'0'});
type Mock={items:Row[];listStatus:number;language:string;posts:Row[];itemReads:number;listReads:number;collectionReads:string[];decide:(id:string,body:Row,mock:Mock)=>{status:number;body:Row};afterRead?:(id:string,mock:Mock)=>void;imageStatus:number};
async function open(page:Page,over:Partial<Mock>={},width=360){
 const mock:Mock={items:rows(),listStatus:200,language:'English',posts:[],itemReads:0,listReads:0,collectionReads:[],imageStatus:200,
  decide:(id,body,state)=>{const row=state.items.find(entry=>entry.id===id)!;row.decision={state:'waiting',code:body.code,outcome:null,requestedAt:NOW,completedAt:null,by:ME,mine:true};return {status:200,body:{ok:true,requestId:body.requestId,status:'waiting',item:row}}},...over};
 const png=await sharp({create:{width:300,height:520,channels:3,background:'#eef3ee'}}).png().toBuffer();
 await page.setViewportSize({width,height:780});await page.clock.setFixedTime(new Date(NOW));
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'};
 const envelope={ok:true,source:'dev',businessDate:'2026-12-03',timezone:'Asia/Bangkok',asOf:NOW,horizonEnd:'2027-03-03',reviewRequired:false,nextCursor:null};
 await page.route(READ+'/**',r=>{const path=new URL(r.request().url()).pathname,json=(body:unknown,status=200)=>r.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(body)}).catch(()=>{});
  const detail=/^\/api\/collection\/([^/]+)\/(charges|upcoming)$/.exec(path);
  if(path==='/api/collection'){mock.collectionReads.push(path);return json({...envelope,items:BOARD})}
  if(detail){mock.collectionReads.push(path);const borrower=BOARD.find(row=>row.id===decodeURIComponent(detail[1]));if(!borrower)return json({ok:false,code:'not_found'},404);
   return json(detail[2]==='charges'?{...envelope,borrower,items:[chargeOf(borrower.id)]}:{...envelope,items:[{id:'U-'+borrower.id,dueDate:'2026-12-04',totalCharge:'600'}]})}
  return json({...envelope,items:[]})});
 await page.route(CHAT+'/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,threads:[],models:[],items:[]})}).catch(()=>{}));
 await page.route(COMMAND+'/**',async r=>{const request=r.request(),url=new URL(request.url()),json=(body:unknown,status=200)=>r.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(body)}).catch(()=>{});
  if(request.method()==='OPTIONS')return r.fulfill({status:204,headers:cors}).catch(()=>{});
  const review=/^\/api\/review-items(?:\/([^/]+)(?:\/(receipt|decision))?)?$/.exec(url.pathname);
  if(review){const id=review[1]?decodeURIComponent(review[1]):null,row=mock.items.find(entry=>entry.id===id);
   if(!id){mock.listReads++;return mock.listStatus===200?json({ok:true,reviewer:true,items:mock.items}):json({ok:false,code:mock.listStatus===403?'access_denied':'not_found'},mock.listStatus)}
   if(!row)return json({ok:false,code:'not_found'},404);
   if(review[2]==='receipt')return mock.imageStatus===200?r.fulfill({contentType:'image/png',headers:cors,body:png}).catch(()=>{}):json({ok:false,code:'receipt_unavailable'},mock.imageStatus);
   if(review[2]==='decision'){const body=request.postDataJSON();mock.posts.push({id,...body});const answer=mock.decide(id,body,mock);return json(answer.body,answer.status)}
   mock.itemReads++;const body={ok:true,item:structuredClone(row)};mock.afterRead?.(id,mock);return json(body)}
  if(url.pathname==='/api/preferences')return json({ok:true,item:{language:mock.language}});
  if(url.pathname==='/api/dashboard')return json({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]});
  if(url.pathname==='/api/borrower-options')return json({ok:true,accounts:[],referrers:[{id:'B-9',label:'นก ส.',description:'Nok S.',isReferrer:false}]});
  return json({ok:true,item:{language:null},items:[],accounts:[],dates:[],nextCursor:null})});
 await page.goto(base);await page.getByRole('button',{name:/^(Continue with Google|ดำเนินการต่อด้วย Google)$/}).click();
 await expect(navigation(page).getByRole('button').first()).toBeVisible();
 return mock;
}
// The bottom bar on a phone, the side navigation on a desktop (1440 px): getByRole sees only the one that is shown.
const navigation=(page:Page)=>page.locator('.live-bottom-nav,.live-vertical-nav');
const bar=(page:Page)=>page.locator('.live-bottom-nav button');
// R225 B5 (owner, Will; reverses B3 decision 5 for reviewers): a reviewer's phone has the Review tab with its count and Chat
// moves to More; the sidebar keeps its Review button. reviewTab is the button that shows Review as current and its count.
const reviewTab=(page:Page)=>navigation(page).getByRole('button',{name:/^Review/});
const countName=async(_page:Page,count:number)=>'Review, '+count+' to do';
const openReview=async(page:Page,thai=false)=>{const name=thai?/^ตรวจสลิป/:/^Review/;await navigation(page).getByRole('button',{name}).click();await expect(page.locator('.review-row').first()).toBeVisible()};
// The app's own back swipe, as a synthetic touch (tests/e2e/header-back-independent.spec.ts): never history.back().
async function swipeBack(page:Page){
 const touch=(type:string,x:number,y:number)=>page.locator('#main').evaluate((target,{type,x,y})=>{const make=()=>{const data={identifier:1,target,clientX:x,clientY:y};try{return new Touch(data)}catch{return data as unknown as Touch}};const point=make(),touches=type==='touchend'?[]:[point];let event:Event;
  try{event=new TouchEvent(type,{bubbles:true,cancelable:true,touches,changedTouches:[point]})}catch{event=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(event,{touches:{value:touches},changedTouches:{value:[point]}})}target.dispatchEvent(event)},{type,x,y});
 const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 const distance=page.viewportSize()!.width*.55;await settle();await touch('touchstart',30,300);await touch('touchmove',30+distance,300);await touch('touchend',30+distance,300);await expect(page.locator('[data-back-transition]')).toHaveCount(0);await settle();
}
const link=(page:Page)=>page.locator('.review-collection-link'),backToReview=(page:Page)=>page.getByRole('button',{name:'Back to Review'});

test('reviewer at 360 px: five buttons with the count on the Review tab, the slip, approve through the confirm step, the wait and the result',async({page})=>{
 const mock=await open(page);
 // The fourth button (Review, R225 B5: a reviewer's Chat is in More), its count and its accessible name; no label is cut or wraps at 360 px.
 await expect(bar(page)).toHaveCount(5);const button=page.locator('.live-bottom-nav').getByRole('button',{name:'Review, 5 to do'});await expect(button).toBeVisible();
 await expect(button.locator('.live-nav-count')).toHaveText('5');
 await expect(bar(page).locator('.live-nav-label')).toHaveText(['Dashboard','Collection','Borrowers','Review','More']);
 expect(await bar(page).evaluateAll(nodes=>nodes.map(node=>{const label=node.querySelector('.live-nav-label') as HTMLElement,box=node.getBoundingClientRect();return {fits:label.scrollWidth<=label.clientWidth,inside:box.left>=0&&box.right<=innerWidth+0.5,tall:box.height>=44}}))).toEqual(Array(5).fill({fits:true,inside:true,tall:true}));
 await openReview(page);
 // To do: requests by time left (the urgent one first), then the held slip; the count on the tab.
 await expect(page.getByRole('tab',{name:/^To Do/})).toHaveAttribute('aria-selected','true');await expect(page.locator('.review-tab-count')).toHaveText('5');
 await expect(page.locator('.review-row .review-row-main>strong')).toHaveText(['Somchai K.','Ploy T.','Art W.','Nok S.','Borrower not known']);
 await expect(page.locator(`.review-row[data-review-id="${MANUAL}"] .review-pill`)).toHaveText('Record in app');
 await expect(page.locator('.review-row').first().locator('.review-urgent')).toHaveText('4 h 20 min left');await expect(page.locator('.review-row').first().locator('.review-pill')).toHaveText('Approve');
 await expect(page.getByRole('heading',{name:'Held: Cannot Be Approved'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 // The request: the slip image, what was read from it, what approval records.
 await page.locator(`.review-row[data-review-id="${APPROVE}"]`).click();
 await expect(page.getByRole('heading',{name:'Slip ฿1,100 from Somchai K.: approval needed'})).toBeVisible();
 const slip=page.getByRole('button',{name:'Open Receipt Full Screen'});await expect(slip.locator('img')).toBeVisible();await expect.poll(()=>slip.locator('img').evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBe(300);
 await expect(page.locator('.review-amount')).toHaveText('฿1,100');await expect(page.locator('.review-approval')).toHaveText('If you approve: record the full ฿1,100 as Lump Sum');
 await expect(page.locator('.review-actions-note')).toHaveText('Nothing is recorded yet');await expect(page.locator('.review-line-warn')).toHaveText('฿500 more than what is due today (฿600)');await expect(page.locator('.review-lines svg')).toHaveCount(1);
 // RV-IMPL-01: scrolled to the end, the sticky bar covers nothing: the approval line ends above it.
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
 expect(await page.evaluate(()=>document.querySelector('.review-approval')!.getBoundingClientRect().bottom<=document.querySelector('.review-actions')!.getBoundingClientRect().top+0.5)).toBe(true);
 expect(await page.evaluate(()=>document.querySelector('.review-actions')!.getBoundingClientRect().bottom<=document.querySelector('.live-bottom-nav')!.getBoundingClientRect().top+0.5)).toBe(true);
 // The viewer offers the same two actions; closing returns to the request.
 await slip.click();const viewer=page.getByRole('dialog',{name:'Receipt full screen'});await expect(viewer.getByRole('button',{name:'Approve ฿1,100'})).toBeVisible();await viewer.getByRole('button',{name:'Close'}).click();await expect(viewer).toHaveCount(0);
 // The review's own confirm step, then the answer: one POST with a v4 request id and the code.
 await page.locator('.review-actions').getByRole('button',{name:'Approve ฿1,100'}).click();
 await expect(page.getByRole('heading',{name:'Record ฿1,100 for Somchai K.?'})).toBeVisible();expect(mock.posts).toEqual([]);await expect(page.locator('.review-confirm .review-card')).toContainText('If you approve: record the full ฿1,100 as Lump Sum');
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
 expect(await page.evaluate(()=>document.querySelector('.review-confirm .review-card')!.getBoundingClientRect().bottom<=document.querySelector('.review-actions')!.getBoundingClientRect().top+0.5)).toBe(true);
 await expect(page.getByRole('button',{name:'Back',exact:true})).toBeVisible();
 // The agent has not answered yet: the item is locked. Its second read later returns the result.
 mock.afterRead=(id,state)=>{if(id!==APPROVE||state.itemReads<2)return;const row=state.items.find(entry=>entry.id===APPROVE)!;Object.assign(row,{state:'closed',closedAt:'2026-12-03T07:00:20Z',codes:[],answerable:false,decided:{...ME,channel:'app'},decision:{...row.decision,state:'accepted',completedAt:'2026-12-03T07:00:20Z'},result:{status:'POSTED',en:'Payment recorded: ฿1,100 as Lump Sum.',th:'บันทึกการชำระแล้ว: ฿1,100 เป็น Lump Sum'}})};
 mock.itemReads=0;await page.locator('.review-confirm').getByRole('button',{name:'Approve ฿1,100'}).click();
 await expect(page.locator('.review-waiting')).toHaveText('You approved · 14:00. Recording now; the result appears here and on Instagram.');
 expect(mock.posts).toHaveLength(1);expect(mock.posts[0]).toMatchObject({id:APPROVE,code:'yes'});expect(mock.posts[0].requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);expect(Object.keys(mock.posts[0]).sort()).toEqual(['code','id','requestId']);
 await expect(page.locator('.review-actions')).toHaveCount(0);
 // The 2 s poll (R203) brings the result; the item is in Done and the count dropped.
 await expect(page.locator('.review-result')).toContainText('Recorded',{timeout:20000});await expect(page.locator('.review-mine-line')).toHaveText('You answered: approved · 14:00');await expect(page.locator('.review-result')).not.toContainText('You (in the app)');await expect(page.locator('.review-result')).toContainText('Payment recorded: ฿1,100 as Lump Sum.');
 await expect(page.locator('.review-waiting')).toHaveCount(0);expect(mock.posts).toHaveLength(1);
 await page.getByRole('button',{name:'Back to List'}).last().click();await expect(page.locator('.review-tab-count')).toHaveText('4');
 await expect(page.locator('.live-bottom-nav').getByRole('button',{name:'Review, 4 to do'})).toBeVisible();
 await page.getByRole('tab',{name:'Done'}).click();
 await expect(page.locator('.review-done-row').first()).toContainText('Somchai K. · Recorded');await expect(page.getByRole('heading',{name:'Today, 3 Dec'})).toBeVisible();await expect(page.getByRole('heading',{name:'Yesterday, 2 Dec'})).toBeVisible();
 await expect(page.locator('.review-done-row[data-review-id="receipt-held:30"]')).toContainText('Kai (in the app) cleared · 08:30');
});

test('a late tap gets the "already answered" banner; options start with nothing chosen; a non-reviewer has no Review row or count',async({page})=>{
 const mock=await open(page,{decide:(id,_body,state)=>{const row=state.items.find(entry=>entry.id===id)!;Object.assign(row,{state:'closed',closedAt:'2026-12-03T07:10:00Z',codes:[],answerable:false,decided:{...KAI,channel:'instagram'},result:{status:'APPROVED',en:'Approved. Recording now.',th:'อนุมัติแล้ว กำลังบันทึกรายการ'}});return {status:409,body:{ok:false,code:'already_decided',decidedBy:KAI,channel:'instagram',item:row}}}});
 await openReview(page);
 // Options: nothing preselected, Confirm disabled until a card is chosen.
 await page.locator(`.review-row[data-review-id="${OPTIONS}"]`).click();
 const confirm=page.locator('.review-actions .review-primary');await expect(confirm).toBeDisabled();await expect(confirm).toHaveText('Choose an Option');
 // R225 B7 D1: a disabled approve is the disabled glass (fill, secondary label, no sheen), never the green prominent.
 // R225 B9: a disabled button in the floating (transparent) action bar keeps a solid cell behind its dimmed label, so it stays readable over content.
 await expect.poll(()=>confirm.evaluate(e=>{const probe=document.createElement('span');probe.style.color='var(--label-secondary)';probe.style.backgroundColor='var(--bg-cell)';e.parentElement!.append(probe);const p=getComputedStyle(probe),s=getComputedStyle(e);const out={fill:s.backgroundColor===p.backgroundColor,label:s.color===p.color,sheen:s.backgroundImage};probe.remove();return out})).toEqual({fill:true,label:true,sheen:'none'});await expect(page.locator('.review-option input:checked')).toHaveCount(0);
 await expect(page.locator('.review-option')).toHaveCount(2);await expect(page.getByRole('button',{name:'Recheck'})).toBeVisible();
 await page.getByRole('radio',{name:/^pay forward/}).check();await expect(confirm).toBeEnabled();await expect(confirm).toHaveText('Confirm ฿4,400: pay forward');await expect(page.locator('.review-option.chosen')).toHaveCount(1);
 // The same tap, answered on Instagram a moment earlier: a banner, no error, no actions.
 await confirm.click();await expect(page.getByRole('heading',{name:'pay forward: 4–10 Dec'})).toBeVisible();await expect(page.locator('.review-confirm .review-card')).toContainText('Due today ฿600 is paid first.');await expect(page.locator('.review-confirm .review-card')).toContainText('Remaining ฿4,400: pay forward: 4–10 Dec');
 await expect(page.locator('.review-confirm .review-primary')).toHaveText('Confirm ฿4,400: pay forward');await page.locator('.review-confirm .review-primary').click();
 await expect(page.locator('.review-banner-info').first()).toHaveText('Already answered on Instagram by Kai: approved 14:10 Your answer was not used.');await expect(page.locator('.review-pill-mine,.review-banner-mine,.review-mine-line')).toHaveCount(0);await expect(page.locator('[role=alert]')).toHaveCount(0);await expect(page.locator('.review-actions')).toHaveCount(0);
 expect(mock.posts).toMatchObject([{id:OPTIONS,code:'1'}]);
 await page.getByRole('button',{name:'Back to List'}).last().click();await expect(page.locator('.review-tab-count')).toHaveText('4');
 // The reviewer flag removed: the next list read answers 403 and the page and its button are gone.
 mock.listStatus=403;await page.locator('.live-bottom-nav').getByRole('button',{name:'Collection'}).click();
 await expect(bar(page)).toHaveCount(5);await expect(page.locator('.live-bottom-nav').getByRole('button',{name:/to do|Review/})).toHaveCount(0);await expect(page.locator('.live-bottom-nav .live-nav-label')).toHaveText(['Dashboard','Collection','Borrowers','Chat','More']);await openMore(page);await expect(page.locator('.live-more-nav').getByRole('button',{name:/^Review/})).toHaveCount(0);
});

test('a list read answered 403 gives the four tabs and More without Review',async({page})=>{
 const mock=await open(page,{listStatus:403});
 await expect.poll(()=>mock.listReads).toBeGreaterThan(0);
 await expect(page.locator('.live-bottom-nav .live-nav-label')).toHaveText(['Dashboard','Collection','Borrowers','Chat','More']);
 // Moving between pages asks again and still shows four tabs and More.
 await page.locator('.live-bottom-nav').getByRole('button',{name:'Borrowers'}).click();await expect.poll(()=>mock.listReads).toBeGreaterThan(1);
 await expect(bar(page)).toHaveCount(5);await expect(page.locator('.live-bottom-nav').getByRole('button',{name:/to do|Review/})).toHaveCount(0);
});

test('R225 B6: a known reviewer keeps Review as the fourth tab when a list read fails and after a reload, from the first frame',async({page})=>{
 const mock=await open(page);const labels=page.locator('.live-bottom-nav .live-nav-label');
 await expect(labels).toHaveText(['Dashboard','Collection','Borrowers','Review','More']);
 // A failed read (503, no answer) decides nothing: moving between pages and reopening the app keep the reviewer's tab set.
 mock.listStatus=503;const reads=mock.listReads;await page.locator('.live-bottom-nav').getByRole('button',{name:'Borrowers'}).click();await expect.poll(()=>mock.listReads).toBeGreaterThan(reads);
 await expect(labels).toHaveText(['Dashboard','Collection','Borrowers','Review','More']);
 // Every tab set the bar shows after the reload is recorded: Chat never takes the fourth place, as the hint for this user applies before any read answers.
 await page.addInitScript(()=>{const w=window as any;w.__tabSets=[];new MutationObserver(()=>{const set=[...document.querySelectorAll('.live-bottom-nav .live-nav-label')].map(node=>node.textContent).join('|');if(set&&w.__tabSets.at(-1)!==set)w.__tabSets.push(set)}).observe(document,{subtree:true,childList:true,characterData:true})});
 await page.reload();await page.getByRole('button',{name:/^(Continue with Google|ดำเนินการต่อด้วย Google)$/}).click();
 await expect(labels).toHaveText(['Dashboard','Collection','Borrowers','Review','More']);
 expect(await page.evaluate(()=>(window as any).__tabSets)).toEqual(['Dashboard|Collection|Borrowers|Review|More']);
});

// R225 B6 (Chase, B6a check): the hint is kept per user, so this user's 403 leaves another user's hint on the device alone;
// an earlier version's single key (its value a uid) becomes that user's own key.
test('R225 B6: a 403 clears only this user\'s reviewer hint; another user\'s hint stays',async({page})=>{
 await page.addInitScript(()=>{if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem('mw-review-reviewer','earlier-user');localStorage.setItem('mw-review-reviewer:second-user','1');localStorage.setItem('mw-review-reviewer:synthetic-reviewer','1')}});
 const mock=await open(page,{listStatus:403});await expect.poll(()=>mock.listReads).toBeGreaterThan(0);
 await expect(page.locator('.live-bottom-nav .live-nav-label')).toHaveText(['Dashboard','Collection','Borrowers','Chat','More']);
 await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('mw-review-reviewer')).sort())).toEqual(['mw-review-reviewer:earlier-user','mw-review-reviewer:second-user']);
});

test('R215 link: a review item opens its borrower in Collection; Back and the swipe return to the same item',async({page})=>{
 const mock=await open(page,{},440);await openReview(page);
 // No link without a known borrower (the unidentified held slip).
 await page.locator(`.review-row[data-review-id="${HOLD}"]`).click();await expect(page.locator('.review-facts')).toContainText('Borrower not known');await expect(link(page)).toHaveCount(0);
 await page.getByRole('button',{name:'Back to List'}).first().click();
 // An options request: the link sits under the Borrower value; never on the confirm step.
 await page.locator(`.review-row[data-review-id="${OPTIONS}"]`).click();await expect(link(page)).toHaveText('Collection Details');
 expect(await link(page).evaluate(node=>node.closest('dd')?.previousElementSibling?.textContent)).toBe('Borrower');
 await page.getByRole('radio',{name:/^pay forward/}).check();await page.locator('.review-actions .review-primary').click();await expect(page.locator('.review-confirm')).toBeVisible();await expect(link(page)).toHaveCount(0);
 await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page.getByRole('radio',{name:/^pay forward/})).toBeChecked();
 // Tap: Collection is the highlighted button, that borrower's details show, and the top-left control goes back to the review.
 // (The position is read at the tap itself: Playwright may scroll the link clear of the sticky bars before it clicks.)
 await page.setViewportSize({width:440,height:420});await page.evaluate(()=>{window.scrollTo(0,160);document.addEventListener('click',()=>{(window as any).leftAt=scrollY},{capture:true,once:true})});
 await link(page).click();const left=await page.evaluate(()=>(window as any).leftAt as number);expect(left).toBeGreaterThan(0);
 await expect(navigation(page).getByRole('button',{name:'Collection'})).toHaveAttribute('aria-current','page');await expect(reviewTab(page)).not.toHaveAttribute('aria-current','page');
 await expect(page.locator('.collection-name-link')).toHaveText('Nok S.');await expect(page.locator('.collection-charge-row')).toHaveCount(1);await expect(page.locator('.collection-charge-row')).toContainText('Nok S.-฿20,000-01/11-10%');
 await expect(page.locator('header').getByRole('button',{name:'Back to Review'})).toBeVisible();await expect(page.getByRole('button',{name:'Back to Collection'})).toHaveCount(0);
 expect(mock.collectionReads).toContain('/api/collection/B-2/charges');await expect(page.locator('.collection-compact-tile')).toHaveCount(2);await expect(page.getByText('No borrowers in Collection today.')).toHaveCount(0);
 // Back: the same item, the same scroll position, focus on the link, the chosen option still chosen, and no list read.
 const lists=mock.listReads,reads=mock.itemReads;await backToReview(page).click();
 await expect(page.getByRole('heading',{name:'Slip ฿5,000 from Nok S.: choose how to use ฿4,400'})).toBeVisible();await expect(page.getByRole('radio',{name:/^pay forward/})).toBeChecked();
 await expect(reviewTab(page)).toHaveAttribute('aria-current','page');
 await expect(link(page)).toBeFocused();await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(left);
 expect(mock.listReads).toBe(lists);expect(mock.itemReads).toBe(reads);await page.setViewportSize({width:440,height:780});
 // The swipe (the app's own gesture) does the same; a second swipe goes to the list, not out of Review.
 await link(page).click();await expect(page.locator('.collection-charge-row')).toHaveCount(1);await swipeBack(page);
 await expect(page.getByRole('heading',{name:'Slip ฿5,000 from Nok S.: choose how to use ฿4,400'})).toBeVisible();await expect(page.getByRole('radio',{name:/^pay forward/})).toBeChecked();
 await swipeBack(page);await expect(page.locator('.review-row').first()).toBeVisible();await expect(page.getByRole('tab',{name:/^To Do/})).toHaveAttribute('aria-selected','true');
 // The Collection button during a visit ends it: the board, and the details' normal Back.
 await page.locator(`.review-row[data-review-id="${APPROVE}"]`).click();await link(page).click();await expect(page.locator('.collection-name-link')).toHaveText('Somchai K.');
 await navigation(page).getByRole('button',{name:'Collection'}).click();
 await expect(page.locator('.collection-compact-tile')).toHaveCount(2);await expect(backToReview(page)).toHaveCount(0);await expect(page.locator('.collection-name-link')).toHaveCount(0);
 await page.locator('.collection-tile-main').first().click();await expect(page.locator('header').getByRole('button',{name:'Back to Collection'})).toBeVisible();
 // A borrower who is not in Collection today: Collection's own message, with Back to review.
 await openReview(page);await page.locator(`.review-row[data-review-id="${MANUAL}"]`).click();await link(page).click();
 await expect(page.getByText('This borrower is no longer in Collection. Refresh the list.')).toBeVisible();await expect(backToReview(page)).toBeVisible();expect(mock.collectionReads).toContain('/api/collection/B-4/charges');
 await backToReview(page).click();await expect(page.getByRole('heading',{name:'Slip ฿2,750 from Art W.: record it in the app'})).toBeVisible();
});

test('R215 mine: my answer is green and leaves the count while it is applied, then is "Yours" in Done; another reviewer\'s is grey and counted',async({page})=>{
 const start=rows();Object.assign(start.find(row=>row.id==='f'.repeat(64))!,{decided:{...ME,channel:'app'},decision:{state:'accepted',code:'yes',outcome:null,requestedAt:'2026-12-03T02:47:00Z',completedAt:'2026-12-03T02:48:00Z',by:ME,mine:true}});
 Object.assign(start.find(row=>row.id===CLOSE)!,{decision:{state:'waiting',code:'yes',outcome:null,requestedAt:'2026-12-03T06:59:00Z',completedAt:null,by:KAI,mine:false}});
 const mock=await open(page,{items:start},440);await openReview(page);
 // Another reviewer's waiting answer: a grey pill with the name, still under "Needs Your Answer" and still counted.
 await expect(page.locator('.review-tab-count')).toHaveText('5');const other=page.locator(`.review-row[data-review-id="${CLOSE}"]`);await expect(other.locator('.review-pill-other')).toHaveText('Kai answered');await expect(other.locator('.review-pill-mine')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Answered by You · Being Applied'})).toHaveCount(0);
 // My approval: green in the detail (pill and banner), and the row moves to its own last group; the count is one lower.
 await page.locator(`.review-row[data-review-id="${APPROVE}"]`).click();await page.locator('.review-actions').getByRole('button',{name:'Approve ฿1,100'}).click();// (IMPL-04: the bottom-bar count drops with the answer itself; the list read that follows fails here and changes nothing.)
 mock.listStatus=503;await page.locator('.review-confirm').getByRole('button',{name:'Approve ฿1,100'}).click();
 await expect(page.locator('.review-waiting')).toHaveClass(/review-banner-mine/);await expect(page.locator('.review-status-line .review-pill-mine')).toHaveText('You approved');
 await expect(reviewTab(page)).toHaveAccessibleName(await countName(page,4));await expect(page.locator('.review-status-line')).not.toContainText('min left');await expect(page.locator('.review-status-line')).toContainText('also on Instagram');
 mock.listStatus=200;
 await page.getByRole('button',{name:'Back to List'}).first().click();
 await expect(page.getByRole('heading',{name:'Answered by You · Being Applied'})).toBeVisible();await expect(page.locator('.review-tab-count')).toHaveText('4');await expect(reviewTab(page)).toHaveAccessibleName(await countName(page,4));
 const mine=page.locator(`.review-row[data-review-id="${APPROVE}"]`);await expect(mine.locator('.review-pill-mine')).toHaveText('You approved');await expect(mine.locator('.review-row-wait')).toHaveText('Answered 14:00');await expect(mine).not.toContainText('min left');await expect(other).toContainText('min left');
 expect(await page.locator('.review-row').last().getAttribute('data-review-id')).toBe(APPROVE);
 expect(await mine.locator('.review-pill-mine').evaluate(node=>{const style=getComputedStyle(node);return [style.backgroundColor,style.color,!!node.querySelector('svg')]})).toEqual(['rgb(20, 108, 46)','rgb(255, 255, 255)',true]);
 // The agent's result: the 5 s list read moves the row to Done, with the bar and "Yours".
 const lists=mock.listReads;Object.assign(mock.items.find(row=>row.id===APPROVE)!,{state:'closed',closedAt:'2026-12-03T07:00:20Z',codes:[],answerable:false,decided:{...ME,channel:'app'},decision:{state:'accepted',code:'yes',outcome:null,requestedAt:NOW,completedAt:'2026-12-03T07:00:20Z',by:ME,mine:true},result:{status:'POSTED',en:'Payment recorded: ฿1,100 as Lump Sum.',th:'บันทึกการชำระแล้ว: ฿1,100 เป็น Lump Sum'}});
 await expect(page.getByRole('heading',{name:'Answered by You · Being Applied'})).toHaveCount(0,{timeout:15000});expect(mock.listReads).toBeGreaterThan(lists);await expect(page.locator('.review-tab-count')).toHaveText('4');
 await page.getByRole('tab',{name:'Done'}).click();const done=page.locator(`.review-done-row[data-review-id="${APPROVE}"]`);
 await expect(done).toHaveClass(/review-done-mine/);await expect(done.locator('.review-pill-mine')).toHaveText('Yours');await expect(page.locator('.review-done-mine')).toHaveCount(2);
 await expect(page.locator(`.review-done-row[data-review-id="${'f'.repeat(64)}"] .review-pill-mine`)).toHaveCount(0);
 await done.click();await expect(page.locator('.review-mine-line')).toHaveText('You answered: approved · 14:00');await expect(page.locator('.review-status-line .review-pill-mine')).toHaveText('Yours');await expect(page.locator('.review-result')).not.toContainText('You (in the app)');
 // IMPL-02: the link reads as a link, the same colour as "Tap to enlarge" (R225 B2: the tint, --tint).
 expect(await link(page).evaluate(node=>{const style=getComputedStyle(node),like=getComputedStyle(document.querySelector('.review-receipt-open,.review-image-missing .text-action')??node);return [style.textDecorationLine,style.color,like.color===style.color||!document.querySelector('.review-receipt-open')]})).toEqual(['none','rgb(162, 79, 7)',true]);/* R225 B7 (spec 5): a .text-action link is the plain variant, the tint without an underline. */
 // C-M2: my answer whose result is not confirmed keeps the amber state and no green, in the list and on its detail.
 await page.getByRole('button',{name:'Back to List'}).first().click();await page.locator(`.review-done-row[data-review-id="${'f'.repeat(64)}"]`).click();
 await expect(page.locator('.review-result')).toContainText('Not confirmed');await expect(page.locator('.review-result')).toContainText('You (in the app) approved');await expect(page.locator('.review-result')).toContainText('do not record it again');await expect(page.locator('.review-pill-mine,.review-mine-line,.review-banner-mine')).toHaveCount(0);
});

// For the UX review (Echo): REVIEW_SCREENS=<directory> saves the bar and every screen in English and Thai at 360 px, or at
// REVIEW_WIDTH=<px> (440 for the phone, 1440 for the desktop's side navigation and two panels). R215 adds the link, a visit
// to Collection and the mine states (files r215-*).
test('review screens for the UX review',async({page},info)=>{
 test.skip(!process.env.REVIEW_SCREENS,'set REVIEW_SCREENS=<directory> to save the screens');test.setTimeout(120000);
 const width=Number(process.env.REVIEW_WIDTH)||360,directory=`${process.env.REVIEW_SCREENS}/${info.project.name}${width===360?'':'-'+width}`;await mkdir(directory,{recursive:true});
 const toList=(thai:boolean)=>openReview(page,thai);
 for(const thai of [false,true]){
  const tag=thai?'th':'en',shot=(name:string)=>page.screenshot({path:`${directory}/${name}-${tag}.png`,fullPage:true});
  // The phone's own view scrolled to the end (RV-IMPL-01: the sticky bar covers nothing).
  const bottom=async(name:string)=>{await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.screenshot({path:`${directory}/${name}-bottom-${tag}.png`})};
  const mock=await open(page,{language:thai?'ไทย':'English'},width);await expect(page.locator('html')).toHaveAttribute('lang',thai?'th':'en');
  if(await page.locator('.live-bottom-nav').isVisible())await page.locator('.live-bottom-nav').screenshot({path:`${directory}/nav-${tag}.png`});
  await openReview(page,thai);await expect(page.locator('.review-thumb img').first()).toBeVisible();await shot('main');
  await page.getByRole('tab').nth(1).click();await shot('done');await page.getByRole('tab').first().click();
  const detail=async(id:string,name:string,extra?:()=>Promise<void>)=>{await page.locator(`.review-row[data-review-id="${id}"]`).click();await expect(page.locator('.review-receipt-open img')).toBeVisible();await shot(name);await bottom(name);await extra?.();await toList(thai)};
  await detail(APPROVE,'approve',async()=>{await page.locator('.review-receipt-open').click();await expect(page.locator('.review-viewer')).toBeVisible();await page.screenshot({path:`${directory}/viewer-${tag}.png`});await page.locator('.review-viewer-bar button').first().click();
   await page.locator('.review-actions .review-primary').click();await shot('confirm');await bottom('confirm')});
  await detail(OPTIONS,'options',async()=>{await page.locator('.review-option input').first().check();await shot('options-picked');await page.locator('.review-actions .review-primary').click();await shot('options-confirm');await bottom('options-confirm')});
  await detail(CLOSE,'close',async()=>{await page.locator('.review-actions .review-primary').click();await shot('close-confirm');await bottom('close-confirm')});await detail(MANUAL,'manual');
  await detail(HOLD,'held',async()=>{await page.getByRole('combobox').fill('nok');await page.getByRole('option').first().click();await shot('held-borrower')});
  // States: locked after an answer, then (image unavailable) a closed item answered on Instagram.
  await page.locator(`.review-row[data-review-id="${CLOSE}"]`).click();await page.locator('.review-actions .review-primary').click();await page.locator('.review-confirm .review-primary').click();await expect(page.locator('.review-waiting')).toBeVisible();await shot('state-waiting');
  // R215: another reviewer's waiting answer (grey) beside mine (green, its own last group); the link and a visit to Collection;
  // then my answer applied (Done row with the bar and "Yours", and its detail).
  Object.assign(mock.items.find(row=>row.id===MANUAL)!,{decision:{state:'waiting',code:'reject',outcome:null,requestedAt:'2026-12-03T06:59:00Z',completedAt:null,by:KAI,mine:false}});
  await toList(thai);await expect(page.locator('.review-pill-other')).toBeVisible();await expect(page.locator('.review-group-mine')).toBeVisible();await shot('r215-mine-waiting-list');
  await page.locator(`.review-row[data-review-id="${APPROVE}"]`).click();await expect(link(page)).toBeVisible();await link(page).scrollIntoViewIfNeeded();await page.screenshot({path:`${directory}/r215-link-${tag}.png`});
  await link(page).click();await expect(page.locator('.collection-charge-row')).toHaveCount(1);await expect(page.locator('.collection-compact-tile')).toHaveCount(2);await shot('r215-collection-visit');
  await page.locator('header').getByRole('button',{name:thai?'กลับไปตรวจสลิป':'Back to Review'}).click();await expect(link(page)).toBeFocused();
  await toList(thai);await page.getByRole('tab').nth(1).click();await expect(page.locator('.review-done-mine').first()).toBeVisible();await shot('r215-mine-done-list');
  await page.locator('.review-done-mine').first().click();await expect(page.locator('.review-mine-line')).toBeVisible();await shot('r215-mine-done-detail');
  await toList(thai);mock.imageStatus=503;await page.getByRole('tab').nth(1).click();await page.locator(`.review-row[data-review-id="${'1'.repeat(64)}"]`).click();await expect(page.locator('.review-result')).toBeVisible();await shot('state-answered-instagram');
  await page.context().clearCookies();await page.evaluate(()=>{localStorage.clear()});await page.unrouteAll({behavior:'ignoreErrors'});
 }
});
