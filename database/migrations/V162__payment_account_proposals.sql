-- R211 payment account proposals (owner request and authorization of 5 December 2026, promotion to PROD including this
-- migration; Archie's design, orchestrator-accepted). V161 is applied and stays.
-- During the daily charge generation each borrower with an amount due today gets one proposed account, SCB or TTB, to
-- transfer today's due amount into. The Collection borrower detail shows its label after the five numbers. A display
-- hint: nothing financial reads it, no payment, charge, ledger row or notification follows from it.
-- Rules (owner): (1) more money to SCB than TTB; (2) never the same account for the same borrower three days running;
-- (3) overdue payments prefer SCB; (4) only SCB and TTB.
-- Objects:
--  1. Table pwa_payment_account_proposals (owner: the migration runner, postgres): primary key (borrower_id,
--     business_date) (the borrower first, so the change-log key is the primary key's first column, as V147); borrower_id
--     references "Borrowers" ON DELETE CASCADE; bank SCB or TTB; cash_account_id references "Cash Accounts" ON DELETE SET
--     NULL; amount_due (the Collection "Amount due"), likelihood, expected_amount (amount_due x likelihood), overdue,
--     reason (rotation, overdue, balance or single_account), created_at. Insert-only: only the proposal function writes
--     it, a row never changes, and only a borrower's deletion removes rows.
--  2. pwa_propose_payment_accounts_v1(p_business_date date) RETURNS integer (rows inserted): SECURITY DEFINER, owner the
--     migration runner (postgres), pinned search_path (pg_catalog, public, then pg_temp last), EXECUTE for
--     mw_jobs_owner_<env> only (the daily charge job runs as that owner and reads no Payments and only some Charges
--     columns; the definer reads them, the job owner gains one EXECUTE and no table grant). Insert-only, ON CONFLICT DO NOTHING: a rerun inserts nothing for a borrower already
--     proposed, and the day's existing rows count toward the bank totals. Deterministic for the same data.
--     Candidates: borrowers with an amount remaining on charges dated on or before the day, the eligible rows and
--     remaining sum of the Collection read (services/api/collection-read-contract.mjs); amount_due = remaining + received
--     today (the Collection "Amount due"); overdue = an unpaid charge dated before the day.
--     Likelihood: the R199 lights (the latest seven eligible due dates of reporting_charge_payment_health_v1; on time 1,
--     late 0.5, overdue 0), smoothed (sum + 1) / (n + 2) (no history 0.5), rounded to 4 places; expected_amount rounded
--     to 2 places.
--     Accounts: the active "Cash Accounts" with "Bank Name" exactly 'SCB' and 'TTB', the first by "Sort Order" then
--     "Row ID" (not "Default Account"). One bank missing: every borrower goes to the other (single_account; rule 2
--     waived). Both missing: no rows.
--     Order: (a) rule 2: the same bank on the two calendar days before (a gap breaks the run) gives the other bank
--     (rotation), whatever else holds; (b) the remaining overdue borrowers go to SCB (overdue); (c) the rest, by expected
--     amount desc, amount due desc, borrower id (C collation), each to the bank further below its target share of the
--     expected amount, SCB 60% and TTB 40% (2 x SCB <= 3 x TTB gives SCB; ties SCB) (balance).
--  3. generate_due_charges(date, text[]) replaced (owner, ACL and attributes kept): after a whole run (p_loans NULL, the
--     daily job) it calls the proposal inside its own exception block, so a proposal failure, a statement timeout or a
--     cancel included (query_canceled, caught by name), is a WARNING and never rolls back the charges or the job
--     journal. pwa_job_run_v1 (mw_jobs_owner_<env>) is not changed.
--  4. The V97 change-log triggers zzzzzzz_pwa_row_change('borrower_id') and zzzzzzz_pwa_row_truncate, ENABLE ALWAYS, so
--     every device's offline dataset re-reads a borrower whose proposal appears.
--  5. Grants: mw_app_<env> SELECT on the table (the borrower record read); PUBLIC and every other grantee, including
--     PROD's default-privilege grantee mw_integration_agent, are revoked from the table and the function.
-- Not built: an hourly top-up for charges created later in the day (it would need a change to a jobs-owner function or to
-- refresh_daily_analytics, which other paths call); such a borrower shows "No proposal today" until the next day.
-- Preflight: as V150. On Cloud SQL the runner needs the owner window for mw_changes_owner_<env> to attach
-- pwa_track_row_change() (owner-authority-cli.mjs prepare, then restore).
-- Rollback: the PWA hides the line when the field is absent; a later migration may restore the V120 body of
-- generate_due_charges and drop the function and table.

DO $preflight$
DECLARE problems text[]:='{}'; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; r text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 FOREACH r IN ARRAY ARRAY['mw_app_'||suffix,'mw_changes_owner_'||suffix,'mw_jobs_owner_'||suffix] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN problems:=problems||format('V162 needs the role %s',r); END IF;
 END LOOP;
 IF to_regclass('public.pwa_payment_account_proposals') IS NOT NULL OR to_regprocedure('public.pwa_propose_payment_accounts_v1(date)') IS NOT NULL THEN
  problems:=problems||'V162: a new object already exists'::text; END IF;
 IF to_regprocedure('public.generate_due_charges(date,text[])') IS NULL
   OR position('IF result IS NOT NULL THEN generated:=generated+1; END IF;' in (SELECT prosrc FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure))=0
   OR position('pwa_propose_payment_accounts_v1' in (SELECT prosrc FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure))>0 THEN
  problems:=problems||'V162: generate_due_charges(date,text[]) is not the V120 body'::text; END IF;
 IF NOT has_function_privilege(current_user,'public.generate_due_charges(date,text[])','EXECUTE')
   OR NOT pg_has_role(current_user,(SELECT proowner FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure),'USAGE') THEN
  problems:=problems||format('%s cannot replace generate_due_charges(date,text[])',current_user); END IF;
 IF to_regclass('public.reporting_charge_payment_health_v1') IS NULL THEN problems:=problems||'V162 needs reporting_charge_payment_health_v1'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Repayments"'::regclass AND attname='Late Charge Paid' AND attnum>0 AND NOT attisdropped) THEN
  problems:=problems||'V162 needs "Repayments"."Late Charge Paid" (V132)'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid='public."Borrowers"'::regclass AND k.contype='p' AND cardinality(k.conkey)=1
   AND (SELECT attname FROM pg_attribute WHERE attrelid=k.conrelid AND attnum=k.conkey[1])='Row ID') THEN problems:=problems||'V162: "Borrowers" primary key is not ("Row ID")'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid='public."Cash Accounts"'::regclass AND k.contype='p' AND cardinality(k.conkey)=1
   AND (SELECT attname FROM pg_attribute WHERE attrelid=k.conrelid AND attnum=k.conkey[1])='Row ID') THEN problems:=problems||'V162: "Cash Accounts" primary key is not ("Row ID")'::text; END IF;
 IF to_regprocedure('public.pwa_track_row_change()') IS NULL THEN
  problems:=problems||'V162 needs pwa_track_row_change() (V97)'::text;
 ELSIF NOT has_function_privilege(current_user,'public.pwa_track_row_change()','EXECUTE') THEN
  -- CREATE TRIGGER needs EXECUTE on the trigger function; only its owner holds it (V97).
  problems:=problems||format('%s cannot attach pwa_track_row_change() (owner window required: owner-authority-cli.mjs prepare --owner mw_changes_owner_%s)',current_user,suffix);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) AND NOT has_schema_privilege(current_user,'public','CREATE') THEN
  problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V162 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- 1. The table: one proposed account per borrower and business date.
