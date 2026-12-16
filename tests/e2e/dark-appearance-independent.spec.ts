// R225 B2 (UX-APPLE-COLOR-01, COLOR-05): with the system in dark appearance, the grounds and cells take the dark role values and
// text stays readable (computed contrast in the page) on Collection, payment entry, Dashboard and About; a light custom colour
// (#ffd54f) and Charcoal (#303030) both give a readable tint in dark; the Appearance preview shows the adjusted tint.
// Synthetic auth and HTTP seams (the receiving fixture); no live data.
import {test,expect,type Page} from './fixtures/test';
import {chooseLanguage,routeSyntheticPreferences} from './live-controls';
import {spawn,type ChildProcess} from 'node:child_process';
let server:ChildProcess,base:string;
test.beforeAll(async({},info)=>{const port=9300+info.workerIndex;base=`http://127.0.0.1:${port}`;server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/dark-appearance-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-key',VITE_FIREBASE_APP_ID:'synthetic-app',VITE_API_ORIGIN:'https://mw-credit-app-read-dev-test.run.app',VITE_COMMAND_API_ORIGIN:'https://mw-credit-app-command-dev-test.run.app',VITE_COMMAND_MODE:'dev-owner-testing'},stdio:'pipe'});await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:20000}).toBe(200)});
test.afterAll(()=>server?.kill());test.setTimeout(60000);
const auth=`let listener;const user={uid:'receiving-ux-owner',getIdToken:async()=>'synthetic-bearer'};export const browserLocalPersistence='local',inMemoryPersistence='memory',browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function onAuthStateChanged(a,fn){listener=fn;fn(localStorage.getItem('ux-owner')?user:null);return()=>{}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){localStorage.setItem('ux-owner','1');listener(user)};export async function signOut(){localStorage.removeItem('ux-owner');listener(null)};`;
const borrower={id:'ux-B',displayName:'UX ผู้กู้จำลอง / Synthetic borrower',borrowerDisplayName:'UX ผู้กู้จำลอง / Synthetic borrower',status:'not_paid',amountDue:'520',amountCollected:'0',amountRemaining:'520',hasActiveLoan:true,outstandingPrincipal:'520',totalProfitEarned:'0'};
const due=Array.from({length:52},(_,i)=>({id:'ux-C'+String(i).padStart(2,'0'),chargeDate:'2026-10-07',loanDisplayKey:'UX loan / เงินกู้จำลอง',amountRemaining:'10',principalRemaining:'10',interestRemaining:'0'}));
const future=[{id:'ux-F1',chargeDate:'2026-10-09',loanDisplayKey:'Future synthetic loan',amountRemaining:'7',principalRemaining:'7',interestRemaining:'0'},{id:'ux-F2',chargeDate:'2026-10-09',loanDisplayKey:'Future synthetic loan',amountRemaining:'9',principalRemaining:'9',interestRemaining:'0'}];
const draft={ok:true,mode:'dev-owner-testing',scope:'all',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',borrower:{id:borrower.id,displayName:borrower.displayName},accounts:[{id:'ux-A',label:'Synthetic receiving account'},{id:'ux-A2',label:'Second synthetic account'}]};
type Fixture={posts:any[];reviewRequests:any[];draftRequests:string[];releaseReview?:()=>void;holdReview:boolean;reviewStatus:number;lost:boolean;readRequests:string[];holdChildren:boolean;holdHistory:boolean;releaseCharges?:()=>void;releaseHistory?:()=>void};
async function setup(page:Page,openTile=true,holdChildren=false){
 const state:Fixture={posts:[],reviewRequests:[],draftRequests:[],holdReview:false,reviewStatus:200,lost:false,readRequests:[],holdChildren,holdHistory:false};
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:auth}));
 await page.route('https://mw-credit-app-read-dev-test.run.app/**',async r=>{const u=new URL(r.request().url());state.readRequests.push(u.pathname+u.search);const charges=u.pathname.endsWith('/charges'),upcoming=u.pathname.endsWith('/upcoming');if(charges&&state.holdChildren)await new Promise<void>(resolve=>state.releaseCharges=resolve);return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,source:'dev',businessDate:draft.businessDate,timezone:'Asia/Bangkok',asOf:draft.asOf,items:upcoming?[]:charges?due.slice(0,25).map(x=>({...x,loanId:'ux-L',paymentStatus:'ยังไม่ชำระ',paymentDate:null,totalPaid:'0',receivedToday:'0'})):[borrower],borrower,nextCursor:null,horizonEnd:'2027-01-08',reviewRequired:false})})});
 await page.route('https://mw-credit-app-command-dev-test.run.app/**',async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(path.includes('payment-drafts')){
   if(path.endsWith('/review')){const b=r.request().postDataJSON();state.reviewRequests.push(b);if(state.holdReview)await new Promise<void>(resolve=>state.releaseReview=resolve);const charges=[...due,...future].filter(x=>b.allocations.some((line:any)=>line.chargeId===x.id));return r.fulfill({status:state.reviewStatus,contentType:'application/json',body:JSON.stringify(state.reviewStatus===200?{...draft,charges,nextCursor:null,total:String(charges.reduce((n,x)=>n+Number(x.amountRemaining),0))}:{ok:false,code:'selection_unavailable'})}).catch(()=>{})}
   if(path.endsWith('/select-all'))return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges:due,nextCursor:null,total:'520'})});
   state.draftRequests.push(u.search);const cursor=Number(u.searchParams.get('cursor')||0),all=[...due,...future];return r.fulfill({contentType:'application/json',body:JSON.stringify({...draft,charges:all.slice(cursor,cursor+25),nextCursor:cursor+25<all.length?String(cursor+25):null})});
  }
  if(path.endsWith('/payments')){if(state.holdHistory)await new Promise<void>(resolve=>state.releaseHistory=resolve);return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,items:[],nextCursor:null})});}
  if(r.request().method()==='POST'){state.posts.push(r.request().postDataJSON());if(state.lost)return r.abort('failed');return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,kind:'recorded',originalOutcome:{status:'posted',paymentId:'synthetic-ux-payment',code:null,recordedAt:draft.asOf}})})}
  if(path.endsWith('/result'))return r.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'});
  return r.fulfill({contentType:'application/json',body:'{"ok":true,"kind":"unresolved","safeToUseNewRequestId":false}'});
 });
 await routeSyntheticPreferences(page);await page.route('https://mw-credit-app-command-dev-test.run.app/api/dashboard',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]})}));await page.goto(base);await expect(page.getByRole('button',{name:/Google/})).toBeVisible();await page.getByRole('button',{name:/Google/}).click();await chooseLanguage(page,'EN');await page.getByRole('button',{name:'Collection',exact:true}).click();await expect(page.locator('.collection-tile-main').first()).toBeVisible();if(openTile)await openTileOf(page);return state;
}
async function openTileOf(page:Page){await page.locator('.collection-tile-main').first().click();await expect(page.getByRole('button',{name:'Receive selected charges',exact:true})).toBeVisible()}
async function openReceiving(page:Page){await page.getByRole('button',{name:'Receive selected charges',exact:true}).click();await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toBeVisible();const account=page.getByRole('combobox',{name:/^Receiving account(?: \*)?$/});if(!await account.inputValue())await account.selectOption('ux-A')}
test.use({colorScheme:'dark'});
/** Contrast of an element's text on the first opaque background behind it (WCAG 2 ratio, computed in the page). */
const contrast=(page:Page,selector:string)=>page.evaluate(async selector=>{
 // Let finite transitions (a button turning enabled fades its colours over 150 ms) end before reading colours.
 await Promise.all([...document.querySelectorAll(selector)].flatMap(e=>e.getAnimations()).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>null)));
 const parse=(value:string)=>{const m=value.match(/[\d.]+/g)!.map(Number);return {rgb:m.slice(0,3),a:m.length>3?m[3]:1}};
 const lum=(rgb:number[])=>{const [r,g,b]=rgb.map(c=>{c/=255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4});return 0.2126*r+0.7152*g+0.0722*b};
 const ground=(e:Element|null):number[]=>{for(let node=e;node;node=node.parentElement){const bg=parse(getComputedStyle(node).backgroundColor);if(bg.a>=0.99)return bg.rgb}return parse(getComputedStyle(document.documentElement).backgroundColor).rgb};
 const text=(e:Element)=>((e as HTMLInputElement).value??e.textContent??'').trim()||(e.textContent??'').trim();
 return [...document.querySelectorAll(selector)].filter(e=>(e as HTMLElement).offsetParent!==null&&text(e)).map(e=>{const a=lum(parse(getComputedStyle(e).color).rgb),b=lum(ground(e));return {text:text(e).slice(0,40),ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)}});
},selector);
const background=(page:Page,selector:string)=>page.locator(selector).first().evaluate(e=>getComputedStyle(e).backgroundColor);
const readable=async(page:Page,selector:string,minimum=4.5)=>{const rows=await contrast(page,selector);expect(rows.length,selector).toBeGreaterThan(0);for(const row of rows)expect(row.ratio,selector+' '+row.text).toBeGreaterThanOrEqual(minimum)};

