import {test,expect,type Page} from './fixtures/test';
import {chooseLanguage,openDestination} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
// R228 B4 (owner): a draft exists only after the Partner types. Close Loan, payment correction and rollover fill their own
// values when they open (the close preview, the correction's fields, the rollover prefill) and saved a draft from that alone;
// they now save from the first input. Back keeps a typed draft (the R172 flush). UX-R228-B4-04 (orchestrator): with input or a
// restored draft Cancel asks Keep Draft or Discard Draft (dismissing the question returns to the form); untouched, it leaves at
// once. Discard deletes the draft, and the next open starts from the defaults. Synthetic auth and HTTP seams with the real app; synthetic data only.
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=9700+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/r228-draft-gate-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(60000);test.use({actionTimeout:5000});
const uid='r228-draft-owner';
const auth=`let listener;const user={uid:'${uid}',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('r228-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('r228-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('r228-owner');listener(null)};`;
const v='a'.repeat(64);
const fields={name:'ผู้กู้จำลอง / Synthetic draft borrower',description:'English synthetic name',communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:null,referrerId:null,preferredReceivingAccountId:null,note:null};
const record={...fields,id:'D-borrower',version:v,createdDate:'2026-09-01',aiCollectionEnabled:true,details:{preferredReceivingAccountLabel:null,referrerName:null,hasActiveLoan:true,hasClosedLoan:false,totalAmountLoaned:'10000',totalInterestEarned:'2800',totalNumberOfLoans:1,outstandingPrincipal:'2800',activeInterest:'100',activeReturn:'0.01',activeProfit:'0',coverageDate:'2026-10-09',closedPrincipal:'0',closedInterest:'0',closedReturn:'0'}};
const directory={...record,borrowerDisplayName:fields.name,displayName:fields.name,outstandingPrincipal:'2800',totalProfitEarned:'2800',hasActiveLoan:true};
const accounts=[{id:'D-account',label:'Synthetic lending account',isDefault:true,holderId:'ch:lisa',active:true,holderActive:true}];
const loan={id:'D-loan',version:'b'.repeat(64),borrowerId:record.id,borrowerDisplayName:'Synthetic draft borrower',loanDate:'2026-09-22',principal:'10000.00',transferFee:'1000.00',disbursingAccountId:'D-account',disbursingAccountLabel:'Synthetic lending account',type:'ผ่อนชำระรายวัน',dueDate:'2026-10-16',dailyPayment:'500.00',fixedInterest:null,currentDailyInterest:null,originalRate:1,paymentInterval:1,scheduleAnchor:null,arrangement:null,autoChargeEnabled:true,status:'ยังไม่ปิดยอด',defaulted:false,closeDate:null,defaultLoss:null,outstandingPrincipal:'2800',principalReceived:'7200',interestReceived:'2800',amountReceived:'10000',defaultLossDate:null,lastDefaultLoss:null,unpaidChargeCount:0,unpaidChargeAmount:'0',rolloverSourceLoanId:null,rolledOverToLoanId:null};
const loanRow={id:'D-loan',borrowerId:record.id,borrowerDisplayName:'Synthetic draft borrower',originalDailyInterestRate:'1',loanDate:'2026-09-22',dueDate:'2026-10-16',closeDate:null,loanType:'ผ่อนชำระรายวัน',status:'ยังไม่ปิดยอด',principalAmount:'10000',outstandingPrincipal:'2800',totalPrincipalReceived:'7200',totalInterestReceived:'2800',totalAmountReceived:'10000',defaulted:false,autoChargeEnabled:true};
const closePreview={ok:true,businessDate:'2026-10-09',sourceVersion:loan.version,amount:'3500',planHash:'c'.repeat(64),accounts};
function rolloverPreview(url:URL){const penalty=url.searchParams.get('penalty')??'2000',day=url.searchParams.get('day')??'2026-10-09';
 return {ok:true,businessDate:day,today:'2026-10-09',yesterday:'2026-10-08',penalty,eligible:true,reason:null,accounts:[{id:'D-account',label:'Synthetic lending account',isDefault:true}],
  source:{id:'D-loan',borrowerId:record.id,type:'ผ่อนชำระรายวัน',principal:'10000.00',transferFee:'1000.00',loanDate:'2026-09-22',dueDate:'2026-10-16',dailyPayment:'500.00',currentDailyInterest:null,paymentInterval:1,arrangement:null,disbursingAccountId:'D-account',originalRate:1,term:25,version:loan.version},
  quote:{eligible:true,type:'ผ่อนชำระรายวัน',businessDate:day,unpaid:'0',unchargedDays:7,missingPrincipal:'2800',remainingInterest:'700',interestClamped:false,penalty,dailyAmount:'500',settlement:String(3500+Number(penalty)),sourceVersion:loan.version,planHash:'c'.repeat(64),
   allocations:[{chargeId:'rl138:6:D-loan:'+day,principal:'2800',interest:String(700+Number(penalty)),lateCharge:'0'}]}};}
