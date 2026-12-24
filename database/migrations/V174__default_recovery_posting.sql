-- V174 (R243): money received on a loan after its principal was written off is a loss recovery, posted with the payment
-- (approved measure design of 24 December 2026). Until now such a payment lowered "Outstanding Principal" below what is
-- owed (below zero on a fully written-off loan) while the write-off stayed whole, so net profit missed the money.
--
-- Row shape. A recovery is a zero-cash pair like the loss it reduces, with the key df10:r:<length>:<payment>:<loan>:
--   Charge     "Principal Due" -X, "Interest Due" +X, on the payment date;
--   Repayment  "Principal Paid" -X, "Interest Paid" +X, on the payment date, "Ref Payment" null (the posted-payment
--              guards own that column; the payment is named by the key).
-- public.is_principal_writeoff is true for every df10: row, so each reader that nets or excludes loss pairs already nets
-- or excludes a recovery; "Default Loss Amount" stays the ledger sum of the loan's pairs, now the remaining loss.
--
-- Rule. Events of a loan in date order, a loss before the payments of its day: with P the loan principal, A the payment
-- principal so far and W the losses so far, recovered so far is least(W, greatest(0, A + W - P)); a payment's recovery is
-- what it adds. Live principal is repaid first, never more than the loss is recovered.
--
-- Hold. A payment posts or corrects recoveries of its own loans only, and leaves alone every other payment that already
-- differed from the rule before the change (a payment received before V174). default_recovery_drift_v1 lists those; the
-- reviewed correction script posts them. This migration posts nothing and changes no row.
--
-- Sections:
--  1. New functions: default_recovery_expected, default_recovery_drift_v1, default_recovery_permitted,
--     default_recovery_sync, default_recovery_post.
--  2. Exact, counted replacements in the current functions: post_payment_explicit_v6 and post_payment_legacy_v59 (post
--     the recovery before the loan may close), payment_crud_prepare_core_v83 (a changed or deleted payment takes its
--     recovery back), default_posting_guard, guard_charge_consistency and lump_sum_child_guard (a recovery row is only
--     written or removed by the sync, and only as the rule gives it), guard_loan_consistency (the principal of a loan
--     with a recovery cannot change), undo_loan_default (never takes a recovery for the loss; a recovered loss cannot be
--     undone), post_loan_default (a fully recovered loan may still be written off and closed at 0),
--     create_referral_rebate and pwa_referral_rebate_projection_v1 (a recovery never raises a rebate),
--     pwa_apply_loan_source_v2 and pwa_apply_charge_v2 (refusals as dependency_conflict).
-- No table, column, trigger, view, role or data change; no trigger is disabled. Every replaced function keeps its owner,
-- ACL, security, volatility, configuration and comment (self-check).
-- Rollback: a later migration restores the V173 bodies; posted recovery rows stay valid df10: rows under them.

DO $preflight$
DECLARE k text; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.is_principal_writeoff(text,text,numeric,numeric,text,numeric,numeric,bigint)') IS NULL THEN
  RAISE EXCEPTION 'V174 needs V130 (public.is_principal_writeoff)'; END IF;
 IF to_regprocedure('public.default_recovery_sync(text,text[],text,text)') IS NOT NULL THEN RAISE EXCEPTION 'V174: default_recovery_sync already exists'; END IF;
 IF EXISTS(SELECT 1 FROM public."Charges" WHERE starts_with("Row ID",'df10:r:')) OR EXISTS(SELECT 1 FROM public."Repayments" WHERE starts_with("Row ID",'df10:r:')) THEN
  RAISE EXCEPTION 'V174: a df10:r: row already exists'; END IF;
END $preflight$;

