-- R209 one closing calculation (owner decisions of 4 December 2026: "Push all the way to prod"; Archie's design,
-- orchestrator-accepted). The Close loan button and the Collection "Closing amount today" read the same quote:
--  (1) an auto-charges-off daily-interest loan closes on the interest already billed; (2) an instalment loan collects its
--  full remaining schedule; (3) a defaulted loan is not closable. V158 is applied and stays.
-- Objects:
--  1. loan_closing_quote_v1(p_loan text, p_day date) RETURNS jsonb: STABLE, invoker rights, owner the migration runner
--     (postgres), never raises for a loan it can read (NULL for an unknown loan). Keys: eligible, reason, rule, loanId,
--     borrowerId, type, businessDate, sourceVersion, amount, allocations, closingCharge, mutation, planHash, basis.
--     Rules, in order:
--      D  "Defaulted", a non-zero "Default Loss Amount" or any df10: charge: eligible false, reason 'defaulted'.
--      A  an auto daily-interest loan: loan_close_calculation_v83 verbatim (amount, allocations, mutation, targetChargeId,
--         planHash); its refusal (P0001) is reason 'nothing' (no outstanding principal) or 'reconcile'. basis {accrued}.
--      B  an auto-charges-off daily-interest loan: the unpaid principal, interest and late charge of every existing charge
--         (any date) and one closing charge for the principal not yet on a charge, no interest. basis {billed}.
--      C  an instalment loan (auto on or off): the rollover instalment formula with no penalty (V138), without calling
--         it: the unpaid charges and one closing charge of the principal not yet on a charge and
--         max(0, daily payment x (Due Date - latest schedule charge date) - that principal). basis {schedule, remaining}.
--         A schedule charge is a first-day (fd6:) or generated (cg8:) charge, or a legacy AppSheet charge (an id with no
--         ':' that is not a UUID); a manual charge (charge.create, a UUID) or a system row of another prefix (lc7:, df10:,
--         rl138:, pf121:, ...) never moves the schedule, though its unpaid interest and late charge are collected.
--     B and C: the closing charge lc7:<length>:<loan>:<day> (first_day_charge_trigger already exempts lc7:; a suffix :2,
--     :3... when that id exists), the Selected Charges lines of rollover's form, whole-baht checks as the rollover, the
--     planHash of the context without basis and reason. Other refusals: 'closed', 'type', 'date', 'terms', 'reconcile',
--     'nothing'. An ineligible quote still carries amount = principal not yet repaid + the unpaid interest and late charge
--     of its charges (df10: excluded). EXECUTE for mw_app_<env> only (the journal owner inherits it).
--  2. pwa_apply_loan_close_v2 (counted text patch, V137/V138 method; owner, ACL, attributes and comment kept): after its
--     locks it reads the quote. Rule A runs the existing body unchanged. Rules B and C keep the version, date, account,
--     expectedPlanHash/expectedAmount (P5B09) and whole-baht checks and the rebate projection, insert the closing charge
--     and a Selected Charges payment with no target, and assert it Posted, of the planned amount, and that it closed the
--     loan (Ref Closing Payment). D and any other refusal are P5B06 (loan_close_ineligible). Contract version 2, inputs and
--     idempotency unchanged.
-- Not changed: loan_close_calculation_v83 (both forms) and apply_loan_close_calculation_v83 (self-check by body hash, the
-- V126 method), every trigger, the chat settle, pay forward and agent receipt paths.
-- Preflight: V158 applied, the quote absent, every counted boundary present once, the roles exist, the runner may replace
-- the apply. Rollback: a later migration restores the V158 body of pwa_apply_loan_close_v2 and drops the quote; closes
-- already recorded stay ordinary charges and Selected Charges payments.

