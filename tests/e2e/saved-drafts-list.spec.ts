import {test,expect,type Page} from './fixtures/test';
// R221 (owner): Saved changes › Saved drafts (n of 5): newest first, Remove behind a confirm dialog (Cancel focused first),
// a draft tied to a saved change waiting to sync has no Remove, the limit note at 5 of 5, an empty state, and no Remove on the
// read-only (offlineOnly) mount. Invented data only; the real owner repository from the back-consumers harness.
async function harness(page:Page){
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/back-consumers-harness.tsx"></script>'}));
 await page.route('**/api/**',r=>r.fulfill({json:{ok:true,items:[],nextCursor:null}}));
 await page.goto('/');await expect.poll(()=>page.evaluate(()=>typeof (window as any).__realNoteRepository)).toBe('object');
}
const seedDraft=(page:Page,id:string,label:string,domain='borrower')=>page.evaluate(async({id,label,domain})=>{const repo=(window as any).__realNoteRepository;await repo.authorize();await repo.saveDraft(id,{domain,label,draft:{note:label}});await new Promise(r=>setTimeout(r,5))},{id,label,domain});
const seedPending=(page:Page,target:string)=>page.evaluate(async target=>{const repo=(window as any).__realNoteRepository;await repo.authorize();const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';await repo.savePending(id,{domain:'borrower',borrowerLabel:'SYNTHETIC pending',command:{requestId:id,operation:'borrower.update',targetId:target,expectedVersion:'a'.repeat(64),predecessorRequestId:null,receiptId:null,inputs:{note:'saved'}}})},target);
const draftKeys=(page:Page)=>page.evaluate(async()=>(await (window as any).__realNoteRepository.list('draft')).map((row:any)=>row.key));
const open=async(page:Page,caseName='queue-list')=>{await page.evaluate(name=>(window as any).selectBackCase(name),caseName);const region=page.getByRole('region',{name:'Saved unsynced changes',exact:true});await expect(region.getByRole('heading',{name:'Saved Changes'})).toBeVisible();return region};
const five=async(page:Page)=>{await seedDraft(page,'borrower:synthetic','SYNTHETIC tied one');for(const n of ['two','three','four','five'])await seedDraft(page,'borrower:'+n,'SYNTHETIC draft '+n)};

test('1 five drafts: 5 of 5, limit note, newest first, tied row has no Remove; Cancel keeps the draft',async({page})=>{
 await harness(page);await five(page);await seedPending(page,'synthetic');const region=await open(page);
 await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
 await expect(region.getByText('The draft limit is reached. Remove one or all below so new forms can be kept.')).toBeVisible();
 const rows=region.locator('ul.saved-drafts-list > li.borrower-card.saved-change-card');await expect(rows).toHaveCount(5);
 await expect(rows.nth(0)).toContainText('SYNTHETIC draft five');await expect(rows.nth(4)).toContainText('SYNTHETIC tied one');
 await expect(rows.nth(0)).toContainText('Borrower draft');
 await expect(rows.nth(4)).toContainText('Kept with a saved change waiting to sync');await expect(rows.nth(4).getByRole('button')).toHaveCount(0);
 // the section sits after the saved-change cards and before Full sync
 const order=await region.evaluate(el=>{const h=[...el.querySelectorAll('h3')].map(x=>x.textContent);return h});
 expect(order.findIndex(x=>x?.startsWith('Saved drafts'))).toBeGreaterThan(0);
 const remove=region.getByRole('button',{name:'Remove Draft SYNTHETIC draft two',exact:true});await remove.click();
 const box=page.getByRole('dialog');await expect(box).toHaveAccessibleName('Remove this draft?');
 await expect(box.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();
 expect(await box.getByRole('button').allTextContents()).toEqual(['Cancel','Remove']);
 await box.getByRole('button',{name:'Cancel',exact:true}).click();await expect(box).toHaveCount(0);await expect(remove).toBeFocused();
 expect(await draftKeys(page)).toHaveLength(5);await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
});

test('2 confirm removes the draft: 4 of 5, status, focus to the next Remove, and a sixth draft then saves',async({page})=>{
 await harness(page);await five(page);const region=await open(page);
 await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
 const sixth=()=>page.evaluate(async()=>{try{await (window as any).__realNoteRepository.saveDraft('borrower:six',{domain:'borrower',label:'SYNTHETIC six',draft:{}});window.dispatchEvent(new Event('mw-offline-saved'));return 'saved'}catch(e:any){return e.message}});
 expect(await sixth()).toBe('Offline draft limit reached');
 await region.getByRole('button',{name:'Remove Draft SYNTHETIC draft four',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Remove',exact:true}).click();
 await expect(region.getByRole('heading',{name:'Saved drafts (4 of 5)'})).toBeVisible();
 await expect(page.getByRole('status').filter({hasText:'Draft removed.'})).toBeVisible();
 await expect(region.getByText('The draft limit is reached.')).toHaveCount(0);
 await expect(region.getByRole('button',{name:'Remove Draft SYNTHETIC draft three',exact:true})).toBeFocused();
 expect(await draftKeys(page)).not.toContain('draft:borrower:four');
 expect(await sixth()).toBe('saved');
 await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
});

test('3 the last draft removed: empty state and focus on the Saved drafts heading',async({page})=>{
 await harness(page);await seedDraft(page,'borrower:one','SYNTHETIC only');const region=await open(page);
 await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeVisible();
 await region.getByRole('button',{name:'Remove Draft SYNTHETIC only',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Remove',exact:true}).click();
 await expect(region.getByRole('heading',{name:'Saved drafts (0 of 5)'})).toBeFocused();
 await expect(region.getByText('No saved drafts.',{exact:true})).toBeVisible();await expect(page.getByRole('status').filter({hasText:'Draft removed.'})).toBeVisible();
});

test('4 read-only (offlineOnly) mount lists drafts without Remove',async({page})=>{
 await harness(page);await seedDraft(page,'borrower:one','SYNTHETIC only');const region=await open(page,'queue-list-readonly');
 await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeVisible();await expect(region.getByText('SYNTHETIC only')).toBeVisible();
 await expect(region.getByRole('button',{name:/^Remove Draft/})).toHaveCount(0);
});

test('5 a receiving payment draft tied to its saved payment has no Remove; a legacy payment draft is typed Payment and removable',async({page})=>{
 await harness(page);
 await page.evaluate(async()=>{const repo=(window as any).__realNoteRepository;await repo.authorize();
  await repo.saveDraft('synthetic-b',{domain:'payment',label:'SYNTHETIC payer',formVersion:6,selectionRows:[]});await new Promise(r=>setTimeout(r,5));
  await repo.saveDraft('synthetic-legacy',{formVersion:5,selectionRows:[]});
  const id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';await repo.savePending(id,{domain:'payment',borrowerLabel:'SYNTHETIC payer',command:{schemaVersion:7,requestId:id,borrowerId:'synthetic-b',receiptId:null}})});
 const region=await open(page);const rows=region.locator('ul.saved-drafts-list > li');await expect(rows).toHaveCount(2);
 await expect(rows.nth(0)).toContainText('Payment draft');await expect(rows.nth(0).getByRole('button',{name:/^Remove Draft/})).toHaveCount(1);
 await expect(rows.nth(1)).toContainText('SYNTHETIC payer');await expect(rows.nth(1)).toContainText('Kept with a saved change waiting to sync');await expect(rows.nth(1).getByRole('button')).toHaveCount(0);
});

// R222 hotfix (owner screenshot, wide desktop window): on the fixed desktop shell main clips its overflow, so the Saved changes
// screen must be its own scrolling area; otherwise the fifth draft's Remove cannot be reached. A wheel over the screen (no
// programmatic scrollIntoView) must bring it into view at each layout: desktop, short desktop, tablet and phone widths.
test('6 the last draft Remove is reachable by scrolling with five drafts and two saved changes',async({page,isMobile})=>{
 test.skip(isMobile,'mouse wheel is unavailable in mobile emulation; the desktop project covers each width below');
 await harness(page);for(const n of ['one','two','three','four','five'])await seedDraft(page,'borrower:'+n,'SYNTHETIC draft '+n);
 await page.evaluate(async()=>{const repo=(window as any).__realNoteRepository;for(const id of ['cccccccc-cccc-4ccc-8ccc-cccccccccccc','dddddddd-dddd-4ddd-8ddd-dddddddddddd'])await repo.savePending(id,{domain:'borrower',borrowerLabel:'SYNTHETIC change '+id.slice(0,4),command:{requestId:id,operation:'borrower.update',targetId:'other-'+id.slice(0,4),expectedVersion:'a'.repeat(64),predecessorRequestId:null,receiptId:null,inputs:{note:'saved'}}})});
 for(const [width,height] of [[1280,720],[1440,900],[1180,820],[820,1180],[390,844]]){
  await page.setViewportSize({width,height});const region=await open(page);
  const rows=region.locator('ul.saved-drafts-list > li');await expect(rows).toHaveCount(5);
  // R225 B6 (UX-R225-B6-21): Remove All Drafts and each Remove are plain red text buttons (no red outline), 44 px tall.
  for(const button of [region.locator('.saved-drafts-remove-all'),rows.first().locator('.saved-discard-button')])expect(await button.evaluate(e=>{const s=getComputedStyle(e);return {color:s.color,border:s.borderTopColor,background:s.backgroundColor,tall:e.getBoundingClientRect().height>=44}})).toEqual({color:'rgb(179, 38, 30)',border:'rgba(0, 0, 0, 0)',background:'rgba(0, 0, 0, 0)',tall:true});
  const last=rows.nth(4).getByRole('button',{name:'Remove Draft SYNTHETIC draft one'});
  /* R225 B6 (UX-R225-B6-12): the heading is for assistive technology only now (the large title shows the name); the pointer
  rests on the first paragraph for the wheel. */await region.locator('p').first().hover();
  for(let i=0;i<10;i++){await page.mouse.wheel(0,600);if(await last.evaluate(e=>{const r=e.getBoundingClientRect();return r.bottom<=innerHeight&&r.top>=0}))break}
  await expect(last,`${width}×${height}`).toBeInViewport({ratio:1});
  await last.click({trial:true});
  await page.evaluate(()=>(window as any).selectBackCase(null));
 }
});

// R223 (owner: "add one button to clear all the saved drafts in the same page"): Remove all drafts removes every draft except
// one kept with a saved change waiting to sync, behind the same confirm dialog (Cancel focused first; Cancel keeps all).
test('7 Remove all drafts keeps the tied draft; Cancel keeps all; hidden when nothing is removable',async({page})=>{
 await harness(page);await five(page);await seedPending(page,'synthetic');const region=await open(page);
 const all=region.getByRole('button',{name:'Remove All Drafts',exact:true});await expect(all).toBeVisible();
 expect(await all.evaluate(e=>e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
 await all.click();const dialog=page.getByRole('dialog',{name:'Remove all drafts?'});await expect(dialog).toBeVisible();
 await expect(dialog).toContainText('4 drafts are removed from this device; nothing was sent. 1 kept with a saved change stays.');
 await expect(dialog.getByRole('button',{name:'Cancel'})).toBeFocused();await dialog.getByRole('button',{name:'Cancel'}).click();
 await expect(dialog).toHaveCount(0);await expect(all).toBeFocused();expect(await draftKeys(page)).toHaveLength(5);
 await all.click();await page.getByRole('dialog',{name:'Remove all drafts?'}).getByRole('button',{name:'Remove All',exact:true}).click();
 await expect(region.getByRole('status').filter({hasText:'Removed 4 drafts.'})).toBeVisible();
 await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeVisible();await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeFocused();
 expect(await draftKeys(page)).toEqual(['draft:borrower:synthetic']);await expect(all).toHaveCount(0);
});

test('8 Remove all drafts is hidden on the read-only (offlineOnly) mount',async({page})=>{
 await harness(page);await seedDraft(page,'borrower:one','SYNTHETIC one');await seedDraft(page,'borrower:two','SYNTHETIC two');const region=await open(page,'queue-list-readonly');
 await expect(region.getByRole('heading',{name:'Saved drafts (2 of 5)'})).toBeVisible();await expect(region.getByRole('button',{name:'Remove All Drafts'})).toHaveCount(0);
});

test('9 a default expense label shows the type once, in either stored language',async({page})=>{
 await harness(page);await seedDraft(page,'expense:a','Expense draft','expense');await seedDraft(page,'expense:b','ร่างค่าใช้จ่าย','expense');const region=await open(page);
 const rows=region.locator('ul.saved-drafts-list > li');await expect(rows).toHaveCount(2);
 for(const i of [0,1])expect((await rows.nth(i).innerText()).match(/Expense draft/g)).toHaveLength(1);
});

// R225 B9 (UX-R225-B9-03): with the app's glass layer (glass.css, loaded by the live shell) a draft card and a saved-change
// card stay inside the page inset on a phone, and the title is the first line beside the icon, left-aligned (it was pushed to
// the right and the card ran past the screen edge).
test('10 R225 B9: draft and saved-change cards keep the page inset; the title is left-aligned beside the icon',async({page})=>{
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/apps/pwa/src/glass.css"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/back-consumers-harness.tsx"></script>'}));
 await page.route('**/api/**',r=>r.fulfill({json:{ok:true,items:[],nextCursor:null}}));
 await page.goto('/');await expect.poll(()=>page.evaluate(()=>typeof (window as any).__realNoteRepository)).toBe('object');
 await seedDraft(page,'borrower:long','Wanida Srisawat-Thongchai - วนิดา ศรีสวัสดิ์ทองชัย ร่างแบบฟอร์มที่ยาวมาก');await seedDraft(page,'borrower:short','สมชาย - Somchai');await seedPending(page,'synthetic');
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});const region=await open(page);
  const cards=region.locator('.saved-change-card');await expect(cards).toHaveCount(3);
  const shapes=await cards.evaluateAll(es=>es.map(e=>{const card=e.getBoundingClientRect(),main=document.querySelector('main')!,pad=parseFloat(getComputedStyle(main).paddingLeft),title=e.querySelector(':scope > strong') as HTMLElement,lead=e.querySelector(':scope > .list-lead')!.getBoundingClientRect(),t=title.getBoundingClientRect();
   return {left:Math.round(card.left)===Math.round(pad),right:Math.round(innerWidth-card.right)===Math.round(pad),titleBesideIcon:Math.abs(t.left-(lead.right+12))<1.5,titleFirst:t.top<=lead.top+12,align:getComputedStyle(title).textAlign,titleInside:t.right<=card.right}}));
  for(const shape of shapes)expect(shape,width+' px').toEqual({left:true,right:true,titleBesideIcon:true,titleFirst:true,align:'left',titleInside:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.evaluate(()=>(window as any).selectBackCase(null));
 }
});

// R225 B10a (owner): a draft form has Cancel beside its submit (Back keeps the draft, as before); Cancel deletes it
// and leaves, so Saved Changes holds no draft (R228 B4: the charge form asks Keep or Discard first). One form per family: loan, charge and management (settlement: referrers spec);
// R225 B10 (L2): the expense form's own Cancel (shown from 900 px) deletes its draft too.
for(const [family,caseName,field,value] of [['loan','loan-real-A',/^Principal Amount/,'1234'],['charge','charge-real',/^Notes/,'SYNTHETIC charge note'],['management','management-real',/^Holder Name/,'SYNTHETIC holder'],['expense','expense-real',/^Notes/,'SYNTHETIC expense note']] as const)
test(`11 R225 B10a: Cancel on the ${family} form deletes its draft and leaves`,async({page})=>{
 if(family==='expense')await page.setViewportSize({width:1280,height:900});
 await harness(page);await page.evaluate(async()=>{await (window as any).__realNoteRepository.authorize()});
 // The loan form reads its account options first (an answer without them keeps it busy).
 await page.route('**/api/**',r=>r.fulfill({json:{ok:true,items:[],nextCursor:null,accounts:[],categories:[],holders:[],businessDate:'2026-10-10'}}));
 const returns=()=>page.locator('#parent-state').evaluate(node=>Number(node.textContent!.split('|').at(-2)));
 await page.evaluate(name=>(window as any).selectBackCase(name),caseName);
 // R229: a new charge disables its fields while it reads the business date, which starts once its draft is read; typing
 // before that read ended could land on the disabled field and be lost. The date filling in marks the end of the open.
 if(family==='charge')await expect(page.locator('main form input[type="date"]')).toHaveValue('2026-10-10');
 const input=page.getByRole('textbox',{name:field}).first();await expect(input).toBeVisible();await input.fill(value);
 await expect.poll(()=>draftKeys(page)).toHaveLength(1);
 const cancel=page.locator('main form .form-sticky-actions').getByRole('button',{name:'Cancel',exact:true});
 // R225 B10 (L1): a double tap runs the discard and the return once. R228 B4 (UX-R228-B4-04): the charge form with input asks
 // first (Keep Draft or Discard Draft); its Discard Draft is the press that deletes, and a double tap on it acts once too.
 await expect(cancel).toBeEnabled();
 if(family==='charge'){await cancel.click();await page.locator('dialog.action-sheet').getByRole('button',{name:'Discard Draft',exact:true}).dblclick()}
 else await cancel.dblclick();
 await expect.poll(returns).toBe(1);await expect.poll(()=>draftKeys(page)).toEqual([]);await page.waitForTimeout(300);expect(await returns()).toBe(1);
 const region=await open(page);await expect(region.locator('ul.saved-drafts-list > li')).toHaveCount(0);
});

// UX-R225-B10-03: beside Cancel the primary keeps its label on one line, at most 50 px tall: Cancel takes its content width and
// the primary the rest ("Review Change" at 320 px, "ตรวจสอบการเปลี่ยนแปลง" at 390 px), on the charge, management, contribution
// and settlement forms.
for(const [width,thai,label] of [[320,false,'Review Change'],[390,true,'ตรวจสอบการเปลี่ยนแปลง']] as const)
test(`11b UX-R225-B10-03: at ${width} px "${label}" stays on one line beside Cancel`,async({page})=>{
 test.skip(test.info().project.name!=='mobile-chromium'&&test.info().project.name!=='mobile-webkit','phone widths');
 await page.setViewportSize({width,height:800});await harness(page);
 await page.route('**/api/**',r=>r.fulfill({json:{ok:true,items:[],nextCursor:null,accounts:[],partners:[],businessDate:'2026-10-10'}}));
 await page.evaluate(value=>{(window as any).__typographyThai=value},thai);
 for(const caseName of ['charge-real','management-real','contribution-real','settlement-real']){
  await page.evaluate(name=>(window as any).selectBackCase(name),caseName);
  const bar=page.locator('main form .form-sticky-actions').last(),primary=bar.locator('button[type=submit]'),cancel=bar.locator('.draft-cancel');
  await expect(primary).toHaveText(label);await expect(cancel).toBeVisible();
  const sizes=await bar.evaluate(node=>{const submit=node.querySelector<HTMLElement>('button[type=submit]')!,other=node.querySelector<HTMLElement>('.draft-cancel')!,range=document.createRange();range.selectNodeContents(submit);
   return {height:submit.getBoundingClientRect().height,lines:new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size,overflow:submit.scrollWidth>submit.clientWidth+1,submit:submit.getBoundingClientRect().width,cancel:other.getBoundingClientRect().width,cancelText:other.scrollWidth}});
  expect(sizes.lines,caseName).toBe(1);expect(sizes.overflow,caseName).toBe(false);expect(sizes.height,caseName).toBeLessThanOrEqual(50);expect(sizes.submit,caseName).toBeGreaterThan(sizes.cancel);
  await page.evaluate(()=>(window as any).selectBackCase(null));
 }
});