-- Snapshot of every replaced routine.
CREATE TEMP TABLE v174_routine ON COMMIT DROP AS
 SELECT s.sig,p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['post_payment_explicit_v6(text)','post_payment_legacy_v59(text)','payment_crud_prepare_core_v83("Payments","Payments",text)',
  'default_posting_guard()','guard_charge_consistency()','lump_sum_child_guard()','guard_loan_consistency()','undo_loan_default("Loans")',
  'post_loan_default("Loans",date,text,numeric,boolean)','create_referral_rebate(text)','pwa_referral_rebate_projection_v1(text,jsonb)',
  'pwa_apply_loan_source_v2(text)','pwa_apply_charge_v2(text)']) s(sig)
 JOIN pg_proc p ON p.oid=to_regprocedure('public.'||replace(s.sig,'"Payments"','public."Payments"')) OR p.oid=to_regprocedure('public.'||replace(s.sig,'"Loans"','public."Loans"'));

DO $owners$
DECLARE o record;
BEGIN
 IF (SELECT count(*) FROM v174_routine)<>13 THEN RAISE EXCEPTION 'V174: a function to replace is missing (% of 13)',(SELECT count(*) FROM v174_routine); END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  FOR o IN SELECT DISTINCT owner FROM v174_routine LOOP
   IF NOT pg_has_role(current_user,o.owner,'USAGE') THEN RAISE EXCEPTION 'V174: % cannot replace functions owned by % (owner window required)',current_user,o.owner; END IF;
  END LOOP;
 END IF;
END $owners$;

-- 1. New functions.
CREATE FUNCTION public.default_recovery_expected(p_loan text,p_exclude text DEFAULT NULL)
RETURNS TABLE(payment_id text,recovery_date date,amount numeric)
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $$
DECLARE principal numeric; e record; k integer; part numeric; need numeric; paid numeric:=0; lost numeric:=0; recovered numeric:=0;
 ids text[]:='{}'; days date[]:='{}'; caps numeric[]:='{}'; amounts numeric[]:='{}'; unnamed numeric:=0; unnamed_day date;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public."Repayments" r WHERE r."Ref Loans"=p_loan AND starts_with(r."Row ID",'df10:') AND NOT starts_with(r."Row ID",'df10:r:')) THEN RETURN; END IF;
 SELECT l."Principal Amount"::numeric INTO principal FROM public."Loans" l WHERE l."Row ID"=p_loan;
 IF principal IS NULL THEN RETURN; END IF;
 -- A loss comes before the payments of its day; payments of one day in the order they were recorded (transfer time, else
 -- processing time), the one being posted now last.
 FOR e IN SELECT x.* FROM (
  SELECT r."Payment Date" AS day,0 AS kind,NULL::timestamp AS made,NULL::text AS id,sum(r."Principal Paid"::numeric) AS value
   FROM public."Repayments" r WHERE r."Ref Loans"=p_loan AND starts_with(r."Row ID",'df10:') AND NOT starts_with(r."Row ID",'df10:r:') GROUP BY 1
  UNION ALL
  SELECT r."Payment Date",1,coalesce(p."Created At",p."Processed At")::timestamp,r."Ref Payment",sum(r."Principal Paid"::numeric)
   FROM public."Repayments" r LEFT JOIN public."Payments" p ON p."Row ID"=r."Ref Payment"
   WHERE r."Ref Loans"=p_loan AND NOT starts_with(r."Row ID",'df10:') AND (p_exclude IS NULL OR r."Ref Payment" IS DISTINCT FROM p_exclude)
   GROUP BY 1,3,4) x
  ORDER BY x.day NULLS FIRST,x.kind,x.id IS NOT NULL,x.made NULLS LAST,x.id COLLATE "C"
 LOOP
  IF e.kind=0 THEN lost:=lost+coalesce(e.value,0); ELSE paid:=paid+coalesce(e.value,0); END IF;
  need:=least(lost,greatest(0,paid+lost-principal))-recovered;
  recovered:=recovered+need;
  IF e.kind=1 AND e.id IS NOT NULL THEN
   part:=greatest(need,0); need:=need-part;
   ids:=ids||e.id; days:=days||e.day; caps:=caps||greatest(coalesce(e.value,0),0); amounts:=amounts||part;
  END IF;
  -- A loss may cover principal that an earlier payment, recorded or corrected later, had already repaid: the recovery
  -- then belongs to the latest earlier payments, on the loss date. A fall is taken from the latest payments first.
  FOR k IN REVERSE cardinality(ids)..1 LOOP
   EXIT WHEN need=0;
   part:=CASE WHEN need>0 THEN least(need,caps[k]-amounts[k]) ELSE greatest(need,-amounts[k]) END;
   IF part<>0 THEN
    amounts[k]:=amounts[k]+part; need:=need-part;
    IF part>0 THEN days[k]:=greatest(days[k],e.day); END IF;
   END IF;
  END LOOP;
  IF need<>0 THEN unnamed:=unnamed+need; unnamed_day:=e.day; END IF;
 END LOOP;
 FOR k IN 1..cardinality(ids) LOOP
  IF amounts[k]>0 THEN payment_id:=ids[k]; recovery_date:=days[k]; amount:=amounts[k]; RETURN NEXT; END IF;
 END LOOP;
 -- Principal without a payment record cannot name a recovery: reported, never posted.
 IF unnamed>0 THEN payment_id:=NULL; recovery_date:=unnamed_day; amount:=unnamed; RETURN NEXT; END IF;
