-- R211 V162 payment account proposals (disposable cluster only; synthetic rows; everything rolls back).
-- pwa_propose_payment_accounts_v1 on today's Bangkok date (the R199 lights read today's history): only SCB and TTB, the
-- first active account of each by Sort Order; an overdue borrower to SCB; the same bank on the two days before gives the
-- other bank even when overdue, a gap breaks the run; the balance phase keeps SCB at or above TTB and within one borrower
-- of 60% of the expected amount; a rerun inserts nothing and changes nothing; the outcome does not depend on insert
-- order; one bank inactive sends everyone to the other (single_account), both inactive write nothing and the job still
-- completes; a forced proposal failure, a statement timeout included, keeps the charges and completes the job; no
-- history gives 0.5; a paid-up borrower gets no row. The ACL: the jobs owner executes it with no table grant of its own,
-- nobody else does; the application role reads the table and writes nothing; the definer searches pg_temp last. Setup
-- and checks run as postgres.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
END $$;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.pa_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
CREATE TEMP TABLE pa_day ON COMMIT DROP AS SELECT (transaction_timestamp() AT TIME ZONE 'Asia/Bangkok')::date AS d;
GRANT SELECT ON pa_day TO PUBLIC;
CREATE FUNCTION pg_temp.pa_t(o int) RETURNS date LANGUAGE sql AS $f$ SELECT d+o FROM pa_day $f$;
CREATE FUNCTION pg_temp.pa_run() RETURNS integer LANGUAGE sql AS $f$ SELECT public.pwa_propose_payment_accounts_v1(pg_temp.pa_t(0)) $f$;
CREATE FUNCTION pg_temp.pa_row(borrower text) RETURNS public.pwa_payment_account_proposals LANGUAGE sql AS
 $f$ SELECT * FROM public.pwa_payment_account_proposals WHERE borrower_id=borrower AND business_date=pg_temp.pa_t(0) $f$;
-- Only this suite's accounts carry the two bank names.
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public."Cash Accounts" WHERE "Bank Name" IN ('SCB','TTB')),'0: no SCB or TTB account before the fixtures');
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals),'0: no proposal before the fixtures');
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('PA-FUND','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('PA-CAP','PA-FUND',pg_temp.pa_t(-400),'Contribution',5000000::money);
-- Two SCB accounts (Sort Order picks PA-SCB), a bank name that only looks like one, an inactive TTB and the active TTB.
INSERT INTO public."Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name","Active","Sort Order") VALUES
 ('PA-SCB','ch:dad','Synthetic Dad SCB','SCB',true,2),('PA-SCB-2','ch:dad','Synthetic Dad SCB 2','SCB',true,5),
 ('PA-SCBX','ch:dad','Synthetic look-alike','SCB Easy',true,1),('PA-TTB-OLD','ch:dad','Synthetic old TTB','TTB',false,1),
 ('PA-TTB','ch:lisa','Synthetic Lisa TTB','TTB',true,3);

