-- R220 payment account proposals v2 (owner decisions and approval of 15 December 2026; Archie's design, Byte's
-- implementation). V162 (R211) stays: its table, triggers and grants are unchanged and pwa_propose_payment_accounts_v1
-- stays installed and executable by the jobs owner (the rollback path).
-- Why: PROD 6-15 December showed v1's three-day rule reads its own proposals, not the bank the borrower really paid into;
-- its expected amount counted an overdue borrower's whole arrears, so every regular payer went to TTB; the rotation was
-- synchronised across borrowers; and nothing knew TTB's 5,000 baht daily withdrawal limit.
-- v2 rules (constants fixed in the function: window 14 days, TTB limit 5,000, TTB target cap 4,000, TTB share 0.40):
--  1. Payment history: posted "Payments" with "Payment Method" 'Bank Transfer' received into a "Cash Accounts" row whose
--     "Bank Name" is exactly 'SCB' or 'TTB' (active or not: a receipt into a now-inactive account counts for its bank),
--     "Payment Date" from D-14 to D-1 (D, the business date, excluded). One result per borrower and payment date: SCB, TTB,
--     or MIX when both banks received that date; several receipts on a date are one payment day. One set-based scan.
--  2. Precedence: single_account (one bank has no active account: everyone to the other, as v1), then overdue borrowers
--     always SCB (overdue; the three-day rule is waived for them), then rotation, then the fill (balance).
--  3. Rotation (not overdue): at least two payment days in the window and the last two the same bank (MIX matches
--     neither and breaks the run) give the other bank. Days without a payment are skipped; proposals are not read.
--  4. expected_amount: the borrower's history receipts in the window / 14, 2 places; no receipt: amount_due x 0.5
--     (2 places) when not overdue, 0 when overdue. likelihood is v1's (R199 lights), stored and not used by the rules.
--  5. Planned bank (the TTB budget only): at least three payment days and the last three the same bank (not MIX): the
--     borrower's expected amount counts to that bank whatever is proposed; otherwise to the proposed bank.
--  6. TTB target = greatest(0, least(4000, 0.40 x total expected) - greatest(0, TTB balance - 5000)); total expected is
--     the day's existing rows plus the new candidates; the TTB balance is the proposed TTB account's "Current Balance"
--     in "Cash Account Balances" (V23), read once; unknown (NULL) reduces nothing. No rounding.
--  7. Fill (balance): ascending expected amount, amount due, borrower id (C collation); TTB while the target is above 0
--     and planned TTB + expected <= target (then added), otherwise SCB (target 0: nobody is filled to TTB). Planned
--     TTB starts from the day's existing rows whose planned bank is TTB (rule 5 applied to them with the same history,
--     so a split run equals a single run; non-habitual rows count by their stored bank) plus the new overdue and
--     rotation borrowers whose planned bank is TTB. Rotation and overdue borrowers are never capped by the target.
-- Candidates, amount_due, overdue, likelihood and the accounts (first active SCB / TTB by "Sort Order", "Row ID") are v1's.
-- Objects:
--  1. pwa_propose_payment_accounts_v2(p_business_date date) RETURNS integer (rows inserted): SECURITY DEFINER, owner the
--     migration runner, search_path pg_catalog, public, pg_temp; EXECUTE for mw_jobs_owner_<env> only. Insert-only,
--     ON CONFLICT DO NOTHING, deterministic for the same data; a rerun adds only borrowers not yet proposed.
--  2. generate_due_charges(date, text[]): its V162 definition with one counted edit (the fenced call names v2); owner,
--     ACL, security, volatility and configuration are proved unchanged.
--  3. Catalog comments of the table and of expected_amount, reason and likelihood describe v2.
-- No table, column, constraint, trigger or data change; no trigger is attached or disabled, so no owner window.
-- Rollback: a later migration restores the v1 call in generate_due_charges (the V162 body) and may drop v2.

