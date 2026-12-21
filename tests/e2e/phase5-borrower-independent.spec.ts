import {test,expect,layout,logicTier,LOGIC_TIER} from './fixtures/test';
import {chooseLanguage,chooseLanguagePreservingForm} from './live-controls';
import {mkdirSync} from 'node:fs';
import {phase5Server,fields,record,pending,setup,openSaved,receivingC,full,igLink,igInvite} from './fixtures/phase5-borrower';
phase5Server(7300);
test('Borrower upcoming controls stay read-only inside the borrower form',async({page})=>{
 const s=await setup(page);await page.clock.install({time:new Date('2026-10-08T05:00:00Z')});
 const envelope={ok:true,source:'dev',businessDate:'2026-10-08',asOf:'2026-10-08T05:00:00Z',horizonEnd:'2027-01-08',reviewRequired:false};
 let fail=false;
 await page.route('https://mw-credit-app-read-dev-test.run.app/api/borrowers/*/upcoming**',r=>r.fulfill({status:fail?503:200,contentType:'application/json',body:JSON.stringify(fail?{ok:false,code:'source_unavailable'}:r.request().url().includes('/upcoming/')?{...envelope,dueDate:'2026-10-12',totalCharge:'100',items:[{id:'event',loanId:'loan',loanDisplayKey:'Synthetic future loan',principalRemaining:'100',interestRemaining:'0',amountRemaining:'100',basis:'Projected'}],nextCursor:'next-page'}:{...envelope,items:[{id:'date',dueDate:'2026-10-12',totalCharge:'100'}]})}));
 await full(page);const region=page.getByRole('region',{name:'Upcoming Charges',exact:true});await region.locator('.upcoming-date-row').click();await expect(region).toContainText('Synthetic future loan');await page.getByRole('button',{name:'Next Upcoming Details Page',exact:true}).click();await page.getByRole('button',{name:'Back to Borrower Summary',exact:true}).click();
 fail=true;await page.evaluate(async()=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'phase5-independent-owner'}).invalidateReads()});await page.getByRole('button',{name:'Back to Borrowers',exact:true}).click();await full(page);await expect(region).toContainText('Unable to load');fail=false;await region.getByRole('button',{name:'Retry Upcoming Charges',exact:true}).click();await expect(region.locator('.upcoming-date-row')).toHaveCount(1);
 expect(await region.locator('button').evaluateAll(buttons=>buttons.every(button=>(button as HTMLButtonElement).type==='button'))).toBe(true);expect(s.writes).toHaveLength(0);expect(s.commandReads.some(path=>path.includes('/upcoming'))).toBe(false);
});

for(const width of [320,390,1440])test(`F2 borrower ordered fields/read-only metadata and compact geometry ${width}px`,async({page},info)=>{await page.setViewportSize({width,height:900});const s=await setup(page);await page.getByRole('button',{name:'Add Borrower',exact:true}).click();const region=page.getByRole('region',{name:'Borrower Record',exact:true});await expect(region.getByRole('button',{name:'Save Borrower',exact:true})).toBeVisible();
 const labels=await region.locator('form>label').evaluateAll(es=>es.map(e=>e.childNodes[0]?.textContent?.trim()));/* R231: no Preferred receiving cash account field. */expect(labels).toEqual(['Borrower name (Thai)','Creation date','English name','Payer names on slips','Instagram Username','IG Group URL (computer)','IG Group Invite Link (mobile)','AI Collection Enabled','AI Messages Enabled','City','Working Location','Address','Referrer','Rebate rate as referrer (%)','Rebate maximum as referrer (฿)','Borrower Note','Hide from Borrowers List']);
 await expect(region.getByRole('textbox',{name:/^Creation date(?: \*)?$/})).toHaveCount(0);await expect(region.getByRole('switch',{name:'AI Collection Enabled',exact:true})).toHaveAttribute('aria-checked','true');await expect(region.getByRole('switch',{name:'AI Messages Enabled',exact:true})).toHaveAttribute('aria-checked','false');await expect(region.getByRole('checkbox',{name:/^AI /})).toHaveCount(0);await expect(region.getByRole('textbox',{name:/phone|document/i})).toHaveCount(0);
 for(const lang of ['EN','ไทย'] as const){await chooseLanguagePreservingForm(page,lang);expect(await page.locator('body').evaluate(e=>e.scrollWidth)).toBeLessThanOrEqual(width);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);await expect(page.locator('main')).not.toContainText(/Loading|Checking/);mkdirSync('test-results/r052-phase5-completion',{recursive:true});await page.screenshot({path:`test-results/r052-phase5-completion/borrower-form-${info.project.name}-${width}-${lang==='EN'?'en':'th'}.png`})}expect(s.writes).toHaveLength(0);
});