CREATE TABLE public.pwa_payment_account_proposals (
 borrower_id text NOT NULL REFERENCES public."Borrowers"("Row ID") ON DELETE CASCADE,
 business_date date NOT NULL,
 bank text NOT NULL CHECK (bank IN ('SCB','TTB')),
 cash_account_id text REFERENCES public."Cash Accounts"("Row ID") ON DELETE SET NULL,
 amount_due numeric NOT NULL CHECK (amount_due>0),
 likelihood numeric NOT NULL CHECK (likelihood>0 AND likelihood<1),
 expected_amount numeric NOT NULL CHECK (expected_amount>=0),
 overdue boolean NOT NULL,
 reason text NOT NULL CHECK (reason IN ('rotation','overdue','balance','single_account')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (borrower_id,business_date)
);
CREATE INDEX pwa_payment_account_proposals_day ON public.pwa_payment_account_proposals(business_date);
CREATE INDEX pwa_payment_account_proposals_account ON public.pwa_payment_account_proposals(cash_account_id);
COMMENT ON TABLE public.pwa_payment_account_proposals IS 'R211: the account (SCB or TTB) proposed to each borrower with an amount due, per business date, written by pwa_propose_payment_accounts_v1 during the daily charge generation. Insert-only. Display hint: nothing financial reads it.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.borrower_id IS 'R211: the borrower; the rows go with the borrower.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.business_date IS 'R211: the Bangkok business date of the charge generation run.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.bank IS 'R211: SCB or TTB, the "Bank Name" of the proposed account.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.cash_account_id IS 'R211: the proposed active "Cash Accounts" row of that bank (first by "Sort Order", then "Row ID"); null only after the account is deleted.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.amount_due IS 'R211: the Collection "Amount due" at the run: the amount remaining on charges dated on or before the day plus what was received that day.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.likelihood IS 'R211: payment likelihood from the R199 lights of the latest seven due dates (on time 1, late 0.5, overdue 0), (sum + 1) / (n + 2), 4 places.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.expected_amount IS 'R211: amount_due x likelihood, 2 places; the bank totals balance this amount (SCB 60%, TTB 40%).';
COMMENT ON COLUMN public.pwa_payment_account_proposals.overdue IS 'R211: the borrower had an unpaid charge dated before the day.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.reason IS 'R211: rotation (the same bank the two days before), overdue (SCB), balance (the bank further below its share) or single_account (only one bank has an active account).';

-- 2. The proposal (the daily charge job, as the jobs owner). Definer rights: the job owner reads no Payments and only some
-- Charges columns; this function reads them as the migration runner and writes only its own table.
CREATE FUNCTION public.pwa_propose_payment_accounts_v1(p_business_date date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE scb_id text; ttb_id text; scb_total numeric:=0; ttb_total numeric:=0; r record; chosen text; why text; added integer; inserted integer:=0;
BEGIN
 IF p_business_date IS NULL OR NOT isfinite(p_business_date) THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 -- Rule 4: the first active SCB and TTB accounts (exact bank names; "Default Account" plays no part).
 SELECT a."Row ID" INTO scb_id FROM public."Cash Accounts" a WHERE a."Active" AND a."Bank Name"='SCB' ORDER BY a."Sort Order",a."Row ID" COLLATE "C" LIMIT 1;
 SELECT a."Row ID" INTO ttb_id FROM public."Cash Accounts" a WHERE a."Active" AND a."Bank Name"='TTB' ORDER BY a."Sort Order",a."Row ID" COLLATE "C" LIMIT 1;
 IF scb_id IS NULL AND ttb_id IS NULL THEN RETURN 0; END IF;
 -- The day's rows already written count toward the totals (a rerun adds only new borrowers).
 SELECT coalesce(sum(p.expected_amount) FILTER (WHERE p.bank='SCB'),0),coalesce(sum(p.expected_amount) FILTER (WHERE p.bank='TTB'),0)
  INTO scb_total,ttb_total FROM public.pwa_payment_account_proposals p WHERE p.business_date=p_business_date;
 FOR r IN
  WITH today_repayments AS (
   SELECT rp."Ref Charges" AS charge_id,
    sum(coalesce(rp."Principal Paid"::numeric,0)+coalesce(rp."Interest Paid"::numeric,0)+coalesce(rp."Late Charge Paid"::numeric,0)) AS received
   FROM public."Repayments" rp WHERE rp."Payment Date"=p_business_date GROUP BY rp."Ref Charges"
  ), eligible AS (
   -- The Collection read's eligible rows (collection-read-contract.mjs).
   SELECT l."Ref Borrowers" AS borrower_id,c."Charge Date" AS charge_date,c."Payment Status" AS status,c."Amount Remaining" AS remaining,
    coalesce(tr.received,0) AS received
   FROM public."Charges" c JOIN public."Loans" l ON l."Row ID"=c."Ref Loans" JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers"
   LEFT JOIN today_repayments tr ON tr.charge_id=c."Row ID"
   WHERE (c."Payment Status"<>'ชำระแล้ว' AND c."Charge Date"<=p_business_date)
    OR (c."Payment Status"='ชำระแล้ว' AND c."Payment Date"=p_business_date)
    OR tr.charge_id IS NOT NULL OR c."Charge Date"=p_business_date
  ), grouped AS (
   SELECT e.borrower_id,coalesce(sum(e.remaining) FILTER (WHERE e.charge_date<=p_business_date),0) AS remaining,sum(e.received) AS collected,
    coalesce(bool_or(e.charge_date<p_business_date AND e.status<>'ชำระแล้ว'),false) AS overdue
   FROM eligible e GROUP BY e.borrower_id
  ), candidates AS (
   SELECT g.borrower_id,g.remaining+g.collected AS amount_due,g.overdue FROM grouped g
   WHERE g.remaining>0 AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_account_proposals p WHERE p.borrower_id=g.borrower_id AND p.business_date=p_business_date)
  ), lights AS (
   -- The R199 lights (services/business/payment-lights.mjs): one status per due date, the latest seven.
   SELECT h.borrower_id,h.due_date,count(*) FILTER (WHERE h.is_overdue) AS overdue,count(*) FILTER (WHERE NOT h.is_overdue AND NOT h.on_time) AS paid_late,
    row_number() OVER (PARTITION BY h.borrower_id ORDER BY h.due_date DESC) AS n
   FROM public.reporting_charge_payment_health_v1 h WHERE h.history_eligible AND h.borrower_id IN (SELECT borrower_id FROM candidates)
   GROUP BY h.borrower_id,h.due_date
  ), scores AS (
   SELECT x.borrower_id,sum(CASE WHEN x.overdue>0 THEN 0 WHEN x.paid_late>0 THEN 0.5 ELSE 1 END) AS points,count(*) AS dates
   FROM lights x WHERE x.n<=7 GROUP BY x.borrower_id
  ), scored AS (
   SELECT c.borrower_id,c.amount_due,c.overdue,round((coalesce(s.points,0)+1)/(coalesce(s.dates,0)+2),4) AS likelihood,
    (SELECT p.bank FROM public.pwa_payment_account_proposals p WHERE p.borrower_id=c.borrower_id AND p.business_date=p_business_date-1) AS day1,
    (SELECT p.bank FROM public.pwa_payment_account_proposals p WHERE p.borrower_id=c.borrower_id AND p.business_date=p_business_date-2) AS day2
   FROM candidates c LEFT JOIN scores s ON s.borrower_id=c.borrower_id
  )
  SELECT s.borrower_id,s.amount_due,s.overdue,s.likelihood,round(s.amount_due*s.likelihood,2) AS expected,
   CASE WHEN s.day1 IS NOT NULL AND s.day1=s.day2 THEN s.day1 END AS repeated,
   CASE WHEN s.day1 IS NOT NULL AND s.day1=s.day2 THEN 0 WHEN s.overdue THEN 1 ELSE 2 END AS phase
  FROM scored s
  ORDER BY phase,round(s.amount_due*s.likelihood,2) DESC,s.amount_due DESC,s.borrower_id COLLATE "C"
 LOOP
  IF scb_id IS NULL OR ttb_id IS NULL THEN
   chosen:=CASE WHEN scb_id IS NULL THEN 'TTB' ELSE 'SCB' END; why:='single_account';
  ELSIF r.phase=0 THEN
   chosen:=CASE r.repeated WHEN 'SCB' THEN 'TTB' ELSE 'SCB' END; why:='rotation';
  ELSIF r.phase=1 THEN
   chosen:='SCB'; why:='overdue';
  ELSE
   -- SCB 60%, TTB 40% of the expected amount: SCB while SCB/0.6 <= TTB/0.4, i.e. 2 x SCB <= 3 x TTB (ties SCB).
   chosen:=CASE WHEN 2*scb_total<=3*ttb_total THEN 'SCB' ELSE 'TTB' END; why:='balance';
  END IF;
  INSERT INTO public.pwa_payment_account_proposals(borrower_id,business_date,bank,cash_account_id,amount_due,likelihood,expected_amount,overdue,reason)
   VALUES(r.borrower_id,p_business_date,chosen,CASE chosen WHEN 'SCB' THEN scb_id ELSE ttb_id END,r.amount_due,r.likelihood,r.expected,r.overdue,why)
   ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added=ROW_COUNT;
  IF added=1 THEN
   inserted:=inserted+1;
   IF chosen='SCB' THEN scb_total:=scb_total+r.expected; ELSE ttb_total:=ttb_total+r.expected; END IF;
  END IF;
 END LOOP;
 RETURN inserted;
END $function$;
COMMENT ON FUNCTION public.pwa_propose_payment_accounts_v1(date) IS 'mw-access:governance R211: proposes SCB or TTB for each borrower with an amount due on p_business_date (rotation, then overdue to SCB, then balance SCB 60% / TTB 40% of the expected amount) into pwa_payment_account_proposals; insert-only, a rerun adds only borrowers not yet proposed. Returns the rows inserted. Called by generate_due_charges after a whole run; EXECUTE for the jobs owner only.';

-- 3. The daily charge generation: the V120 body, then the proposal after a whole run, fenced.
CREATE OR REPLACE FUNCTION public.generate_due_charges(p_business_date date, p_loans text[] DEFAULT NULL::text[]) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE l record; generated integer:=0; result text;
BEGIN
  IF p_business_date IS NULL THEN RAISE EXCEPTION 'Charge generation requires a business date'; END IF;
  -- One transaction. Ordered borrower locks avoid cross-loan deadlocks in bulk runs.
  FOR l IN SELECT "Row ID" FROM public."Loans"
    WHERE "Auto Charge Enabled" AND "Loan Status"='ยังไม่ปิดยอด'
      AND (p_loans IS NULL OR "Row ID"=ANY(p_loans))
    ORDER BY "Ref Borrowers" COLLATE "C","Row ID" COLLATE "C"
  LOOP
    IF EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=l."Row ID" AND "Charge Date"=p_business_date AND NOT starts_with("Row ID",'df10:')) THEN CONTINUE; END IF;
    result:=public.generate_loan_charge(l."Row ID",p_business_date);
    IF result IS NOT NULL THEN generated:=generated+1; END IF;
  END LOOP;
  -- R211 (V162): after a whole run (the daily job) propose the day's payment accounts. A failure is a warning only: the
  -- block's subtransaction rolls back the proposal alone, never the charges or the job journal. OTHERS does not cover
  -- query_canceled, so a statement timeout (the jobs pool's 100 s) or a cancel that lands in the proposal is caught by
  -- name: the charges and the journal still commit, and a retry finds the day completed.
  IF p_loans IS NULL THEN
    BEGIN
      PERFORM public.pwa_propose_payment_accounts_v1(p_business_date);
    EXCEPTION
      WHEN query_canceled THEN
        RAISE WARNING 'R211 payment account proposal cancelled (%): %',SQLSTATE,SQLERRM;
      WHEN OTHERS THEN
        RAISE WARNING 'R211 payment account proposal failed (%): %',SQLSTATE,SQLERRM;
    END;
  END IF;
  RETURN generated;
END $$;

-- 4. Change log (V97): the offline dataset sees every proposal under its borrower.
CREATE TRIGGER zzzzzzz_pwa_row_change AFTER INSERT OR UPDATE OR DELETE ON public.pwa_payment_account_proposals FOR EACH ROW EXECUTE FUNCTION public.pwa_track_row_change('borrower_id');
CREATE TRIGGER zzzzzzz_pwa_row_truncate AFTER TRUNCATE ON public.pwa_payment_account_proposals FOR EACH STATEMENT EXECUTE FUNCTION public.pwa_track_row_change('borrower_id');
ALTER TABLE public.pwa_payment_account_proposals ENABLE ALWAYS TRIGGER zzzzzzz_pwa_row_change;
ALTER TABLE public.pwa_payment_account_proposals ENABLE ALWAYS TRIGGER zzzzzzz_pwa_row_truncate;

-- 5. Grants. PROD's default privileges may add grantees to an object postgres creates (mw_integration_agent, R085): every
-- grantee other than the owner is removed before the two grants.
DO $grants$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; grantee text;
 fn regprocedure:='public.pwa_propose_payment_accounts_v1(date)'::regprocedure;
BEGIN
 REVOKE ALL ON TABLE public.pwa_payment_account_proposals FROM PUBLIC;
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid='public.pwa_payment_account_proposals'::regclass AND a.grantee<>0 AND a.grantee<>c.relowner LOOP
  EXECUTE format('REVOKE ALL ON TABLE public.pwa_payment_account_proposals FROM %I',grantee);
 END LOOP;
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
   WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN
  REVOKE ALL ON TABLE public.pwa_payment_account_proposals FROM mw_integration_agent;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn);
 END IF;
 EXECUTE format('GRANT SELECT ON TABLE public.pwa_payment_account_proposals TO %I','mw_app_'||suffix);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,'mw_jobs_owner_'||suffix);