-- One loan per borrower (daily interest, auto charges off so the generator leaves it alone); a charge per listed day.
-- paid: the payment day offset of the full charge, or null for unpaid.
CREATE FUNCTION pg_temp.pa_borrower(borrower text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 INSERT INTO public."Borrowers"("Row ID","Borrower Name","Description") VALUES(borrower,'SYNTHETIC PROPOSAL '||borrower,'Proposal');
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted")
  VALUES('CI-LISA',borrower||'-L',borrower,pg_temp.pa_t(-30),10000::money,'ดอกเบี้ยรายวัน',100::money,'ยังไม่ปิดยอด',false,1,false);
END $f$;
CREATE FUNCTION pg_temp.pa_charge(borrower text,day int,amount numeric,paid int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE c text:='pa:'||borrower||':'||day;
BEGIN
 INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,borrower||'-L',pg_temp.pa_t(day),0::money,amount::money);
 IF paid IS NOT NULL THEN
  INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:'||c,borrower||'-L',c,pg_temp.pa_t(paid),0::money,amount::money);
 END IF;
END $f$;
CREATE FUNCTION pg_temp.pa_history(borrower text,day int,bank text) RETURNS void LANGUAGE sql AS $f$
 INSERT INTO public.pwa_payment_account_proposals(borrower_id,business_date,bank,cash_account_id,amount_due,likelihood,expected_amount,overdue,reason)
  VALUES(borrower,pg_temp.pa_t(day),bank,CASE bank WHEN 'SCB' THEN 'PA-SCB' ELSE 'PA-TTB' END,100,0.5,50,false,'balance') $f$;

-- The rules fixture.
SELECT pg_temp.pa_borrower('PA-B'||n) FROM generate_series(1,11) n;
SELECT pg_temp.pa_charge('PA-B1',0,1000,NULL);                                            -- no history: 0.5
SELECT pg_temp.pa_charge('PA-B2',-k,100,-k) FROM generate_series(1,8) k;                  -- eight dates on time (latest 7 count)
SELECT pg_temp.pa_charge('PA-B2',0,1000,NULL);
SELECT pg_temp.pa_charge('PA-B3',-5,100,-5),pg_temp.pa_charge('PA-B3',-4,100,-4),pg_temp.pa_charge('PA-B3',-3,100,-2),pg_temp.pa_charge('PA-B3',-2,100,-1);
SELECT pg_temp.pa_charge('PA-B3',0,1000,NULL);                                            -- 2 on time, 2 late: 4/6
SELECT pg_temp.pa_charge('PA-B4',-2,300,NULL),pg_temp.pa_charge('PA-B4',0,1000,NULL);    -- overdue, one overdue light: 1/3
SELECT pg_temp.pa_charge('PA-B5',-1,100,-1),pg_temp.pa_charge('PA-B5',0,1000,-1);        -- today paid in advance: no row
SELECT pg_temp.pa_charge('PA-B6',-3,200,NULL),pg_temp.pa_charge('PA-B6',0,1000,NULL);    -- overdue, SCB on D-2 and D-1: TTB
SELECT pg_temp.pa_history('PA-B6',-2,'SCB'),pg_temp.pa_history('PA-B6',-1,'SCB');
SELECT pg_temp.pa_charge('PA-B7',0,900,NULL);                                             -- SCB on D-3 and D-1 (gap): no rotation
SELECT pg_temp.pa_history('PA-B7',-3,'SCB'),pg_temp.pa_history('PA-B7',-1,'SCB');
SELECT pg_temp.pa_charge('PA-B8',0,800,NULL);                                             -- TTB on D-2 and D-1: SCB
SELECT pg_temp.pa_history('PA-B8',-2,'TTB'),pg_temp.pa_history('PA-B8',-1,'TTB');
SELECT pg_temp.pa_charge('PA-B9',0,1000,0);                                               -- paid today: no row
SELECT pg_temp.pa_charge('PA-B10',0,700,NULL);                                            -- TTB, SCB: no rotation
SELECT pg_temp.pa_history('PA-B10',-2,'TTB'),pg_temp.pa_history('PA-B10',-1,'SCB');
SELECT pg_temp.pa_charge('PA-B11',0,600,NULL);                                            -- partly paid today: amount due 600, remaining 250
INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:PA-B11-part','PA-B11-L','pa:PA-B11:0',pg_temp.pa_t(0),0::money,350::money);
SET CONSTRAINTS ALL IMMEDIATE;

-- 1. Access: the jobs owner executes the definer without any table grant of its own; no other role executes it; the
-- application role reads the table and writes nothing; nobody else holds anything on it.
DO $$ BEGIN
 PERFORM pg_temp.pa_assert(has_function_privilege('mw_jobs_owner_dev','public.pwa_propose_payment_accounts_v1(date)','EXECUTE')
  AND NOT has_table_privilege('mw_jobs_owner_dev','public."Payments"','SELECT') AND NOT has_table_privilege('mw_jobs_owner_dev','public.pwa_payment_account_proposals','INSERT'),'1: the jobs owner executes the definer and holds no table grant for it');
 PERFORM pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['mw_app_dev','mw_app_dev_journal_owner','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev','mw_reviewer_dml','mw_jobs_dev',
   'mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-command-dev@clever-oasis-508610-n7.iam']) r WHERE has_function_privilege(r,'public.pwa_propose_payment_accounts_v1(date)','EXECUTE')),'1: nobody else executes it');
 PERFORM pg_temp.pa_assert(has_table_privilege('mw_app_dev','public.pwa_payment_account_proposals','SELECT')
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_app_dev','public.pwa_payment_account_proposals',p)),'1: the application role reads and writes nothing');
 PERFORM pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['mw_jobs_owner_dev','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev','mw_reviewer_dml','mw-credit-app-read-dev@clever-oasis-508610-n7.iam']) r
   WHERE has_any_column_privilege(r,'public.pwa_payment_account_proposals','SELECT')),'1: no other role reads the table');
 -- R211-C-3: a definer with pg_temp searched last, so no session's temporary object can shadow what it calls.
 PERFORM pg_temp.pa_assert((SELECT prosecdef AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog, public, pg_temp']
   FROM pg_proc WHERE oid='public.pwa_propose_payment_accounts_v1(date)'::regprocedure),'1: a postgres-owned definer with search_path pg_catalog, public, pg_temp');