DO $preflight$
DECLARE problems text[]:='{}'; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; r text; body text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_jobs_owner_'||suffix) THEN problems:=problems||format('V167 needs the role mw_jobs_owner_%s',suffix); END IF;
 IF to_regclass('public.pwa_payment_account_proposals') IS NULL OR to_regprocedure('public.pwa_propose_payment_accounts_v1(date)') IS NULL THEN
  problems:=problems||'V167 needs the V162 table and pwa_propose_payment_accounts_v1(date)'::text; END IF;
 IF to_regprocedure('public.pwa_propose_payment_accounts_v2(date)') IS NOT NULL THEN problems:=problems||'V167: pwa_propose_payment_accounts_v2(date) already exists'::text; END IF;
 IF to_regprocedure('public.generate_due_charges(date,text[])') IS NULL THEN
  problems:=problems||'V167 needs generate_due_charges(date,text[])'::text;
 ELSE
  body:=(SELECT prosrc FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure);
  IF position('PERFORM public.pwa_propose_payment_accounts_v1(p_business_date);' in body)=0 OR position('pwa_propose_payment_accounts_v2' in body)>0
    OR position('WHEN query_canceled THEN' in body)=0 OR position('WHEN OTHERS THEN' in body)=0 THEN
   problems:=problems||'V167: generate_due_charges(date,text[]) is not the V162 body'::text; END IF;
  IF NOT has_function_privilege(current_user,'public.generate_due_charges(date,text[])','EXECUTE')
    OR NOT pg_has_role(current_user,(SELECT proowner FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure),'USAGE') THEN
   problems:=problems||format('%s cannot replace generate_due_charges(date,text[])',current_user); END IF;
 END IF;
 IF to_regclass('public.reporting_charge_payment_health_v1') IS NULL THEN problems:=problems||'V167 needs reporting_charge_payment_health_v1'::text; END IF;
 -- The definer reads these as the migration runner (the v1 relations and the newly read Payments and balance view).
 FOREACH r IN ARRAY ARRAY['public."Payments"','public."Cash Ledger"','public.r008_cash_account_cutover','public."Cash Holders"','public."Cash Account Balances"',
   'public."Cash Accounts"','public."Charges"','public."Loans"','public."Borrowers"','public."Repayments"','public.reporting_charge_payment_health_v1','public.pwa_payment_account_proposals'] LOOP
  IF to_regclass(r) IS NULL THEN problems:=problems||format('V167 needs %s',r);
  ELSIF NOT has_table_privilege(current_user,r,'SELECT') THEN problems:=problems||format('%s lacks SELECT on %s',current_user,r); END IF;
 END LOOP;
 IF to_regclass('public.pwa_payment_account_proposals') IS NOT NULL AND NOT has_table_privilege(current_user,'public.pwa_payment_account_proposals','INSERT') THEN
  problems:=problems||format('%s lacks INSERT on pwa_payment_account_proposals',current_user); END IF;
 IF to_regclass('public."Payments"') IS NOT NULL AND (SELECT count(*) FROM pg_attribute WHERE attrelid='public."Payments"'::regclass AND attnum>0 AND NOT attisdropped
   AND attname IN ('Status','Payment Method','Ref Received By Cash Account','Ref Borrower','Payment Date','Amount Received'))<>6 THEN
  problems:=problems||'V167: "Payments" lacks a column the history reads'::text; END IF;
 IF to_regclass('public."Cash Account Balances"') IS NOT NULL AND (SELECT count(*) FROM pg_attribute WHERE attrelid='public."Cash Account Balances"'::regclass AND attnum>0 AND NOT attisdropped
   AND attname IN ('Ref Cash Account','Current Balance'))<>2 THEN
  problems:=problems||'V167: "Cash Account Balances" lacks "Ref Cash Account" or "Current Balance" (V23)'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) AND NOT has_schema_privilege(current_user,'public','CREATE') THEN
  problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V167 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot of generate_due_charges: owner, effective ACL, security, volatility and configuration; and v1's ACL.
