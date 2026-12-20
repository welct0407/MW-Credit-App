import{test,expect}from './fixtures/test';
import type{Page,Route}from'@playwright/test';

// R226 B11 (Archie's design, section 3): a borrower's Instagram accounts, the avatar and More's Accounts to Confirm, on the
// real device repository (synthetic scope) with invented accounts. Every API call is answered here; nothing leaves the test.
const html='<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/ig-accounts-harness.tsx"></script>';
const v=(c:string)=>c.repeat(64);
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
type Account={id:string;username:string;primary:boolean;state:'linked'|'pending';hasPhoto:boolean};
const base={description:'Synthetic',communicationName:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null,igGroupUrl:null,igGroupInviteLink:null,referralRebateRate:null,referralRebateCap:null,aiCollectionEnabled:true,aiMessagesEnabled:false,createdDate:'2026-12-01'};
const start=():Account[]=>[{id:'acc-1',username:'synthetic.first',primary:true,state:'linked',hasPhoto:true},{id:'acc-2',username:'synthetic.second',primary:false,state:'linked',hasPhoto:false},{id:'acc-3',username:'synthetic.flagged',primary:false,state:'pending',hasPhoto:false}];
type Server={accounts:Account[]|null;round:number;posts:any[];avatarReads:string[];pendingReads:number;answer:(body:any)=>{status?:number;json:any}|null;pending:{count:number;items:any[]};avatar:'png'|'missing'};
function server(overrides:Partial<Server>={}):Server{return {accounts:start(),round:0,posts:[],avatarReads:[],pendingReads:0,answer:()=>null,pending:{count:0,items:[]},avatar:'png',...overrides}}
const record=(s:Server)=>{const linked=s.accounts?.filter(row=>row.state==='linked')??[];return {...base,id:'B-1',name:'SYNTHETIC Borrower',instagramUsername:linked[0]?.username??null,version:v(String(s.round%10)),
 details:s.accounts?{igAccounts:s.accounts,igAccountsVersion:v(String.fromCharCode(97+s.round%6)),avatarVersion:linked[0]?.hasPhoto?'0123456789abcdef':null}:{}}};
// The server's effect of each account operation on the invented list.
function apply(s:Server,body:any){
 const list=s.accounts!,find=()=>list.find(row=>row.id===body.inputs.accountId)!;
 if(body.operation==='borrower.ig-account-link')list.push({id:'acc-'+(list.length+1),username:body.inputs.username,primary:!list.some(row=>row.state==='linked'),state:'linked',hasPhoto:false});
 if(body.operation==='borrower.ig-account-unlink')list.splice(list.indexOf(find()),1);
 if(body.operation==='borrower.ig-account-set-primary'){const row=find();list.splice(list.indexOf(row),1);list.unshift(row)}
 if(body.operation==='borrower.ig-account-confirm')find().state='linked';
 if(body.operation==='borrower.ig-account-reject')list.splice(list.indexOf(find()),1);
 let first=true;for(const row of list)if(row.state==='linked'){row.primary=first;first=false}else row.primary=false;
 s.accounts=[...list.filter(row=>row.state==='linked'),...list.filter(row=>row.state==='pending')];s.round++;
}
async function open(page:Page,s:Server,name:'record'|'rows'|'confirm',options:Record<string,unknown>={}){
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:html}));
 await page.route('**/api/**',(r:Route)=>{const url=new URL(r.request().url()),path=url.pathname;if(!path.startsWith('/api/'))return r.continue();
  if(path==='/api/borrower-records/B-1')return r.fulfill({json:{item:record(s)}});
  if(path==='/api/borrower-options')return r.fulfill({json:{accounts:[],referrers:[],truncated:false}});
  if(/^\/api\/borrowers\/[^/]+\/avatar$/.test(path)){s.avatarReads.push(path+url.search);expect(r.request().headers().authorization).toBe('Bearer synthetic-only');
   return s.avatar==='png'?r.fulfill({status:200,contentType:'image/png',headers:{'Cache-Control':'private, no-cache'},body:PNG}):r.fulfill({status:404,json:{ok:false,code:'not_found'}})}
  if(path==='/api/ig-accounts/pending'){s.pendingReads++;return r.fulfill({json:{ok:true,...s.pending}})}
  if(path==='/api/operations'&&r.request().method()==='POST'){const body=r.request().postDataJSON();s.posts.push(body);const custom=s.answer(body);if(custom)return r.fulfill({status:custom.status??200,json:custom.json});apply(s,body);return r.fulfill({json:{kind:'recorded',originalOutcome:{status:'applied'}}})}
  if(path.startsWith('/api/operations/'))return r.fulfill({json:{kind:'unresolved'}});
  return r.fulfill({status:404,json:{ok:false}})});
 await page.goto('/');
 await page.waitForFunction(()=>typeof (window as any).selectIgCase==='function');
 await page.evaluate(([name,options])=>(window as any).selectIgCase(name,options),[name,options] as const);
}
const group=(page:Page)=>page.locator('.ig-accounts');
const rows=(page:Page)=>group(page).locator('.ig-accounts-group:not(.ig-accounts-pending) .ig-account-name');
const queued=(page:Page)=>page.evaluate(()=>(window as any).__igRepo.list('pending'));
const exact={exact:true};

