import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {disposablePool} from '../../scripts/rehearsal/disposable-pool.mjs';
import {seedPaymentFixture} from '../../scripts/rehearsal/payment-fixture.mjs';
import {planApplicationRole,reconcileApplicationRole} from '../../scripts/database/app-role-policy.mjs';
import {attestDisposableApplicationTarget} from '../../services/payment-command/application-target.mjs';
import {createApplicationRoleCommandStore} from '../../services/payment-command/store.mjs';
import {OWNER_EMAIL} from '../../services/lib/identity.mjs';
import {migrationHead} from '../migration-head.mjs';
import {readLoanRelated} from '../../services/business/loan-related.mjs';
import {readChargeRecord} from '../../services/business/charges.mjs';
import {readCashOverview} from '../../services/business/cash.mjs';
import {readAnalyticsOverview} from '../../services/business/management-analytics.mjs';
import {readReferrerRecord} from '../../services/business/referrers.mjs';
import {collectionCteFor} from '../../services/api/collection-read-contract.mjs';
// R243 V174: money received on a written-off principal is a loss recovery, posted, corrected and removed with its payment,
// through the real application role and the payment and operation routes on the migration head. The base case: principal
// 10,000 with 4,000 repaid, the remaining 6,000 written off with the unpaid charges kept, then the kept charge (principal
// 1,000, interest 100) is paid. Every assertion reads committed rows. Synthetic data only.
let admin,app,store,fixture,today;const user='mw_app_dev_r243_fixture';
const principal={ok:true,email:OWNER_EMAIL,subject:'r243-recovery-owner'};
const day=async offset=>(await admin.query("SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date+$1::integer)::text AS day",[offset])).rows[0].day;
const lossId=(loan,date)=>`df10:${loan.length}:${loan}:${date}`,recoveryId=(payment,loan)=>`df10:r:${payment.length}:${payment}:${loan}`;
const version=async loan=>(await admin.query('SELECT public.pwa_loan_version_v2($1) AS v',[loan])).rows[0].v;
async function operation(name,targetId,inputs,expectedVersion,predecessorRequestId=null){
 const value=await store.operation(principal,{requestId:randomUUID(),operation:name,targetId,expectedVersion,predecessorRequestId,receiptId:null,inputs});
 assert.ok(value.originalOutcome,JSON.stringify(value));return value.originalOutcome;
}
const loanOperation=async(name,loan,inputs)=>operation(name,loan,inputs,await version(loan));
const applied=outcome=>{assert.equal(outcome.status,'applied',JSON.stringify(outcome));return outcome};
const refused=(outcome,code)=>assert.deepEqual([outcome.status,outcome.code],['rejected',code],JSON.stringify(outcome));
const writeOff=async(loan,amount,keepCharges=true)=>applied(await loanOperation('loan.default',loan,{businessDate:today,amount:String(amount),keepCharges}));
const undo=loan=>loanOperation('loan.undo-default',loan,{});
async function loan(id,charges,{principal:amount=10000,borrower=fixture.borrowerId}={}){
 await admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval")
  VALUES($1,$2,$3,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date-20,$4::numeric::money,'ยังไม่ปิดยอด','ดอกเบี้ยรายวัน',false,300::money,3)`,[id,borrower,fixture.lendingAccountId,amount]);
 for(const [suffix,offset,p,i] of charges)await charge(id+suffix,id,offset,p,i);
 await admin.query(`UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=$1`,[id]);
}
const charge=(id,loanId,offset,p,i)=>admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date+$3::integer,$4::numeric::money,$5::numeric::money)`,[id,loanId,offset,p,i]);
// One posted payment over charge lines [charge, principal, interest], expected remainders read as the app does.
async function planLines(lines,excluding=null){
 const allocations=[];
 for(const [id,p,i] of lines){
  const row=(await admin.query(`SELECT c."Charge Date"::text AS d,(c."Principal Due"::numeric-coalesce(sum(r."Principal Paid"::numeric),0))::numeric(20,0)::text AS p,(c."Interest Due"::numeric-coalesce(sum(r."Interest Paid"::numeric),0))::numeric(20,0)::text AS i
   FROM "Charges" c LEFT JOIN "Repayments" r ON r."Ref Charges"=c."Row ID" AND r."Ref Payment" IS DISTINCT FROM $2 WHERE c."Row ID"=$1 GROUP BY c."Row ID"`,[id,excluding])).rows[0];
  allocations.push({chargeId:id,principal:String(p),interest:String(i),expectedPrincipalRemaining:row.p,expectedInterestRemaining:row.i,chargeDate:row.d});
 }
 return {allocations,amount:String(lines.reduce((sum,[,p,i])=>sum+p+i,0))};
}
async function pay(lines,{offset=0,borrower=fixture.borrowerId}={}){
 const {allocations,amount}=await planLines(lines);
 // The payment command posts on today only: an earlier receipt goes in as a source row, posted by the other engine
 // (post_payment_legacy_v59: interest first, then principal, on one charge), so both engines are covered.
 if(offset<0){
  assert.equal(lines.length,1);const id=randomUUID();
  await admin.query(`INSERT INTO "Payments"("Row ID","Ref Borrower","Status","Amount Received","Payment Date","Payment Method","Allocation Method","Ref Target Charge","Ref Received By Cash Account","Created By")
   VALUES($1,$2,'Processing',$3::numeric::money,$4,'Cash','Single Partial',$5,$6,$7)`,[id,borrower,amount,await day(offset),lines[0][0],fixture.receivingAccountId,OWNER_EMAIL]);
  assert.deepEqual((await admin.query(`SELECT "Principal Paid"::numeric::integer AS p,"Interest Paid"::numeric::integer AS i FROM "Repayments" WHERE "Ref Payment"=$1`,[id])).rows,[{p:lines[0][1],i:lines[0][2]}]);
  return id;
 }
 const posted=await store.submit(principal,{schemaVersion:6,requestId:randomUUID(),borrowerId:borrower,amountReceived:amount,paymentDate:today,paymentMethod:'Cash',cashAccountId:fixture.receivingAccountId,notes:null,receiptId:null,allocations});
 assert.equal(posted.originalOutcome?.status,'posted',JSON.stringify(posted));return posted.originalOutcome.paymentId;
}
async function deletePayment(id){const item=(await store.paymentRecord(principal,id,{preview:true})).item;return operation('payment.delete',id,{},item.sourceVersion,item.predecessorRequestId)}
async function correctPayment(id,lines,{offset=0}={}){
 const {allocations,amount}=await planLines(lines,id);
 if(offset<0){await admin.query(`UPDATE "Payments" SET "Amount Received"=$2::numeric::money,"Payment Date"=$3 WHERE "Row ID"=$1`,[id,amount,await day(offset)]);return {status:'applied'}}
 const item=(await store.paymentRecord(principal,id,{preview:true})).item;
 return operation('payment.correct',id,{kind:'pwa-plan',receiptMode:'preserve',closePreparationHash:null,fields:{borrowerId:fixture.borrowerId,allocations,amountReceived:amount,paymentDate:today,paymentMethod:'Cash',cashAccountId:fixture.receivingAccountId,allocationMethod:'Selected Charges',targetChargeId:null,targetLoanId:null,notes:null}},item.sourceVersion,item.predecessorRequestId);
}
// Posted recoveries of a loan as {payment: amount}, each checked as a complete zero-cash pair; and the loan's own figures.
async function recoveries(loanId){
 const {rows}=await admin.query(`SELECT c."Row ID" AS id,c."Charge Date"::text AS date,r."Payment Date"::text AS paid,c."Principal Due"::numeric AS p,c."Interest Due"::numeric AS i,r."Principal Paid"::numeric AS rp,r."Interest Paid"::numeric AS ri,r."Ref Payment" AS ref
  FROM "Charges" c LEFT JOIN "Repayments" r ON r."Row ID"=c."Row ID" WHERE c."Ref Loans"=$1 AND starts_with(c."Row ID",'df10:r:') ORDER BY c."Charge Date",c."Row ID" COLLATE "C"`,[loanId]);
 return Object.fromEntries(rows.map(row=>{
  assert.deepEqual([row.paid,Number(row.p),Number(row.rp),Number(row.ri),row.ref],[row.date,-Number(row.i),-Number(row.i),Number(row.i),null],row.id);
  return [row.id.slice(row.id.indexOf(':',7)+1,-loanId.length-1),[Number(row.i),row.date]];
 }));
}
async function figures(loanId){
 const row=(await admin.query(`SELECT "Outstanding Principal"::numeric AS outstanding,coalesce("Default Loss Amount"::numeric,0) AS loss,"Loan Status"='ปิดยอดแล้ว' AS closed,coalesce("Defaulted",false) AS defaulted FROM "Loans" WHERE "Row ID"=$1`,[loanId])).rows[0];
 return {outstanding:Number(row.outstanding),loss:Number(row.loss),closed:row.closed,defaulted:row.defaulted};
}
const drift=async loanId=>(await admin.query('SELECT payment_id AS payment,expected::float8 AS expected,posted::float8 AS posted FROM public.default_recovery_drift_v1($1)',[loanId])).rows;
// A loss of an earlier day, as a reviewed seed (the V120 tests' form): the pair first, then the matching ledger total.
async function seedLoss(loanId,amount,offset){
 const c=await admin.connect();try{
  await c.query('BEGIN');const date=await day(offset),id=lossId(loanId,date);
  await c.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Notes") VALUES($1,$2,$3::date,$4::numeric::money,(-$4::numeric)::money,'R243 seed')`,[id,loanId,date,amount]);
  await c.query(`INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES($1,$3::date,$4::numeric::money,(-$4::numeric)::money,'R243 seed',$2,$1,$5)`,[id,loanId,date,amount,OWNER_EMAIL]);
  await c.query(`UPDATE "Loans" SET "Default Loss Amount"=(SELECT sum("Principal Due"::numeric) FROM "Charges" WHERE "Ref Loans"=$1 AND starts_with("Row ID",'df10:'))::money WHERE "Row ID"=$1`,[loanId]);
  await c.query('COMMIT');
 }catch(error){await c.query('ROLLBACK');throw error}finally{c.release()}
}
// The state a database had before V174: the posted recovery of a payment is missing. Built by the owner's own sync with
// the row removed by a rule change is impossible, so the test posts the payment while the loan has no loss and seeds the
// loss on an earlier day afterwards; the engine never saw the pair.
async function legacyPayment(loanId,lines,lossAmount,lossOffset,payOffset){const id=await pay(lines,{offset:payOffset});await seedLoss(loanId,lossAmount,lossOffset);return id}

