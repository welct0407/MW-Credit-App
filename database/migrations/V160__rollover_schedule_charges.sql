-- R210: the rollover quote counts an instalment loan's remaining days from its schedule charges only (Chase found it in
-- R209 for the closing quote, fixed there before release). V159 is applied and stays.
-- loan_rollover_calculation_v1 (V138) took the latest charge date over every charge of the loan, so a manual charge dated
-- after today (charge.create, a UUID id) shortened "Due Date - latest" and dropped schedule days from the settlement (a
-- 10,000 loan at 500 a day, due in 14 days, charged through today: 13,500; with a manual 100 charge at today+3: 12,200
-- instead of 13,600). The latest date is now taken over schedule charges only, by the rule of loan_closing_quote_v1 (V159):
-- a first-day (fd6:) or generated (cg8:) charge, or a legacy AppSheet charge (an id with no ':' that is not a UUID). A
-- manual charge, or a system row of another prefix, never moves the schedule; its unpaid interest and late charge are still
-- collected (the unpaid lines are unchanged).
-- Object: loan_rollover_calculation_v1(text,date,numeric), replaced by a counted text patch (the V137/V138/V159 method):
-- two boundaries, each exactly once, and the R210 marker; owner, ACL, attributes and comment kept (self-check).
-- Not changed: the daily-interest branch (its quote, planHash and sourceVersion stay byte for byte), the apply
-- (pwa_apply_loan_rollover_v1, which reads this quote and compares its planHash), loan_closing_quote_v1, both forms of
-- loan_close_calculation_v83 and apply_loan_close_calculation_v83 (self-check by body hash, the V126 method), every trigger.
-- An instalment quote changes only for a loan with a non-schedule charge dated after its latest schedule charge; a rollover
-- previewed on such a loan before V160 carries the old planHash and is refused as stale by the apply (P5B01, source
-- conflict): the owner reviews the new amount and submits again. No table, column or grant.
-- Preflight: V159 applied, every routine present, the runner may replace the quote. Rollback: a later migration restores
-- the V159 body (the V138 one); rollovers already recorded stay ordinary charges and payments.

DO $preflight$
DECLARE problems text[]:='{}'; r record;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.loan_closing_quote_v1(text,date)') IS NULL THEN problems:=problems||'V160 needs V159'::text; END IF;
 IF to_regprocedure('public.loan_rollover_calculation_v1(text,date,numeric)') IS NULL OR to_regprocedure('public.pwa_apply_loan_rollover_v1(text)') IS NULL
  OR to_regprocedure('public.loan_close_calculation_v83(text,date,text)') IS NULL OR to_regprocedure('public.loan_close_calculation_v83(text,date)') IS NULL
  OR to_regprocedure('public.apply_loan_close_calculation_v83(text,date,text)') IS NULL THEN problems:=problems||'V160: a rollover or Loan Close routine is missing'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  FOR r IN SELECT DISTINCT pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.oid='public.loan_rollover_calculation_v1(text,date,numeric)'::regprocedure LOOP
   IF NOT pg_has_role(current_user,r.owner,'USAGE') THEN problems:=problems||format('%s cannot replace routines owned by %s (owner window required)',current_user,r.owner); END IF;
  END LOOP;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V160 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

CREATE TEMP TABLE v160_routines ON COMMIT DROP AS
 SELECT r.name AS routine,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['public.loan_rollover_calculation_v1(text,date,numeric)']) r(name) JOIN pg_proc p ON p.oid=r.name::regprocedure;
-- These stay byte for byte (V126 method).
CREATE TEMP TABLE v160_bodies ON COMMIT DROP AS
 SELECT p.oid::regprocedure::text AS routine,md5(pg_get_functiondef(p.oid)) AS body,coalesce(p.proacl::text,'') AS acl,pg_get_userbyid(p.proowner) AS owner FROM pg_proc p
 WHERE p.oid IN ('public.loan_close_calculation_v83(text,date,text)'::regprocedure,'public.loan_close_calculation_v83(text,date)'::regprocedure,
  'public.apply_loan_close_calculation_v83(text,date,text)'::regprocedure,'public.loan_closing_quote_v1(text,date)'::regprocedure,'public.pwa_apply_loan_rollover_v1(text)'::regprocedure);

