-- R211 V162 / R220 V167 payment account proposals v2 (disposable cluster only; synthetic rows; everything rolls back).
-- pwa_propose_payment_accounts_v2 on today's Bangkok date D. History: real posted Bank Transfer receipts (Status
-- Processing posts them) into SCB or TTB accounts, D-14 to D-1. Rules: overdue always SCB; the same bank on the last two
-- payment days gives the other bank (MIX breaks the run, gaps are skipped); expected = receipts / 14, else due x 0.5 (0
-- when overdue); a habitual payer (three days, one bank) counts to that bank in the TTB budget; the fill gives TTB to the
-- smallest expected amounts while the planned TTB amount stays within least(4000, 40% of the total) less the TTB balance
-- above 5000. Also: a rerun inserts nothing and changes nothing, a later borrower meets the day's budget, a split run
-- equals a single run, the insert order does not matter; one bank inactive sends everyone to the other, both inactive
-- write nothing; a listed run proposes nothing; a forced failure and a statement timeout keep the charges and the job;
-- the ACL of v2, v1 kept. Setup and checks run as postgres.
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
CREATE TEMP SEQUENCE pa_seq;
GRANT USAGE ON SEQUENCE pa_seq TO PUBLIC;
CREATE FUNCTION pg_temp.pa_t(o int) RETURNS date LANGUAGE sql AS $f$ SELECT d+o FROM pa_day $f$;
CREATE FUNCTION pg_temp.pa_run() RETURNS integer LANGUAGE sql AS $f$ SELECT public.pwa_propose_payment_accounts_v2(pg_temp.pa_t(0)) $f$;
CREATE FUNCTION pg_temp.pa_row(borrower text) RETURNS public.pwa_payment_account_proposals LANGUAGE sql AS
 $f$ SELECT * FROM public.pwa_payment_account_proposals WHERE borrower_id=borrower AND business_date=pg_temp.pa_t(0) $f$;
-- Today's TTB borrowers, and every row as borrower:bank:reason:expected (borrower order).
CREATE FUNCTION pg_temp.pa_ttb() RETURNS text LANGUAGE sql AS
 $f$ SELECT coalesce(string_agg(borrower_id,',' ORDER BY borrower_id COLLATE "C") FILTER (WHERE bank='TTB'),'') FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) $f$;
CREATE FUNCTION pg_temp.pa_outcome() RETURNS text LANGUAGE sql AS
 $f$ SELECT string_agg(borrower_id||':'||bank||':'||reason||':'||expected_amount,',' ORDER BY borrower_id COLLATE "C") FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) $f$;
-- Only this suite's accounts carry the two bank names; no proposal and no other candidate exists.
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public."Cash Accounts" WHERE "Bank Name" IN ('SCB','TTB')),'0: no SCB or TTB account before the fixtures');
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals),'0: no proposal before the fixtures');
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('PA-FUND','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('PA-CAP','PA-FUND',pg_temp.pa_t(-400),'Contribution',5000000::money);
-- Two SCB accounts (Sort Order picks PA-SCB), a bank name that only looks like one, an old TTB (inactive; section 2
-- opens it for one receipt only) and the active TTB under its own holder, whose balance the openings in section 4 set.
INSERT INTO public."Cash Holders"("Row ID","Holder Name","Sort Order") VALUES('ch:pa','Synthetic PA holder',98);
INSERT INTO public."Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name","Active","Sort Order") VALUES
 ('PA-SCB','ch:dad','Synthetic Dad SCB','SCB',true,2),('PA-SCB-2','ch:dad','Synthetic Dad SCB 2','SCB',true,5),
 ('PA-SCBX','ch:dad','Synthetic look-alike','SCB Easy',true,1),('PA-TTB-OLD','ch:dad','Synthetic old TTB','TTB',false,1),
 ('PA-OFF','ch:pa','Synthetic PA other','Synthetic',true,9),('PA-TTB','ch:pa','Synthetic PA TTB','TTB',true,3); -- PA-OFF first: the holder's default

-- One loan per borrower (daily interest, auto charges off so the generator leaves it alone); a charge per listed day.
-- paid: the payment day offset of a direct full repayment (no receipt), or null for unpaid.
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
-- A borrower with today's charge (the amount due).
CREATE FUNCTION pg_temp.pa_due(borrower text,amount numeric) RETURNS void LANGUAGE sql AS
 $f$ SELECT pg_temp.pa_borrower(borrower); SELECT pg_temp.pa_charge(borrower,0,amount,NULL) $f$;
-- A real receipt: a charge of its own on the day, paid in full by a posted receipt into the account (one statement each).
CREATE FUNCTION pg_temp.pa_receipt(borrower text,day int,amount numeric,account text,method text DEFAULT 'Bank Transfer') RETURNS void LANGUAGE plpgsql AS $f$
DECLARE k text:=nextval('pa_seq')::text; c text:='pa:'||borrower||':r'||k;
BEGIN
 INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,borrower||'-L',pg_temp.pa_t(day),0::money,amount::money);
 INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
  VALUES(account,'PA-P'||k,borrower,c,amount::money,pg_temp.pa_t(day),'Single Full','Processing',method);