before(async()=>{
 const head=migrationHead();
 admin=await disposablePool(head);await admin.query(`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);await admin.query(`GRANT mw_app_dev TO ${user}`);
 const c=await admin.connect();try{const plan=await planApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']});assert.deepEqual(plan.violations,[]);await reconcileApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']},{apply:true})}finally{c.release()}
 app=new pg.Pool({host:'127.0.0.1',port:Number(process.env.PAYMENT_REHEARSAL_PORT),database:'payment_rehearsal',user,password:'',max:3});
 const proof=await attestDisposableApplicationTarget({adminPool:admin,expectedDirectory:process.env.PAYMENT_REHEARSAL_DIRECTORY,runtimeUser:user,expectedVersion:head});
 store=createApplicationRoleCommandStore({pool:app,targetAttestation:proof,ownerTesting:true});
 fixture=await seedPaymentFixture(admin,'R243-PAY');await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',[OWNER_EMAIL,fixture.actorId]);
 await admin.query(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('R243-CAPITAL',$1,current_date-30,'Contribution',900000::money)`,[fixture.actorId]);
 today=await day(0);
});
after(async()=>{await app?.end();await admin?.end()});

test('a payment on a kept charge posts its recovery; correcting it follows the amount; deleting it removes the recovery',async()=>{
 const id='R243-A';await loan(id,[['-P',-12,4000,0],['-C1',-6,1000,100],['-C2',-3,0,900]]);
 await pay([[id+'-P',4000,0]],{offset:-10});await seedLoss(id,6000,-4);
 assert.deepEqual(await figures(id),{outstanding:0,loss:6000,closed:false,defaulted:false});
 const payment=await pay([[id+'-C1',1000,100]],{offset:-2}),paid=await day(-2);
 assert.deepEqual(await recoveries(id),{[payment]:[1000,paid]});
 assert.deepEqual(await figures(id),{outstanding:0,loss:5000,closed:false,defaulted:false});
 assert.equal((await admin.query(`SELECT "Current Daily Interest"::numeric::float8 AS v FROM "Loans" WHERE "Row ID"=$1`,[id])).rows[0].v,0,'nothing outstanding earns nothing');
 const events=(await admin.query(`SELECT sum("Income"::numeric)::float8 AS income,sum("Principal Write-offs"::numeric)::float8 AS net FROM reporting_income_events WHERE "Date"=$1::date AND "Event ID" LIKE '%'||$2||'%'`,[paid,payment])).rows[0];
 assert.deepEqual([events.income,events.net],[100,-1000],'gross interest 100, write-offs reduced by 1,000');
 applied(await correctPayment(payment,[[id+'-C1',400,100]],{offset:-2}));
 assert.deepEqual(await recoveries(id),{[payment]:[400,paid]});assert.equal((await figures(id)).loss,5600);
 // Moving the payment moves its recovery.
 applied(await correctPayment(payment,[[id+'-C1',400,100]],{offset:-1}));
 assert.deepEqual(await recoveries(id),{[payment]:[400,await day(-1)]});
 // An edit that leaves only interest leaves no recovery.
 applied(await correctPayment(payment,[[id+'-C1',0,100]],{offset:-1}));
 assert.deepEqual(await recoveries(id),{});assert.equal((await figures(id)).loss,6000);
 applied(await correctPayment(payment,[[id+'-C1',1000,100]],{offset:-2}));
 applied(await deletePayment(payment));assert.deepEqual(await recoveries(id),{});
 // The same through the app's own commands, today.
 const now=await pay([[id+'-C1',1000,100]]);assert.deepEqual(await recoveries(id),{[now]:[1000,today]});
 applied(await correctPayment(now,[[id+'-C1',300,100]]));assert.deepEqual(await recoveries(id),{[now]:[300,today]});assert.equal((await figures(id)).loss,5700);
 applied(await deletePayment(now));
 assert.deepEqual(await recoveries(id),{});assert.deepEqual(await figures(id),{outstanding:0,loss:6000,closed:false,defaulted:false});
 assert.deepEqual(await drift(id),[]);
});