test('F2 full detail groups precede contact fields, exact notes/referrer and related navigation remain available',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});await expect(region).toContainText('Active Loans');await expect(region).toContainText('Closed Loans');await expect(region).toContainText('ผู้แนะนำจำลอง');await expect(region).toContainText(fields.note.trim());const order=await region.evaluate(e=>{const nodes=Array.from(e.querySelectorAll('h3,label'));return nodes.map(n=>n.textContent||'')});expect(order.indexOf('Active Loans')).toBeLessThan(order.findIndex(t=>t.startsWith('Instagram Username')));expect(order.findIndex(t=>t.startsWith('Preferred receiving cash account'))).toBe(-1);expect(order.findIndex(t=>t.startsWith('Payer names on slips'))).toBeGreaterThan(-1);await expect(region).toContainText('Payer names on slips'+fields.communicationName);await expect(region).not.toContainText('(borrower)');await expect(region.getByRole('region',{name:'Related Loans',exact:true})).toBeVisible();expect(s.writes).toHaveLength(0)});

// BORR-02: with no payer name yet, the hint sits on its own line under the label instead of running on from it.
test('BORR-02 the empty payer names hint is on its own line under the label',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,communicationName:null};await full(page);
 const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 const label=region.locator('form>label').filter({hasText:/^Payer names on slips/});await expect(label.locator('.field-help')).toHaveText('Filled from the first processed slip');
 const [title,hint]=await label.evaluate(e=>{const range=document.createRange();range.selectNodeContents(e.childNodes[0]);const t=range.getBoundingClientRect(),h=e.querySelector('.field-help')!.getBoundingClientRect();return [{bottom:t.bottom,left:t.left},{top:h.top,left:h.left}]});
 expect(hint.top,'the hint starts below the label').toBeGreaterThanOrEqual(title.bottom-1);expect(Math.abs(hint.left-title.left),'aligned with the label').toBeLessThanOrEqual(1);
});

// IPAD-BORR-01: at 768-1050px (iPad portrait) the owner's record actions (New loan, Payment history, Edit, Delete) take their
// own row under the name, which keeps most of the record's width instead of a narrow column beside them.
test('IPAD-BORR-01 iPad portrait: the borrower name keeps the record width above its actions',async({page})=>{
 test.skip(layout(page)!=='tablet','The 768-1050px tablet layout');
 await setup(page);await full(page);
 const region=page.getByRole('region',{name:'Borrower Record',exact:true}),heading=region.locator('.related-loans-heading').first();
 const name=(await heading.locator('h2').boundingBox())!,actions=(await heading.locator('.borrower-direct-actions').boundingBox())!,record=(await region.boundingBox())!;
 expect(name.width,`name ${Math.round(name.width)}px of ${Math.round(record.width)}px`).toBeGreaterThanOrEqual(record.width*.6);
 expect(actions.y,'actions under the name').toBeGreaterThanOrEqual(name.y+name.height-1);
});

