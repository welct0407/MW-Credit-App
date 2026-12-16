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
const open=async(page:Page,caseName='queue-list')=>{await page.evaluate(name=>(window as any).selectBackCase(name),caseName);const region=page.getByRole('region',{name:'Saved unsynced changes',exact:true});await expect(region.getByRole('heading',{name:'Saved changes'})).toBeVisible();return region};
const five=async(page:Page)=>{await seedDraft(page,'borrower:synthetic','SYNTHETIC tied one');for(const n of ['two','three','four','five'])await seedDraft(page,'borrower:'+n,'SYNTHETIC draft '+n)};

test('1 five drafts: 5 of 5, limit note, newest first, tied row has no Remove; Cancel keeps the draft',async({page})=>{
 await harness(page);await five(page);await seedPending(page,'synthetic');const region=await open(page);
 await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
 await expect(region.getByText('The draft limit is reached. Remove one so new forms can be kept.')).toBeVisible();
 const rows=region.locator('ul.saved-drafts-list > li.borrower-card.saved-change-card');await expect(rows).toHaveCount(5);
 await expect(rows.nth(0)).toContainText('SYNTHETIC draft five');await expect(rows.nth(4)).toContainText('SYNTHETIC tied one');
 await expect(rows.nth(0)).toContainText('Borrower draft');
 await expect(rows.nth(4)).toContainText('Kept with a saved change waiting to sync');await expect(rows.nth(4).getByRole('button')).toHaveCount(0);
 // the section sits after the saved-change cards and before Full sync
 const order=await region.evaluate(el=>{const h=[...el.querySelectorAll('h3')].map(x=>x.textContent);return h});
 expect(order.findIndex(x=>x?.startsWith('Saved drafts'))).toBeGreaterThan(0);
 const remove=region.getByRole('button',{name:'Remove draft SYNTHETIC draft two',exact:true});await remove.click();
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
 await region.getByRole('button',{name:'Remove draft SYNTHETIC draft four',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Remove',exact:true}).click();
 await expect(region.getByRole('heading',{name:'Saved drafts (4 of 5)'})).toBeVisible();
 await expect(page.getByRole('status').filter({hasText:'Draft removed.'})).toBeVisible();
 await expect(region.getByText('The draft limit is reached.')).toHaveCount(0);
 await expect(region.getByRole('button',{name:'Remove draft SYNTHETIC draft three',exact:true})).toBeFocused();
 expect(await draftKeys(page)).not.toContain('draft:borrower:four');
 expect(await sixth()).toBe('saved');
 await expect(region.getByRole('heading',{name:'Saved drafts (5 of 5)'})).toBeVisible();
});

test('3 the last draft removed: empty state and focus on the Saved drafts heading',async({page})=>{
 await harness(page);await seedDraft(page,'borrower:one','SYNTHETIC only');const region=await open(page);
 await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeVisible();
 await region.getByRole('button',{name:'Remove draft SYNTHETIC only',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Remove',exact:true}).click();
 await expect(region.getByRole('heading',{name:'Saved drafts (0 of 5)'})).toBeFocused();
 await expect(region.getByText('No saved drafts.',{exact:true})).toBeVisible();await expect(page.getByRole('status').filter({hasText:'Draft removed.'})).toBeVisible();
});

test('4 read-only (offlineOnly) mount lists drafts without Remove',async({page})=>{
 await harness(page);await seedDraft(page,'borrower:one','SYNTHETIC only');const region=await open(page,'queue-list-readonly');
 await expect(region.getByRole('heading',{name:'Saved drafts (1 of 5)'})).toBeVisible();await expect(region.getByText('SYNTHETIC only')).toBeVisible();
 await expect(region.getByRole('button',{name:/^Remove draft/})).toHaveCount(0);
});

test('5 a receiving payment draft tied to its saved payment has no Remove; a legacy payment draft is typed Payment and removable',async({page})=>{
 await harness(page);
 await page.evaluate(async()=>{const repo=(window as any).__realNoteRepository;await repo.authorize();
  await repo.saveDraft('synthetic-b',{domain:'payment',label:'SYNTHETIC payer',formVersion:6,selectionRows:[]});await new Promise(r=>setTimeout(r,5));
  await repo.saveDraft('synthetic-legacy',{formVersion:5,selectionRows:[]});
  const id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';await repo.savePending(id,{domain:'payment',borrowerLabel:'SYNTHETIC payer',command:{schemaVersion:7,requestId:id,borrowerId:'synthetic-b',receiptId:null}})});
 const region=await open(page);const rows=region.locator('ul.saved-drafts-list > li');await expect(rows).toHaveCount(2);
 await expect(rows.nth(0)).toContainText('Payment draft');await expect(rows.nth(0).getByRole('button',{name:/^Remove draft/})).toHaveCount(1);
 await expect(rows.nth(1)).toContainText('SYNTHETIC payer');await expect(rows.nth(1)).toContainText('Kept with a saved change waiting to sync');await expect(rows.nth(1).getByRole('button')).toHaveCount(0);
});