END $$;

-- 2. The run, as the jobs owner (definer rights: it reads Payments, Charges and the lights as the owner).
SET LOCAL ROLE mw_jobs_owner_dev;
CREATE TEMP TABLE pa_first ON COMMIT DROP AS SELECT pg_temp.pa_run() AS n;
RESET ROLE;
SELECT pg_temp.pa_assert(n=9,'2: nine borrowers proposed, got '||n) FROM pa_first;
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals p WHERE p.business_date=pg_temp.pa_t(0)
  AND NOT ((p.bank='SCB' AND p.cash_account_id='PA-SCB') OR (p.bank='TTB' AND p.cash_account_id='PA-TTB'))),'2: only SCB and TTB, the first active account of each by Sort Order');
SELECT pg_temp.pa_assert(pg_temp.pa_row('PA-B5') IS NULL AND pg_temp.pa_row('PA-B9') IS NULL,'2: paid-up borrowers (in advance, today) get no row');
SELECT pg_temp.pa_assert((r).likelihood=0.5 AND (r).expected_amount=500 AND (r).amount_due=1000 AND NOT (r).overdue,'2: no history is 0.5') FROM (SELECT pg_temp.pa_row('PA-B1') r) x;
SELECT pg_temp.pa_assert((r).likelihood=0.8889 AND (r).expected_amount=888.90,'2: seven on-time dates (8/9)') FROM (SELECT pg_temp.pa_row('PA-B2') r) x;
SELECT pg_temp.pa_assert((r).likelihood=0.6667 AND (r).expected_amount=666.70,'2: two on time and two late (4/6)') FROM (SELECT pg_temp.pa_row('PA-B3') r) x;
SELECT pg_temp.pa_assert((r).bank='SCB' AND (r).reason='overdue' AND (r).overdue AND (r).amount_due=1300 AND (r).likelihood=0.3333 AND (r).expected_amount=433.29,'2: overdue goes to SCB (1/3)') FROM (SELECT pg_temp.pa_row('PA-B4') r) x;
SELECT pg_temp.pa_assert((r).bank='TTB' AND (r).reason='rotation' AND (r).overdue,'2: SCB, SCB before: TTB even when overdue') FROM (SELECT pg_temp.pa_row('PA-B6') r) x;
SELECT pg_temp.pa_assert((r).reason='balance','2: a gap breaks the run') FROM (SELECT pg_temp.pa_row('PA-B7') r) x;
SELECT pg_temp.pa_assert((r).bank='SCB' AND (r).reason='rotation','2: TTB, TTB before: SCB') FROM (SELECT pg_temp.pa_row('PA-B8') r) x;
SELECT pg_temp.pa_assert((r).reason='balance','2: TTB, SCB is no run') FROM (SELECT pg_temp.pa_row('PA-B10') r) x;
SELECT pg_temp.pa_assert((r).amount_due=600 AND (r).reason='balance','2: amount due is remaining plus received today') FROM (SELECT pg_temp.pa_row('PA-B11') r) x;
-- The balance phase, replayed: from the rotation and overdue totals, each balance borrower by expected amount desc goes to
-- the bank further below SCB 60% / TTB 40%.
DO $$ DECLARE r record; scb numeric:=0; ttb numeric:=0; want text; BEGIN
 SELECT coalesce(sum(expected_amount) FILTER (WHERE bank='SCB'),0),coalesce(sum(expected_amount) FILTER (WHERE bank='TTB'),0) INTO scb,ttb
  FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND reason<>'balance';
 FOR r IN SELECT * FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND reason='balance' ORDER BY expected_amount DESC,amount_due DESC,borrower_id COLLATE "C" LOOP
  want:=CASE WHEN 2*scb<=3*ttb THEN 'SCB' ELSE 'TTB' END;
  PERFORM pg_temp.pa_assert(r.bank=want,'2: balance order for '||r.borrower_id);
  IF want='SCB' THEN scb:=scb+r.expected_amount; ELSE ttb:=ttb+r.expected_amount; END IF;
 END LOOP;