// R120: the referrer's own rebate terms on the Borrower record (Echo BR-1 to BR-4, BR-7). View names the default the server
// resolves or the custom term; edit sends JSON numbers (commas stripped, blank is null); a bad value is refused inline before
// anything is queued.
// R231 (owner, 21 December 2026): Receive payment no longer prefills the borrower's preferred receiving account, so the
// record neither shows nor edits it; an edit resends the stored value unchanged (the command still carries the key).
test('R231 the preferred receiving account is absent in view and edit; an edit resends the stored value',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region).toContainText('Payer names on slips');await expect(region).not.toContainText('Preferred receiving cash account');
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(region.getByRole('button',{name:'Save Borrower',exact:true})).toBeVisible();
 await expect(region).not.toContainText('Preferred receiving cash account');await expect(region.getByRole('combobox',{name:/Preferred receiving/})).toHaveCount(0);
 await chooseLanguagePreservingForm(page,'ไทย');await expect(region).not.toContainText('บัญชีรับชำระที่ต้องการ');await chooseLanguagePreservingForm(page,'EN');
 await region.getByRole('textbox',{name:/^City(?: \*)?$/}).fill('Synthetic city R231');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body).toMatchObject({operation:'borrower.update',inputs:{preferredReceivingAccountId:fields.preferredReceivingAccountId,city:'Synthetic city R231'}});
 expect(fields.preferredReceivingAccountId).toBe('C-account');
});
test('R210 borrower AI Messages: Yes/No in view, both flags switches in edit, an update sends the flag last',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);s.borrowerItem={...record,aiMessagesEnabled:true};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region.locator('form>label').filter({hasText:/^AI Messages Enabled/})).toContainText('Yes');await expect(region.locator('form>label').filter({hasText:/^AI Collection Enabled/})).toContainText('Yes');await expect(region.getByRole('switch')).toHaveCount(0);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();const collection=region.getByRole('switch',{name:'AI Collection Enabled',exact:true}),messages=region.getByRole('switch',{name:'AI Messages Enabled',exact:true});
 await expect(collection).toHaveAttribute('aria-checked','true');await expect(messages).toHaveAttribute('aria-checked','true');await expect(messages).toHaveAccessibleDescription('Sends automated Instagram messages to this borrower.');
 const labels=await region.locator('form>label').evaluateAll(es=>es.map(e=>e.childNodes[0]?.textContent?.trim()));expect(labels.indexOf('AI Messages Enabled')).toBe(labels.indexOf('AI Collection Enabled')+1);
 await messages.click();await expect(messages).toHaveAttribute('aria-checked','false');await expect(collection).toHaveAttribute('aria-checked','true');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body).toMatchObject({operation:'borrower.update',inputs:{aiCollectionEnabled:true,aiMessagesEnabled:false}});expect(Object.keys(s.writes[0].body.inputs).at(-1)).toBe('aiMessagesEnabled');
});
test('R210 borrower record without the AI Messages key (before V161) shows no AI Messages and sends no key',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});await expect(region).not.toContainText('AI Messages');
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(region.getByRole('switch',{name:'AI Collection Enabled',exact:true})).toBeVisible();await expect(region.getByRole('switch',{name:'AI Messages Enabled',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);expect(Object.hasOwn(s.writes[0].body.inputs,'aiMessagesEnabled')).toBe(false);
});
test('R210 Borrowers > AI settings: the owner button left of Add borrower opens the page; Back returns to the directory',async({page})=>{
 const s=await setup(page);const ai=page.getByRole('button',{name:'AI Settings',exact:true}),add=page.getByRole('button',{name:'Add Borrower',exact:true});
 await expect(ai).toBeVisible();
 // R225 B8: under 1051 px Add Borrower is the bar's "+" (the AI Settings icon stays in the heading); from 1051 px it follows AI Settings there.
 if(page.viewportSize()!.width<1051)await expect(page.locator('.topbar').getByRole('button',{name:'Add Borrower',exact:true})).toBeVisible();
 else expect(await ai.evaluate((e,other)=>!!(e.compareDocumentPosition(other as Node)&Node.DOCUMENT_POSITION_FOLLOWING),await add.elementHandle())).toBe(true);
 await ai.click();await expect(page.getByRole('heading',{level:2,name:'AI Settings',exact:true})).toBeVisible();await expect(page.getByRole('searchbox',{name:'Search borrowers',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Back to Borrowers',exact:true}).click();await expect(page.getByRole('heading',{level:2,name:'Borrower Directory',exact:true})).toBeVisible();await expect(ai).toBeVisible();expect(s.writes).toHaveLength(0);
});
test('R120 rebate terms: defaults in view, then 15 and 1,500 sent as JSON numbers',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region.locator('label').filter({hasText:/^Rebate rate as referrer \(%\)/})).toContainText('Default (10%)');await expect(region.locator('label').filter({hasText:/^Rebate maximum as referrer \(฿\)/})).toContainText('Default (฿1,000)');
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const rate=region.getByRole('textbox',{name:'Rebate rate as referrer (%)',exact:true}),cap=region.getByRole('textbox',{name:'Rebate maximum as referrer (฿)',exact:true});
 await expect(rate).toHaveAttribute('inputmode','numeric');await expect(rate).toHaveAttribute('placeholder','10');await expect(cap).toHaveAttribute('placeholder','1000');
 await expect(region).toContainText('Leave blank to use the default (10%, maximum ฿1,000).');
 await rate.fill(' 15 ');await cap.fill('1,500');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs).toMatchObject({referralRebateRate:15,referralRebateCap:1500});
 expect(Object.keys(s.writes[0].body.inputs).slice(-2)).toEqual(['referralRebateRate','referralRebateCap']);
});
test('R120 rebate terms: custom terms in view (English and Thai); clearing both sends null',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);s.borrowerItem={...record,version:'b'.repeat(64),referralRebateRate:15,referralRebateCap:1500,details:{...record.details,referralRebateRateEffective:15,referralRebateCapEffective:1500}};
 await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region.locator('label').filter({hasText:/^Rebate rate as referrer \(%\)/})).toContainText('15% · custom');await expect(region.locator('label').filter({hasText:/^Rebate maximum as referrer \(฿\)/})).toContainText('฿1,500 · custom');
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();const rate=region.getByRole('textbox',{name:'Rebate rate as referrer (%)',exact:true}),cap=region.getByRole('textbox',{name:'Rebate maximum as referrer (฿)',exact:true});
 await expect(rate).toHaveValue('15');await expect(cap).toHaveValue('1500');await rate.fill('');await cap.fill('');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs).toMatchObject({referralRebateRate:null,referralRebateCap:null});expect(s.writes[0].body.expectedVersion).toBe('b'.repeat(64));
});
test('R120 rebate terms: custom terms in Thai',async({page})=>{
 await page.setViewportSize({width:1440,height:900});const s=await setup(page);s.borrowerItem={...record,referralRebateRate:15,referralRebateCap:1500,details:{...record.details,referralRebateRateEffective:15,referralRebateCapEffective:1500}};
 await full(page);await chooseLanguage(page,'ไทย');
 await expect(page.locator('main label').filter({hasText:/^อัตราค่าแนะนำเมื่อเป็นผู้แนะนำ \(%\)/})).toContainText('15% · กำหนดเอง');await expect(page.locator('main label').filter({hasText:/^ค่าแนะนำสูงสุดเมื่อเป็นผู้แนะนำ \(฿\)/})).toContainText('฿1,500 · กำหนดเอง');expect(s.writes).toHaveLength(0);
});
test('R120 rebate terms validation: both invalid fields are flagged at once in the error colour and the first is focused (BR-8)',async({page})=>{
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const rate=region.getByRole('textbox',{name:'Rebate rate as referrer (%)',exact:true}),cap=region.getByRole('textbox',{name:'Rebate maximum as referrer (฿)',exact:true});
 await rate.fill('101');await cap.fill('0');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(region.getByRole('alert')).toHaveText(['Enter a whole percent from 0 to 100.','Enter a whole baht amount of 1 or more.']);
 await expect(rate).toHaveAttribute('aria-invalid','true');await expect(cap).toHaveAttribute('aria-invalid','true');await expect(rate).toBeFocused();
 expect(await region.getByRole('alert').first().evaluate(e=>getComputedStyle(e).color)).toBe('rgb(179, 38, 30)');
 await rate.fill('20');await expect(region.getByRole('alert')).toHaveText(['Enter a whole baht amount of 1 or more.']);await expect(rate).not.toHaveAttribute('aria-invalid','true');
 expect(s.writes).toHaveLength(0);expect(await pending(page)).toHaveLength(0);
});
// R153 (D6): the borrower's Instagram group chat link after Instagram Username. View shows it as a link opened in a new tab;
// edit trims it, sends blank as null and refuses anything but an instagram.com/direct or ig.me https link before queueing.
// A record read before V148 (no igGroupUrl key) shows no field and sends no key. Invented links only.
test('R153 IG Group URL: shown as a link after Instagram Username; edit sends the trimmed link as the last input',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 const link=region.getByRole('link',{name:igLink,exact:true});await expect(link).toHaveAttribute('href',igLink);await expect(link).toHaveAttribute('target','_blank');await expect(link).toHaveAttribute('rel','noopener noreferrer');
 // UX-BRW-IGURL-01: it looks like a link (link colour, underline) and is not lighter than the other values.
 expect(await link.evaluate(e=>{const s=getComputedStyle(e);return [s.color,s.textDecorationLine,s.fontWeight]})).toEqual(['rgb(162, 79, 7)','underline','600']);
 const labels=await region.locator('form>label').evaluateAll(es=>es.map(e=>e.childNodes[0]?.textContent?.trim()));expect(labels.indexOf('Instagram Username')).toBeGreaterThan(0);expect(labels.indexOf('IG Group URL (computer)')).toBe(labels.indexOf('Instagram Username')+1);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const input=region.getByRole('textbox',{name:'IG Group URL (computer)',exact:true});await expect(input).toHaveValue(igLink);await expect(input).toHaveAccessibleDescription('Opens the chat on a computer. Copy the chat address from instagram.com in a browser.');await expect(input).toHaveAttribute('type','url');await expect(input).toHaveAttribute('autocapitalize','none');
 await input.fill(' https://ig.me/j/InventedLink01/ ');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.igGroupUrl).toBe('https://ig.me/j/InventedLink01/');expect(Object.keys(s.writes[0].body.inputs).at(-1)).toBe('igGroupUrl');
});
test('R153 IG Group URL validation: an invalid link is refused inline, focused and queues nothing; blank sends null',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();const input=region.getByRole('textbox',{name:'IG Group URL (computer)',exact:true});
 for(const bad of ['http://www.instagram.com/direct/t/100000000000001/','https://www.instagram.com/invented_user/','https://ig.me/'+'a'.repeat(256)]){
  await input.fill(bad);await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
  await expect(region.getByRole('alert')).toHaveText('Use an instagram.com chat link (https://www.instagram.com/direct/…), or leave it blank.');
  await expect(input).toHaveAttribute('aria-invalid','true');await expect(input).toBeFocused();
  // UX-BRW-IGURL-03: the error and the one-line help both describe the field.
  await expect(input).toHaveAccessibleDescription(/^Use an instagram\.com chat link .* Opens the chat on a computer\. Copy the chat address from instagram\.com in a browser\.$/);
 }
 expect(await region.getByRole('alert').evaluate(e=>getComputedStyle(e).color)).toBe('rgb(179, 38, 30)');
 expect(s.writes).toHaveLength(0);expect(await pending(page)).toHaveLength(0);
 await input.fill('   ');await expect(region.getByRole('alert')).toHaveCount(0);await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.igGroupUrl).toBeNull();
});
test('R153 IG Group URL in Thai: label, link and the inline error',async({page})=>{
 await page.setViewportSize({width:1440,height:900});const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink};
 // A versioned preference row, so the language save succeeds and the app keeps Thai (R140).
 s.preferenceItem={id:'C-partner',version:'b'.repeat(64),language:null,statementAccountId:null,statementDate:null};await full(page);await chooseLanguage(page,'ไทย');
 await expect(page.locator('main form>label').filter({hasText:/^ลิงก์กลุ่มแชท IG \(คอมพิวเตอร์\)/}).getByRole('link',{name:igLink,exact:true})).toHaveAttribute('href',igLink);
 await page.getByRole('button',{name:'แก้ไขผู้กู้',exact:true}).click();const input=page.locator('main').getByRole('textbox',{name:'ลิงก์กลุ่มแชท IG (คอมพิวเตอร์)',exact:true});
 await input.fill('https://www.example.invalid/direct/t/1/');await page.getByRole('button',{name:'บันทึกผู้กู้',exact:true}).click();
 await expect(page.locator('main').getByRole('alert')).toHaveText('ใช้ลิงก์แชท instagram.com (https://www.instagram.com/direct/…) หรือเว้นว่าง');await expect(page.locator('main')).toContainText('ใช้เปิดแชทบนคอมพิวเตอร์ คัดลอกลิงก์แชทจาก instagram.com ในเบราว์เซอร์');await expect(input).toBeFocused();
 expect(s.writes.filter(write=>String(write.body.operation).startsWith('borrower.'))).toHaveLength(0);
});
test('R153 a record read before V148 shows no IG Group URL and an edit sends no igGroupUrl key',async({page})=>{
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region.locator('form>label').filter({hasText:/^IG Group (URL|Invite Link)/})).toHaveCount(0);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(region.getByRole('textbox',{name:/^IG Group (URL|Invite Link) \((computer|mobile)\)$/})).toHaveCount(0);
 await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);expect(Object.hasOwn(s.writes[0].body.inputs,'igGroupUrl')).toBe(false);expect(Object.hasOwn(s.writes[0].body.inputs,'igGroupInviteLink')).toBe(false);
});
// R154 (D5): the group's invite link after IG Group URL. View shows it as a link; edit trims it, sends blank as null and
// refuses anything but https://ig.me/j/... before queueing. A record read before V149 (no key) shows no field, sends no key.
test('R154 IG Group Invite Link: after IG Group URL, shown as a link, help, the trimmed link sent right after igGroupUrl',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink,igGroupInviteLink:igInvite};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 const link=region.getByRole('link',{name:igInvite,exact:true});await expect(link).toHaveAttribute('href',igInvite);await expect(link).toHaveAttribute('target','_blank');await expect(link).toHaveAttribute('rel','noopener noreferrer');
 expect(await link.evaluate(e=>{const s=getComputedStyle(e);return [s.color,s.textDecorationLine,s.fontWeight]})).toEqual(['rgb(162, 79, 7)','underline','600']);
 const labels=await region.locator('form>label').evaluateAll(es=>es.map(e=>e.childNodes[0]?.textContent?.trim()));expect(labels.indexOf('IG Group URL (computer)')).toBeGreaterThan(0);expect(labels.indexOf('IG Group Invite Link (mobile)')).toBe(labels.indexOf('IG Group URL (computer)')+1);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const input=region.getByRole('textbox',{name:'IG Group Invite Link (mobile)',exact:true});await expect(input).toHaveValue(igInvite);await expect(input).toHaveAttribute('type','url');await expect(input).toHaveAttribute('placeholder','https://ig.me/j/…');
 await expect(input).toHaveAccessibleDescription('Opens the group on a phone. In the Instagram app: open the group, tap its name, then Invite link, and copy it.');
 await input.fill(' https://ig.me/j/ZyXwVuTs98765432 ');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.igGroupInviteLink).toBe('https://ig.me/j/ZyXwVuTs98765432');expect(s.writes[0].body.inputs.igGroupUrl).toBe(igLink);
 expect(Object.keys(s.writes[0].body.inputs).slice(-2)).toEqual(['igGroupUrl','igGroupInviteLink']);
});
test('R154 IG Group Invite Link validation: an instagram.com link is refused inline and focused; both bad links flag the first; blank sends null',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink,igGroupInviteLink:igInvite};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();const url=region.getByRole('textbox',{name:'IG Group URL (computer)',exact:true}),input=region.getByRole('textbox',{name:'IG Group Invite Link (mobile)',exact:true});
 for(const bad of [igLink,'https://ig.me/m/invented_user/','http://ig.me/j/AbCdEfGh12345678/']){
  await input.fill(bad);await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
  await expect(region.getByRole('alert')).toHaveText('Use an Instagram group invite link (https://ig.me/j/…), or leave it blank.');await expect(input).toHaveAttribute('aria-invalid','true');await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription(/^Use an Instagram group invite link .* Opens the group on a phone\. In the Instagram app: open the group, tap its name, then Invite link, and copy it\.$/);
 }
 // Both links invalid: both messages, the first field in form order focused; fixing one clears only its message.
 await url.fill('http://www.instagram.com/direct/t/1/');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(region.getByRole('alert')).toHaveText(['Use an instagram.com chat link (https://www.instagram.com/direct/…), or leave it blank.','Use an Instagram group invite link (https://ig.me/j/…), or leave it blank.']);await expect(url).toBeFocused();
 await url.fill(igLink);await expect(region.getByRole('alert')).toHaveText('Use an Instagram group invite link (https://ig.me/j/…), or leave it blank.');
 expect(s.writes).toHaveLength(0);expect(await pending(page)).toHaveLength(0);
 await input.fill('  ');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.igGroupInviteLink).toBeNull();
});
// R154 UX-BRW-IGLINK-01: on a 390px phone, Save pressed with both links invalid while scrolled to the bottom of the form
// brings the first failing field into view below the sticky header (label, input and its message), focused.
test('R154 a refused Save scrolls the first failing link field into view below the header at 390px',async({page})=>{
 await page.setViewportSize({width:390,height:700});const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink,igGroupInviteLink:igInvite};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();const url=region.getByRole('textbox',{name:'IG Group URL (computer)',exact:true}),input=region.getByRole('textbox',{name:'IG Group Invite Link (mobile)',exact:true});
 await url.fill('http://www.instagram.com/direct/t/1/');await input.fill(igLink);
 await region.getByRole('checkbox',{name:'Hide from Borrowers List'}).scrollIntoViewIfNeeded();
 const inView=()=>url.evaluate(e=>{const box=e.getBoundingClientRect(),header=document.querySelector('.topbar')?.getBoundingClientRect().bottom??0,label=e.closest('label')!.getBoundingClientRect();return {top:box.top,bottom:box.bottom,labelTop:label.top,header,height:innerHeight}});
 {const before=await inView();expect(before.bottom<before.header||before.top>before.height,'the field starts out of view').toBe(true)}
 await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(url).toBeFocused();await expect(region.getByRole('alert')).toHaveCount(2);
 await expect.poll(async()=>{const at=await inView();return at.labelTop>=at.header-1&&at.bottom<=at.height}).toBe(true);
 expect(s.writes).toHaveLength(0);
});
test('R154 IG Group Invite Link in Thai: label, help and the inline error',async({page})=>{
 await page.setViewportSize({width:1440,height:900});const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink,igGroupInviteLink:igInvite};
 s.preferenceItem={id:'C-partner',version:'b'.repeat(64),language:null,statementAccountId:null,statementDate:null};await full(page);await chooseLanguage(page,'ไทย');
 await expect(page.locator('main form>label').filter({hasText:/^ลิงก์เชิญกลุ่ม IG \(มือถือ\)/}).getByRole('link',{name:igInvite,exact:true})).toHaveAttribute('href',igInvite);
 await page.getByRole('button',{name:'แก้ไขผู้กู้',exact:true}).click();const input=page.locator('main').getByRole('textbox',{name:'ลิงก์เชิญกลุ่ม IG (มือถือ)',exact:true});
 await expect(page.locator('main')).toContainText('ใช้เปิดกลุ่มบนโทรศัพท์ ในแอป Instagram: เปิดกลุ่ม แตะชื่อกลุ่ม แล้วแตะลิงก์เชิญ และคัดลอก');
 await input.fill(igLink);await page.getByRole('button',{name:'บันทึกผู้กู้',exact:true}).click();
 await expect(page.locator('main').getByRole('alert')).toHaveText('ใช้ลิงก์เชิญกลุ่ม Instagram (https://ig.me/j/…) หรือเว้นว่าง');await expect(input).toBeFocused();
 expect(s.writes.filter(write=>String(write.body.operation).startsWith('borrower.'))).toHaveLength(0);
});
test('R154 a record read before V149 (group link only) shows no invite field and sends no igGroupInviteLink key',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,igGroupUrl:igLink};await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});
 await expect(region.getByRole('link',{name:igLink,exact:true})).toBeVisible();await expect(region.locator('form>label').filter({hasText:/^IG Group Invite Link/})).toHaveCount(0);
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(region.getByRole('textbox',{name:'IG Group Invite Link (mobile)',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.igGroupUrl).toBe(igLink);expect(Object.hasOwn(s.writes[0].body.inputs,'igGroupInviteLink')).toBe(false);
});
// R161 (owner, 15 November 2026): the borrower details' chat button, left of New loan: the direct message (pink) when AI
// collection is enabled and there is no group link, from the record's Instagram Username; hidden while editing; a saved
// username moves it; a group link wins; none when AI collection is off. Invented handles only.
test('R161 borrower details: the DM button left of New loan, hidden while editing, follows a saved Instagram Username; group wins; none when off',async({page})=>{
 const s=await setup(page);s.borrowerItem={...record,instagramUsername:'@invented.handle',igGroupUrl:null,igGroupInviteLink:null};await full(page);
 const region=page.getByRole('region',{name:'Borrower Record',exact:true}),dm=region.getByRole('link',{name:'Open Instagram Direct Message',exact:true});
 await expect(dm).toHaveAttribute('href','https://ig.me/m/invented.handle');await expect(dm).toHaveAttribute('target','_blank');await expect(dm).toHaveAttribute('rel','noopener noreferrer');
 expect(await dm.evaluate(e=>getComputedStyle(e).color)).toBe('rgb(199, 21, 133)');
 expect(await region.locator('.borrower-direct-actions').evaluate(e=>[...e.children].slice(0,2).map(child=>child.tagName.toLowerCase()+'.'+child.className.split(' ')[0]))).toEqual(['a.borrower-detail-chat','button.record-action']);
 {const a=(await dm.boundingBox())!,b=(await region.getByRole('button',{name:'New Loan',exact:true}).boundingBox())!;expect(a.x+a.width).toBeLessThanOrEqual(b.x);expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(1);expect(a.width).toBeGreaterThanOrEqual(44);expect(a.height).toBeGreaterThanOrEqual(44)}
 await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(region.locator('a.borrower-detail-chat')).toHaveCount(0);
 const next='https://www.instagram.com/invented_next/';s.onWrite=body=>{s.borrowerItem={...s.borrowerItem,...body.inputs,version:'b'.repeat(64)}};
 await region.getByRole('textbox',{name:'Instagram Username',exact:true}).fill(next);await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect.poll(()=>s.writes.length).toBe(1);expect(s.writes[0].body.inputs.instagramUsername).toBe('invented_next');/* B11 follow-up: a pasted profile link is sent as its username */
 await expect(region.getByRole('link',{name:'Open Instagram Direct Message',exact:true})).toHaveAttribute('href','https://ig.me/m/invented_next');
});
test('R161 borrower details: a group link wins over the DM',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);s.borrowerItem={...record,instagramUsername:'invented.handle',igGroupUrl:igLink};await full(page);
 const region=page.getByRole('region',{name:'Borrower Record',exact:true}),group=region.locator('a.borrower-detail-chat');
 await expect(group).toHaveAttribute('href',igLink);await expect(group).toHaveAttribute('title','Open Group Chat in Instagram');expect(await group.evaluate(e=>getComputedStyle(e).color)).toBe('rgb(11, 87, 208)');
});
test('R161 borrower details: AI collection off shows no chat button',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page);s.borrowerItem={...record,instagramUsername:'invented.handle',aiCollectionEnabled:false};await full(page);
 const region=page.getByRole('region',{name:'Borrower Record',exact:true});await expect(region.getByRole('button',{name:'New Loan',exact:true})).toBeVisible();
 await expect(region.locator('a.borrower-detail-chat')).toHaveCount(0);
});
test('R120 rebate terms validation: 101 and a cap of 0 show the message under the field, focus it and queue nothing',async({page})=>{
 const s=await setup(page);await full(page);const region=page.getByRole('region',{name:'Borrower Record',exact:true});await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();
 const rate=region.getByRole('textbox',{name:'Rebate rate as referrer (%)',exact:true}),cap=region.getByRole('textbox',{name:'Rebate maximum as referrer (฿)',exact:true});
 await rate.fill('101');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(region.getByRole('alert')).toHaveText('Enter a whole percent from 0 to 100.');await expect(rate).toHaveAttribute('aria-invalid','true');await expect(rate).toBeFocused();
 await rate.fill('12.5');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect(region.getByRole('alert')).toHaveText('Enter a whole percent from 0 to 100.');
 await rate.fill('');await cap.fill('0');await page.getByRole('button',{name:'Save Borrower',exact:true}).click();
 await expect(region.getByRole('alert')).toHaveText('Enter a whole baht amount of 1 or more.');await expect(cap).toHaveAttribute('aria-invalid','true');await expect(cap).toBeFocused();
 await chooseLanguagePreservingForm(page,'ไทย');await expect(page.locator('main').getByRole('alert')).toHaveText('กรอกยอดสูงสุดเป็นจำนวนเต็มตั้งแต่ 1 บาท');
 expect(s.writes).toHaveLength(0);expect(await pending(page)).toHaveLength(0);
});

