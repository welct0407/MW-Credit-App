import{test,expect}from './fixtures/test';
import type{Page,Route}from'@playwright/test';

// R210 (owner request; Archie D3 to D6, Echo AIM-01 to AIM-17): Borrowers > AI settings on the real device repository
// (synthetic scope) with a synthetic records bundle. Every API call is answered here; nothing leaves the test.
const html='<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/tests/e2e/fixtures/back-consumers-harness.tsx"></script>';
const v=(c:string)=>c.repeat(64);
const core={description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
const coreKeys=['name','description','communicationName','instagramUsername','city','workingLocation','address','hidden','referrerId','preferredReceivingAccountId','note'];
const extra={igGroupUrl:null,igGroupInviteLink:null,referralRebateRate:null,referralRebateCap:null};
const seed=()=>({
 'B-active':{...core,...extra,id:'B-active',name:'SYNTHETIC Active',instagramUsername:'synthetic.active',version:v('a'),createdDate:'2026-10-01',aiCollectionEnabled:true,aiMessagesEnabled:false},
 'B-inactive':{...core,...extra,id:'B-inactive',name:'SYNTHETIC Inactive',instagramUsername:'synthetic.inactive',version:v('b'),createdDate:'2026-10-02',aiCollectionEnabled:false,aiMessagesEnabled:true},
 // A record read before V161: no aiMessagesEnabled key, so that switch is not offered.
 'B-old':{...core,...extra,id:'B-old',name:'SYNTHETIC Before V161',version:v('c'),createdDate:'2026-10-03',aiCollectionEnabled:true},
} as Record<string,any>);
const list=[
 {id:'B-inactive',name:'SYNTHETIC Inactive',borrowerDisplayName:'SYNTHETIC Inactive',hasActiveLoan:false,createdDate:'2026-10-02'},
 {id:'B-old',name:'SYNTHETIC Before V161',borrowerDisplayName:'SYNTHETIC Before V161',hasActiveLoan:true,createdDate:'2026-10-03'},
 {id:'B-active',name:'SYNTHETIC Active',borrowerDisplayName:'SYNTHETIC Active',hasActiveLoan:true,createdDate:'2026-10-01'},
];
type Server={records:Record<string,any>;posts:any[];statusReads:string[];post:(body:any)=>{status?:number;json:any};status:(id:string)=>any};
function server(overrides:Partial<Server>={}):Server{
 const s:Server={records:seed(),posts:[],statusReads:[],
  post:body=>{const current=s.records[body.targetId];s.records[body.targetId]={...current,...Object.fromEntries(Object.entries(body.inputs).filter(([key])=>key.startsWith('ai'))),version:v('d')};return {json:{kind:'recorded',originalOutcome:{status:'applied'}}}},
  status:()=>({kind:'unresolved'}),...overrides};
 return s;
}
async function open(page:Page,s:Server,ownerTesting=true){
 await page.route('http://127.0.0.1:4173/',r=>r.fulfill({contentType:'text/html',body:html}));
 await page.route('**/api/**',(r:Route)=>{const path=new URL(r.request().url()).pathname;if(!path.startsWith('/api/'))return r.continue();
  if(path.startsWith('/api/borrower-records/')){const item=s.records[decodeURIComponent(path.split('/')[3])];return item?r.fulfill({json:{item}}):r.fulfill({status:404,json:{ok:false}})}
  if(path==='/api/operations'&&r.request().method()==='POST'){const body=r.request().postDataJSON();s.posts.push(body);const answer=s.post(body);return r.fulfill({status:answer.status??200,json:answer.json})}
  if(path.startsWith('/api/operations/')){const id=path.split('/')[3];s.statusReads.push(id);return r.fulfill({json:s.status(id)})}
  return r.fulfill({status:404,json:{ok:false}})});
 await page.goto('/');
 await page.evaluate(async({records,list,ownerTesting})=>{const w=window as any;const repo=w.__offlineTest.ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'ai-settings-'+crypto.randomUUID()},'synthetic');await repo.authorize();
  await repo.saveDataset('records',{schemaVersion:1,domain:'records',complete:true,ok:true,asOf:new Date().toISOString(),businessDate:'2026-10-14',data:{borrowers:Object.values(records),borrowerList:list}},await repo.readRevision());
  w.__aiRepo=repo;w.__aiAccess={origin:location.origin,ownerTesting,offline:repo,token:async()=>'synthetic-only',authFailure:()=>{}};w.selectBackCase('borrower-ai-settings-real')},{records:s.records,list,ownerTesting});
 await expect(page.locator('.ai-settings-row')).toHaveCount(3);
}
const pending=(page:Page)=>page.evaluate(()=>(window as any).__aiRepo.list('pending'));
const toggle=(page:Page,flag:'AI Collection'|'AI Messages',name:string)=>page.getByRole('switch',{name:flag+', '+name,exact:true});
const row=(page:Page,name:string)=>page.locator('.ai-settings-row').filter({hasText:name});