END $$;
-- The change log saw each new row under its borrower.
SELECT pg_temp.pa_assert((SELECT count(DISTINCT row_key) FROM public.pwa_row_changes WHERE table_name='pwa_payment_account_proposals' AND row_key LIKE 'PA-B%')=9,'2: the change log has the nine proposal borrowers');

-- 3. A rerun inserts nothing and changes nothing; the application role cannot write.
CREATE TEMP TABLE pa_snapshot ON COMMIT DROP AS SELECT * FROM public.pwa_payment_account_proposals;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=0,'3: a rerun inserts nothing');
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT * FROM public.pwa_payment_account_proposals EXCEPT SELECT * FROM pa_snapshot) AND NOT EXISTS(SELECT * FROM pa_snapshot EXCEPT SELECT * FROM public.pwa_payment_account_proposals),'3: and changes nothing');
DO $$ DECLARE refused boolean:=false; BEGIN
 BEGIN SET LOCAL ROLE mw_app_dev; UPDATE public.pwa_payment_account_proposals SET bank='TTB' WHERE borrower_id='PA-B4'; EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
 RESET ROLE;
 PERFORM pg_temp.pa_assert(refused,'3: the application role cannot change a proposal');
END $$;
-- A borrower whose charge appears later in the day is added on a rerun; the day's rows count toward the totals.
SELECT pg_temp.pa_borrower('PA-B12'),pg_temp.pa_charge('PA-B12',0,400,NULL);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=1 AND (pg_temp.pa_row('PA-B12')).bank=CASE WHEN 2*s<=3*t THEN 'SCB' ELSE 'TTB' END,'3: a later borrower is added against the day''s totals')
 FROM (SELECT sum(expected_amount) FILTER (WHERE bank='SCB') s,sum(expected_amount) FILTER (WHERE bank='TTB') t FROM pa_snapshot WHERE business_date=pg_temp.pa_t(0)) x;
-- Deleting a borrower removes its rows.
SAVEPOINT pa_delete;
DELETE FROM public."Repayments" WHERE "Ref Loans"='PA-B12-L'; DELETE FROM public."Charges" WHERE "Ref Loans"='PA-B12-L'; DELETE FROM public."Loans" WHERE "Row ID"='PA-B12-L'; DELETE FROM public."Borrowers" WHERE "Row ID"='PA-B12';
SELECT pg_temp.pa_assert(pg_temp.pa_row('PA-B12') IS NULL,'3: a deleted borrower''s proposals go with it');
ROLLBACK TO SAVEPOINT pa_delete;

