import {test,expect,chromium,runsOnce,type Page,android,ANDROID} from './fixtures/test';
import {startCanonicalFixture,fixtureLaunchArgs,assertServed} from './fixtures/canonical-server';
import {spawn,type ChildProcess} from 'node:child_process';
import {chooseLanguage,navSettled} from './live-controls';
// R225 B3 (NAV-02, NAV-03, NAV-05): the phone's menu drawer became the More tab. Four tabs (Dashboard, Collection, Borrowers,
// then Chat or Review) and More, never more than five, always exactly one current; every More row opens its page with a Back
// that returns to More; a read-only user sees no business rows; a reviewer with Chat finds Review in More with the count on the
// More tab; signed out (and while an update waits) the account controls sit on the status card; from 1051 px the sidebar is
// unchanged and there is no More. Large titles collapse into the bar on scroll; there is no DEV tag (B6, owner: the app icon and theme colour tell the environments apart). Invented
// borrowers and review rows only, on mocked read, command and chat APIs.
const READ='https://mw-credit-app-read-dev-test.run.app',COMMAND='https://mw-credit-app-command-dev-test.run.app',CHAT='https://mw-credit-app-chat-dev-test.run.app';
const servers:ChildProcess[]=[];let business:string,readOnly:string;
function serve(port:number,env:Record<string,string>){
 const server=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'vite';const s=await createServer({mode:'live-dev',cacheDir:'node_modules/.cache/playwright-more-tab-${port}',server:{host:'127.0.0.1',port:${port},strictPort:true}});await s.listen();`],{env:{...process.env,VITE_FIREBASE_PROJECT_ID:'clever-oasis-508610-n7',VITE_FIREBASE_AUTH_DOMAIN:'clever-oasis-508610-n7.firebaseapp.com',VITE_FIREBASE_API_KEY:'synthetic-public-test-key',VITE_FIREBASE_APP_ID:'synthetic-app-id',VITE_API_ORIGIN:READ,VITE_COMMAND_API_ORIGIN:COMMAND,...env},stdio:'ignore'});
 servers.push(server);return `http://127.0.0.1:${port}`;
}
test.beforeAll(async({},info)=>{
 business=serve(9500+info.workerIndex,{VITE_COMMAND_MODE:'dev-owner-testing',VITE_CHAT_API_ORIGIN:CHAT});
 readOnly=serve(9700+info.workerIndex,{});
 for(const base of [business,readOnly])await expect.poll(async()=>{try{return(await fetch(base)).status}catch{return 0}},{timeout:30000}).toBe(200);
});
test.afterAll(()=>{for(const server of servers)server.kill()});
test.setTimeout(150000);
const authMock=`let listener;export const browserLocalPersistence='local';export const inMemoryPersistence='memory';export const browserPopupRedirectResolver={};export function initializeAuth(){return {}};export function getAuth(){return {}};export async function setPersistence(){}export function onAuthStateChanged(a,fn){listener=fn;fn(null);return()=>{listener=null}};export class GoogleAuthProvider{setCustomParameters(){}};export async function signInWithPopup(){listener({uid:'synthetic-more',getIdToken:async()=>'synthetic-bearer'})};export async function signOut(){window.__signOuts=(window.__signOuts||0)+1;listener(null)};`;
const borrowers=Array.from({length:40},(_,i)=>({id:'more-b-'+i,name:'ชื่อ '+i,borrowerDisplayName:'ชื่อ '+i+' - English '+i,totalProfitEarned:'10',createdDate:'2026-10-07',hasActiveLoan:true,outstandingPrincipal:'9000',note:null}));
const reviewItem={id:'a'.repeat(64),kind:'approve',state:'open',createdAt:'2026-12-03T02:02:00Z',expiresAt:'2099-12-03T11:20:00Z',closedAt:null,updatedAt:'2026-12-03T02:02:00Z',hasImage:false,decision:{state:'none',code:null,outcome:null,requestedAt:null,completedAt:null,by:null,mine:false},answerable:true,codes:['yes','reject'],designationOpen:false,notice:{en:'Slip ฿100 from Synthetic A.: approval needed',th:'สลิป ฿100 จาก Synthetic A.: รออนุมัติ'},decided:null,result:null,facts:{borrowerId:'more-b-1',borrowerName:{en:'Synthetic A.',th:'Synthetic A.'},amount:'100',transferAt:'2026-12-03 09:02',account:'Bank ••0000',bankReference:'000',lines:{en:[],th:[]},warnLines:{en:[],th:[]}},approvalAction:{en:'record ฿100',th:'บันทึก ฿100'},choices:[],notes:{en:[],th:[]},flags:{unidentified:false,namedByReviewer:false,updated:false}};
// Phone and portrait-tablet projects keep their own size; a wider project runs the phone checks at 390 px.
async function open(page:Page,{base=business,width,height,reviewer=false,signIn=true}:{base?:string;width?:number;height?:number;reviewer?:boolean;signIn?:boolean}={}){
 const project=page.viewportSize()!,stacked=project.width<=1050;await page.setViewportSize({width:width??(stacked?project.width:390),height:height??(stacked?project.height:844)});page.on('pageerror',error=>console.log('pageerror: '+error.message));
 await page.route('**/deps/firebase_app.js*',r=>r.fulfill({contentType:'text/javascript',body:'export function initializeApp(){return {}}'}));await page.route('**/deps/firebase_auth.js*',r=>r.fulfill({contentType:'text/javascript',body:authMock}));
 const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'},envelope={ok:true,source:'dev',businessDate:'2026-12-03',timezone:'Asia/Bangkok',asOf:new Date().toISOString(),horizonEnd:'2027-03-03',reviewRequired:false,nextCursor:null};
 await page.route(READ+'/**',r=>{const path=new URL(r.request().url()).pathname;return r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify(path==='/api/borrowers'?{...envelope,items:borrowers}:/* the borrower detail answers with its row, so the record stays open once it is read */borrowers.some(b=>path==='/api/borrowers/'+b.id)?{...envelope,item:borrowers.find(b=>path==='/api/borrowers/'+b.id)}:{...envelope,items:[]})}).catch(()=>{})});
 await page.route(CHAT+'/**',r=>r.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify({ok:true,threads:[],models:[],items:[]})}).catch(()=>{}));
 await page.route(COMMAND+'/**',r=>{const request=r.request(),path=new URL(request.url()).pathname,json=(body:unknown,status=200)=>r.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(body)}).catch(()=>{});
  if(request.method()==='OPTIONS')return r.fulfill({status:204,headers:cors}).catch(()=>{});
  if(path==='/api/review-items')return reviewer?json({ok:true,reviewer:true,items:[reviewItem]}):json({ok:false,code:'access_denied'},403);
  if(path==='/api/preferences')return json({ok:true,item:{language:'English',statementAccountId:null,statementDate:null},accounts:[],dates:[]});
  if(path==='/api/cash-overview')return json({dashboard:{},accounts:[]});
  if(path==='/api/dashboard')return json({collection:{notPaid:0,partiallyPaid:0,overdue:0,longOverdue:0,fullyPaid:0},forecast:{},portfolio:{},incomeMtd:{},businessCashHeld:[]});
  return json({...envelope,ok:true,item:null,items:[],accounts:[],dates:[],months:[]})});
 await page.goto(base);
 if(signIn){await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await expect(page.locator('.live-bottom-nav,#live-desktop-navigation').filter({visible:true}).first()).toBeVisible();}
}
const bar=(page:Page)=>page.locator('nav.live-bottom-nav'),more=(page:Page)=>page.locator('section.more-view');
const labels=(page:Page)=>bar(page).locator('button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label')));
async function oneCurrent(page:Page,name:string|RegExp){await expect(bar(page).locator('button[aria-current="page"]')).toHaveCount(1);await expect(bar(page).getByRole('button',{name,exact:typeof name==='string'})).toHaveAttribute('aria-current','page')}