test('partial write-off: live principal is repaid first, and a recovery never passes the loss',async()=>{
 const id='R243-B';await loan(id,[['-P',-12,4000,0],['-C1',-6,1000,0],['-C2',-5,3500,0],['-C3',-3,1500,0]]);
 await pay([[id+'-P',4000,0]],{offset:-10});await seedLoss(id,2000,-7);
 assert.equal((await figures(id)).outstanding,4000);
 const first=await pay([[id+'-C1',1000,0]],{offset:-4});assert.deepEqual(await recoveries(id),{},'still live principal');
 const second=await pay([[id+'-C2',3500,0]],{offset:-3});
 assert.deepEqual(await recoveries(id),{[second]:[500,await day(-3)]});assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[0,1500]);
 const third=await pay([[id+'-C3',1500,0]],{offset:-1});
 assert.deepEqual(await recoveries(id),{[second]:[500,await day(-3)],[third]:[1500,await day(-1)]});
 assert.deepEqual(await figures(id),{outstanding:0,loss:0,closed:true,defaulted:false},'the whole loss is back and every charge is paid: the last payment closes the loan');
 // The first payment falls by 600: 600 less was recovered, taken from the payments after it.
 applied(await correctPayment(first,[[id+'-C1',400,0]],{offset:-4}));
 assert.deepEqual(await recoveries(id),{[third]:[1400,await day(-1)]});
 assert.deepEqual(await figures(id),{outstanding:0,loss:600,closed:false,defaulted:false},'an unpaid charge again: reopened, nothing negative');
 assert.deepEqual(await drift(id),[]);
});

test('principal above the loan never raises a recovery above the loss',async()=>{
 const id='R243-CAP';await loan(id,[['-C1',-6,5000,0]],{principal:3000});await seedLoss(id,1000,-5);
 const payment=await pay([[id+'-C1',5000,0]],{offset:-2});
 assert.deepEqual(await recoveries(id),{[payment]:[1000,await day(-2)]});
 assert.deepEqual([(await figures(id)).loss,(await figures(id)).outstanding],[0,-2000]);
});

