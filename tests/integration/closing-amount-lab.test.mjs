import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readClosingAmounts} from '../../services/business/closing-amount.mjs';
import {readClosingQuote,readLoanCloseQuote} from '../../services/payment-command/store.mjs';

// R208, R209 (owner, 4 December 2026) on a disposable PostgreSQL database at migration head, V159 or later (never DEV or
// PROD); every row and every object is written inside one transaction that is rolled back.
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5499/loan_manager_dev node --test tests/integration/closing-amount-lab.test.mjs
// details.closingAmountToday: the sum over the open loans of the one closing quote (loan_closing_quote_v1, V159), the
// amount the Close loan preview shows: auto daily interest the Loan Close amount (v83), auto charges off the interest
// billed, instalment the remaining schedule, a loan that cannot close its principal plus unpaid interest and late charge;
// defaulted loans left out; "0" without an open loan that counts; left out for a reader that may not EXECUTE the quote
// and, without failing the record or the READ ONLY transaction, when the quote raises or runs past the 2 s fence. The
// agent's quote route (Instagram close) answers rule A only, as before; B, C and D are refused with 422.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const skip=!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev';

test('R208 R209 the closing amount today: the one closing quote, mixed sums, defaulted left out, the agent quote route, and the failure fence',{skip,timeout:90000},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 const q=(sql,params)=>client.query(sql,params);
 try{
  await q('BEGIN');
  await q(`SET LOCAL statement_timeout='8000ms'`);
  const timeout=async()=>(await q('SHOW statement_timeout')).rows[0].statement_timeout;
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-LISA'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  const tag='CA'+randomUUID().slice(0,6),id=name=>`${tag}-${name}`;
  await q(`CREATE TEMP TABLE ca_day ON COMMIT DROP AS SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS d`);
  await q(`CREATE FUNCTION pg_temp.ca_t(o int) RETURNS date LANGUAGE sql AS $f$ SELECT d+o FROM ca_day $f$`);
  await q(`INSERT INTO public."Partners"("Row ID","Partner Role") VALUES($1,'A')`,[id('FUND')]);
  await q(`INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES($1,$2,pg_temp.ca_t(-400),'Contribution',5000000::money)`,[id('CAP'),id('FUND')]);
  // The fixtures of scripts/database/Test-Rollover.sql: an instalment of 10,000 (500 a day, 25 days, day 1 400/1,100) and
  // a daily-interest loan of 10,000 at 300 a day (day 1 0/1,300), charged and repaid by day.
  await q(`CREATE FUNCTION pg_temp.ca_inst(id text,borrower text,start int,charged int,paid int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE k int; c text; day date; i numeric;
BEGIN
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Transfer Fee","Loan Type","Due Date","Daily Payment Amount","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted")
  VALUES('CI-LISA',id,borrower,pg_temp.ca_t(start),10000::money,1000::money,'ผ่อนชำระรายวัน',pg_temp.ca_t(start+24),500::money,'ยังไม่ปิดยอด',false,1,false);
 FOR k IN 1..charged LOOP
  day:=pg_temp.ca_t(start+k-1); c:=CASE WHEN k=1 THEN 'fd6:'||id ELSE 'cg8:'||length(id)||':'||id||':'||day END; i:=CASE WHEN k=1 THEN 1100 ELSE 100 END;
  INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,id,day,400::money,i::money);
  IF k<=paid THEN INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:'||c,id,c,day,400::money,i::money); END IF;
 END LOOP;
 UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=id;
END $f$`);
  await q(`CREATE FUNCTION pg_temp.ca_daily(id text,borrower text,start int,through int,paid int,auto boolean) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE day date; c text;
BEGIN
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Transfer Fee","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted")
  VALUES('CI-LISA',id,borrower,pg_temp.ca_t(start),10000::money,1000::money,'ดอกเบี้ยรายวัน',300::money,'ยังไม่ปิดยอด',false,1,false);
 FOR day IN SELECT generate_series(pg_temp.ca_t(start),pg_temp.ca_t(through),interval '1 day')::date LOOP
  c:=CASE WHEN day=pg_temp.ca_t(start) THEN 'fd6:'||id ELSE 'cg8:'||length(id)||':'||id||':'||day END;
  INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,id,day,0::money,(CASE WHEN day=pg_temp.ca_t(start) THEN 1300 ELSE 300 END)::money);
  IF day<=pg_temp.ca_t(paid) THEN INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:'||c,id,c,day,0::money,(CASE WHEN day=pg_temp.ca_t(start) THEN 1300 ELSE 300 END)::money); END IF;
 END LOOP;
 IF auto THEN UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=id; END IF;
END $f$`);
  const borrowers={mixed:id('B-MIX'),auto:id('B-AUTO'),loss:id('B-LOSS'),processing:id('B-PROC'),none:id('B-NONE'),daily:id('B-DAILY')};
  for(const borrower of Object.values(borrowers))await q(`INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES($1,$2)`,[borrower,'Synthetic '+borrower]);
  // Mixed: a daily-interest loan paid through T-2 (a 2-day gap) and an instalment with days 17 and 18 unpaid.
  await q('SELECT pg_temp.ca_daily($1,$2,-12,-2,-2,true)',[id('L-MIX-D'),borrowers.mixed]);
  await q('SELECT pg_temp.ca_inst($1,$2,-17,18,16)',[id('L-MIX-I'),borrowers.mixed]);
  // A daily-interest loan alone with a charge dated today, unpaid (rule 1).
  await q('SELECT pg_temp.ca_daily($1,$2,-12,0,-1,true)',[id('L-DAILY'),borrowers.daily]);
  // Auto charge off: a partly repaid charge (principal 1,000 of which 400 paid, interest 300 of which 100, late 50 of which 20).
  const partial=async(loan,borrower,loss)=>{
   await q(`INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted") VALUES('CI-LISA',$1,$2,pg_temp.ca_t(-5),10000::money,'ดอกเบี้ยรายวัน',300::money,'ยังไม่ปิดยอด',false,1,false)`,[loan,borrower]);
   await q(`INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Late Charge Due") VALUES($1,$2,pg_temp.ca_t(-2),1000::money,300::money,50::money),($3,$2,pg_temp.ca_t(3),0::money,300::money,0::money)`,[loan+'-C1',loan,loan+'-C2']);
   await q(`INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid","Late Charge Paid") VALUES($1,$2,$3,pg_temp.ca_t(-2),400::money,100::money,20::money)`,[loan+'-R1',loan,loan+'-C1']);
   if(loss)await q(`INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('df10:'||$1,$1,pg_temp.ca_t(-1),0::money,999::money)`,[loan]);
  };
  await partial(id('L-AUTO'),borrowers.auto,false);
  // A loss posted (a df10: charge): the fallback, the df10: charge left out.
  await partial(id('L-LOSS'),borrowers.loss,true);
  // A Processing payment of the borrower: the quote refuses its daily-interest loan; the fallback.
  await q('SELECT pg_temp.ca_daily($1,$2,-12,-2,-2,true)',[id('L-PROC'),borrowers.processing]);
  // Left unposted, as an interrupted receipt would be (Test-Rollover.sql case 14: the posting triggers off for this row).
  await q('SET LOCAL session_replication_role=replica');
  await q(`INSERT INTO public."Payments"("Row ID","Ref Borrower","Amount Received","Payment Date","Allocation Method","Status","Ref Received By Cash Account") VALUES($1,$2,100::money,pg_temp.ca_t(0),'Receive All','Processing','CI-DAD')`,[id('P-PROC'),borrowers.processing]);
  await q('SET LOCAL session_replication_role=origin');
  await q('SET CONSTRAINTS ALL IMMEDIATE');

  const quote=async loan=>(await q(`SELECT public.loan_closing_quote_v1($1,pg_temp.ca_t(0)) AS v`,[loan])).rows[0].v;
  const v83=async loan=>(await q(`SELECT public.loan_close_calculation_v83($1,pg_temp.ca_t(0)) AS v`,[loan])).rows[0].v;
  // Rule A: an auto daily-interest loan's quote is the Loan Close calculation verbatim (basis outside it).
  for(const loan of [id('L-MIX-D'),id('L-DAILY')]){const v=await quote(loan),{rule,reason,basis,...rest}=v,expected=await v83(loan);
   assert.equal(rule,'A',loan);assert.equal(v.eligible,true,loan+' '+JSON.stringify(v));assert.equal(rest.amount,expected.amount,'the v83 amount: '+loan);assert.equal(rest.planHash,expected.planHash);assert.deepEqual(basis,{kind:'accrued'})}
  const daily=Number((await quote(id('L-MIX-D'))).amount),dailyAlone=Number((await quote(id('L-DAILY'))).amount);
  assert.equal(daily,10600,'principal 10,000 and the 2-day gap interest');
  // Rule C: the instalment's remaining schedule (V138 with no penalty): unpaid 2x500, principal not yet charged 2,800 and
  // 7 days of 500 less it, 700; equal to the rollover settlement.
  const inst=await quote(id('L-MIX-I'));assert.equal(inst.rule,'C');assert.equal(inst.amount,'4500');assert.deepEqual(inst.basis,{kind:'schedule',remaining:7});
  assert.equal(Number((await q(`SELECT public.loan_rollover_calculation_v1($1,pg_temp.ca_t(0),0)->>'settlement' AS s`,[id('L-MIX-I')])).rows[0].s),4500);
  // Rule B: auto charges off, the interest billed: 600+200+30 and the future-dated 300, the principal not on a charge 9,000.
  const auto=await quote(id('L-AUTO'));assert.equal(auto.rule,'B');assert.equal(auto.amount,'10130');assert.deepEqual(auto.basis,{kind:'billed'});
  // Rule D: a loss posted (df10:) is not closable; left out of the sum.
  const loss=await quote(id('L-LOSS'));assert.equal(loss.rule,'D');assert.equal(loss.reason,'defaulted');assert.equal(loss.eligible,false);
  // A Processing payment of the borrower: the Loan Close calculation does not look at payments, so neither does rule A
  // (R208's rollover quote refused it); the v83 amount, as the Close loan preview shows it.
  const proc=await quote(id('L-PROC'));assert.equal(proc.rule,'A');assert.equal(proc.eligible,true);assert.equal(proc.amount,(await v83(id('L-PROC'))).amount);assert.equal(proc.amount,'10600');
  const expected={[borrowers.mixed]:String(daily+4500),[borrowers.daily]:String(dailyAlone),[borrowers.auto]:'10130',[borrowers.loss]:'0',[borrowers.processing]:'10600',[borrowers.none]:'0'};
  // The fallback principal equals the maintained "Outstanding Principal" on these loans (Archie asked).
  const outstanding=(await q(`SELECT "Row ID" AS id,"Outstanding Principal"::numeric AS op,greatest(0,"Principal Amount"::numeric-coalesce((SELECT sum(r."Principal Paid"::numeric) FROM public."Repayments" r WHERE r."Ref Loans"=l."Row ID"),0)) AS fb FROM public."Loans" l WHERE "Row ID" LIKE $1`,[tag+'-%'])).rows;
  for(const row of outstanding)assert.equal(Number(row.op),Number(row.fb),'Outstanding Principal equals the plain principal: '+row.id);

  // READ ONLY, as the read route's transaction (store.mjs): a savepoint, so the setup above stays writable for the fence.
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const ids=Object.values(borrowers);
  for(const borrower of ids)assert.equal((await readBorrowerRecord(client,borrower)).details.closingAmountToday,expected[borrower],'the record: '+borrower);
  assert.equal(await timeout(),'8s','a successful read leaves the statement timeout as it was');
  // The walk (all borrowers) and the targeted delta (listed) read the same amounts as the single read.
  const listed=await readClosingAmounts(client,ids),all=await readClosingAmounts(client);
  for(const borrower of ids){assert.equal(listed.get(borrower)??'0',expected[borrower]);assert.equal(all.get(borrower)??'0',expected[borrower])}
  assert.equal(listed.has(borrowers.none),false,'no open loan: no row, "0"');
  for(const borrower of ids)assert.equal((await readBorrowerRecord(client,borrower,false,{closingAmount:all})).details.closingAmountToday,expected[borrower],'handed the walk Map: '+borrower);
  assert.equal(listed.has(borrowers.loss),false,'only a defaulted loan: no row, "0"');
  // The Collection number is the Close loan preview's amount (the same reader, store.mjs) for a one-loan borrower.
  for(const [borrower,loan] of [[borrowers.daily,id('L-DAILY')],[borrowers.auto,id('L-AUTO')]])assert.equal((await readClosingQuote(client,loan)).amount,expected[borrower],'the preview amount: '+loan);
  // The agent's quote route (Instagram close): rule A as before (the v83 amount and hash); B, C and D refused, 404 unknown.
  const agent=await readLoanCloseQuote(client,id('L-DAILY')),before=await v83(id('L-DAILY'));
  assert.equal(agent.ok,true);assert.equal(agent.value.amount,before.amount);assert.equal(agent.value.planHash,before.planHash);assert.equal(agent.value.sourceVersion,before.sourceVersion);
  for(const [loan,reason] of [[id('L-AUTO'),'type'],[id('L-MIX-I'),'type'],[id('L-LOSS'),'defaulted']]){const refused=await readLoanCloseQuote(client,loan);
   assert.equal(refused.ok,false,loan);assert.equal(refused.status,422);assert.equal(refused.code,'record_requires_reconciliation');assert.equal(refused.reason,reason)}
  assert.equal((await readLoanCloseQuote(client,id('L-NONE'))).status,404);
  await q('ROLLBACK TO SAVEPOINT ro');

  // A reader without EXECUTE on the quote: the record reads without the field; the batch read answers null.
  const role='r208_ca_'+randomUUID().slice(0,8).replaceAll('-','');
  await q(`CREATE ROLE ${role} NOLOGIN`);await q(`GRANT USAGE ON SCHEMA public TO ${role}`);await q(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);await q(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`);
  await q(`REVOKE EXECUTE ON FUNCTION public.loan_closing_quote_v1(text,date) FROM ${role}, PUBLIC`);
  await q(`SET LOCAL ROLE ${role}`);
  const denied=await readBorrowerRecord(client,borrowers.mixed);
  assert.equal(denied.id,borrowers.mixed);assert.equal('closingAmountToday' in denied.details,false,'left out, not failed');assert.equal(await readClosingAmounts(client,[borrowers.mixed]),null);
  await q('RESET ROLE');

  // The failure fence in a READ ONLY transaction: the quote replaced (inside this transaction only) by one that raises,
  // then by one that sleeps past the 2 s statement timeout.
  await q('ALTER FUNCTION public.loan_closing_quote_v1(text,date) RENAME TO r208_quote_saved');
  await q(`CREATE FUNCTION public.loan_closing_quote_v1(text,date) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$BEGIN RAISE EXCEPTION 'r208 synthetic quote failure'; END$$`);
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const raised=await readBorrowerRecord(client,borrowers.mixed);
  assert.equal(raised.id,borrowers.mixed);assert.equal('closingAmountToday' in raised.details,false,'a raising quote: left out');assert.equal(await readClosingAmounts(client),null);
  assert.equal((await q(`SELECT "Borrower Name" AS name FROM public."Borrowers" WHERE "Row ID"=$1`,[borrowers.mixed])).rows[0].name,'Synthetic '+borrowers.mixed,'the transaction is still usable');
  assert.equal(await timeout(),'8s');
  await q('ROLLBACK TO SAVEPOINT ro');
  await q(`CREATE OR REPLACE FUNCTION public.loan_closing_quote_v1(text,date) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$BEGIN PERFORM pg_sleep(3); RETURN public.r208_quote_saved($1,$2); END$$`);
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const started=Date.now(),slow=await readBorrowerRecord(client,borrowers.mixed),elapsed=Date.now()-started;
  assert.equal(slow.id,borrowers.mixed);assert.equal('closingAmountToday' in slow.details,false,'a quote past the fence: left out');
  assert.ok(elapsed>=1900&&elapsed<2900,'stopped by the 2 s fence, not the 3 s sleep nor the 8 s budget: '+elapsed+' ms');
  assert.equal((await q('SELECT 1 AS one')).rows[0].one,1,'the transaction is still usable');
  assert.equal(await timeout(),'8s','the rollback restored the request statement timeout');
  assert.equal((await q('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');
 }finally{await q('ROLLBACK').catch(()=>{});await client.end()}
});
