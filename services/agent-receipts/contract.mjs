import {createHash} from 'node:crypto';
import {validPayerLines} from '../receipts/payer-name.mjs';
import {canonicalOperation,operationIdentity} from '../contracts/operation-command.mjs';
const fail=()=>{throw Error('invalid_receipt_command');};
const exact=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))fail();};
const text=(value,max=256)=>{if(typeof value!=='string'||!value.isWellFormed()||!value.trim()||value!==value.trim()||Buffer.byteLength(value)>max||/[\0\r\n]/.test(value))fail();return value;};
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
/** ALL-STD-03 request id: the agent's uuid_from_sha256([salt, environment, reviewId]) (integration-agent http.py). */
function agentRequestId(salt,environment,reviewId){
 if(!['dev','prod'].includes(environment))fail();text(reviewId);
 const bytes=createHash('sha256').update(JSON.stringify([salt,environment,reviewId])).digest().subarray(0,16);
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=bytes.toString('hex');return`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export const receiptRequestId=(environment,reviewId)=>agentRequestId('mw-credit-agent-receipt-v1',environment,reviewId);
/** R128: the Loan Close an approved Instagram receipt review posts has its own namespace (never a receipt payment's id). */
export const loanCloseRequestId=(environment,reviewId)=>agentRequestId('mw-credit-agent-loan-close-v1',environment,reviewId);
export const loanCloseNotes=reviewId=>`Approved Instagram receipt review igr:${reviewId.slice(0,48)}`;
/**
 * R128: the agent's Loan Close, {requestId, targetId, expectedVersion, inputs, reviewId, environment}, as the human close
 * path's contract-2 loan.close operation (canonicalOperation): a bank transfer with the slip's bankReference and
 * transferTime, the fixed review note and the reviewed quote (expectedAmount, expectedPlanHash, rebatePath when the close
 * creates a rebate). SQL (pwa_apply_loan_close_v2) checks the version, business day, plan hash and rebate.
 */
export function canonicalAgentClose(input){
 exact(input,['requestId','targetId','expectedVersion','inputs','reviewId','environment']);
 if(input.requestId!==loanCloseRequestId(input.environment,input.reviewId))fail();
 const i=input.inputs,rebate=!!i&&typeof i==='object'&&Object.hasOwn(i,'rebatePath');
 exact(i,['paymentDate','cashAccountId','paymentMethod','notes','expectedAmount','expectedPlanHash','bankReference','transferTime',...(rebate?['rebatePath']:[])]);
 if(i.paymentMethod!=='Bank Transfer'||i.notes!==loanCloseNotes(input.reviewId))fail();
 let operation;try{operation=canonicalOperation({requestId:input.requestId,operation:'loan.close',targetId:input.targetId,expectedVersion:input.expectedVersion,predecessorRequestId:null,inputs:i,receiptId:null});}catch{fail();}
 return {environment:input.environment,reviewId:input.reviewId,operation};
}
export function agentCloseIdentity(input,actor){
 const {operation}=canonicalAgentClose(input);
 exact(actor,['issuer','subject','partnerId','loginEmail']);
 if(actor.issuer!=='https://accounts.google.com'||!/^\d{1,128}$/.test(actor.subject))fail();
 try{return operationIdentity(operation,actor,null);}catch{fail();}
}
const whole=value=>{if(typeof value!=='string'||!/^(?:0|[1-9][0-9]{0,16})$/.test(value)||BigInt(value)>92233720368547758n)fail();return value;};
const day=value=>{if(typeof value!=='string'||value<'0001-01-01'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)fail();return value;};
const id=value=>{if(typeof value!=='string'||!value||Buffer.byteLength(value)>256||value.includes(',')||/\s|\uFEFF/.test(value))fail();return value;};
const ordered=(values,unique=true)=>{for(let i=1;i<values.length;i++)if(Buffer.compare(Buffer.from(values[i-1]),Buffer.from(values[i]))>=(unique?0:1))fail();};
const list=(value,max)=>{if(!Array.isArray(value)||value.length>max)fail();return value;};
/** R112 schemaVersion 9: the partner's purpose and the pay-forward plan's explicit lists (the manual v10 shapes), in
 * canonical key order; SQL recomputes the plan and requires the command to equal it. R118 schemaVersion 10: the same with
 * 8-key lines (lateCharge after interest, expectedLateChargeRemaining after expectedInterestRemaining), as manual v11.
 * R181 schemaVersion 11: v10 plus principal entries of kind settle (a Reviewer's close choice), each with the Loan Close
 * quote's planHash after principalDue; at least one settle entry. SQL (V153) requires the plan to settle exactly those
 * loans with those plan hashes. */
function payForward(input,late=false,settle=false){
 const p=input.purpose;exact(p,['forward','principal','loans']);
 if(typeof p.forward!=='boolean'||p.loans!==null)fail();
 const purpose={forward:p.forward,principal:list(p.principal,20).map(e=>{exact(e,['loanId','amount']);if(!/^[1-9]/.test(whole(e.amount)))fail();return{loanId:text(e.loanId),amount:e.amount};}),loans:null};
 if(!purpose.forward&&!purpose.principal.length)fail();ordered(purpose.principal.map(e=>e.loanId));
 const lines=list(input.allocations,10000);if(!lines.length)fail();
 const allocations=lines.map(l=>{exact(l,late?['chargeId','principal','interest','lateCharge','expectedPrincipalRemaining','expectedInterestRemaining','expectedLateChargeRemaining','chargeDate']:['chargeId','principal','interest','expectedPrincipalRemaining','expectedInterestRemaining','chargeDate']);
  const v=late?{chargeId:id(l.chargeId),principal:whole(l.principal),interest:whole(l.interest),lateCharge:whole(l.lateCharge),expectedPrincipalRemaining:whole(l.expectedPrincipalRemaining),expectedInterestRemaining:whole(l.expectedInterestRemaining),expectedLateChargeRemaining:whole(l.expectedLateChargeRemaining),chargeDate:day(l.chargeDate)}
   :{chargeId:id(l.chargeId),principal:whole(l.principal),interest:whole(l.interest),expectedPrincipalRemaining:whole(l.expectedPrincipalRemaining),expectedInterestRemaining:whole(l.expectedInterestRemaining),chargeDate:day(l.chargeDate)};
  if(BigInt(v.principal)+BigInt(v.interest)+BigInt(v.lateCharge??'0')<=0n||BigInt(v.principal)>BigInt(v.expectedPrincipalRemaining)||BigInt(v.interest)>BigInt(v.expectedInterestRemaining)||BigInt(v.lateCharge??'0')>BigInt(v.expectedLateChargeRemaining??'0'))fail();return v;});
 ordered(allocations.map(l=>l.chargeId));
 if(allocations.reduce((t,l)=>t+BigInt(l.principal)+BigInt(l.interest)+BigInt(l.lateCharge??'0'),0n)!==BigInt(input.amountReceived))fail();
 const materialize=list(input.materialize,200).map(m=>{exact(m,['loanId','chargeId','chargeDate','principalDue','interestDue']);
  const v={loanId:text(m.loanId),chargeId:id(m.chargeId),chargeDate:day(m.chargeDate),principalDue:whole(m.principalDue),interestDue:whole(m.interestDue)};
  if(v.chargeId!==`cg8:${v.loanId.length}:${v.loanId}:${v.chargeDate}`||BigInt(v.principalDue)+BigInt(v.interestDue)<=0n)fail();return v;});
 ordered(materialize.map(m=>m.chargeId));
 const principal=list(input.principal,20).map(e=>{const settles=settle&&e?.kind==='settle';
  exact(e,['loanId','kind','chargeId','chargeDate','amount','accruedInterest','principalDue',...(settles?['planHash']:[])]);
  if(!['raise','book'].includes(e.kind)&&!settles)fail();
  if(settles&&(typeof e.planHash!=='string'||!/^[a-f0-9]{64}$/.test(e.planHash)))fail();
  return{loanId:text(e.loanId),kind:e.kind,chargeId:id(e.chargeId),chargeDate:day(e.chargeDate),amount:whole(e.amount),accruedInterest:whole(e.accruedInterest),principalDue:whole(e.principalDue),...(settles?{planHash:e.planHash}:{})};});
 ordered(principal.map(e=>e.loanId));
 if(settle&&!principal.some(e=>e.kind==='settle'))fail();
 return{purpose,allocations,materialize,principal};
}
/** The archived slip an agent command names: exact keys, and the object key the archive derives from the environment,
 * the capture day (UTC), the receipt id and the raw hash. Shared by the receipt payment and the R202 review item. */
function archiveEvidence(a,environment){
 exact(a,['receiptId','objectKey','generation','rawSha256','mimeType','sizeBytes','capturedAt']);
 if(!/^[a-f0-9]{64}$/.test(a.receiptId)||!/^[a-f0-9]{64}$/.test(a.rawSha256)||typeof a.generation!=='string'||!/^[1-9][0-9]{0,24}$/.test(a.generation)||!Number.isSafeInteger(a.sizeBytes)||a.sizeBytes<1||a.sizeBytes>12000000)fail();
 if(typeof a.capturedAt!=='string'||!/^[1-9][0-9]{0,11}(?:\.[0-9]{0,8}[1-9])?$/.test(a.capturedAt)||!Number.isFinite(new Date(Number(a.capturedAt)*1000).getTime()))fail();
 const extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[a.mimeType];
 if(!extension||a.objectKey!==`receipts/${environment}/${new Date(Number(a.capturedAt)*1000).toISOString().slice(0,10).replaceAll('-','/')}/${a.receiptId}/${a.rawSha256}.${extension}`)fail();
 return{receiptId:a.receiptId,objectKey:a.objectKey,generation:a.generation,rawSha256:a.rawSha256,mimeType:a.mimeType,sizeBytes:a.sizeBytes,capturedAt:a.capturedAt};
}
export function canonicalAgentCommand(input){
 // R095 schemaVersion 8 = 7 plus payerLines (null or {before, after}: the payer-lines change, written only while the
 // borrower's column still equals `before`). 7 stays accepted until the agent sends 8 on both environments.
 // R112 schemaVersion 9 = 8 plus purpose, allocations, materialize and principal (reviewed mode only).
 // R118 schemaVersion 10 = 9 with 8-key allocation lines (the late charge).
 // R181 schemaVersion 11 = 10 plus settle entries with planHash (a Reviewer's close choice; reviewed only).
 const v11=input?.schemaVersion===11,v10=input?.schemaVersion===10||v11,v9=input?.schemaVersion===9||v10,v8=input?.schemaVersion===8||v9;
 exact(input,['schemaVersion','requestId','environment','reviewId','mode','borrowerId','cashAccountId','amountReceived','paymentDate','transferTime','bankReference',...(v8?['payerLines']:[]),...(v9?['purpose','allocations','materialize','principal']:[]),'proposalSha256','archiveEvidence']);
 if(![7,8,9,10,11].includes(input.schemaVersion)||(v8&&!validPayerLines(input.payerLines))||input.requestId!==receiptRequestId(input.environment,input.reviewId)||!['automatic','reviewed'].includes(input.mode)||(v9&&input.mode!=='reviewed'))fail();
 const borrowerId=text(input.borrowerId),cashAccountId=text(input.cashAccountId);
 if(typeof input.amountReceived!=='string'||!/^[1-9][0-9]{0,16}$/.test(input.amountReceived)||BigInt(input.amountReceived)>92233720368547758n)fail();
 if(typeof input.paymentDate!=='string'||input.paymentDate<'0001-01-01'||!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)||!Number.isFinite(Date.parse(input.paymentDate+'T00:00:00Z'))||new Date(input.paymentDate+'T00:00:00Z').toISOString().slice(0,10)!==input.paymentDate||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.transferTime))fail();
 if(typeof input.bankReference!=='string'||!input.bankReference.trim()||!input.bankReference.isWellFormed()||Buffer.byteLength(input.bankReference)>256||/[\0\r\n]/.test(input.bankReference)||!/^[a-f0-9]{64}$/.test(input.proposalSha256))fail();
 const plan=v9?payForward(input,v10,v11):{};
 const a=archiveEvidence(input.archiveEvidence,input.environment);
 return {schemaVersion:input.schemaVersion,requestId:input.requestId,environment:input.environment,reviewId:input.reviewId,mode:input.mode,borrowerId,cashAccountId,amountReceived:input.amountReceived,paymentDate:input.paymentDate,transferTime:input.transferTime,bankReference:input.bankReference,...(v8?{payerLines:input.payerLines===null?null:{before:input.payerLines.before,after:input.payerLines.after}}:{}),...plan,proposalSha256:input.proposalSha256,archiveEvidence:a};
}
// R146 group chat summary: the agent's display-only command (design section 7). Exact key sets, well-formed strings with no
// control character (NUL, CR and LF included), lengths in code points (Thai is three bytes a character), sorted unique
// borrower ids. pwa_put_group_chat_summary_v1 (V146) repeats every rule; nothing financial reads the result.
const summaryFail=()=>{throw Error('invalid_summary_command');};
const summaryExact=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))summaryFail();};
const summaryText=(value,max)=>{if(typeof value!=='string'||!value.isWellFormed()||!value.trim()||[...value].length>max||/[\u0000-\u001f\u007f]/.test(value))summaryFail();return value;};
const summaryStamp=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))summaryFail();return value;};
const summarySpeaker=value=>{
 const named=!!value&&['borrower','referrer'].includes(value.role);
 summaryExact(value,named?['role','borrowerId']:['role']);
 if(!['borrower','partner','referrer','business','other'].includes(value.role))summaryFail();
 return named?{role:value.role,borrowerId:summaryText(value.borrowerId,256)}:{role:value.role};
};
export const groupChatSummaryRequestId=(environment,conversationKey,sourceSha256)=>{
 const bytes=createHash('sha256').update(JSON.stringify(['mw-credit-agent-group-summary-v1',environment,conversationKey,sourceSha256])).digest().subarray(0,16);
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=bytes.toString('hex');return`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
};
export function canonicalGroupChatSummary(input){
 summaryExact(input,['schemaVersion','requestId','environment','conversationKey','borrowerIds','sourceSha256','summary']);
 if(input.schemaVersion!==1||!['dev','prod'].includes(input.environment)||typeof input.conversationKey!=='string'||!/^[0-9a-f]{32}$/.test(input.conversationKey)
  ||typeof input.sourceSha256!=='string'||!/^[0-9a-f]{64}$/.test(input.sourceSha256)
  ||input.requestId!==groupChatSummaryRequestId(input.environment,input.conversationKey,input.sourceSha256))summaryFail();
 if(!Array.isArray(input.borrowerIds)||input.borrowerIds.length>20)summaryFail();
 const borrowerIds=input.borrowerIds.map(value=>summaryText(value,256));
 // Sorted and unique by code point, as the agent's sort and the SQL COLLATE "C" order are.
 for(let i=1;i<borrowerIds.length;i++)if(Buffer.compare(Buffer.from(borrowerIds[i-1]),Buffer.from(borrowerIds[i]))>=0)summaryFail();
 let summary=null;
 if(input.summary!==null){
  const s=input.summary;summaryExact(s,['windowFrom','lastMessageAt','generatedAt','messageCount','model','lastSpeaker','headline','points']);
  if(!Number.isSafeInteger(s.messageCount)||s.messageCount<1||s.messageCount>100||typeof s.model!=='string'||!/^[a-z0-9][a-z0-9.-]{0,63}$/.test(s.model))summaryFail();
  summaryExact(s.headline,['th','en']);
  if(!Array.isArray(s.points)||s.points.length>4)summaryFail();
  summary={windowFrom:summaryStamp(s.windowFrom),lastMessageAt:summaryStamp(s.lastMessageAt),generatedAt:summaryStamp(s.generatedAt),messageCount:s.messageCount,model:s.model,
   lastSpeaker:summarySpeaker(s.lastSpeaker),headline:{th:summaryText(s.headline.th,160),en:summaryText(s.headline.en,160)},
   points:s.points.map(point=>{summaryExact(point,['speaker','th','en']);return{speaker:summarySpeaker(point.speaker),th:summaryText(point.th,200),en:summaryText(point.en,200)};})};
  if(Date.parse(summary.lastMessageAt)<Date.parse(summary.windowFrom))summaryFail();
 }
 return{schemaVersion:1,requestId:input.requestId,environment:input.environment,conversationKey:input.conversationKey,borrowerIds,sourceSha256:input.sourceSha256,summary};
}
// R165 group chat summary refresh: the agent's outcome of one PWA refresh request (V150). Exact keys; requestId is the
// lowercase id GET /internal/agent/group-chat-refreshes handed out. pwa_complete_group_chat_refresh_v1 repeats every rule.
export const GROUP_CHAT_REFRESH_OUTCOMES=Object.freeze(['stored','unchanged','cleared','no_group','failed']);
const refreshFail=()=>{throw Error('invalid_refresh_command');};
export function canonicalGroupChatRefresh(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='environment,outcome,requestId,schemaVersion')refreshFail();
 if(input.schemaVersion!==1||!['dev','prod'].includes(input.environment)||typeof input.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.requestId)
  ||!GROUP_CHAT_REFRESH_OUTCOMES.includes(input.outcome))refreshFail();
 return{schemaVersion:1,environment:input.environment,requestId:input.requestId,outcome:input.outcome};
}
// R202 review items (V158): the agent's open review items for the PWA, and its outcome for a Reviewer's app answer.
// Exact key sets at the command and item level; pwa_put_review_items_v1 and pwa_complete_review_decision_v1 repeat the
// rules. `environment` is checked by the route and is not part of the SQL command. The payload is passed through as the
// agent built it (its `sha` is the agent's change detector; only its shape is checked here).
export const REVIEW_ITEM_ID=/^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$/;
export const REVIEW_CODE=/^[a-z0-9]+(?: [1-9])?$/;
export const REVIEW_PAYLOAD_BYTES=31744,REVIEW_DECIDED_BYTES=960;
const REVIEW_PAYLOAD_KEYS=['answerable','codes','designationOpen','notice','image','decided','result','facts','approvalAction','choices','notes','flags'];
const reviewFail=()=>{throw Error('invalid_review_command');};
const reviewExact=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))reviewFail();};
const reviewStamp=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))reviewFail();return value;};
/** Bytes of a JSON value in PostgreSQL's jsonb text form (", " and ": " separators), the measure V158 limits. Refuses
 * what jsonb cannot hold or the agent never sends: NUL, lone surrogates, non-integer numbers, nesting past 8 levels. */