test('F1 durable CAS rejection preserves exact immutable edit and persisted-before-POST payload',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);await full(page);await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await expect(page.getByRole('option',{name:'Self must not appear',exact:true})).toHaveCount(0);await page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/}).fill('new exact ไทย');s.status=422;s.holdWrite=true;await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>!!s.releaseWrite).toBe(true);await expect(page.locator('main')).not.toContainText(/Loading|Checking|Saving/);const command=s.writes[0].body;expect(command).toMatchObject({operation:'borrower.update',targetId:record.id,expectedVersion:record.version,predecessorRequestId:null,receiptId:null,inputs:{note:'new exact ไทย',hidden:null}});expect(s.pendingBeforePosts[0]).toHaveLength(1);expect(s.pendingBeforePosts[0][0].value.command).toEqual(command);expect(s.pendingBeforePosts[0][0].value.domain).toBe('borrower');expect(s.statusReads).toEqual([command.requestId]);s.releaseWrite!();await expect.poll(async()=>(await pending(page))[0]?.sync?.state).toBe('blocked');expect((await pending(page))[0].value.command).toEqual(command);await page.getByRole('button',{name:'Back to Borrowers',exact:true}).click();await openSaved(page);await page.getByRole('button',{name:'View Failure Details',exact:true}).click();await expect(page.locator('main')).toContainText('new exact ไทย');await expect(page.getByRole('button',{name:'Edit Borrower',exact:true})).toBeVisible();expect(s.writes).toHaveLength(1);expect((await pending(page))[0].value.command.expectedVersion).toBe(record.version)});