END $f$;
-- The TTB account's balance: initialize the PA holder (its other account takes the rest of the holder's balance).
CREATE FUNCTION pg_temp.pa_ttb_balance(amount numeric) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE held numeric:=(SELECT "Current Balance" FROM public."Cash Holder Balances" WHERE "Ref Cash Holder"='ch:pa');
BEGIN
 PERFORM public.initialize_cash_accounts('ch:pa',jsonb_build_object('PA-TTB',amount,'PA-OFF',held-amount),'Synthetic','Synthetic proposal balance');
 PERFORM pg_temp.pa_assert((SELECT "Current Balance" FROM public."Cash Account Balances" WHERE "Ref Cash Account"='PA-TTB')=amount,'TTB balance '||amount);
END $f$;
-- The rules 6-7 base: six borrowers without history (expected 300, 500, 1000, 2200, 2500, 3500; total 10000).
CREATE FUNCTION pg_temp.pa_fill(with_largest boolean) RETURNS void LANGUAGE sql AS $f$
 SELECT pg_temp.pa_due('PA-F1',600),pg_temp.pa_due('PA-F2',1000),pg_temp.pa_due('PA-F3',2000),pg_temp.pa_due('PA-F4',4400),pg_temp.pa_due('PA-F5',5000);
 SELECT pg_temp.pa_due('PA-F6',7000) WHERE with_largest;
$f$;
-- A habitual TTB payer (three TTB payment days, 7000 in the window: expected 500): SCB by rotation, planned TTB.
CREATE FUNCTION pg_temp.pa_habit_ttb(borrower text) RETURNS void LANGUAGE sql AS $f$
 SELECT pg_temp.pa_due(borrower,1000);
 SELECT pg_temp.pa_receipt(borrower,-6,2000,'PA-TTB');
 SELECT pg_temp.pa_receipt(borrower,-4,2000,'PA-TTB');
 SELECT pg_temp.pa_receipt(borrower,-1,3000,'PA-TTB');
$f$;

-- The charge totals settle at each statement (the deferred vc_ triggers), as at the commit of each fixture.
SET CONSTRAINTS ALL IMMEDIATE;

