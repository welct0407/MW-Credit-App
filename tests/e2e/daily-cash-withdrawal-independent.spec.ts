import{test,expect,type Page}from './fixtures/test';
// R115 Daily cash withdrawal: header action, as-of reload, remaining and overdraw, one atomic command, return to Cash Position.
// R191 (DCW-PF-1..6): untouched amounts are prefilled with the line maximum rounded down to ฿100.
const html='<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/daily-cash-withdrawal-harness.tsx"></script>';
async function fixture(page:Page){
 const reads:string[]=[],posts:any[]=[];
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:html}));
 await page.route('**/api/**',async r=>{const u=new URL(r.request().url()),p=u.pathname;let body:any={items:[],nextCursor:null};
  if(r.request().method()==='POST'&&p==='/api/operations'){posts.push(JSON.parse(r.request().postData()??'null'));body={kind:'recorded',originalOutcome:{status:'applied',code:null,result:{operation:'cash-withdrawal.create',targetType:'cash-withdrawal',targetId:posts.at(-1).targetId},recordedAt:'2026-10-10T05:00:00.000Z'}}}
  else if(p.startsWith('/api/operations/'))body={kind:'unresolved'};
  else if(p==='/api/management/cash-withdrawal'){reads.push(u.search);const date=u.searchParams.get('date'),time=u.searchParams.get('time');
   // SCB as of 2026-10-09 10:00 is 950 (an entry at exactly 10:00 counts) and a later outflow caps it at 650; any other time reads 1000.
   // R191: as of 2026-10-09 11:00 SCB is 1234.56 (prefill 1200) and TTB 99.00 (prefill empty).
   const scbAt10=date==='2026-10-09'&&time==='10:00',at11=date==='2026-10-09'&&time==='11:00',scb=at11?'1234.56':scbAt10?'950.00':'1000.00',scbMax=at11?'1234.56':scbAt10?'650.00':'1000.00',ttb=at11?'99.00':'500.00';
   body={date,time,holderId:'ch:dad',today:'2026-10-10',nowTime:'12:00',covered:true,future:false,accounts:[{id:'dad-cash',label:'SYNTHETIC Dad เงินสด',initialized:true,availableAsOf:'0',maxWithdrawable:'0'},{id:'dad-scb',label:'SYNTHETIC Dad SCB',initialized:true,availableAsOf:scb,maxWithdrawable:scbMax},{id:'dad-ttb',label:'SYNTHETIC Dad TTB',initialized:true,availableAsOf:ttb,maxWithdrawable:ttb}]}}
  return r.fulfill({contentType:'application/json',body:JSON.stringify(body)})});
 return {reads,posts};
}
test('Daily cash withdrawal reloads as-of balances, blocks an overdraw and confirms one request for both lines',async({page})=>{
 // The page reads the device clock: 2026-10-10 12:07 Bangkok, the harness business date.
 const {reads,posts}=await fixture(page);await page.clock.setFixedTime(new Date('2026-10-10T05:07:00Z'));await page.goto('/');await page.waitForFunction(()=>(window as any).__dcwReady===true);
 const action=page.getByRole('button',{name:'Daily cash withdrawal',exact:true});
 await expect(action.locator('.record-action-icon svg')).toHaveAttribute('data-icon','cash');
 await expect(page.locator('.root-record-heading .record-action').last()).toHaveAccessibleName('Daily cash withdrawal');
 await action.click();
 const rows=page.locator('.dcw-line'),scb=rows.filter({hasText:'SYNTHETIC Dad SCB'}),ttb=rows.filter({hasText:'SYNTHETIC Dad TTB'}),confirm=page.getByRole('button',{name:'Confirm withdrawal',exact:true}),prefilled=page.locator('.dcw-prefilled');
 // DCW-PF-1: on open (10-Oct 12:00) both bank lines are prefilled with their maximum rounded down to ฿100, so Confirm is ready.
 await expect(scb.getByRole('textbox')).toHaveValue('1000');await expect(ttb.getByRole('textbox')).toHaveValue('500');await expect(prefilled).toHaveText('Prefilled with the maximum, rounded down to ฿100');await expect(confirm).toBeEnabled();
 // DCW-4/R123: Bangkok today and the current time rounded down to 10 minutes by default; hour 00-23 and minute 00..50 selects.
 const dateBox=page.getByLabel('Date',{exact:true}),hourBox=page.getByLabel('Hour',{exact:true}),minuteBox=page.getByLabel('Minute',{exact:true});
 await expect(dateBox).toHaveValue('2026-10-10');await expect(hourBox).toHaveValue('12');await expect(minuteBox).toHaveValue('00');await expect(dateBox).toHaveAttribute('max','2026-10-10');
 await expect(minuteBox.locator('option')).toHaveText(['00','10','20','30','40','50']);
 await expect(hourBox.locator('option')).toHaveCount(24);
 // R123: shown again past midnight, untouched defaults follow the clock and today stays selectable; after an edit they stay put.
 const shown=async(at:string)=>{await page.clock.setFixedTime(new Date(at));await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))};
 await shown('2026-10-10T17:01:00Z');await expect(dateBox).toHaveValue('2026-10-11');await expect(hourBox).toHaveValue('00');await expect(minuteBox).toHaveValue('00');await expect(dateBox).toHaveAttribute('max','2026-10-11');
 await dateBox.fill('2026-10-09');await hourBox.selectOption('10');await minuteBox.selectOption('00');
 await shown('2026-10-10T17:31:00Z');await expect(dateBox).toHaveValue('2026-10-09');await expect(hourBox).toHaveValue('10');await expect(minuteBox).toHaveValue('00');
 await expect(page.locator('.dcw-asof')).toHaveText('As of 09-Oct 10:00');
 await expect.poll(()=>reads.at(-1)).toBe('?date=2026-10-09&time=10%3A00');
 // DCW-1/destination: Dad's cash account is the destination; the other Dad accounts are the lines.
 await expect(page.getByRole('combobox',{name:/^To account/})).toHaveValue('dad-cash');
 await expect(rows).toHaveCount(2);
 await expect(scb.locator('td').first()).toContainText('฿950');await expect(scb.locator('.dcw-max')).toHaveText('Max ฿650 — keeps later balances from going negative');await expect(ttb.locator('.dcw-max')).toHaveCount(0);
 // DCW-12/13: ฿, the amount box and Withdraw all on one line; hour and minute selects are at least 44px wide.
 {const [sign,box,all]=await Promise.all([scb.locator('.dcw-amount>span').boundingBox(),scb.getByRole('textbox').boundingBox(),scb.getByRole('button',{name:'Withdraw all',exact:true}).boundingBox()]);expect(Math.abs(sign!.y+sign!.height/2-(box!.y+box!.height/2))).toBeLessThan(12);expect(Math.abs(all!.y+all!.height/2-(box!.y+box!.height/2))).toBeLessThan(12);for(const name of ['Hour','Minute'])expect((await page.getByLabel(name,{exact:true}).boundingBox())!.width).toBeGreaterThanOrEqual(44)}
 // DCW-14: Date and Time titles share one style and neither has a required marker.
 expect(await page.locator('.dcw-when .field-title').evaluateAll(nodes=>nodes.map(n=>{const c=getComputedStyle(n),a=getComputedStyle(n,'::after');return [c.fontWeight,c.fontSize,c.color,a.content].join('|')}))).toEqual(await page.locator('.dcw-when .field-title').first().evaluate(n=>{const c=getComputedStyle(n),a=getComputedStyle(n,'::after');const v=[c.fontWeight,c.fontSize,c.color,a.content].join('|');return [v,v]}));await expect(page.locator('.dcw-when .field-title').first()).toHaveCSS('font-weight','400');
 // DCW-PF-2: the untouched SCB line follows the reloaded basis to 600 (max 650); TTB stays 500.
 await expect(scb.getByRole('textbox')).toHaveValue('600');await expect(ttb.getByRole('textbox')).toHaveValue('500');await expect(page.locator('.dcw-total')).toHaveText('2 transfers · Total ฿1,100');await expect(confirm).toBeEnabled();
 // DCW-7: an overdraw shows a red negative remaining and blocks confirm.
 await scb.getByRole('textbox').fill('651');await expect(scb.locator('td').last()).toContainText('-฿1');await expect(scb.getByText('Exceeds available balance')).toBeVisible();await expect(confirm).toBeDisabled();
 // DCW-6/8: Withdraw all, an empty line is skipped and the summary counts transfers.
 await scb.getByRole('button',{name:'Withdraw all',exact:true}).click();await expect(scb.getByRole('textbox')).toHaveValue('650');await expect(scb.locator('td').last()).toContainText('฿0');
 // DCW-PF-3: Withdraw all still sets the exact maximum; a cleared line stays empty and, with no untouched line left, the prefill note goes.
 await ttb.getByRole('textbox').fill('');await expect(ttb.getByRole('textbox')).toHaveValue('');await expect(prefilled).toHaveCount(0);
 await expect(page.locator('.dcw-total')).toHaveText('1 transfer · Total ฿650');
 await ttb.getByRole('textbox').fill('200');await expect(ttb.locator('td').last()).toContainText('฿300');await expect(page.locator('.dcw-total')).toHaveText('2 transfers · Total ฿850');
 // DCW-PF-4: at 11:00 the touched lines keep their values (TTB 200 now exceeds its 99 maximum); back at 10:00 they are still 650 and 200.
 await hourBox.selectOption('11');await expect(page.locator('.dcw-asof')).toHaveText('As of 09-Oct 11:00');await expect.poll(()=>reads.at(-1)).toBe('?date=2026-10-09&time=11%3A00');await expect(ttb.locator('td').last()).toContainText('-฿101');
 await expect(scb.getByRole('textbox')).toHaveValue('650');await expect(ttb.getByRole('textbox')).toHaveValue('200');await expect(confirm).toBeDisabled();
 await hourBox.selectOption('10');await expect(scb.locator('.dcw-max')).toHaveText('Max ฿650 — keeps later balances from going negative');await expect(scb.getByRole('textbox')).toHaveValue('650');await expect(ttb.getByRole('textbox')).toHaveValue('200');await expect(page.locator('.dcw-total')).toHaveText('2 transfers · Total ฿850');
 // DCW-2: no horizontal page scroll on this viewport.
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await expect(confirm).toBeEnabled();await confirm.click();
 // DCW-9: the summary names each transfer with its remaining balance and the total.
 const summary=page.locator('.dcw-summary');await expect(summary).toContainText('09-Oct 10:00');
 await expect(summary).toContainText('SYNTHETIC Dad SCB → SYNTHETIC Dad เงินสด');await expect(summary).toContainText('฿650 (remaining ฿0)');await expect(summary).toContainText('฿200 (remaining ฿300)');await expect(summary).toContainText('฿850');
 await page.getByRole('button',{name:'Confirm',exact:true}).click();
 // DCW-10: one request with both lines, then back on Cash Position, refreshed.
 await expect(page.getByRole('heading',{name:'Cash position',exact:true})).toBeVisible();await expect(page.locator('#refreshes')).toHaveText('1');
 expect(posts).toHaveLength(1);
 expect(posts[0]).toMatchObject({operation:'cash-withdrawal.create',expectedVersion:null,predecessorRequestId:null,receiptId:null,inputs:{movementDate:'2026-10-09',movementTime:'10:00',toAccountId:'dad-cash',lines:[{fromAccountId:'dad-scb',amount:'650'},{fromAccountId:'dad-ttb',amount:'200'}]}});
 expect(posts[0].targetId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});