test('F1 durable Unknown is immutable across reload and queue GET reconciliation removes only known applied requests',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);await full(page);await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/}).fill('unknown attempt ไทย');s.lost=true;await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);await expect.poll(async()=>(await pending(page))[0]?.sync?.state).toBe('queued');const command=s.writes[0].body;await expect(page.getByRole('button',{name:'Save Borrower',exact:true})).toHaveCount(0);expect((await pending(page))[0].value.command).toEqual(command);await page.reload();await openSaved(page);await expect(page.getByRole('region',{name:'Saved unsynced changes',exact:true}).locator('code')).toHaveText(command.requestId);await expect.poll(()=>s.statusReads.length).toBeGreaterThan(1);expect(s.statusReads.every(id=>id===command.requestId)).toBe(true);expect(s.writes).toHaveLength(1);expect((await pending(page))[0].value.command).toEqual(command);s.statusOutcome='applied';const sync=page.getByRole('button',{name:'Sync Now',exact:true});/* The automatic reconciliation loop may already be syncing (button reads Syncing…) and can clear the queue before the explicit click lands, so click only while the queue is non-empty and the button is enabled; the poll below is the contract. */await expect.poll(async()=>(await pending(page)).length===0||await sync.isEnabled().catch(()=>false)).toBe(true);if((await pending(page)).length)await sync.click({timeout:2000}).catch(()=>{});await expect.poll(async()=>(await pending(page)).length).toBe(0);expect(s.statusReads.every(id=>id===command.requestId)).toBe(true);expect(s.writes).toHaveLength(1)});

