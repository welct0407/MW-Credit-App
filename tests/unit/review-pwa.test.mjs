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

test('R202 visibleRoutes: five phone buttons for a reviewer, four otherwise; Review is last and never in the drawer',()=>{
 const ids=(location,flags)=>header.visibleRoutes(location,{businessWorkspace:true,chat:true,reviewer:false,...flags}).map(route=>route.id);
 assert.deepEqual(ids('mobile-bottom',{reviewer:true}),['dashboard','collection','borrowers','chat','review']);
 assert.deepEqual(ids('mobile-bottom',{}),['dashboard','collection','borrowers','chat']);
 assert.equal(ids('drawer',{reviewer:true}).includes('review'),false);assert.deepEqual(ids('drawer',{reviewer:true}),ids('drawer',{}));
 assert.equal(ids('desktop',{reviewer:true}).at(-1),'review');assert.equal(ids('desktop',{}).includes('review'),false);
 // The filter the shell held inline is unchanged: business pages need the business workspace, Chat a chat origin.
 assert.deepEqual(ids('mobile-bottom',{businessWorkspace:false,chat:false}),['collection','borrowers']);
 assert.deepEqual(ids('desktop',{businessWorkspace:false,chat:false,reviewer:true}),['collection','borrowers','review']);
 const route=header.workspaceViews.at(-1);assert.deepEqual(route,{id:'review',en:'Review',th:'ตรวจสลิป',icon:'review',frequent:true});
 assert.equal(header.liveTitle('review','cash-accounts',(en)=>en),'Review');assert.equal(header.liveTitle('review','cash-accounts',(_,th)=>th),'ตรวจสลิป');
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
 assert.equal(review.waitingLine(locked,false,'14:05',NOW),'Approved by you 14:05. Recording now; the result appears here and on Instagram.');
 assert.equal(review.waitingLine(locked,false,'14:05',NOW+120000),'Still waiting; nothing recorded yet.');assert.equal(review.waitingLine(locked,true,'14:05',NOW+120000),'ยังรออยู่ ยังไม่ได้บันทึกรายการ');
 const kai=item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'},code:'reject'})});
 assert.equal(review.waitingLine(kai,false,'14:05',NOW),'Rejected by Kai 14:05. Being applied; the result appears here and on Instagram.');
 // Thai: a space after a name, none after คุณ.
 assert.equal(review.waitingLine(item({decision:waiting({mine:false,by:{partnerId:'P-2',name:'Kai'}})}),true,'14:05',NOW),'Kai อนุมัติ 14:05 กำลังบันทึก ผลจะแสดงที่นี่และใน Instagram');
 assert.equal(review.waitingLine(locked,true,'14:05',NOW),'คุณอนุมัติ 14:05 กำลังบันทึก ผลจะแสดงที่นี่และใน Instagram');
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
 assert.equal(review.lateBanner(expired,false),'Time ran out; nothing recorded. Record it in Receive payment if needed.');assert.equal(review.lateBanner(expired,true),'หมดเวลา ยังไม่ได้บันทึกรายการ หากจำเป็นให้บันทึกในรับชำระ');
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