test('R210 AI settings: Borrowers list groups and order, a switch per flag, one toggle posts only that flag',async({page})=>{
 const s=server();await open(page,s);
 await expect(page.getByRole('heading',{level:2})).toHaveText('AI settings');
 await expect(page.locator('.ai-settings-heading h3')).toHaveText(['Active borrowers 2','Inactive borrowers 1']);
 await expect(page.locator('.ai-settings-name>span:first-child')).toHaveText(['SYNTHETIC Active','SYNTHETIC Before V161','SYNTHETIC Inactive']);
 await expect(page.locator('.ai-settings-row').nth(2)).toHaveClass(/inactive/);
 await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toHaveAttribute('aria-checked','true');await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');
 await expect(toggle(page,'AI Collection','SYNTHETIC Inactive')).toHaveAttribute('aria-checked','false');await expect(toggle(page,'AI Messages','SYNTHETIC Inactive')).toHaveAttribute('aria-checked','true');
 await expect(toggle(page,'AI Messages','SYNTHETIC Before V161')).toHaveCount(0);await expect(row(page,'SYNTHETIC Before V161')).toContainText('No Instagram');
 const geometry=await toggle(page,'AI Messages','SYNTHETIC Active').evaluate(e=>{const r=e.getBoundingClientRect(),track=e.querySelector('.switch-track')!.getBoundingClientRect(),line=e.closest('tr')!.getBoundingClientRect();return {height:r.height,width:r.width,track:[track.width,track.height],row:line.height,trackOff:getComputedStyle(e.querySelector('.switch-track')!).backgroundColor}});
 expect(geometry.height).toBeGreaterThanOrEqual(44);expect(geometry.width).toBeGreaterThanOrEqual(44);expect(geometry.track).toEqual([51,31]);expect(geometry.row).toBeGreaterThanOrEqual(52);expect(geometry.trackOff).toBe('rgb(138, 143, 148)');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
 // AIM-18: every switch (and the dash) is centred under its column label in the group heading.
 const offsets=await page.locator('.ai-settings-group').evaluateAll(groups=>groups.flatMap(group=>{const heads=[...group.querySelectorAll('.ai-settings-heading .ai-settings-column')].map(e=>{const r=e.getBoundingClientRect();return r.left+r.width/2});return [...group.querySelectorAll('tbody tr')].flatMap(tr=>[...tr.querySelectorAll('td')].map((td,i)=>{const r=(td.querySelector('.switch')??td.firstElementChild??td).getBoundingClientRect();return Math.abs(r.left+r.width/2-heads[i])}))}));
 expect(offsets).toHaveLength(6);for(const offset of offsets)expect(offset).toBeLessThanOrEqual(3);
 // AIM-20: a record read before V161 has no AI Messages switch yet.
 await expect(row(page,'SYNTHETIC Before V161').getByRole('img',{name:'Not available yet',exact:true})).toHaveAttribute('title','Not available yet');
 // Two taps in the same tick start one change (the synchronous guard).
 await toggle(page,'AI Messages','SYNTHETIC Active').evaluate(e=>{(e as HTMLButtonElement).click();(e as HTMLButtonElement).click()});
 await expect.poll(()=>s.posts.length).toBe(1);const sent=s.posts[0];
 expect(sent).toMatchObject({operation:'borrower.update',targetId:'B-active',expectedVersion:v('a'),predecessorRequestId:null,receiptId:null});
 expect(Object.keys(sent.inputs)).toEqual([...coreKeys,'aiMessagesEnabled']);expect(sent.inputs.aiMessagesEnabled).toBe(true);expect(sent.inputs.name).toBe('SYNTHETIC Active');
 await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toHaveAttribute('aria-checked','true');await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toBeEnabled();
 await expect(page.locator('.borrower-ai-settings [role=status].visually-hidden')).toHaveText('AI Messages on for SYNTHETIC Active');
 await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toHaveAttribute('aria-checked','true');
 await expect.poll(()=>pending(page)).toEqual([]);expect(s.posts).toHaveLength(1);
 const search=page.getByRole('searchbox',{name:'Search borrowers',exact:true});await search.fill('inactive');await expect(page.locator('.ai-settings-row')).toHaveCount(1);await expect(page.locator('.ai-settings-heading h3')).toHaveText(['Inactive borrowers 1']);
 await search.fill('synthetic.active');await expect(page.locator('.ai-settings-row')).toHaveCount(1);await search.fill('no such borrower');await expect(page.locator('.borrower-ai-settings')).toContainText('No matching borrowers.');
});

