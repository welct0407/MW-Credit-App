-- V166 (R218, rebate_close_pending): every Loan Close books the referral rebate as pending (owner decisions of
-- 15 December 2026; Archie's design, Byte's implementation).
-- Until now create_referral_rebate had two offset branches: the Loan Close command's explicit offset choice
-- (pwa.rebate_offset, R111) and V124/V131's automatic offset when an ordinary payment (the manual command or the agent
-- receipt command, run by the journal owner) closed a referred loan today while the referrer had an open loan: it posted
-- ro122:<closing payment>:<closed loan> journalled as system.rebate-offset and set "Ref Offset Payment".
-- The automatic branch is removed: such a close books the whole rebate pending (REFERRAL_REBATE_V3, "Ref Offset Payment"
-- null), and the owner offsets it later with a rebate settlement (Referrers: Offset to their loan, or the close result's
-- Allocate). The explicit Loan Close offset is unchanged; a referrer without an open loan was already pending.
-- Forward only: the offsets V124/V131 already posted stay as they are (their payments, journal rows and expenses).
-- Sections:
--  1. create_referral_rebate: its current definition with exact, counted removals (V165's pattern), CREATE OR REPLACE,
--     R218 marker; owner, security, volatility, configuration and ACL are proved unchanged.
--  2. Its comment drops "offset to the referrer's open loan where possible".
-- No table, column, trigger, view or data change; no trigger is disabled.
-- Rollback: a later migration restores the V124/V131 branch from the V165 body (database/current at V165).

DO $preflight$
DECLARE body text; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.create_referral_rebate(text)') IS NULL THEN RAISE EXCEPTION 'V166 needs public.create_referral_rebate(text)'; END IF;
 body:=pg_get_functiondef('public.create_referral_rebate(text)'::regprocedure);
 IF position('R218' IN body)>0 THEN RAISE EXCEPTION 'V166: create_referral_rebate is already patched (R218 marker present)'; END IF;
 IF position('REFERRAL_REBATE_V3' IN body)=0 OR position('pwa.rebate_offset' IN body)=0 OR position('R111 V124: a referred loan closed today' IN body)=0 THEN
  RAISE EXCEPTION 'V166 needs the V137 create_referral_rebate (REFERRAL_REBATE_V3, the explicit and the V124 offset branches)'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  owner:=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.create_referral_rebate(text)'::regprocedure);
  IF NOT pg_has_role(current_user,owner,'USAGE') THEN
   RAISE EXCEPTION 'V166: % cannot replace create_referral_rebate owned by % (owner window required)',current_user,owner; END IF;
 END IF;
END $preflight$;

-- Snapshot of the replaced routine: owner, effective ACL, security, volatility and configuration.
CREATE TEMP TABLE v166_routine ON COMMIT DROP AS
 SELECT p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config
 FROM pg_proc p WHERE p.oid='public.create_referral_rebate(text)'::regprocedure;

-- 1. create_referral_rebate: the V124 variables and the ELSIF branch go; the explicit Loan Close branch keeps its END IF.
DO $patch$
DECLARE definition text:=pg_get_functiondef('public.create_referral_rebate(text)'::regprocedure); k integer; nl text:=E'\n'; old_text text; new_text text; edits text[][]:=ARRAY[
 ARRAY[$o$ -- R111 V124: the automatic offset outside the Loan Close command.
 plan jsonb; offset_plan jsonb; covered numeric; creator text; h text; request uuid; canonical text;
$o$,
  $n$ -- R218 (V166): no automatic offset outside the Loan Close command (V124's plan variables removed).
$n$],
 ARRAY[$o$ -- R111 V124: a referred loan closed today by an ordinary payment (the manual command or the agent receipt command, run by
 -- the journal owner) settles the rebate on the referrer's open loans by default: the pay-forward plan (forward only) under
 -- the referrer's borrower -> loans -> charges locks (after the closing borrower's), its charges booked by the shared
 -- writer, and the offset payment ro122:<closing payment>:<closed loan> posted with an explicit plan journalled as
 -- system.rebate-offset (R117 V131: one offset per closed loan, so one payment that closes several referred loans posts
 -- one offset, one journal row and one request id for each; the Loan Close branch above keeps ro122:<closing payment>).
 -- A refused schedule (P0001, P4C05) leaves the rebate payable as before and never fails the closing payment; other
 -- errors (a deadlock, a lock timeout) propagate. A historical re-post (close date not today) stays expense only.
 ELSIF (current_user=CASE current_database() WHEN 'loan_manager_prod' THEN 'mw_app_prod_journal_owner' ELSE 'mw_app_dev_journal_owner' END
   AND l."Close Date"=(transaction_timestamp() AT TIME ZONE 'Asia/Bangkok')::date AND referrer IS DISTINCT FROM l."Ref Borrowers"
   AND EXISTS(SELECT 1 FROM public."Loans" x WHERE x."Ref Borrowers"=referrer AND x."Loan Status"='ยังไม่ปิดยอด' AND NOT coalesce(x."Defaulted",false))) THEN
  BEGIN
   PERFORM 1 FROM public."Borrowers" WHERE "Row ID"=referrer FOR UPDATE;
   PERFORM 1 FROM public."Loans" WHERE "Ref Borrowers"=referrer ORDER BY "Row ID" COLLATE "C" FOR UPDATE;
   PERFORM 1 FROM public."Charges" ch JOIN public."Loans" x ON x."Row ID"=ch."Ref Loans" WHERE x."Ref Borrowers"=referrer ORDER BY ch."Row ID" COLLATE "C" FOR UPDATE OF ch;
   -- R117 V131: an earlier offset in this transaction (another loan closed by the same payment) paid charges whose
   -- materialized balances refresh only at commit (deferred vc_repayment_changed); the plan selects on "Amount Remaining",
   -- so run that trigger's own work now (the pending charge and loan refreshes of this transaction).
   PERFORM public.r051_flush_parents('charge'); PERFORM public.r051_flush_parents('loan');
   plan:=public.pwa_pay_forward_plan_v1(referrer,rebate,l."Close Date",'{"forward":true,"principal":[],"loans":null}'::jsonb);
   covered:=rebate-(plan->>'uncovered')::numeric;
   IF covered>0 THEN
    offset_id:='ro122:'||l."Ref Closing Payment"||':'||p_loan; -- R117 V131: one offset per closed loan
    creator:=coalesce(nullif(btrim((SELECT "Created By" FROM public."Payments" WHERE "Row ID"=l."Ref Closing Payment")),''),'SQL:loan-close');
    offset_plan:=jsonb_build_object('borrowerId',referrer,'amountReceived',trunc(covered)::text,'allocations',plan->'allocations','allocationMethod','Selected Charges',
     'targetChargeId',NULL,'targetLoanId',NULL,'cashAccountId',public.default_cash_account('ch:lisa'),'paymentDate',l."Close Date"::text,'paymentMethod','Referral Rebate Offset');
    IF offset_plan->>'cashAccountId' IS NULL THEN RAISE EXCEPTION USING ERRCODE='P4C05'; END IF;
    -- One documented derivation: request id = md5('mw-credit-rebate-offset-v1:'||offset payment id) with the UUID v4 bits.
    h:=md5('mw-credit-rebate-offset-v1:'||offset_id);
    request:=(substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-'||substr('89ab',(get_byte(decode(substr(h,17,2),'hex'),0)%4)+1,1)||substr(h,18,3)||'-'||substr(h,21,12))::uuid;
    canonical:=jsonb_build_object('contractVersion',2,'requestId',request::text,
     'actor',jsonb_build_object('issuer','SQL','subject','loan-close','partnerId','SQL:loan-close','loginEmail',creator),
     'command',jsonb_build_object('operation','system.rebate-offset','targetType','loan','targetId',p_loan))::text;
    INSERT INTO public.pwa_payment_commands(request_id,contract_version,actor_issuer,actor_subject,actor_partner_id,actor_login_email,canonical_json,payload_sha256,outcome,payment_id,rejection_code,result_json)
    VALUES(request,2,'SQL','loan-close','SQL:loan-close',creator,canonical,encode(sha256(convert_to(canonical,'UTF8')),'hex'),'applied',NULL,NULL,
     jsonb_build_object('operation','system.rebate-offset','targetType','loan','targetId',p_loan,'paymentId',offset_id,'plan',offset_plan,'predecessorRequestId',NULL,'sourceCreatedBy',creator));
    PERFORM public.pwa_apply_pay_forward_v1('[]'::jsonb,plan->'materialize',l."Close Date");
    SELECT string_agg(value->>'chargeId',' , ' ORDER BY (value->>'chargeId') COLLATE "C") INTO ids FROM jsonb_array_elements(plan->'allocations');
    INSERT INTO public."Payments"("Row ID","Ref Borrower","Payment Date","Amount Received","Payment Method","Allocation Method","Selected Charge IDs","Ref Received By Cash Account","Notes","Created By","Status")
     VALUES(offset_id,referrer,l."Close Date",covered::money,'Referral Rebate Offset','Selected Charges',ids,offset_plan->>'cashAccountId','Rebate from loan '||coalesce(loan_key,p_loan),creator,'Processing');
    SELECT * INTO actual FROM public."Payments" WHERE "Row ID"=offset_id;
    IF actual."Status" IS DISTINCT FROM 'Posted' OR actual."Amount Received"::numeric IS DISTINCT FROM covered THEN RAISE EXCEPTION USING ERRCODE='P4C05'; END IF;
   END IF;
  EXCEPTION WHEN SQLSTATE 'P0001' OR SQLSTATE 'P4C05' THEN offset_id:=NULL;
  END;
$o$,
  $n$ -- R218 (V166, owner decision of 15 December 2026): outside the Loan Close command's explicit offset above, the rebate
 -- is pending (REFERRAL_REBATE_V3) and the owner offsets it later through a rebate settlement. V124/V131's automatic
 -- offset for a referred loan closed by an ordinary payment is removed; the offsets it already posted stay.
$n$]];
BEGIN
 -- The stored body may have CRLF line ends (its source migrations did); the edits follow the body's line end, so a body
 -- with mixed line ends fails the count below.
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..array_length(edits,1) LOOP
  old_text:=replace(edits[k][1],E'\n',nl); new_text:=replace(edits[k][2],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'V166: unexpected create_referral_rebate boundary %',k; END IF;
  definition:=replace(definition,old_text,new_text);
 END LOOP;
 -- pg_get_functiondef starts with CREATE OR REPLACE FUNCTION, so this replaces the function in place.
 EXECUTE definition;
END $patch$;

-- 2. The comment (data dictionary).
COMMENT ON FUNCTION public.create_referral_rebate(text) IS 'R111/R118/R120/R129/R218: the referral rebate of a closed referred loan, the referrer''s rate (default 10%) of the interest and late charges received, at most the referrer''s cap (default 1,000); pending payment until a rebate settlement (REFERRAL_REBATE_V3), except the part a Loan Close with an explicit offset choice offsets to the referrer''s open loan (R218 V166: no automatic offset). The applied terms are stored on the expense.';

DO $check_function$
DECLARE o v166_routine; body text;
BEGIN
 SELECT * INTO o FROM v166_routine;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=o.old_oid AND p.oid='public.create_referral_rebate(text)'::regprocedure
   AND pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective AND p.prosecdef=o.definer
   AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config) THEN
  RAISE EXCEPTION 'V166 changed the owner, ACL, security, volatility or configuration of create_referral_rebate'; END IF;
 body:=pg_get_functiondef('public.create_referral_rebate(text)'::regprocedure);
 IF position('R218 (V166, owner decision' IN body)=0 OR position('system.rebate-offset' IN body)>0 OR position('pwa_pay_forward_plan_v1' IN body)>0
   OR position('pwa.rebate_offset' IN body)=0 OR position('REFERRAL_REBATE_V3' IN body)=0 THEN
  RAISE EXCEPTION 'V166: create_referral_rebate still offsets automatically or lost the explicit offset'; END IF;
END $check_function$;