test('hold: a payment from before V174 stays as it was until the correction posts it',async()=>{
 const id='R243-H';await loan(id,[['-P',-12,4000,0],['-C1',-8,1000,0],['-C2',-6,500,0],['-C3',-3,0,300]]);
 await pay([[id+'-P',4000,0]],{offset:-10});
 const old=await legacyPayment(id,[[id+'-C1',1000,0]],6000,-9,-7);
 assert.deepEqual(await drift(id),[{payment:old,expected:1000,posted:0}]);assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[-1000,6000]);
 const next=await pay([[id+'-C2',500,0]],{offset:-2});
 assert.deepEqual(await recoveries(id),{[next]:[500,await day(-2)]},'only the new payment is posted');
 assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[-1000,5500]);assert.deepEqual(await drift(id),[{payment:old,expected:1000,posted:0}]);
 // Editing and deleting the new payment leaves the old one alone too.
 applied(await correctPayment(next,[[id+'-C2',200,0]],{offset:-2}));assert.deepEqual(await recoveries(id),{[next]:[200,await day(-2)]});
 applied(await deletePayment(next));assert.deepEqual(await recoveries(id),{});assert.deepEqual(await drift(id),[{payment:old,expected:1000,posted:0}]);
 const again=await pay([[id+'-C2',500,0]],{offset:-2});
 const sync=async()=>Number((await admin.query('SELECT public.default_recovery_sync($1) AS n',[id])).rows[0].n);
 assert.equal(await sync(),1);
 assert.deepEqual(await recoveries(id),{[old]:[1000,await day(-7)],[again]:[500,await day(-2)]});
 assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[0,4500]);
 const rows=async()=>(await admin.query(`SELECT md5(string_agg(to_jsonb(c)::text,'' ORDER BY c."Row ID")) AS v FROM "Charges" c WHERE c."Ref Loans"=$1`,[id])).rows[0].v,before=await rows();
 assert.equal(await sync(),0,'a second run changes nothing');assert.equal(await rows(),before);
 // The correction's row belongs to its payment: deleting the payment removes it.
 applied(await deletePayment(old));assert.deepEqual(await recoveries(id),{[again]:[500,await day(-2)]});assert.equal((await figures(id)).loss,5500);
});

test('hold: editing an old payment itself posts its recovery with the edit',async()=>{
 const id='R243-HE';await loan(id,[['-P',-12,4000,0],['-C1',-8,1000,0],['-C2',-3,0,300]]);
 await pay([[id+'-P',4000,0]],{offset:-10});const old=await legacyPayment(id,[[id+'-C1',1000,0]],6000,-9,-7);
 applied(await correctPayment(old,[[id+'-C1',700,0]],{offset:-7}));
 assert.deepEqual(await recoveries(id),{[old]:[700,await day(-7)]});assert.deepEqual(await drift(id),[]);
});

test('Undo Default is refused while part of the loss is recovered and works after the payment is deleted; one of two losses',async()=>{
 const id='R243-U';await loan(id,[['-P',-12,4000,0],['-C1',-6,1000,100],['-C2',-3,0,900]]);
 await pay([[id+'-P',4000,0]],{offset:-10});await seedLoss(id,2000,-5);await writeOff(id,4000);
 const payment=await pay([[id+'-C1',1000,100]]);
 assert.deepEqual(await recoveries(id),{[payment]:[1000,today]},'a payment on the day of a loss counts after it');
 refused(await undo(id),'dependency_conflict');assert.equal((await figures(id)).loss,5000);
 applied(await deletePayment(payment));
 applied(await undo(id));assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[4000,2000],'the latest loss only');
 // With live principal again, the same payment is an ordinary repayment.
 const live=await pay([[id+'-C1',1000,100]]);assert.deepEqual(await recoveries(id),{});
 applied(await undo(id));assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[5000,0]);
 refused(await undo(id),'record_requires_reconciliation');
 assert.ok(live);
});

test('a loss after a payment of the same day leaves that payment an ordinary repayment',async()=>{
 const id='R243-S';await loan(id,[['-C1',-6,1000,0],['-C2',-3,2000,0]]);
 await pay([[id+'-C1',1000,0]]);await writeOff(id,9000);
 assert.deepEqual(await recoveries(id),{});assert.deepEqual(await figures(id),{outstanding:0,loss:9000,closed:false,defaulted:false});
 // Two payments of one day after it: each its own.
 const a=await pay([[id+'-C2',700,0]]),b=await pay([[id+'-C2',1300,0]]);
 assert.deepEqual(await recoveries(id),Object.fromEntries([[a,[700,today]],[b,[1300,today]]]));
 applied(await deletePayment(a));assert.deepEqual(await recoveries(id),{[b]:[1300,today]});assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[0,7700]);
});

test('one payment over two written-off loans and an ordinary one posts a recovery per written-off loan',async()=>{
 const [x,y,z]=['R243-M1','R243-M2','R243-M3'];for(const id of [x,y,z])await loan(id,[['-C1',-6,1000,50],['-C2',-3,0,900]]);
 await seedLoss(x,10000,-5);await seedLoss(y,9500,-5);
 const payment=await pay([[x+'-C1',1000,50],[y+'-C1',1000,50],[z+'-C1',1000,50]]);
 assert.deepEqual([await recoveries(x),await recoveries(y),await recoveries(z)],[{[payment]:[1000,today]},{[payment]:[500,today]},{}]);
 assert.deepEqual([(await figures(x)).loss,(await figures(y)).loss,(await figures(z)).outstanding],[9000,9000,9000]);
 applied(await deletePayment(payment));assert.deepEqual([await recoveries(x),await recoveries(y)],[{},{}]);
});

