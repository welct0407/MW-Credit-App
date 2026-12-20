import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R202 Review page, the PWA's pure rules: who sees the page (visibleRoutes, the list read), the count, the poll rule, the
// mapping of a late answer (409) and the request id that never changes on a retry. Invented data only.
const load=async(path,jsx)=>import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022,...(jsx?{jsx:ts.JsxEmit.React}:{})}}).outputText));
const header=await load('../../apps/pwa/src/live/LiveHeader.tsx',true),review=await load('../../apps/pwa/src/review-items.ts');
const NOW=Date.parse('2026-12-03T07:00:00Z');
const item=(over={})=>({id:'a'.repeat(64),kind:'approve',state:'open',createdAt:'2026-12-03T02:00:00Z',expiresAt:'2026-12-04T02:00:00Z',closedAt:null,updatedAt:'2026-12-03T02:00:00Z',hasImage:true,
 decision:{state:'none',code:null,outcome:null,requestedAt:null,completedAt:null,by:null,mine:false},answerable:true,codes:['yes','reject'],designationOpen:false,notice:{en:'Slip ฿1,100 from Somchai K.: approval needed',th:'สลิป ฿1,100 จาก Somchai K.: รออนุมัติ'},
 decided:null,result:null,facts:{borrowerId:'B-1',borrowerName:{en:'Somchai K.',th:'สมชาย ก.'},amount:'1100',transferAt:'2026-12-03 09:02',account:'KBank ••4821',bankReference:'REF1',lines:{en:[],th:[]}},
 approvalAction:{en:'record this payment',th:'บันทึกการชำระนี้'},choices:[],notes:{en:[],th:[]},flags:{unidentified:false,namedByReviewer:false,updated:false},...over});
const waiting=(over={})=>({state:'waiting',code:'yes',outcome:null,requestedAt:'2026-12-03T07:00:00Z',completedAt:null,by:{partnerId:'P-1',name:'Mint'},mine:true,...over});

test('R202/R225 B3/B5 visibleRoutes: at most five phone tabs ending with More; a reviewer\'s Review is the tab and Chat the first More row',()=>{
 const ids=(location,flags)=>header.visibleRoutes(location,{businessWorkspace:true,chat:true,reviewer:false,...flags}).map(route=>route.id);
 // R225 B3 (decision 5): Dashboard, Collection, Borrowers, then Chat or Review, then More; never more than five. B5 (owner, Will):
 // a reviewer with Chat has the Review tab and Chat leads More; a user who is not a reviewer keeps the Chat tab.
 assert.deepEqual(ids('mobile-bottom',{reviewer:true}),['dashboard','collection','borrowers','review','more']);
 assert.deepEqual(ids('mobile-bottom',{}),['dashboard','collection','borrowers','chat','more']);
 assert.deepEqual(ids('mobile-bottom',{chat:false,reviewer:true}),['dashboard','collection','borrowers','review','more']);
 assert.deepEqual(ids('more',{reviewer:true}),['chat','payments','referrers','expenses','upcoming','cash','management']);
 assert.equal(header.moreDestination('chat',{businessWorkspace:true,chat:true,reviewer:true}),true);assert.equal(header.moreDestination('chat',{businessWorkspace:true,chat:true,reviewer:false}),false);
 assert.equal(header.moreDestination('review',{businessWorkspace:true,chat:true,reviewer:true}),false);
 assert.deepEqual(ids('more',{}),['payments','referrers','expenses','upcoming','cash','management']);
 assert.equal(ids('more',{chat:false,reviewer:true}).includes('review'),false);
 // R228 B3: the sidebar is the tab bar without More, then More's list (Review follows Borrowers, as on the iPhone).
 assert.equal(ids('desktop',{reviewer:true})[3],'review');assert.equal(ids('desktop',{}).includes('review'),false);
 assert.equal(ids('desktop',{reviewer:true}).includes('more'),false,'no More from 1051 px');
 // The filter the shell held inline is unchanged: business pages need the business workspace, Chat a chat origin.
 assert.deepEqual(ids('mobile-bottom',{businessWorkspace:false,chat:false}),['collection','borrowers','more']);
 assert.deepEqual(ids('more',{businessWorkspace:false,chat:false}),[]);
 assert.deepEqual(ids('desktop',{businessWorkspace:false,chat:false,reviewer:true}),['collection','borrowers','review']);
 const route=header.workspaceViews.at(-1);assert.deepEqual(route,{id:'review',en:'Review',th:'ตรวจสลิป',icon:'review',frequent:true});
 assert.equal(header.liveTitle('review','cash-accounts',(en)=>en),'Review');assert.equal(header.liveTitle('review','cash-accounts',(_,th)=>th),'ตรวจสลิป');
 assert.equal(header.liveTitle('more','cash-accounts',(en)=>en),'More');assert.equal(header.liveTitle('more','cash-accounts',(_,th)=>th),'เพิ่มเติม');
});

