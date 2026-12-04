import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readBcgCategories,bcgCategoryCode} from '../../services/business/bcg-category.mjs';

// R206 (owner, 4 December 2026) on a disposable PostgreSQL database at migration head (never DEV or PROD); every row and
// every object is written inside one transaction that is rolled back.
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5498/loan_manager_dev node --test tests/integration/bcg-category-lab.test.mjs
// details.bcgCategory of the borrower record equals Metabase question 378 (Borrower Detail "BCG category",
// project/scripts/metabase/BorrowerDetailCategory.mjs, copied below with its borrower filter as a parameter) over the
// borrowers of scripts/database/Test-ScheduleHealth.sql, whatever other borrowers the lab already holds; is null outside the active cohort; is left out for a reader that
// may not SELECT public.reporting_borrower_matrix_v3; and is left out, without failing the record or the transaction,
// when the view raises or runs past the 2 s fence.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const skip=!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev';
// Question 378 as published (BorrowerDetailCategory.mjs `chosen` and the query), the template tag replaced by $1.
const question378=`WITH chosen AS (SELECT borrower_id FROM public.reporting_borrower_directory_v1 WHERE borrower_id=$1
) SELECT CASE m.quadrant
 WHEN 'Cash Cow' THEN '🐄 Cash Cow' WHEN 'Dog' THEN '🐕 Dog'
 WHEN 'Star' THEN '⭐ Star' WHEN 'Question Mark' THEN '❓ Question Mark'
 ELSE coalesce(m.quadrant,'Outside active cohort') END AS "Borrower category"
 FROM chosen c LEFT JOIN public.reporting_borrower_matrix_v3 m USING(borrower_id)`;
// The question's text as a code: the label after its emoji; "Outside active cohort" is null.
const asCode=text=>{const label=text.replace(/^[^A-Za-z]+/u,'');return label==='Outside active cohort'?null:bcgCategoryCode(label)};
// The borrower and loan rows of Test-ScheduleHealth.sql (after its fixtures include, up to its first assertion, the
// deferred calculation triggers fired).
const scheduleFixture=()=>{const sql=readFileSync(new URL('../../scripts/database/Test-ScheduleHealth.sql',import.meta.url),'utf8');
 const end='SET CONSTRAINTS ALL IMMEDIATE;';return sql.slice(sql.indexOf('INSERT INTO "Borrowers"'),sql.indexOf(end)+end.length)};

