import {test,expect,logicTier,LOGIC_TIER} from './fixtures/test';
import {chooseLanguage,chooseLanguagePreservingForm,chooseLoanAction,loanMenuButton} from './live-controls';
import {phase5Server,record,setup,full,loanFullC,fullLoan,expenseFullC,openExpensesC,dashboardUiC,navigateReadC} from './fixtures/phase5-borrower';
phase5Server(7450);
test('F11 UI Dashboard exact groups zero-status suppression header busy and strict320 EN Thai',async({page},info)=>{
 await page.setViewportSize({width:320,height:900});const s=await setup(page);let release:()=>void=()=>{};let requests=0;await page.route('https://mw-credit-app-command-dev-test.run.app/api/dashboard',async r=>{requests++;await new Promise<void>(done=>release=done);await r.fulfill({contentType:'application/json',body:JSON.stringify(dashboardUiC)})});await navigateReadC(page,'Dashboard');await expect.poll(()=>requests).toBe(1);await expect(page.locator('.topbar .collection-update')).toContainText('Loading');await expect(page.locator('main')).not.toContainText(/Loading|Checking/);release();const region=page.getByRole('region',{name:'Dashboard',exact:true});await expect(region.getByRole('heading',{name:'Key Figures',exact:true})).toBeVisible();expect(await region.locator('h2,h3,summary').allTextContents()).toEqual(['Today','Received',"Today's Dues",'Key Figures','Active Loans','Monthly Forecast','All Time','Business Cash Held','Lisa','Income This Month']);await expect(region.getByText('Not Paid',{exact:true})).toHaveCount(0);await expect(region.getByText('Partially Paid',{exact:true})).toBeVisible();await expect(region.getByText('25%',{exact:true})).toBeVisible();await region.getByText('Monthly Forecast',{exact:true}).click();await region.getByText('Income This Month',{exact:true}).click();await expect(region.locator('dl').filter({has:page.getByText('Available cash pool',{exact:true})}).getByText('Unavailable',{exact:true})).toBeVisible();await expect(region.locator('dl').filter({has:page.getByText('Synthetic custody account',{exact:true})}).getByText('Unavailable',{exact:true})).toBeVisible();await expect(region).not.toContainText(/Outstanding Principal|Total Outstanding/);await expect(region.getByRole('button')).toHaveCount(0);
 for(const lang of ['EN','ไทย'] as const){await chooseLanguage(page,lang);expect(await page.locator('body').evaluate(e=>e.scrollWidth)).toBeLessThanOrEqual(320);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);await expect(page.locator('main')).not.toContainText(/Loading|Checking/);await page.screenshot({path:'test-results/r052-phase5-completion/dashboard-'+info.project.name+'-'+(lang==='EN'?'en':'th')+'.png'})}expect(s.writes).toHaveLength(0);
});
test('F11 UI standalone Upcoming date groups exact detail scope global refresh errors and strict320',async({page},info)=>{
 await page.setViewportSize({width:320,height:900});const s=await setup(page);let detailUrl='',fail=false;const context={businessDate:'2026-10-09',asOf:'2026-10-09T05:00:00Z',forecastNote:'Recorded and projected context; synthetic only.'};await page.route('https://mw-credit-app-command-dev-test.run.app/api/upcoming-charges**',async r=>{const url=new URL(r.request().url());if(fail)return r.fulfill({status:409,contentType:'application/json',body:'{"ok":false}'});const detail=url.pathname!=='/api/upcoming-charges';if(detail)detailUrl=url.toString();await r.fulfill({contentType:'application/json',body:JSON.stringify(detail?{...context,dueDate:'2026-10-16',totalCharge:'37',items:[{id:'C-event',loanDate:'2026-10-01',loanType:'Daily Loan',loanPrincipal:'100',amount:'11',basis:'Recorded'}],nextCursor:null}:{...context,dateTotals:[{date:'2026-10-10',amount:'26'},{date:'2026-10-16',amount:'37'}],items:[{id:'C-one',borrowerId:'C-future',label:'Synthetic future-only borrower',dueDate:'2026-10-10',totalCharge:'26'},{id:'C-seven',borrowerId:'C-future',label:'Synthetic seventh date borrower',dueDate:'2026-10-16',totalCharge:'37'}],nextCursor:null})})});await navigateReadC(page,'Upcoming Charges');const region=page.getByRole('region',{name:'Upcoming Charges',exact:true});await expect(region.getByRole('heading',{name:'16-Oct ฿37',exact:true})).toBeVisible();await expect(region.getByRole('button',{name:/Previous Upcoming Page|Next Upcoming Page|Refresh/})).toHaveCount(0);await region.getByRole('button',{name:'Synthetic seventh date borrower ฿37',exact:true}).click();await expect(region.locator('.upcoming-row small').filter({hasText:/Recorded$/})).toBeVisible();expect(new URL(detailUrl).pathname).toBe('/api/upcoming-charges/C-future/2026-10-16');expect(new URL(detailUrl).searchParams.get('businessDate')).toBe('2026-10-09');await expect(region.getByRole('heading',{name:'16-Oct ฿37',exact:true})).toBeVisible();
 for(const lang of ['EN','ไทย'] as const){await chooseLanguagePreservingForm(page,lang);expect(await page.locator('body').evaluate(e=>e.scrollWidth)).toBeLessThanOrEqual(320);await expect(page.locator('main')).not.toContainText(/Loading|Checking/);await page.screenshot({path:'test-results/r052-phase5-completion/upcoming-'+info.project.name+'-'+(lang==='EN'?'en':'th')+'.png'})}await chooseLanguagePreservingForm(page,'EN');fail=true;await page.locator('.topbar').getByRole('button',{name:'Refresh Upcoming Charges',exact:true}).click();await expect(region.getByRole('button',{name:'Retry Upcoming Charges',exact:true})).toBeVisible();fail=false;await region.getByRole('button',{name:'Retry Upcoming Charges',exact:true}).click();await expect(region.getByRole('alert')).toHaveCount(0);await expect(region.locator('.upcoming-row small').filter({hasText:/Recorded$/})).toBeVisible();expect(s.writes).toHaveLength(0);
});
test('W5 borrower record: distinct Delete, named referrer, 44px checkbox rows and Save/Cancel kept in reach on phones',async({page})=>{
 await setup(page);await full(page);const mobile=page.viewportSize()!.width<=1050;
 const remove=page.getByRole('button',{name:'Delete Borrower',exact:true});await expect(remove).toHaveCSS('color','rgb(179, 38, 30)');
 // R225 B4 (UX-APPLE-FORM-04): Delete leaves the action grid for a row of its own after the record, full width, red, at
 // least 44px tall and named in words (it was the grid's red-outlined cell, R185 UXR-REC-01). R225 B9 (Echo's button spec
 // P2): the record's last element, its own inset group (cell ground, 22 px corners, 50 px high, centred text, no icon).
 const destructive=await remove.evaluate(e=>{const r=e.getBoundingClientRect(),row=e.closest('.record-delete-row'),style=getComputedStyle(e),record=e.closest('section.borrower-record');return{row:!!row,last:!!row&&record?.lastElementChild===row,height:r.height,width:r.width/(row?.getBoundingClientRect().width||1),text:e.textContent?.trim(),icons:e.querySelectorAll('svg').length,radius:style.borderTopLeftRadius,align:style.justifyContent}});
 expect(destructive).toMatchObject({row:true,last:true,text:'Delete Borrower',icons:0,radius:'22px',align:'center'});expect(destructive.height).toBeGreaterThanOrEqual(50);expect(destructive.width).toBeGreaterThan(0.99);
 // The same confirm still asks first (dismissed here: nothing is deleted).
 let asked='';page.once('dialog',dialog=>{asked=dialog.message();void dialog.dismiss()});await remove.click();await expect.poll(()=>asked).toContain('Delete this borrower?');
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 await expect(page.getByRole('combobox',{name:'Referrer',exact:true})).toBeVisible();
 // R210 (Echo AIM-09, AIM-10): AI Collection is a switch: a 51x31 track in a hit area of at least 44px, a row of at least 44px; the row and the switch both toggle it.
 {const toggle=page.getByRole('switch',{name:'AI Collection Enabled',exact:true});const geometry=await toggle.evaluate(e=>{const r=e.getBoundingClientRect(),track=e.querySelector('.switch-track')!.getBoundingClientRect(),row=e.closest('label')!.getBoundingClientRect();return {width:r.width,height:r.height,track:[track.width,track.height],row:row.height}});expect(geometry.width).toBeGreaterThanOrEqual(44);expect(geometry.height).toBeGreaterThanOrEqual(44);expect(geometry.track).toEqual([51,31]);expect(geometry.row).toBeGreaterThanOrEqual(44);const before=await toggle.getAttribute('aria-checked'),row=page.locator('label').filter({has:toggle});await row.evaluate(e=>e.scrollIntoView({block:'center'}));await row.click({position:{x:8,y:8}});await expect(toggle).toHaveAttribute('aria-checked',before==='true'?'false':'true');await toggle.click();await expect(toggle).toHaveAttribute('aria-checked',before!)}
 for(const name of ['Hide from Borrowers List']){const box=page.getByRole('checkbox',{name,exact:true});const geometry=await box.evaluate(e=>{const r=e.getBoundingClientRect(),row=e.closest('label')!.getBoundingClientRect();return {width:r.width,height:r.height,row:row.height}});/* R225 B4 (UX-APPLE-FORM-03): under 1051 px the checkbox is drawn as a 51x31 switch (still a checkbox to assistive technology). */expect(geometry).toMatchObject(mobile?{width:51,height:31}:{width:24,height:24});expect(geometry.row).toBeGreaterThanOrEqual(44);const before=await box.isChecked(),row=page.locator('label').filter({has:box});await row.evaluate(e=>e.scrollIntoView({block:'center'}));await row.click({position:{x:8,y:8}});await expect(box).toBeChecked({checked:!before});await row.click({position:{x:8,y:8}});await expect(box).toBeChecked({checked:before})}
 for(const name of ['Payer names on slips','Instagram Username'])await expect(page.getByRole('textbox',{name,exact:true})).toHaveAttribute('autocomplete','off');
 await expect(page.getByRole('textbox',{name:'Payer names on slips',exact:true})).toHaveAccessibleDescription('One name per line, up to 5. Line 1: the borrower. Other lines: people who pay for them. Use ? for one unknown letter.');
 expect(await page.getByRole('textbox',{name:'Payer names on slips',exact:true}).evaluate(e=>e.tagName)).toBe('TEXTAREA');
 if(mobile){await page.evaluate(()=>window.scrollTo(0,0));const save=await page.getByRole('button',{name:'Save Borrower',exact:true}).boundingBox(),viewport=page.viewportSize()!;expect(save!.y).toBeGreaterThanOrEqual(0);/* R225 B6 (B6a CI): the tab bar is 50 px plus the home-indicator inset now (it was 64 px); Save sits wholly above the bar itself. */const barTop=await page.locator('.live-bottom-nav').evaluate(e=>e.getBoundingClientRect().top);expect(barTop).toBeLessThanOrEqual(viewport.height);expect(save!.y+save!.height).toBeLessThanOrEqual(barTop);await expect(page.getByRole('button',{name:'Cancel',exact:true})).toBeInViewport()}
});
test('W5 the borrower name is mandatory: a blank Save is blocked locally with a message and nothing is sent',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);await full(page);await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const name=page.getByRole('textbox',{name:/^Borrower name \(Thai\)(?: \*)?$/});await expect(name).toHaveJSProperty('required',true);
 expect(await page.locator('.borrower-record form>label:has(input[required])>.field-title').evaluate(e=>getComputedStyle(e,'::after').content)).toBe('" *"');
 await name.fill('   ');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(page.getByText('Enter the borrower name.',{exact:true})).toBeVisible();await expect(name).toBeVisible();expect(s.writes).toEqual([]);
 expect(await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');return (await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'phase5-independent-owner'}).list('pending')).length})).toBe(0);
});
test('W5 a borrower stored without a name cannot start a loan until it is named',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const original=record.name;(record as {name:string|null}).name=null;
 try{await setup(page);await full(page);const action=page.getByRole('button',{name:'New Loan',exact:true});await expect(action).toBeDisabled();await expect(action).toHaveAccessibleDescription('Add the borrower name before creating a loan.');await expect(page.getByText('Add the borrower name before creating a loan.',{exact:true})).toBeVisible()}
 finally{(record as {name:string|null}).name=original}
});