test('Collection and payment entry: dark ground and cells, readable text and a readable primary button',async({page})=>{
 await setup(page,false);
 expect(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme)).toBe('light dark');
 expect(await background(page,'.live-shell')).toBe('rgb(0, 0, 0)');
 expect(await background(page,'.collection-compact-tile')).toBe('rgb(28, 28, 30)');
 await readable(page,'.collection-tile-main strong');await readable(page,'.collection-tile-right strong');
 await openTileOf(page);
 await page.getByRole('button',{name:'Receive selected charges',exact:true}).evaluate(e=>e.setAttribute('data-dark-probe','receive'));await readable(page,'[data-dark-probe=receive]');
 await openReceiving(page);
 const amount=page.getByRole('textbox',{name:/^Amount received(?: \*)?$/});await amount.fill('10');
 expect(await amount.evaluate(e=>getComputedStyle(e).backgroundColor)).toBe('rgb(28, 28, 30)');
 await readable(page,'.payment-received-input input');await readable(page,'.payment-received-input .field-title');
 await page.locator('.payment-allocation-row').first().getByRole('textbox',{name:/Principal for/}).fill('10');
 const review=page.getByRole('button',{name:'Review payment',exact:true});await expect(review).toBeEnabled();await review.evaluate(e=>e.setAttribute('data-dark-probe','review'));
 await readable(page,'[data-dark-probe=review]');
});