test('four tabs and More, one current at a time; every More row opens its page and Back returns to More',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page);
 expect(await labels(page)).toEqual(['Dashboard','Collection','Borrowers','Chat','More']);
 for(const tab of ['Dashboard','Collection','Borrowers','More']){await bar(page).getByRole('button',{name:tab,exact:true}).click();await oneCurrent(page,tab)}
 // More: the drawer's destinations first, then its account controls (no tab repeated, no menu button anywhere).
 await expect(more(page)).toBeVisible();await expect(page.getByRole('button',{name:'Open Navigation',exact:true})).toHaveCount(0);await expect(page.locator('.live-menu-dialog')).toHaveCount(0);
 const rows=await page.locator('.live-more-nav:not(.more-group-list) > button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label')));
 expect(rows).toEqual(['Payments','Referrers','Expenses','Upcoming Charges']);
 // UX-R225-B10-06: every More row is regular weight (ungrouped, grouped and account rows alike).
 await expect.poll(()=>more(page).locator(':is(.live-more-nav, .more-group, .live-account-signout-group) > button').evaluateAll(buttons=>buttons.filter(button=>button.getClientRects().length).map(button=>(button.getAttribute('aria-label')??button.textContent)+':'+getComputedStyle(button.querySelector('.live-nav-label')??button).fontWeight).filter(text=>!text.endsWith(':400')))).toEqual([]);
 // R225 B10a (owner, Will): the Cash page and the Management sections are More rows of their own, in three inset groups under
 // plain section titles (no drill-in row): Cash, Partners and Others, in the sidebar's order.
 const groups=more(page).locator('.more-nav-group');
 expect(await groups.evaluateAll(nodes=>nodes.map(node=>[node.querySelector('h2')!.textContent,[...node.querySelectorAll('nav button')].map(button=>button.getAttribute('aria-label'))]))).toEqual([
  ['Cash',['Cash Dashboard','Cash Accounts','Cash Movement']],['Partners',['Partners','Settlements','Contributions']],['Others',['Loan Assessments','Analytics']]]);
 for(const name of ['Cash','Partners','Others'])await expect(more(page).getByRole('navigation',{name,exact:true})).toBeVisible();
 const managementList=more(page).getByRole('navigation',{name:'Cash',exact:true});
 await expect(more(page).getByRole('button',{name:'Management',exact:true})).toHaveCount(0);await expect(more(page).getByRole('heading',{name:'Management',exact:true})).toHaveCount(0);
 for(const name of [/^(?:Waiting to sync|Saved changes)/,'About','EN','ไทย','Sign Out'])await expect(more(page).getByRole('button',{name,exact:typeof name==='string'})).toBeVisible();
 // UX-R225-B4-05: Sign Out is the last row of its group.
 await expect(more(page).locator('.live-account-signout-group > button').last()).toHaveClass(/live-account-signout(?:\s|$)/);
 // Each destination row: its page, More still current, and Back to More.
 for(const [row,workspace] of [['Payments','payments'],['Referrers','referrers'],['Expenses','expenses'],['Upcoming Charges','upcoming'],['Cash Dashboard','cash']] as const){
  await page.locator('.live-more-nav').getByRole('button',{name:row,exact:true}).click();
  await expect(page.locator(`main[data-workspace="${workspace}"]`)).toBeVisible();await expect(more(page)).toHaveCount(0);await oneCurrent(page,'More');
await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();await oneCurrent(page,'More');
 }
 // R225 B9: each section opens as a More destination (More still current) and Back, or the More tab, returns to More.
 await expect(page.locator('.live-more-nav [aria-expanded]')).toHaveCount(0);
 for(const [group,index,name] of [['Cash',1,'Cash Accounts'],['Partners',0,'Partners']] as const){
  await more(page).getByRole('navigation',{name:group,exact:true}).locator('.management-nav-item').nth(index).click();await expect(page.locator('main[data-workspace="management"]')).toBeVisible();await oneCurrent(page,'More');
  await expect(page.locator('.large-title-text')).toHaveText(name);await expect(page.getByRole('button',{name:'Back to Management',exact:true})).toHaveCount(0);
  if(group==='Cash'){await page.getByRole('button',{name:'Back to More',exact:true}).click()}else await bar(page).getByRole('button',{name:'More',exact:true}).click();
  await expect(more(page)).toBeVisible();await expect(managementList).toBeVisible();
 }
 // About and Saved changes from More come back to More too.
 await more(page).getByRole('button',{name:'About',exact:true}).click();await expect(page.getByRole('region',{name:'About',exact:true})).toBeVisible();await oneCurrent(page,'More');
 await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();
 await more(page).getByRole('button',{name:/^(?:Waiting to sync|Saved changes)/}).click();await expect(more(page)).toHaveCount(0);await oneCurrent(page,'More');await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();
 // The language choice in More changes the language where it is.
 await more(page).getByRole('button',{name:'ไทย',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('lang','th');await expect(more(page)).toBeVisible();await oneCurrent(page,'เพิ่มเติม');
 await more(page).getByRole('button',{name:'EN',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('lang','en');
});

// UX-R225-B3-01 and B3-05: a page pushed from a scrolled More opens at the top and Back to More returns to the same place;
// More rows end in a chevron in the secondary label colour.
test('a page opened from a scrolled More starts at the top; Back to More returns to where More was',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{height:560});await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();
 const chevron=page.locator('.live-more-nav .more-row-chevron').first();
 expect(await chevron.evaluate(svg=>{const probe=document.createElement('span');probe.style.color='var(--label-secondary)';document.body.append(probe);const expected=getComputedStyle(probe).color;probe.remove();return getComputedStyle(svg).color===expected&&svg.querySelector('path')?.getAttribute('d')})).toBe('m9 5 7 7-7 7');
 // Scrolled so the row is in view, then tapped where it is (Playwright's own click could scroll it first).
 const cash=page.locator('.live-more-nav').getByRole('button',{name:'Cash Dashboard',exact:true});
 const scrolled=await cash.evaluate(row=>{row.scrollIntoView({block:'center'});return window.scrollY});expect(scrolled).toBeGreaterThan(50);
 await cash.evaluate(row=>(row as HTMLElement).click());await expect(page.locator('main[data-workspace="cash"]')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0);
 await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(scrolled);
 const about=more(page).getByRole('button',{name:'About',exact:true}),aboutScrolled=await about.evaluate(row=>{row.scrollIntoView({block:'center'});return window.scrollY});expect(aboutScrolled).toBeGreaterThan(50);
 await about.evaluate(row=>(row as HTMLElement).click());await expect(page.getByRole('region',{name:'About',exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0);
 await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(aboutScrolled);
 // UX-R225-B3-02: a tapped tab keeps no hover fill (the selected label keeps its contrast).
 await bar(page).getByRole('button',{name:'Borrowers',exact:true}).hover();
 expect(await bar(page).getByRole('button',{name:'Borrowers',exact:true}).evaluate(e=>getComputedStyle(e).backgroundColor)).toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
});

test('a read-only user sees no business tab or More row; More keeps About, language and Sign out',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{base:readOnly});
 expect(await labels(page)).toEqual(['Collection','Borrowers','More']);
 await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();await oneCurrent(page,'More');
 await expect(page.locator('.live-more-nav')).toHaveCount(0);
 for(const name of ['Payments','Referrers','Expenses','Cash','Cash Dashboard','Partners','Management','Dashboard'])await expect(page.getByRole('button',{name,exact:true})).toHaveCount(0);
 for(const name of ['About','EN','ไทย','Sign Out'])await expect(more(page).getByRole('button',{name,exact:true})).toBeVisible();
});