// R069: the Referrer select lists every borrower the API returns (the former server cap showed only 25) and never narrows; the search box lists matches anywhere in the name or description below it, and a tap or Enter chooses one. Only a list past the server's safety cap searches the server.
test('R069 referrer select lists every returned borrower and the search box lists mid-word matches to choose from',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);s.referrers=Array.from({length:32},(_,i)=>({id:'C-ref-'+String(i).padStart(2,'0'),label:i===31?null:'Synthetic referrer '+String(i).padStart(2,'0'),description:'English '+i+(i===7?' Wattana Somchai':'')}));
 await page.getByRole('button',{name:'Add Borrower',exact:true}).click();const region=page.getByRole('region',{name:'Borrower Record',exact:true}),select=region.getByRole('combobox',{name:'Referrer',exact:true}),search=region.getByRole('searchbox',{name:'Search referrer',exact:true}),matches=region.getByRole('group',{name:'Matching referrers',exact:true});
 await expect(select.locator('option')).toHaveCount(33);await expect(select.locator('option').last()).toHaveText('English 31');await expect(region).not.toContainText('Type to narrow the list');
 await select.selectOption('C-ref-30');const queries=s.optionQueries.length;
 await search.fill('tana');await expect(matches.getByRole('button')).toHaveCount(1);await expect(select.locator('option')).toHaveCount(33);await expect(select).toHaveValue('C-ref-30');
 await search.fill('somchai  WATT');await expect(matches.getByRole('button')).toHaveCount(1);await matches.getByRole('button',{name:'Synthetic referrer 07 — English 7 Wattana Somchai',exact:true}).click();
 await expect(select).toHaveValue('C-ref-07');await expect(search).toHaveValue('');await expect(matches).toHaveCount(0);
 await search.fill('ferrer 0');await expect(matches.getByRole('button')).toHaveCount(13);await search.fill('ferrer 05');await search.press('Enter');await expect(select).toHaveValue('C-ref-05');
 await search.fill('nobody here');await expect(matches).toContainText('No matching borrower');expect(s.optionQueries.length).toBe(queries);
 expect(s.writes).toHaveLength(0);
});
test('R069 a referrer list past the safety cap searches the server and keeps the chosen one',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);s.referrersTruncated=true;s.referrers=Array.from({length:3},(_,i)=>({id:'C-ref-'+i,label:'Synthetic referrer '+i,description:'English '+i}));
 await page.getByRole('button',{name:'Add Borrower',exact:true}).click();const region=page.getByRole('region',{name:'Borrower Record',exact:true}),select=region.getByRole('combobox',{name:'Referrer',exact:true}),search=region.getByRole('searchbox',{name:'Search referrer',exact:true}),matches=region.getByRole('group',{name:'Matching referrers',exact:true});
 await expect(region).toContainText('Type to narrow the list');await select.selectOption('C-ref-2');
 await search.fill('glish 1');await expect(matches.getByRole('button')).toHaveCount(1);expect(s.optionQueries).toContain('glish 1');await expect(select).toHaveValue('C-ref-2');await expect(select.locator('option')).toHaveCount(4);
 expect(s.writes).toHaveLength(0);
});
test('R109 a full loss with nothing unpaid can only write off and close (Chase D1); a partial loss still keeps the loan open',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);
 s.loanItem={...loanFullC,unpaidChargeCount:0,unpaidChargeAmount:'0'};await fullLoan(page,s);
 await chooseLoanAction(page,'Default Loan');
 const keep=page.getByRole('checkbox',{name:'Keep unpaid charges for collection'});await expect(keep).not.toBeChecked();await expect(keep).toBeDisabled();
 await expect(page.getByText('Nothing unpaid to keep: a full loss writes off and closes the loan.',{exact:true})).toBeVisible();
 await expect(page.locator('.loan-default')).toContainText('Unpaid chargesNone');
 await expect(page.getByRole('heading',{name:'Write off and close',exact:true})).toBeVisible();
 await page.getByRole('textbox',{name:'Principal loss amount'}).fill('40');await expect(keep).toBeChecked();
 await expect(page.locator('.loan-default [aria-live="polite"]')).toContainText('There are no unpaid charges to collect.');
});
// R225 B6 (UX-R225-B6-11): a loan action names itself in the bar (it said "Borrowers"), as Edit Loan already did.
for(const [button,title] of [['New Charge','New Charge'],['Close Loan','Close Loan'],['Rollover','Rollover Loan'],['Default Loan','Default Loan']] as const)
test(`R225 B6: the bar title on ${title} is the action's name, and it pushes with the motion`,async({page})=>{const s=await setup(page);s.loanItem={...loanFullC};await fullLoan(page,s);
 // UX-R225-B6-03b: on a phone the form pushes as a record does (it appeared without motion while Back from it slid).
 await page.evaluate(()=>{const w=window as any;w.__motions=[];new MutationObserver(()=>{const m=document.documentElement.dataset.navMotion;if(m)w.__motions.push(m)}).observe(document.documentElement,{attributes:true,attributeFilter:['data-nav-motion']})});
 // R225 B8: Default Loan is a row of the loan's "···" menu; New Charge, Close Loan and Rollover stay on the record.
 if(button==='Default Loan')await chooseLoanAction(page,button);else await page.getByRole('button',{name:button,exact:true}).click();await expect(page.getByRole('button',{name:'Back to Loan Details',exact:true}).filter({visible:true}).first()).toBeVisible();
 await expect(page.locator('.topbar .live-record-title')).toHaveText(title);
 expect(await page.evaluate(()=>(window as any).__motions)).toEqual(page.viewportSize()!.width<=1050?['push']:[]);
});
// R225 B6 (UX-R225-B6-11b): Payment History names itself in the bar (it said "Borrowers").
test('R225 B6: the bar title on Payment History is its name',async({page})=>{await setup(page);await full(page);
 await page.getByRole('button',{name:'Payment History',exact:true}).click();await expect(page.getByRole('button',{name:'Back to Borrower Summary',exact:true}).filter({visible:true}).first()).toBeVisible();
 await expect(page.locator('.topbar .live-record-title')).toHaveText('Payment History');
});
// R225 B6 (UX-R225-B6-03): a record opened from a row pushes as a More page does (the leaving page's still copy under the
// arriving one), and Back slides it out; a loan names itself in the bar and shows grey rows from the first frame while its
// read is still out, not a blank card under "Borrowers"; after the push its heading has focus (no ring after a tap).
test('R225 B6: borrower and loan records push and go Back with the motion; the loan shows its title and placeholder rows at once',async({page})=>{
 const s=await setup(page);s.loanRows=[{id:'C-loan',borrowerId:record.id,borrowerDisplayName:'Synthetic loan borrower',originalDailyInterestRate:'5',loanDate:'2026-10-06',dueDate:null,closeDate:null,loanType:'ดอกเบี้ยรายวัน',status:'ยังไม่ปิดยอด',principalAmount:'100',outstandingPrincipal:'100',totalPrincipalReceived:'0',totalInterestReceived:'7',totalAmountReceived:'7',defaulted:false,autoChargeEnabled:true}];
 test.skip((page.viewportSize()?.width??0)>1050,'records push on the phone and tablet layout');
 await page.evaluate(()=>{const w=window as any;w.__layers=[];new MutationObserver(records=>{for(const r of records)for(const node of Array.from(r.addedNodes))if(node instanceof HTMLElement&&node.dataset.navLayer)w.__layers.push(node.dataset.navLayer)}).observe(document.body,{childList:true})});
 const layers=()=>page.evaluate(()=>(window as any).__layers as string[]);
 await page.locator('.borrower-tile-main').click();await expect(page.locator('.loan-record')).toBeVisible();expect(await layers()).toEqual(['push']);
 let release!:()=>void;const held=new Promise<void>(done=>{release=done});
 await page.route('**/api/loan-records/C-loan',async r=>{await held;await r.fallback()});
 await page.locator('.loan-record').click();
 await expect(page.locator('.topbar .live-record-title')).toHaveText('Synthetic loan borrower-฿100-06/10-5%');await expect(page.locator('.record-placeholder')).toBeVisible();
 expect(await layers()).toEqual(['push','push']);
 await expect.poll(()=>page.evaluate(()=>{const e=document.activeElement as HTMLElement;return e.tagName+':'+e.hasAttribute('data-quiet-focus')})).toBe('H2:true');
 release();await expect(loanMenuButton(page)).toBeVisible();await expect(page.locator('.record-placeholder')).toHaveCount(0);
 await expect(page.locator('[data-nav-layer]')).toHaveCount(0);
 await page.getByRole('button',{name:'Back to Loans',exact:true}).filter({visible:true}).first().click();await expect(page.locator('.loan-record')).toBeVisible();
 expect(await layers()).toEqual(['push','push','back']);
 await expect.poll(()=>page.evaluate(()=>document.activeElement?.getAttribute('data-record-id'))).toBe('C-loan');
});
// R225 B8 (Echo's review, real app styles): from 1051 px the loan's "···" is an icon-only 44 px round button at the end of the
// action row, on the same line (UX-R225-B8-03); on a phone the three captioned tiles share one height, the Thai "New Charge"
// that wraps included (UX-R225-B8-05). Each project measures at its own size (the tiles are the under-768 px layout).
for(const language of ['EN','ไทย'] as const)test(`R225 B8: the loan action row in ${language}: the wide "···" is a round icon at the row end, phone tiles share one height`,async({page})=>{
 const width=page.viewportSize()!.width;test.skip(width>=768&&width<1051,'The bar carries "···" and the actions are not tiles between 768 and 1050 px');
 const s=await setup(page);
 if(language==='ไทย'){s.preferenceItem={id:'C-partner',version:'b'.repeat(64),language:null,statementAccountId:null,statementDate:null};await chooseLanguage(page,'ไทย')}
 await fullLoan(page,s);const row=page.locator('main .loan-direct-actions'),name=language==='EN'?'More Loan Actions':'การดำเนินการเพิ่มเติมของสินเชื่อ';
 if(width>=1051){
  const more=row.locator('.loan-more-actions');await expect(more).toHaveAccessibleName(name);await expect(more).toHaveAttribute('title',name);await expect(more).toHaveText('');
  const look=await row.evaluate((node:Element)=>{const buttons=[...node.querySelectorAll(':scope > button')].filter(b=>(b as HTMLElement).offsetParent),more=node.querySelector('.loan-more-actions')!,box=more.getBoundingClientRect(),mid=box.top+box.height/2;return {last:buttons.at(-1)===more,width:box.width,height:box.height,radius:getComputedStyle(more).borderTopLeftRadius,sameRow:buttons.every(b=>{const r=b.getBoundingClientRect();return Math.abs(r.top+r.height/2-mid)<=1})}});
  expect(look).toEqual({last:true,width:44,height:44,radius:'50%',sameRow:true});
 }else{
  await expect(page.locator('.topbar .live-header-action[data-header-action="more"]')).toHaveAccessibleName(name);
  const heights=await row.locator(':scope > button').evaluateAll((nodes:Element[])=>nodes.map(node=>node.getBoundingClientRect().height));
  expect(heights.length).toBe(3);expect(Math.max(...heights)-Math.min(...heights),`tile heights ${heights}`).toBeLessThanOrEqual(0.5);
 }
});
// R225 B9 (owner, Will on iPhone: the white band behind "Save Borrower"): a sticky action bar is a transparent container (no
// fill, no separator) and its buttons float: the borrower form's bar at 390 px, the expense form's bar at 1280 px (sticky there).
test('R225 B9: sticky action bars float with no band behind them (390 and 1280 px)',async({page},info)=>{
 test.skip(info.project.name!=='desktop-chromium','One run sets both widths');
 const bar=(selector:string)=>page.locator(selector).evaluate((node:Element)=>{const style=getComputedStyle(node),save=node.querySelector('button[type=submit],.operation-confirm-primary')!;return {position:style.position,background:style.backgroundColor,image:style.backgroundImage,border:style.borderTopWidth,shadow:style.boxShadow,save:getComputedStyle(save).backgroundColor}});
 const clear={position:'sticky',background:'rgba(0, 0, 0, 0)',image:'none',border:'0px',shadow:'none'};
 await page.setViewportSize({width:390,height:700});const s=await setup(page);await full(page);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(page.getByRole('button',{name:'Save Borrower',exact:true})).toBeVisible();
 const phone=await bar('main form > .form-sticky-actions');expect(phone).toMatchObject(clear);expect(phone.save).not.toBe('rgba(0, 0, 0, 0)');
 await page.setViewportSize({width:1280,height:800});s.expenseItem={...expenseFullC};await openExpensesC(page);await page.locator('.expense-directory .borrower-card').first().click();
 await page.getByRole('button',{name:'Edit Expense',exact:true}).click();
 const wide=await bar('.form-sticky-actions.expense-form-actions');expect(wide).toMatchObject(clear);expect(wide.save).not.toBe('rgba(0, 0, 0, 0)');
});
// R225 B9 (Chase L3; owner, Will: a field you tap never ends up behind the button): at 390 x 700 each of the borrower form's
// last fields, focused from script with the page at the top (as Chase did with Notes), ends at least 8 px above the floating
// bar's top, and its top stays under the top bar. The fields were left behind the bar (Notes: bottom 581, bar top 533).
test('R225 B9: a focused field clears the floating action bar by 8 px at 390 x 700',async({page},info)=>{
 test.skip(!info.project.name.startsWith('mobile-'),'The floating bar is the phone and iPad portrait layout; checked at 390 x 700');
 await page.setViewportSize({width:390,height:700});await setup(page);await full(page);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(page.getByRole('button',{name:'Save Borrower',exact:true})).toBeVisible();
 const form=page.locator('main form:has(> .form-sticky-actions)');
 const fields=await form.evaluate(f=>[...f.querySelectorAll<HTMLElement>('input:not([type=hidden]),select,textarea')].filter(e=>!e.closest('.form-sticky-actions')&&e.getClientRects().length>0).map((e,i)=>{e.dataset.clearanceField=String(i);return i}));
 expect(fields.length).toBeGreaterThan(3);
 for(const index of fields.slice(-4)){
  const where=await page.evaluate(async i=>{
   scrollTo(0,0);(document.activeElement as HTMLElement|null)?.blur();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const field=document.querySelector<HTMLElement>(`[data-clearance-field="${i}"]`)!;field.focus();
   await new Promise(r=>setTimeout(r,300));
   const bar=field.closest('form')!.querySelector('.form-sticky-actions')!.getBoundingClientRect(),box=field.getBoundingClientRect(),top=document.querySelector('.topbar')!.getBoundingClientRect().bottom;
   return {name:field.getAttribute('name')??field.id,bottom:box.bottom,limit:bar.top-8,top:box.top,header:top,focused:document.activeElement===field};
  },index);
  expect(where.focused,where.name).toBe(true);
  expect(where.bottom,where.name+' bottom vs bar top - 8').toBeLessThanOrEqual(where.limit+0.5);
  expect(where.top,where.name+' top vs top bar').toBeGreaterThanOrEqual(where.header-0.5);
 }
});
// R225 B9 (Echo's button spec P1, P3; owner: the word "Edit"): under 1051 px the record's Edit is the bar's capsule with the
// word (its full name kept); at 1280 it is a capsule on the title's own line; on a phone the record keeps exactly three
// quick-action tiles, equal in width and height in Thai (labels wrap to two lines).
test('R225 B9: borrower Edit in the bar under 1051 px and on the title line at 1280; three equal tiles in Thai at 390',async({page},info)=>{
 test.skip(info.project.name!=='desktop-chromium','One run sets every width');
 await page.setViewportSize({width:390,height:844});await setup(page);await full(page);
 const barEdit=page.locator('.topbar .live-header-action[data-header-action="edit"]'),inPage=page.locator('main .record-title-edit');
 await expect(barEdit).toHaveText('Edit');await expect(barEdit).toHaveAccessibleName('Edit Borrower');await expect(inPage).toHaveCount(0);
 expect(await barEdit.evaluate(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {height:Math.round(r.height),radius:s.borderTopLeftRadius,wide:r.width>44}})).toEqual({height:44,radius:'22px',wide:true});
 await chooseLanguage(page,'ไทย');await expect(barEdit).toHaveText('แก้ไข');await expect(barEdit).toHaveAccessibleName('แก้ไขผู้กู้');
 const tiles=await page.locator('main .record-captioned-actions > *').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),radius:getComputedStyle(node).borderTopLeftRadius}}));
 expect(tiles.length).toBe(3);expect(new Set(tiles.map(t=>t.h)).size,JSON.stringify(tiles)).toBe(1);expect(Math.max(...tiles.map(t=>t.w))-Math.min(...tiles.map(t=>t.w))).toBeLessThanOrEqual(1);
 for(const tile of tiles)expect(tile.radius).toBe('22px');
 await page.setViewportSize({width:820,height:1180});await expect(barEdit).toBeVisible();await expect(inPage).toHaveCount(0);
 await chooseLanguage(page,'EN');await page.setViewportSize({width:1280,height:800});await expect(barEdit).toHaveCount(0);
 const edit=page.getByRole('button',{name:'Edit Borrower',exact:true});await expect(edit).toBeVisible();await expect(edit).toHaveClass(/record-title-edit/);
 const line=await edit.evaluate(e=>{const heading=e.closest('.related-loans-heading')!,title=heading.querySelector('h2')!.getBoundingClientRect(),r=e.getBoundingClientRect(),row=heading.getBoundingClientRect();return {sameLine:Math.abs((r.top+r.bottom)/2-(title.top+title.bottom)/2)<=12,right:Math.abs(r.right-row.right)<=24,height:Math.round(r.height),label:!!e.querySelector('.record-action-label')&&getComputedStyle(e.querySelector('.record-action-label')!).display!=='none'}});
 expect(line).toEqual({sameLine:true,right:true,height:44,label:true});
});