test('a back-dated or edited earlier payment moves the recoveries of later payments; nothing goes below zero',async()=>{
 const id='R243-E';await loan(id,[['-P',-12,4000,0],['-C1',-6,3000,0],['-C2',-5,2000,0],['-C3',-3,0,300]]);
 const base=await pay([[id+'-P',4000,0]],{offset:-10});await seedLoss(id,4000,-7);
 const later=await pay([[id+'-C1',3000,0]],{offset:-2});assert.deepEqual(await recoveries(id),{[later]:[1000,await day(-2)]});
 const middle=await pay([[id+'-C2',1500,0]],{offset:-4});
 assert.deepEqual(await recoveries(id),{[later]:[2500,await day(-2)]},'1,500 of live principal is repaid earlier, so the later payment recovers more');
 assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[0,1500]);
 applied(await correctPayment(middle,[[id+'-C2',500,0]],{offset:-4}));assert.deepEqual(await recoveries(id),{[later]:[1500,await day(-2)]});
 applied(await correctPayment(middle,[[id+'-C2',2000,0]],{offset:-4}));assert.deepEqual(await recoveries(id),{[later]:[3000,await day(-2)]});
 // Paid before the loss: the loss then covers principal already repaid, which is recovered on the loss date.
 const early='R243-EB';await loan(early,[['-C1',-12,4000,0],['-C2',-3,0,300]]);await seedLoss(early,10000,-5);
 const before=await pay([[early+'-C1',4000,0]],{offset:-8});
 assert.deepEqual(await recoveries(early),{[before]:[4000,await day(-5)]});assert.deepEqual([(await figures(early)).outstanding,(await figures(early)).loss],[0,6000]);
 applied(await deletePayment(base));assert.deepEqual(await recoveries(id),{},'without the 4,000 the rest repays live principal');assert.deepEqual([(await figures(id)).outstanding,(await figures(id)).loss],[1000,4000]);
 assert.deepEqual([await drift(id),await drift(early)],[[],[]]);
});

test('full recovery: the last charge closes the loan; with a charge unpaid, write off and close at 0 works and can be undone',async()=>{
 const id='R243-F';await loan(id,[['-C1',-6,10000,0],['-C2',-3,0,900]]);await seedLoss(id,10000,-5);
 const payment=await pay([[id+'-C1',10000,0]]);
 assert.deepEqual(await figures(id),{outstanding:0,loss:0,closed:false,defaulted:false});
 await writeOff(id,0,false);assert.deepEqual(await figures(id),{outstanding:0,loss:0,closed:true,defaulted:true});
 const refusal=await deletePayment(payment);assert.equal(refusal.status,'rejected');
 applied(await undo(id));assert.deepEqual(await figures(id),{outstanding:0,loss:0,closed:false,defaulted:false});assert.deepEqual(Object.keys(await recoveries(id)),[payment]);
 const last=await pay([[id+'-C2',0,900]]);assert.deepEqual(await figures(id),{outstanding:0,loss:0,closed:true,defaulted:false});
 applied(await deletePayment(last));applied(await deletePayment(payment));assert.deepEqual(await figures(id),{outstanding:0,loss:10000,closed:false,defaulted:false});
 // The same on the day of the loss itself: the write-off at 0 is its own event.
 const same='R243-F2';await loan(same,[['-C1',-6,2000,0],['-C2',-3,0,900]]);await writeOff(same,10000);
 const part=await pay([[same+'-C1',2000,0]]);await writeOff(same,0,false);assert.deepEqual(await figures(same),{outstanding:0,loss:8000,closed:true,defaulted:true});
 applied(await undo(same));assert.deepEqual(await figures(same),{outstanding:0,loss:8000,closed:false,defaulted:false});
 refused(await undo(same),'dependency_conflict');applied(await deletePayment(part));applied(await undo(same));assert.deepEqual([(await figures(same)).outstanding,(await figures(same)).loss],[10000,0]);
});

test('a recovery never raises the referral rebate: interest 8,000 with 2,000 lost and recovered pays 600',async()=>{
 await admin.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES('R243-REF','Synthetic referrer')`);
 await admin.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Ref Referrer") VALUES('R243-REFD','Synthetic referred','R243-REF')`);
 const id='R243-R',borrower='R243-REFD';await loan(id,[['-C1',-6,10000,8000]],{borrower});await seedLoss(id,2000,-5);
 const calculation={allocations:[{principal:'8000',interest:'8000'}]};
 assert.equal((await admin.query('SELECT public.pwa_referral_rebate_projection_v1($1,$2::jsonb) AS v',[id,JSON.stringify(calculation)])).rows[0].v.amount,'600');
 const payment=await pay([[id+'-C1',10000,8000]],{borrower});assert.deepEqual(await recoveries(id),{[payment]:[2000,today]});
 assert.deepEqual((await admin.query(`SELECT "Amount"::numeric::float8 AS amount,"Gross Profit Basis"::numeric::float8 AS basis FROM "Business Expenses" WHERE "Ref Related Loan"=$1`,[id])).rows,[{amount:600,basis:6000}]);
});