const paymentFields={borrowerId:record.id,amountReceived:'10',paymentDate:'2026-10-09',paymentMethod:'Cash',cashAccountId:'D-account',notes:'synthetic source note',allocationMethod:'Selected Charges',targetChargeId:null,targetLoanId:null};
const correctionPreview={origin:'pwa-plan',sourceVersion:v,predecessorRequestId:'07eae274-c4e9-44e9-bff4-900c3bf37c9b',source:{id:'D-payment',borrowerName:'Synthetic draft borrower',...paymentFields,receiptReference:null,allocations:[]},balances:[{chargeId:'D-charge',loanId:'D-loan',chargeDate:'2026-10-09',principalRemaining:'10',interestRemaining:'5'}],loans:[]};
async function setup(page:Page){
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',r=>{const path=new URL(r.request().url()).pathname;return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:'2026-10-09',asOf:'2026-10-09T05:00:00Z',horizonEnd:'2027-01-09',reviewRequired:false,items:path.endsWith('/loans')?[loanRow]:path.endsWith('/upcoming')?[]:[directory],item:path.includes('/loans/')?loanRow:directory,borrower:directory,nextCursor:null})})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{const url=new URL(r.request().url()),path=url.pathname;let result:any;
  if(path==='/api/preferences')result={ok:true,item:{id:'D-partner',version:'b'.repeat(64),language:null,statementAccountId:'D-account',statementDate:'2026-10-09'},accounts:[{id:'D-account',label:'Synthetic lending account',holderId:'ch:lisa',holderLabel:'Lisa'}],dates:['2026-10-09']};
  else if(path==='/api/loan-options')result={ok:true,businessDate:'2026-10-09',accounts};
  else if(path.startsWith('/api/borrower-options'))result={ok:true,accounts:[{id:'D-account',label:'Synthetic lending account'}],referrers:[]};
  else if(path==='/api/loan-records/D-loan/close-preview')result=closePreview;
  else if(path==='/api/loan-records/D-loan/rollover-preview')result=rolloverPreview(url);
  else if(path==='/api/loan-records/D-loan')result={ok:true,item:loan,asOf:Date.now(),businessDate:'2026-10-09'};
  else if(path==='/api/payment-records/D-payment/correction-preview')result={ok:true,item:correctionPreview};
  else if(path==='/api/payment-records/D-payment')result={ok:true,item:{...correctionPreview.source,version:v,status:'Posted',allocations:[],repayments:[],cashMovements:[]},asOf:new Date().toISOString(),businessDate:'2026-10-09'};
  else if(path==='/api/cash-overview')result={dashboard:{},accounts:[]};
  else if(path==='/api/cash-statements')result={summary:{openingBalance:'20',moneyIn:'10',moneyOut:'0',netMovement:'10',closingBalance:'30',transactionCount:1},items:[{id:'D-ledger',date:'2026-10-09',transactionType:'Payment Details',amount:'10',balanceAfter:'30',paymentId:'D-payment',notes:'synthetic ledger note'}],nextCursor:null};
  else if(path.includes('/borrower-records'))result={ok:true,item:record,asOf:Date.now(),businessDate:'2026-10-09'};
  else if(path==='/api/dashboard')result={collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]};
  else if(path.startsWith('/api/operations/'))result={ok:true,kind:'unresolved',safeToUseNewRequestId:false};
  // No command is sent in these tests: a POST would be a bug, and it fails.
  else if(r.request().method()==='POST')return r.abort('failed');
  else result={ok:true,items:[],nextCursor:null};
  return r.fulfill({contentType:'application/json',body:JSON.stringify(result)}).catch(()=>{});
 });
 await page.goto(base);await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');
}
/** The keys of every draft saved on this device for the synthetic owner. */
const drafts=(page:Page)=>page.evaluate(async uid=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid}).list('draft')).map((row:any)=>row.key)},uid);
/** One second with the form open and untouched, past the 400 ms autosave. */
const idle=(page:Page)=>page.waitForTimeout(1000);
async function openLoan(page:Page){await page.getByRole('button',{name:'Borrowers',exact:true}).filter({visible:true}).click();await page.locator('.borrower-tile-main').click();await page.locator('.loan-record').click();await expect(page.getByRole('button',{name:'Close Loan',exact:true})).toBeVisible()}
const notes=(page:Page)=>page.getByRole('textbox',{name:/^Notes(?: \*)?$/});
const backToLoan=(page:Page)=>page.getByRole('button',{name:'Back to Loan Details',exact:true});
const cancel=(page:Page)=>page.locator('button.draft-cancel');
const ask=(page:Page)=>page.locator('dialog.action-sheet');
/** R228 B4 (UX-R228-B4-04): on a form showing a restored draft, Cancel asks; its own Cancel returns to the form; Keep Draft leaves
 * with the draft; reopened, Discard Draft deletes it; reopened untouched, Cancel leaves at once. */
