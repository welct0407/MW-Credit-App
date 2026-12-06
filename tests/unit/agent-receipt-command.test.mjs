import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {agentIdentity,canonicalAgentCommand,receiptRequestId} from '../../services/agent-receipts/contract.mjs';
import {createAgentReceiptHandler,loadAgentReceiptPolicy} from '../../services/agent-receipts/runtime.mjs';
import {canonicalCommand} from '../../services/contracts/payment-command.mjs';
const reviewId='synthetic-review-1',requestId=receiptRequestId('dev',reviewId);
const command={schemaVersion:7,requestId,environment:'dev',reviewId,mode:'reviewed',borrowerId:'borrower',cashAccountId:'account',amountReceived:'100',paymentDate:'2026-10-12',transferTime:'12:34',bankReference:' bank-REF 1 ',proposalSha256:'c'.repeat(64),archiveEvidence:{receiptId:'a'.repeat(64),objectKey:`receipts/dev/2026/10/12/${'a'.repeat(64)}/${'b'.repeat(64)}.jpg`,generation:'1234',rawSha256:'b'.repeat(64),mimeType:'image/jpeg',sizeBytes:123,capturedAt:'1791766800'}};
const actor={issuer:'https://accounts.google.com',subject:'123456789',partnerId:'reviewer',loginEmail:'reviewer@example.invalid'};
test('receipt identity is deterministic, environment bound, native schema7 and rejects altered archive or browser use',()=>{
 assert.equal(requestId,'1da49312-d7f1-4948-85a6-b3bf3e61035c');assert.equal(receiptRequestId('prod',reviewId),'b8ffcf33-e1ea-439b-aba5-24b6c914918b');
 const canonical=canonicalAgentCommand(command);assert.equal(canonical.bankReference,' bank-REF 1 ');assert.equal(canonical.requestId,requestId);assert.notEqual(receiptRequestId('prod',reviewId),requestId);
 assert.equal(JSON.parse(agentIdentity(command,actor).canonicalJson).receipt,null);assert.throws(()=>canonicalCommand(command));
 for(const patch of [{requestId:receiptRequestId('dev','other')},{amountReceived:'100.5'},{transferTime:'24:00'},{paymentDate:'2026-02-30'},{extra:true},{archiveEvidence:{...command.archiveEvidence,objectKey:command.archiveEvidence.objectKey.replace('/dev/','/prod/')}},{archiveEvidence:{...command.archiveEvidence,generation:1234}}])assert.throws(()=>canonicalAgentCommand({...command,...patch}));
});
test('R095 schemaVersion 8 adds payerLines {before,after} after bankReference; 7 stays accepted and refuses it',()=>{
 const change={after:'นาย สมชาย ใจดี\nน.ส. สมฤดี เ',before:'นาย สมชาย ใจดี'};
 const v8={...command,schemaVersion:8,payerLines:change};
 const canonical=canonicalAgentCommand(v8);
 assert.deepEqual(Object.keys(canonical),['schemaVersion','requestId','environment','reviewId','mode','borrowerId','cashAccountId','amountReceived','paymentDate','transferTime','bankReference','payerLines','proposalSha256','archiveEvidence']);
 assert.deepEqual(Object.keys(canonical.payerLines),['before','after'],'canonical key order');
 assert.match(agentIdentity(v8,actor).canonicalJson,/"payerLines":\{"before":"นาย สมชาย ใจดี","after":"นาย สมชาย ใจดี\\nน.ส. สมฤดี เ"\},"proposalSha256"/);
 assert.equal(canonicalAgentCommand({...v8,payerLines:null}).payerLines,null);
 assert.equal(canonicalAgentCommand({...v8,payerLines:{before:null,after:'MR. SOMCHAI J***'}}).payerLines.before,null);
 assert.notEqual(agentIdentity(v8,actor).payloadSha256,agentIdentity({...v8,payerLines:{...change,after:'Other Name'}},actor).payloadSha256);
 assert.equal('payerLines' in canonicalAgentCommand(command),false);
 assert.throws(()=>canonicalAgentCommand({...command,payerLines:null}));
 for(const payerLines of ['x',{after:'a b c'},{before:null,after:''},{before:'a b c',after:'a b c'},{before:null,after:'a\n\nb'},{before:null,after:' padded'},{before:null,after:Array(6).fill('ก กกก').join('\n')},undefined])
  assert.throws(()=>canonicalAgentCommand({...v8,payerLines}),JSON.stringify(payerLines));
 const {payerLines:_,...missing}=v8;assert.throws(()=>canonicalAgentCommand(missing));
 assert.throws(()=>canonicalAgentCommand({...v8,schemaVersion:9}));
});
test('R112 schemaVersion 9 adds purpose and the plan lists (v10 shapes) after payerLines; reviewed only; one request id per slip',()=>{
 const purpose={forward:true,principal:[{loanId:'L-1',amount:'60'}],loans:null};
 const plan={allocations:[{chargeId:'L-1-today',principal:'60',interest:'10',expectedPrincipalRemaining:'60',expectedInterestRemaining:'10',chargeDate:'2026-10-12'},{chargeId:'cg8:3:L-1:2026-10-13',principal:'0',interest:'30',expectedPrincipalRemaining:'0',expectedInterestRemaining:'30',chargeDate:'2026-10-13'}],
  materialize:[{loanId:'L-1',chargeId:'cg8:3:L-1:2026-10-13',chargeDate:'2026-10-13',principalDue:'0',interestDue:'30'}],
  principal:[{loanId:'L-1',kind:'raise',chargeId:'L-1-today',chargeDate:'2026-10-12',amount:'60',accruedInterest:'0',principalDue:'60'}]};
 const v9={...command,schemaVersion:9,payerLines:null,purpose,...plan};
 const canonical=canonicalAgentCommand(v9);
 assert.deepEqual(Object.keys(canonical),['schemaVersion','requestId','environment','reviewId','mode','borrowerId','cashAccountId','amountReceived','paymentDate','transferTime','bankReference','payerLines','purpose','allocations','materialize','principal','proposalSha256','archiveEvidence']);
 assert.equal(canonical.requestId,requestId,'the slip keeps its request id');
 const json=agentIdentity({...v9,purpose:{loans:null,principal:[{amount:'60',loanId:'L-1'}],forward:true},allocations:plan.allocations.map(l=>({chargeDate:l.chargeDate,...l}))},actor).canonicalJson;
 assert.match(json,/"payerLines":null,"purpose":\{"forward":true,"principal":\[\{"loanId":"L-1","amount":"60"\}\],"loans":null\},"allocations":\[\{"chargeId":"L-1-today","principal":"60","interest":"10","expectedPrincipalRemaining":"60","expectedInterestRemaining":"10","chargeDate":"2026-10-12"\}/);
 assert.match(json,/"materialize":\[\{"loanId":"L-1","chargeId":"cg8:3:L-1:2026-10-13","chargeDate":"2026-10-13","principalDue":"0","interestDue":"30"\}\],"principal":\[\{"loanId":"L-1","kind":"raise","chargeId":"L-1-today","chargeDate":"2026-10-12","amount":"60","accruedInterest":"0","principalDue":"60"\}\],"proposalSha256"/);
 assert.notEqual(agentIdentity(v9,actor).payloadSha256,agentIdentity({...v9,purpose:{...purpose,forward:false},allocations:[plan.allocations[0]],amountReceived:'70',materialize:[]},actor).payloadSha256,'another purpose is another payload under the same id');
 assert.equal(canonicalAgentCommand({...v9,purpose:{forward:true,principal:[],loans:null},principal:[]}).principal.length,0);
 for(const patch of [{mode:'automatic'},{purpose:{forward:false,principal:[],loans:null}},{purpose:{...purpose,loans:['L-1']}},{purpose:{...purpose,principal:[{loanId:'L-1',amount:'0'}]}},
  {purpose:{...purpose,principal:[{loanId:'L-2',amount:'1'},{loanId:'L-1',amount:'1'}]}},{allocations:[]},{allocations:[...plan.allocations].reverse()},{amountReceived:'99'},
  {allocations:[{...plan.allocations[0],interest:'11'},plan.allocations[1]]},{materialize:[{...plan.materialize[0],chargeId:'cg8:3:L-1:2026-10-14'}]},
  {principal:[{...plan.principal[0],kind:'move'}]},{principal:[{...plan.principal[0],extra:1}]},{payerLines:undefined},{purpose:undefined}])
  assert.throws(()=>canonicalAgentCommand({...v9,...patch}),JSON.stringify(patch));
 const {materialize:_,...missing}=v9;assert.throws(()=>canonicalAgentCommand(missing));
 assert.throws(()=>canonicalAgentCommand({...command,schemaVersion:8,payerLines:null,purpose}),'v8 refuses purpose');
});
test('R181 schemaVersion 11: v10 plus settle entries carrying the quote planHash; at least one settle; reviewed only; v10 refuses settle',()=>{
 const hash='e'.repeat(64);
 const late=line=>({chargeId:line.chargeId,principal:line.principal,interest:line.interest,lateCharge:'0',expectedPrincipalRemaining:line.expectedPrincipalRemaining,expectedInterestRemaining:line.expectedInterestRemaining,expectedLateChargeRemaining:'0',chargeDate:line.chargeDate});
 const allocations=[{chargeId:'KA-today',principal:'1000',interest:'100',expectedPrincipalRemaining:'1000',expectedInterestRemaining:'100',chargeDate:'2026-10-12'},
  {chargeId:'KB-today',principal:'2000',interest:'200',expectedPrincipalRemaining:'2000',expectedInterestRemaining:'200',chargeDate:'2026-10-12'}].map(late);
 const settle=(loanId,amount)=>({loanId,kind:'settle',chargeId:loanId+'-today',chargeDate:'2026-10-12',amount,accruedInterest:'0',principalDue:amount,planHash:hash});
 const v11={...command,schemaVersion:11,amountReceived:'3300',payerLines:null,purpose:{forward:false,principal:[{loanId:'KA',amount:'1000'},{loanId:'KB',amount:'2000'}],loans:null},
  allocations,materialize:[],principal:[settle('KA','1000'),settle('KB','2000')]};
 const canonical=canonicalAgentCommand(v11);
 assert.equal(canonical.schemaVersion,11);
 assert.deepEqual(Object.keys(canonical.principal[0]),['loanId','kind','chargeId','chargeDate','amount','accruedInterest','principalDue','planHash']);
 assert.match(JSON.stringify(canonical),/"principal":\[\{"loanId":"KA","kind":"settle","chargeId":"KA-today","chargeDate":"2026-10-12","amount":"1000","accruedInterest":"0","principalDue":"1000","planHash":"e{64}"\}/);
 for(const patch of [{mode:'automatic'},{principal:[{...settle('KA','1000'),planHash:'E'.repeat(64)},settle('KB','2000')]},{principal:[(({planHash:_,...rest})=>rest)(settle('KA','1000')),settle('KB','2000')]},
  {principal:[]},{purpose:{forward:true,principal:[],loans:null},principal:[]},{principal:[settle('KB','2000'),settle('KA','1000')]}])
  assert.throws(()=>canonicalAgentCommand({...v11,...patch}),JSON.stringify(patch));
 // v10 never carries a settle entry; v11 keeps raise and book entries without planHash beside its settle entry.
 assert.throws(()=>canonicalAgentCommand({...v11,schemaVersion:10}));
 assert.throws(()=>canonicalAgentCommand({...v11,schemaVersion:10,principal:[(({planHash:_,...rest})=>rest)(settle('KA','1000')),(({planHash:_,...rest})=>rest)(settle('KB','2000'))]}));
 const raise={loanId:'KC',kind:'raise',chargeId:'KC-today',chargeDate:'2026-10-12',amount:'60',accruedInterest:'0',principalDue:'60'};
 assert.equal(canonicalAgentCommand({...v11,principal:[settle('KA','1000'),settle('KB','2000'),raise]}).principal[2].planHash,undefined);
 assert.throws(()=>canonicalAgentCommand({...v11,principal:[settle('KA','1000'),settle('KB','2000'),{...raise,planHash:hash}]}));
});
test('machine receipt policy stays off by default and pins environment/audience/private numeric version',()=>{
 assert.equal(loadAgentReceiptPolicy({},'dev'),null);
 assert.throws(()=>loadAgentReceiptPolicy({AGENT_RECEIPT_API_ENABLED:'true'},'dev'));
});
test('route-local workload auth never bypasses human routes; committed result survives wake failure after release; the wake gets no close signal',async()=>{
 const policy={environment:'dev',audience:'https://command.invalid',callerEmail:'agent@example.invalid',callerSubject:actor.subject,automaticPartnerId:'auto',reviewerPartnerIds:['reviewer']};
 const calls=[];let valid=true,wakes=0,woken=null;
 const pool={connect:async()=>({query:async(sql)=>{calls.push(sql);if(sql.includes('FROM public."Partners"'))return{rows:[{id:'reviewer',email:actor.loginEmail,reviewer:true,enabled:true,matches:'1'}]};if(sql.includes('pwa_submit_agent'))return{rows:[{value:{kind:'recorded',reviewId,financialMatch:true,originalOutcome:{status:'posted',paymentId:'pwa:'+requestId}}}]};return{rows:[]};},release(){calls.push('release');}})};
 const handler=createAgentReceiptHandler({next:(_req,res)=>{res.writeHead(401);res.end('human gate');},policy,pool,guardConnection:async()=>{},afterCommit:async context=>{wakes++;woken={context,after:calls.at(-1)};throw Error('wake');},verifyOidc:async()=>({aud:policy.audience,iss:'https://accounts.google.com',email:valid?policy.callerEmail:'other',sub:actor.subject,email_verified:true,exp:Date.now()/1000+60,iat:Date.now()/1000})});
 const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{
  const call=()=>fetch(origin+'/internal/agent/receipt-payments',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify({command,actorPartnerId:'reviewer'})});
  valid=false;assert.equal((await call()).status,401);assert.equal(calls.length,0);valid=true;
  const response=await call();assert.equal(response.status,200);assert.equal((await response.json()).originalOutcome.paymentId,'pwa:'+requestId);assert.equal(wakes,1);assert.equal(calls.includes('ROLLBACK'),false);
  // Asserted outside the hook: the handler swallows wake errors. R107: no response-close signal reaches the wake.
  assert.equal(woken.after,'release');assert.deepEqual(Object.keys(woken.context),['deadline']);assert.ok(woken.context.deadline<=Date.now()+14000);
  assert.equal((await fetch(origin+'/api/operations',{headers:{Authorization:'Bearer test'}})).status,401);
 }finally{await new Promise(r=>server.close(r));}
});
// R128: the Instagram-approved Loan Close (reviewed mode only): the quote, the close and its status on the agent route.
import {agentCloseIdentity,canonicalAgentClose,loanCloseRequestId,loanCloseNotes} from '../../services/agent-receipts/contract.mjs';
import {canonicalOperation} from '../../services/contracts/operation-command.mjs';
const closeReview='f'.repeat(64),closeId=loanCloseRequestId('dev',closeReview);
const closeCommand={requestId:closeId,targetId:'L-1',expectedVersion:'b'.repeat(64),reviewId:closeReview,environment:'dev',
 inputs:{paymentDate:'2026-11-05',cashAccountId:'account',paymentMethod:'Bank Transfer',notes:loanCloseNotes(closeReview),expectedAmount:'1100',expectedPlanHash:'a'.repeat(64),bankReference:'SLIPREF123',transferTime:'13:16'}};
const closeActor={issuer:'https://accounts.google.com',subject:'123456789',partnerId:'reviewer',loginEmail:'reviewer@example.invalid'};
test('R128 close request id: its own namespace, the agent derivation (same value as receipt_api.close_request_id)',()=>{
 assert.equal(loanCloseRequestId('dev','synthetic-review-1'),'8b6f217a-418f-4139-875e-71a5adfde4ff');
 assert.notEqual(loanCloseRequestId('dev',closeReview),receiptRequestId('dev',closeReview));assert.notEqual(loanCloseRequestId('prod',closeReview),closeId);
 assert.equal(loanCloseNotes(closeReview),'Approved Instagram receipt review igr:'+'f'.repeat(48));
});
test('R128 the agent close is the PWA contract-2 loan.close with the slip facts; fixed method and note; a request id of this review',()=>{
 const {operation}=canonicalAgentClose(closeCommand);
 assert.deepEqual(Object.keys(operation.inputs),['paymentDate','cashAccountId','paymentMethod','notes','expectedAmount','expectedPlanHash','bankReference','transferTime']);
 const withRebate=canonicalAgentClose({...closeCommand,inputs:{...closeCommand.inputs,rebatePath:'offset'}}).operation;
 assert.deepEqual(Object.keys(withRebate.inputs).slice(-3),['rebatePath','bankReference','transferTime'],'the canonical order puts the slip facts after rebatePath');
 const json=JSON.parse(agentCloseIdentity(closeCommand,closeActor).canonicalJson);
 assert.deepEqual(Object.keys(json),['contractVersion','requestId','actor','command','receipt']);assert.equal(json.contractVersion,2);assert.equal(json.receipt,null);
 assert.equal(json.command.operation,'loan.close');assert.equal(json.command.targetType,'loan');assert.deepEqual(json.actor,closeActor);
 assert.equal(agentCloseIdentity(closeCommand,closeActor).canonicalJson,agentCloseIdentity({...closeCommand,inputs:Object.fromEntries(Object.entries(closeCommand.inputs).reverse())},closeActor).canonicalJson);
 for(const patch of [{requestId:receiptRequestId('dev',closeReview)},{requestId:loanCloseRequestId('dev','other')},{environment:'prod'},{targetId:''},{expectedVersion:'x'},{extra:1},
  {inputs:{...closeCommand.inputs,paymentMethod:'Cash'}},{inputs:{...closeCommand.inputs,notes:'other'}},{inputs:{...closeCommand.inputs,expectedAmount:'1100.50'}},
  {inputs:{...closeCommand.inputs,transferTime:'24:00'}},{inputs:{...closeCommand.inputs,bankReference:'a\nb'}},{inputs:{...closeCommand.inputs,bankReference:' '}},
  {inputs:{...closeCommand.inputs,rebatePath:'x'}},{inputs:(({bankReference:_,...rest})=>rest)(closeCommand.inputs)}])
  assert.throws(()=>canonicalAgentClose({...closeCommand,...patch}),JSON.stringify(patch));
 assert.throws(()=>agentCloseIdentity(closeCommand,{...closeActor,issuer:'https://securetoken.google.com/x'}));
});
test('R128 (V136) the PWA loan.close takes optional bankReference and transferTime after rebatePath, bank transfers only',()=>{
 const base={requestId:'11111111-1111-4111-8111-111111111111',operation:'loan.close',targetId:'L-1',expectedVersion:'b'.repeat(64),predecessorRequestId:null,receiptId:null,
  inputs:{paymentDate:'2026-11-05',cashAccountId:'account',paymentMethod:'Bank Transfer',notes:null,expectedAmount:'1100',expectedPlanHash:'a'.repeat(64)}};
 assert.deepEqual(Object.keys(canonicalOperation(base).inputs),['paymentDate','cashAccountId','paymentMethod','notes','expectedAmount','expectedPlanHash'],'an older command is unchanged');
 assert.deepEqual(Object.keys(canonicalOperation({...base,inputs:{transferTime:'09:05',bankReference:'ABC123',rebatePath:'expense',...base.inputs}}).inputs).slice(-3),['rebatePath','bankReference','transferTime']);
 assert.deepEqual(Object.keys(canonicalOperation({...base,inputs:{...base.inputs,transferTime:'09:05'}}).inputs).slice(-1),['transferTime'],'each key is optional');
 for(const inputs of [{bankReference:''},{bankReference:'x'.repeat(257)},{bankReference:'a\rb'},{transferTime:'9:05'},{transferTime:null},{bankReference:'ABC123',paymentMethod:'Cash'},{transferTime:'09:05',paymentMethod:'Cash'}])
  assert.throws(()=>canonicalOperation({...base,inputs:{...base.inputs,...inputs}}),JSON.stringify(inputs));
});
test('R128 close routes: quote, close and status under the route-local workload auth; policy off is 404; mapping of conflict, rejection and actor denial',async()=>{
 const policy={environment:'dev',audience:'https://command.invalid',callerEmail:'agent@example.invalid',callerSubject:closeActor.subject,automaticPartnerId:'auto',reviewerPartnerIds:['reviewer']};
 const calls=[];let partner={id:'reviewer',email:closeActor.loginEmail,reviewer:true,enabled:true,matches:'1'},submitted=null,outcome={status:'applied',code:null,result:{operation:'loan.close',targetId:'L-1',paymentId:'pwa:'+closeId}},kind='recorded',wakes=0,refusal=null,legacy=false,legacyError=null;
 const calc={sourceVersion:'b'.repeat(64),businessDate:'2026-11-05',amount:'1100',planHash:'a'.repeat(64),borrowerId:'B-1',targetChargeId:'c1',
  allocations:[{chargeId:'c1',principal:'1000',interest:'100',lateCharge:'0',expectedPrincipalRemaining:'1000',expectedInterestRemaining:'100',chargeDate:'2026-11-05'}]};
 const pool={connect:async()=>({query:async(sql,params)=>{calls.push(sql);
  if(sql.includes('FROM public."Partners"'))return{rows:[partner]};
  if(sql.includes('FROM public."Loans" WHERE "Row ID"=$1'))return{rows:params[0]==='L-1'?[{borrowerId:'B-1'}]:[],rowCount:params[0]==='L-1'?1:0};
  if(sql.includes("to_regprocedure('public.loan_closing_quote_v1(text,date)')"))return{rows:[{closingQuote:!legacy}]};
  // Before V159 (historical heads): the Loan Close calculation, as before R209.
  if(sql.includes('loan_close_calculation_v83')){if(legacyError)throw legacyError;return{rows:[{value:calc}]};}
  // R209 (V159): the one closing quote; NULL for an unknown loan, {eligible:false, reason} or another rule when it is refused.
  if(sql.includes('loan_closing_quote_v1')){if(params[0]!=='L-1')return{rows:[{value:null}]};return{rows:[{value:refusal??{...calc,eligible:true,rule:'A',reason:null,loanId:'L-1',basis:{kind:'accrued'}}}]};}
  if(sql.includes('to_regprocedure'))return{rows:[{present:false}]};
  if(sql.includes('pwa_submit_operation_v2')){submitted=params[0];return{rows:[{value:kind==='conflict'?{kind}:{kind,originalOutcome:outcome}}]};}
  if(sql.includes('pwa_operation_status_v2'))return{rows:[{value:{kind:'recorded',originalOutcome:outcome,args:params}}]};
  return{rows:[]};},release(){calls.push('release');}})};
 let current=policy;
 const handler=(req,res)=>createAgentReceiptHandler({next:(_req,r)=>{r.writeHead(401);r.end('human gate');},policy:current,pool,guardConnection:async()=>{},afterCommit:async()=>{wakes++;},
  verifyOidc:async()=>({aud:policy.audience,iss:'https://accounts.google.com',email:policy.callerEmail,sub:closeActor.subject,email_verified:true,exp:Date.now()/1000+60,iat:Date.now()/1000})})(req,res);
 const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const get=path=>fetch(origin+path,{headers:{Authorization:'Bearer test'}});
 const post=(body={actorPartnerId:'reviewer',command:closeCommand})=>fetch(origin+'/internal/agent/loan-closes',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  let response=await get('/internal/agent/loan-closes/quote/L-1');assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{loanId:'L-1',borrowerId:'B-1',sourceVersion:calc.sourceVersion,businessDate:'2026-11-05',amount:'1100',planHash:calc.planHash,principalAmount:'1000.00',interestAmount:'100.00',lateChargeAmount:'0.00',rebate:null});
  assert.ok(calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.equal((await get('/internal/agent/loan-closes/quote/L-2')).status,404);
  // A refused quote, and (R209) a closable loan of another rule (auto charges off, instalment: closed in the app only), are 422.
  for(const quote of [{eligible:false,rule:'A',reason:'nothing',amount:'0'},{eligible:false,rule:'D',reason:'defaulted',amount:'1100'},{...calc,eligible:true,rule:'B',reason:null,basis:{kind:'billed'}},{...calc,eligible:true,rule:'C',reason:null,basis:{kind:'schedule',remaining:3}}]){
   refusal=quote;response=await get('/internal/agent/loan-closes/quote/L-1');
   assert.equal(response.status,422,quote.rule);assert.deepEqual(await response.json(),{error:'record_requires_reconciliation'});}
  refusal=null;
  legacy=true;response=await get('/internal/agent/loan-closes/quote/L-1');assert.equal(response.status,200,'before V159');assert.equal((await response.json()).planHash,calc.planHash);
  assert.equal((await get('/internal/agent/loan-closes/quote/L-2')).status,404);
  legacyError=Object.assign(Error('Loan has no outstanding principal to close'),{code:'P0001'});response=await get('/internal/agent/loan-closes/quote/L-1');
  assert.equal(response.status,422);assert.deepEqual(await response.json(),{error:'record_requires_reconciliation'});legacy=false;legacyError=null;
  assert.equal((await get('/internal/agent/loan-closes/quote/%E0%A4%A')).status,404,'a malformed loan id is no route');
  response=await post();assert.equal(response.status,200);assert.equal((await response.json()).originalOutcome.result.paymentId,'pwa:'+closeId);assert.equal(wakes,1);
  assert.equal(submitted,agentCloseIdentity(closeCommand,closeActor).canonicalJson,'the canonical text is the PWA operation under the agent actor');
  response=await get('/internal/agent/loan-closes/'+closeId);assert.equal(response.status,200);assert.deepEqual((await response.json()).args,[closeId,'https://accounts.google.com',closeActor.subject]);
  kind='conflict';assert.equal((await post()).status,409);kind='recorded';
  outcome={status:'rejected',code:'plan_changed',result:null};assert.equal((await post()).status,422);assert.equal(wakes,1,'no wake without an applied close');
  partner={...partner,reviewer:false};const before=submitted;assert.equal((await post()).status,403);assert.equal(submitted,before);partner={...partner,reviewer:true,enabled:false};assert.equal((await post()).status,403);
  partner={...partner,enabled:true};
  for(const body of [{actorPartnerId:'auto',command:closeCommand},{actorPartnerId:'reviewer',command:{...closeCommand,environment:'prod',requestId:loanCloseRequestId('prod',closeReview)}},{actorPartnerId:'reviewer',command:{...closeCommand,requestId:receiptRequestId('dev',closeReview)}},{actorPartnerId:'reviewer'}]){
   response=await post(body);assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'invalid_close_command'});}
  for(const [path,method] of [['/internal/agent/loan-closes/quote/L-1','POST'],['/internal/agent/loan-closes','GET'],['/internal/agent/loan-closes/'+closeId,'POST'],['/internal/agent/loan-closes/not-a-uuid','GET']])
   assert.equal((await fetch(origin+path,{method,headers:{Authorization:'Bearer test'},...(method==='POST'?{body:'{}'}:{})})).status,404,path+' '+method);
  current=null;const count=calls.length;
  for(const path of ['/internal/agent/loan-closes/quote/L-1','/internal/agent/loan-closes/'+closeId])assert.equal((await get(path)).status,404);
  assert.equal((await post()).status,404);assert.equal(calls.length,count,'policy off: no SQL');
 }finally{await new Promise(r=>server.close(r));}
});
// R214 (6 Dec 2026): the agent treats only the exact 503 {"error":"receipt_unavailable"} (close_unavailable) to a write as
// not sent (receipt_api.unavailable). Pinned here: that answer comes only from a fault before COMMIT started (the
// transaction rolled back); a COMMIT fault answers *_outcome_unknown; the status and quote GETs share the *_unavailable codes.
test('R214 contract pin: a pre-COMMIT fault is 503 *_unavailable as application/json; a COMMIT fault is *_outcome_unknown',async()=>{
 const policy={environment:'dev',audience:'https://command.invalid',callerEmail:'agent@example.invalid',callerSubject:actor.subject,automaticPartnerId:'auto',reviewerPartnerIds:['reviewer']};
 let failAt=null;const calls=[];
 const busy=Object.assign(Error('Analytics refresh is busy; sync and retry'),{code:'P0001'});
 const pool={connect:async()=>({query:async(sql)=>{calls.push(sql);
  if(failAt&&sql.includes(failAt))throw busy;
  if(sql.includes('FROM public."Partners"'))return{rows:[{id:'reviewer',email:actor.loginEmail,reviewer:true,enabled:true,matches:'1'}]};
  if(sql.includes('pwa_submit_agent'))return{rows:[{value:{kind:'recorded',reviewId,financialMatch:true,originalOutcome:{status:'posted',paymentId:'pwa:'+requestId}}}]};
  if(sql.includes('pwa_submit_operation_v2'))return{rows:[{value:{kind:'recorded',originalOutcome:{status:'applied',code:null,result:{operation:'loan.close',targetId:'L-1',paymentId:'pwa:'+closeId}}}}]};
  return{rows:[]};},release(){}})};
 const handler=createAgentReceiptHandler({next:(_req,res)=>{res.writeHead(401);res.end();},policy,pool,guardConnection:async()=>{},afterCommit:async()=>{},
  verifyOidc:async()=>({aud:policy.audience,iss:'https://accounts.google.com',email:policy.callerEmail,sub:actor.subject,email_verified:true,exp:Date.now()/1000+60,iat:Date.now()/1000})});
 const server=createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const request=(path,body)=>fetch(origin+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer test','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const answer=async(response,status,text)=>{assert.equal(response.status,status);assert.equal(response.headers.get('content-type'),'application/json');assert.equal(await response.text(),text);};
 try{
  const receipt=()=>request('/internal/agent/receipt-payments',{command,actorPartnerId:'reviewer'});
  const close=()=>request('/internal/agent/loan-closes',{command:closeCommand,actorPartnerId:'reviewer'});
  failAt='pwa_submit_agent_receipt_v1';await answer(await receipt(),503,'{"error":"receipt_unavailable"}');assert.ok(calls.includes('ROLLBACK'));
  failAt='pwa_submit_operation_v2';await answer(await close(),503,'{"error":"close_unavailable"}');
  failAt='COMMIT';await answer(await receipt(),503,'{"error":"receipt_outcome_unknown"}');await answer(await close(),503,'{"error":"close_outcome_unknown"}');
  // The GETs answer the same *_unavailable codes (why the agent requires a POST without a request id).
  failAt='pwa_agent_receipt_status_v1';await answer(await request('/internal/agent/receipt-payments/'+requestId),503,'{"error":"receipt_unavailable"}');
  failAt='pwa_operation_status_v2';await answer(await request('/internal/agent/loan-closes/'+closeId),503,'{"error":"close_unavailable"}');
  failAt='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';await answer(await request('/internal/agent/loan-closes/quote/L-1'),503,'{"error":"close_unavailable"}');
  failAt=null;assert.equal((await receipt()).status,200);
 }finally{await new Promise(r=>server.close(r));}
});
