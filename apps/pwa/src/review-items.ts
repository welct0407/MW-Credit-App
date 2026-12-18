// R202 Review page: the pure rules of the reviewer's list (types, the reviewer check, counts, ordering, the poll rule, the
// answer request and the mapping of its answers). No imports: the unit test (tests/unit/review-pwa.test.mjs) loads this file alone.
export type Bilingual={en:string;th:string};
export type ReviewKind='approve'|'options'|'close'|'manual'|'hold';
export type ReviewActor={partnerId?:string;name?:string;channel?:'instagram'|'app'|'automatic'};
export type ReviewDecision={state:'none'|'waiting'|'accepted'|'refused';code:string|null;outcome?:unknown;requestedAt:string|null;completedAt:string|null;by:{partnerId:string;name:string}|null;mine:boolean};
export type ReviewFacts={borrowerId?:string|null;borrowerName?:Bilingual|null;amount?:string|null;remainder?:string|null;dueFirst?:Bilingual|null;transferAt?:string;account?:string;bankReference?:string;reason?:string;candidateIds?:string[];lines?:{en:string[];th:string[]};warnLines?:{en:string[];th:string[]}};
export type ReviewItem={id:string;kind:ReviewKind;state:'open'|'closed';createdAt:string;expiresAt:string|null;closedAt:string|null;updatedAt?:string;hasImage:boolean;decision:ReviewDecision;
 answerable:boolean;codes:string[];designationOpen:boolean;notice:Bilingual;decided:ReviewActor|null;result:{status:string;en?:string;th?:string}|null;facts:ReviewFacts;
 approvalAction:Bilingual|null;choices:{code:string;label:Bilingual;short?:Bilingual}[];notes:{en:string[];th:string[]};flags:{unidentified?:boolean;namedByReviewer?:boolean;updated?:boolean}};

export const REVIEW_PATH='/api/review-items';
export const POLL_MS=2000,LIST_POLL_MS=5000,STILL_WAITING_MS=120000,URGENT_MS=6*3600000,DONE_DAYS=7;
const KINDS=['approve','options','close','manual','hold'];
export const isReviewItem=(value:any):value is ReviewItem=>!!value&&typeof value==='object'&&typeof value.id==='string'&&KINDS.includes(value.kind)&&(value.state==='open'||value.state==='closed')&&!!value.decision&&typeof value.decision==='object'&&Array.isArray(value.codes);
export const itemPath=(id:string)=>REVIEW_PATH+'/'+encodeURIComponent(id);

/** The reviewer check, from the list read: a reviewer gets `{ok:true,reviewer:true,items}`; 403 (not a reviewer) and 404 (the
 * service switch is off) mean no Review page; anything else (offline, 5xx, a body of another shape) decides nothing. */
export function reviewListResult(status:number,data:any):{reviewer:true;items:ReviewItem[]}|{reviewer:false}|null{
 if(status===403||status===404)return {reviewer:false};
 if(status===200&&data?.ok===true&&data.reviewer===true&&Array.isArray(data.items))return {reviewer:true,items:data.items.filter(isReviewItem)};
 return null;
}
/** The number on the Review button: requests waiting plus held slips, without the ones this user already answered (R215:
 * mine-waiting; the answer is with the agent, nothing is left to do here). */
export const todoCount=(items:readonly ReviewItem[])=>items.filter(item=>item.state==='open'&&mineState(item)!=='mine-waiting').length;
/** Up to 9, then "9+"; nothing at zero. */
export const countBadge=(count:number)=>count>9?'9+':count>0?String(count):'';
/** RV-NAV-03: the button's accessible name. */
export const navLabel=(count:number,thai:boolean)=>count>0?(thai?'ตรวจสลิป รอ '+countBadge(count)+' รายการ':'Review, '+countBadge(count)+' to do'):thai?'ตรวจสลิป':'Review';

const time=(value:string|null|undefined)=>{const ms=value?Date.parse(value):Number.NaN;return Number.isFinite(ms)?ms:null};
/** To do: requests by time left (soonest first), then the held slips, oldest first, then (R215) the ones this user answered
 * and the agent is still applying, oldest answer first. */