test('R206 the borrower record category equals question 378; outside the cohort, no SELECT on the view, and the failure fence',{skip,timeout:60000},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 const q=(sql,params)=>client.query(sql,params);
 try{
  await q('BEGIN');
  // The route's own budget (services/lib/budget.mjs, command 8 s): the fence must leave it as it found it.
  await q(`SET LOCAL statement_timeout='8000ms'`);
  const timeout=async()=>(await q('SHOW statement_timeout')).rows[0].statement_timeout;
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-LISA'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  await q(scheduleFixture());
  // A borrower without an active loan is outside the cohort (question 378: "Outside active cohort").
  const outside='BCG-OUT-'+randomUUID().slice(0,8);await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,'Synthetic outside')`,[outside]);
  const borrowers=['SH-A','SH-B','SH-C','SH-D',outside];
  const reference=async borrowerId=>{const rows=(await q(question378,[borrowerId])).rows;assert.equal(rows.length,1,borrowerId);return asCode(rows[0]['Borrower category'])};
  const record=async borrowerId=>(await readBorrowerRecord(client,borrowerId)).details;
  const expected={};for(const id of borrowers)expected[id]=await reference(id);
  // Quadrants rank against the whole cohort, so other borrowers already in the lab (another lab test's committed rows)
  // can move a fixture borrower across the contribution boundary. Only what each borrower decides alone is asserted: SH-A
  // (reliability 100, no schedule gate) is an upper quadrant; SH-B and SH-D (gated by the automatic schedule rule) are a
  // lower one; the borrower without a loan is outside the cohort. The codes themselves are compared with question 378.
  assert.ok(['star','cash_cow'].includes(expected['SH-A']),'SH-A: '+expected['SH-A']);
  for(const id of ['SH-B','SH-D'])assert.ok(['dog','question_mark'].includes(expected[id]),id+': '+expected[id]);
  assert.equal(expected[outside],null);
  for(const id of borrowers)assert.equal((await record(id)).bcgCategory,expected[id],'the route equals question 378: '+id);
  assert.equal((await q('SELECT count(*)::int AS n FROM public.reporting_borrower_matrix_v3 WHERE borrower_id=$1',[outside])).rows[0].n,0,'no matrix row: null');
  assert.equal(await timeout(),'8s','a successful read leaves the statement timeout as it was');
  // The batch read (the offline walk and the targeted delta) gives the same codes, for listed borrowers and for all.
  const listed=await readBcgCategories(client,borrowers),all=await readBcgCategories(client);
  for(const id of borrowers){assert.equal(listed.get(id)??null,expected[id]);assert.equal(all.get(id)??null,expected[id])}
  // A reader without SELECT on the view: the record still reads, without the field, and the batch read answers null.
  const role='r206_bcg_'+randomUUID().slice(0,8).replaceAll('-','');
  await q(`CREATE ROLE ${role} NOLOGIN`);await q(`GRANT USAGE ON SCHEMA public TO ${role}`);await q(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);await q(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}`);
  await q(`REVOKE SELECT ON public.reporting_borrower_matrix_v3 FROM ${role}, PUBLIC`);
  await q(`SET LOCAL ROLE ${role}`);
  assert.equal((await q(`SELECT has_table_privilege('public.reporting_borrower_matrix_v3','SELECT') AS allowed`)).rows[0].allowed,false);
  const denied=await readBorrowerRecord(client,'SH-A');
  assert.equal(denied.id,'SH-A');assert.equal('bcgCategory' in denied.details,false,'left out, not failed');assert.equal(await readBcgCategories(client,['SH-A']),null);
  await q('RESET ROLE');
  // The failure fence: the view replaced (inside this transaction only) by one that raises, then by one that sleeps past
  // the 2 s statement timeout. The record answers without the field, and the next statement of the transaction runs.
  await q('ALTER VIEW public.reporting_borrower_matrix_v3 RENAME TO r206_matrix_saved');
  await q(`CREATE FUNCTION public.r206_boom() RETURNS text LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'r206 synthetic view failure'; END$$`);
  await q('CREATE VIEW public.reporting_borrower_matrix_v3 AS SELECT m.borrower_id,public.r206_boom() AS quadrant FROM public.r206_matrix_saved m');
  await assert.rejects(q('SAVEPOINT probe; SELECT quadrant FROM public.reporting_borrower_matrix_v3'),/r206 synthetic view failure/);await q('ROLLBACK TO SAVEPOINT probe');
  const raised=await readBorrowerRecord(client,'SH-A');
  assert.equal(raised.id,'SH-A');assert.equal('bcgCategory' in raised.details,false,'a raising view: left out');assert.equal(await readBcgCategories(client),null);
  assert.equal((await q(`SELECT "Borrower Name" AS name FROM public."Borrowers" WHERE "Row ID"='SH-A'`)).rows[0].name,'Synthetic normal','the transaction is still usable');
  assert.equal(await timeout(),'8s');
  await q('CREATE OR REPLACE VIEW public.reporting_borrower_matrix_v3 AS SELECT m.borrower_id,m.quadrant FROM public.r206_matrix_saved m CROSS JOIN LATERAL (SELECT pg_sleep(3)) s');
  const started=Date.now(),slow=await readBorrowerRecord(client,'SH-A'),elapsed=Date.now()-started;
  assert.equal(slow.id,'SH-A');assert.equal('bcgCategory' in slow.details,false,'a view past the fence: left out');
  assert.ok(elapsed>=1900&&elapsed<2900,'stopped by the 2 s fence, not the 3 s sleep nor the 8 s budget: '+elapsed+' ms');
  assert.equal((await q('SELECT 1 AS one')).rows[0].one,1,'the transaction is still usable');
  assert.equal(await timeout(),'8s','the rollback restored the request statement timeout');
 }finally{await q('ROLLBACK').catch(()=>{});await client.end()}
});