test('R226 accounts group: rows, Primary, header photo, Add Account sends one online-only link',async({page})=>{
 const s=server();await open(page,s,'record');
 await expect(group(page).getByRole('heading',{name:'Instagram Accounts',...exact})).toBeVisible();
 await expect(rows(page)).toHaveText(['@synthetic.first','@synthetic.second']);
 await expect(group(page).locator('.ig-account-primary')).toHaveText(['Primary']);
 await expect(page.locator('.ig-accounts-pending .ig-account-name')).toHaveText(['@synthetic.flagged']);
 // The edit field is replaced by the group; the header shows the primary's photo, decorative, beside the name.
 await expect(page.locator('.borrower-record form > label',{hasText:'Instagram Username'})).toHaveCount(0);await expect(page.locator('.borrower-record form > label',{hasText:'AI Collection Enabled'})).toBeVisible();
 const photo=page.locator('.borrower-record-heading h2 .list-lead img');await expect(photo).toHaveAttribute('alt','');await expect(page.locator('.borrower-record-heading h2 .list-lead')).toHaveAttribute('aria-hidden','true');
 await expect(page.locator('.borrower-record-heading h2')).toHaveText('SYNTHETIC Borrower - Synthetic');
 expect(s.avatarReads).toEqual(['/api/borrowers/B-1/avatar?v=0123456789abcdef']);
 // Every row is at least 44 px and the ··· control is a 44 px target.
 for(const box of await group(page).locator('.ig-account-row').evaluateAll(list=>list.map(e=>e.getBoundingClientRect().height)))expect(box).toBeGreaterThanOrEqual(44);
 const more=group(page).getByRole('button',{name:'Options for @synthetic.first',...exact});const size=await more.boundingBox();expect(size!.width).toBeGreaterThanOrEqual(44);expect(size!.height).toBeGreaterThanOrEqual(44);
 // Add Account: a sheet with one field; a pasted profile link (B11 follow-up) is sent as new.name; an invalid name is refused
 // before anything is sent.
 const addAccount=group(page).getByRole('button',{name:'Add Account',...exact});await addAccount.click();
 const sheet=page.getByRole('dialog',{name:'Add Account',...exact});await expect(sheet).toBeVisible();
 const field=sheet.getByRole('textbox',{name:'Instagram Username',...exact});
 // UX-06: the field has the focus on open; UX-12: no help line while the borrower has accounts.
 await expect(field).toBeFocused();await expect(sheet.locator('.field-help')).toHaveCount(0);
 await field.fill('bad name!');await sheet.getByRole('button',{name:'Add',...exact}).click();
 await expect(sheet.locator('.field-error')).toHaveText('Use 1 to 30 letters, numbers, periods or underscores.');expect(s.posts).toHaveLength(0);
 await field.fill(' https://www.instagram.com/New.Name/?igsh=SYNTHETIC ');await sheet.getByRole('button',{name:'Add',...exact}).click();
 await expect(sheet).toHaveCount(0);await expect.poll(()=>s.posts.length).toBe(1);
 expect(s.posts[0]).toMatchObject({operation:'borrower.ig-account-link',targetId:'B-1',expectedVersion:v('a'),predecessorRequestId:null,receiptId:null,inputs:{username:'new.name'}});
 expect(Object.keys(s.posts[0].inputs)).toEqual(['username']);
 await expect(rows(page)).toHaveText(['@synthetic.first','@synthetic.second','@new.name']);
 await expect(group(page).locator('[role=status]')).toHaveText('@new.name added');
 // UX-06: Add Account has the focus back after the add.
 await expect(addAccount).toBeFocused();
 // Online only: nothing was stored in the offline queue.
 expect(await queued(page)).toEqual([]);
});