test('principal, charge and row edits around a recovery are refused',async()=>{
 const id='R243-G';await loan(id,[['-P',-12,4000,0],['-C1',-6,1000,100],['-C2',-3,0,900]]);await seedLoss(id,6000,-5);
 await pay([[id+'-P',4000,0]],{offset:-4});const payment=await pay([[id+'-C1',1000,100]],{offset:-2}),row=recoveryId(payment,id);
 const record=(await store.loanRecord(principal,id)).item,fields={borrowerId:record.borrowerId,loanDate:record.loanDate,principal:'12000',transferFee:record.transferFee==null?null:String(Number(record.transferFee)),disbursingAccountId:fixture.lendingAccountId,type:'ดอกเบี้ยรายวัน',dueDate:null,dailyPayment:null,fixedInterest:null,currentDailyInterest:'0',paymentInterval:3,arrangement:null,autoChargeEnabled:true};
 const edited=await store.operation(principal,{requestId:randomUUID(),operation:'loan.update',targetId:id,expectedVersion:await version(id),predecessorRequestId:null,receiptId:null,inputs:fields});
 if(edited.originalOutcome)refused(edited.originalOutcome,'dependency_conflict');else assert.fail(JSON.stringify(edited));
 await assert.rejects(admin.query(`UPDATE "Loans" SET "Principal Amount"=12000::money WHERE "Row ID"=$1`,[id]),/Loan principal cannot change while a loss recovery is posted/);
 const chargeVersion=async target=>(await admin.query('SELECT public.pwa_charge_version_v2($1) AS v',[target])).rows[0].v,date=await day(-2);
 // The owner's database functions refuse with P5B05 for the loss and its recovery alike.
 for(const target of [row,lossId(id,await day(-5))]){
  for(const [name,inputs] of [['charge.delete',{}],['charge.update',{loanId:id,chargeDate:date,principalDue:'1',interestDue:'0',lateChargeDue:'50',notes:null}]]){
   const result=await store.operation(principal,{requestId:randomUUID(),operation:name,targetId:target,expectedVersion:await chargeVersion(target),predecessorRequestId:null,receiptId:null,inputs});
   assert.deepEqual([result.originalOutcome?.status,result.originalOutcome?.code],['rejected','dependency_conflict'],name+' '+JSON.stringify(result));
  }
 }
 // The setting alone, or the application role with a row the rule does not give, writes nothing.
 for(const client of [await admin.connect(),await app.connect()])try{
  const attempts=[[`DELETE FROM "Repayments" WHERE "Row ID"=$1`,[row]],[`UPDATE "Repayments" SET "Principal Paid"=(-1)::money WHERE "Row ID"=$1`,[row]],[`UPDATE "Charges" SET "Interest Due"=1::money WHERE "Row ID"=$1`,[row]],[`UPDATE "Charges" SET "Late Charge Due"=1::money WHERE "Row ID"=$1`,[row]],
   [`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,current_date,(-5)::money,5::money)`,['df10:r:1:x:'+id,id]],
   [`INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Ref Loans","Ref Charges") VALUES($1,current_date,(-5)::money,5::money,$2,$3)`,['df10:r:1:x:'+id,id,id+'-C2']]];
  for(const setting of ['',id])for(const [text,values] of attempts){
   await client.query('BEGIN');await client.query(`SELECT set_config('business_crud.default_recovery',$1,true)`,[setting]);
   await assert.rejects(client.query(text,values),/Default posting is immutable|permission denied/,text);await client.query('ROLLBACK');
  }
 }finally{client.release()}
 // A writer without the sync's EXECUTE is refused even for the very row the rule gives.
 const held='R243-GH';await loan(held,[['-P',-12,4000,0],['-C1',-8,1000,0]]);await pay([[held+'-P',4000,0]],{offset:-10});const old=await legacyPayment(held,[[held+'-C1',1000,0]],6000,-9,-7);
 const c=await admin.connect();try{
  await c.query('BEGIN');await c.query('CREATE ROLE r243_writer');await c.query('GRANT USAGE ON SCHEMA public TO r243_writer');await c.query('GRANT ALL ON ALL TABLES IN SCHEMA public TO r243_writer');
  await c.query('SET LOCAL ROLE r243_writer');await c.query(`SELECT set_config('business_crud.default_recovery',$1,true)`,[held]);
  await assert.rejects(c.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,$3::date,(-1000)::money,1000::money)`,[recoveryId(old,held),held,await day(-7)]),/Default posting is immutable/);
 }finally{await c.query('ROLLBACK');c.release()}
});

test('service reads: the loan, its entries, the borrower, the referrer, the board and the month carry the loss and its recovery apart',async()=>{
 const id='R243-V',borrower='R243-VB',closed='R243-VC';
 await admin.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES('R243-VR','Synthetic R243 V referrer')`);
 await admin.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Ref Referrer") VALUES($1,'Synthetic R243 V','R243-VR')`,[borrower]);
 await admin.query(`INSERT INTO "Statistics"("Row ID") SELECT 'R243-ST' WHERE NOT EXISTS(SELECT 1 FROM "Statistics")`);
 const month=async()=>{const c=await admin.connect();try{const {dashboard:d}=await readCashOverview(c),{metrics:m}=await readAnalyticsOverview(c);
  return Object.fromEntries(Object.entries({...d,...m}).filter(([,v])=>v!==null&&/^-?[0-9.]+$/.test(v)).map(([k,v])=>[k,Number(v)]))}finally{c.release()}};
 await loan(closed,[['-C1',-8,2000,600]],{borrower,principal:2000});await pay([[closed+'-C1',2000,600]],{offset:-8,borrower});
 await loan(id,[['-P',-12,4000,1000],['-C1',-6,1000,100],['-C2',-3,0,900]],{borrower});await pay([[id+'-P',4000,1000]],{offset:-10,borrower});
 const before=await month();await writeOff(id,6000);
 const lost=(await store.loanRecord(principal,id)).item;assert.deepEqual([Number(lost.defaultLoss),lost.hasDefaultLoss,Number(lost.defaultRecovered),lost.defaultLossDate,Number(lost.lastDefaultLoss)],[6000,true,0,today,6000]);
 const payment=await pay([[id+'-C1',1000,100]],{borrower}),recovery=recoveryId(payment,id),item=(await store.loanRecord(principal,id)).item;
 assert.deepEqual([Number(item.defaultLoss),item.hasDefaultLoss,Number(item.defaultRecovered),item.defaultLossDate,Number(item.lastDefaultLoss),item.unpaidChargeCount,Number(item.unpaidChargeAmount)],[5000,true,1000,today,6000,1,900]);
 // The month: gross profit takes the interest only; the write-offs stay gross with the recovery beside them; net = gross - expenses - gross write-offs + recovered.
 const after=await month(),moved=Object.fromEntries(Object.keys(after).filter(key=>after[key]!==before[key]).map(key=>[key,after[key]-before[key]]));
 for(const [key,value] of Object.entries({operatingIncomeMtd:100,principalWriteOffsMtd:5000,principalWriteOffsGrossMtd:6000,principalRecoveriesMtd:1000,netProfitMtd:-4900,totalProfit:100,principalWriteOffs:5000,principalWriteOffsGross:6000,principalRecoveries:1000,netProfit:-4900}))assert.equal(moved[key],value,key+' '+JSON.stringify(moved));
 assert.equal(after.totalProfit-after.totalBusinessExpenses-after.principalWriteOffsGross+after.principalRecoveries,after.netProfit);
 const c=await admin.connect();try{
  const entries=(await readLoanRelated(c,id,'charges')).items;
  assert.deepEqual(Object.fromEntries(entries.map(row=>[row.id,row.entryKind])),{[recovery]:'recovery',[lossId(id,today)]:'loss',[id+'-C2']:null,[id+'-C1']:null,[id+'-P']:null});
  assert.deepEqual((await readLoanRelated(c,id,'payments')).items.map(row=>Number(row.amount)),[1100,5000],'a recovery is no payment');
  const page=await readChargeRecord(c,recovery);assert.deepEqual([page.entryKind,Number(page.principalDue),page.repayments.map(row=>[row.entryKind,Number(row.principal),row.paymentId])],['recovery',-1000,[['recovery',-1000,null]]]);
  assert.deepEqual([(await readChargeRecord(c,lossId(id,today))).entryKind,(await readChargeRecord(c,id+'-C1')).entryKind],['loss',null]);
  // The rebate estimate of the open loan: interest 1,100 less the loss 6,000 is no profit, and the recovery does not raise it.
  const accruing=(await readReferrerRecord(c,'R243-VR')).accruing??[];assert.deepEqual(accruing.filter(row=>row.loanId===id).map(row=>[Number(row.profitToDate),Number(row.estimatedRebate)]),[[-4900,0]]);
  // The Collection board: the kept charge of 900 is overdue; the loss and its recovery are no charges.
  const board=(await c.query(collectionCteFor(true)+' SELECT s.overdue_days,s.amount_remaining,(SELECT array_agg(id ORDER BY id) FROM eligible) AS ids FROM summaries s',[today,borrower])).rows;
  assert.deepEqual(board.map(row=>[row.overdue_days,Number(row.amount_remaining),row.ids]),[[3,900,[id+'-C1',id+'-C2']]]);
 }finally{c.release()}
 // Closed Loan Principal and Return on Closed Loans: the closed loan's 2,000 and its interest 600, nothing of the open one.
 const {details}=(await store.borrowerRecord(principal,borrower)).item;assert.deepEqual([Number(details.closedPrincipal),Number(details.closedInterest),Number(details.closedReturn)],[2000,600,0.3]);
 // Everything paid: the partly written-off borrower has nothing overdue and leaves the overdue group.
 await pay([[id+'-C2',0,900]],{borrower});
 assert.deepEqual((await admin.query(collectionCteFor(true)+' SELECT rank,overdue_days FROM summaries',[today,borrower])).rows,[{rank:4,overdue_days:null}]);
});