-- 4. The balance phase on many borrowers: SCB at or above TTB, within one borrower of 60%; the same outcome whatever the
-- insert order. Each run is undone by its own exception block; the outcome is kept in a variable.
CREATE FUNCTION pg_temp.pa_balance_fixture(reverse boolean) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE n int;
BEGIN
 DELETE FROM public.pwa_payment_account_proposals;
 DELETE FROM public."Repayments" WHERE "Ref Loans" LIKE 'PA-B%'; DELETE FROM public."Charges" WHERE "Ref Loans" LIKE 'PA-B%';
 FOR n IN SELECT g FROM generate_series(1,24) g ORDER BY CASE WHEN reverse THEN -g ELSE g END LOOP
  PERFORM pg_temp.pa_borrower('PA-M'||lpad(n::text,2,'0'));
  -- Amounts 700..7600 with repeats (equal expected amounts break on amount due, then borrower id); some on-time history.
  PERFORM pg_temp.pa_charge('PA-M'||lpad(n::text,2,'0'),0,(n%8+1)*700+(n%3)*100,NULL);
  IF n%4=0 THEN PERFORM pg_temp.pa_charge('PA-M'||lpad(n::text,2,'0'),-1,100,-1); END IF;
 END LOOP;
END $f$;
DO $$ DECLARE first text; second text; scb numeric; ttb numeric; biggest numeric; n integer; BEGIN
 BEGIN
  PERFORM pg_temp.pa_balance_fixture(false);
  n:=pg_temp.pa_run();
  SELECT sum(expected_amount) FILTER (WHERE bank='SCB'),sum(expected_amount) FILTER (WHERE bank='TTB'),max(expected_amount) INTO scb,ttb,biggest FROM public.pwa_payment_account_proposals;
  SELECT string_agg(borrower_id||':'||bank||':'||reason,',' ORDER BY borrower_id COLLATE "C") INTO first FROM public.pwa_payment_account_proposals;
  RAISE EXCEPTION 'pa_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pa_undo' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.pa_assert(n=24 AND first NOT LIKE '%rotation%' AND first NOT LIKE '%overdue%','4: 24 balance rows, got '||n);
 PERFORM pg_temp.pa_assert(scb>=ttb AND abs(scb-0.6*(scb+ttb))<=biggest,format('4: SCB %s, TTB %s: SCB at or above TTB and within one borrower (%s) of 60%%',scb,ttb,biggest));
 BEGIN
  PERFORM pg_temp.pa_balance_fixture(true);
  PERFORM pg_temp.pa_run();
  SELECT string_agg(borrower_id||':'||bank||':'||reason,',' ORDER BY borrower_id COLLATE "C") INTO second FROM public.pwa_payment_account_proposals;
  RAISE EXCEPTION 'pa_undo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pa_undo' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.pa_assert(first=second,'4: the outcome does not depend on insert order');
END $$;

-- 5. One bank inactive: everyone to the other (single_account, rotation waived); both inactive: nothing.
SAVEPOINT pa_single;
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=10,'5: ten rows with TTB inactive');
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND (bank<>'SCB' OR reason<>'single_account' OR cash_account_id<>'PA-SCB')),'5: all SCB, single_account (PA-B8''s rotation waived)');
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID" IN ('PA-SCB','PA-SCB-2');
UPDATE public."Cash Accounts" SET "Active"=true WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=10 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND (bank<>'TTB' OR reason<>'single_account')),'5: SCB inactive: all TTB');
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=0 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'5: both inactive: no rows');
SELECT pg_temp.pa_assert(public.generate_due_charges(pg_temp.pa_t(0))>=0,'5: the generator still runs with no account');
ROLLBACK TO SAVEPOINT pa_single;
SELECT pg_temp.pa_assert((SELECT count(*) FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0))=10,'5: rolled back to the ten rows');

