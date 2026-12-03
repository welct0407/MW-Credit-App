import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readPaymentLights} from '../../services/business/payment-lights.mjs';

// R199 (owner, 3 December 2026) on a disposable PostgreSQL database at migration head (never DEV or PROD); every row is
// written inside one transaction that is rolled back.
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5498/loan_manager_dev node --test tests/integration/payment-lights-lab.test.mjs
// details.paymentLights of the borrower record equals Metabase question 369 (Borrower Detail, the "charge-lights" SQL of
// project/scripts/metabase/BorrowerLifetimeSummary.mjs, copied below with its borrower filter as a parameter), and is left
// out, without failing the record, for a reader that may not SELECT public.reporting_charge_payment_health_v1.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const skip=!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev';
// Question 369 as published (BorrowerLifetimeSummary.mjs `chosen` and `lights`), the template tag replaced by $1.
const question369=`WITH chosen AS (SELECT * FROM public.reporting_borrower_directory_v1 WHERE borrower_id=$1), days AS (SELECT DISTINCT h.due_date
 FROM chosen c JOIN public.reporting_charge_payment_health_v1 h USING(borrower_id)
 WHERE h.history_eligible ORDER BY h.due_date DESC LIMIT 7), daily AS (
 SELECT h.due_date,count(*)::integer charges,
 count(*) FILTER (WHERE h.is_overdue)::integer overdue,
 count(*) FILTER (WHERE NOT h.is_overdue AND h.on_time)::integer on_time,
 count(*) FILTER (WHERE NOT h.is_overdue AND NOT h.on_time)::integer paid_late
 FROM chosen c JOIN public.reporting_charge_payment_health_v1 h USING(borrower_id)
 JOIN days USING(due_date) WHERE h.history_eligible GROUP BY h.due_date)
 SELECT CASE WHEN d.overdue>0 THEN 'Overdue' WHEN d.paid_late>0 THEN 'Paid late' ELSE 'Paid on time' END AS "Status",
 days.due_date::text AS "Charge date"
 FROM days JOIN daily d USING(due_date) ORDER BY days.due_date`;
const asLights=rows=>rows.map(row=>({date:row['Charge date'],status:{Overdue:'overdue','Paid late':'late','Paid on time':'on_time'}[row.Status]}));

test('R199 the borrower record lights equal question 369; fewer dates, none, and no SELECT on the view',{skip},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 const q=(sql,params)=>client.query(sql,params);
 try{
  await q('BEGIN');
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-LISA'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  const today=(await q(`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS day`)).rows[0].day;
  const day=offset=>new Date(Date.parse(today+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
  const id=randomUUID().slice(0,8),name=kind=>`LT-${kind}-${id}`;
  const borrower=async(kind,loans)=>{await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES ($1,$2,'Payment lights')`,[name(kind),'ลูกค้า '+kind+' '+id]);
   for(const loan of loans)await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,$3::date,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[name(kind+'-'+loan),name(kind),day(-40)]);return name(kind)};
  // [due offset, loan, paid offset or null (unpaid)]: one charge of 100 each, paid in full on the paid day.
  const charge=async(kind,[due,loan,paid],n)=>{const charge=name(kind+'-C'+n),loanId=name(kind+'-'+loan);
   await q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,$3::date,0::money,100::money)`,[charge,loanId,day(due)]);
   if(paid!==null)await q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,$4::date,0::money,100::money)`,[name(kind+'-R'+n),loanId,charge,day(paid)])};
  // Eleven due dates before today with gaps (-11 and -5 have none): on time, paid late, still overdue; two charges on -8
  // (one late) and on -7 (one unpaid); one due today and one in two days (both left out as not matured).
  const main=await borrower('MAIN',['L1','L2']);
  const plan=[[-14,'L1',-14],[-13,'L1',-13],[-12,'L1',-10],[-10,'L1',-10],[-9,'L1',null],[-8,'L1',-8],[-8,'L2',-6],[-7,'L1',-7],[-7,'L2',null],[-6,'L1',-6],[-4,'L1',-2],[-3,'L1',-3],[0,'L1',null],[2,'L1',null]];
  for(const [n,row] of plan.entries())await charge('MAIN',row,n);
  // Two dates only; and a borrower whose only charge is due today (no light yet).
  const few=await borrower('FEW',['L1']);for(const [n,row] of [[-3,'L1',-1],[-1,'L1',-1]].entries())await charge('FEW',row,n);
  const none=await borrower('NONE',['L1']);await charge('NONE',[0,'L1',null],0);
  const expected=[[-10,'on_time'],[-9,'overdue'],[-8,'late'],[-7,'overdue'],[-6,'on_time'],[-4,'late'],[-3,'on_time']].map(([offset,status])=>({date:day(offset),status}));
  const reference=async borrowerId=>asLights((await q(question369,[borrowerId])).rows);
  assert.deepEqual(await reference(main),expected,'the fixture reads as intended through question 369');
  const record=async borrowerId=>(await readBorrowerRecord(client,borrowerId)).details;
  assert.deepEqual((await record(main)).paymentLights,expected,'the route equals question 369: the latest seven dates, oldest first');
  assert.deepEqual((await record(few)).paymentLights,await reference(few));assert.deepEqual((await record(few)).paymentLights,[{date:day(-3),status:'late'},{date:day(-1),status:'on_time'}]);
  assert.deepEqual((await record(none)).paymentLights,[]);assert.deepEqual(await reference(none),[]);
  // The batch read (the offline walk and the targeted delta) gives the same lights, for listed borrowers and for all.
  const listed=await readPaymentLights(client,[main,few,none]),all=await readPaymentLights(client);
  for(const borrowerId of [main,few,none]){assert.deepEqual(listed.get(borrowerId)??[],(await record(borrowerId)).paymentLights);assert.deepEqual(all.get(borrowerId)??[],(await record(borrowerId)).paymentLights)}
  // A reader without SELECT on the view: the record still reads, without the field, and the batch read answers null.
  const role='r199_lights_'+id.replaceAll('-','');
  await q(`CREATE ROLE ${role} NOLOGIN`);await q(`GRANT USAGE ON SCHEMA public TO ${role}`);await q(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);await q(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`);
  await q(`REVOKE SELECT ON public.reporting_charge_payment_health_v1 FROM ${role}, PUBLIC`);
  await q(`SET LOCAL ROLE ${role}`);
  assert.equal((await q(`SELECT has_table_privilege('public.reporting_charge_payment_health_v1','SELECT') AS allowed`)).rows[0].allowed,false);
  const denied=await readBorrowerRecord(client,main);
  assert.equal(denied.id,main);assert.equal('paymentLights' in denied.details,false,'left out, not failed');assert.equal(denied.details.isReferrer,false);
  assert.equal(await readPaymentLights(client,[main]),null);
 }finally{await q('ROLLBACK').catch(()=>{});await client.end()}
});