test('R226 accounts group: ··· menu makes primary, Unlink asks first, Open Chat names the account',async({page})=>{
 const s=server();await open(page,s,'record');await expect(rows(page)).toHaveCount(2);
 await group(page).getByRole('button',{name:'Options for @synthetic.second',...exact}).click();
 const menu=page.getByRole('dialog',{name:'@synthetic.second',...exact});
 await expect(menu.locator('.action-sheet-button')).toHaveText(['Make Primary','Open Chat','Unlink','Cancel']);
 await menu.getByRole('button',{name:'Make Primary',...exact}).click();
 await expect.poll(()=>s.posts.length).toBe(1);expect(s.posts[0]).toMatchObject({operation:'borrower.ig-account-set-primary',inputs:{accountId:'acc-2'},expectedVersion:v('a')});
 await expect(rows(page)).toHaveText(['@synthetic.second','@synthetic.first']);await expect(group(page).locator('.ig-account-row').first()).toContainText('Primary');
 // The primary's menu has no Make Primary.
 await group(page).getByRole('button',{name:'Options for @synthetic.second',...exact}).click();
 await expect(page.getByRole('dialog',{name:'@synthetic.second',...exact}).locator('.action-sheet-button')).toHaveText(['Open Chat','Unlink','Cancel']);
 await page.getByRole('button',{name:'Cancel',...exact}).click();
 // Unlink: the confirm's Cancel sends nothing; its Unlink sends one command.
 await group(page).getByRole('button',{name:'Options for @synthetic.first',...exact}).click();await page.getByRole('button',{name:'Unlink',...exact}).click();
 const confirm=page.getByRole('dialog',{name:'Unlink',...exact});await expect(confirm).toContainText('Unlink @synthetic.first from this borrower? Its profile photo is deleted.');
 await confirm.getByRole('button',{name:'Cancel',...exact}).click();await expect(confirm).toHaveCount(0);expect(s.posts).toHaveLength(1);
 await group(page).getByRole('button',{name:'Options for @synthetic.first',...exact}).click();await page.getByRole('button',{name:'Unlink',...exact}).click();
 await page.getByRole('dialog',{name:'Unlink',...exact}).getByRole('button',{name:'Unlink',...exact}).click();
 await expect.poll(()=>s.posts.length).toBe(2);expect(s.posts[1]).toMatchObject({operation:'borrower.ig-account-unlink',inputs:{accountId:'acc-1'},expectedVersion:v('b')});
 await expect(rows(page)).toHaveText(['@synthetic.second']);
 // Open Chat opens the account's direct message link in a new window (answered here, never fetched).
 await page.context().route('https://ig.me/**',r=>r.fulfill({contentType:'text/html',body:'synthetic'}));const popup=page.waitForEvent('popup');await group(page).getByRole('button',{name:'Options for @synthetic.second',...exact}).click();await page.getByRole('button',{name:'Open Chat',...exact}).click();
 expect((await popup).url()).toBe('https://ig.me/m/synthetic.second');
});