test('R123 a withdrawal under review keeps its reviewed date and time when the page is shown again past midnight',async({page})=>{
 const {posts}=await fixture(page);await page.clock.setFixedTime(new Date('2026-10-10T16:55:00Z'));await page.goto('/');await page.waitForFunction(()=>(window as any).__dcwReady===true);
 await page.getByRole('button',{name:'Daily cash withdrawal',exact:true}).click();
 await expect(page.locator('.dcw-asof')).toHaveText('As of 10-Oct 23:50');
 // DCW-PF-5: SCB keeps its prefilled 1000 and TTB is typed as 100.
 await expect(page.locator('.dcw-line').filter({hasText:'SYNTHETIC Dad SCB'}).getByRole('textbox')).toHaveValue('1000');
 await page.locator('.dcw-line').filter({hasText:'SYNTHETIC Dad TTB'}).getByRole('textbox').fill('100');await expect(page.locator('.dcw-total')).toHaveText('2 transfers · Total ฿1,100');await page.getByRole('button',{name:'Confirm withdrawal',exact:true}).click();
 const summary=page.locator('.dcw-summary');await expect(summary).toContainText('10-Oct 23:50');await expect(summary).toContainText('฿1,000 (remaining ฿0)');await expect(summary).toContainText('฿100 (remaining ฿400)');
 await page.clock.setFixedTime(new Date('2026-10-10T17:01:00Z'));await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(summary).toContainText('10-Oct 23:50');await expect(summary).not.toContainText('11-Oct');
 await page.getByRole('button',{name:'Confirm',exact:true}).click();await expect(page.getByRole('heading',{name:'Cash position',exact:true})).toBeVisible();
 expect(posts).toHaveLength(1);expect(posts[0].inputs).toMatchObject({movementDate:'2026-10-10',movementTime:'23:50',lines:[{fromAccountId:'dad-scb',amount:'1000'},{fromAccountId:'dad-ttb',amount:'100'}]});
});
test('R191 a fresh page prefills each line to its maximum rounded down to ฿100 and follows a destination change',async({page})=>{
 // 2026-10-09 11:05 Bangkok: SCB 1234.56, TTB 99.00.
 await fixture(page);await page.clock.setFixedTime(new Date('2026-10-09T04:05:00Z'));await page.goto('/');await page.waitForFunction(()=>(window as any).__dcwReady===true);
 await page.getByRole('button',{name:'Daily cash withdrawal',exact:true}).click();await expect(page.locator('.dcw-asof')).toHaveText('As of 09-Oct 11:00');
 const line=(label:string)=>page.locator('.dcw-line').filter({hasText:label}),cash=line('SYNTHETIC Dad เงินสด'),scb=line('SYNTHETIC Dad SCB'),ttb=line('SYNTHETIC Dad TTB'),to=page.getByRole('combobox',{name:/^To account/});
 // DCW-PF-4: SCB 1234 rounds down to 1200; TTB 99 rounds to 0, so it stays empty, and Withdraw all still gives the exact 99.
 await expect(scb.getByRole('textbox')).toHaveValue('1200');await expect(ttb.getByRole('textbox')).toHaveValue('');await expect(page.locator('.dcw-prefilled')).toBeVisible();
 await ttb.getByRole('button',{name:'Withdraw all',exact:true}).click();await expect(ttb.getByRole('textbox')).toHaveValue('99');await expect(page.locator('.dcw-total')).toHaveText('2 transfers · Total ฿1,299');
 // DCW-PF-6: with SCB as the destination the cash line (max 0) is empty; switching back restores SCB's prefill, and TTB keeps 99.
 await to.selectOption('dad-scb');await expect(cash.getByRole('textbox')).toHaveValue('');await expect(cash.getByRole('button',{name:'Withdraw all',exact:true})).toBeDisabled();await expect(ttb.getByRole('textbox')).toHaveValue('99');await expect(scb).toHaveCount(0);
 await to.selectOption('dad-cash');await expect(scb.getByRole('textbox')).toHaveValue('1200');await expect(ttb.getByRole('textbox')).toHaveValue('99');await expect(cash).toHaveCount(0);
});
test('R126 the date box and the time selects share one 44px row at 390px and the time wraps at 320px',async({page})=>{
 await fixture(page);await page.setViewportSize({width:390,height:844});await page.clock.setFixedTime(new Date('2026-11-04T19:05:00Z'));await page.goto('/');await page.waitForFunction(()=>(window as any).__dcwReady===true);
 await page.getByRole('button',{name:'Daily cash withdrawal',exact:true}).click();await expect(page.getByLabel('Date',{exact:true})).toHaveValue('2026-11-05');await expect(page.locator('.dcw-when .cash-date-text')).toContainText('2026');
 const measure=()=>page.evaluate(()=>{const box=(q:string)=>{const r=document.querySelector(q)!.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height}},label=document.querySelector('.dcw-when>label')!,selects=[...document.querySelectorAll('.dcw-time-selects select')];
  return {date:box('.dcw-when .cash-date-picker'),input:box('.dcw-when .cash-date-picker input'),time:box('.dcw-when>.dcw-time'),titles:[...document.querySelectorAll('.dcw-when .field-title')].map(n=>n.getBoundingClientRect().top),selects:selects.map(n=>{const r=n.getBoundingClientRect(),c=getComputedStyle(n);return {top:r.top,height:r.height,width:r.width,appearance:[c.appearance,c.webkitAppearance].join('|')}}),overflow:label.scrollWidth-label.clientWidth}});
 // DCW-UX-9/10/11: the Cash Statement date box (164px) beside two 72px selects; titles and boxes level, all 44px high, the date clear of the time by the 12px gap.
 const wide=await measure();
 expect(wide.date.height).toBeCloseTo(44,0);expect(wide.date.right-wide.date.left).toBeCloseTo(164,0);expect(wide.titles[1]).toBeCloseTo(wide.titles[0],0);
 for(const select of wide.selects){expect(select.appearance).toBe('none|none');expect(select.width).toBeCloseTo(72,0);expect(select.height).toBeCloseTo(44,0);expect(select.top).toBeCloseTo(wide.date.top,0)}
 expect(wide.date.right).toBeLessThanOrEqual(wide.time.left-12+0.5);expect(wide.input.left).toBeGreaterThanOrEqual(wide.date.left-0.5);expect(wide.input.right).toBeLessThanOrEqual(wide.date.right+0.5);expect(wide.overflow).toBeLessThanOrEqual(0);
 await page.setViewportSize({width:320,height:640});const narrow=await measure();expect(narrow.time.top).toBeGreaterThanOrEqual(narrow.date.bottom);expect(narrow.overflow).toBeLessThanOrEqual(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('Daily cash withdrawal is unavailable offline and reads nothing',async({page})=>{
 const {reads,posts}=await fixture(page);await page.addInitScript(()=>{(window as any).__dcwOffline=true});await page.goto('/');await page.waitForFunction(()=>(window as any).__dcwReady===true);
 await page.getByRole('button',{name:'Daily cash withdrawal',exact:true}).click();
 await expect(page.getByText('Daily cash withdrawal is unavailable offline.')).toBeVisible();await expect(page.getByRole('button',{name:'Confirm withdrawal',exact:true})).toHaveCount(0);
 expect(reads).toEqual([]);expect(posts).toEqual([]);
});