export function todoGroups(items:readonly ReviewItem[]){
 const all=items.filter(item=>item.state==='open'),answered=all.filter(item=>mineState(item)==='mine-waiting'),open=all.filter(item=>!answered.includes(item));
 return {answered:answered.sort((a,b)=>(time(a.decision.requestedAt)??0)-(time(b.decision.requestedAt)??0)||a.id.localeCompare(b.id)),needs:open.filter(item=>item.kind!=='hold').sort((a,b)=>(time(a.expiresAt)??Infinity)-(time(b.expiresAt)??Infinity)||a.id.localeCompare(b.id)),
  held:open.filter(item=>item.kind==='hold').sort((a,b)=>(time(a.createdAt)??0)-(time(b.createdAt)??0)||a.id.localeCompare(b.id))};
}
const localDay=(ms:number)=>{const date=new Date(ms);return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0')};
/** Done: the items closed in the last seven days, grouped by the device's day, newest first. */
export function doneGroups(items:readonly ReviewItem[],now:number,dayOf:(ms:number)=>string=localDay){
 const rows=items.filter(item=>item.state==='closed').map(item=>({item,at:time(item.closedAt)??time(item.updatedAt)??time(item.createdAt)??0})).filter(row=>now-row.at<=DONE_DAYS*86400000).sort((a,b)=>b.at-a.at||a.item.id.localeCompare(b.item.id));
 const groups:{day:string;items:ReviewItem[]}[]=[];
 for(const row of rows){const day=dayOf(row.at),last=groups[groups.length-1];if(last?.day===day)last.items.push(row.item);else groups.push({day,items:[row.item]})}
 return groups;
}
/** Time left of the request's 24 hours; urgent under six hours. Null for an item without a deadline (a held slip). */
export function timeLeft(item:Pick<ReviewItem,'expiresAt'>,now:number,thai:boolean){
 const end=time(item.expiresAt);if(end===null)return null;
 const ms=Math.max(0,end-now),minutes=Math.floor(ms/60000),hours=Math.floor(minutes/60),rest=minutes%60;
 const text=hours>0?(thai?'เหลือ '+hours+' ชม. '+rest+' นาที':hours+' h '+rest+' min left'):thai?'เหลือ '+rest+' นาที':rest+' min left';
 return {ms,urgent:ms<URGENT_MS,text};
}

const SETTLING=['APPROVED','POSTING'];
/** An answer was taken and its result is still to come: the item is locked. */
export const awaitingResult=(item:ReviewItem)=>item.state==='open'?item.decision.state==='waiting'||item.decision.state==='accepted':SETTLING.includes(item.result?.status??'');
/** The poll rule: the detail is read again every POLL_MS while the answer waits for the agent and the item is open (and, after
 * the agent took it, until the recording that follows has a result). */
export const shouldPoll=(item:ReviewItem|null|undefined)=>!!item&&awaitingResult(item);
/** R215 (MINE): what the signed-in reviewer's own answer did to an item; the one place this rule lives.
 * mine-waiting: I answered and the agent has not closed it yet. mine-applied: closed, answered in the app by me and the agent
 * names the same person. mine-unused: my answer was refused (another answer counted, or the request changed).
 * other-waiting: another reviewer's answer is with the agent. none: anything else. */
export type MineState='mine-waiting'|'mine-applied'|'mine-unused'|'other-waiting'|'none';
export function mineState(item:ReviewItem):MineState{
 const open=item.state==='open',slot=item.decision;
 if(slot.mine===true&&slot.state==='refused')return 'mine-unused';
 if(open&&awaitingResult(item))return slot.mine===true?'mine-waiting':'other-waiting';
 // Closed: green only when the agent says the answer counted was mine. It names the app and the same person as my slot (a
 // hold cleared in the app names the channel only; the slot names the person), and the result is one of the APPLIED ones below (an allow-list,
 // so not confirmed, record it yourself, expired, replaced, no result or a status added later stay without green).
 const decided=item.decided,agentNamesMe=decided?.channel==='app'&&slot.mine===true&&!!slot.by&&(decided.partnerId?decided.partnerId===slot.by.partnerId:item.kind==='hold');
 if(!open&&agentNamesMe&&(slot.state==='waiting'||slot.state==='accepted')&&APPLIED.includes(item.result?.status??''))return 'mine-applied';
 return 'none';
}
/** The results that show my answer was applied (or is being recorded). Any other status, none, or one added later: no green. */
const APPLIED=['POSTED','APPROVED','POSTING','REJECTED','CLEARED','DESIGNATED','RESOLVED'];
/** R215: the list is read again every LIST_POLL_MS while it shows a row this user answered and this device first saw waiting
 * under two minutes ago, so the row leaves "being applied" soon after the agent finished (otherwise up to 30 seconds). The
 * two minutes run on the device's own clock from that first sight (`seen`, kept by waitingSeen), never against the server's
 * requestedAt: a device clock that is wrong changes nothing. */
export const listPollDue=(items:readonly ReviewItem[],now:number,seen:Readonly<Record<string,number>>)=>items.some(item=>{const first=seen[item.id];return mineState(item)==='mine-waiting'&&first!==undefined&&now-first>=0&&now-first<STILL_WAITING_MS});
/** When this device first saw each of my waiting rows: earlier sightings are kept, new rows get `now`, rows no longer waiting go. */
export function waitingSeen(previous:Readonly<Record<string,number>>,items:readonly ReviewItem[],now:number):Record<string,number>{
 const next:Record<string,number>={};for(const item of items)if(mineState(item)==='mine-waiting')next[item.id]=previous[item.id]??now;return next;
}
/** "Still waiting" replaces the first line two minutes after the answer. */
export const stillWaiting=(item:ReviewItem,now:number)=>{const asked=time(item.decision.requestedAt);return awaitingResult(item)&&asked!==null&&now-asked>=STILL_WAITING_MS};
/** The reviewer may answer: the item is open, the agent takes answers, and no answer holds the slot (a refused one freed it). */
export const canAnswer=(item:ReviewItem)=>item.state==='open'&&item.answerable&&(item.decision.state==='none'||item.decision.state==='refused');
export const RECHECK_CODE='3';
export const offers=(item:ReviewItem,code:string)=>canAnswer(item)&&item.codes.includes(code);
/** The option cards: every offered choice but Recheck (below the divider) and Reject (in the bar). */
export const optionChoices=(item:ReviewItem)=>item.choices.filter(choice=>choice.code!=='reject'&&choice.code!==RECHECK_CODE&&item.codes.includes(choice.code));

/** One answer: its request id is fixed when the reviewer confirms and never changes, whatever is sent again. */
export type ReviewAnswer={itemId:string;requestId:string;code:string;borrowerId?:string};
export const createAnswer=(itemId:string,code:string,requestId:string,borrowerId?:string):ReviewAnswer=>Object.freeze({itemId,requestId,code,...(code==='designate'&&borrowerId?{borrowerId}:{})});
export const answerRequest=(answer:ReviewAnswer)=>({path:itemPath(answer.itemId)+'/decision',body:JSON.stringify({requestId:answer.requestId,code:answer.code,...(answer.borrowerId?{borrowerId:answer.borrowerId}:{})})});

export type AnswerOutcome=
 |{kind:'sent';item:ReviewItem|null;status:string}
 |{kind:'late';reason:'answered'|'expired'|'answers_off';item:ReviewItem|null;decidedBy:{partnerId?:string;name?:string}|null;channel:string|null}
 |{kind:'refused';code:string;item:ReviewItem|null}
 |{kind:'busy'}|{kind:'unknown'}|{kind:'denied'}|{kind:'gone'}|{kind:'invalid'};
/** The answer of POST …/decision. A late tap (409) is a state of the item, never an error; 409 command_busy applied nothing;
 * an answer that never arrived or a 5xx leaves the result unknown, and the same request is checked again. */
export function answerOutcome(status:number,data:any):AnswerOutcome{
 const item=isReviewItem(data?.item)?data.item:null;
 if(status===200&&data?.ok===true)return {kind:'sent',item,status:typeof data.status==='string'?data.status:'waiting'};
 if(status===409&&data?.code==='already_decided')return {kind:'late',reason:'answered',item,decidedBy:data.decidedBy&&typeof data.decidedBy==='object'?data.decidedBy:null,channel:typeof data.channel==='string'?data.channel:null};
 if(status===409&&(data?.code==='expired'||data?.code==='answers_off'))return {kind:'late',reason:data.code,item,decidedBy:null,channel:null};
 if(status===409&&data?.code==='command_busy')return {kind:'busy'};
 if(status===422&&typeof data?.code==='string')return {kind:'refused',code:data.code,item};
 if(status===403)return {kind:'denied'};
 if(status===404)return {kind:'gone'};
 if(status===400||status===413)return {kind:'invalid'};
 return {kind:'unknown'};
}

export const PILL:Record<ReviewKind,Bilingual>={approve:{en:'Approve',th:'รออนุมัติ'},manual:{en:'Record in app',th:'บันทึกเองในแอป'},options:{en:'Choose',th:'รอเลือกวิธี'},close:{en:'Close loan',th:'รออนุมัติปิดสินเชื่อ'},hold:{en:'Held',th:'พักไว้'}};
export type ResultTone='good'|'bad'|'warn'|'muted';
/** The Done word of a closed item, with an icon name and a tone (never colour alone). */
export function resultWord(item:ReviewItem):Bilingual&{tone:ResultTone;icon:string;key:string}{
 const status=item.result?.status??'';
 switch(status){
  case 'POSTED':return item.kind==='close'?{key:'closed',en:'Loan closed',th:'ปิดสินเชื่อแล้ว',tone:'good',icon:'confirm'}:{key:'recorded',en:'Recorded',th:'บันทึกแล้ว',tone:'good',icon:'confirm'};
  case 'REJECTED':return {key:'rejected',en:'Rejected',th:'ปฏิเสธแล้ว',tone:'bad',icon:'cancel'};
  case 'EXPIRED':return {key:'expired',en:'Expired',th:'หมดเวลา',tone:'muted',icon:'clock'};
  case 'UNKNOWN':return {key:'unknown',en:'Not confirmed',th:'ไม่ยืนยันผล',tone:'warn',icon:'warning'};
  case 'STALE':case 'MANUAL_REQUIRED':return {key:'manual',en:'Record it yourself',th:'บันทึกเอง',tone:'warn',icon:'edit'};
  case 'APPROVED':case 'POSTING':return {key:'recording',en:'Recording now',th:'กำลังบันทึก',tone:'muted',icon:'clock'};
  case 'SUPERSEDED':return {key:'replaced',en:'Replaced by an updated request',th:'แทนที่ด้วยคำขอที่อัปเดต',tone:'muted',icon:'refresh'};
  case 'CLEARED':return {key:'cleared',en:'Cleared',th:'ล้างแล้ว',tone:'bad',icon:'cancel'};
  case 'DESIGNATED':return {key:'named',en:'Borrower named',th:'ระบุผู้กู้แล้ว',tone:'good',icon:'confirm'};
  case 'RESOLVED':return {key:'resolved',en:'Resolved',th:'จัดการแล้ว',tone:'good',icon:'confirm'};
  default:return {key:'closed-other',en:'Closed',th:'ปิดแล้ว',tone:'muted',icon:'details'};
 }
}
/** Who answered and where. The agent's payload names the person except for a hold cleared in the app (channel only): the
 * decision slot names that one. */
export function decidedBy(item:ReviewItem):{name:string|null;channel:'instagram'|'app'|'automatic'|null;mine:boolean}{
 const channel=item.decided?.channel??(item.decision.state!=='none'&&item.decision.by?'app':null);
 const name=item.decided?.name??(channel==='app'?item.decision.by?.name:null)??null;
 const mine=channel==='app'&&item.decision.mine===true&&(!item.decided?.partnerId||!item.decision.by||item.decided.partnerId===item.decision.by.partnerId);
 return {name,channel,mine};
}
const choiceLabel=(item:ReviewItem,code:string|null,thai:boolean)=>{const choice=item.choices.find(row=>row.code===code);return choice?(thai?choice.label.th:choice.label.en):null};
/** The verb of an answer: rejected, cleared, an option's label, or approved. */
export function answerVerb(item:ReviewItem,thai:boolean,code:string|null=item.decision.state==='none'?null:item.decision.code){
 const status=item.result?.status??'';
 if(code==='reject'||(!code&&(status==='REJECTED'||status==='CLEARED')))return item.kind==='hold'?(thai?'ล้าง':'cleared'):thai?'ปฏิเสธ':'rejected';
 if(code==='designate'||(!code&&status==='DESIGNATED'))return thai?'ระบุผู้กู้':'named the borrower';
 if(code===RECHECK_CODE&&item.kind==='options')return thai?'ขอตรวจใหม่':'asked for a recheck';
 if(code&&item.kind==='options'){const label=choiceLabel(item,code,thai);if(label)return (thai?'เลือก: ':'chose: ')+label}
 return thai?'อนุมัติ':'approved';
}
/** R215: the word of this user's own answer, from the code they sent: "approved" in "You approved · 14:05". */
export function mineWord(item:ReviewItem,thai:boolean){
 const code=item.decision.code;
 if(code==='reject')return item.kind==='hold'?(thai?'ล้าง':'cleared'):thai?'ปฏิเสธ':'rejected';
 if(code==='designate')return thai?'ระบุผู้กู้':'named the borrower';
 if(item.kind==='options'&&code===RECHECK_CODE)return thai?'ขอตรวจใหม่':'asked for a recheck';
 if(item.kind==='options'&&code)return thai?'เลือกวิธี':'chose';
 return thai?'อนุมัติ':'approved';
}
/** R215 (MINE-02, MINE-03): "You approved · 14:05"; the time is the tap (decision.requestedAt), given already formatted. */
export const mineLine=(item:ReviewItem,thai:boolean,at:string)=>(thai?'คุณ'+mineWord(item,thai)+'แล้ว':'You '+mineWord(item,thai))+(at?' · '+at:'');
export const NOT_USED:Bilingual={en:'Your answer was not used.',th:'คำตอบของคุณไม่ถูกนำไปใช้'};
/** RV-DONE-02: an unconfirmed recording is never recorded again by hand. */
export const unknownNote=(thai:boolean)=>thai?'กำลังตรวจสอบ อย่าบันทึกซ้ำ':'Being checked; do not record it again.';
/** RV-DONE-01: the second line of a Done row, "You (in the app) approved · 13:20". */
export function doneLine(item:ReviewItem,thai:boolean,at:string){
 const status=item.result?.status??'',who=decidedBy(item);
 if(status==='EXPIRED')return thai?'ไม่มีคำตอบใน 24 ชั่วโมง ไม่ได้บันทึกรายการ':'No answer in 24 hours. Nothing recorded.';
 const person=who.mine?(thai?'คุณ':'You'):who.name,place=who.channel==='app'?(thai?' (ในแอป)':' (in the app)'):who.channel==='instagram'?' (Instagram)':'';
 const line=person?person+place+' '+answerVerb(item,thai)+' · '+at:who.channel==='automatic'?(thai?'อัตโนมัติ · ':'Automatic · ')+at:at;
 return status==='UNKNOWN'?line+(thai?' ':'. ')+unknownNote(thai):line;
}
/** RV-ST-02: the banner of an answer that arrived first, "Already answered on Instagram by Kai: approved 14:10". */
export function lateBanner(outcome:Extract<AnswerOutcome,{kind:'late'}>,thai:boolean,at=''):string{
 if(outcome.reason==='expired')return thai?'หมดเวลา ยังไม่ได้บันทึกรายการ หากจำเป็นให้บันทึกในรับชำระ':'Time ran out; nothing recorded. Record it in Receive Payment if needed.';
 if(outcome.reason==='answers_off')return thai?'ขณะนี้ตอบในแอปไม่ได้ ให้ตอบทาง Instagram':'Answers in the app are off now. Answer on Instagram.';
 const item=outcome.item,who=item?decidedBy(item):null,name=outcome.decidedBy?.name??who?.name??null,channel=outcome.channel??who?.channel??null;
 const place=channel==='instagram'?(thai?'ทาง Instagram':'on Instagram'):channel==='app'?(thai?'ในแอป':'in the app'):'';
 const verb=item?answerVerb(item,thai,channel==='app'&&item.decision.state!=='none'?item.decision.code:null):'';
 const head=thai?'ตอบแล้ว'+(place?place:'')+(name?' โดย '+name:''):'Already answered'+(place?' '+place:'')+(name?' by '+name:'');
 return head+(verb?': '+verb+(at?' '+at:''):'');
}
/** The line of a locked item, "Approved by you 14:05. Recording now; the result appears here and on Instagram."
 * R215: this user's own answer keeps its head after two minutes, "You approved · 14:05. Still waiting; nothing recorded yet." */
export function waitingLine(item:ReviewItem,thai:boolean,at:string,now:number){
 const still=thai?'ยังรออยู่ ยังไม่ได้บันทึกรายการ':'Still waiting; nothing recorded yet.',own=mineState(item);
 if(stillWaiting(item,now))return own==='mine-waiting'||own==='mine-applied'?mineLine(item,thai,at)+(thai?' ':'. ')+still:still;
 const who=decidedBy(item),slot=item.decision.state!=='none',mine=slot?item.decision.mine:who.mine,name=(slot?item.decision.by?.name:null)??who.name??'',verb=answerVerb(item,thai);
 const head=thai?(mine?'คุณ':name+' ')+verb+' '+at:/[: ]/.test(verb)?(mine?'You':name)+' '+verb+' · '+at:verb.charAt(0).toUpperCase()+verb.slice(1)+' by '+(mine?'you':name)+' '+at;
 const code=slot?item.decision.code:null,tail=code==='reject'?(thai?'กำลังดำเนินการ ผลจะแสดงที่นี่และใน Instagram':'Being applied; the result appears here and on Instagram.')
  :code==='designate'||code===RECHECK_CODE&&item.kind==='options'?(thai?'กำลังตรวจสลิปใหม่ ผลจะแสดงที่นี่และใน Instagram':'Checking the slip again; the result appears here and on Instagram.')
  :thai?'กำลังบันทึก ผลจะแสดงที่นี่และใน Instagram':'Recording now; the result appears here and on Instagram.';
 if(own==='mine-waiting'||own==='mine-applied')return mineLine(item,thai,at)+(thai?' ':'. ')+tail;
 return head.trim()+(thai?' ':'. ')+tail;
}