END $$;
COMMENT ON FUNCTION public.default_recovery_expected(text,text) IS 'R243: the default loss recovery each payment of a loan should carry, from its repayments and df10: losses (live principal first, never more than the loss); p_exclude leaves one payment out. A null payment is principal with no payment record. Read only.';

CREATE FUNCTION public.default_recovery_drift_v1(p_loan text DEFAULT NULL,p_exclude text DEFAULT NULL)
RETURNS TABLE(loan_id text,payment_id text,recovery_date date,expected numeric,posted numeric)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $$
 WITH loans AS MATERIALIZED (
  SELECT DISTINCT c."Ref Loans" AS loan FROM public."Charges" c
  WHERE starts_with(c."Row ID",'df10:') AND c."Ref Loans" IS NOT NULL AND (p_loan IS NULL OR c."Ref Loans"=p_loan)
 ), expected AS (
  SELECT l.loan,e.payment_id,e.recovery_date,e.amount FROM loans l CROSS JOIN LATERAL public.default_recovery_expected(l.loan,p_exclude) e
 ), posted AS (
  -- The payment named by the key df10:r:<length>:<payment>:<loan>.
  SELECT l.loan,substr(c."Row ID",9+length(split_part(c."Row ID",':',3)),split_part(c."Row ID",':',3)::integer) AS payment_id,
   c."Charge Date" AS recovery_date,-c."Principal Due"::numeric AS amount,
   coalesce(r."Principal Paid"=c."Principal Due" AND r."Interest Paid"=c."Interest Due" AND r."Interest Paid"::numeric=-r."Principal Paid"::numeric
    AND r."Late Charge Paid"::numeric=0 AND r."Payment Date"=c."Charge Date" AND r."Ref Loans"=l.loan AND r."Ref Charges"=c."Row ID" AND r."Ref Payment" IS NULL,false) AS paired
  FROM loans l JOIN public."Charges" c ON c."Ref Loans"=l.loan AND starts_with(c."Row ID",'df10:r:') LEFT JOIN public."Repayments" r ON r."Row ID"=c."Row ID"
 )
 SELECT coalesce(e.loan,p.loan),coalesce(e.payment_id,p.payment_id),coalesce(e.recovery_date,p.recovery_date),coalesce(e.amount,0),coalesce(p.amount,0)
 FROM expected e FULL JOIN (SELECT * FROM posted WHERE p_exclude IS NULL OR payment_id<>p_exclude) p ON p.loan=e.loan AND p.payment_id=e.payment_id
 WHERE e.amount IS DISTINCT FROM p.amount OR e.recovery_date IS DISTINCT FROM p.recovery_date OR p.paired IS NOT TRUE
 ORDER BY 1,3,2;