-- 6. The daily job: the generator proposes after a whole run (never for a listed run); a forced proposal failure is a
-- warning only, so the charges and the job journal commit. An auto daily-interest loan due today is the charge.
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
SELECT pg_temp.pa_borrower('PA-J1');
SELECT pg_temp.pa_charge('PA-J1',-2,100,-2),pg_temp.pa_charge('PA-J1',-1,100,-1);
UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='PA-J1-L';
SELECT pg_temp.pa_assert(public.generate_due_charges(pg_temp.pa_t(0),ARRAY['PA-B1-L'])=0 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'6: a listed run proposes nothing');
CREATE ROLE pa_jobs_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_jobs_dev TO pa_jobs_login WITH INHERIT TRUE, SET FALSE;
-- The jobs owner's live table grants are the operator's reviewed manifest; here broadly, as Test-StatementBatch.sql does.
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA public TO mw_jobs_owner_dev;
DELETE FROM public.pwa_job_runs WHERE job_name='daily-charges' AND business_date=pg_temp.pa_t(0);
SAVEPOINT pa_job;
CREATE FUNCTION pg_temp.pa_fail() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'pa_forced_proposal_failure'; END $f$;
CREATE TRIGGER pa_fail BEFORE INSERT ON public.pwa_payment_account_proposals FOR EACH ROW EXECUTE FUNCTION pg_temp.pa_fail();
SET SESSION AUTHORIZATION pa_jobs_login;
CREATE TEMP TABLE pa_job_result ON COMMIT DROP AS SELECT public.pwa_job_run_v1('daily-charges',(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date,'daily') AS result;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.pa_assert(result->>'state'='completed' AND (result->>'resultCount')::int>=1,'6: the job completes despite the proposal failure: '||result::text) FROM pa_job_result;
SELECT pg_temp.pa_assert(EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"='PA-J1-L' AND "Charge Date"=pg_temp.pa_t(0))
 AND EXISTS(SELECT 1 FROM public.pwa_job_runs WHERE job_name='daily-charges' AND business_date=pg_temp.pa_t(0) AND state='completed')
 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'6: the charge and the journal stay, no proposal');
ROLLBACK TO SAVEPOINT pa_job;
-- R211-C-4: a real statement timeout that lands in the proposal (query_canceled, which OTHERS does not catch) is a warning
-- too: the proposal sleeps past the job statement's 3 s timeout, the cancel is caught, and the charge and the journal
-- commit. The SET LOCAL ends with the savepoint.
SAVEPOINT pa_job;
CREATE FUNCTION pg_temp.pa_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_sleep(30); RETURN NEW; END $f$;
CREATE TRIGGER pa_slow BEFORE INSERT ON public.pwa_payment_account_proposals FOR EACH ROW EXECUTE FUNCTION pg_temp.pa_slow();
CREATE TEMP TABLE pa_job_clock ON COMMIT DROP AS SELECT clock_timestamp() AS started;
SET LOCAL statement_timeout='3s';
SET SESSION AUTHORIZATION pa_jobs_login;
CREATE TEMP TABLE pa_job_timeout ON COMMIT DROP AS SELECT public.pwa_job_run_v1('daily-charges',(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date,'daily') AS result;
RESET SESSION AUTHORIZATION;
SET LOCAL statement_timeout=0;
SELECT pg_temp.pa_assert(result->>'state'='completed' AND (result->>'resultCount')::int>=1 AND clock_timestamp()-(SELECT started FROM pa_job_clock)<interval '20 seconds',
 '6: the job completes when the proposal is cancelled by the statement timeout: '||result::text) FROM pa_job_timeout;
SELECT pg_temp.pa_assert(EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"='PA-J1-L' AND "Charge Date"=pg_temp.pa_t(0))
 AND EXISTS(SELECT 1 FROM public.pwa_job_runs WHERE job_name='daily-charges' AND business_date=pg_temp.pa_t(0) AND state='completed')
 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'6: after a timeout the charge and the journal stay, no proposal');
ROLLBACK TO SAVEPOINT pa_job;
-- Without the failure the job proposes as the jobs owner (PA-J1 included: today's charge is new).
SET SESSION AUTHORIZATION pa_jobs_login;
CREATE TEMP TABLE pa_job_ok ON COMMIT DROP AS SELECT public.pwa_job_run_v1('daily-charges',(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date,'daily') AS result;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.pa_assert(result->>'state'='completed' AND (pg_temp.pa_row('PA-J1')).amount_due=100 AND (SELECT count(*) FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND borrower_id LIKE 'PA-%')=11,'6: the job proposes the day: '||result::text) FROM pa_job_ok;
SELECT 'Payment account proposal regression passed' AS result;
ROLLBACK;