CREATE FUNCTION pg_temp.v160_patch(routine text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_functiondef(routine::regprocedure); k integer; o text; n text; times integer;
BEGIN
 IF position('R210' IN definition)>0 THEN RAISE EXCEPTION 'V160: % is already patched',routine; END IF;
 FOR k IN 1..array_length(edits,1)/3 LOOP
  o:=edits[3*k-2];n:=edits[3*k-1];times:=edits[3*k]::integer;
  IF position(o IN definition)=0 AND position(E'\n' IN o)>0 THEN o:=replace(o,E'\n',E'\r\n');n:=replace(n,E'\n',E'\r\n'); END IF;
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>times THEN RAISE EXCEPTION 'V160: unexpected % boundary %',routine,k; END IF;
  definition:=replace(definition,o,n);
 END LOOP;
 IF position('R210' IN definition)=0 THEN RAISE EXCEPTION 'V160: % patch carries no R210 marker',routine; END IF;
 EXECUTE definition;
END $patch$;

SELECT pg_temp.v160_patch('public.loan_rollover_calculation_v1(text,date,numeric)',ARRAY[
 -- 1. Each charge says whether it is a schedule charge (the loan_closing_quote_v1 rule, V159).
 $o$rem AS(SELECT c."Row ID" id,c."Charge Date" charge_day,c."Principal Due"::numeric-coalesce(paid.p,0) p,$o$,
 $n$rem AS(SELECT c."Row ID" id,c."Charge Date" charge_day,c."Principal Due"::numeric-coalesce(paid.p,0) p,
   /* R210: a schedule charge (fd6:, cg8:, or a legacy AppSheet id: no ':' and not a UUID); a manual charge never moves the schedule */
   starts_with(c."Row ID",'fd6:') OR starts_with(c."Row ID",'cg8:') OR (position(':' IN c."Row ID")=0 AND c."Row ID"!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') AS schedule,$n$,'1',
 -- 2. The latest charge date over schedule charges only; the unpaid lines still cover every charge.
 $o$SELECT coalesce(sum(p+i+lt),0),coalesce(sum(p),0),max(charge_day),$o$,
 $n$SELECT coalesce(sum(p+i+lt),0),coalesce(sum(p),0),max(charge_day) FILTER(WHERE schedule),$n$,'1']);

-- Self-check.
DO $check$
DECLARE bad text; rule text:=$r$starts_with(c."Row ID",'fd6:') OR starts_with(c."Row ID",'cg8:') OR (position(':' IN c."Row ID")=0 AND c."Row ID"!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') AS schedule$r$;
 definition text:=pg_get_functiondef('public.loan_rollover_calculation_v1(text,date,numeric)'::regprocedure);
BEGIN
 SELECT string_agg(o.routine,', ') INTO bad FROM v160_routines o JOIN pg_proc p ON p.oid=o.routine::regprocedure
  WHERE pg_get_userbyid(p.proowner)<>o.owner OR p.prosecdef<>o.definer OR p.provolatile<>o.volatile OR p.proconfig IS DISTINCT FROM o.config
   OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM o.comment
   OR (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner)
    IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY (a.grantee::text||':'||a.privilege_type) COLLATE "C") FROM aclexplode(o.effective) a WHERE a.grantee<>p.proowner);
 IF bad IS NOT NULL OR (SELECT count(*) FROM v160_routines)<>1 THEN RAISE EXCEPTION 'V160 changed the owner, privileges, attributes or comment of %',coalesce(bad,'an unexpected routine set'); END IF;
 IF position('R210' IN definition)=0 OR position('max(charge_day) FILTER(WHERE schedule)' IN definition)=0 THEN RAISE EXCEPTION 'V160: loan_rollover_calculation_v1 not patched'; END IF;
 -- One rule for both quotes.
 IF position(rule IN definition)=0 OR position(rule IN pg_get_functiondef('public.loan_closing_quote_v1(text,date)'::regprocedure))=0 THEN RAISE EXCEPTION 'V160: the schedule rule differs from loan_closing_quote_v1'; END IF;
 IF (SELECT count(*) FROM v160_bodies)<>5 OR EXISTS(SELECT 1 FROM v160_bodies b JOIN pg_proc p ON p.oid=b.routine::regprocedure
   WHERE md5(pg_get_functiondef(p.oid))<>b.body OR coalesce(p.proacl::text,'')<>b.acl OR pg_get_userbyid(p.proowner)<>b.owner) THEN RAISE EXCEPTION 'V160 must not change the Loan Close, closing quote or rollover apply functions'; END IF;
END $check$;