$$;
COMMENT ON FUNCTION public.default_recovery_drift_v1(text,text) IS 'R243: payments whose posted default loss recovery (df10:r: pair) differs from default_recovery_expected, for one loan or every loan with a df10: loss; no row means every recovery is posted. Read only.';

CREATE FUNCTION public.default_recovery_permitted(p_op text,p_id text,p_loan text,p_date date,p_principal numeric,p_interest numeric,p_late numeric)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $$
DECLARE matches boolean;
BEGIN
 IF p_loan IS NULL OR current_setting('business_crud.default_recovery',true) IS DISTINCT FROM p_loan THEN RETURN false; END IF;
 -- The setting alone is not authority: the writer may run the sync, and the row must be what the rule gives.
 IF NOT has_function_privilege(current_user,'public.default_recovery_sync(text,text[],text,text)','EXECUTE') THEN RETURN false; END IF;
 matches:=EXISTS(SELECT 1 FROM public.default_recovery_expected(p_loan) e
  WHERE e.payment_id IS NOT NULL AND p_id='df10:r:'||length(e.payment_id)||':'||e.payment_id||':'||p_loan
   AND p_date=e.recovery_date AND p_principal=-e.amount AND p_interest=e.amount AND p_late=0);
 RETURN CASE p_op WHEN 'INSERT' THEN matches WHEN 'DELETE' THEN NOT matches ELSE false END;
END $$;
COMMENT ON FUNCTION public.default_recovery_permitted(text,text,text,date,numeric,numeric,numeric) IS 'R243: whether the current writer may insert this df10:r: row (inside default_recovery_sync and equal to default_recovery_expected) or delete it (inside the sync and no longer equal). Read only; called by the Charges and Repayments guards.';

CREATE FUNCTION public.default_recovery_sync(p_loan text,p_held text[] DEFAULT ARRAY[]::text[],p_actor text DEFAULT NULL,p_note text DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $$
DECLARE d record; recovery_id text; changed integer:=0; prior text:=current_setting('business_crud.default_recovery',true); ledger money;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=p_loan AND starts_with("Row ID",'df10:')) THEN RETURN 0; END IF;
 PERFORM 1 FROM public."Loans" WHERE "Row ID"=p_loan FOR UPDATE;
 PERFORM set_config('business_crud.default_recovery',p_loan,true);
 FOR d IN SELECT x.* FROM public.default_recovery_drift_v1(p_loan) x
  WHERE x.payment_id IS NOT NULL AND NOT x.payment_id=ANY(coalesce(p_held,ARRAY[]::text[])) LOOP
  recovery_id:='df10:r:'||length(d.payment_id)||':'||d.payment_id||':'||p_loan;
  DELETE FROM public."Repayments" WHERE "Row ID"=recovery_id;
  DELETE FROM public."Charges" WHERE "Row ID"=recovery_id;
  IF d.expected>0 THEN
   INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Notes")
    VALUES(recovery_id,p_loan,d.recovery_date,(-d.expected)::money,d.expected::money,concat_ws(E'\n','Loss recovered - part of a written-off principal was paid back; zero cash',nullif(btrim(p_note),'')));
   INSERT INTO public."Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By")
    VALUES(recovery_id,d.recovery_date,(-d.expected)::money,d.expected::money,concat_ws(E'\n','หนี้สูญได้รับคืน / Loss recovered',nullif(btrim(p_note),'')),p_loan,recovery_id,
     coalesce(p_actor,(SELECT p."Created By" FROM public."Payments" p WHERE p."Row ID"=d.payment_id)));
  END IF;
  changed:=changed+1;
 END LOOP;
 PERFORM set_config('business_crud.default_recovery',coalesce(prior,''),true);
 SELECT nullif(coalesce(sum(c."Principal Due"::numeric),0),0)::money INTO ledger FROM public."Charges" c WHERE c."Ref Loans"=p_loan AND starts_with(c."Row ID",'df10:');
 UPDATE public."Loans" SET "Default Loss Amount"=ledger WHERE "Row ID"=p_loan AND "Default Loss Amount" IS DISTINCT FROM ledger;
 RETURN changed;