DO $preflight$
DECLARE problems text[]:='{}'; r record; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regclass('public.pwa_review_items') IS NULL THEN problems:=problems||'V159 needs V158'::text; END IF;
 IF to_regprocedure('public.loan_closing_quote_v1(text,date)') IS NOT NULL THEN problems:=problems||'V159: loan_closing_quote_v1 already exists'::text; END IF;
 IF to_regprocedure('public.loan_close_calculation_v83(text,date,text)') IS NULL OR to_regprocedure('public.loan_close_calculation_v83(text,date)') IS NULL
  OR to_regprocedure('public.apply_loan_close_calculation_v83(text,date,text)') IS NULL OR to_regprocedure('public.pwa_apply_loan_close_v2(text)') IS NULL
  OR to_regprocedure('public.pwa_loan_version_v2(text)') IS NULL THEN problems:=problems||'V159: a Loan Close routine is missing'::text; END IF;
 FOR r IN SELECT unnest(ARRAY['mw_app_'||suffix,'mw_app_'||suffix||'_journal_owner']) AS role LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r.role) THEN problems:=problems||format('V159 needs the role %s',r.role); END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  FOR r IN SELECT DISTINCT pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.oid='public.pwa_apply_loan_close_v2(text)'::regprocedure LOOP
   IF NOT pg_has_role(current_user,r.owner,'USAGE') THEN problems:=problems||format('%s cannot replace routines owned by %s (owner window required)',current_user,r.owner); END IF;
  END LOOP;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V159 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

CREATE TEMP TABLE v159_routines ON COMMIT DROP AS
 SELECT r.name AS routine,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['public.pwa_apply_loan_close_v2(text)']) r(name) JOIN pg_proc p ON p.oid=r.name::regprocedure;
-- The Loan Close functions stay byte for byte (V126 method).
CREATE TEMP TABLE v159_bodies ON COMMIT DROP AS
 SELECT p.oid::regprocedure::text AS routine,md5(pg_get_functiondef(p.oid)) AS body,coalesce(p.proacl::text,'') AS acl,pg_get_userbyid(p.proowner) AS owner FROM pg_proc p
 WHERE p.oid IN ('public.loan_close_calculation_v83(text,date,text)'::regprocedure,'public.loan_close_calculation_v83(text,date)'::regprocedure,
  'public.apply_loan_close_calculation_v83(text,date,text)'::regprocedure);

-- 1. The quote.
CREATE FUNCTION public.loan_closing_quote_v1(p_loan text, p_day date) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
DECLARE l public."Loans"%ROWTYPE; rule text; reason text; plain numeric; v jsonb; message text; instalment boolean;
 outstanding numeric; unpaid numeric:=0; unpaid_principal numeric:=0; missing numeric; latest date; remaining integer:=0; raw_interest numeric;
 interest numeric:=0; lines jsonb; target text; n integer:=1; closing jsonb:='null'::jsonb; settlement numeric; context jsonb; basis jsonb;
 base jsonb;