test('R225 B3/B5 visibleRoutes: every location across businessWorkspace x chat x reviewer; tabs and More rows partition the sidebar',()=>{
 for(const businessWorkspace of [false,true])for(const chat of [false,true])for(const reviewer of [false,true]){
  const flags={businessWorkspace,chat,reviewer},ids=location=>header.visibleRoutes(location,flags).map(route=>route.id),tabs=ids('mobile-bottom'),more=ids('more'),desktop=ids('desktop'),label=JSON.stringify(flags);
  assert.ok(tabs.length<=5,label+' at most five tabs');assert.equal(tabs.at(-1),'more',label+' More is last');
  assert.deepEqual([...tabs.filter(id=>id!=='more'),...more].sort(),[...desktop].sort(),label+' every sidebar route is a tab or a More row, once');
  // R228 B3 (owner, 20 December 2026): the invariant, in order: the sidebar is the tab bar without More, then More.
  assert.deepEqual(desktop,[...tabs.filter(id=>id!=='more'),...more],label+' the sidebar follows the iPhone order');
  assert.equal(tabs.includes('review')&&tabs.includes('chat'),false,label+' Chat and Review are never both tabs');
  if(chat&&reviewer)assert.equal(more[0],'chat',label+' Chat leads More');if(reviewer)assert.ok(tabs.includes('review'),label+' a reviewer has the Review tab');if(chat&&!reviewer)assert.ok(tabs.includes('chat'),label+' Chat tab');
  for(const id of ['dashboard','payments','referrers','expenses','upcoming','cash','management'])assert.equal(desktop.includes(id),businessWorkspace,label+' '+id);
  assert.equal(header.moreDestination('about',flags),true);assert.equal(header.moreDestination('notifications',flags),true);assert.equal(header.moreDestination('collection',flags),false);
 }
});

test('R228 B3 visibleRoutes desktop: the exact sidebar order for every chat and reviewer combination, with and without the business workspace',()=>{
 const ids=flags=>header.visibleRoutes('desktop',flags).map(route=>route.id);
 const rest=['payments','referrers','expenses','upcoming','cash','management'];
 const expected={
  'false,false':['dashboard','collection','borrowers',...rest],
  'true,false':['dashboard','collection','borrowers','chat',...rest],
  'false,true':['dashboard','collection','borrowers','review',...rest],
  'true,true':['dashboard','collection','borrowers','review','chat',...rest]};
 for(const chat of [false,true])for(const reviewer of [false,true]){
  const order=expected[chat+','+reviewer];
  assert.deepEqual(ids({businessWorkspace:true,chat,reviewer}),order,JSON.stringify({chat,reviewer}));
  assert.deepEqual(ids({businessWorkspace:false,chat,reviewer}),order.filter(id=>!['dashboard',...rest].includes(id)),JSON.stringify({business:false,chat,reviewer}));
 }
});

