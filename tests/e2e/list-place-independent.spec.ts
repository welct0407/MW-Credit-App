import {test,expect,runsOnce,touchSession,type Page} from './fixtures/test';
import {accruingLoans} from './fixtures/referrers-fixture';
// R246 (CI, the stacked WebKit projects): Loans and Payments apply the list position on Back and again when the refreshed rows
// arrive. In between the page can move without the user (Safari has no scroll anchoring, a clamp, a header that changes height):
// that move is put right. A scroll by the user is kept. Synthetic rows; the list read is held open between the two positions.
const rows=(figure:string)=>Array.from({length:40},(_,i)=>({id:'LP-'+i,borrowerId:'B-'+i,borrowerDisplayName:'Synthetic '+i,rank:0,status:'ยังไม่ปิดยอด',loanDate:'2026-10-01',principalAmount:'20000',totalInterestReceived:figure}));
/** What scrolls the opened row (the list pane, else the page): where it is, and a move by `by` that no user made. */
const scroller=(page:Page,by=0)=>page.evaluate(by=>{for(let node=document.querySelector('.loan-list-row') as HTMLElement|null;node&&node!==document.body;node=node.parentElement)if(/auto|scroll/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight+1){node.scrollTop+=by;return Math.round(node.scrollTop)}
 scrollBy(0,by);return Math.round(scrollY)},by);
async function backWhileReading(page:Page){
 let release=()=>{},figure='100',held=false;
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/back-consumers-harness.tsx"></script>'}));
 await page.route('**/api/**',async r=>{const path=new URL(r.request().url()).pathname;if(path!=='/api/loan-records')return r.fulfill({json:path.startsWith('/api/loan-records/LP-')&&path.split('/').length===4?{ok:true,item:{...accruingLoans['L-OPEN1'],id:path.split('/').at(-1)}}:{ok:true,items:[],nextCursor:null}});
  if(figure!=='100'){held=true;await new Promise<void>(done=>{release=done})}return r.fulfill({json:{ok:true,items:rows(figure),nextCursor:null}}).catch(()=>{})});
 await page.goto('/');await page.evaluate(()=>(window as any).selectBackCase('root-loans'));
 const row=page.locator('.loan-list-row').nth(20);await expect(row).toContainText('100');await row.evaluate(node=>node.scrollIntoView({block:'center'}));const place=await scroller(page);expect(place).toBeGreaterThan(300);
 await row.click();const back=page.getByRole('button',{name:'Back to Loans'});await expect(back).toBeVisible();figure='777';await back.click();
 await expect(row).toContainText('100');await expect.poll(()=>held).toBe(true);await page.mouse.move(1,1);await page.waitForTimeout(300);
 return {row,place,release:()=>release()};
}
for(const narrow of [false,true]){
 const size=narrow?' (stacked)':'';
 test(`a move of the page between the two positions is put right when the rows arrive${size}`,async({page},info)=>{test.skip(narrow&&!runsOnce(info),'The other projects have their own stacked size');
  if(narrow)await page.setViewportSize({width:390,height:760});
  const {row,place,release}=await backWhileReading(page);
  // WebKit may have moved it already, which is the case itself.
  await scroller(page,-41);await page.waitForTimeout(100);release();
  await expect(row).toContainText('777');await page.waitForTimeout(300);expect(Math.abs(await scroller(page)-place)).toBeLessThanOrEqual(3);
 });
 test(`a scroll by the user between the two positions is kept when the rows arrive${size}`,async({page},info)=>{test.skip(narrow&&!runsOnce(info),'The other projects have their own stacked size');
  if(narrow)await page.setViewportSize({width:390,height:760});
  const {row,release}=await backWhileReading(page),before=await scroller(page),touch=await touchSession(page),size=page.viewportSize()!,x=Math.round(size.width/2),y=Math.round(size.height/2);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let i=1;i<=8;i++){await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+10*i}]});await page.waitForTimeout(16)}
  // WebKit gets the same touch events from the page, which scroll nothing: the scroll they would make is added.
  if(info.project.name.includes('webkit'))await scroller(page,-70);await page.waitForTimeout(120);await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForTimeout(200);const now=await scroller(page);expect(before-now).toBeGreaterThan(30);release();
  await expect(row).toContainText('777');await page.waitForTimeout(300);expect(Math.abs(await scroller(page)-now)).toBeLessThanOrEqual(3);
 });
}