test('R226 Needs Confirmation: Confirm and Not Theirs; a refusal names the reason and sends nothing more',async({page})=>{
 const s=server();await open(page,s,'record');
 await expect(page.getByRole('heading',{name:'Needs Confirmation',...exact})).toBeVisible();
 await page.getByRole('button',{name:'Confirm @synthetic.flagged',...exact}).click();
 await expect.poll(()=>s.posts.length).toBe(1);expect(s.posts[0]).toMatchObject({operation:'borrower.ig-account-confirm',inputs:{accountId:'acc-3'}});
 await expect(rows(page)).toHaveText(['@synthetic.first','@synthetic.second','@synthetic.flagged']);await expect(page.getByRole('heading',{name:'Needs Confirmation',...exact})).toHaveCount(0);
 // A new flag, then Not Theirs.
 s.accounts!.push({id:'acc-9',username:'synthetic.other',primary:false,state:'pending',hasPhoto:false});s.round++;await page.evaluate(()=>dispatchEvent(new Event('focus')));
 await page.reload();await page.waitForFunction(()=>typeof (window as any).selectIgCase==='function');await page.evaluate(()=>(window as any).selectIgCase('record'));
 // UX-02: Confirm is the tinted capsule, Not Theirs the quiet one in the red token; both 44 px.
 const confirmButton=page.getByRole('button',{name:'Confirm @synthetic.other',...exact}),notTheirs=page.getByRole('button',{name:'@synthetic.other is not theirs',...exact});
 await expect(notTheirs).toBeVisible();
 const look=await page.evaluate(()=>{const css=(selector:string)=>getComputedStyle(document.querySelector(selector)!),probe=document.createElement('i');document.body.append(probe);
  const token=(name:string)=>{probe.style.color=`var(${name})`;return getComputedStyle(probe).color};
  const result={confirmBg:css('.ig-account-confirm').backgroundColor,confirmColor:css('.ig-account-confirm').color,tintSoft:token('--tint-soft'),tint:token('--tint'),rejectColor:css('.ig-account-reject').color,negative:token('--negative'),radius:css('.ig-account-confirm').borderRadius};probe.remove();return result});
 expect([look.confirmBg,look.confirmColor,look.rejectColor,look.radius]).toEqual([look.tintSoft,look.tint,look.negative,'22px']);
 for(const button of [confirmButton,notTheirs])expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 // UX-03: Not Theirs asks first; Cancel sends nothing.
 await notTheirs.click();
 const ask=page.getByRole('dialog').filter({hasText:'Mark @synthetic.other as not theirs? It will not be suggested again.'});await expect(ask).toBeVisible();
 await ask.getByRole('button',{name:'Cancel',...exact}).click();await expect(ask).toHaveCount(0);expect(s.posts).toHaveLength(1);
 await notTheirs.click();await page.getByRole('dialog').filter({hasText:'Mark @synthetic.other'}).getByRole('button',{name:'Not Theirs',...exact}).click();
 await expect.poll(()=>s.posts.length).toBe(2);expect(s.posts[1]).toMatchObject({operation:'borrower.ig-account-reject',inputs:{accountId:'acc-9'}});
 await expect(page.locator('.ig-accounts-pending')).toHaveCount(0);
 // A username linked to another borrower is refused (invalid_reference): the reason shows and the list is unchanged.
 s.answer=body=>body.operation==='borrower.ig-account-link'?{json:{kind:'recorded',originalOutcome:{status:'rejected',code:'invalid_reference'}}}:null;
 await group(page).getByRole('button',{name:'Add Account',...exact}).click();await page.getByRole('textbox',{name:'Instagram Username',...exact}).fill('taken.elsewhere');await page.getByRole('button',{name:'Add',...exact}).click();
 await expect(page.getByRole('dialog',{name:'Add Account',...exact}).getByRole('alert')).toHaveText('This Instagram account is already linked to another borrower.');
 expect(s.posts).toHaveLength(3);expect(await queued(page)).toEqual([]);
});