test('F12 pending storage failure sends no operation and leaves exact unsent fields editable',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);await full(page);await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/}).fill('not sent ไทย');await page.evaluate(()=>{const original=IDBObjectStore.prototype.put;(window as any).originalPut=original;IDBObjectStore.prototype.put=function(value:any,...rest:any[]){if(value.kind==='pending')throw new DOMException('Synthetic quota','QuotaExceededError');return original.call(this,value,...rest)}});await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect(page.getByText('Request was not sent. Device storage is unavailable or full.',{exact:true})).toBeVisible();expect(s.writes).toHaveLength(0);expect(await pending(page)).toHaveLength(0);await expect(page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/})).toHaveValue('not sent ไทย');await expect(page.getByRole('button',{name:'Save Borrower',exact:true})).toBeEnabled();await page.evaluate(()=>{IDBObjectStore.prototype.put=(window as any).originalPut});});

test('F12 restored Unknown rejection retains original CAS and exact inputs without replay or silent rebase',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);const s=await setup(page);await full(page);await page.getByRole('button',{name:'Edit Borrower',exact:true}).click();await page.getByRole('textbox',{name:/^Borrower Note(?: \*)?$/}).fill('preserved rejected draft');s.lost=true;await page.getByRole('button',{name:'Save Borrower',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);await expect.poll(async()=>(await pending(page))[0]?.sync?.state).toBe('queued');const command=s.writes[0].body;s.statusOutcome='rejected';await page.reload();await openSaved(page);await expect.poll(async()=>(await pending(page))[0]?.sync?.state).toBe('blocked');await page.getByRole('button',{name:'View Failure Details',exact:true}).click();await expect(page.locator('main')).toContainText('preserved rejected draft');await expect(page.getByRole('button',{name:'Edit Borrower',exact:true})).toBeVisible();expect((await pending(page))[0].value.command).toEqual(command);expect(command.expectedVersion).toBe(record.version);expect(s.statusReads.every(id=>id===command.requestId)).toBe(true);expect(s.writes).toHaveLength(1)});