BEGIN
 SELECT * INTO l FROM public."Loans" WHERE "Row ID"=p_loan;
 IF NOT FOUND THEN RETURN NULL; END IF;
 instalment:=l."Loan Type"='ผ่อนชำระรายวัน';
 -- The plain amount of a loan the quote refuses: the principal not yet repaid and the unpaid interest and late charge of
 -- its charges of any date (a charge's principal is in the principal not yet repaid); df10: postings excluded.
 plain:=greatest(0,coalesce(l."Principal Amount"::numeric,0)-coalesce((SELECT sum(r."Principal Paid"::numeric) FROM public."Repayments" r WHERE r."Ref Loans"=p_loan),0))
  +coalesce((SELECT sum(greatest(0,coalesce(c."Interest Due"::numeric,0)-p.i)+greatest(0,coalesce(c."Late Charge Due"::numeric,0)-p.lt))
   FROM public."Charges" c LEFT JOIN LATERAL (SELECT coalesce(sum(r."Interest Paid"::numeric),0) i,coalesce(sum(r."Late Charge Paid"::numeric),0) lt FROM public."Repayments" r WHERE r."Ref Charges"=c."Row ID") p ON true
   WHERE c."Ref Loans"=p_loan AND NOT starts_with(c."Row ID",'df10:')),0);
 base:=jsonb_build_object('eligible',false,'loanId',p_loan,'borrowerId',l."Ref Borrowers",'type',l."Loan Type",'businessDate',p_day::text,'sourceVersion',public.pwa_loan_version_v2(p_loan),'amount',trim_scale(plain)::text,
  'allocations','[]'::jsonb,'closingCharge',NULL,'mutation',NULL,'planHash',NULL,'basis',NULL);
 rule:=CASE
  WHEN coalesce(l."Defaulted",false) OR coalesce(l."Default Loss Amount"::numeric,0)<>0
   OR EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=p_loan AND starts_with("Row ID",'df10:')) THEN 'D'
  WHEN l."Loan Type"='ดอกเบี้ยรายวัน' AND coalesce(l."Auto Charge Enabled",false) THEN 'A'
  WHEN l."Loan Type"='ดอกเบี้ยรายวัน' THEN 'B'
  WHEN instalment THEN 'C' END;
 reason:=CASE
  WHEN rule='D' THEN 'defaulted'
  WHEN l."Loan Status" IS DISTINCT FROM 'ยังไม่ปิดยอด' THEN 'closed'
  WHEN rule IS NULL THEN 'type'
  WHEN p_day IS NULL OR l."Loan Date" IS NULL OR p_day<l."Loan Date" THEN 'date' END;
 IF reason IS NOT NULL THEN RETURN base||jsonb_build_object('rule',rule,'reason',reason); END IF;
 -- A: the Loan Close calculation verbatim (its planHash covers its own context); basis outside it.
 IF rule='A' THEN
  BEGIN v:=public.loan_close_calculation_v83(p_loan,p_day);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS message=MESSAGE_TEXT;
   RETURN base||jsonb_build_object('rule','A','reason',CASE WHEN message='Loan has no outstanding principal to close' THEN 'nothing' ELSE 'reconcile' END);
  END;
  RETURN v||jsonb_build_object('eligible',true,'reason',NULL,'rule','A','loanId',p_loan,'type',l."Loan Type",
   'closingCharge',CASE WHEN v#>>'{mutation,kind}'='insert' THEN jsonb_build_object('chargeId',v#>>'{mutation,chargeId}','principal',v#>>'{mutation,principal}','interest',v#>>'{mutation,interest}') END,
   'basis',jsonb_build_object('kind','accrued'));
 END IF;
 -- B and C: the loan's terms and its recorded charges (as the rollover quote).
 IF l."Principal Amount" IS NULL OR l."Principal Amount"::numeric<=0
  OR (instalment AND (l."Due Date" IS NULL OR l."Due Date"<l."Loan Date" OR l."Daily Payment Amount" IS NULL OR l."Daily Payment Amount"::numeric<=0)) THEN
  RETURN base||jsonb_build_object('rule',rule,'reason','terms'); END IF;
 IF EXISTS(SELECT 1 FROM public."Charges" c LEFT JOIN LATERAL(SELECT coalesce(sum(r."Principal Paid"::numeric),0) p,coalesce(sum(r."Interest Paid"::numeric),0) i,coalesce(sum(r."Late Charge Paid"::numeric),0) lt
    FROM public."Repayments" r WHERE r."Ref Charges"=c."Row ID") paid ON true WHERE c."Ref Loans"=p_loan
    AND (c."Principal Due" IS NULL OR c."Interest Due" IS NULL OR c."Principal Due"::numeric<paid.p OR c."Interest Due"::numeric<paid.i OR coalesce(c."Late Charge Due"::numeric,0)<paid.lt)) THEN
  RETURN base||jsonb_build_object('rule',rule,'reason','reconcile'); END IF;
 SELECT l."Principal Amount"::numeric-coalesce(sum("Principal Paid"::numeric),0) INTO outstanding FROM public."Repayments" WHERE "Ref Loans"=p_loan;
 WITH paid AS(SELECT r."Ref Charges" id,sum(r."Principal Paid"::numeric) p,sum(r."Interest Paid"::numeric) i,sum(r."Late Charge Paid"::numeric) lt FROM public."Repayments" r WHERE r."Ref Loans"=p_loan GROUP BY r."Ref Charges"),
 rem AS(SELECT c."Row ID" id,c."Charge Date" charge_day,c."Principal Due"::numeric-coalesce(paid.p,0) p,
  starts_with(c."Row ID",'fd6:') OR starts_with(c."Row ID",'cg8:') OR (position(':' IN c."Row ID")=0 AND c."Row ID"!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') AS schedule,c."Interest Due"::numeric-coalesce(paid.i,0) i,coalesce(c."Late Charge Due"::numeric,0)-coalesce(paid.lt,0) lt
  FROM public."Charges" c LEFT JOIN paid ON paid.id=c."Row ID" WHERE c."Ref Loans"=p_loan)
 SELECT coalesce(sum(p+i+lt),0),coalesce(sum(p),0),max(charge_day) FILTER(WHERE schedule),
  coalesce(jsonb_agg(jsonb_build_object('chargeId',id,'principal',trim_scale(p)::text,'interest',trim_scale(i)::text,'lateCharge',trim_scale(lt)::text,'expectedPrincipalRemaining',trim_scale(p)::text,
   'expectedInterestRemaining',trim_scale(i)::text,'expectedLateChargeRemaining',trim_scale(lt)::text,'chargeDate',charge_day::text) ORDER BY id COLLATE "C") FILTER(WHERE p+i+lt>0),'[]'::jsonb)
 INTO unpaid,unpaid_principal,latest,lines FROM rem;
 missing:=outstanding-unpaid_principal;
 IF missing<0 THEN RETURN base||jsonb_build_object('rule',rule,'reason','reconcile'); END IF;
 IF instalment THEN
  -- C: the days of the schedule not yet charged (V138: never negative; a loan without a schedule charge needs reconciliation).
  IF latest IS NULL THEN RETURN base||jsonb_build_object('rule',rule,'reason','reconcile'); END IF;
  remaining:=greatest(0,l."Due Date"-latest);
  raw_interest:=l."Daily Payment Amount"::numeric*remaining-missing;
  interest:=greatest(0,raw_interest);
  basis:=jsonb_build_object('kind','schedule','remaining',remaining);
 ELSE
  basis:=jsonb_build_object('kind','billed');
 END IF;
 IF missing+interest>0 THEN
  target:='lc7:'||length(p_loan)||':'||p_loan||':'||p_day::text;
  WHILE EXISTS(SELECT 1 FROM public."Charges" WHERE "Row ID"=CASE WHEN n=1 THEN target ELSE target||':'||n END) LOOP n:=n+1; END LOOP;
  IF n>1 THEN target:=target||':'||n; END IF;
  closing:=jsonb_build_object('chargeId',target,'principal',trim_scale(missing)::text,'interest',trim_scale(interest)::text);
  SELECT jsonb_agg(x ORDER BY (x->>'chargeId') COLLATE "C") INTO lines FROM (SELECT x FROM jsonb_array_elements(lines) x UNION ALL
   SELECT jsonb_build_object('chargeId',target,'principal',trim_scale(missing)::text,'interest',trim_scale(interest)::text,'lateCharge','0','expectedPrincipalRemaining',trim_scale(missing)::text,
    'expectedInterestRemaining',trim_scale(interest)::text,'expectedLateChargeRemaining','0','chargeDate',p_day::text)) s;
 END IF;
 settlement:=unpaid+missing+interest;
 IF settlement<=0 THEN RETURN base||jsonb_build_object('rule',rule,'reason','nothing'); END IF;
 IF settlement<>trunc(settlement) OR EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'principal'!~'^(0|[1-9][0-9]*)$' OR x->>'interest'!~'^(0|[1-9][0-9]*)$' OR coalesce(x->>'lateCharge','0')!~'^(0|[1-9][0-9]*)$') THEN
  RETURN base||jsonb_build_object('rule',rule,'reason','reconcile'); END IF;
 context:=jsonb_build_object('eligible',true,'rule',rule,'loanId',p_loan,'borrowerId',l."Ref Borrowers",'type',l."Loan Type",'businessDate',p_day::text,'sourceVersion',public.pwa_loan_version_v2(p_loan),
  'amount',trim_scale(settlement)::text,'allocations',lines,'closingCharge',closing,'mutation',NULL);
 RETURN context||jsonb_build_object('planHash',encode(sha256(convert_to(context::text,'UTF8')),'hex'),'reason',NULL,'basis',basis);