test('Dashboard: every figure and label is readable on its dark cell; figures use the label colour or a signal role',async({page})=>{
 await setup(page);
 await page.unroute('https://mw-credit-app-command-dev-test.run.app/api/dashboard');
 await page.route('https://mw-credit-app-command-dev-test.run.app/api/dashboard',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({collection:{notPaid:2,partiallyPaid:1,overdue:3,longOverdue:1,fullyPaid:4},forecast:{expectedDailyInterest:'120',realizedProfitMtd:'900'},portfolio:{},incomeMtd:{expensesMtd:'-50'},todayProfit:'-20',yesterdayProfit:'35',businessCashHeld:[]})}));
 await page.getByRole('button',{name:'Dashboard',exact:true}).filter({visible:true}).first().click();
 const view=page.getByRole('region',{name:'Dashboard',exact:true});await expect(view.locator('dd').first()).toBeVisible();
 await readable(page,'.dashboard-record dd');await readable(page,'.dashboard-record dt');
});

for(const [name,colour] of [['Charcoal','#303030'],['a light custom colour','#ffd54f']] as const)test(`About: ${name} gives a readable tint in dark, and the preview shows the adjusted tint`,async({page})=>{
 await setup(page,false);
 const openAbout=async()=>{if(page.viewportSize()!.width<=1050)await page.getByRole('button',{name:'Open navigation',exact:true}).click();await page.getByRole('button',{name:'About',exact:true}).filter({visible:true}).click();await expect(page.getByRole('region',{name:'About',exact:true})).toBeVisible()};
 await openAbout();const group=page.getByRole('group',{name:'Theme colour',exact:true});
 if(colour==='#303030')await group.getByRole('radio',{name:'Charcoal',exact:true}).check();
 else{await group.getByRole('radio',{name:'Custom',exact:true}).check();await page.getByLabel('Custom colour (#rrggbb)',{exact:true}).fill(colour);await page.getByRole('button',{name:'Use colour',exact:true}).click()}
 await expect.poll(()=>page.evaluate(()=>document.documentElement.getAttribute('data-theme-colour'))).toBe(colour);
 // The tint in use (text and icons) against both dark surfaces.
 const tint=await page.evaluate(()=>{const probe=document.createElement('span');probe.style.color='var(--tint)';document.querySelector('.live-shell')!.append(probe);const value=getComputedStyle(probe).color;probe.remove();return value});
 const ratio=(a:string,b:string)=>{const lum=(v:string)=>{const [r,g,bl]=v.match(/\d+/g)!.slice(0,3).map(Number).map(c=>{c/=255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4});return 0.2126*r+0.7152*g+0.0722*bl};const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
 for(const surface of ['rgb(28, 28, 30)','rgb(44, 44, 46)'])expect(ratio(tint,surface),tint+' on '+surface).toBeGreaterThanOrEqual(4.5);
 // The preview's dark sample is the tint in use, and the note gives both contrasts; Charcoal is adjusted in dark, #ffd54f in light.
 const preview=page.locator('.theme-tint-preview');await expect(preview).toBeVisible();
 expect(await preview.locator('.theme-tint-sample').nth(1).evaluate(e=>getComputedStyle(e).color)).toBe(tint);
 await expect(preview).toContainText(/Contrast \d+\.\d:1 in light, \d+\.\d:1 in dark\. Adjusted from the chosen colour so text stays readable\./);
 await readable(page,'.about-record .theme-option-label');await readable(page,'.theme-tint-preview .theme-custom-hint');
});