test('R225 B10a navigationLayout: Cash, Partners and Others groups stand where Cash stood; empty groups are hidden; ids and titles',()=>{
 const flags={businessWorkspace:true,chat:true,reviewer:true};
 const shape=(location,sections,over={})=>header.navigationLayout(header.visibleRoutes(location,{...flags,...over}),sections).map(item=>item.kind==='route'?item.route.id:item.group.id+'['+item.group.entries.map(entry=>entry.kind==='route'?entry.route.id:entry.section.id).join(',')+']');
 const full=['cash[cash,cash-accounts,cash-position]','partners[partners,settlements,contributions]','others[assessments,analytics]'];
 assert.deepEqual(shape('more',true),['chat','payments','referrers','expenses','upcoming',...full]);
 // R228 B3: the sidebar follows the iPhone order: the tabs (Review for a reviewer), then More (Chat first, then the rest).
 assert.deepEqual(shape('desktop',true),['dashboard','collection','borrowers','review','chat','payments','referrers','expenses','upcoming',...full]);
 // More without command access (or before the workspace is ready): only the Cash page is left, so only the Cash group shows.
 assert.deepEqual(shape('more',false),['chat','payments','referrers','expenses','upcoming','cash[cash]']);
 // No business workspace: neither Cash nor Management is allowed, so no group shows.
 assert.deepEqual(shape('more',true,{businessWorkspace:false}),['chat']);assert.deepEqual(shape('desktop',true,{businessWorkspace:false}),['collection','borrowers','review','chat']);
 // R228 B3 (Echo UX-R228-B3-01): the sidebar's Accounts to Confirm row stands where More has it, after Upcoming Charges and
 // before the Cash group, reviewer or not; without the business workspace it ends the routes.
 const around=over=>{const items=header.navigationLayout(header.visibleRoutes('desktop',{...flags,...over}),true),index=header.accountsToConfirmAfter(items),next=items[index+1];return [items[index]?.route.id??null,next?(next.kind==='group'?next.group.id:next.route.id):null]};
 for(const reviewer of [true,false])for(const chat of [true,false]){
  assert.deepEqual(around({reviewer,chat}),['upcoming','cash'],JSON.stringify({reviewer,chat}));
  assert.deepEqual(around({reviewer,chat,businessWorkspace:false}),[header.visibleRoutes('desktop',{reviewer,chat,businessWorkspace:false}).at(-1).id,null]);
 }
 assert.equal(header.accountsToConfirmAfter([]),-1);
 // Every section of the B9 Management group is in exactly one group, with the same id.
 const ids=header.navigationGroups.flatMap(group=>group.items).filter(id=>id!=='cash');
 assert.deepEqual([...ids].sort(),header.managementViews.map(item=>item.id).sort());
 assert.equal(header.navigationGroupOf('cash','partners'),'cash');assert.equal(header.navigationGroupOf('management','cash-position'),'cash');
 assert.equal(header.navigationGroupOf('management','settlements'),'partners');assert.equal(header.navigationGroupOf('management','analytics'),'others');
 assert.equal(header.navigationGroupOf('expenses','analytics'),null);assert.equal(header.navigationGroupOf('management','cash-holders'),null);
 const en=(a)=>a,th=(_,b)=>b;
 assert.equal(header.liveTitle('cash','cash-accounts',en),'Cash Dashboard');assert.equal(header.liveTitle('cash','cash-accounts',th),'ภาพรวมเงินสด');
 assert.equal(header.liveTitle('management','cash-position',en),'Cash Movement');assert.equal(header.liveTitle('management','cash-position',th),'การเคลื่อนไหวเงินสด');
 assert.deepEqual(header.navigationGroups.map(group=>[group.en,group.th]),[['Cash','เงินสด'],['Partners','หุ้นส่วน'],['Others','อื่น ๆ']]);
});

test('R202 reviewer check: only the marked list answer opens the page; 403 and 404 remove it; no answer decides nothing',()=>{
 assert.deepEqual(review.reviewListResult(200,{ok:true,reviewer:true,items:[item(),{id:'x'}]}),{reviewer:true,items:[item()]});
 assert.deepEqual(review.reviewListResult(200,{ok:true,reviewer:true,items:[]}),{reviewer:true,items:[]});
 for(const status of [403,404])assert.deepEqual(review.reviewListResult(status,{ok:false,code:'x'}),{reviewer:false});
 // A generic answer of another route or a test double (no reviewer mark) never makes a reviewer.
 for(const [status,body] of [[200,{ok:true,items:[],nextCursor:null}],[200,{item:{language:'English'}}],[200,null],[401,null],[500,{ok:false}],[503,{ok:false,code:'command_unavailable'}]])assert.equal(review.reviewListResult(status,body),null);
});

test('R202 count: open requests plus held slips, "9+" above nine, hidden at zero, and the accessible name',()=>{
 const open=n=>Array.from({length:n},(_,i)=>item({id:String(i).padStart(64,'0'),kind:i%2?'hold':'approve'}));
 assert.equal(review.todoCount([...open(4),item({state:'closed',closedAt:'2026-12-03T03:00:00Z'})]),4);
 assert.deepEqual([0,1,9,10,23].map(review.countBadge),['','1','9','9+','9+']);
 assert.equal(review.navLabel(4,false),'Review, 4 to do');assert.equal(review.navLabel(4,true),'ตรวจสลิป รอ 4 รายการ');
 assert.equal(review.navLabel(12,false),'Review, 9+ to do');assert.equal(review.navLabel(0,false),'Review');assert.equal(review.navLabel(0,true),'ตรวจสลิป');
});