// R225 B5 (owner, Will; reverses B3 decision 5 for reviewers): a reviewer with Chat has the Review tab with its count, and Chat
// is the first More row (opened from More it has Back to More); a user who is not a reviewer keeps the Chat tab.
test('a reviewer with Chat has the Review tab with its count and finds Chat first in More',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{reviewer:true});
 const tab=bar(page).getByRole('button',{name:'Review, 1 to do',exact:true});await expect(tab).toBeVisible();await expect(tab.locator('.live-nav-count')).toHaveText('1');
 expect(await labels(page)).toEqual(['Dashboard','Collection','Borrowers','Review, 1 to do','More']);
 await expect(bar(page).getByRole('button',{name:'More',exact:true}).locator('.live-nav-count')).toHaveCount(0);
 await tab.click();await expect(page.locator('.review-row').first()).toBeVisible();await oneCurrent(page,'Review, 1 to do');
 await expect(page.getByRole('button',{name:'Back to More',exact:true})).toHaveCount(0);
 await bar(page).getByRole('button',{name:'More',exact:true}).click();const first=page.locator('.live-more-nav > button').first();await expect(first).toHaveAttribute('aria-label','Chat');
 await first.click();await expect(page.locator('main[data-workspace="chat"]')).toBeVisible();await oneCurrent(page,'More');
 await page.getByRole('button',{name:'Back to More',exact:true}).click();await expect(more(page)).toBeVisible();
});
test('a user with Chat who is not a reviewer keeps the Chat tab, and More does not list Chat',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page);
 expect(await labels(page)).toEqual(['Dashboard','Collection','Borrowers','Chat','More']);
 await bar(page).getByRole('button',{name:'Chat',exact:true}).click();await expect(page.locator('main[data-workspace="chat"]')).toBeVisible();await oneCurrent(page,'Chat');
 await expect(page.getByRole('button',{name:'Back to More',exact:true})).toHaveCount(0);
 await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();
 await expect(page.locator('.live-more-nav').getByRole('button',{name:'Chat',exact:true})).toHaveCount(0);await expect(page.locator('.live-more-nav').getByRole('button',{name:/^Review/})).toHaveCount(0);
});

test('large titles: no DEV tag beside the Dashboard title (B6), and the bar title appears once a top-level list scrolls',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{height:700});
 const shell=page.locator('.live-shell'),large=page.locator('.large-title'),barTitle=page.locator('.topbar .live-bar-title');
 await bar(page).getByRole('button',{name:'Dashboard',exact:true}).click();await expect(large).toContainText('Dashboard');await expect(large).toHaveText('Dashboard');await expect(page.locator('.env-tag,.about-environment-tag')).toHaveCount(0);
 await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
 await bar(page).getByRole('button',{name:'Borrowers',exact:true}).click();await expect(page.locator('.borrower-tile-main')).toHaveCount(40);
 await expect(large).toContainText('Borrowers');await expect(page.locator('.large-title-block').getByRole('button',{name:'Search Borrowers',exact:true})).toBeVisible();
 await page.evaluate(()=>window.scrollTo(0,0));await expect(shell).not.toHaveAttribute('data-title-collapsed',/.*/);await expect.poll(()=>barTitle.evaluate(e=>getComputedStyle(e).opacity)).toBe('0');
 await page.evaluate(()=>window.scrollTo(0,600));await expect(shell).toHaveAttribute('data-title-collapsed','');await expect.poll(()=>barTitle.evaluate(e=>getComputedStyle(e).opacity)).toBe('1');
 await expect(barTitle).toContainText('Borrowers');await expect(barTitle.locator('.env-tag')).toHaveCount(0);
 // UX-R225-B3-04: at the largest Text Size the bar title stays one line at 17 px and the bar keeps its height.
 const header=page.locator('.topbar'),before=(await header.boundingBox())!.height;
 await bar(page).getByRole('button',{name:'More',exact:true}).click();await more(page).getByRole('button',{name:'Upcoming Charges',exact:true}).click();await expect(page.locator('main[data-workspace="upcoming"]')).toBeVisible();
 const title=page.locator('.topbar .live-bar-title h1'),size=await title.evaluate(h=>getComputedStyle(h).fontSize);
 await page.evaluate(()=>{document.documentElement.style.setProperty('--text-scale','1.5');window.scrollTo(0,400)});
 expect(await title.evaluate(h=>({size:getComputedStyle(h).fontSize,wrap:getComputedStyle(h).whiteSpace,overflow:getComputedStyle(h).textOverflow,oneLine:h.getBoundingClientRect().height<1.6*parseFloat(getComputedStyle(h).fontSize)}))).toEqual({size,wrap:'nowrap',overflow:'ellipsis',oneLine:true});
 expect(Math.abs((await header.boundingBox())!.height-before)).toBeLessThanOrEqual(1);
 await page.evaluate(()=>document.documentElement.style.removeProperty('--text-scale'));
});