async function cancelChoices(page:Page,{open,left,field,typed,initial,key}:{open:()=>Promise<void>;left:()=>Promise<void>;field:ReturnType<Page['getByRole']>;typed:string;initial:string;key:string}){
 await cancel(page).click();await expect(ask(page)).toBeVisible();
 expect(await ask(page).getByRole('button').allTextContents()).toEqual(['Keep Draft','Discard Draft','Cancel']);
 await ask(page).getByRole('button',{name:'Cancel',exact:true}).click();await expect(ask(page)).toHaveCount(0);await expect(field).toHaveValue(typed);
 await cancel(page).click();await ask(page).getByRole('button',{name:'Keep Draft',exact:true}).click();await left();expect(await drafts(page)).toEqual([key]);
 await open();await expect(field).toHaveValue(typed);
 await cancel(page).click();await ask(page).getByRole('button',{name:'Discard Draft',exact:true}).click();await left();
 await expect.poll(()=>drafts(page)).toEqual([]);
 await open();await expect(field).toHaveValue(initial);await idle(page);expect(await drafts(page)).toEqual([]);
 await cancel(page).click();await left();await expect(ask(page)).toHaveCount(0);expect(await drafts(page)).toEqual([]);
}
/** UX-R228-B4-02/03: the submit and Cancel share the sticky action bar; Clear Draft is only in the restored-draft notice. */
async function actionBar(page:Page,submit:string){
 const bar=page.locator('form .form-sticky-actions');await expect(bar.getByRole('button',{name:submit,exact:true})).toBeVisible();await expect(bar.locator('button.draft-cancel')).toBeVisible();
 await expect(page.locator('.draft-actions')).toHaveCount(0);await expect(page.locator('.expense-draft-restored').getByRole('button',{name:'Clear Draft',exact:true})).toBeVisible();
}