CREATE TEMP TABLE v167_routine ON COMMIT DROP AS
 SELECT p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,
  (SELECT coalesce(v.proacl,acldefault('f',v.proowner)) FROM pg_proc v WHERE v.oid='public.pwa_propose_payment_accounts_v1(date)'::regprocedure) AS v1_effective
 FROM pg_proc p WHERE p.oid='public.generate_due_charges(date,text[])'::regprocedure;

-- 1. The proposal v2 (the daily charge job, as the jobs owner). Definer rights: the job owner reads no Payments and only
-- some Charges columns; this function reads them as the migration runner and writes only the proposals table.
CREATE FUNCTION public.pwa_propose_payment_accounts_v2(p_business_date date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE
 window_days constant integer:=14; ttb_limit constant numeric:=5000; ttb_cap constant numeric:=4000; ttb_share constant numeric:=0.40;
 scb_id text; ttb_id text; ttb_balance numeric; target numeric; planned_ttb numeric; started boolean:=false;
 r record; chosen text; why text; added integer; inserted integer:=0;
BEGIN
 IF p_business_date IS NULL OR NOT isfinite(p_business_date) THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 -- The first active SCB and TTB accounts (exact bank names; "Default Account" plays no part), as v1.
 SELECT a."Row ID" INTO scb_id FROM public."Cash Accounts" a WHERE a."Active" AND a."Bank Name"='SCB' ORDER BY a."Sort Order",a."Row ID" COLLATE "C" LIMIT 1;
 SELECT a."Row ID" INTO ttb_id FROM public."Cash Accounts" a WHERE a."Active" AND a."Bank Name"='TTB' ORDER BY a."Sort Order",a."Row ID" COLLATE "C" LIMIT 1;
 IF scb_id IS NULL AND ttb_id IS NULL THEN RETURN 0; END IF;
 -- Rule 6: the proposed TTB account's balance, read once (NULL: not initialized, reduces nothing).
 IF ttb_id IS NOT NULL THEN
  SELECT b."Current Balance" INTO ttb_balance FROM public."Cash Account Balances" b WHERE b."Ref Cash Account"=ttb_id;
 END IF;
 FOR r IN
  WITH receipts AS (
   -- Rule 1: one row per borrower and payment date in the window (one scan; "Payments" has no date index).
   SELECT p."Ref Borrower" AS borrower_id,p."Payment Date" AS pay_date,sum(p."Amount Received"::numeric) AS amount,
    CASE WHEN bool_and(a."Bank Name"='SCB') THEN 'SCB' WHEN bool_and(a."Bank Name"='TTB') THEN 'TTB' ELSE 'MIX' END AS bank
   FROM public."Payments" p JOIN public."Cash Accounts" a ON a."Row ID"=p."Ref Received By Cash Account"
   WHERE p."Status"='Posted' AND p."Payment Method"='Bank Transfer' AND a."Bank Name" IN ('SCB','TTB')
    AND p."Payment Date" BETWEEN p_business_date-window_days AND p_business_date-1
   GROUP BY p."Ref Borrower",p."Payment Date"
  ), ranked AS (
   SELECT x.borrower_id,x.amount,x.bank,row_number() OVER (PARTITION BY x.borrower_id ORDER BY x.pay_date DESC) AS n FROM receipts x
  ), habits AS (
   -- Rules 3 and 5: the last two (rotation) and the last three (planned bank) payment days of the same bank, MIX never.
   SELECT h.borrower_id,sum(h.amount) AS received,
    CASE WHEN count(*)>=2 AND max(h.bank) FILTER (WHERE h.n=1)<>'MIX' AND max(h.bank) FILTER (WHERE h.n=1)=max(h.bank) FILTER (WHERE h.n=2)
     THEN max(h.bank) FILTER (WHERE h.n=1) END AS repeated,
    CASE WHEN count(*)>=3 AND max(h.bank) FILTER (WHERE h.n=1)<>'MIX' AND max(h.bank) FILTER (WHERE h.n=1)=max(h.bank) FILTER (WHERE h.n=2)
      AND max(h.bank) FILTER (WHERE h.n=1)=max(h.bank) FILTER (WHERE h.n=3) THEN max(h.bank) FILTER (WHERE h.n=1) END AS habit
   FROM ranked h GROUP BY h.borrower_id
  ), existing AS (
   -- The day's rows already written: their expected amounts join the total; their planned bank (rule 5, else the stored
   -- bank) starts the TTB budget.
   SELECT coalesce(sum(p.expected_amount),0) AS expected,
    coalesce(sum(p.expected_amount) FILTER (WHERE coalesce(hb.habit,p.bank)='TTB'),0) AS planned_ttb
   FROM public.pwa_payment_account_proposals p LEFT JOIN habits hb ON hb.borrower_id=p.borrower_id WHERE p.business_date=p_business_date
  ), today_repayments AS (
   SELECT rp."Ref Charges" AS charge_id,
    sum(coalesce(rp."Principal Paid"::numeric,0)+coalesce(rp."Interest Paid"::numeric,0)+coalesce(rp."Late Charge Paid"::numeric,0)) AS received
   FROM public."Repayments" rp WHERE rp."Payment Date"=p_business_date GROUP BY rp."Ref Charges"
  ), eligible AS (
   -- The Collection read's eligible rows (collection-read-contract.mjs), as v1.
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
   -- The R199 lights (services/business/payment-lights.mjs): one status per due date, the latest seven, as v1.
   SELECT h.borrower_id,h.due_date,count(*) FILTER (WHERE h.is_overdue) AS overdue,count(*) FILTER (WHERE NOT h.is_overdue AND NOT h.on_time) AS paid_late,
    row_number() OVER (PARTITION BY h.borrower_id ORDER BY h.due_date DESC) AS n
   FROM public.reporting_charge_payment_health_v1 h WHERE h.history_eligible AND h.borrower_id IN (SELECT borrower_id FROM candidates)
   GROUP BY h.borrower_id,h.due_date
  ), scores AS (
   SELECT x.borrower_id,sum(CASE WHEN x.overdue>0 THEN 0 WHEN x.paid_late>0 THEN 0.5 ELSE 1 END) AS points,count(*) AS dates
   FROM lights x WHERE x.n<=7 GROUP BY x.borrower_id
  ), scored AS (
   -- Rule 4: the expected amount from the receipts in the window, else half the amount due (0 when overdue).
   SELECT c.borrower_id,c.amount_due,c.overdue,round((coalesce(s.points,0)+1)/(coalesce(s.dates,0)+2),4) AS likelihood,
    CASE WHEN hb.received IS NOT NULL THEN round(hb.received/window_days,2) WHEN c.overdue THEN 0 ELSE round(c.amount_due*0.5,2) END AS expected,
    hb.repeated,hb.habit
   FROM candidates c LEFT JOIN scores s ON s.borrower_id=c.borrower_id LEFT JOIN habits hb ON hb.borrower_id=c.borrower_id
  ), decided AS (
   -- Rule 2: single_account, then overdue (SCB), then rotation (the other bank); NULL leaves the borrower to the fill.
   SELECT s.*,
    CASE WHEN scb_id IS NULL THEN 'TTB' WHEN ttb_id IS NULL THEN 'SCB' WHEN s.overdue THEN 'SCB'
     WHEN s.repeated='SCB' THEN 'TTB' WHEN s.repeated='TTB' THEN 'SCB' END AS fixed_bank,
    CASE WHEN scb_id IS NULL OR ttb_id IS NULL THEN 'single_account' WHEN s.overdue THEN 'overdue' WHEN s.repeated IS NOT NULL THEN 'rotation' END AS fixed_reason
   FROM scored s
  )
  SELECT d.borrower_id,d.amount_due,d.overdue,d.likelihood,d.expected,d.fixed_bank,d.fixed_reason,
   e.expected+sum(d.expected) OVER () AS total_expected,
   e.planned_ttb+coalesce(sum(d.expected) FILTER (WHERE d.fixed_reason IN ('overdue','rotation') AND coalesce(d.habit,d.fixed_bank)='TTB') OVER (),0) AS start_ttb
  FROM decided d CROSS JOIN existing e
  -- The decided borrowers first (whatever their order), then the fill order of rule 7.
  ORDER BY d.fixed_bank IS NULL,d.expected,d.amount_due,d.borrower_id COLLATE "C"
 LOOP
  IF NOT started THEN
   started:=true; planned_ttb:=r.start_ttb;
   target:=greatest(0,least(ttb_cap,ttb_share*r.total_expected)-coalesce(greatest(0,ttb_balance-ttb_limit),0));
  END IF;
  IF r.fixed_bank IS NOT NULL THEN
   chosen:=r.fixed_bank; why:=r.fixed_reason;
  ELSE
   -- Rule 7: TTB while the planned TTB amount stays within the target (the boundary included), otherwise SCB; a target
   -- of 0 fills nobody to TTB (not even an expected amount of 0).
   chosen:=CASE WHEN target>0 AND planned_ttb+r.expected<=target THEN 'TTB' ELSE 'SCB' END; why:='balance';
  END IF;
  INSERT INTO public.pwa_payment_account_proposals(borrower_id,business_date,bank,cash_account_id,amount_due,likelihood,expected_amount,overdue,reason)
   VALUES(r.borrower_id,p_business_date,chosen,CASE chosen WHEN 'SCB' THEN scb_id ELSE ttb_id END,r.amount_due,r.likelihood,r.expected,r.overdue,why)
   ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added=ROW_COUNT;
  IF added=1 THEN
   inserted:=inserted+1;
   IF why='balance' AND chosen='TTB' THEN planned_ttb:=planned_ttb+r.expected; END IF;
  END IF;
 END LOOP;
 RETURN inserted;