// R225 B8 (owner, Will's iPhone in Thai): the bar is transparent with a fade at its bottom edge, so a large title that has
// reached the bar is collapsed and hidden; the fade never shows a second title behind the logo. Checked after tab switches,
// at each scroll step, after a push, Back and a tab switch during a push; no motion layer is left behind.
async function noGhostTitle(page:Page,step:string){
 await navSettled(page);
 await expect.poll(()=>page.evaluate(()=>{
  const bar=document.querySelector('.topbar')!.getBoundingClientRect(),title=document.querySelector<HTMLElement>('.large-title');
  if(document.querySelector('[data-nav-layer]'))return 'motion layer left';
  if(!title)return 'ok';
  const box=title.getBoundingClientRect(),opacity=Number(getComputedStyle(title).opacity);
  return box.top>=bar.bottom||opacity===0?'ok':`large title at ${Math.round(box.top)} under the bar (bottom ${Math.round(bar.bottom)}), opacity ${opacity}`;
 }),{message:step}).toBe('ok');
}
for(const [language,borrowersTab,width] of [['ไทย','ผู้กู้',undefined],['EN','Borrowers',undefined],['ไทย','ผู้กู้',440]] as const)test(`R225 B8: in ${language}${width?` at ${width} px`:''} no large title shows through the transparent bar after tab switches, scrolling, push, Back or a switch during a push`,async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{width,height:700});
 // The account's saved language (the mocked preferences answer English, which later reads would restore).
 await page.route(COMMAND+'/api/preferences',r=>r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,item:{language:language==='EN'?'English':'ไทย',statementAccountId:null,statementDate:null},accounts:[],dates:[]})}).catch(()=>{}));
 await chooseLanguage(page,language);
 const tab=(name:string)=>bar(page).getByRole('button',{name,exact:true}),shell=page.locator('.live-shell');
 await tab(borrowersTab).click();await expect(page.locator('.borrower-tile-main')).toHaveCount(40);await noGhostTitle(page,'Borrowers at the top');
 // A tab switch opens a list at the page top (its large title and search), not with the list panel pulled up under the bar.
 expect(await page.evaluate(()=>window.scrollY)).toBe(0);
 await expect(page.locator('.large-title')).toHaveCSS('opacity','1');await expect(shell).not.toHaveAttribute('data-title-collapsed',/.*/);
 for(const y of [6,12,20,30,45,60,80,120,600]){await page.evaluate(top=>window.scrollTo(0,top),y);await noGhostTitle(page,'Borrowers scrolled '+y)}
 await expect(shell).toHaveAttribute('data-title-collapsed','');
 const tabs=bar(page).locator(':scope > button'),count=await tabs.count();
 for(const index of [...Array(count).keys(),2]){await tabs.nth(index).click();await noGhostTitle(page,'after tab '+index);await page.evaluate(()=>window.scrollTo(0,40));await noGhostTitle(page,'tab '+index+' scrolled 40')}
 await page.evaluate(()=>window.scrollTo(0,300));await page.locator('.borrower-tile-main').nth(8).click();await expect(page.locator('.topbar .live-menu-toggle.has-back')).toBeVisible();await noGhostTitle(page,'after a push');
 await page.locator('.topbar .live-menu-toggle.has-back').click();await expect(page.locator('.borrower-tile-main').first()).toBeVisible();await noGhostTitle(page,'after Back');
 await page.locator('.borrower-tile-main').nth(8).click();await tabs.first().click();await noGhostTitle(page,'after a tab switch during a push');
 await tabs.nth(2).click();await noGhostTitle(page,'back on Borrowers');await expect(tabs.nth(2)).toHaveAttribute('aria-current','page');
});

