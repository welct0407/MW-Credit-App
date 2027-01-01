-- V177 (R252): the expense category "Balance Adjustment / ปรับยอดคงเหลือ", and the past expenses it is meant for.
--
--  1. pwa_apply_expense_v2 accepts the new category (the Node list is expenseCategories in expense-command.mjs). One counted
--     text replacement (V137 method); CREATE OR REPLACE keeps owner, ACL, security, volatility, configuration and comment.
--  2. Owner instruction of 1 January 2027: past expenses with a note like "Balance adjustment" move to it. Only a Manual
--     expense still in "Other / อื่น ๆ" whose whole note is "balance adjustment" (any case, outer spaces, plural, and the
--     spelling "adjustement") changes, and only its category. V19 recategorized the same way.
-- The self-check proves that no other column of these rows and no Cash Ledger row changed; any difference stops the migration.
-- No table, column, constraint, trigger, role or grant change. All triggers stay enabled.
-- Rollback: a later migration restores the V176 list and moves these rows back to "Other / อื่น ๆ".

DO $preflight$
DECLARE owner_name text; definition text:=pg_get_functiondef('public.pwa_apply_expense_v2(text)'::regprocedure);
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF position('R140 V145' IN definition)=0 THEN RAISE EXCEPTION 'V177 needs V145'; END IF;
 IF position('R252 V177' IN definition)>0 THEN RAISE EXCEPTION 'V177: the routine is already patched'; END IF;
 SELECT pg_get_userbyid(proowner) INTO owner_name FROM pg_proc WHERE oid='public.pwa_apply_expense_v2(text)'::regprocedure;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) AND NOT pg_has_role(current_user,owner_name,'USAGE') THEN
  RAISE EXCEPTION 'V177: % cannot replace a routine owned by % (owner window required)',current_user,owner_name; END IF;
END $preflight$;

CREATE TEMP TABLE v177_routine ON COMMIT DROP AS
 SELECT pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,p.prosecdef AS definer,
  p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM pg_proc p WHERE p.oid='public.pwa_apply_expense_v2(text)'::regprocedure;

DO $patch$
DECLARE definition text:=pg_get_functiondef('public.pwa_apply_expense_v2(text)'::regprocedure);
 o text:=$o$,'Referral Rebate / เงินคืนค่าแนะนำลูกค้า'];$o$;
 n text:=$n$,'Referral Rebate / เงินคืนค่าแนะนำลูกค้า','Balance Adjustment / ปรับยอดคงเหลือ' /* R252 V177 */];$n$;
BEGIN
 IF (length(definition)-length(replace(definition,o,'')))/length(o)<>1 THEN RAISE EXCEPTION 'V177: unexpected category list'; END IF;
 EXECUTE replace(definition,o,n);
END $patch$;

CREATE TEMP TABLE v177_expense ON COMMIT DROP AS
 SELECT e."Row ID" AS id,to_jsonb(e)-'Expense Category' AS rest,
  (SELECT jsonb_agg(to_jsonb(c) ORDER BY c."Row ID" COLLATE "C") FROM public."Cash Ledger" c WHERE c."Ref Business Expense"=e."Row ID") AS ledger
 FROM public."Business Expenses" e
 WHERE e."Source Type"='Manual' AND e."Expense Category"='Other / อื่น ๆ' AND e."Notes" ~* '^\s*balance\s+adjuste?ments?\s*$';

UPDATE public."Business Expenses" e SET "Expense Category"='Balance Adjustment / ปรับยอดคงเหลือ'
 FROM v177_expense v WHERE e."Row ID"=v.id;

DO $check$
DECLARE moved bigint; bad text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM v177_routine o JOIN pg_proc p ON p.oid='public.pwa_apply_expense_v2(text)'::regprocedure
  WHERE pg_get_userbyid(p.proowner)=o.owner AND p.prosecdef=o.definer AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config
   AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM o.comment
   AND coalesce(p.proacl,acldefault('f',p.proowner)) @> o.effective AND coalesce(p.proacl,acldefault('f',p.proowner)) <@ o.effective
   AND position('R252 V177' IN p.prosrc)>0) THEN RAISE EXCEPTION 'V177 changed the owner, privileges, attributes or comment, or the category is missing'; END IF;
 SELECT string_agg(v.id,', ') INTO bad FROM v177_expense v LEFT JOIN public."Business Expenses" e ON e."Row ID"=v.id
  WHERE e."Row ID" IS NULL OR e."Expense Category" IS DISTINCT FROM 'Balance Adjustment / ปรับยอดคงเหลือ' OR to_jsonb(e)-'Expense Category' IS DISTINCT FROM v.rest
   OR (SELECT jsonb_agg(to_jsonb(c) ORDER BY c."Row ID" COLLATE "C") FROM public."Cash Ledger" c WHERE c."Ref Business Expense"=v.id) IS DISTINCT FROM v.ledger;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V177: more than the category changed on %',bad; END IF;
 SELECT count(*) INTO moved FROM v177_expense;
 RAISE NOTICE 'V177: % past expense(s) moved to Balance Adjustment',moved;
END $check$;