test('R202 lists: requests by time left, then held slips; Done is seven days by day, newest first; urgent under six hours',()=>{
 const soon=item({id:'1'.repeat(64),expiresAt:'2026-12-03T09:00:00Z'}),later=item({id:'2'.repeat(64),expiresAt:'2026-12-04T01:00:00Z'}),held=item({id:'receipt-held:9',kind:'hold',expiresAt:null,codes:['reject','designate']});
 const groups=review.todoGroups([later,held,soon,item({state:'closed'})]);
 assert.deepEqual(groups.needs.map(row=>row.id),[soon.id,later.id]);assert.deepEqual(groups.held.map(row=>row.id),[held.id]);
 assert.deepEqual(review.timeLeft(soon,NOW,false),{ms:7200000,urgent:true,text:'2 h 0 min left'});assert.equal(review.timeLeft(later,NOW,true).text,'เหลือ 18 ชม. 0 นาที');assert.equal(review.timeLeft(later,NOW,false).urgent,false);assert.equal(review.timeLeft(held,NOW,false),null);
 const closed=(id,closedAt)=>item({id:id.repeat(64),state:'closed',closedAt,result:{status:'POSTED',en:'',th:''}});
 const done=review.doneGroups([closed('a','2026-12-02T03:00:00Z'),closed('b','2026-12-03T05:00:00Z'),closed('c','2026-12-03T06:00:00Z'),closed('d','2026-11-25T06:00:00Z'),soon],NOW,ms=>new Date(ms).toISOString().slice(0,10));
 assert.deepEqual(done.map(group=>[group.day,group.items.map(row=>row.id[0])]),[['2026-12-03',['c','b']],['2026-12-02',['a']]]);
});