test('R226 accounts group in Thai; edit keeps the field only for a record without accounts',async({page})=>{
 const s=server();await open(page,s,'record',{thai:true});
 await expect(page.getByRole('heading',{name:'บัญชี Instagram',...exact})).toBeVisible();await expect(page.getByRole('heading',{name:'รอการยืนยัน',...exact})).toBeVisible();
 await expect(group(page).locator('.ig-account-primary')).toHaveText(['บัญชีหลัก']);await expect(page.getByRole('button',{name:'เพิ่มบัญชี',...exact})).toBeVisible();
 await expect(page.getByRole('button',{name:'ยืนยัน @synthetic.flagged',...exact})).toBeVisible();
 // UX-08 and Thai wording: the ··· is "ตัวเลือกของ @name"; Unlink is เลิกเชื่อมบัญชี.
 await group(page).getByRole('button',{name:'ตัวเลือกของ @synthetic.first',...exact}).click();
 await expect(page.getByRole('dialog',{name:'@synthetic.first',...exact}).locator('.action-sheet-button')).toHaveText(['เปิดแชท','เลิกเชื่อมบัญชี','ยกเลิก']);
 await page.getByRole('button',{name:'ยกเลิก',...exact}).click();
 // Edit: the field leaves the form of a borrower that has accounts (the group changes them).
 await page.getByRole('button',{name:'แก้ไขผู้กู้',...exact}).filter({visible:true}).first().click();await expect(page.getByRole('button',{name:'บันทึกผู้กู้',...exact})).toBeVisible();
 await expect(page.locator('.borrower-record form > label',{hasText:'ชื่อผู้ใช้ Instagram'})).toHaveCount(0);await expect(page.locator('.ig-accounts')).toHaveCount(0);
 // A record read before V170 (no igAccountsVersion) keeps the Instagram Username field and shows no group.
 const old=server({accounts:null});await page.unrouteAll({behavior:'ignoreErrors'});await open(page,old,'record');
 await expect(page.locator('.borrower-record form > label',{hasText:'Instagram Username'})).toBeVisible();await expect(page.locator('.ig-accounts')).toHaveCount(0);
 expect(old.avatarReads).toEqual([]);
});

test('R226 avatar: the photo for a row with avatarVersion, the initial without one, on a missing photo and offline',async({page})=>{
 const s=server();
 await open(page,s,'rows',{rows:[{id:'B-1',name:'Synthetic One',avatarVersion:'0123456789abcdef'},{id:'B-2',name:'Synthetic Two',avatarVersion:null},{id:'B-3',name:'ไม่มีรูป',avatarVersion:'zz'}]});
 const lead=(id:string)=>page.locator(`[data-row="${id}"] .list-lead`);
 await expect(lead('B-1').locator('img')).toHaveAttribute('alt','');await expect(lead('B-1')).toHaveAttribute('aria-hidden','true');
 await expect(lead('B-2')).toHaveAttribute('data-initial','S');await expect(lead('B-2').locator('img')).toHaveCount(0);
 await expect(lead('B-3').locator('img')).toHaveCount(0);
 expect(s.avatarReads).toEqual(['/api/borrowers/B-1/avatar?v=0123456789abcdef']);
 // A photo the server no longer has: the initial stays.
 const gone=server({avatar:'missing'});await page.unrouteAll({behavior:'ignoreErrors'});await open(page,gone,'rows',{rows:[{id:'B-4',name:'Synthetic Four',avatarVersion:'fedcba9876543210'}]});
 await expect.poll(()=>gone.avatarReads.length).toBe(1);await expect(lead('B-4')).toHaveAttribute('data-initial','S');await expect(lead('B-4').locator('img')).toHaveCount(0);
 // Offline-only work reads no photo; a session that is not the owner's reads none either.
 const offline=server();await page.unrouteAll({behavior:'ignoreErrors'});await open(page,offline,'rows',{offlineOnly:true,rows:[{id:'B-5',name:'Synthetic Five',avatarVersion:'0123456789abcdef'}]});
 await expect(lead('B-5')).toHaveAttribute('data-initial','S');await page.waitForTimeout(300);expect(offline.avatarReads).toEqual([]);await expect(lead('B-5').locator('img')).toHaveCount(0);
 const reader=server();await page.unrouteAll({behavior:'ignoreErrors'});await open(page,reader,'rows',{owner:false,rows:[{id:'B-6',name:'Synthetic Six',avatarVersion:'0123456789abcdef'}]});
 await expect(lead('B-6')).toHaveAttribute('data-initial','S');await page.waitForTimeout(300);expect(reader.avatarReads).toEqual([]);
});