// R225 B5: iPad portrait keeps the tab bar with one centred column of at most 700 px (NAV-04); More is capped near 560 px
// (UX-R225-B3-10) with 44 px language buttons (UX-R225-B4-11); the logo shows on top-level screens only (UX-R225-B3-07).
// R225 B6 (owner, installed iPhone: "empty space below the bottom bar"): the bar is the iOS height, 50 px of items above the
// home-indicator inset (a 34 px inset is simulated on Chromium; WebKit's inset is 0 here).
// R225 B7 (Liquid Glass, spec 7 and 9.1): the bar floats as a glass capsule, the items plus a 6 px rim (62 px), 12 px from the
// sides and 12 px above the screen edge or the inset less 12 px (as iOS 26 places it), the labels inside the rim; B6-06's fill
// under the bar is gone (nothing is below it to cover).
test('the tab bar is a floating 62 px capsule above the home-indicator inset, 12 px from the edges',async({page,browserName})=>{
 await open(page,{width:440,height:956});const inset=browserName==='chromium'?34:0;
 if(inset){const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setSafeAreaInsetsOverride' as never,{insets:{top:62,bottom:inset,left:0,right:0}} as never)}
 const nav=bar(page),gap=Math.max(12,inset-12);await expect.poll(()=>nav.evaluate(e=>Math.round(innerHeight-e.getBoundingClientRect().bottom))).toBe(gap);
 const m=await nav.evaluate(e=>{const r=e.getBoundingClientRect(),labels=[...e.querySelectorAll('.live-nav-label')].map(l=>l.getBoundingClientRect().bottom);return {left:r.left,right:r.right,bottom:r.bottom,height:r.height,radius:getComputedStyle(e).borderTopLeftRadius,label:Math.max(...labels),buttons:[...e.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height),after:getComputedStyle(e,'::after').content}});
 expect(Math.abs(m.height-62)).toBeLessThanOrEqual(1);expect(m.radius).toBe(m.height/2+'px');expect([m.left,440-m.right]).toEqual([12,12]);
 expect(m.bottom-m.label).toBeGreaterThanOrEqual(5);for(const h of m.buttons)expect(h).toBeGreaterThanOrEqual(44);expect(m.after).toBe('none');
});

test('iPad portrait: a centred 700 px column, More near 560 px with 44 px language buttons, the logo on top-level screens only',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{width:820,height:1106});await expect(bar(page)).toBeVisible();
 const column=async(locator:any)=>locator.evaluate((node:Element)=>{const r=node.getBoundingClientRect();return {width:r.width,left:r.left,right:innerWidth-r.right}});
 const main=await column(page.locator('main#main'));expect(main.width).toBeLessThanOrEqual(700);expect(Math.abs(main.left-main.right)).toBeLessThanOrEqual(1);
 await expect(page.locator('.live-brand .brand-logo')).toBeVisible();
 await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();
 const view=await column(more(page));expect(view.width).toBeLessThanOrEqual(560);expect(Math.abs(view.left-view.right)).toBeLessThanOrEqual(1);
 for(const name of ['EN','ไทย'])expect((await more(page).getByRole('button',{name,exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
 await page.locator('.live-more-nav').getByRole('button',{name:'Upcoming Charges',exact:true}).click();await expect(page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first()).toBeVisible();
 await expect(page.locator('.live-brand .brand-logo')).toBeHidden();
});
test('from 1051 px the sidebar keeps every destination and there is no More',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{width:1280,height:900,reviewer:true});
 const sidebar=page.locator('#live-desktop-navigation');await expect(sidebar).toBeVisible();await expect(bar(page)).toBeHidden();
 // Review joins once the reviewer check answers, and its count after that: poll the whole list until both have arrived.
 // R225 B10a: Cash, Partners and Others are the groups' toggles (closed), in place of Cash and Management.
 const entries=()=>sidebar.locator('nav > button:not(.management-nav-item)').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label')));
 // R228 B3 (owner, 20 December 2026): the iPhone order: the tabs without More (Review for this reviewer), then More's list
 // (Chat first for a reviewer with Chat).
 await expect.poll(entries,{timeout:10000}).toEqual(['Dashboard','Collection','Borrowers','Review, 1 to do','Chat','Payments','Referrers','Expenses','Upcoming Charges','Cash','Partners','Others']);
 await expect(page.getByRole('button',{name:/^More/}).filter({visible:true})).toHaveCount(0);await expect(more(page)).toHaveCount(0);
 for(const name of ['About','Sign Out'])await expect(sidebar.getByRole('button',{name,exact:true})).toBeVisible();
 // A phone left on More that widens past 1051 px lands on a sidebar destination.
 await page.setViewportSize({width:390,height:844});await bar(page).getByRole('button',{name:/^More/}).click();await expect(more(page)).toBeVisible();
 await page.setViewportSize({width:1280,height:900});await expect(more(page)).toHaveCount(0);await expect(page.locator('main[data-workspace="dashboard"]')).toBeVisible();
});

test('signed out on a phone: no menu button; the card keeps About and the language choice',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{signIn:false});
 await expect(page.getByRole('heading',{name:'Sign in to continue',exact:true})).toBeVisible();
 await expect(bar(page)).toHaveCount(0);await expect(page.getByRole('button',{name:'Open Navigation',exact:true})).toHaveCount(0);
 const card=page.locator('.access-blocked');await expect(card.getByRole('button',{name:'About',exact:true})).toBeVisible();await expect(card.getByRole('button',{name:'ไทย',exact:true})).toBeVisible();
 // The card's own About and language are not repeated by the account controls below it.
 await expect(page.getByRole('button',{name:'About',exact:true}).filter({visible:true})).toHaveCount(1);await expect(page.getByRole('button',{name:'ไทย',exact:true}).filter({visible:true})).toHaveCount(1);
});

test('installed app on a phone: Install app and Update and reload sit on the signed-out card',async({},info)=>{test.skip(android(test.info()),ANDROID);
 test.skip(!runsOnce(info),'The built canonical app with its service worker runs once');
 const fixture=await startCanonicalFixture(),browser=await chromium.launch({args:fixtureLaunchArgs(fixture.port)});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('**/*',r=>new URL(r.request().url()).hostname==='dev-lm.mw-credit.com'?r.continue():r.abort());
  const page=await context.newPage();await page.goto('https://dev-lm.mw-credit.com');assertServed(fixture);await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true);
  const card=page.locator('.card-account-controls').filter({visible:true});
  await page.evaluate(()=>{const event=new Event('beforeinstallprompt',{cancelable:true});Object.assign(event,{prompt:async()=>{},userChoice:Promise.resolve({outcome:'dismissed'})});window.dispatchEvent(event)});
  await expect(card.getByRole('button',{name:'Install App',exact:true})).toBeVisible();
  fixture.setVersion('more-tab-next');await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration())!.update()});
  await expect(card.getByRole('button',{name:'Update and Reload',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Open Navigation',exact:true})).toHaveCount(0);
 }finally{await browser.close();await fixture.close()}
});