-- 1. Access: the jobs owner executes v2 (and still v1) without any table grant of its own; no other role executes either;
-- v2 is a postgres-owned definer that searches pg_temp last; the generator calls v2, not v1.
DO $$ BEGIN
 PERFORM pg_temp.pa_assert(has_function_privilege('mw_jobs_owner_dev','public.pwa_propose_payment_accounts_v2(date)','EXECUTE')
  AND has_function_privilege('mw_jobs_owner_dev','public.pwa_propose_payment_accounts_v1(date)','EXECUTE')
  AND NOT has_table_privilege('mw_jobs_owner_dev','public."Payments"','SELECT') AND NOT has_table_privilege('mw_jobs_owner_dev','public.pwa_payment_account_proposals','INSERT'),'1: the jobs owner executes v2 and v1 and holds no table grant for them');
 PERFORM pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['mw_app_dev','mw_app_dev_journal_owner','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev','mw_reviewer_dml','mw_jobs_dev',
   'mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-command-dev@clever-oasis-508610-n7.iam']) r CROSS JOIN unnest(ARRAY['v1','v2']) v
   WHERE has_function_privilege(r,'public.pwa_propose_payment_accounts_'||v||'(date)','EXECUTE')),'1: nobody else executes either');
 PERFORM pg_temp.pa_assert((SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type)
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.pwa_propose_payment_accounts_v2(date)'::regprocedure AND a.grantee<>p.proowner)
   =ARRAY['mw_jobs_owner_dev:EXECUTE'],'1: v2 has exactly the jobs owner''s EXECUTE');
 PERFORM pg_temp.pa_assert((SELECT prosecdef AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog, public, pg_temp']
   FROM pg_proc WHERE oid='public.pwa_propose_payment_accounts_v2(date)'::regprocedure),'1: a postgres-owned definer with search_path pg_catalog, public, pg_temp');
 PERFORM pg_temp.pa_assert((SELECT position('PERFORM public.pwa_propose_payment_accounts_v2(p_business_date);' in prosrc)>0 AND position('pwa_propose_payment_accounts_v1' in prosrc)=0
   FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure),'1: the generator calls v2');
 PERFORM pg_temp.pa_assert(has_table_privilege('mw_app_dev','public.pwa_payment_account_proposals','SELECT')
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_app_dev','public.pwa_payment_account_proposals',p)),'1: the application role reads and writes nothing');
END $$;

-- 2. Rules 1-5 (the TTB balance unknown). Receipts are 700 unless noted; due today 1000 unless noted.
SAVEPOINT pa_rules;
SELECT pg_temp.pa_due('PA-A'||lpad(n::text,2,'0'),1000) FROM generate_series(1,20) n;
-- A01: no receipt.
SELECT pg_temp.pa_receipt('PA-A02',-3,700,'PA-TTB');                                    -- TTB D-3, D-1
SELECT pg_temp.pa_receipt('PA-A02',-1,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-A03',-5,700,'PA-SCB');                                    -- SCB D-5, D-2 (gaps skipped)
SELECT pg_temp.pa_receipt('PA-A03',-2,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A04',d,700,'PA-SCB') FROM unnest(ARRAY[-6,-4,-1]) d;      -- habitual SCB
SELECT pg_temp.pa_receipt('PA-A05',d,700,'PA-TTB') FROM unnest(ARRAY[-6,-4,-1]) d;      -- habitual TTB
SELECT pg_temp.pa_receipt('PA-A06',-2,700,'PA-SCB');                                    -- SCB D-2, MIX D-1
SELECT pg_temp.pa_receipt('PA-A06',-1,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A06',-1,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-A07',-3,700,'PA-TTB');                                    -- TTB, TTB, SCB
SELECT pg_temp.pa_receipt('PA-A07',-2,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-A07',-1,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A08',-1,700,'PA-SCB');                                    -- two SCB receipts on D-1: one day
SELECT pg_temp.pa_receipt('PA-A08',-1,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A09',-15,1400,'PA-SCB');                                  -- D-15 outside, D-14 inside
SELECT pg_temp.pa_receipt('PA-A09',-14,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A10',-14,700,'PA-SCB');                                   -- SCB D-14, D-13
SELECT pg_temp.pa_receipt('PA-A10',-13,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A11',-1,700,'PA-TTB');                                    -- TTB D-1, a partial TTB receipt on D
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('PA-TTB','PA-P-A11-D','PA-A11','pa:PA-A11:0',300::money,pg_temp.pa_t(0),'Single Partial','Processing','Bank Transfer');
SELECT pg_temp.pa_charge('PA-A12',-3,200,NULL);                                         -- overdue, SCB D-2, D-1
SELECT pg_temp.pa_receipt('PA-A12',-2,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A12',-1,700,'PA-SCB');
SELECT pg_temp.pa_charge('PA-A13',-2,300,NULL);                                         -- overdue, no receipt
SELECT pg_temp.pa_charge('PA-A14',-5,200,NULL);                                         -- overdue, TTB on three days
SELECT pg_temp.pa_receipt('PA-A14',d,700,'PA-TTB') FROM unnest(ARRAY[-4,-3,-1]) d;
SELECT pg_temp.pa_receipt('PA-A15',-2,700,'PA-SCB','Cash');                             -- ignored: Cash method
SELECT pg_temp.pa_receipt('PA-A16',-2,700,'PA-TTB','Net-off at Disbursement');          -- ignored: a net-off
SELECT pg_temp.pa_receipt('PA-A17',-2,700,'PA-SCBX');                                   -- ignored: 'SCB Easy'
UPDATE public."Cash Accounts" SET "Active"=true WHERE "Row ID"='PA-TTB-OLD';               -- now-inactive TTB D-3, TTB D-1
SELECT pg_temp.pa_receipt('PA-A18',-3,700,'PA-TTB-OLD');
SELECT pg_temp.pa_receipt('PA-A18',-1,700,'PA-TTB');
INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid")  -- A19: paid today
 VALUES('rp:pa:PA-A19:0','PA-A19-L','pa:PA-A19:0',pg_temp.pa_t(0),0::money,1000::money);
SELECT pg_temp.pa_charge('PA-A20',-k,100,-k) FROM generate_series(1,8) k;               -- eight on-time dates, no receipt (8/9)
SELECT pg_temp.pa_due('PA-A'||n,1000) FROM generate_series(21,23) n;
SELECT pg_temp.pa_receipt('PA-A21',-3,700,'PA-SCB');                                    -- SCB D-3, second SCB account D-1
SELECT pg_temp.pa_receipt('PA-A21',-1,700,'PA-SCB-2');
SELECT pg_temp.pa_receipt('PA-A22',-2,700,'PA-TTB');                                    -- TTB D-2, second SCB + TTB D-1 (MIX)
SELECT pg_temp.pa_receipt('PA-A22',-1,700,'PA-SCB-2');
SELECT pg_temp.pa_receipt('PA-A22',-1,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-A23',-3,700,'PA-TTB');                                    -- TTB, MIX, TTB
SELECT pg_temp.pa_receipt('PA-A23',-2,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A23',-2,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-A23',-1,700,'PA-TTB');
SELECT pg_temp.pa_borrower('PA-A24');                                                    -- receipts, nothing due today
SELECT pg_temp.pa_receipt('PA-A24',-2,700,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-A24',-1,700,'PA-SCB');
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID"='PA-TTB-OLD';
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.pa_assert((SELECT count(*) FROM public."Payments" WHERE "Row ID" LIKE 'PA-P%' AND "Status"='Posted')=(SELECT count(*) FROM public."Payments" WHERE "Row ID" LIKE 'PA-P%')
 AND (SELECT count(*) FROM public."Payments" WHERE "Row ID" LIKE 'PA-P%')=45,'2: the 45 fixture receipts are posted');
SET LOCAL ROLE mw_jobs_owner_dev;
CREATE TEMP TABLE pa_first ON COMMIT DROP AS SELECT pg_temp.pa_run() AS n;
RESET ROLE;
SELECT pg_temp.pa_assert(n=22,'2: twenty-two borrowers proposed (as the jobs owner), got '||n) FROM pa_first;
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals p WHERE p.business_date=pg_temp.pa_t(0)
  AND NOT ((p.bank='SCB' AND p.cash_account_id='PA-SCB') OR (p.bank='TTB' AND p.cash_account_id='PA-TTB'))),'2: only SCB and TTB, the first active account of each by Sort Order');
SELECT pg_temp.pa_assert(pg_temp.pa_row('PA-A19') IS NULL,'2: paid today: no row');
SELECT pg_temp.pa_assert(pg_temp.pa_row('PA-A24') IS NULL,'2: receipts in the window but nothing due: no row');
CREATE FUNCTION pg_temp.pa_is(borrower text,bank text,reason text,expected numeric) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r public.pwa_payment_account_proposals:=pg_temp.pa_row(borrower);
BEGIN
 PERFORM pg_temp.pa_assert(r.borrower_id IS NOT NULL AND (bank IS NULL OR r.bank=bank) AND r.reason=reason AND r.expected_amount=expected,
  format('2: %s expected %s %s %s, got %s %s %s',borrower,coalesce(bank,'any'),reason,expected,r.bank,r.reason,r.expected_amount));
END $f$;
SELECT pg_temp.pa_is('PA-A01',NULL,'balance',500.00);
SELECT pg_temp.pa_assert((r).likelihood=0.5 AND (r).amount_due=1000 AND NOT (r).overdue,'2: A01 no history is 0.5') FROM (SELECT pg_temp.pa_row('PA-A01') r) x;
SELECT pg_temp.pa_is('PA-A02','SCB','rotation',100.00);
SELECT pg_temp.pa_is('PA-A03','TTB','rotation',100.00);
SELECT pg_temp.pa_is('PA-A04','TTB','rotation',150.00);
SELECT pg_temp.pa_is('PA-A05','SCB','rotation',150.00);
SELECT pg_temp.pa_is('PA-A06',NULL,'balance',150.00);
SELECT pg_temp.pa_is('PA-A07',NULL,'balance',150.00);
SELECT pg_temp.pa_is('PA-A08',NULL,'balance',100.00);
SELECT pg_temp.pa_is('PA-A09',NULL,'balance',50.00);
SELECT pg_temp.pa_is('PA-A10','TTB','rotation',100.00);
SELECT pg_temp.pa_is('PA-A11',NULL,'balance',50.00);
SELECT pg_temp.pa_assert((r).amount_due=1000,'2: A11 the amount due counts what was received today') FROM (SELECT pg_temp.pa_row('PA-A11') r) x;
SELECT pg_temp.pa_is('PA-A12','SCB','overdue',100.00);
SELECT pg_temp.pa_assert((r).overdue AND (r).amount_due=1200,'2: A12 overdue, amount due 1200') FROM (SELECT pg_temp.pa_row('PA-A12') r) x;
SELECT pg_temp.pa_is('PA-A13','SCB','overdue',0);
SELECT pg_temp.pa_is('PA-A14','SCB','overdue',150.00);
SELECT pg_temp.pa_is('PA-A15',NULL,'balance',500.00);
SELECT pg_temp.pa_is('PA-A16',NULL,'balance',500.00);
SELECT pg_temp.pa_is('PA-A17',NULL,'balance',500.00);
SELECT pg_temp.pa_is('PA-A18','SCB','rotation',100.00);
SELECT pg_temp.pa_is('PA-A20',NULL,'balance',500.00);
SELECT pg_temp.pa_assert((r).likelihood=0.8889,'2: A20 likelihood is v1''s (8/9) and does not drive the expected amount') FROM (SELECT pg_temp.pa_row('PA-A20') r) x;
SELECT pg_temp.pa_is('PA-A21','TTB','rotation',100.00);                                  -- the second SCB account is SCB
SELECT pg_temp.pa_is('PA-A22',NULL,'balance',150.00);                                    -- second SCB + TTB is MIX, not TTB
SELECT pg_temp.pa_is('PA-A23',NULL,'balance',200.00);
-- The fill, replayed from the stored rows: planned TTB from the rotation and overdue rows (habit bank A05 and A14 TTB,
-- A04 SCB; else the stored bank), then each balance row by expected, amount due, borrower id.
DO $$ DECLARE r record; planned numeric; target numeric; want text; BEGIN
 SELECT greatest(0,least(4000,0.40*sum(expected_amount))),
  sum(expected_amount) FILTER (WHERE reason<>'balance' AND CASE WHEN borrower_id IN ('PA-A05','PA-A14') THEN 'TTB' WHEN borrower_id='PA-A04' THEN 'SCB' ELSE bank END='TTB')
  INTO target,planned FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
 PERFORM pg_temp.pa_assert(planned=600.00 AND target=1760.00,format('2: planned TTB %s (A03, A05, A10, A14, A21), target %s',planned,target));
 FOR r IN SELECT * FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND reason='balance' ORDER BY expected_amount,amount_due,borrower_id COLLATE "C" LOOP
  want:=CASE WHEN planned+r.expected_amount<=target THEN 'TTB' ELSE 'SCB' END;
  PERFORM pg_temp.pa_assert(r.bank=want,'2: fill order for '||r.borrower_id);
  IF want='TTB' THEN planned:=planned+r.expected_amount; END IF;
 END LOOP;
END $$;
SELECT pg_temp.pa_assert((SELECT count(DISTINCT row_key) FROM public.pwa_row_changes WHERE table_name='pwa_payment_account_proposals' AND row_key LIKE 'PA-A%')=22,'2: the change log has the twenty-two proposal borrowers');
-- A rerun inserts nothing and changes nothing; the application role cannot write.
CREATE TEMP TABLE pa_snapshot ON COMMIT DROP AS SELECT * FROM public.pwa_payment_account_proposals;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=0,'2: a rerun inserts nothing');
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT * FROM public.pwa_payment_account_proposals EXCEPT SELECT * FROM pa_snapshot) AND NOT EXISTS(SELECT * FROM pa_snapshot EXCEPT SELECT * FROM public.pwa_payment_account_proposals),'2: and changes nothing');
DO $$ DECLARE refused boolean:=false; BEGIN
 BEGIN SET LOCAL ROLE mw_app_dev; UPDATE public.pwa_payment_account_proposals SET bank='TTB' WHERE borrower_id='PA-A13'; EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
 RESET ROLE;
 PERFORM pg_temp.pa_assert(refused,'2: the application role cannot change a proposal');
END $$;
-- v1 stays installed and runs as the jobs owner (rollback path): on a cleared day it proposes the same borrowers.
SAVEPOINT pa_v1;
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
SET LOCAL ROLE mw_jobs_owner_dev;
CREATE TEMP TABLE pa_v1_run ON COMMIT DROP AS SELECT public.pwa_propose_payment_accounts_v1(pg_temp.pa_t(0)) AS n;
RESET ROLE;
SELECT pg_temp.pa_assert(n=22,'2: v1 still runs, got '||n) FROM pa_v1_run;
ROLLBACK TO SAVEPOINT pa_v1;
ROLLBACK TO SAVEPOINT pa_rules;

-- 3. The planned bank (rule 5) in the budget: a borrower H (expected 500) and a fill borrower F (due 600, expected 300);
-- the target is 0.40 x 800 = 320, so F goes TTB exactly when H is not counted to TTB.
CREATE FUNCTION pg_temp.pa_pair(label text,h_bank text,h_reason text,f_bank text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 PERFORM pg_temp.pa_due('PA-PF',600);
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM pg_temp.pa_assert(pg_temp.pa_run()=2,'3: '||label||': two rows');
 PERFORM pg_temp.pa_assert((pg_temp.pa_row('PA-PH')).bank=h_bank AND (pg_temp.pa_row('PA-PH')).reason=h_reason AND (pg_temp.pa_row('PA-PH')).expected_amount=500
  AND (pg_temp.pa_row('PA-PF')).bank=f_bank AND (pg_temp.pa_row('PA-PF')).reason='balance',format('3: %s: %s',label,pg_temp.pa_outcome()));
END $f$;
SAVEPOINT pa_pair;
SELECT pg_temp.pa_due('PA-PH',1000);                                                        -- habitual SCB: TTB, not counted
SELECT pg_temp.pa_receipt('PA-PH',-6,2000,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-4,2000,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-1,3000,'PA-SCB');
SELECT pg_temp.pa_pair('habitual SCB','TTB','rotation','TTB');
ROLLBACK TO SAVEPOINT pa_pair;
SELECT pg_temp.pa_habit_ttb('PA-PH');                                                       -- habitual TTB: SCB, counted
SELECT pg_temp.pa_pair('habitual TTB','SCB','rotation','SCB');
ROLLBACK TO SAVEPOINT pa_pair;
SELECT pg_temp.pa_due('PA-PH',1000);                                                        -- SCB D-5, D-2: TTB, counted
SELECT pg_temp.pa_receipt('PA-PH',-5,3500,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-2,3500,'PA-SCB');
SELECT pg_temp.pa_pair('SCB twice','TTB','rotation','SCB');
ROLLBACK TO SAVEPOINT pa_pair;
SELECT pg_temp.pa_due('PA-PH',1000),pg_temp.pa_charge('PA-PH',-7,200,NULL);                -- overdue, TTB three days: counted
SELECT pg_temp.pa_receipt('PA-PH',-6,2000,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-PH',-4,2000,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-PH',-1,3000,'PA-TTB');
SELECT pg_temp.pa_pair('overdue habitual TTB','SCB','overdue','SCB');
ROLLBACK TO SAVEPOINT pa_pair;
SELECT pg_temp.pa_due('PA-PH',1000),pg_temp.pa_charge('PA-PH',-7,200,NULL);                -- overdue, SCB three days: not counted
SELECT pg_temp.pa_receipt('PA-PH',-6,2000,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-4,2000,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-1,3000,'PA-SCB');
SELECT pg_temp.pa_pair('overdue habitual SCB','SCB','overdue','TTB');
ROLLBACK TO SAVEPOINT pa_pair;
SELECT pg_temp.pa_due('PA-PH',1000);                                                        -- SCB, TTB, TTB: SCB, no habit, not counted
SELECT pg_temp.pa_receipt('PA-PH',-6,2000,'PA-SCB');
SELECT pg_temp.pa_receipt('PA-PH',-4,2000,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-PH',-1,3000,'PA-TTB');
SELECT pg_temp.pa_pair('SCB, TTB, TTB','SCB','rotation','TTB');
ROLLBACK TO SAVEPOINT pa_pair;

-- 4. Rules 6-7: the TTB budget fill on the six base borrowers (TTB balance unknown unless set).
-- A balance case, undone by its own exception block. rotation: also PA-FR, SCB on two days (expected 500), proposed TTB
-- by rotation whatever the target.
CREATE FUNCTION pg_temp.pa_with_balance(amount numeric,want text,rotation boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 PERFORM pg_temp.pa_fill(true);
 IF rotation THEN
  PERFORM pg_temp.pa_due('PA-FR',1000); PERFORM pg_temp.pa_receipt('PA-FR',-5,3500,'PA-SCB'); PERFORM pg_temp.pa_receipt('PA-FR',-2,3500,'PA-SCB');
 END IF;
 PERFORM pg_temp.pa_ttb_balance(amount);
 PERFORM pg_temp.pa_assert(pg_temp.pa_run()=CASE WHEN rotation THEN 7 ELSE 6 END AND pg_temp.pa_ttb()=want
  AND (NOT rotation OR ((pg_temp.pa_row('PA-FR')).bank='TTB' AND (pg_temp.pa_row('PA-FR')).reason='rotation')),format('4: TTB balance %s: TTB %s, got %s',amount,want,pg_temp.pa_outcome()));
 RAISE EXCEPTION 'pa_undo';
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pa_undo' THEN RAISE; END IF;
END $f$;
-- The tie-break fixture, forward or reversed insert order.
CREATE FUNCTION pg_temp.pa_tie(reverse boolean) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE b text;
BEGIN
 FOR b IN SELECT x FROM unnest(ARRAY['PA-T1','PA-T2','PA-T3','PA-T9']) WITH ORDINALITY u(x,i) ORDER BY CASE WHEN reverse THEN -i ELSE i END LOOP
  PERFORM pg_temp.pa_due(b,CASE b WHEN 'PA-T3' THEN 800 WHEN 'PA-T9' THEN 2500 ELSE 1000 END);
  IF b='PA-T3' THEN PERFORM pg_temp.pa_receipt(b,-3,7000,'PA-SCB'); END IF;
 END LOOP;
 SET CONSTRAINTS ALL IMMEDIATE;
END $f$;
SAVEPOINT pa_fill;
SELECT pg_temp.pa_fill(true);
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=6,'4: base: six rows');
SELECT pg_temp.pa_assert(pg_temp.pa_outcome()='PA-F1:TTB:balance:300.00,PA-F2:TTB:balance:500.00,PA-F3:TTB:balance:1000.00,PA-F4:TTB:balance:2200.00,PA-F5:SCB:balance:2500.00,PA-F6:SCB:balance:3500.00',
 '4: base: target 4000, TTB exactly 4000 (the boundary included): '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;
SELECT pg_temp.pa_fill(false);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=5 AND pg_temp.pa_ttb()='PA-F1,PA-F2,PA-F3','4: without the 3500 borrower: target 2600 (share), TTB 1800: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;
SELECT pg_temp.pa_fill(true),pg_temp.pa_due('PA-F8',20000);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=7 AND pg_temp.pa_ttb()='PA-F1,PA-F2,PA-F3,PA-F4' AND (pg_temp.pa_row('PA-F8')).bank='SCB','4: a due-20000 borrower: target 4000 (cap), as base: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;
SELECT pg_temp.pa_with_balance(-3000,'PA-F1,PA-F2,PA-F3,PA-F4');                         -- below the limit, negative included: as base
SELECT pg_temp.pa_with_balance(0,'PA-F1,PA-F2,PA-F3,PA-F4');
SELECT pg_temp.pa_with_balance(4000,'PA-F1,PA-F2,PA-F3,PA-F4');
SELECT pg_temp.pa_with_balance(5000,'PA-F1,PA-F2,PA-F3,PA-F4');
SELECT pg_temp.pa_with_balance(6000,'PA-F1,PA-F2,PA-F3');
SELECT pg_temp.pa_with_balance(9000,'');
SELECT pg_temp.pa_with_balance(12000,'');
SELECT pg_temp.pa_with_balance(9000,'PA-FR',true);                                        -- target 0: rotation still TTB, no fill to TTB
SELECT pg_temp.pa_assert(NOT EXISTS(SELECT 1 FROM public.r008_cash_account_cutover WHERE "Ref Cash Account" IN ('PA-TTB','PA-OFF')),'4: each balance case rolled back');
-- A habitual TTB rotation payer (expected 500, planned TTB): the 2200 borrower no longer fits.
SELECT pg_temp.pa_fill(true),pg_temp.pa_habit_ttb('PA-F0');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=7 AND pg_temp.pa_ttb()='PA-F1,PA-F2,PA-F3' AND (pg_temp.pa_row('PA-F0')).bank='SCB' AND (pg_temp.pa_row('PA-F0')).reason='rotation'
 AND (pg_temp.pa_row('PA-F4')).bank='SCB','4: a habitual TTB payer counts to TTB: '||pg_temp.pa_outcome());
SELECT pg_temp.pa_outcome() AS pa_single_run \gset
ROLLBACK TO SAVEPOINT pa_fill;
-- Tie-break: X (due 800, one SCB payment day of 7000: expected 500), Y1 and Y2 (due 1000, expected 500), BIG (due 2500,
-- expected 1250): target 0.40 x 2750 = 1100, so the order X, Y1, Y2 gives X and Y1 TTB. X sorts last by id.
SELECT pg_temp.pa_tie(false);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=4 AND pg_temp.pa_outcome()='PA-T1:TTB:balance:500.00,PA-T2:SCB:balance:500.00,PA-T3:TTB:balance:500.00,PA-T9:SCB:balance:1250.00',
 '4: equal expected amounts: the smaller amount due first, then the borrower id: '||pg_temp.pa_outcome());
SELECT pg_temp.pa_outcome() AS pa_tie_forward \gset
ROLLBACK TO SAVEPOINT pa_fill;
SELECT pg_temp.pa_tie(true);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=4 AND pg_temp.pa_outcome()=:'pa_tie_forward','4: the reversed insert order gives the identical outcome: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;

-- 5. Reruns: the day's rows count toward the total and the budget; a split run equals a single run.
SELECT pg_temp.pa_fill(true);
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=6,'5: base run');
CREATE TEMP TABLE pa_base ON COMMIT DROP AS SELECT * FROM public.pwa_payment_account_proposals;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=0 AND NOT EXISTS(SELECT * FROM public.pwa_payment_account_proposals EXCEPT SELECT * FROM pa_base)
 AND NOT EXISTS(SELECT * FROM pa_base EXCEPT SELECT * FROM public.pwa_payment_account_proposals),'5: a plain rerun inserts nothing and changes nothing');
SELECT pg_temp.pa_due('PA-F7',400);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=1 AND (pg_temp.pa_row('PA-F7')).bank='SCB' AND (pg_temp.pa_row('PA-F7')).reason='balance' AND pg_temp.pa_ttb()='PA-F1,PA-F2,PA-F3,PA-F4',
 '5: a later due-400 borrower: 4000 + 200 > 4000, SCB: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;
SELECT pg_temp.pa_fill(false);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=5,'5: share-cap run');
SELECT pg_temp.pa_due('PA-F7',400);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=1 AND (pg_temp.pa_row('PA-F7')).bank='TTB' AND pg_temp.pa_ttb()='PA-F1,PA-F2,PA-F3,PA-F7',
 '5: the same borrower after the share-cap run: 1800 + 200 <= 2680, TTB: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;
-- Split: the habitual TTB payer proposed first (SCB, stored), the six base borrowers later: its habit still counts to TTB.
SELECT pg_temp.pa_habit_ttb('PA-F0');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.pa_assert(pg_temp.pa_run()=1 AND (pg_temp.pa_row('PA-F0')).bank='SCB','5: split: the habitual payer first');
SELECT pg_temp.pa_fill(true);
SELECT pg_temp.pa_assert(pg_temp.pa_run()=6 AND pg_temp.pa_outcome()=:'pa_single_run','5: a split run equals the single run: '||pg_temp.pa_outcome());
ROLLBACK TO SAVEPOINT pa_fill;

-- 6. One bank inactive: everyone to the other (single_account, rotation and overdue waived, the expected amount as
-- usual); both inactive: nothing, and the generator still runs.
SELECT pg_temp.pa_due('PA-S1',1000);                                                        -- rotation would give SCB
SELECT pg_temp.pa_receipt('PA-S1',-2,700,'PA-TTB');
SELECT pg_temp.pa_receipt('PA-S1',-1,700,'PA-TTB');
SELECT pg_temp.pa_due('PA-S2',1000),pg_temp.pa_charge('PA-S2',-2,300,NULL);                -- overdue would give SCB
SELECT pg_temp.pa_due('PA-S3',1000);                                                        -- no history
SET CONSTRAINTS ALL IMMEDIATE;
SAVEPOINT pa_single;
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=3 AND pg_temp.pa_outcome()='PA-S1:SCB:single_account:100.00,PA-S2:SCB:single_account:0,PA-S3:SCB:single_account:500.00'
 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE cash_account_id<>'PA-SCB'),'6: TTB inactive: all SCB: '||pg_temp.pa_outcome());
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID" IN ('PA-SCB','PA-SCB-2');
UPDATE public."Cash Accounts" SET "Active"=true WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=3 AND pg_temp.pa_outcome()='PA-S1:TTB:single_account:100.00,PA-S2:TTB:single_account:0,PA-S3:TTB:single_account:500.00','6: SCB inactive: all TTB, the overdue borrower too: '||pg_temp.pa_outcome());
DELETE FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0);
UPDATE public."Cash Accounts" SET "Active"=false WHERE "Row ID"='PA-TTB';
SELECT pg_temp.pa_assert(pg_temp.pa_run()=0 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'6: both inactive: no rows');
SELECT pg_temp.pa_assert(public.generate_due_charges(pg_temp.pa_t(0))>=0,'6: the generator still runs with no account');
ROLLBACK TO SAVEPOINT pa_single;

