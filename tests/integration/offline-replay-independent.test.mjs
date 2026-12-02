import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {disposablePool} from '../../scripts/rehearsal/disposable-pool.mjs';
import {seedPaymentFixture} from '../../scripts/rehearsal/payment-fixture.mjs';
import {planApplicationRole,reconcileApplicationRole} from '../../scripts/database/app-role-policy.mjs';
import {attestDisposableApplicationTarget} from '../../services/payment-command/application-target.mjs';
import {createApplicationRoleCommandStore} from '../../services/payment-command/store.mjs';
import {canonicalDeltaValue} from '../../services/api/offline-dataset-delta.mjs';
import {applyDatasetPatch,deltaMovesRows,deltaScopeMoves} from '../../services/lib/offline-dataset-digest.mjs';
import {OWNER_EMAIL} from '../../services/lib/identity.mjs';
import {migrationHead} from '../migration-head.mjs';
// R197 (evidence for the reconciliation mismatches): operation replay on the migration head, through the real application
// role and the command store (receiving group harness: PAYMENT_REHEARSAL_*; never DEV or PROD; synthetic data only).
// Real operations run through the command functions (store.submit, store.operation), not raw SQL. A client holding
// the previous bundle takes the server's answer after each operation (a delta applied with the shared patch code, or
// the walk the server falls back to), with no walk of its own in between. After every operation its bundle is compared
// with a fresh walk, key by key; a difference is reported by operation, key and field names (never values).
// Driven here: payment receive and posting, payment.delete, loan.create, charge.create, loan.close, loan.rollover,
// expense.create. Not driven here (each needs its own fixture and plan; named in the R197 change note): payment.correct,
// a rebate settlement with allocation rows and a second partial settlement, the agent's receipt-payments posting,
// auto-assign, and a pinned day change inside the sequence (tests/integration/offline-day-change-lab.test.mjs covers
// a day change combined with row changes).
let admin,app,store,fixture,today;const user='mw_app_dev_r197_replay';
const principal={ok:true,email:OWNER_EMAIL,subject:'r197-replay-owner'};
before(async()=>{
 const head=migrationHead();
 admin=await disposablePool(head);await admin.query(`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);await admin.query(`GRANT mw_app_dev TO ${user}`);
 const c=await admin.connect();try{const plan=await planApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']});assert.deepEqual(plan.violations,[]);await reconcileApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']},{apply:true})}finally{c.release()}
 app=new pg.Pool({host:'127.0.0.1',port:Number(process.env.PAYMENT_REHEARSAL_PORT),database:'payment_rehearsal',user,password:'',max:6});
 const proof=await attestDisposableApplicationTarget({adminPool:admin,expectedDirectory:process.env.PAYMENT_REHEARSAL_DIRECTORY,runtimeUser:user,expectedVersion:head});
 store=createApplicationRoleCommandStore({pool:app,targetAttestation:proof,ownerTesting:true});
 fixture=await seedPaymentFixture(admin,'R197-RP');await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',[OWNER_EMAIL,fixture.actorId]);
 await admin.query(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('R197-CAPITAL',$1,current_date,'Contribution',900000::money)`,[fixture.actorId]);
 if(!(await admin.query('SELECT 1 FROM public."Statistics"')).rowCount)await admin.query(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('r197-statistics','r197')`);
 today=(await admin.query("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS day")).rows[0].day;
});
after(async()=>{await app?.end();await admin?.end()});
const plain=value=>JSON.parse(JSON.stringify(canonicalDeltaValue(value)));
const ask=async(domain,input)=>{const answer=await store.offlineDataset(principal,domain,undefined,{protocol:3,input});assert.equal(answer.status,200,domain+' '+JSON.stringify(answer).slice(0,300));return answer};
/** An answer's patches with their values (inline, the rest by need requests), as a client applies them. */
async function hydrated(domain,request,answer){
 const values={...answer.values},refs=[...new Set(answer.patches.flatMap(patch=>patch.refs))];
 for(let missing=refs.filter(ref=>!(ref in values));missing.length;missing=refs.filter(ref=>!(ref in values))){const before=Object.keys(values).length;Object.assign(values,(await ask(domain,{...request,need:missing.slice(0,2048)})).values);assert.ok(Object.keys(values).length>before,domain+': need answer')}
 return answer.patches.map(patch=>({...patch,value:['append','upsert','replaceWhere'].includes(patch.mode)?patch.refs.map(ref=>structuredClone(values[ref])):structuredClone(values[patch.refs[0]])}));
}
async function walk(domain){
 const data={};let cursor=null,changes=null;
 for(let step=0;step<2000;step++){
  const request={cursor,need:[],sourceVersion:null,acceptChanged:true,inlineValues:true},answer=await ask(domain,request);changes??=answer.changes??null;
  for(const patch of await hydrated(domain,request,answer))applyDatasetPatch(data,patch);
  if(answer.complete)return {data:plain(data),sourceVersion:answer.sourceVersion,changes};cursor=answer.nextCursor;
 }
 throw Error('Walk did not complete');
}
/** What a client does with the server's answer to the bundle it holds. */
async function refresh(domain,state){
 const request={cursor:null,need:[],sourceVersion:state.sourceVersion,acceptChanged:true,since:state.changes,inlineValues:true,rowDeltas:true},answer=await ask(domain,request);
 if(answer.unchanged)return {kind:'unchanged',state};
 if(answer.schemaVersion!==4||answer.dayChange)return {kind:'walk',state:await walk(domain)};
 const patches=await hydrated(domain,request,answer);
 if(deltaMovesRows(state.data,patches)||deltaScopeMoves(state.data,answer.scope))return {kind:'walk (rows moved)',state:await walk(domain)};
 const data=structuredClone(state.data);for(const patch of patches)applyDatasetPatch(data,patch);
 return {kind:'delta',state:{data:plain(data),sourceVersion:answer.sourceVersion,changes:answer.changes}};
}
const rowId=row=>row?.id??row?.eventId??(row?.borrowerId!==undefined?row.borrowerId+'/'+row?.month:JSON.stringify(row));
/** Differences by key: the number of rows and the field names that differ; never an id or a value. */
function differences(left,right){
 const out=[];
 for(const key of [...new Set([...Object.keys(left),...Object.keys(right)])].sort()){
  const a=left[key],b=right[key];if(JSON.stringify(a)===JSON.stringify(b))continue;
  if(Array.isArray(a)&&Array.isArray(b)){
   const index=list=>new Map(list.map(row=>[rowId(row),row])),ia=index(a),ib=index(b),ids=[...new Set([...ia.keys(),...ib.keys()])].filter(id=>JSON.stringify(ia.get(id))!==JSON.stringify(ib.get(id)));
   const fields=new Set();for(const id of ids){const x=ia.get(id)??{},y=ib.get(id)??{};if(!ia.has(id))fields.add('(row only in the walk)');else if(!ib.has(id))fields.add('(row only in the delta bundle)');else for(const field of Object.keys({...x,...y}))if(JSON.stringify(x[field])!==JSON.stringify(y[field]))fields.add(field)}
   out.push(ids.length?`${key}: ${ids.length} row(s), fields ${[...fields].sort().join(', ')}`:`${key}: order only`);
  }else if(a&&b&&typeof a==='object'){const entries=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(name=>JSON.stringify(a[name])!==JSON.stringify(b[name])),fields=new Set();
   for(const name of entries){const x=a[name],y=b[name];if(x&&y&&typeof x==='object'&&typeof y==='object'&&!Array.isArray(x))for(const field of Object.keys({...x,...y}))if(JSON.stringify(x[field])!==JSON.stringify(y[field]))fields.add(field)}
   out.push(`${key}: ${entries.length} entr${entries.length===1?'y':'ies'}${fields.size?', fields '+[...fields].sort().join(', '):''}`)}
  else out.push(`${key}: differs`);
 }
 return out;
}
const applied=async command=>{const result=await store.operation(principal,command);assert.equal(result.originalOutcome?.status,'applied',command.operation+' '+JSON.stringify(result).slice(0,400));return result};
const operation=(name,targetId,inputs,expectedVersion=null,predecessorRequestId=null)=>({requestId:randomUUID(),operation:name,targetId,expectedVersion,predecessorRequestId,receiptId:null,inputs});
let serial=0;
/** A borrower with a daily-interest loan and two unpaid charges (the default-loss lab's worked example). */
async function interestLoan(){
 const n=++serial,borrower='R197-B'+n,loan='R197-L'+n;
 await admin.query('INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES($1,$2,$3)',[borrower,'SYNTHETIC REPLAY '+n,'Replay '+n]);
 await admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval") VALUES($1,$2,$3,$4::date-7,10000::money,'ยังไม่ปิดยอด','ดอกเบี้ยรายวัน',false,300::money,3)`,[loan,borrower,fixture.lendingAccountId,today]);
 await admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") SELECT $1||x.s,$1,$2::date+x.d,0::money,900::money FROM (VALUES('-C1',-4),('-C2',-1)) x(s,d)`,[loan,today]);
 await admin.query(`UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=$1`,[loan]);
 return {borrower,loan};
}
/** The rollover lab's instalment loan: 10,000 at 500 a day over 25 days, day 18, days 1 to 18 charged and repaid. */
async function instalmentLoan(){
 const n=++serial,borrower='R197-B'+n,loan='R197-L'+n;
 await admin.query('INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES($1,$2,$3)',[borrower,'SYNTHETIC ROLLOVER '+n,'Rollover '+n]);
 await admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Transfer Fee","Loan Status","Loan Type","Due Date","Daily Payment Amount","Auto Charge Enabled","Interest Payment Interval","Defaulted") VALUES($1,$2,$3,$4::date-17,10000::money,1000::money,'ยังไม่ปิดยอด','ผ่อนชำระรายวัน',$4::date+7,500::money,false,1,false)`,[loan,borrower,fixture.lendingAccountId,today]);
 for(let k=1;k<=18;k++){const charge=(k===1?'fd6:':'cg8:'+k+':')+loan;
  await admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,$3::date-18+$4::integer,400::money,$5::money)`,[charge,loan,today,k,k===1?1100:100]);
  await admin.query(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES($1,$2,$3,$4::date-18+$5::integer,400::money,$6::money)`,['rp:'+charge,loan,charge,today,k,k===1?1100:100])}
 await admin.query('UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=$1',[loan]);
 return {borrower,loan};
}
test('R197 after each real operation the delta-applied bundle equals a fresh walk (records, collection, cash), with no walk between the deltas',async()=>{
 const a=await interestLoan(),b=await interestLoan(),rolled=await instalmentLoan(),domains=['records','collection','cash'];
 const held=Object.fromEntries(await Promise.all(domains.map(async domain=>[domain,await walk(domain)]))),findings=[],lines=[];
 /** Runs one operation, then refreshes each domain's held bundle from the server's answer and compares it with a walk. */
 const step=async(name,run)=>{
  const value=await run();
  for(const domain of domains){const result=await refresh(domain,held[domain]),fresh=await walk(domain),diff=differences(result.state.data,fresh.data);
   lines.push(`${name} / ${domain}: ${result.kind}; ${diff.length?'DIFFERENCE '+diff.join(' | '):'equal'}`);if(diff.length)findings.push(`${name} / ${domain} (${result.kind}): ${diff.join(' | ')}`);
   // The held bundle goes on as the client would hold it (the delta-applied one), so a later difference can build on it.
   held[domain]=result.state}
  return value;
 };
 let paymentId;
 await step('payment receive and posting',async()=>{
  const charge=a.loan+'-C1',date=(await admin.query('SELECT "Charge Date"::text AS d FROM "Charges" WHERE "Row ID"=$1',[charge])).rows[0].d;
  const posted=await store.submit(principal,{schemaVersion:6,requestId:randomUUID(),borrowerId:a.borrower,amountReceived:'900',paymentDate:today,paymentMethod:'Cash',cashAccountId:fixture.receivingAccountId,notes:null,receiptId:null,allocations:[{chargeId:charge,principal:'0',interest:'900',expectedPrincipalRemaining:'0',expectedInterestRemaining:'900',chargeDate:date}]});
  assert.equal(posted.originalOutcome?.status,'posted',JSON.stringify(posted).slice(0,400));paymentId=posted.originalOutcome.paymentId});
 await step('charge.create',()=>applied(operation('charge.create',randomUUID(),{loanId:b.loan,chargeDate:today,principalDue:'0',interestDue:'9',notes:null})));
 await step('expense.create',()=>applied(operation('expense.create',randomUUID(),{expenseDate:today,category:'Other / อื่น ๆ',amount:'15',payeeName:'Synthetic replay',relatedBorrowerId:null,relatedLoanId:null,notes:null,paidByAccountId:null})));
 await step('loan.create',()=>applied(operation('loan.create',randomUUID(),{borrowerId:b.borrower,loanDate:today,principal:'100',transferFee:'2',disbursingAccountId:fixture.lendingAccountId,type:'กำหนดวันชำระ',dueDate:new Date(Date.parse(today+'T00:00:00Z')+7*86400000).toISOString().slice(0,10),dailyPayment:null,fixedInterest:'15',currentDailyInterest:null,paymentInterval:1,arrangement:'replay',autoChargeEnabled:false})));
 await step('payment.delete',async()=>{const preview=(await store.paymentRecord(principal,paymentId,{preview:true})).item;assert.ok(preview?.sourceVersion,'payment preview');return applied(operation('payment.delete',paymentId,{},preview.sourceVersion,preview.predecessorRequestId))});
 await step('loan.close',async()=>{const preview=await store.loanClosePreview(principal,a.loan);assert.equal(preview.status,200,JSON.stringify(preview).slice(0,300));
  return applied(operation('loan.close',a.loan,{paymentDate:preview.businessDate,cashAccountId:fixture.receivingAccountId,paymentMethod:'Cash',notes:'replay close',expectedAmount:preview.amount,expectedPlanHash:preview.planHash},preview.sourceVersion))});
 await step('loan.rollover',async()=>{const preview=await store.loanRolloverPreview(principal,rolled.loan,{});assert.equal(preview.status,200,JSON.stringify(preview).slice(0,300));
  return applied(operation('loan.rollover',randomUUID(),{borrowerId:rolled.borrower,loanDate:preview.businessDate,principal:'10000',transferFee:'1000',disbursingAccountId:fixture.lendingAccountId,type:'ผ่อนชำระรายวัน',dueDate:new Date(Date.parse(preview.businessDate+'T00:00:00Z')+24*86400000).toISOString().slice(0,10),dailyPayment:'500',fixedInterest:null,currentDailyInterest:null,paymentInterval:1,arrangement:'Rollover of loan '+rolled.loan,autoChargeEnabled:true,sourceLoanId:rolled.loan,sourceExpectedVersion:preview.source.version,penalty:preview.penalty,expectedSettlement:preview.quote?.settlement??'1',expectedPlanHash:preview.quote?.planHash??'0'.repeat(64)}))});
 console.log(lines.join('\n'));
 assert.deepEqual(findings,[],'operations whose delta-applied bundle differs from a walk');
 assert.ok(lines.some(line=>line.includes(': delta;')),'at least one operation was answered with a delta');
});
// R197 (Chase on 78659f6f): the dataset read transaction runs with SET LOCAL jit=off, under the real application role,
// and the setting ends with the transaction: nothing stays on the pooled connection.
test('R197 a dataset request sets jit off for its transaction only: two requests on one pooled connection, then the default again',async()=>{
 const single=new pg.Pool({host:'127.0.0.1',port:Number(process.env.PAYMENT_REHEARSAL_PORT),database:'payment_rehearsal',user,password:'',max:1}),statements=[];
 try{
  // Every statement of the pool's one connection is recorded.
  single.on('connect',client=>{const query=client.query.bind(client);client.query=(...call)=>{if(typeof call[0]==='string')statements.push(call[0]);return query(...call)}});
  assert.equal((await single.query('SHOW jit')).rows[0].jit,'on','the database keeps the PostgreSQL default');
  const proof=await attestDisposableApplicationTarget({adminPool:admin,expectedDirectory:process.env.PAYMENT_REHEARSAL_DIRECTORY,runtimeUser:user,expectedVersion:migrationHead()});
  const one=createApplicationRoleCommandStore({pool:single,targetAttestation:proof,ownerTesting:true});
  for(const [protocol,input] of [[3,{cursor:null,need:[],sourceVersion:null,acceptChanged:true,inlineValues:true}],[2,undefined]]){
   const mark=statements.length,answer=await one.offlineDataset(principal,'records',undefined,{protocol,...(input?{input}:{}),cursor:null});assert.equal(answer.status,200,JSON.stringify(answer).slice(0,300));
   const sent=statements.slice(mark),begin=sent.findIndex(sql=>sql.startsWith('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')),jit=sent.indexOf('SET LOCAL jit=off'),first=sent.findIndex(sql=>sql.startsWith('SELECT to_char(CURRENT_TIMESTAMP'));
   assert.ok(begin>=0&&jit>begin&&first>jit,`protocol ${protocol}: SET LOCAL jit=off is sent inside the transaction, before the first dataset read`);assert.equal(sent.filter(sql=>sql==='SET LOCAL jit=off').length,1);
   // The same connection (the pool has one): back to the database default once the transaction ended.
   assert.equal((await single.query('SHOW jit')).rows[0].jit,'on',`protocol ${protocol}: nothing stays set on the pooled connection`);
  }
  // A reconciliation request runs in the same helper.
  const mark=statements.length,walked=await walk('cash'),{datasetDigests}=await import('../../services/lib/offline-dataset-digest.mjs'),{createHash}=await import('node:crypto');
  const answer=await one.offlineDataset(principal,'cash',undefined,{protocol:3,input:{reconcile:true,sourceVersion:walked.sourceVersion,digests:await datasetDigests(walked.data,text=>createHash('sha256').update(text).digest('hex'))}});
  assert.equal(answer.status,200);assert.ok(['match','mismatch'].includes(answer.result),answer.result);assert.ok(statements.slice(mark).includes('SET LOCAL jit=off'));assert.equal((await single.query('SHOW jit')).rows[0].jit,'on');
 }finally{await single.end()}
});