// scripts/database/Post-DefaultRecoveries.py: its transaction as the script builds it, with this cluster's name and head.
const correctionSql=(rows,{execute=false,database='payment_rehearsal',head=Number(migrationHead())}={})=>execFileSync('python3',['-c',`
import importlib.util,json,sys
spec=importlib.util.spec_from_file_location('correction',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
v=json.loads(sys.argv[2]);m.HEAD=v['head'];sys.stdout.buffer.write(m.transaction_sql(v['database'],m.expected_rows(v['rows']),'r243-correction',v['execute']).encode())`,
 fileURLToPath(new URL('../../scripts/database/Post-DefaultRecoveries.py',import.meta.url)),JSON.stringify({rows,execute,database,head})],{encoding:'utf8'});
async function correct(rows,{sabotage='',keep:commit=true,...options}={}){
 const client=await admin.connect(),notices=[],keep=notice=>notices.push(notice.message);client.on('notice',keep);
 try{await client.query('BEGIN');if(sabotage)await client.query(sabotage);await client.query(correctionSql(rows,options));await client.query(commit?'COMMIT':'ROLLBACK');
  const found=notices.filter(text=>text.startsWith('default recovery: '));assert.equal(found.length,1,JSON.stringify(notices));return JSON.parse(found[0].slice(18));
 }catch(error){await client.query('ROLLBACK');throw error}finally{client.off('notice',keep);client.release()}
}