END $grants$;

-- Self-check: ownership, definer header, exact ACLs, the generator's call, both ALWAYS triggers.
DO $selfcheck$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; got text[];
 fn regprocedure:='public.pwa_propose_payment_accounts_v1(date)'::regprocedure;
BEGIN
 IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid='public.pwa_payment_account_proposals'::regclass)<>current_user
  OR (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid=fn)<>current_user THEN
  RAISE EXCEPTION 'V162: the table and the function must be owned by the migration runner'; END IF;
 SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type ORDER BY a.privilege_type COLLATE "C") INTO got
  FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='public.pwa_payment_account_proposals'::regclass AND a.grantee<>c.relowner;
 IF got IS DISTINCT FROM ARRAY['mw_app_'||suffix||':SELECT'] THEN RAISE EXCEPTION 'V162: table grants are %',got; END IF;
 IF (SELECT NOT p.prosecdef OR p.provolatile<>'v' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'] FROM pg_proc p WHERE p.oid=fn) THEN
  RAISE EXCEPTION 'V162: the proposal must be a volatile definer with a pinned search_path'; END IF;
 SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
 IF got IS DISTINCT FROM ARRAY['mw_jobs_owner_'||suffix||':EXECUTE'] THEN RAISE EXCEPTION 'V162: grants of the proposal are %',got; END IF;
 IF (SELECT count(*) FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure AND NOT prosecdef
   AND position('PERFORM public.pwa_propose_payment_accounts_v1(p_business_date);' in prosrc)>0 AND position('WHEN query_canceled THEN' in prosrc)>0 AND position('WHEN OTHERS THEN' in prosrc)>0)<>1 THEN
  RAISE EXCEPTION 'V162: generate_due_charges does not call the proposal behind its fence'; END IF;
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.pwa_payment_account_proposals'::regclass AND NOT t.tgisinternal AND t.tgenabled='A'
   AND t.tgfoid='public.pwa_track_row_change()'::regprocedure AND t.tgnargs=1 AND t.tgargs=decode('626f72726f7765725f696400','hex')
   AND ((t.tgname='zzzzzzz_pwa_row_change' AND t.tgtype=29) OR (t.tgname='zzzzzzz_pwa_row_truncate' AND t.tgtype=32)))<>2
  OR (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.pwa_payment_account_proposals'::regclass AND NOT t.tgisinternal)<>2 THEN
  RAISE EXCEPTION 'V162: the change-log triggers on pwa_payment_account_proposals differ'; END IF;
END $selfcheck$;