// R225 B6 (UX-R225-B6-08, 08b): the status bar style stays default (black-translucent drew white status text over the light
// bar; the edge-to-edge status area is B7), but the page is viewport-fit=cover, so a top inset is still honoured: with the
// iPhone's 59 px inset, nothing readable or tappable starts above it on any screen at the top of its scroll.
test('with a 59 px status-bar inset no screen puts text or a control under the status bar',async({page,browserName})=>{
 test.skip(browserName!=='chromium','The inset is simulated through Chromium only');
 const top=59,inset=async()=>{const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setSafeAreaInsetsOverride' as never,{insets:{top,bottom:34,left:0,right:0}} as never)};
 const under=()=>page.evaluate(limit=>{const found:string[]=[];for(const node of Array.from(document.querySelectorAll<HTMLElement>('body *'))){
   const style=getComputedStyle(node);if(style.visibility==='hidden'||style.display==='none'||Number(style.opacity)===0||node.closest('[aria-hidden="true"],[inert]'))continue;
   const own=[...node.childNodes].some(child=>child.nodeType===3&&child.textContent!.trim())||node.matches('button,input,select,textarea,a[href],img,svg');if(!own)continue;
   const r=node.getBoundingClientRect();if(r.width>0&&r.height>0&&r.bottom>0&&r.top<limit-.5)found.push((node.className||node.tagName)+' @'+Math.round(r.top))}
  return found},top);
 const check=async(screen:string)=>{await expect(page.locator('[data-nav-layer]')).toHaveCount(0);await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(120);expect(await under(),screen).toEqual([])};
 await open(page,{signIn:false});await inset();await expect(page.getByRole('button',{name:'Continue with Google',exact:true})).toBeVisible();await check('sign in');
 await page.getByRole('button',{name:'Continue with Google',exact:true}).click();await expect(bar(page)).toBeVisible();
 for(const tab of ['Dashboard','Collection','Borrowers','Chat','More']){await bar(page).getByRole('button',{name:tab,exact:true}).click();await oneCurrent(page,tab);await check(tab)}
 for(const [row,workspace] of [['Payments','payments'],['Referrers','referrers'],['Expenses','expenses'],['Upcoming Charges','upcoming'],['Cash Dashboard','cash']]){
  await page.locator('.live-more-nav').getByRole('button',{name:row,exact:true}).click();await expect(page.locator(`main[data-workspace="${workspace}"]`)).toBeVisible();await check(row);await page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first().click();await expect(more(page)).toBeVisible()}
 await more(page).getByRole('button',{name:'Cash Accounts',exact:true}).click();await expect(page.locator('main[data-workspace="management"]')).toBeVisible();await check('Management section');
 await page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first().click();await expect(more(page)).toBeVisible();
 for(const row of [/^(?:Waiting to sync|Saved changes)/,'About']){
  await more(page).getByRole('button',{name:row,exact:typeof row==='string'}).click();await expect(more(page)).toHaveCount(0);await check(String(row));await page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first().click();await expect(more(page)).toBeVisible()}
 await bar(page).getByRole('button',{name:'Borrowers',exact:true}).click();await page.locator('.borrower-tile-main').first().click();await expect(page.getByRole('button',{name:/^Back to/}).filter({visible:true}).first()).toBeVisible();await check('borrower record');
});

// R225 B9 (owner): a Management section opened from More's Management group returns to More where it was; in Thai at 390 px
// the group title and every section label sit on one line.
test('R225 B9: More keeps its scroll after a Management section; Thai labels fit at 390 px',async({page})=>{test.skip(android(test.info()),ANDROID);
 test.skip(page.viewportSize()!.width>1050,'More is the stacked layout');
 await open(page,{width:390,height:600});await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();
 const row=more(page).locator('nav.more-group-list .management-nav-item').last();await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.waitForTimeout(150);await expect(row).toBeInViewport();
 // A tap where the row is (no actionability scroll: Playwright would move the page to reveal a row under a bar first).
 const before=await page.evaluate(()=>scrollY);expect(before).toBeGreaterThan(0);
 await row.evaluate(node=>(node as HTMLElement).click());await expect(page.locator('main[data-workspace="management"]')).toBeVisible();
 await page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first().click();await expect(more(page)).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(before-2);expect(await page.evaluate(()=>scrollY)).toBeLessThan(before+2);
 // R225 B10a: three group titles (Cash, Partners, Others) over eight rows.
 await chooseLanguage(page,'ไทย');const title=more(page).locator('.more-section-title');await expect(title).toHaveText(['เงินสด','หุ้นส่วน','อื่น ๆ']);
 const lines=await more(page).locator('nav.more-group-list .live-nav-label, .more-section-title').evaluateAll(nodes=>nodes.map(node=>{const range=document.createRange();range.selectNodeContents(node);const rects=[...range.getClientRects()].map(r=>Math.round(r.top));return {text:node.textContent,lines:new Set(rects).size,overflow:node.scrollWidth>node.clientWidth+1}}));
 expect(lines.length).toBe(11);for(const line of lines)expect(line,line.text??'').toEqual({text:line.text,lines:1,overflow:false});
});

// R225 B6 (UX-R225-B6-05): after a tap on Back the opened row has focus again without a focus ring (a brief grey highlight
// instead); a key press gives the ring back, so keyboard focus is always drawn.
test('Back after a tap focuses the opened row without a ring; a key press brings the ring back',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page);await bar(page).getByRole('button',{name:'Borrowers',exact:true}).click();
 const row=page.locator('.borrower-tile-main').nth(3);await row.click();
 await page.getByRole('button',{name:'Back to Borrowers',exact:true}).filter({visible:true}).first().click();
 const focused=()=>page.evaluate(()=>{const e=document.activeElement as HTMLElement;return {row:e.classList.contains('borrower-tile-main'),quiet:e.hasAttribute('data-quiet-focus'),outline:getComputedStyle(e).outlineStyle}});
 await expect.poll(focused).toEqual({row:true,quiet:true,outline:'none'});
 await page.keyboard.press('Shift');expect((await focused()).quiet).toBe(false);
});

// R225 B6 (Chase, B6a check): the tapped More row leaves with the push, so focus fell to <body>. After the push the new page's
// heading has focus, and after Back the row that opened it; both without a ring after a tap.
test('push focuses the new page heading and Back the More row that opened it, without a ring',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page);await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible();
 const active=()=>page.evaluate(()=>{const e=document.activeElement as HTMLElement;return {tag:e.tagName,label:e.getAttribute('aria-label')??e.textContent?.trim(),quiet:e.hasAttribute('data-quiet-focus'),outline:getComputedStyle(e).outlineStyle}});
 await page.locator('.live-more-nav').getByRole('button',{name:'Payments',exact:true}).click();await expect(page.locator('main[data-workspace="payments"]')).toBeVisible();
 await expect.poll(async()=>{const a=await active();return /^H[1-3]$/.test(a.tag)&&a.quiet&&a.outline==='none'}).toBe(true);
 await page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true}).first().click();await expect(more(page)).toBeVisible();
 await expect.poll(active).toEqual({tag:'BUTTON',label:'Payments',quiet:true,outline:'none'});
});