test('the correction script posts exactly the expected recoveries, once, or nothing',async()=>{
 for(const {loan_id:id} of (await admin.query('SELECT DISTINCT loan_id FROM public.default_recovery_drift_v1()')).rows)await admin.query('SELECT public.default_recovery_sync($1)',[id]);
 assert.deepEqual((await admin.query('SELECT * FROM public.default_recovery_drift_v1()')).rows,[]);
 await admin.query(`INSERT INTO "Statistics"("Row ID") SELECT 'R243-ST' WHERE NOT EXISTS(SELECT 1 FROM "Statistics")`);
 const [a,b]=['R243-XA',"R243-X'B"],paid=await day(-7);
 for(const [id,amount] of [[a,1000],[b,300]]){await loan(id,[['-P',-12,4000,0],['-C1',-8,amount,0]]);await pay([[id+'-P',4000,0]],{offset:-10});await legacyPayment(id,[[id+'-C1',amount,0]],6000,-9,-7)}
 // Cash held needs every account's known opening, as in production.
 const opening=await admin.connect();try{await opening.query("BEGIN;SET LOCAL r008.initializing='on'");await opening.query(`INSERT INTO r008_cash_account_cutover("Ref Cash Account","Cutover At","Opening Balance","Baseline Cash In","Baseline Cash Out","Created By","Notes")
  SELECT a."Row ID",(($1::date-20)::timestamp AT TIME ZONE 'Asia/Bangkok'),50000,0,0,'r243','synthetic opening' FROM "Cash Accounts" a WHERE NOT EXISTS(SELECT 1 FROM r008_cash_account_cutover c WHERE c."Ref Cash Account"=a."Row ID")`,[today]);await opening.query('COMMIT')}finally{opening.release()}
 await admin.query('SELECT public.refresh_daily_analytics($1::date,$2::date)',[await day(-12),today]);
 const rows=[[b,'300',paid],[a,'1000',paid]],state=async()=>(await admin.query(`SELECT (SELECT md5(string_agg(md5(t::text),'' ORDER BY "Row ID" COLLATE "C")) FROM "Charges" t) AS c,(SELECT md5(string_agg(md5(t::text),'' ORDER BY "Row ID" COLLATE "C")) FROM "Repayments" t) AS r,
  (SELECT md5(string_agg(md5(t::text),'' ORDER BY "Row ID" COLLATE "C")) FROM "Loans" t) AS l,(SELECT md5(string_agg(md5(t::text),'' ORDER BY "Snapshot Date")) FROM "Daily Analytics" t) AS d`)).rows[0];
 const before=await state();
 // The dry run: a read-only transaction that reports the figures and the changes to come.
 const ready=await correct(rows);assert.deepEqual([ready.status,ready.toPost,ready.changes],['ready',2,{writeOffsNet:-1300,recovered:1300,netProfit:1300,outstanding:1300,cashPoolRemaining:-1300}]);
 // Any other expectation, target or head, and any change beside the expected one, writes nothing.
 for(const [text,wrong,options] of [[/The drift is not the expected set: 2 listed, 1 expected, 1 equal/,[rows[0]]],[/2 listed, 2 expected, 1 equal/,[rows[0],[a,'999',paid]]],[/2 expected, 1 equal/,[rows[0],[a,'1000',today]]],
  [/2 listed, 3 expected/,[...rows,[a,'5',paid]]],[/Wrong database/,rows,{database:'loan_manager_prod'}],[/Schema head is not/,rows,{head:Number(migrationHead())-1}],
  // A write-off slipped in by a trigger during the posting: the net figures no longer move by the total.
  [/The change of \w+ is|A row outside the recoveries changed/,rows,{sabotage:`CREATE FUNCTION pg_temp.r243_noise() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE public."Payments" SET "Notes"='noise' WHERE "Row ID"=(SELECT min("Row ID") FROM public."Payments"); RETURN NULL; END$$; CREATE TRIGGER r243_noise AFTER INSERT ON public."Charges" FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.r243_noise()`}]])
  for(const execute of [true,false])if(execute||!options?.sabotage)await assert.rejects(correct(wrong,{execute,...options}),text);
 assert.deepEqual(await state(),before);
 const done=await correct(rows,{execute:true});assert.deepEqual([done.status,done.posted,done.dailyAnalytics],['posted',2,'current'],JSON.stringify(done));assert.deepEqual(done.before,ready.before);
 assert.deepEqual(Object.fromEntries(Object.entries(done.after).map(([key,value])=>[key,value-done.before[key]])),{writeOffsNet:-1300,writeOffsGross:0,recovered:1300,netProfit:1300,outstanding:1300,cashPoolRemaining:-1300,cashHeld:0,freeCash:0,difference:0});
 const posted=(await admin.query(`SELECT "Ref Loans" AS loan,"Payment Date"::text AS date,"Interest Paid"::numeric::integer AS amount,"Created By" AS actor,"Notes" LIKE '%R243 correction' AS noted FROM "Repayments" WHERE "Ref Loans"=ANY($1) AND starts_with("Row ID",'df10:r:') ORDER BY 3`,[[a,b]])).rows;
 assert.deepEqual(posted,[[b,300],[a,1000]].map(([id,amount])=>({loan:id,date:paid,amount,actor:'r243-correction',noted:true})));
 // Again: nothing to post, nothing written, applied or dry.
 const after=await state();for(const execute of [true,false])assert.deepEqual(await correct(rows,{execute}),{status:'already_posted',posted:0});
 await assert.rejects(correct([[a,'7',paid]],{execute:true}),/Nothing differs, but 1 expected recoveries are not posted/);assert.deepEqual(await state(),after);
 // A stored day that no longer equals its sources after the posting's own refresh is rebuilt with it (rolled back here).
 const late='R243-XC';await loan(late,[['-P',-12,4000,0],['-C1',-8,500,0]]);await pay([[late+'-P',4000,0]],{offset:-10});await legacyPayment(late,[[late+'-C1',500,0]],6000,-9,-7);
 const stale=await correct([[late,'500',paid]],{execute:true,keep:false,sabotage:`CREATE FUNCTION pg_temp.r243_stale() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE public."Daily Analytics" SET "Interest Received"=777::money WHERE "Snapshot Date"='${today}'::date-1; RETURN NULL; END$$;
  CREATE CONSTRAINT TRIGGER zzzzzzzz_r243_stale AFTER INSERT ON public."Repayments" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pg_temp.r243_stale()`});
 assert.deepEqual([stale.status,stale.dailyAnalytics],['posted','refreshed']);
});