END $function$;
COMMENT ON FUNCTION public.pwa_propose_payment_accounts_v2(date) IS 'mw-access:governance R220: proposes SCB or TTB for each borrower with an amount due on p_business_date into pwa_payment_account_proposals from the real Bank Transfer receipts of the 14 days before (overdue to SCB; the same bank on the last two payment days gives the other bank; the rest fill a TTB budget of 40% of the expected amount, at most 4,000, less the TTB balance above 5,000, smallest first); insert-only, a rerun adds only borrowers not yet proposed. Returns the rows inserted. Called by generate_due_charges after a whole run; EXECUTE for the jobs owner only.';

-- 2. The daily charge generation: the V162 definition, the fenced call naming v2.
DO $patch$
DECLARE definition text:=pg_get_functiondef('public.generate_due_charges(date,text[])'::regprocedure); k integer; nl text:=E'\n'; old_text text; new_text text; edits text[][]:=ARRAY[
 ARRAY[$o$  -- R211 (V162): after a whole run (the daily job) propose the day's payment accounts. A failure is a warning only: the
$o$,
  $n$  -- R211 (V162), R220 (V167: v2): after a whole run (the daily job) propose the day's payment accounts. A failure is a warning only: the
$n$],
 ARRAY[$o$      PERFORM public.pwa_propose_payment_accounts_v1(p_business_date);
$o$,
  $n$      PERFORM public.pwa_propose_payment_accounts_v2(p_business_date);
$n$]];
BEGIN
 -- The stored body may have CRLF line ends; the edits follow the body's line end (mixed line ends fail the count).
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..array_length(edits,1) LOOP
  old_text:=replace(edits[k][1],E'\n',nl); new_text:=replace(edits[k][2],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'V167: unexpected generate_due_charges boundary %',k; END IF;
  definition:=replace(definition,old_text,new_text);
 END LOOP;
 -- pg_get_functiondef starts with CREATE OR REPLACE FUNCTION, so this replaces the function in place.
 EXECUTE definition;
END $patch$;

-- 3. Catalog comments (data dictionary): the table and the columns whose meaning v2 changes.
COMMENT ON TABLE public.pwa_payment_account_proposals IS 'R211/R220: the account (SCB or TTB) proposed to each borrower with an amount due, per business date, written by pwa_propose_payment_accounts_v2 (v1 before V167) during the daily charge generation. Insert-only. Display hint: nothing financial reads it.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.likelihood IS 'R211: payment likelihood from the R199 lights of the latest seven due dates (on time 1, late 0.5, overdue 0), (sum + 1) / (n + 2), 4 places. R220 (v2): stored for display; the proposal rules do not use it.';
COMMENT ON COLUMN public.pwa_payment_account_proposals.expected_amount IS 'R220 (v2): the borrower''s posted Bank Transfer receipts into SCB or TTB accounts over the 14 days before the date / 14, 2 places; without such a receipt amount_due x 0.5, or 0 when overdue. The TTB budget (40% of the day''s total, at most 4,000, less the TTB balance above 5,000) is measured in it. Rows before V167: amount_due x likelihood (v1).';
COMMENT ON COLUMN public.pwa_payment_account_proposals.reason IS 'R220 (v2): single_account (only one bank has an active account), overdue (SCB, always), rotation (the last two payment days in the 14-day window were the same bank: the other one) or balance (the TTB budget fill, smallest expected amount first). Rows before V167: v1''s meaning (rotation read the proposals of the two days before).';

-- 4. Grants. PROD's default privileges may add grantees to a function postgres creates (mw_integration_agent, R085):
-- every grantee other than the owner is removed before the one grant.
DO $grants$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; grantee text;
 fn regprocedure:='public.pwa_propose_payment_accounts_v2(date)'::regprocedure;
BEGIN
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
   WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn); END IF;
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,'mw_jobs_owner_'||suffix);
END $grants$;