test('F12 mixed borrower pending cannot hijack receiving; legacy payment pending reconciles through its own status path',async({page})=>{test.skip(!logicTier(test.info()),LOGIC_TIER);
 const s=await setup(page),borrowerId='96f563ae-a2b7-49b4-9bdd-d3af9b773032',paymentId='197967d0-2334-4a24-8b5e-60f1a2fc1c1d';s.statusOutcome='unavailable';const borrowerCommand={requestId:borrowerId,operation:'borrower.update',targetId:record.id,expectedVersion:record.version,predecessorRequestId:null,inputs:fields,receiptId:null};
 await page.evaluate(async({id,command})=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'phase5-independent-owner'}).savePending(id,{domain:'borrower',command})},{id:borrowerId,command:borrowerCommand});
 await receivingC(page);await expect(page.getByRole('textbox',{name:/^Amount received(?: \*)?$/})).toBeVisible();expect(s.writes).toHaveLength(0);await expect.poll(()=>s.statusReads.length).toBeGreaterThan(0);expect(s.statusReads.every(id=>id===borrowerId)).toBe(true);expect(s.commandReads.some(path=>path.includes('undefined'))).toBe(false);
 const paymentCommand={schemaVersion:6,requestId:paymentId,borrowerId:record.id,allocations:[{chargeId:'C-charge',principal:'10',interest:'0',expectedPrincipalRemaining:'10',expectedInterestRemaining:'0',chargeDate:'2026-10-09'}],cashAccountId:'C-account',paymentDate:'2026-10-09',amountReceived:'10',paymentMethod:'Cash',notes:'legacy missing domain',receiptId:null};let paymentStatusReads=0,paymentPosts=0;await page.route('https://mw-credit-app-command-dev-test.run.app/api/payment-commands**',r=>{if(r.request().method()==='POST')paymentPosts++;else{expect(new URL(r.request().url()).pathname).toBe('/api/payment-commands/'+paymentId);paymentStatusReads++}return r.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'})});await page.evaluate(async({id,command})=>{const {ownerOfflineRepository}=await import('/apps/pwa/src/owner-offline.ts');await ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'phase5-independent-owner'}).savePending(id,command)},{id:paymentId,command:paymentCommand});
 await expect.poll(()=>paymentStatusReads).toBeGreaterThan(0);expect(paymentPosts).toBe(0);expect(s.writes).toHaveLength(0);expect(s.statusReads.every(id=>id===borrowerId)).toBe(true);const retained=await pending(page);expect(retained).toHaveLength(2);expect(retained.find(row=>row.value.domain==='borrower')!.value).toEqual({domain:'borrower',command:borrowerCommand});expect(retained.find(row=>row.value.requestId===paymentId)!.value).toEqual(paymentCommand);
});