END $_$;
COMMENT ON FUNCTION public.loan_closing_quote_v1(text,date) IS 'R209: the one closing quote of a loan on a day, for the Close loan button and the Collection closing amount. D defaulted (not closable); A auto daily interest = loan_close_calculation_v83 verbatim (interest accrued); B auto-charges-off daily interest = unpaid charges + the principal not yet on a charge (interest billed); C instalment = the rollover formula with no penalty (remaining schedule). {eligible:false, reason, amount} when the loan cannot close. Read only.';

-- 2. The governed close: rule A keeps the Loan Close body; rules B and C close with a Selected Charges payment.
CREATE FUNCTION pg_temp.v159_patch(routine text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_functiondef(routine::regprocedure); k integer; o text; n text; times integer;
BEGIN
 IF position('R209' IN definition)>0 THEN RAISE EXCEPTION 'V159: % is already patched',routine; END IF;
 FOR k IN 1..array_length(edits,1)/3 LOOP
  o:=edits[3*k-2];n:=edits[3*k-1];times:=edits[3*k]::integer;
  IF position(o IN definition)=0 AND position(E'\n' IN o)>0 THEN o:=replace(o,E'\n',E'\r\n');n:=replace(n,E'\n',E'\r\n'); END IF;
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>times THEN RAISE EXCEPTION 'V159: unexpected % boundary %',routine,k; END IF;
  definition:=replace(definition,o,n);
 END LOOP;
 IF position('R209' IN definition)=0 THEN RAISE EXCEPTION 'V159: % patch carries no R209 marker',routine; END IF;
 EXECUTE definition;
END $patch$;

SELECT pg_temp.v159_patch('public.pwa_apply_loan_close_v2(text)',ARRAY[
 $o$ owed numeric:=0; -- R129: the referrer's pending rebates before this close
$o$,
 $n$ owed numeric:=0; -- R129: the referrer's pending rebates before this close
 quote jsonb;ids text; -- R209: the closing quote and, for rules B and C, the Selected Charges ids
$n$,'1',
 $o$ BEGIN calculation:=public.loan_close_calculation_v83(target,day);
$o$,
 $n$ -- R209 (V159): the closing quote; rule A (an auto daily-interest loan) keeps the Loan Close calculation below, rules B
 -- and C close on the quote; a defaulted loan (D) or any other refusal is ineligible.
 quote:=public.loan_closing_quote_v1(target,day);
 IF quote IS NULL OR quote->>'rule' IS NULL OR quote->>'rule'='D' OR (quote->>'rule'<>'A' AND (quote->>'eligible')::boolean IS NOT TRUE) THEN RAISE EXCEPTION USING ERRCODE='P5B06';END IF;
 IF quote->>'rule'<>'A' THEN calculation:=quote;ELSE
 BEGIN calculation:=public.loan_close_calculation_v83(target,day);
$n$,'1',
 $o$ END;
 IF calculation->>'planHash' IS DISTINCT FROM i->>'expectedPlanHash'$o$,
 $n$ END;
 END IF;
 IF calculation->>'planHash' IS DISTINCT FROM i->>'expectedPlanHash'$n$,'1',
 $o$ PERFORM public.apply_loan_close_calculation_v83(target,day,i->>'expectedPlanHash');
$o$,
 $n$ IF quote->>'rule'<>'A' THEN
  -- R209 rules B and C: the closing charge of the principal not yet on a charge (and C's remaining schedule interest),
  -- then the plan: Selected Charges over the quote's lines, no target, so never the Loan Close calculation.
  IF jsonb_typeof(quote->'closingCharge')='object' THEN
   INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Notes")
    VALUES(quote#>>'{closingCharge,chargeId}',target,day,(quote#>>'{closingCharge,principal}')::numeric::money,(quote#>>'{closingCharge,interest}')::numeric::money,
     'Final charge prepared by Loan Close'||CASE WHEN quote#>>'{basis,kind}'='schedule' THEN ' ('||(quote#>>'{basis,remaining}')||' instalments not yet charged)' ELSE ' (interest billed to date)' END);
  END IF;
  SELECT string_agg(value->>'chargeId',' , ' ORDER BY (value->>'chargeId') COLLATE "C") INTO ids FROM jsonb_array_elements(quote->'allocations');
  plan:=jsonb_build_object('borrowerId',parent,'amountReceived',calculation->>'amount','allocations',calculation->'allocations','allocationMethod','Selected Charges','targetChargeId',NULL,'targetLoanId',NULL,'cashAccountId',i->>'cashAccountId','paymentDate',day::text,'paymentMethod',i->>'paymentMethod');
 ELSE
 PERFORM public.apply_loan_close_calculation_v83(target,day,i->>'expectedPlanHash');
$n$,'1',
 $o$'targetLoanId',target,'cashAccountId',i->>'cashAccountId','paymentDate',day::text,'paymentMethod',i->>'paymentMethod');
$o$,
 $n$'targetLoanId',target,'cashAccountId',i->>'cashAccountId','paymentDate',day::text,'paymentMethod',i->>'paymentMethod');
 END IF;
$n$,'1',
 $o$"Allocation Method","Ref Target Charge","Ref Target Loan",$o$,
 $n$"Allocation Method","Selected Charge IDs","Ref Target Charge","Ref Target Loan",$n$,'1',
 $o$'Loan Close',calculation->>'targetChargeId',target,i->>'cashAccountId',$o$,
 $n$CASE WHEN quote->>'rule'='A' THEN 'Loan Close' ELSE 'Selected Charges' END,ids,CASE WHEN quote->>'rule'='A' THEN calculation->>'targetChargeId' END,CASE WHEN quote->>'rule'='A' THEN target END,i->>'cashAccountId',$n$,'1',
 $o$OR actual."Amount Received"::numeric IS DISTINCT FROM (calculation->>'amount')::numeric THEN RAISE EXCEPTION 'Close receipt differs from immutable plan';$o$,
 $n$OR actual."Amount Received"::numeric IS DISTINCT FROM (calculation->>'amount')::numeric
  -- R209: a Selected Charges close must have closed the loan with this payment.
  OR (quote->>'rule'<>'A' AND NOT EXISTS(SELECT 1 FROM public."Loans" WHERE "Row ID"=target AND "Loan Status"='ปิดยอดแล้ว' AND "Ref Closing Payment"=payment)) THEN RAISE EXCEPTION 'Close receipt differs from immutable plan';$n$,'1']);

-- 3. Access: the quote for the application role only (the preview read and, through the journal owner's membership, the
-- command); PROD's default grants (mw_integration_agent) removed.
DO $acl$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; grantee text; routine text:='public.loan_closing_quote_v1(text,date)';
BEGIN
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
   WHERE p.oid=routine::regprocedure AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',routine,grantee);
 END LOOP;
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,'mw_app_'||suffix);
END $acl$;