-- 7. The daily job: the generator proposes after a whole run (never for a listed run); a forced proposal failure is a
-- warning only, so the charges and the job journal commit. An auto daily-interest loan due today is the charge.
SELECT pg_temp.pa_borrower('PA-J1');
SELECT pg_temp.pa_charge('PA-J1',-2,100,-2),pg_temp.pa_charge('PA-J1',-1,100,-1);
UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='PA-J1-L';
SELECT pg_temp.pa_assert(public.generate_due_charges(pg_temp.pa_t(0),ARRAY['PA-S1-L'])=0 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'7: a listed run proposes nothing');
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
SELECT pg_temp.pa_assert(result->>'state'='completed' AND (result->>'resultCount')::int>=1,'7: the job completes despite the proposal failure: '||result::text) FROM pa_job_result;
SELECT pg_temp.pa_assert(EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"='PA-J1-L' AND "Charge Date"=pg_temp.pa_t(0))
 AND EXISTS(SELECT 1 FROM public.pwa_job_runs WHERE job_name='daily-charges' AND business_date=pg_temp.pa_t(0) AND state='completed')
 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'7: the charge and the journal stay, no proposal');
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
 '7: the job completes when the proposal is cancelled by the statement timeout: '||result::text) FROM pa_job_timeout;
SELECT pg_temp.pa_assert(EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"='PA-J1-L' AND "Charge Date"=pg_temp.pa_t(0))
 AND EXISTS(SELECT 1 FROM public.pwa_job_runs WHERE job_name='daily-charges' AND business_date=pg_temp.pa_t(0) AND state='completed')
 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0)),'7: after a timeout the charge and the journal stay, no proposal');
ROLLBACK TO SAVEPOINT pa_job;
-- Without the failure the job proposes as the jobs owner through v2 (PA-J1 included: today's charge is new; PA-S1 by
-- rotation, which v1 would not see).
SET SESSION AUTHORIZATION pa_jobs_login;
CREATE TEMP TABLE pa_job_ok ON COMMIT DROP AS SELECT public.pwa_job_run_v1('daily-charges',(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date,'daily') AS result;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.pa_assert(result->>'state'='completed' AND (pg_temp.pa_row('PA-J1')).amount_due=100 AND (pg_temp.pa_row('PA-S1')).reason='rotation' AND (pg_temp.pa_row('PA-S1')).bank='SCB'
 AND (SELECT count(*) FROM public.pwa_payment_account_proposals WHERE business_date=pg_temp.pa_t(0) AND borrower_id LIKE 'PA-%')=4,'7: the job proposes the day through v2: '||result::text) FROM pa_job_ok;
SELECT 'Payment account proposal regression passed' AS result;
ROLLBACK;