END $$;
COMMENT ON FUNCTION public.default_recovery_sync(text,text[],text,text) IS 'R243: posts, corrects or removes the df10:r: recovery pairs of one loan so they equal default_recovery_expected, except the payments in p_held, and sets "Default Loss Amount" to the ledger. Returns the number of payments changed; 0 when nothing differs.';

CREATE FUNCTION public.default_recovery_post(p_payment text)
RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $$
DECLARE loan text;
BEGIN
 FOR loan IN SELECT DISTINCT r."Ref Loans" COLLATE "C" FROM public."Repayments" r WHERE r."Ref Payment"=p_payment
   AND EXISTS(SELECT 1 FROM public."Charges" c WHERE c."Ref Loans"=r."Ref Loans" AND starts_with(c."Row ID",'df10:')) ORDER BY 1 LOOP
  -- Held: payments that already differed from the rule before this one.
  PERFORM public.default_recovery_sync(loan,ARRAY(SELECT d.payment_id FROM public.default_recovery_drift_v1(loan,p_payment) d WHERE d.payment_id IS NOT NULL));
 END LOOP;
END $$;
COMMENT ON FUNCTION public.default_recovery_post(text) IS 'R243: the recovery of a payment being posted, on each of its loans with a df10: loss; payments that differed before it are left alone. Called by post_payment_explicit_v6 and post_payment_legacy_v59 before the loan may close.';

-- ACL: the sync and its reads as payment_crud_prepare_core_v83 (who may correct a payment); the two called from the
-- posting engine and the guards as post_payment_explicit_v6. Default-privilege grants of a new function are revoked.
DO $grants$
DECLARE f text[]; g record; model regprocedure; made regprocedure;
BEGIN
 FOREACH f SLICE 1 IN ARRAY ARRAY[
  ARRAY['public.default_recovery_expected(text,text)','prepare'],ARRAY['public.default_recovery_drift_v1(text,text)','prepare'],
  ARRAY['public.default_recovery_sync(text,text[],text,text)','prepare'],
  ARRAY['public.default_recovery_post(text)','post'],ARRAY['public.default_recovery_permitted(text,text,text,date,numeric,numeric,numeric)','post']] LOOP
  made:=f[1]::regprocedure;
  model:=CASE f[2] WHEN 'post' THEN 'public.post_payment_explicit_v6(text)'::regprocedure ELSE 'public.payment_crud_prepare_core_v83(public."Payments",public."Payments",text)'::regprocedure END;
  EXECUTE format('ALTER FUNCTION %s OWNER TO %I',made,(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=model));
  FOR g IN SELECT DISTINCT a.grantee FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=made AND a.grantee<>p.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s',made,CASE WHEN g.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END);
  END LOOP;
  FOR g IN SELECT DISTINCT a.grantee FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=model AND a.grantee<>p.proowner AND a.privilege_type='EXECUTE' LOOP
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s',made,CASE WHEN g.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END);
  END LOOP;
  IF (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=made AND a.grantee<>p.proowner)
   IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=model AND a.grantee<>p.proowner) THEN
   RAISE EXCEPTION 'V174: the ACL of % differs from its model',made; END IF;
 END LOOP;
END $grants$;