-- Self-check.
DO $check$
DECLARE bad text; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; app text;
BEGIN
 app:='mw_app_'||suffix;
 SELECT string_agg(o.routine,', ') INTO bad FROM v159_routines o JOIN pg_proc p ON p.oid=o.routine::regprocedure
  WHERE pg_get_userbyid(p.proowner)<>o.owner OR p.prosecdef<>o.definer OR p.provolatile<>o.volatile OR p.proconfig IS DISTINCT FROM o.config
   OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM o.comment
   OR (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner)
    IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM aclexplode(o.effective) a WHERE a.grantee<>p.proowner);
 IF bad IS NOT NULL OR (SELECT count(*) FROM v159_routines)<>1 THEN RAISE EXCEPTION 'V159 changed the owner, privileges, attributes or comment of %',coalesce(bad,'an unexpected routine set'); END IF;
 IF position('R209' IN pg_get_functiondef('public.pwa_apply_loan_close_v2(text)'::regprocedure))=0 THEN RAISE EXCEPTION 'V159: pwa_apply_loan_close_v2 not patched'; END IF;
 IF (SELECT count(*) FROM v159_bodies)<>3 OR EXISTS(SELECT 1 FROM v159_bodies b JOIN pg_proc p ON p.oid=b.routine::regprocedure
   WHERE md5(pg_get_functiondef(p.oid))<>b.body OR coalesce(p.proacl::text,'')<>b.acl OR pg_get_userbyid(p.proowner)<>b.owner) THEN RAISE EXCEPTION 'V159 must not change the Loan Close functions'; END IF;
 -- The quote: exactly one non-owner grantee (the application role, EXECUTE), invoker rights, STABLE, pinned search_path.
 IF (SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type)
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.loan_closing_quote_v1(text,date)'::regprocedure AND a.grantee<>p.proowner)
   IS DISTINCT FROM ARRAY[app||':EXECUTE'] THEN RAISE EXCEPTION 'V159: unexpected access to loan_closing_quote_v1'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.loan_closing_quote_v1(text,date)'::regprocedure AND (prosecdef OR provolatile<>'s' OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']))
  THEN RAISE EXCEPTION 'V159: the quote''s attributes differ from the design'; END IF;
END $check$;