// R225 B6 (UX-R225-B6-12, B6-15): every page opened from More, Chat and Saved Changes included, opens with its large title,
// and About and Saved Changes do not repeat it as a visible heading. The borrower-name search shows only on the pages it
// filters (Borrowers, Collection, Payments), never on a Management section or Referrers.
test('R225 B6c: More pages open with the large title and no repeated heading; the name search only where it filters',async({page})=>{test.skip(android(test.info()),ANDROID);
 test.skip(page.viewportSize()!.width>1050,'Large titles and More are the stacked layout');
 await open(page,{reviewer:true});
 const largeTitle=page.locator('.large-title-text'),search=page.locator('.large-title-block > :not(.large-title)');
 const toMore=async()=>{const back=page.getByRole('button',{name:'Back to More',exact:true}).filter({visible:true});if(await back.count())await back.first().click();else await bar(page).getByRole('button',{name:'More',exact:true}).click();await expect(more(page)).toBeVisible()};
 const shownOnce=async(name:string)=>{const heading=page.locator('main').getByRole('heading',{name,exact:true});await expect(heading).toHaveCount(1);return heading.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width>1))};
 await toMore();await page.locator('.live-more-nav').getByRole('button',{name:'Chat',exact:true}).click();await expect(page.locator('main[data-workspace="chat"]')).toBeVisible();
 await expect(largeTitle).toHaveText('Chat');await expect(search).toHaveCount(0);
 await toMore();await more(page).getByRole('button',{name:/^(?:Waiting to sync|Saved changes)/}).click();await expect(largeTitle).toHaveText('Saved Changes');
 // The page's own heading stays for assistive technology (and as the focus target), drawn nowhere.
 expect(await shownOnce('Saved Changes')).toEqual([false]);await expect(search).toHaveCount(0);
 await toMore();await more(page).getByRole('button',{name:'About',exact:true}).click();await expect(largeTitle).toHaveText('About');expect(await shownOnce('About')).toEqual([false]);
 for(const [row,shows] of [['Payments',true],['Referrers',false],['Expenses',false],['Cash Dashboard',false]] as const){
  await toMore();await page.locator('.live-more-nav').getByRole('button',{name:row,exact:true}).click();await expect(largeTitle).toHaveText(row);await expect(search,row).toHaveCount(shows?1:0)}
 await toMore();await more(page).getByRole('button',{name:'Cash Accounts',exact:true}).click();
 await expect(page.locator('main[data-workspace="management"]')).toBeVisible();await expect(largeTitle).toBeVisible();await expect(search).toHaveCount(0);
 for(const tab of ['Borrowers','Collection']){await bar(page).getByRole('button',{name:tab,exact:true}).click();await expect(largeTitle).toHaveText(tab);await expect(search,tab).toHaveCount(1)}
 // UX-R225-B6-21: To Do and Done are a segmented control: one rounded track, the chosen segment raised, 44 px segments.
 await bar(page).getByRole('button',{name:/^Review/}).click();const tabs=page.getByRole('tablist',{name:'Review lists',exact:true});await expect(tabs).toBeVisible();
 expect(await tabs.evaluate(node=>{const style=getComputedStyle(node),segments=[...node.querySelectorAll('[role=tab]')].map(tab=>{const s=getComputedStyle(tab);return {selected:tab.getAttribute('aria-selected'),raised:s.boxShadow!=='none',underline:s.borderBottomWidth,tall:tab.getBoundingClientRect().height>=44}});return {radius:style.borderTopLeftRadius,segments}})).toEqual({radius:'24px'/* R225 B7: the glass capsule track around 44 px segments */,segments:[{selected:'true',raised:true,underline:'0px',tall:true},{selected:'false',raised:false,underline:'0px',tall:true}]});
});

// R225 B6 (UX-R225-B6-20): Sign Out asks first, in an action sheet with Cancel focused; Cancel, Escape and a tap outside keep
// the session; the red Sign Out signs out.
test('R225 B6c: Sign Out asks in an action sheet; Cancel, Escape and a tap outside keep the session',async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page);
 const stacked=page.viewportSize()!.width<=1050;if(stacked)await bar(page).getByRole('button',{name:'More',exact:true}).click();
 const signOut=page.locator('.live-account-signout').filter({visible:true}).first(),sheet=page.locator('dialog.action-sheet');
 await signOut.click();await expect(sheet).toBeVisible();await expect(sheet).toHaveJSProperty('open',true);
 await expect(sheet.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();await expect(sheet).toContainText('Sign out of MW Credit on this device?');
 const geometry=await sheet.evaluate(node=>{const r=node.getBoundingClientRect(),buttons=[...node.querySelectorAll('button')].map(button=>button.getBoundingClientRect().height);return {bottom:Math.round(innerHeight-r.bottom),centred:Math.abs(r.left+r.width/2-innerWidth/2)<2,buttons,destructive:getComputedStyle(node.querySelector('.action-sheet-destructive')!).color}});
 expect(geometry.centred).toBe(true);for(const height of geometry.buttons)expect(height).toBeGreaterThanOrEqual(44);expect(geometry.destructive).toBe('rgb(179, 38, 30)');
 if(page.viewportSize()!.width<768)expect(geometry.bottom).toBeLessThanOrEqual(8);
 await sheet.getByRole('button',{name:'Cancel',exact:true}).click();await expect(sheet).toHaveCount(0);await expect(signOut).toBeFocused();
 await signOut.click();await expect(sheet).toBeVisible();await page.keyboard.press('Escape');await expect(sheet).toHaveCount(0);
 await signOut.click();await expect(sheet).toBeVisible();await page.mouse.click(page.viewportSize()!.width/2,8);await expect(sheet).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Continue with Google',exact:true})).toHaveCount(0);
 // Two presses in one task (a script's double click) sign out once, as a real double tap does.
 await signOut.click();await sheet.locator('.action-sheet-destructive').evaluate(button=>{(button as HTMLElement).click();(button as HTMLElement).click()});await expect(page.getByRole('button',{name:'Continue with Google',exact:true})).toBeVisible();
 await page.waitForTimeout(300);expect(await page.evaluate(()=>(window as any).__signOuts)).toBe(1);
});