-- 2. Exact, counted replacements. Each edit must match exactly once, with the stored body's line ends.
CREATE FUNCTION pg_temp.v174_patch(p_sig text,p_edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target regprocedure:=(SELECT old_oid::regprocedure FROM v174_routine WHERE sig=p_sig); definition text; nl text:=E'\n'; k integer; old_text text; new_text text;
BEGIN
 IF target IS NULL THEN RAISE EXCEPTION 'V174: % not found',p_sig; END IF;
 definition:=pg_get_functiondef(target);
 IF position('R243' IN definition)>0 THEN RAISE EXCEPTION 'V174: % is already patched',p_sig; END IF;
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..cardinality(p_edits)/2 LOOP
  old_text:=replace(p_edits[2*k-1],E'\n',nl); new_text:=replace(p_edits[2*k],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'V174: unexpected % boundary %',p_sig,k; END IF;
  definition:=replace(definition,old_text,new_text);
 END LOOP;
 EXECUTE definition;
END $$;

SELECT pg_temp.v174_patch(s,ARRAY[
$o$  PERFORM public.close_payment_loans(p_id);
$o$,
$n$  -- R243: money for a written-off principal is posted as its recovery before the loan may close.
  PERFORM public.default_recovery_post(p_id);
  PERFORM public.close_payment_loans(p_id);
$n$]) FROM unnest(ARRAY['post_payment_explicit_v6(text)','post_payment_legacy_v59(text)']) s;

SELECT pg_temp.v174_patch('payment_crud_prepare_core_v83("Payments","Payments",text)',ARRAY[
$o$DECLARE offset_ids text[]; $o$,
$n$DECLARE recovery_held jsonb:='{}'; recovery_loan text; /* R243 */ offset_ids text[]; $n$,
$o$ DELETE FROM public."Repayments" WHERE "Ref Payment"=p_old."Row ID";
$o$,
$n$ -- R243: the receipt's loss recovery goes with it and later recoveries of its loans follow; a payment that already
 -- differed from the rule before this change is left alone.
 FOR recovery_loan IN SELECT j->>'Row ID' FROM jsonb_array_elements(owned) j WHERE EXISTS(SELECT 1 FROM public."Charges" c WHERE c."Ref Loans"=j->>'Row ID' AND starts_with(c."Row ID",'df10:')) ORDER BY (j->>'Row ID') COLLATE "C" LOOP
  recovery_held:=recovery_held||jsonb_build_object(recovery_loan,(SELECT coalesce(jsonb_agg(d.payment_id),'[]') FROM public.default_recovery_drift_v1(recovery_loan) d WHERE d.payment_id<>p_old."Row ID"));
 END LOOP;
 DELETE FROM public."Repayments" WHERE "Ref Payment"=p_old."Row ID";
 FOR recovery_loan IN SELECT k FROM jsonb_object_keys(recovery_held) k ORDER BY k COLLATE "C" LOOP
  PERFORM public.default_recovery_sync(recovery_loan,ARRAY(SELECT jsonb_array_elements_text(recovery_held->recovery_loan)));
 END LOOP;
$n$]);

SELECT pg_temp.v174_patch('default_posting_guard()',ARRAY[
$o$ IF starts_with(OLD."Row ID",'df10:') THEN
$o$,
$n$ IF starts_with(OLD."Row ID",'df10:') THEN
  -- R243: a loss recovery goes only inside default_recovery_sync, and only when it no longer equals the rule.
  IF TG_OP='DELETE' AND starts_with(OLD."Row ID",'df10:r:') THEN
   IF TG_TABLE_NAME='Charges' THEN
    IF public.default_recovery_permitted(TG_OP,OLD."Row ID",OLD."Ref Loans",OLD."Charge Date",OLD."Principal Due"::numeric,OLD."Interest Due"::numeric,OLD."Late Charge Due"::numeric) THEN RETURN OLD; END IF;
   ELSIF public.default_recovery_permitted(TG_OP,OLD."Row ID",OLD."Ref Loans",OLD."Payment Date",OLD."Principal Paid"::numeric,OLD."Interest Paid"::numeric,OLD."Late Charge Paid"::numeric) THEN RETURN OLD; END IF;
   RAISE EXCEPTION 'Default posting is immutable';
  END IF;
$n$]);

SELECT pg_temp.v174_patch('guard_charge_consistency()',ARRAY[
$o$ IF starts_with(NEW."Row ID",'df10:') THEN RETURN NEW; END IF;$o$,
$n$ -- R243: a loss recovery is written only by default_recovery_sync, exactly as the rule gives it.
 IF starts_with(NEW."Row ID",'df10:r:') AND TG_OP='INSERT' AND NOT public.default_recovery_permitted(TG_OP,NEW."Row ID",NEW."Ref Loans",NEW."Charge Date",NEW."Principal Due"::numeric,NEW."Interest Due"::numeric,NEW."Late Charge Due"::numeric) THEN
  RAISE EXCEPTION 'Default posting is immutable'; END IF;
 IF starts_with(NEW."Row ID",'df10:') THEN RETURN NEW; END IF;$n$]);

SELECT pg_temp.v174_patch('lump_sum_child_guard()',ARRAY[
$o$BEGIN
 IF TG_OP='UPDATE' AND public.payment_reallocation_permitted($o$,
$n$BEGIN
 -- R243: a loss recovery is written only by default_recovery_sync, exactly as the rule gives it.
 IF TG_TABLE_NAME='Repayments' AND TG_OP<>'DELETE' THEN
  IF starts_with(NEW."Row ID",'df10:r:') AND (TG_OP='INSERT' OR NEW."Row ID" IS DISTINCT FROM OLD."Row ID")
   AND (TG_OP<>'INSERT' OR NEW."Ref Payment" IS NOT NULL OR NEW."Ref Charges" IS DISTINCT FROM NEW."Row ID"
    OR NOT public.default_recovery_permitted(TG_OP,NEW."Row ID",NEW."Ref Loans",NEW."Payment Date",NEW."Principal Paid"::numeric,NEW."Interest Paid"::numeric,NEW."Late Charge Paid"::numeric)) THEN
   RAISE EXCEPTION 'Default posting is immutable'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND public.payment_reallocation_permitted($n$]);

SELECT pg_temp.v174_patch('guard_loan_consistency()',ARRAY[
$o$ IF NEW."Principal Amount" IS DISTINCT FROM OLD."Principal Amount" AND
$o$,
$n$ -- R243: a posted loss recovery depends on the loan principal.
 IF NEW."Principal Amount" IS DISTINCT FROM OLD."Principal Amount" AND EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=OLD."Row ID" AND starts_with("Row ID",'df10:r:')) THEN
  RAISE EXCEPTION 'Loan principal cannot change while a loss recovery is posted; delete its payment first'; END IF;
 IF NEW."Principal Amount" IS DISTINCT FROM OLD."Principal Amount" AND
$n$]);

SELECT pg_temp.v174_patch('undo_loan_default("Loans")',ARRAY[
$o$   WHERE c."Ref Loans"=p."Row ID" AND starts_with(c."Row ID",'df10:')
   ORDER BY c."Charge Date" DESC$o$,
$n$   WHERE c."Ref Loans"=p."Row ID" AND starts_with(c."Row ID",'df10:') AND NOT starts_with(c."Row ID",'df10:r:') -- R243
   ORDER BY c."Charge Date" DESC$n$,
$o$ SELECT count(*) INTO pair_count FROM public."Charges" WHERE "Row ID"=posting;
$o$,
$n$ SELECT count(*) INTO pair_count FROM public."Charges" WHERE "Row ID"=posting;
 -- R243: a recovered loss stays until its payment is deleted. Only a write-off at 0 (no pair) may be undone meanwhile.
 IF pair_count>0 AND EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=p."Row ID" AND starts_with("Row ID",'df10:r:')) THEN
  RAISE EXCEPTION 'Default loss has a recovery; delete the payment first'; END IF;
$n$]);

SELECT pg_temp.v174_patch('post_loan_default("Loans",date,text,numeric,boolean)',ARRAY[
$o$  IF outstanding<=0 AND (p_keep OR coalesce(p_loan."Default Loss Amount"::numeric,0)<=0 OR outstanding<0) THEN$o$,
$n$  -- R243: the earlier posting itself, not the remaining loss, which is 0 once the loss is recovered.
  IF outstanding<=0 AND (p_keep OR outstanding<0 OR NOT EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=p_loan."Row ID" AND starts_with("Row ID",'df10:'))) THEN$n$,
$o$  posting:='df10:'||length(p_loan."Row ID")||':'||p_loan."Row ID"||':'||p_date::text;
$o$,
$n$  posting:='df10:'||length(p_loan."Row ID")||':'||p_loan."Row ID"||':'||p_date::text;
  -- R243: a write-off at 0 after a recovery on the day of the loss has its own event key, so its undo leaves the loss alone.
  IF amount=0 AND EXISTS(SELECT 1 FROM public."Charges" WHERE "Row ID"=posting)
   AND EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"=p_loan."Row ID" AND starts_with("Row ID",'df10:r:')) THEN posting:=posting||':close'; END IF;
$n$]);

SELECT pg_temp.v174_patch('create_referral_rebate(text)',ARRAY[
$o$ SELECT sum("Principal Paid"::numeric),sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) INTO principal,profit
$o$,
$n$ -- R243: a loss recovery never raises the rebate; the loss it reduces stays deducted.
 SELECT sum("Principal Paid"::numeric),sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT starts_with("Row ID",'df10:r:')) INTO principal,profit
$n$]);

