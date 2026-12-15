import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readProposedAccounts} from '../../services/business/proposed-account.mjs';

// R211 (owner, 5 December 2026), R220 (v2, V167) on a disposable PostgreSQL database at migration head, V167 or later (never DEV or PROD);
// every row and every object is written inside one transaction that is rolled back.
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5499/loan_manager_dev node --test tests/integration/payment-account-proposal-lab.test.mjs
// details.proposedPaymentAccount: today's row of pwa_payment_account_proposals (written by pwa_propose_payment_accounts_v2,
// the daily charge generation) as {bank, accountId, label}, label the account's "Account Label" (the bank name when the
// account row is gone); null without a row today (yesterday's row does not count); left out for a reader that may not
// SELECT the table and, without failing the record or the READ ONLY transaction, when the read raises or runs past the
// 2 s fence. The walk (all borrowers) and the targeted delta (listed) read the same values as the single read.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const skip=!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev';

test('R211 the proposed payment account: the job\'s row of today, null, the walk and delta reads, the reader probe and the failure fence',{skip,timeout:90000},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 const q=(sql,params)=>client.query(sql,params);
 try{
  await q('BEGIN');
  await q(`SET LOCAL statement_timeout='8000ms'`);
  const timeout=async()=>(await q('SHOW statement_timeout')).rows[0].statement_timeout;
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-LISA'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  const tag='PL'+randomUUID().slice(0,6),id=name=>`${tag}-${name}`;
  await q(`CREATE TEMP TABLE pl_day ON COMMIT DROP AS SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS d`);
  await q(`CREATE FUNCTION pg_temp.pl_t(o int) RETURNS date LANGUAGE sql AS $f$ SELECT d+o FROM pl_day $f$`);
  await q(`INSERT INTO public."Partners"("Row ID","Partner Role") VALUES($1,'A')`,[id('FUND')]);
  await q(`INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES($1,$2,pg_temp.pl_t(-400),'Contribution',5000000::money)`,[id('CAP'),id('FUND')]);
  // Only these accounts carry the two bank names in this transaction (any other is set aside, rolled back at the end).
  await q(`UPDATE public."Cash Accounts" SET "Active"=false WHERE "Bank Name" IN ('SCB','TTB')`);
  await q(`INSERT INTO public."Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name","Active","Sort Order") VALUES($1,'ch:dad','Synthetic Dad SCB','SCB',true,1),($2,'ch:lisa','Synthetic Lisa TTB','TTB',true,1)`,[id('SCB'),id('TTB')]);
  const borrowers={due:id('B-DUE'),overdue:id('B-OVER'),paid:id('B-PAID'),yesterday:id('B-YDAY'),gone:id('B-GONE')};
  for(const borrower of Object.values(borrowers)){
   await q(`INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES($1,$2)`,[borrower,'Synthetic '+borrower]);
   await q(`INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted") VALUES('CI-LISA',$1,$2,pg_temp.pl_t(-30),10000::money,'ดอกเบี้ยรายวัน',100::money,'ยังไม่ปิดยอด',false,1,false)`,[borrower+'-L',borrower]);
  }
  const charge=async(borrower,day,amount,paid)=>{const c=`${borrower}:${day}`;
   await q(`INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,pg_temp.pl_t($3),0::money,$4::numeric::money)`,[c,borrower+'-L',day,amount]);
   if(paid!==null)await q(`INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES($1,$2,$3,pg_temp.pl_t($4),0::money,$5::numeric::money)`,['rp:'+c,borrower+'-L',c,paid,amount]);
  };
  await charge(borrowers.due,0,1000,null);
  await charge(borrowers.overdue,-2,300,null);await charge(borrowers.overdue,0,1000,null);
  await charge(borrowers.paid,0,1000,0);
  await charge(borrowers.gone,0,500,null);
  // Yesterday's row only: no proposal today.
  await q(`INSERT INTO public.pwa_payment_account_proposals(borrower_id,business_date,bank,cash_account_id,amount_due,likelihood,expected_amount,overdue,reason) VALUES($1,pg_temp.pl_t(-1),'SCB',$2,100,0.5,50,false,'balance')`,[borrowers.yesterday,id('SCB')]);
  // The deferred charge totals (vc_repayment_changed) settled, as at the commit of the payment.
  await q('SET CONSTRAINTS ALL IMMEDIATE');
  // The daily charge generation's proposal step, as the job runs it.
  const inserted=(await q('SELECT public.pwa_propose_payment_accounts_v2(pg_temp.pl_t(0)) AS n')).rows[0].n;
  const rows=new Map((await q(`SELECT borrower_id AS id,bank,cash_account_id AS account,reason FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pl_t(0) AND borrower_id LIKE $1`,[tag+'-%'])).rows.map(row=>[row.id,row]));
  assert.ok(inserted>=3,'the proposals written: '+inserted);
  assert.deepEqual([...rows.keys()].sort(),[borrowers.due,borrowers.gone,borrowers.overdue].sort(),'a paid-up borrower and yesterday\'s row: none today');
  assert.equal(rows.get(borrowers.overdue).bank,'SCB');assert.equal(rows.get(borrowers.overdue).reason,'overdue');
  const label={SCB:'Synthetic Dad SCB',TTB:'Synthetic Lisa TTB'},account={SCB:id('SCB'),TTB:id('TTB')};
  const expected={[borrowers.paid]:null,[borrowers.yesterday]:null};
  for(const [borrower,row] of rows)expected[borrower]={bank:row.bank,accountId:account[row.bank],label:label[row.bank]};
  // The account row gone (ON DELETE SET NULL): the bank name is the label. The lab, as the table owner, clears the
  // reference the way the foreign key would (the application may not write the table).
  const gone=rows.get(borrowers.gone).bank;
  await q(`UPDATE public.pwa_payment_account_proposals SET cash_account_id=NULL WHERE borrower_id=$1 AND business_date=pg_temp.pl_t(0)`,[borrowers.gone]);
  expected[borrowers.gone]={bank:gone,accountId:null,label:gone};

  // READ ONLY, as the read route's transaction (store.mjs): a savepoint, so the setup above stays writable for the fence.
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const ids=Object.values(borrowers);
  for(const borrower of ids)assert.deepEqual((await readBorrowerRecord(client,borrower)).details.proposedPaymentAccount,expected[borrower],'the record: '+borrower);
  assert.equal(await timeout(),'8s','a successful read leaves the statement timeout as it was');
  const listed=await readProposedAccounts(client,ids),all=await readProposedAccounts(client);
  for(const borrower of ids){assert.deepEqual(listed.get(borrower)??null,expected[borrower]);assert.deepEqual(all.get(borrower)??null,expected[borrower])}
  assert.equal(listed.has(borrowers.paid),false,'no row today: absent from the Map, null on the record');
  for(const borrower of ids)assert.deepEqual((await readBorrowerRecord(client,borrower,false,{proposedAccount:all})).details.proposedPaymentAccount,expected[borrower],'handed the walk Map: '+borrower);
  await q('ROLLBACK TO SAVEPOINT ro');

  // The application role reads it (V162 grants SELECT and nothing else).
  const app=(await q(`SELECT rolname FROM pg_roles WHERE rolname LIKE 'mw\\_app\\_%' AND has_table_privilege(oid,'public.pwa_payment_account_proposals','SELECT') LIMIT 1`)).rows[0]?.rolname;
  assert.ok(app,'an application role with SELECT');
  for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await q(`SELECT has_table_privilege($1,'public.pwa_payment_account_proposals',$2) AS ok`,[app,privilege])).rows[0].ok,false,app+' '+privilege);
  for(const version of ['v1','v2'])assert.equal((await q(`SELECT has_function_privilege($1,'public.pwa_propose_payment_accounts_${version}(date)','EXECUTE') AS ok`,[app])).rows[0].ok,false,'the application never runs the job step: '+version);

  // A reader without SELECT on the table: the record reads without the field; the batch read answers null.
  const role='r211_pl_'+randomUUID().slice(0,8).replaceAll('-','');
  await q(`CREATE ROLE ${role} NOLOGIN`);await q(`GRANT USAGE ON SCHEMA public TO ${role}`);await q(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);await q(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`);
  await q(`REVOKE SELECT ON public.pwa_payment_account_proposals FROM ${role}`);
  await q(`SET LOCAL ROLE ${role}`);
  const denied=await readBorrowerRecord(client,borrowers.due);
  assert.equal(denied.id,borrowers.due);assert.equal('proposedPaymentAccount' in denied.details,false,'left out, not failed');assert.equal(await readProposedAccounts(client,[borrowers.due]),null);
  await q('RESET ROLE');

  // The failure fence in a READ ONLY transaction: the table set aside (inside this transaction only) behind a view that
  // raises, then one that sleeps past the 2 s statement timeout.
  await q('ALTER TABLE public.pwa_payment_account_proposals RENAME TO r211_proposals_saved');
  await q(`CREATE FUNCTION public.r211_fail() RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$BEGIN RAISE EXCEPTION 'r211 synthetic proposal read failure'; END$$`);
  await q(`CREATE VIEW public.pwa_payment_account_proposals AS SELECT s.* FROM public.r211_proposals_saved s WHERE public.r211_fail()`);
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const raised=await readBorrowerRecord(client,borrowers.due);
  assert.equal(raised.id,borrowers.due);assert.equal('proposedPaymentAccount' in raised.details,false,'a raising read: left out');assert.equal(await readProposedAccounts(client),null);
  assert.equal((await q(`SELECT "Borrower Name" AS name FROM public."Borrowers" WHERE "Row ID"=$1`,[borrowers.due])).rows[0].name,'Synthetic '+borrowers.due,'the transaction is still usable');
  assert.equal(await timeout(),'8s');
  await q('ROLLBACK TO SAVEPOINT ro');
  await q(`CREATE OR REPLACE FUNCTION public.r211_fail() RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$BEGIN PERFORM pg_sleep(3); RETURN true; END$$`);
  await q('SAVEPOINT ro');await q('SET LOCAL transaction_read_only=on');
  const started=Date.now(),slow=await readBorrowerRecord(client,borrowers.due),elapsed=Date.now()-started;
  assert.equal(slow.id,borrowers.due);assert.equal('proposedPaymentAccount' in slow.details,false,'a read past the fence: left out');
  assert.ok(elapsed>=1900&&elapsed<2900,'stopped by the 2 s fence, not the 3 s sleep nor the 8 s budget: '+elapsed+' ms');
  assert.equal((await q('SELECT 1 AS one')).rows[0].one,1,'the transaction is still usable');
  assert.equal(await timeout(),'8s','the rollback restored the request statement timeout');
  assert.equal((await q('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');
 }finally{await q('ROLLBACK').catch(()=>{});await client.end()}
});