-- Self-check: v2's owner, definer header and exact ACL; v1 kept with its ACL; the generator unchanged but for the call.
DO $selfcheck$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; got text[]; o v167_routine;
 fn regprocedure:='public.pwa_propose_payment_accounts_v2(date)'::regprocedure;
BEGIN
 IF (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid=fn)<>current_user THEN RAISE EXCEPTION 'V167: v2 must be owned by the migration runner'; END IF;
 IF (SELECT NOT p.prosecdef OR p.provolatile<>'v' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'] FROM pg_proc p WHERE p.oid=fn) THEN
  RAISE EXCEPTION 'V167: the proposal must be a volatile definer with a pinned search_path'; END IF;
 SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
 IF got IS DISTINCT FROM ARRAY['mw_jobs_owner_'||suffix||':EXECUTE'] THEN RAISE EXCEPTION 'V167: grants of v2 are %',got; END IF;
 SELECT * INTO o FROM v167_routine;
 IF NOT EXISTS(SELECT 1 FROM pg_proc v WHERE v.oid='public.pwa_propose_payment_accounts_v1(date)'::regprocedure AND coalesce(v.proacl,acldefault('f',v.proowner))=o.v1_effective)
   OR NOT has_function_privilege('mw_jobs_owner_'||suffix,'public.pwa_propose_payment_accounts_v1(date)','EXECUTE') THEN
  RAISE EXCEPTION 'V167: v1 must stay installed and executable by the jobs owner'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=o.old_oid AND p.oid='public.generate_due_charges(date,text[])'::regprocedure
   AND pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective AND p.prosecdef=o.definer
   AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config) THEN
  RAISE EXCEPTION 'V167 changed the owner, ACL, security, volatility or configuration of generate_due_charges'; END IF;
 IF (SELECT count(*) FROM pg_proc WHERE oid='public.generate_due_charges(date,text[])'::regprocedure AND NOT prosecdef
   AND position('PERFORM public.pwa_propose_payment_accounts_v2(p_business_date);' in prosrc)>0 AND position('pwa_propose_payment_accounts_v1' in prosrc)=0
   AND position('WHEN query_canceled THEN' in prosrc)>0 AND position('WHEN OTHERS THEN' in prosrc)>0)<>1 THEN
  RAISE EXCEPTION 'V167: generate_due_charges does not call v2 behind its fence'; END IF;
END $selfcheck$;