SELECT pg_temp.v174_patch('pwa_referral_rebate_projection_v1(text,jsonb)',ARRAY[
$o$ SELECT coalesce(sum("Principal Paid"::numeric),0),coalesce(sum("Interest Paid"::numeric+"Late Charge Paid"::numeric),0) INTO principal,profit FROM$o$,
$n$ -- R243: without loss recoveries, as create_referral_rebate.
 SELECT coalesce(sum("Principal Paid"::numeric),0),coalesce(sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT starts_with("Row ID",'df10:r:')),0) INTO principal,profit FROM$n$]);

SELECT pg_temp.v174_patch('pwa_apply_loan_source_v2(text)',ARRAY[
$o$'Related expense borrower must be corrected before moving this loan']) THEN$o$,
$n$'Related expense borrower must be corrected before moving this loan',
   -- R243: a recovered loss is undone, and the principal corrected, after its payment is deleted.
   'Default loss has a recovery; delete the payment first','Loan principal cannot change while a loss recovery is posted; delete its payment first']) THEN$n$]);

SELECT pg_temp.v174_patch('pwa_apply_charge_v2(text)',ARRAY[
$o$ IF op<>'charge.delete' THEN
  p:=$o$,
$n$ -- R243: a default loss or its recovery changes only through Default Loan, Undo Default or its payment.
 IF starts_with(target,'df10:') THEN RAISE EXCEPTION USING ERRCODE='P5B05';END IF;
 IF op<>'charge.delete' THEN
  p:=$n$]);

DO $check$
DECLARE o record; bad text;
BEGIN
 FOR o IN SELECT * FROM v174_routine LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=o.old_oid AND pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective
    AND p.prosecdef=o.definer AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM o.comment
    AND position('R243' IN p.prosrc)>0) THEN
   RAISE EXCEPTION 'V174 changed the owner, ACL, security, volatility, configuration or comment of %, or left it unpatched',o.sig; END IF;
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN
  SELECT string_agg(p.proname,', ') INTO bad FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'default\_recovery\_%' AND a.grantee=to_regrole('mw_integration_agent');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'V174: mw_integration_agent holds EXECUTE on %',bad; END IF;
 END IF;
 -- Nothing is posted here.
 IF EXISTS(SELECT 1 FROM public."Charges" WHERE starts_with("Row ID",'df10:r:')) OR EXISTS(SELECT 1 FROM public."Repayments" WHERE starts_with("Row ID",'df10:r:')) THEN
  RAISE EXCEPTION 'V174: a recovery row was written during the migration'; END IF;
END $check$;