test('R210 AI settings: a conflict reverts, re-reads the borrower and asks for a new tap; a refusal says not saved',async({page})=>{
 let mode:'conflict'|'refused'='conflict';
 const s=server({post:body=>{if(mode==='refused')return {status:422,json:{ok:false,code:'invalid_request'}};s.records[body.targetId]={...s.records[body.targetId],aiCollectionEnabled:false,version:v('e')};return {json:{kind:'recorded',originalOutcome:{status:'rejected',code:'source_conflict'}}}},
  status:()=>mode==='conflict'?{kind:'recorded',originalOutcome:{status:'rejected',code:'source_conflict'}}:{kind:'unresolved'}});
 await open(page,s);
 await toggle(page,'AI Messages','SYNTHETIC Active').click();await expect.poll(()=>s.posts.length).toBe(1);
 await expect(row(page,'SYNTHETIC Active')).toContainText('Changed elsewhere; reloaded. Tap again if needed.');
 await expect(row(page,'SYNTHETIC Active').locator('.ai-settings-notice')).toHaveCSS('color','rgb(138, 75, 0)');
 await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');
 await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toBeEnabled();await expect.poll(()=>pending(page)).toEqual([]);expect(s.posts).toHaveLength(1);
 mode='refused';await toggle(page,'AI Messages','SYNTHETIC Inactive').click();await expect.poll(()=>s.posts.length).toBe(2);
 expect(s.posts[1]).toMatchObject({targetId:'B-inactive',expectedVersion:v('b'),inputs:{aiMessagesEnabled:false}});expect(Object.hasOwn(s.posts[1].inputs,'aiCollectionEnabled')).toBe(false);
 await expect(row(page,'SYNTHETIC Inactive').getByRole('alert')).toHaveText('Not saved. Try again.');
 await expect(toggle(page,'AI Messages','SYNTHETIC Inactive')).toHaveAttribute('aria-checked','true');await expect(toggle(page,'AI Messages','SYNTHETIC Inactive')).toBeEnabled();
 await expect.poll(()=>pending(page)).toEqual([]);expect(s.posts).toHaveLength(2);
});

test('R210 AI settings offline: the change waits on this device, locks the row, then syncs once',async({page,context})=>{
 const s=server();await open(page,s);
 await context.setOffline(true);await toggle(page,'AI Collection','SYNTHETIC Active').click();
 await expect.poll(async()=>(await pending(page)).length).toBe(1);const [saved]=await pending(page);
 expect(saved.value).toMatchObject({domain:'borrower',aiSettings:true,command:{operation:'borrower.update',targetId:'B-active',expectedVersion:v('a'),inputs:{aiCollectionEnabled:false}}});
 expect(Object.keys(saved.value.command.inputs)).toEqual([...coreKeys,'aiCollectionEnabled']);
 await expect(row(page,'SYNTHETIC Active')).toContainText('Waiting to sync');
 await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');
 await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toBeDisabled();await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toBeDisabled();
 await expect(toggle(page,'AI Messages','SYNTHETIC Inactive')).toBeEnabled();expect(s.posts).toEqual([]);
 await context.setOffline(false);
 const result=await page.evaluate(id=>{const w=window as any;return w.__offlineTest.syncSavedRequest(w.__aiAccess,id)},saved.value.command.requestId);expect(result.kind).toBe('synced');
 expect(s.posts).toHaveLength(1);expect(s.posts[0].requestId).toBe(saved.value.command.requestId);
 await expect(page.locator('.borrower-ai-settings [role=status].visually-hidden')).toHaveText('AI Collection off for SYNTHETIC Active');
 await expect(row(page,'SYNTHETIC Active')).not.toContainText('Waiting to sync');await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toBeEnabled();
 await expect(toggle(page,'AI Collection','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');await expect.poll(()=>pending(page)).toEqual([]);
 // AIM-19: a waiting row without Instagram shows both lines, the sync line first.
 await context.setOffline(true);await toggle(page,'AI Collection','SYNTHETIC Before V161').click();
 await expect(row(page,'SYNTHETIC Before V161').locator('.ai-settings-line')).toHaveText(['Waiting to sync','No Instagram']);
});

test('R210 AI settings without command access is view only',async({page})=>{
 const s=server();await open(page,s,false);
 await expect(page.locator('.borrower-ai-settings')).toContainText('View only.');
 for(const name of ['SYNTHETIC Active','SYNTHETIC Inactive'])for(const flag of ['AI Collection','AI Messages'] as const)await expect(toggle(page,flag,name)).toBeDisabled();
 await toggle(page,'AI Messages','SYNTHETIC Active').click({force:true});await expect(toggle(page,'AI Messages','SYNTHETIC Active')).toHaveAttribute('aria-checked','false');
 expect(s.posts).toEqual([]);expect(await pending(page)).toEqual([]);
});
