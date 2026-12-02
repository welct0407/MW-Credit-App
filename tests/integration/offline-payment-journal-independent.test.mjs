import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {disposablePool} from '../../scripts/rehearsal/disposable-pool.mjs';
import {seedPaymentFixture} from '../../scripts/rehearsal/payment-fixture.mjs';
import {planApplicationRole,reconcileApplicationRole} from '../../scripts/database/app-role-policy.mjs';
import {attestDisposableApplicationTarget} from '../../services/payment-command/application-target.mjs';
import {createApplicationRoleCommandStore} from '../../services/payment-command/store.mjs';
import {readOfflineDatasetChunk} from '../../services/business/offline-dataset-chunks.mjs';
import {offlineDeterministicPages} from '../../services/business/offline-dataset-delta.mjs';
import {PAYMENT_ORIGINAL_OUTCOME_SQL} from '../../services/business/payments.mjs';
import {OWNER_EMAIL} from '../../services/lib/identity.mjs';
import {migrationHead} from '../migration-head.mjs';
// R198 (V157) on the migration head, with a journal written by real operations through the application role and the
// command store (receiving group harness: PAYMENT_REHEARSAL_*; never DEV or PROD; synthetic data only; no trigger is
// disabled). The journal is what made payment details slow: several hundred charge.create and loan.create rows without a
// receipt (the rows the former plan fetched for every payment), beside payments posted by the PWA command, a loan close, a
// rollover with its settlement receipt, a deleted payment and a payment posted with no journal row.
// Proven here: pwa_payment_versions_v1 equals pwa_payment_version_v2 for every payment; the provenance and the original
// outcome of every payment are the same with and without the V157 indexes (dropped inside a transaction that is rolled
// back); the readers use the new indexes (index scan counters, plpgsql plans included); and the timings of both.
// Not built here (each needs its own fixture and plan): correction chains, a corrected contract 1 payment, a rebate
// offset close, a payment without a borrower.
let admin,app,store,fixture,today,actor;const user='mw_app_dev_r198_journal';
const principal={ok:true,email:OWNER_EMAIL,subject:'r198-journal-owner'};
const operation=(name,targetId,inputs,expectedVersion=null,predecessorRequestId=null)=>({requestId:randomUUID(),operation:name,targetId,expectedVersion,predecessorRequestId,receiptId:null,inputs});
const applied=async command=>{const result=await store.operation(principal,command);assert.equal(result.originalOutcome?.status,'applied',command.operation+' '+JSON.stringify(result).slice(0,300));return result};
const CHARGE_CREATES=260,LOAN_CREATES=140,PAYMENTS=40;
before(async()=>{
 const head=migrationHead();
 admin=await disposablePool(head);await admin.query(`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);await admin.query(`GRANT mw_app_dev TO ${user}`);
 const c=await admin.connect();try{const plan=await planApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']});assert.deepEqual(plan.violations,[]);await reconcileApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']},{apply:true})}finally{c.release()}
 app=new pg.Pool({host:'127.0.0.1',port:Number(process.env.PAYMENT_REHEARSAL_PORT),database:'payment_rehearsal',user,password:'',max:6});
 const proof=await attestDisposableApplicationTarget({adminPool:admin,expectedDirectory:process.env.PAYMENT_REHEARSAL_DIRECTORY,runtimeUser:user,expectedVersion:head});
 store=createApplicationRoleCommandStore({pool:app,targetAttestation:proof,ownerTesting:true});
 fixture=await seedPaymentFixture(admin,'R198-JN');await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',[OWNER_EMAIL,fixture.actorId]);
 await admin.query(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('R198-CAPITAL',$1,current_date,'Contribution',9000000::money)`,[fixture.actorId]);
 if(!(await admin.query('SELECT 1 FROM public."Statistics"')).rowCount)await admin.query(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('r198-statistics','r198')`);
 today=(await admin.query("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS day")).rows[0].day;
 actor={issuer:'synthetic',subject:principal.subject,partnerId:fixture.actorId};
 // Ten borrowers, each with a daily-interest loan and unpaid charges to pay.
 const borrowers=[];
 for(let n=1;n<=10;n++){const borrower='R198-B'+n,loan='R198-L'+n;borrowers.push({borrower,loan});
  await admin.query('INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES($1,$2,$3)',[borrower,'SYNTHETIC JOURNAL '+n,'Journal '+n]);
  await admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval") VALUES($1,$2,$3,$4::date-30,10000::money,'ยังไม่ปิดยอด','ดอกเบี้ยรายวัน',false,300::money,3)`,[loan,borrower,fixture.lendingAccountId,today]);
  await admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") SELECT $1||'-C'||n,$1,$2::date-n,0::money,900::money FROM generate_series(1,6) n`,[loan,today])}
 // Payments posted by the PWA command (a journal row with a receipt each).
 const paid=[];
 for(let n=0;n<PAYMENTS;n++){const {borrower,loan}=borrowers[n%10],charge=loan+'-C'+(1+Math.floor(n/10)),date=(await admin.query('SELECT "Charge Date"::text AS d FROM "Charges" WHERE "Row ID"=$1',[charge])).rows[0].d;
  const posted=await store.submit(principal,{schemaVersion:6,requestId:randomUUID(),borrowerId:borrower,amountReceived:'900',paymentDate:today,paymentMethod:'Cash',cashAccountId:fixture.receivingAccountId,notes:null,receiptId:null,allocations:[{chargeId:charge,principal:'0',interest:'900',expectedPrincipalRemaining:'0',expectedInterestRemaining:'900',chargeDate:date}]});
  assert.equal(posted.originalOutcome?.status,'posted',JSON.stringify(posted).slice(0,300));paid.push(posted.originalOutcome.paymentId)}
 // The rows the former plan fetched for every payment: charge.create and loan.create operations, none with a receipt.
 for(let n=0;n<CHARGE_CREATES;n++)await applied(operation('charge.create',randomUUID(),{loanId:borrowers[n%10].loan,chargeDate:today,principalDue:'0',interestDue:String(1+n%9),notes:null}));
 const due=new Date(Date.parse(today+'T00:00:00Z')+7*86400000).toISOString().slice(0,10);
 for(let n=0;n<LOAN_CREATES;n++)await applied(operation('loan.create',randomUUID(),{borrowerId:borrowers[n%10].borrower,loanDate:today,principal:'100',transferFee:'2',disbursingAccountId:fixture.lendingAccountId,type:'กำหนดวันชำระ',dueDate:due,dailyPayment:null,fixedInterest:'15',currentDailyInterest:null,paymentInterval:1,arrangement:'journal '+n,autoChargeEnabled:false}));
 // A deleted payment, a loan close (its closing payment), and a payment posted by the trigger with no journal row.
 const preview=(await store.paymentRecord(principal,paid[0],{preview:true})).item;await applied(operation('payment.delete',paid[0],{},preview.sourceVersion,preview.predecessorRequestId));
 // The loan to close belongs to a borrower of its own (no operation of the bulk above touched it).
 await admin.query('INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES($1,$2,$3)',['R198-BC','SYNTHETIC JOURNAL CLOSE','Journal close']);
 await admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval") VALUES('R198-LC','R198-BC',$1,$2::date-7,10000::money,'ยังไม่ปิดยอด','ดอกเบี้ยรายวัน',false,300::money,3)`,[fixture.lendingAccountId,today]);
 await admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('R198-LC-C1','R198-LC',$1::date-1,0::money,900::money)`,[today]);
 await admin.query(`UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='R198-LC'`);
 const close=await store.loanClosePreview(principal,'R198-LC');assert.equal(close.status,200,JSON.stringify(close).slice(0,300));
 await applied(operation('loan.close','R198-LC',{paymentDate:close.businessDate,cashAccountId:fixture.receivingAccountId,paymentMethod:'Cash',notes:'journal close',expectedAmount:close.amount,expectedPlanHash:close.planHash},close.sourceVersion));
 await admin.query(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ($1,'R198-PAY-NO-JOURNAL','Processing',$2,900::money,$3::date,'Lump Sum')`,[fixture.receivingAccountId,borrowers[1].borrower,today]);

 // V157 analyzes the journal as its last step. On this lab the migration ran on an empty journal and the rows above came
 // after it, so the statistics are refreshed here, as the migration leaves them on a populated database (and as
 // autovacuum keeps them). Without statistics for the new expression indexes the planner reads the rebate-offset arm of
 // the provenance through pwa_operation_receipt_v2 (every receipt row) instead of pwa_operation_rebate_offset_receipt_v1.
 await admin.query('ANALYZE public.pwa_payment_commands');
});
after(async()=>{await app?.end();await admin?.end()});
const paymentIds=async client=>(await client.query('SELECT "Row ID" AS id FROM public."Payments" ORDER BY "Row ID" COLLATE "C"')).rows.map(row=>row.id);
/** Provenance and original outcome of every payment, with the time each read took. */
async function readers(client,ids){
 const out={provenance:[],original:[],ms:{provenance:0,original:0}};
 for(const id of ids){let t=performance.now();
  try{out.provenance.push(JSON.stringify((await client.query('SELECT public.pwa_effective_payment_plan_v2($1) value',[id])).rows[0].value))}catch(error){out.provenance.push('error '+error.code+' '+error.message)}
  out.ms.provenance+=performance.now()-t;t=performance.now();
  out.original.push(JSON.stringify((await client.query(PAYMENT_ORIGINAL_OUTCOME_SQL,[id])).rows));out.ms.original+=performance.now()-t}
 return out;
}
test('R198 the journal is realistic: several hundred operations without a receipt beside the receipts',async()=>{
 const rows=(await admin.query(`SELECT canonical_json::jsonb#>>'{command,operation}' AS operation,count(*)::int AS n FROM public.pwa_payment_commands GROUP BY 1`)).rows,by=Object.fromEntries(rows.map(row=>[row.operation??'payment (contract 1 or receive)',row.n]));
 assert.ok(by['charge.create']>=CHARGE_CREATES&&by['loan.create']>=LOAN_CREATES,JSON.stringify(by));assert.ok((await paymentIds(admin)).length>=PAYMENTS);
 console.log('journal rows by operation: '+JSON.stringify(by)+'; payments '+(await paymentIds(admin)).length);
});
test('R198 pwa_payment_versions_v1 gives every payment the version pwa_payment_version_v2 gives; unknown, NULL and repeated ids',async()=>{
 const ids=await paymentIds(admin);
 const single=new Map();let t=performance.now();for(const id of ids)single.set(id,(await admin.query('SELECT public.pwa_payment_version_v2($1) version',[id])).rows[0].version);const singleMs=performance.now()-t;
 t=performance.now();const batch=(await admin.query('SELECT id,version FROM public.pwa_payment_versions_v1($1::text[])',[ids])).rows,batchMs=performance.now()-t;
 assert.equal(batch.length,ids.length);for(const row of batch){assert.match(row.version,/^[a-f0-9]{64}$/);assert.equal(row.version,single.get(row.id),row.id)}
 assert.deepEqual((await admin.query('SELECT id FROM public.pwa_payment_versions_v1($1::text[]) ORDER BY id',[[ids[0],ids[0],null,'no-such-payment']])).rows.map(row=>row.id),[ids[0]]);
 // The application role may run it; no other role holds it.
 assert.equal((await app.query('SELECT count(*)::int AS n FROM public.pwa_payment_versions_v1($1::text[])',[ids.slice(0,3)])).rows[0].n,3);
 const acl=(await admin.query(`SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) AS acl FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.pwa_payment_versions_v1(text[])'::regprocedure AND a.grantee<>p.proowner`)).rows[0].acl;
 assert.deepEqual(acl,['mw_app_dev:EXECUTE']);
 console.log(`versions of ${ids.length} payments: single ${(singleMs/ids.length).toFixed(2)} ms each (${Math.round(singleMs)} ms), batch ${(batchMs/ids.length).toFixed(2)} ms each (${Math.round(batchMs)} ms)`);
});
test('R198 provenance and original outcome are the same with and without the V157 indexes; the readers use the new indexes',async()=>{
 const client=await admin.connect();
 try{
  const ids=await paymentIds(client);
  const scans=async()=>{await client.query('SELECT pg_stat_force_next_flush()');return Object.fromEntries((await client.query(`SELECT indexrelname AS name,idx_scan::int AS scans FROM pg_stat_user_indexes WHERE relname='pwa_payment_commands'`)).rows.map(row=>[row.name,row.scans]))};
  assert.equal((await client.query('SHOW jit')).rows[0].jit,'on');
  await readers(client,ids);
  const before=await scans(),withIndexes=await readers(client,ids),afterScans=await scans();
  // Without the two indexes, inside a transaction that is rolled back (the database keeps them).
  await client.query('BEGIN');let without;
  try{await client.query('DROP INDEX public.pwa_operation_payment_v1, public.pwa_operation_rebate_offset_receipt_v1');await client.query('DISCARD PLANS');await readers(client,ids);without=await readers(client,ids)}finally{await client.query('ROLLBACK')}
  await client.query('DISCARD PLANS');
  assert.equal((await client.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('pwa_operation_payment_v1','pwa_operation_rebate_offset_receipt_v1')`)).rows[0].n,2,'the rollback kept the indexes');
  assert.deepEqual(withIndexes.provenance,without.provenance,'provenance');assert.deepEqual(withIndexes.original,without.original,'original outcome');
  assert.ok(withIndexes.provenance.some(value=>value!=='null'&&!value.startsWith('error')),'some payments have a provenance');assert.ok(withIndexes.original.some(value=>value!=='[]'),'some payments have an original outcome');
  // Index use, plpgsql plans included (pwa_effective_payment_plan_v2 ran for every payment between the two readings).
  const used=name=>(afterScans[name]??0)-(before[name]??0);
  assert.ok(used('pwa_operation_payment_v1')>=2*ids.length,'pwa_operation_payment_v1 scans (the original outcome and both statements of the provenance): '+used('pwa_operation_payment_v1'));
  assert.ok(used('pwa_operation_rebate_offset_receipt_v1')>=ids.length,'pwa_operation_rebate_offset_receipt_v1 scans (the provenance, a plpgsql function): '+used('pwa_operation_rebate_offset_receipt_v1'));
  assert.equal(used('pwa_operation_receipt_v2'),0,'the receipt index is not read whole for the rebate-offset arm: '+used('pwa_operation_receipt_v2'));
  assert.ok(withIndexes.ms.provenance<without.ms.provenance/2&&withIndexes.ms.original<without.ms.original/2,'both readers are at least twice as fast with the indexes');
  assert.equal(used('pwa_operation_target_v2'),0,'the target index is no longer read for a receipt: '+used('pwa_operation_target_v2'));
  const plan=(await client.query('EXPLAIN (ANALYZE, BUFFERS) '+PAYMENT_ORIGINAL_OUTCOME_SQL.replaceAll('$1',`'${ids[1].replaceAll("'","''")}'`))).rows.map(row=>row['QUERY PLAN']).join('\n');
  assert.match(plan,/pwa_operation_payment_v1/);assert.doesNotMatch(plan,/pwa_operation_target_v2|Seq Scan on pwa_payment_commands/);
  const per=(ms,n=ids.length)=>(ms/n).toFixed(3);
  console.log(`per payment over ${ids.length} payments: provenance ${per(without.ms.provenance)} → ${per(withIndexes.ms.provenance)} ms, original outcome ${per(without.ms.original)} → ${per(withIndexes.ms.original)} ms (without → with the V157 indexes)`);
  console.log('index scans while reading with the indexes: '+JSON.stringify(Object.fromEntries(Object.keys(afterScans).map(name=>[name,used(name)]).filter(([,n])=>n>0))));
  console.log('original outcome plan: '+plan.split('\n').filter(line=>/Index|Scan|Execution Time|Buffers/.test(line)).map(line=>line.trim()).join(' | '));
 }finally{client.release()}
});
test('R198 a records walk: the former fetch and the batched fetch, with and without the V157 indexes (same bytes)',async()=>{
 const client=await admin.connect();
 try{
  const walk=async reference=>{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');try{await client.query('SET LOCAL jit=off');const memo=new Map(),chunks=[],t=performance.now();let cursor=null,statements=0;const counted={query:(...args)=>{statements++;return client.query(...args)}};
    for(let step=0;step<3000;step++){const chunk=await readOfflineDatasetChunk(counted,actor,'records',cursor,{deterministicPages:offlineDeterministicPages.records,...(reference?{reference:true}:{memo})});chunks.push(JSON.stringify(chunk.patches,(key,value)=>key==='asOf'?null:value));if(chunk.complete)break;cursor=chunk.nextCursor}
    return {ms:Math.round(performance.now()-t),statements,bytes:chunks.join('\n')}}finally{await client.query('ROLLBACK')}};
  await walk(false);const batched=await walk(false),reference=await walk(true);
  assert.equal(batched.bytes,reference.bytes,'the batched walk is the same bytes as the former fetch');
  // Without the indexes and without the batch function's benefit: the former fetch on a database as before V157 (the
  // indexes dropped in a transaction that is rolled back; DDL needs its own transaction, so the walk reads in it).
  await client.query('BEGIN');let old;
  try{await client.query('DROP INDEX public.pwa_operation_payment_v1, public.pwa_operation_rebate_offset_receipt_v1');await client.query('DISCARD PLANS');await client.query('SET LOCAL jit=off');
   const run=async()=>{const chunks=[],t=performance.now();let cursor=null;for(let step=0;step<3000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'records',cursor,{deterministicPages:offlineDeterministicPages.records,reference:true});chunks.push(JSON.stringify(chunk.patches,(key,value)=>key==='asOf'?null:value));if(chunk.complete)break;cursor=chunk.nextCursor}return {ms:Math.round(performance.now()-t),bytes:chunks.join('\n')}};
   await run();old=await run()}finally{await client.query('ROLLBACK')}
  await client.query('DISCARD PLANS');
  assert.equal(old.bytes.length,reference.bytes.length);
  console.log(`records walk: ${old.ms} ms before (former fetch, no V157 indexes) → ${reference.ms} ms with the indexes (former fetch, ${reference.statements} statements) → ${batched.ms} ms with the indexes and the batch version read (${batched.statements} statements)`);
 }finally{client.release()}
});
// The deployment order: the new server code must run against a database before V157 (the function absent, or not
// executable), and the code before R198 must run against V157. Both give the same bytes as the batch read.
test('R198 fallback: without pwa_payment_versions_v1 (a database before V157), and without EXECUTE on it, the walk reads every version singly: the same bytes',async()=>{
 const client=await admin.connect();
 try{
  const walk=async(reader,options={})=>{const chunks=[],seen={batch:0,single:0};let cursor=null;const counted={query:(sql,...rest)=>{if(typeof sql==='string'){if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'))seen.batch++;if(sql.includes('pwa_payment_version_v2('))seen.single++}return reader.query(sql,...rest)}};
   for(let step=0;step<3000;step++){const chunk=await readOfflineDatasetChunk(counted,actor,'records',cursor,{deterministicPages:offlineDeterministicPages.records,...options});chunks.push(JSON.stringify(chunk.patches,(key,value)=>key==='asOf'?null:value));if(chunk.complete)break;cursor=chunk.nextCursor}
   return {bytes:chunks.join('\n'),seen}};
  const snapshot=async work=>{await client.query('BEGIN');try{return await work()}finally{await client.query('ROLLBACK')}};
  const batched=await snapshot(()=>walk(client));assert.ok(batched.seen.batch>=1,'the batch read is used at V157');
  // A database before V157: the function (and the indexes) dropped inside a transaction that is rolled back.
  const absent=await snapshot(async()=>{await client.query('DROP FUNCTION public.pwa_payment_versions_v1(text[])');await client.query('DROP INDEX public.pwa_operation_payment_v1, public.pwa_operation_rebate_offset_receipt_v1');return walk(client)});
  assert.equal(absent.seen.batch,0);assert.ok(absent.seen.single>=1);assert.equal(absent.bytes,batched.bytes,'the same bytes without the function');
  assert.equal((await client.query(`SELECT to_regprocedure('public.pwa_payment_versions_v1(text[])') IS NOT NULL AS present`)).rows[0].present,true,'the rollback kept the function');
  // The function present but not executable by the reading role (the grant revoked inside a rolled-back transaction).
  const refused=await snapshot(async()=>{await client.query('REVOKE EXECUTE ON FUNCTION public.pwa_payment_versions_v1(text[]) FROM mw_app_dev');await client.query(`SET LOCAL ROLE ${user}`);
   const available=(await client.query(`SELECT has_function_privilege(to_regprocedure('public.pwa_payment_versions_v1(text[])'),'EXECUTE') AS ok`)).rows[0].ok;assert.equal(available,false);
   const page=await readOfflineDatasetChunk({query:(sql,...rest)=>{assert.ok(typeof sql!=='string'||!sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'),'no batch read without EXECUTE');return client.query(sql,...rest)}},actor,'records',null,{deterministicPages:offlineDeterministicPages.records});return page.patches.length});
  assert.ok(refused>0);
  // The former fetch (reference: one version read per payment, as the code before R198) on V157: the same bytes.
  const former=await snapshot(()=>walk(client,{reference:true}));assert.equal(former.seen.batch,0);assert.equal(former.bytes,batched.bytes);
 }finally{client.release()}
});
// Chase on 813d6852: a batch call that fails at run time (an error, or the statement time limit) must not fail the request.
// The function is swapped for a failing body on this lab database, the records walk runs through the real store under
// the application role, and the function is restored from its own definition.
test('R198 a batch function that raises, or runs into the statement time limit, costs one log line and no request: the walk is the same bytes',async()=>{
 const {offlinePaymentVersions}=await import('../../services/business/offline-dataset-chunks.mjs');
 const walk=async()=>{const chunks=[];let cursor=null;for(let step=0;step<3000;step++){const answer=await store.offlineDataset(principal,'records',undefined,{protocol:2,cursor});assert.equal(answer.status,200,JSON.stringify(answer).slice(0,200));chunks.push(...answer.patches);if(answer.complete)break;cursor=answer.nextCursor}return JSON.stringify(chunks,(key,value)=>key==='asOf'?null:value)};
 // The patches of the whole walk in order, whatever the chunk boundaries (a chunk that lost time to the failed call packs
 // fewer pages; the pages and their order are the same).
 const definition=(await admin.query(`SELECT pg_get_functiondef('public.pwa_payment_versions_v1(text[])'::regprocedure) AS sql`)).rows[0].sql;
 const swap=body=>admin.query(`CREATE OR REPLACE FUNCTION public.pwa_payment_versions_v1(ids text[]) RETURNS TABLE(id text, version text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $body$ ${body} $body$`);
 const lines=[],write=console.log;offlinePaymentVersions.pausedUntil=0;
 const normal=await walk();
 console.log=line=>{lines.push(String(line))};
 const events=name=>lines.filter(line=>line.startsWith('{')).map(line=>JSON.parse(line)).filter(entry=>entry.event===name);
 try{
  // A body that raises (division by zero, 22012) for every id.
  await swap('SELECT u.id,(1/(length(u.id)-length(u.id)))::text FROM unnest($1) u(id)');
  const raised=await walk();
  assert.equal(raised,normal,'the same bytes when the batch read raises');
  assert.deepEqual(events('offline_payment_version_batch_failed'),[{sqlState:'22012',severity:'WARNING',event:'offline_payment_version_batch_failed'}],'one line for the whole walk (the batch pauses on this instance)');
  assert.deepEqual(events('offline_dataset_unavailable'),[]);
  // A body that sleeps past the statement time limit of the read (8 s): 57014, recovered the same way.
  lines.length=0;offlinePaymentVersions.pausedUntil=0;
  await swap('SELECT u.id,pg_sleep(30)::text FROM unnest($1) u(id)');
  const started=performance.now(),slow=await walk(),elapsed=performance.now()-started;
  assert.equal(slow,normal,'the same bytes when the batch read times out');
  assert.deepEqual(events('offline_payment_version_batch_failed'),[{sqlState:'57014',severity:'WARNING',event:'offline_payment_version_batch_failed'}]);
  assert.ok(elapsed>=6000&&elapsed<20000,'one statement time limit was spent, once: '+Math.round(elapsed)+' ms');
 }finally{console.log=write;await admin.query(definition);offlinePaymentVersions.pausedUntil=0}
 // Restored: the batch read is used again and gives the same bytes; its ACL is as the migration left it.
 assert.equal(await walk(),normal);
 assert.deepEqual((await admin.query(`SELECT array_agg(pg_get_userbyid(a.grantee)||':'||a.privilege_type) AS acl FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid='public.pwa_payment_versions_v1(text[])'::regprocedure AND a.grantee<>p.proowner`)).rows[0].acl,['mw_app_dev:EXECUTE']);
 assert.equal((await admin.query(`SELECT count(*)::int AS n FROM public.pwa_payment_versions_v1(ARRAY(SELECT "Row ID" FROM public."Payments")) v WHERE v.version IS DISTINCT FROM public.pwa_payment_version_v2(v.id)`)).rows[0].n,0);
});