function jsonbBytes(value,depth=0){
 if(value===null)return 4;
 if(typeof value==='boolean')return value?4:5;
 if(typeof value==='string'){if(!value.isWellFormed()||value.includes('\0'))reviewFail();return Buffer.byteLength(JSON.stringify(value));}
 if(typeof value==='number'){if(!Number.isSafeInteger(value))reviewFail();return String(value).length;}
 if(typeof value!=='object'||depth>=8)reviewFail();
 if(Array.isArray(value))return 2+value.reduce((total,item)=>total+jsonbBytes(item,depth+1),0)+2*Math.max(value.length-1,0);
 const keys=Object.keys(value);
 return 2+keys.reduce((total,key)=>total+jsonbBytes(key)+2+jsonbBytes(value[key],depth+1),0)+2*Math.max(keys.length-1,0);
}
const reviewDecided=value=>{
 if(value===null)return;
 if(!value||typeof value!=='object'||Array.isArray(value)||!['instagram','app','automatic'].includes(value.channel)||jsonbBytes(value)>REVIEW_DECIDED_BYTES)reviewFail();
};
export function canonicalReviewItems(input){
 reviewExact(input,['schemaVersion','environment','items','closed']);
 if(input.schemaVersion!==1||!['dev','prod'].includes(input.environment)||!Array.isArray(input.items)||input.items.length>20||!Array.isArray(input.closed)||input.closed.length>50)reviewFail();
 const items=input.items.map(item=>{
  reviewExact(item,['id','kind','state','createdAt','expiresAt','closedAt','sha','notify','payload']);
  if(typeof item.id!=='string'||!REVIEW_ITEM_ID.test(item.id)||!['approve','options','close','manual','hold'].includes(item.kind)||!['open','closed'].includes(item.state)
   ||typeof item.sha!=='string'||!/^[a-f0-9]{64}$/.test(item.sha)||typeof item.notify!=='boolean'||(item.state==='closed')!==(item.closedAt!==null))reviewFail();
  reviewStamp(item.createdAt);if(item.expiresAt!==null)reviewStamp(item.expiresAt);if(item.closedAt!==null)reviewStamp(item.closedAt);
  const p=item.payload;
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(key=>!REVIEW_PAYLOAD_KEYS.includes(key))||typeof p.answerable!=='boolean'
   ||!Array.isArray(p.codes)||p.codes.length>12||p.codes.some(code=>typeof code!=='string'||code.length>16||!REVIEW_CODE.test(code))
   ||('designationOpen' in p&&typeof p.designationOpen!=='boolean'))reviewFail();
  reviewExact(p.notice,['en','th']);
  for(const language of ['en','th'])if(typeof p.notice[language]!=='string'||!p.notice[language]||[...p.notice[language]].length>120)reviewFail();
  if(p.image!==undefined&&p.image!==null){try{archiveEvidence(p.image,input.environment);}catch{reviewFail();}}
  if(p.decided!==undefined)reviewDecided(p.decided);
  if(jsonbBytes(p)>REVIEW_PAYLOAD_BYTES)reviewFail();
  return{id:item.id,kind:item.kind,state:item.state,createdAt:item.createdAt,expiresAt:item.expiresAt,closedAt:item.closedAt,sha:item.sha,notify:item.notify,payload:p};
 });
 if(new Set(items.map(item=>item.id)).size!==items.length)reviewFail();
 const closed=input.closed.map(entry=>{
  reviewExact(entry,['id','status','decided']);
  if(typeof entry.id!=='string'||!REVIEW_ITEM_ID.test(entry.id)||!['RESOLVED','CLEARED','DESIGNATED'].includes(entry.status))reviewFail();
  reviewDecided(entry.decided);
  return{id:entry.id,status:entry.status,decided:entry.decided};
 });
 if(new Set(closed.map(entry=>entry.id)).size!==closed.length)reviewFail();
 return{environment:input.environment,command:{schemaVersion:1,items,closed}};
}
export function canonicalReviewOutcome(input){
 reviewExact(input,['schemaVersion','environment','itemId','requestId','outcome']);
 if(input.schemaVersion!==1||!['dev','prod'].includes(input.environment)||typeof input.itemId!=='string'||!REVIEW_ITEM_ID.test(input.itemId)
  ||typeof input.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.requestId)
  ||typeof input.outcome!=='string'||!/^(?:accepted|refused:[A-Z][A-Z0-9_]{1,63})$/.test(input.outcome))reviewFail();
 return{environment:input.environment,command:{schemaVersion:1,itemId:input.itemId,requestId:input.requestId,outcome:input.outcome}};
}
export function agentIdentity(input,actor){
 const command=canonicalAgentCommand(input);
 exact(actor,['issuer','subject','partnerId','loginEmail']);
 if(actor.issuer!=='https://accounts.google.com'||!/^\d{1,128}$/.test(actor.subject))fail();
 text(actor.partnerId);text(actor.loginEmail,320);if(actor.loginEmail!==actor.loginEmail.toLowerCase())fail();
 const canonicalJson=JSON.stringify({contractVersion:1,command,actor:{issuer:actor.issuer,subject:actor.subject,partnerId:actor.partnerId,loginEmail:actor.loginEmail},receipt:null});
 return{requestId:command.requestId,canonicalJson,payloadSha256:hash(canonicalJson)};
}