// R225 B8 (owner, Will on Windows): the sidebar's icons, its collapse button and the Review badge stay where they are when
// the sidebar collapses to the rail or expands; only the labels appear and go (the current pill narrows round the icon).
const sidebarMarks=(page:Page)=>page.evaluate(()=>{
 // R225 B10a: with the three groups open the sidebar is taller than an 800 px window and scrolls; compare from its top.
 // R226 B11: the rows scroll inside the panel (Sign Out pinned at its foot), so both start at the top.
 const nav=document.querySelector('#live-desktop-navigation')!;nav.scrollTop=0;const rows=nav.querySelector(':scope > .live-vertical-nav');if(rows)rows.scrollTop=0;const panel=nav.getBoundingClientRect(),centre=(e:Element|null)=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round((r.left+r.right)/2*10)/10,y:Math.round((r.top+r.bottom)/2*10)/10}};
 return {panel:{left:panel.left,width:panel.width},icons:Array.from(nav.querySelectorAll('.live-vertical-nav > button:not(.nav-group-toggle) .live-nav-icon')).map(icon=>({name:icon.closest('button')!.getAttribute('aria-label'),...centre(icon)!})),
  toggle:centre(nav.querySelector('.live-nav-collapse')),badge:centre(nav.querySelector('.live-nav-count')),
  account:Array.from(nav.querySelectorAll('.live-account-controls button')).filter(b=>b.getClientRects().length).map(b=>({name:b.getAttribute('aria-label')??b.textContent,...centre(b.querySelector('svg')??b)!}))};
});
for(const width of [1280,1120])test(`R225 B8: at ${width} px the sidebar icons, collapse button and Review badge do not move when it collapses or expands`,async({page})=>{test.skip(android(test.info()),ANDROID);
 await open(page,{width,height:800,reviewer:true});await navSettled(page);
 const toggle=page.locator('#live-desktop-navigation .live-nav-collapse');
 const expanded=async()=>{if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');await navSettled(page);return sidebarMarks(page)};
 const collapsed=async()=>{if(await toggle.getAttribute('aria-expanded')!=='false')await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','false');await navSettled(page);return sidebarMarks(page)};
 const a=await expanded(),b=await collapsed(),c=await expanded();
 expect(a.icons.length).toBeGreaterThanOrEqual(8);expect(a.badge).not.toBeNull();
 const still=(a:Awaited<ReturnType<typeof sidebarMarks>>,b:typeof a,c:typeof a,state:string)=>{for(const [index,icon] of a.icons.entries())for(const other of [b.icons[index],c.icons[index]]){expect(other.name).toBe(icon.name);expect(Math.abs(other.x-icon.x),`${state}: ${icon.name} x ${icon.x} -> ${other.x}`).toBeLessThanOrEqual(1);expect(Math.abs(other.y-icon.y),`${state}: ${icon.name} y`).toBeLessThanOrEqual(1)}};
 still(a,b,c,'Management closed');
 for(const other of [b.toggle!,c.toggle!]){expect(Math.abs(other.x-a.toggle!.x),'collapse button x').toBeLessThanOrEqual(1);expect(Math.abs(other.y-a.toggle!.y),'collapse button y').toBeLessThanOrEqual(1)}
 for(const other of [b.badge!,c.badge!]){expect(Math.abs(other.x-a.badge!.x),'Review badge x').toBeLessThanOrEqual(1);expect(Math.abs(other.y-a.badge!.y),'Review badge y').toBeLessThanOrEqual(1)}
 // The collapse button lines up with the icons (one column); in the rail every icon sits at the rail's centre.
 expect(Math.abs(a.toggle!.x-a.icons[0].x)).toBeLessThanOrEqual(1);
 for(const icon of b.icons)expect(Math.abs(icon.x-(b.panel.left+b.panel.width/2)),icon.name+' rail centre').toBeLessThanOrEqual(1);
 // UX-R225-B10-01: expanded, a group toggle is a header (no icon, subhead semibold, secondary colour, the chevron at the trailing
 // edge) and its rows sit 12-16 px in from the top items' icons.
 const sidebar=page.locator('#live-desktop-navigation'),toggles=sidebar.locator('.nav-group-toggle');
 for(const group of ['cash','partners','others'])await sidebar.locator(`.nav-group-toggle[data-group="${group}"]`).click();await expect(sidebar.locator('.management-nav-item')).toHaveCount(8);
 await expect(toggles).toHaveCount(3);
 for(const index of [0,1,2]){const toggle=toggles.nth(index);await expect(toggle.locator('.nav-group-icon')).toBeHidden();await expect(toggle).toHaveCSS('font-size','15px');await expect(toggle).toHaveCSS('font-weight','600');
  const [box,chevron]=[(await toggle.boundingBox())!,(await toggle.locator('.nav-disclosure-icon').boundingBox())!];expect(box.x+box.width-(chevron.x+chevron.width)).toBeLessThanOrEqual(16)}
 expect(await toggles.first().evaluate(node=>getComputedStyle(node).color)).toBe(await page.evaluate(()=>{const probe=document.createElement('span');probe.style.color='var(--label-secondary)';document.body.append(probe);const colour=getComputedStyle(probe).color;probe.remove();return colour}));
 const topIcon=(await sidebar.locator('.live-vertical-nav > button:not(.nav-group-toggle):not(.management-nav-item) .live-nav-icon').first().boundingBox())!,rowIcon=(await sidebar.locator('.management-nav-item .live-nav-icon').first().boundingBox())!;
 expect(rowIcon.x-topIcon.x).toBeGreaterThanOrEqual(12);expect(rowIcon.x-topIcon.x).toBeLessThanOrEqual(16);
 // UX-R225-B10-02: in the rail the groups are closed, one icon each (rail-only icons, distinct from every row's), no row icons;
 // Review stays in view at 800 px; a group's icon opens the full sidebar with that group expanded.
 await collapsed();await expect(sidebar.locator('.management-nav-item')).toHaveCount(0);
 for(const index of [0,1,2]){await expect(toggles.nth(index)).toHaveAttribute('aria-expanded','false');await expect(toggles.nth(index).locator('.nav-group-icon')).toBeVisible()}
 const railIcons=await sidebar.locator('.live-vertical-nav > button svg').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-icon')));
 const groupIcons=await toggles.locator('.nav-group-icon svg').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-icon')));
 expect(groupIcons).toEqual(['cash-group','partners-group','management']);for(const icon of groupIcons)expect(railIcons.filter(other=>other===icon)).toHaveLength(1);
 await expect(sidebar.getByRole('button',{name:/^Review/})).toBeInViewport({ratio:1});
 await toggles.nth(1).click();await expect(toggle).toHaveAttribute('aria-expanded','true');await expect(toggles.nth(1)).toHaveAttribute('aria-expanded','true');
 await expect(sidebar.locator('.management-nav-item')).toHaveText(['Partners','Settlements','Contributions'].map(name=>new RegExp(name)));
 await expect(toggles.nth(0)).toHaveAttribute('aria-expanded','false');
});