test('R228 B4 Close Loan: opening makes no draft; typed notes come back after Back; Cancel asks Keep or Discard',async({page})=>{
 await setup(page);await openLoan(page);
 const open=async()=>{await page.getByRole('button',{name:'Close Loan',exact:true}).click();await expect(page.getByRole('button',{name:'Review Close',exact:true})).toBeVisible()};
 await open();await idle(page);expect(await drafts(page)).toEqual([]);
 await backToLoan(page).click();await expect(page.getByRole('button',{name:'Close Loan',exact:true})).toBeVisible();await idle(page);expect(await drafts(page)).toEqual([]);
 // Typed, then Back at once (inside the 400 ms autosave): the R172 flush keeps it.
 await open();await notes(page).fill('R228 synthetic close note');await backToLoan(page).click();
 await expect.poll(()=>drafts(page)).toEqual(['draft:loan:close:D-loan']);
 await open();await expect(notes(page)).toHaveValue('R228 synthetic close note');await actionBar(page,'Review Close');
 await cancelChoices(page,{open,left:()=>expect(page.getByRole('button',{name:'Close Loan',exact:true})).toBeVisible(),field:notes(page),typed:'R228 synthetic close note',initial:'',key:'draft:loan:close:D-loan'});
});

test('R228 B4 Rollover: opening makes no draft; a typed principal comes back after Back; Cancel asks Keep or Discard',async({page})=>{
 await setup(page);await openLoan(page);
 const principal=page.getByRole('textbox',{name:'Principal Amount',exact:true});
 const open=async()=>{await page.getByRole('button',{name:'Rollover',exact:true}).click();await expect(page.getByTestId('rollover-statement')).toBeVisible();await expect(principal).not.toHaveValue('')};
 await open();await expect(principal).toHaveValue('10000');await idle(page);expect(await drafts(page)).toEqual([]);
 await backToLoan(page).click();await idle(page);expect(await drafts(page)).toEqual([]);
 await open();await principal.fill('11000');await backToLoan(page).click();
 await expect.poll(()=>drafts(page)).toEqual(['draft:loan:rollover:D-loan']);
 await open();await expect(principal).toHaveValue('11000');
 await cancelChoices(page,{open,left:()=>expect(page.getByRole('button',{name:'Rollover',exact:true})).toBeVisible(),field:principal,typed:'11000',initial:'10000',key:'draft:loan:rollover:D-loan'});
});

test('R228 B4 payment correction: opening makes no draft; typed notes come back after Back; Cancel asks Keep or Discard',async({page})=>{
 await setup(page);await openDestination(page,'Cash Dashboard');await page.getByRole('button',{name:'Payment Details',exact:true}).click();
 const edit=page.getByRole('button',{name:'Edit Payment',exact:true}).filter({visible:true}).first(),back=page.getByRole('button',{name:'Back to Payment Details',exact:true});
 const open=async()=>{await edit.click();await expect(page.getByRole('button',{name:'Review Correction',exact:true})).toBeVisible()};
 await open();await expect(notes(page)).toHaveValue('synthetic source note');await idle(page);expect(await drafts(page)).toEqual([]);
 await back.click();await expect(edit).toBeVisible();await idle(page);expect(await drafts(page)).toEqual([]);
 await open();await notes(page).fill('R228 synthetic correction note');await back.click();
 await expect.poll(()=>drafts(page)).toEqual(['draft:payment:correction:D-payment']);
 await open();await expect(notes(page)).toHaveValue('R228 synthetic correction note');await actionBar(page,'Review Correction');
 await cancelChoices(page,{open,left:()=>expect(edit).toBeVisible(),field:notes(page),typed:'R228 synthetic correction note',initial:'synthetic source note',key:'draft:payment:correction:D-payment'});
});