test('R226 More: Accounts to Confirm is hidden at zero, shows the count above it and lists the flagged accounts by borrower',async({page})=>{
 const s=server();await open(page,s,'confirm');
 await expect(page.getByTestId('count')).toHaveText('0');await expect(page.locator('.ig-confirm-row')).toHaveCount(0);
 const items=[{id:'p-1',borrowerId:'B-1',username:'synthetic.flagged',borrowerName:'SYNTHETIC Borrower',borrowerDescription:'Synthetic',firstSeenAt:null,lastSeenAt:null,avatarVersion:'0123456789abcdef'},{id:'p-2',borrowerId:'B-2',username:'synthetic.other',borrowerName:'SYNTHETIC Second',borrowerDescription:null,firstSeenAt:null,lastSeenAt:null},{id:'p-3',borrowerId:'B-1',username:'synthetic.third',borrowerName:'SYNTHETIC Borrower',borrowerDescription:'Synthetic',firstSeenAt:null,lastSeenAt:null}];
 const flagged=server({pending:{count:3,items}});await page.unrouteAll({behavior:'ignoreErrors'});await open(page,flagged,'confirm');
 const row=page.getByRole('button',{name:'Accounts to Confirm, 3',...exact});await expect(row).toBeVisible();await expect(row.locator('.ig-confirm-count')).toHaveText('3');
 expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 await row.click();
 await expect(page.locator('.ig-confirm-open strong')).toHaveText(['SYNTHETIC Borrower - Synthetic','SYNTHETIC Second']);
 await expect(page.locator('.ig-confirm-open .row-caption')).toHaveText(['@synthetic.flagged, @synthetic.third','@synthetic.other']);
 // UX-10: the photo where the borrower has one, the name in semibold, More's 22 px radius, the header refresh named for the list.
 await expect(page.locator('.ig-confirm-open').first().locator('.list-lead img')).toHaveAttribute('alt','');await expect(page.locator('.ig-confirm-open').nth(1).locator('.list-lead img')).toHaveCount(0);
 expect(flagged.avatarReads).toEqual(['/api/borrowers/B-1/avatar?v=0123456789abcdef']);
 expect(await page.locator('.ig-confirm-open strong').first().evaluate(e=>getComputedStyle(e).fontWeight)).toBe('600');
 expect(await page.locator('.ig-confirm-list').evaluate(e=>getComputedStyle(e).borderTopLeftRadius)).toBe('22px');
 await expect(page.getByTestId('refresh-label')).toHaveText('Refresh Accounts to Confirm');
 // Each borrower is one 44 px row that opens it (the borrower page itself needs the read service's origin: the full shell's specs).
 const openRow=page.getByRole('button',{name:'Open SYNTHETIC Borrower - Synthetic, 2 accounts',...exact});await expect(openRow).toBeVisible();expect((await openRow.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 // A session that is not the owner's never reads the list.
 const reader=server({pending:{count:3,items}});await page.unrouteAll({behavior:'ignoreErrors'});await open(page,reader,'confirm',{owner:false});
 await expect(page.getByTestId('count')).toHaveText('null');expect(reader.pendingReads).toBe(0);
});

test('R226 UX-01: an account row stays on one line at 320 px in Thai; the username ellipsizes',async({page})=>{
 await page.setViewportSize({width:320,height:720});
 const s=server({accounts:[{id:'acc-1',username:'synthetic.very.long.name.30ch',primary:true,state:'linked',hasPhoto:false},{id:'acc-2',username:'synthetic.second',primary:false,state:'linked',hasPhoto:false},{id:'acc-3',username:'synthetic.flagged.long.name_x',primary:false,state:'pending',hasPhoto:false}]});
 await open(page,s,'record',{thai:true});await expect(rows(page)).toHaveCount(2);
 const lines=await group(page).locator('.ig-account-row:not(.ig-account-add-row)').evaluateAll(list=>list.map(row=>{const box=row.getBoundingClientRect(),name=row.querySelector('.ig-account-name')!;
  return {height:box.height,inside:[...row.children].every(child=>{const r=child.getBoundingClientRect();return r.top>=box.top-0.5&&r.bottom<=box.bottom+0.5&&r.right<=box.right+0.5&&r.height<=52}),ellipsis:getComputedStyle(name).textOverflow,clipped:name.scrollWidth>name.clientWidth}}));
 expect(lines).toHaveLength(3);
 for(const line of lines){expect(line.height).toBeLessThan(60);expect(line.inside).toBe(true);expect(line.ellipsis).toBe('ellipsis')}
 expect(lines[0].clipped).toBe(true);expect(lines[2].clipped).toBe(true);
 await expect(group(page).locator('.ig-account-primary')).toHaveText(['บัญชีหลัก']);
});

test('R226 UX-04: opened from Accounts to Confirm, the record scrolls to Needs Confirmation and focuses its heading',async({page})=>{
 await page.setViewportSize({width:390,height:500});
 const s=server();await open(page,s,'record',{focusPending:true});
 const heading=page.getByRole('heading',{name:'Needs Confirmation',...exact});await expect(heading).toBeFocused();
 const box=(await heading.boundingBox())!;expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(500);
 // Without the flag the record opens at its top and nothing takes the focus.
 const plain=server();await page.unrouteAll({behavior:'ignoreErrors'});await open(page,plain,'record');await expect(rows(page)).toHaveCount(2);
 await expect(page.getByRole('heading',{name:'Needs Confirmation',...exact})).not.toBeFocused();
});

test('R226 UX-07: from 1051 px the Add form sits under the Add Account row and the refusal scrolls into view',async({page})=>{
 await page.setViewportSize({width:1280,height:640});
 const s=server({answer:body=>body.operation==='borrower.ig-account-link'?{json:{kind:'recorded',originalOutcome:{status:'rejected',code:'invalid_reference'}}}:null});
 await open(page,s,'record');await expect(rows(page)).toHaveCount(2);
 const addRow=group(page).locator('.ig-account-add-row');await addRow.getByRole('button',{name:'Add Account',...exact}).click();
 const sheet=page.getByRole('dialog',{name:'Add Account',...exact});await expect(sheet).toBeVisible();
 const [rowBox,sheetBox,pendingBox]=[(await addRow.boundingBox())!,(await sheet.boundingBox())!,(await page.locator('.ig-accounts-pending').boundingBox())!];
 expect(sheetBox.y).toBeGreaterThanOrEqual(rowBox.y+rowBox.height-1);expect(sheetBox.y).toBeLessThan(pendingBox.y);
 await sheet.getByRole('textbox',{name:'Instagram Username',...exact}).fill('taken.elsewhere');await sheet.getByRole('button',{name:'Add',...exact}).click();
 const alert=sheet.getByRole('alert');await expect(alert).toHaveText('This Instagram account is already linked to another borrower.');await expect(alert).toBeInViewport();
});