test('R202, R203 poll rule: every 2 s while the answer waits and the item is open; "Still waiting" after two minutes',()=>{
 assert.equal(review.POLL_MS,2000);assert.equal(review.STILL_WAITING_MS,120000);
 assert.equal(review.shouldPoll(item()),false);assert.equal(review.shouldPoll(null),false);
 assert.equal(review.shouldPoll(item({decision:waiting()})),true);
 assert.equal(review.shouldPoll(item({decision:waiting({state:'refused'})})),false);
 assert.equal(review.shouldPoll(item({state:'closed',decision:waiting({state:'accepted'}),result:{status:'POSTED'}})),false);
 // After the agent took the answer the recording that follows is awaited the same way.
 assert.equal(review.shouldPoll(item({state:'closed',decision:waiting({state:'accepted'}),result:{status:'POSTING'}})),true);
 const locked=item({decision:waiting()});
 assert.equal(review.canAnswer(locked),false);assert.equal(review.canAnswer(item()),true);assert.equal(review.canAnswer(item({decision:waiting({state:'refused'})})),true);assert.equal(review.canAnswer(item({answerable:false})),false);
 assert.equal(review.stillWaiting(locked,NOW+119000),false);assert.equal(review.stillWaiting(locked,NOW+120000),true);
 // R215: my own answer reads "You approved · time" and keeps that head when the wait is long.
 assert.equal(review.waitingLine(locked,false,'14:05',NOW),'You approved · 14:05. Recording now; the result appears here and on Instagram.');
 assert.equal(review.waitingLine(locked,false,'14:05',NOW+120000),'You approved · 14:05. Still waiting; nothing recorded yet.');assert.equal(review.waitingLine(locked,true,'14:05',NOW+120000),'คุณอนุมัติแล้ว · 14:05 ยังรออยู่ ยังไม่ได้บันทึกรายการ');
 const other=item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'}})});
 assert.equal(review.waitingLine(other,false,'14:05',NOW+120000),'Still waiting; nothing recorded yet.');assert.equal(review.waitingLine(other,true,'14:05',NOW+120000),'ยังรออยู่ ยังไม่ได้บันทึกรายการ');
 const kai=item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'},code:'reject'})});
 assert.equal(review.waitingLine(kai,false,'14:05',NOW),'Rejected by Kai 14:05. Being applied; the result appears here and on Instagram.');
 // Thai: a space after a name, none after คุณ.
 assert.equal(review.waitingLine(item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'}})}),true,'14:05',NOW),'Kai อนุมัติ 14:05 กำลังบันทึก ผลจะแสดงที่นี่และใน Instagram');
 assert.equal(review.waitingLine(locked,true,'14:05',NOW),'คุณอนุมัติแล้ว · 14:05 กำลังบันทึก ผลจะแสดงที่นี่และใน Instagram');
});

test('R215 mineState: what my own answer did, for open and closed items',()=>{
 const ME={partnerId:'P-1',name:'Mint'},KAI={partnerId:'P-2',name:'Kai'},closed=over=>item({state:'closed',closedAt:'2026-12-03T07:01:00Z',codes:[],answerable:false,result:{status:'POSTED'},...over});
 assert.equal(review.mineState(item()),'none');
 // Open: my answer with the agent (waiting, or taken and not closed yet); another reviewer's; a refused one.
 assert.equal(review.mineState(item({decision:waiting()})),'mine-waiting');assert.equal(review.mineState(item({decision:waiting({state:'accepted'})})),'mine-waiting');
 assert.equal(review.mineState(item({decision:waiting({mine:false,by:KAI})})),'other-waiting');
 assert.equal(review.mineState(item({decision:waiting({state:'refused'})})),'mine-unused');assert.equal(review.mineState(item({decision:waiting({state:'refused',mine:false,by:KAI})})),'none');
 // Closed: answered in the app by me and the agent names the same person, also while the result is "Recording now".
 assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted'})})),'mine-applied');
 assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted'}),result:{status:'POSTING'}})),'mine-applied');
 assert.equal(review.mineState(closed({kind:'hold',decided:{channel:'app'},decision:waiting({state:'accepted',code:'reject'}),result:{status:'CLEARED'}})),'mine-applied','a hold cleared in the app names the channel only');
 // Not mine: the agent names another person, another reviewer's slot, Instagram, automatic, expired.
 assert.equal(review.mineState(closed({decided:{...KAI,channel:'app'},decision:waiting({state:'accepted'})})),'none');
 assert.equal(review.mineState(closed({decided:{...KAI,channel:'app'},decision:waiting({state:'accepted',mine:false,by:KAI})})),'none');
 assert.equal(review.mineState(closed({decided:{...KAI,channel:'app'},decision:waiting({state:'accepted',mine:false,by:KAI}),result:{status:'POSTING'}})),'none','closed and still recording, another reviewer');
 assert.equal(review.mineState(closed({decided:{...ME,channel:'instagram'}})),'none','an answer I gave on Instagram is not recognised (R215)');
 assert.equal(review.mineState(closed({decided:{channel:'automatic'},result:{status:'EXPIRED'}})),'none');
 // Instagram decided while my app answer was refused: not used, never green.
 assert.equal(review.mineState(closed({decided:{...KAI,channel:'instagram'},decision:waiting({state:'refused'})})),'mine-unused');
 // Fix round C-M1: green needs the agent to name the app and the same person; a closed item it did not attribute is not mine.
 for(const status of ['EXPIRED','RESOLVED','POSTED'])for(const state of ['waiting','accepted'])assert.equal(review.mineState(closed({decided:null,decision:waiting({state}),result:{status}})),'none',status+' '+state+', decided null');
 assert.equal(review.mineState(closed({decided:{channel:'app'},decision:waiting({state:'accepted'})})),'none','a request closed in the app without a named person');
 assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted',by:null})})),'none');
 assert.equal(review.decidedBy(closed({decided:null,decision:waiting({state:'accepted'})})).mine,true,'decidedBy itself is unchanged (doneLine uses it)');
 // Fix round C-M2: no green while the result is not confirmed or my answer was not applied.
 // An allow-list, so a replaced request, no result and a status added later fail safe.
 for(const status of ['UNKNOWN','STALE','MANUAL_REQUIRED','EXPIRED','SUPERSEDED','SOMETHING_NEW',''])assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted'}),result:{status}})),'none',status);
 assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted'}),result:null})),'none','no result');
 for(const status of ['POSTED','APPROVED','POSTING','REJECTED','CLEARED','DESIGNATED','RESOLVED'])assert.equal(review.mineState(closed({decided:{...ME,channel:'app'},decision:waiting({state:'accepted'}),result:{status}})),'mine-applied',status);
 assert.deepEqual(review.NOT_USED,{en:'Your answer was not used.',th:'คำตอบของคุณไม่ถูกนำไปใช้'});
});

test('R215 mineWord and mineLine: the word of my answer by code and kind, English and Thai',()=>{
 const options={kind:'options',codes:['1','2','3','reject'],choices:[{code:'1',label:{en:'pay forward',th:'ชำระล่วงหน้า'}},{code:'3',label:{en:'recheck',th:'ตรวจใหม่'}}]};
 const word=(over,code)=>[false,true].map(thai=>review.mineWord(item({...over,decision:waiting({code})}),thai));
 assert.deepEqual(word({},'yes'),['approved','อนุมัติ']);assert.deepEqual(word({kind:'close'},'yes'),['approved','อนุมัติ']);
 assert.deepEqual(word({},'reject'),['rejected','ปฏิเสธ']);assert.deepEqual(word({kind:'hold'},'reject'),['cleared','ล้าง']);
 assert.deepEqual(word({kind:'hold'},'designate'),['named the borrower','ระบุผู้กู้']);
 assert.deepEqual(word(options,'3'),['asked for a recheck','ขอตรวจใหม่']);assert.deepEqual(word(options,'1'),['chose','เลือกวิธี']);assert.deepEqual(word(options,'reject'),['rejected','ปฏิเสธ']);
 assert.deepEqual(word({},'3'),['approved','อนุมัติ'],'3 is a recheck on an options item only');
 const mine=item({decision:waiting()});
 assert.equal(review.mineLine(mine,false,'14:05'),'You approved · 14:05');assert.equal(review.mineLine(mine,true,'14:05'),'คุณอนุมัติแล้ว · 14:05');assert.equal(review.mineLine(mine,false,''),'You approved');
 // R215-IMPL-01: every Thai "mine" text ends with แล้ว (pill, banner, two-minute line).
 const thaiLine=(over,code)=>review.mineLine(item({...over,decision:waiting({code})}),true,'');
 assert.deepEqual([thaiLine({},'yes'),thaiLine({},'reject'),thaiLine(options,'1'),thaiLine({kind:'hold'},'reject'),thaiLine({kind:'hold'},'designate'),thaiLine(options,'3')],['คุณอนุมัติแล้ว','คุณปฏิเสธแล้ว','คุณเลือกวิธีแล้ว','คุณล้างแล้ว','คุณระบุผู้กู้แล้ว','คุณขอตรวจใหม่แล้ว']);
 assert.equal(review.unknownNote(false),'Being checked; do not record it again.');assert.match(review.unknownNote(true),/อย่าบันทึกซ้ำ/);
});

test('R215 lists: my waiting answers leave the count and form the last To do group, oldest answer first; the list poll rule',()=>{
 const KAI={partnerId:'P-2',name:'Kai'},id=letter=>letter.repeat(64);
 const plain=item({id:id('1')}),held=item({id:'receipt-held:9',kind:'hold',expiresAt:null,codes:['reject','designate']});
 const mineLate=item({id:id('2'),decision:waiting({requestedAt:'2026-12-03T06:59:30Z'})}),mineEarly=item({id:id('3'),kind:'hold',expiresAt:null,decision:waiting({code:'reject',requestedAt:'2026-12-03T06:58:00Z'})});
 const others=item({id:id('4'),decision:waiting({mine:false,by:KAI})}),refused=item({id:id('5'),decision:waiting({state:'refused'})});
 const all=[mineLate,plain,held,mineEarly,others,refused,item({id:id('6'),state:'closed'})];
 // Only mine-waiting leaves the count: another reviewer's waiting answer and my refused one are still to do.
 assert.equal(review.todoCount(all),4);assert.equal(review.navLabel(review.todoCount(all),false),'Review, 4 to do');assert.equal(review.navLabel(review.todoCount([mineLate]),false),'Review');
 const groups=review.todoGroups(all);
 assert.deepEqual(groups.answered.map(row=>row.id),[mineEarly.id,mineLate.id]);
 assert.deepEqual(groups.needs.map(row=>row.id).sort(),[plain.id,others.id,refused.id].sort());assert.deepEqual(groups.held.map(row=>row.id),[held.id]);
 assert.deepEqual(review.todoGroups([plain,held]).answered,[]);
 // The list is read again every 5 s only while a row I answered under two minutes ago waits.
 assert.equal(review.LIST_POLL_MS,5000);
 // The two minutes run on this device's clock from when it first saw the row waiting (fix round C-L1), never against requestedAt.
 const T=1_000_000,seen=review.waitingSeen({},all,T);assert.deepEqual(seen,{[mineLate.id]:T,[mineEarly.id]:T});
 assert.equal(review.listPollDue(all,T,seen),true);assert.equal(review.listPollDue(all,T+119999,seen),true);assert.equal(review.listPollDue(all,T+120000,seen),false,'two minutes after the first sight');
 // A device clock far from the server's (requestedAt hours away either side) changes nothing.
 for(const requestedAt of ['2026-12-03T01:00:00Z','2026-12-03T23:00:00Z',null]){const skewed=[item({decision:waiting({requestedAt})})];assert.equal(review.listPollDue(skewed,T+5000,review.waitingSeen({},skewed,T)),true,String(requestedAt));assert.equal(review.listPollDue(skewed,T+120000,review.waitingSeen({},skewed,T)),false)}
 // An earlier sighting is kept, a new row starts now, a row no longer waiting is forgotten; a clock set back never polls.
 assert.deepEqual(review.waitingSeen({[mineLate.id]:T,gone:5},all,T+60000),{[mineLate.id]:T,[mineEarly.id]:T+60000});assert.deepEqual(review.waitingSeen(seen,[plain,others,refused],T),{});
 assert.equal(review.listPollDue(all,T-1,seen),false);assert.equal(review.listPollDue(all,T,{}),false,'not seen yet');
 assert.equal(review.listPollDue([plain,held,others,refused],T,seen),false,'none of mine waiting');assert.equal(review.listPollDue([],T,seen),false);
});

test('R202 late answer: a 409 is a state of the item with a banner, never an error',()=>{
 const closed=item({state:'closed',closedAt:'2026-12-03T07:10:00Z',codes:[],answerable:false,decided:{partnerId:'P-2',name:'Kai',channel:'instagram'},result:{status:'APPROVED',en:'Approved. Recording now.',th:'อนุมัติแล้ว กำลังบันทึกรายการ'}});
 const late=review.answerOutcome(409,{ok:false,code:'already_decided',decidedBy:{partnerId:'P-2',name:'Kai'},channel:'instagram',item:closed});
 assert.deepEqual(late,{kind:'late',reason:'answered',item:closed,decidedBy:{partnerId:'P-2',name:'Kai'},channel:'instagram'});
 assert.equal(review.lateBanner(late,false,'14:10'),'Already answered on Instagram by Kai: approved 14:10');
 assert.equal(review.lateBanner(late,true,'14:10'),'ตอบแล้วทาง Instagram โดย Kai: อนุมัติ 14:10');
 const inApp=review.answerOutcome(409,{ok:false,code:'already_decided',decidedBy:{partnerId:'P-2',name:'Kai'},channel:'app',item:item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'},code:'reject'})})});
 assert.equal(review.lateBanner(inApp,false,'14:10'),'Already answered in the app by Kai: rejected 14:10');
 const expired=review.answerOutcome(409,{ok:false,code:'expired',item:closed});assert.equal(expired.kind,'late');assert.equal(expired.reason,'expired');
 assert.equal(review.lateBanner(expired,false),'Time ran out; nothing recorded. Record it in Receive Payment if needed.');assert.equal(review.lateBanner(expired,true),'หมดเวลา ยังไม่ได้บันทึกรายการ หากจำเป็นให้บันทึกในรับชำระ');
 assert.equal(review.answerOutcome(409,{ok:false,code:'answers_off',item:closed}).reason,'answers_off');
 // The other answers of the route.
 assert.deepEqual(review.answerOutcome(200,{ok:true,requestId:'r',status:'waiting',item:item({decision:waiting()})}).kind,'sent');
 assert.deepEqual(review.answerOutcome(409,{ok:false,code:'command_busy'}),{kind:'busy'});
 for(const code of ['code_not_offered','designation_closed','borrower_not_eligible'])assert.deepEqual(review.answerOutcome(422,{ok:false,code,item:item()}),{kind:'refused',code,item:item()});
 assert.deepEqual(review.answerOutcome(403,{ok:false,code:'access_denied'}),{kind:'denied'});assert.deepEqual(review.answerOutcome(404,{ok:false,code:'not_found'}),{kind:'gone'});
 for(const status of [400,413])assert.deepEqual(review.answerOutcome(status,{ok:false}),{kind:'invalid'});
 for(const [status,body] of [[503,{ok:false,code:'command_outcome_unknown'}],[503,{ok:false,code:'command_unavailable'}],[500,null],[502,null]])assert.deepEqual(review.answerOutcome(status,body),{kind:'unknown'});
});

test('R202 retry: an answer keeps its request id, so Check again sends the identical request',async()=>{
 const answer=review.createAnswer('receipt-held:42','designate','3f0e8f8e-8a0e-4d6f-9a53-0d2b0c8f7a11','B-7');
 assert.equal(Object.isFrozen(answer),true);assert.throws(()=>{answer.requestId='other'},TypeError);
 const sent=[],answers=[[503,{ok:false,code:'command_outcome_unknown'}],[200,{ok:true,requestId:answer.requestId,status:'waiting',item:item({id:'receipt-held:42',kind:'hold',decision:waiting({code:'designate'})})}]];
 const send=async()=>{const request=review.answerRequest(answer);sent.push(request);const [status,body]=answers[sent.length-1];return review.answerOutcome(status,body)};
 assert.equal((await send()).kind,'unknown');assert.equal((await send()).kind,'sent');
 assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0].path,'/api/review-items/receipt-held%3A42/decision');
 assert.deepEqual(JSON.parse(sent[0].body),{requestId:'3f0e8f8e-8a0e-4d6f-9a53-0d2b0c8f7a11',code:'designate',borrowerId:'B-7'});
 // A borrower rides only with designate; every body stays under the route's 1,024 bytes.
 assert.deepEqual(JSON.parse(review.answerRequest(review.createAnswer('a'.repeat(64),'yes','3f0e8f8e-8a0e-4d6f-9a53-0d2b0c8f7a11','B-7')).body),{requestId:'3f0e8f8e-8a0e-4d6f-9a53-0d2b0c8f7a11',code:'yes'});
 assert.ok(sent[0].body.length<1024);
});

test('R202 Done rows: a word and an icon per result; the line names the person and the channel; a hold cleared in the app names the slot',()=>{
 const closed=(over)=>item({state:'closed',closedAt:'2026-12-03T06:20:00Z',codes:[],answerable:false,...over});
 const mine=closed({decision:waiting({state:'accepted',completedAt:'2026-12-03T06:20:00Z'}),decided:{partnerId:'P-1',name:'Mint',channel:'app'},result:{status:'POSTED'}});
 assert.equal(review.resultWord(mine).en,'Recorded');assert.equal(review.doneLine(mine,false,'13:20'),'You (in the app) approved · 13:20');assert.equal(review.doneLine(mine,true,'13:20'),'คุณ (ในแอป) อนุมัติ · 13:20');
 assert.equal(review.resultWord(closed({kind:'close',result:{status:'POSTED'}})).en,'Loan closed');
 assert.equal(review.doneLine(closed({decided:{partnerId:'P-2',name:'Kai',channel:'instagram'},result:{status:'REJECTED'}}),false,'09:30'),'Kai (Instagram) rejected · 09:30');
 // The agent's payload carries only the channel for a hold cleared in the app: decision.by names the actor.
 const cleared=closed({kind:'hold',decided:{channel:'app'},decision:waiting({state:'accepted',code:'reject',mine:false,by:{partnerId:'P-2',name:'Kai'}}),result:{status:'CLEARED'}});
 assert.equal(review.doneLine(cleared,false,'09:30'),'Kai (in the app) cleared · 09:30');assert.equal(review.resultWord(cleared).en,'Cleared');
 assert.equal(review.doneLine({...cleared,decision:{...cleared.decision,mine:true}},false,'09:30'),'You (in the app) cleared · 09:30');
 assert.equal(review.doneLine(closed({decided:{channel:'automatic'},result:{status:'EXPIRED'}}),false,'09:00'),'No answer in 24 hours. Nothing recorded.');
 const unknown=closed({decided:{partnerId:'P-2',name:'Kai',channel:'app'},result:{status:'UNKNOWN'}});
 assert.equal(review.resultWord(unknown).icon,'warning');assert.match(review.doneLine(unknown,false,'09:48'),/do not record it again/);assert.match(review.doneLine(unknown,true,'09:48'),/อย่าบันทึกซ้ำ/);
 const words=['POSTED','REJECTED','EXPIRED','UNKNOWN','STALE','MANUAL_REQUIRED','APPROVED','POSTING','SUPERSEDED','CLEARED','DESIGNATED','RESOLVED','OTHER'].map(status=>review.resultWord(closed({result:{status}})));
 for(const word of words){assert.ok(word.en&&word.th&&word.icon&&word.tone)}
 assert.deepEqual(words.slice(4,6).map(word=>word.en),['Record it yourself','Record it yourself']);
});

test('R202 options: Recheck and Reject are not cards, and only offered codes are',()=>{
 const options=item({kind:'options',codes:['1','2','3','reject'],approvalAction:null,choices:[{code:'1',label:{en:'Pay forward',th:'ชำระล่วงหน้า'}},{code:'2',label:{en:'Reduce principal',th:'ลดเงินต้น'}},{code:'3',label:{en:'Recheck',th:'ตรวจใหม่'}},{code:'4',label:{en:'Close',th:'ปิด'}},{code:'reject',label:{en:'Reject',th:'ปฏิเสธ'}}]});
 assert.deepEqual(review.optionChoices(options).map(choice=>choice.code),['1','2']);
 assert.equal(review.offers(options,'3'),true);assert.equal(review.offers(options,'4'),false);assert.equal(review.offers({...options,answerable:false},'1'),false);
 assert.deepEqual(Object.keys(review.PILL).sort(),['approve','close','hold','manual','options']);assert.deepEqual(review.PILL.manual,{en:'Record in app',th:'บันทึกเองในแอป'});
 assert.equal(review.resultWord(item({state:'closed',result:{status:'SUPERSEDED'}})).th,'แทนที่ด้วยคำขอที่อัปเดต');
});
