-- R190 (owner instruction of 28 November 2026): "Long Overdue" also needs the oldest unpaid past-due charge to be at least
-- 7 days past its date. A Collection borrower is Long Overdue when at least one Collection charge dated on or before the
-- reporting date d minus 7 is not fully paid AND d minus the borrower's last payment date is 8 or more days (V140, R137;
-- a borrower who never paid counts from the first charge date). Every other borrower with an unpaid Collection charge
-- dated before d stays Overdue. Why: the 8-day payment limit alone assumed daily payments, so a weekly loan turned Long
-- Overdue on its first late day (PROD: a charge 1 day late, 12 days since the last cash payment on a closed loan). The
-- rule matches the PWA Collection board (services/api/collection-read-contract.mjs, LONG_OVERDUE_CHARGE_DAYS = 7 and
-- LONG_OVERDUE_SINCE_PAYMENT_DAYS = 8). The payment rule of V140 (cash receipts only, per borrower across all loans) and
-- the first charge date (df10: rows ignored) are unchanged.
--
-- Object: olap_borrowers_analytics, replaced by a counted text replacement of its current pretty definition (the V140 and
-- V152 method): in cr's collection_long_overdue the unpaid-charge condition "Charge Date" < d becomes "Charge Date" <=
-- d - 7; the 8-day condition stays. collection_overdue and every other column are unchanged. Name, column list, types and
-- order unchanged; olap_portfolio_summary and the other dependants read the view unchanged and follow automatically
-- ("Borrowers with Overdue Payment" and "Borrowers with Long Overdue Payment" still partition the borrowers with an unpaid
-- past-due charge). CREATE OR REPLACE keeps owner, grants, options and comments, and the self-check proves it. No table,
-- column, function, trigger, grant or data change.
-- Rollback: a later migration restores the V140 text of collection_long_overdue ("Charge Date" < ctx.d) by the same method.

DO $preflight$
DECLARE problems text[]:='{}'; definition text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regclass('public.pwa_rebate_settlement_allocations') IS NULL THEN problems:=problems||'V156 needs V155'::text; END IF;
 definition:=pg_get_viewdef('public.olap_borrowers_analytics'::regclass,true);
 IF position('AS last_paid' IN definition)=0 THEN problems:=problems||'V156 needs V140 (olap_borrowers_analytics has no last payment)'::text; END IF;
 IF position('"Charge Date" <= (ctx.d - 7)' IN definition)>0 THEN problems:=problems||'V156: olap_borrowers_analytics is already patched'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper)
  AND NOT pg_has_role(current_user,(SELECT relowner FROM pg_class WHERE oid='public.olap_borrowers_analytics'::regclass),'USAGE') THEN
  problems:=problems||format('%s cannot replace olap_borrowers_analytics',current_user); END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V156 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot of the replaced view and its summary dependant: owner, ACL, options, comments and columns before.
CREATE TEMP TABLE v156_views ON COMMIT DROP AS
 SELECT c.oid AS relid,c.oid::regclass::text AS relation,pg_get_userbyid(c.relowner) AS owner,coalesce(c.relacl::text,'') AS acl,
  coalesce(c.reloptions::text,'') AS options,coalesce(obj_description(c.oid,'pg_class'),'') AS comment,
  (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod) ORDER BY a.attnum) FROM pg_attribute a
    WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  (SELECT coalesce(array_agg(coalesce(d.description,'') ORDER BY d.objsubid),'{}') FROM pg_description d
    WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) AS column_comments
 FROM pg_class c WHERE c.oid IN ('public.olap_borrowers_analytics'::regclass,'public.olap_portfolio_summary'::regclass);

-- Each old text must occur exactly once in the pretty definition (pg_get_viewdef(view,true)); it is replaced, then the view
-- is recreated with CREATE OR REPLACE VIEW.
CREATE FUNCTION pg_temp.v156_view(relation text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_viewdef(relation::regclass,true); k integer; o text;
BEGIN
 FOR k IN 1..array_length(edits,1)/2 LOOP
  o:=edits[2*k-1];
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>1 THEN RAISE EXCEPTION 'V156: unexpected % boundary %',relation,k; END IF;
  definition:=replace(definition,o,edits[2*k]);
 END LOOP;
 EXECUTE 'CREATE OR REPLACE VIEW '||relation||' AS '||definition;
END $patch$;

SELECT pg_temp.v156_view('public.olap_borrowers_analytics',ARRAY[
 -- R190: Long Overdue = an unpaid Collection charge 7 or more days past its date and 8 or more days since the last payment.
 -- The trailing "> 0 AND (max(ctx.d) - COALESCE(" makes the long overdue arm the one match (collection_overdue keeps < ctx.d).
 $o$c."Ref Collection Borrower" IS NOT NULL AND c."Charge Date" < ctx.d AND c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text) > 0 AND (max(ctx.d) - COALESCE($o$,
 $n$c."Ref Collection Borrower" IS NOT NULL AND c."Charge Date" <= (ctx.d - 7) AND c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text) > 0 AND (max(ctx.d) - COALESCE($n$]);

DO $selfcheck$
DECLARE bad text; definition text:=pg_get_viewdef('public.olap_borrowers_analytics'::regclass,true);
BEGIN
 IF position('c."Charge Date" <= (ctx.d - 7) AND c."Payment Status" IS DISTINCT FROM ''ชำระแล้ว''::text) > 0 AND (max(ctx.d) - COALESCE(' IN definition)=0
  OR position('c."Charge Date" < ctx.d AND c."Payment Status" IS DISTINCT FROM ''ชำระแล้ว''::text) > 0 AND (max(ctx.d) - COALESCE(' IN definition)>0
  OR position('c."Charge Date" < ctx.d AND c."Payment Status" IS DISTINCT FROM ''ชำระแล้ว''::text) AS collection_overdue' IN definition)=0
  OR position(')) >= 8 THEN 1::bigint' IN definition)=0
  OR position('AS last_paid' IN definition)=0 OR position('AS first_due' IN definition)=0 THEN
  RAISE EXCEPTION 'V156: olap_borrowers_analytics is not patched as intended'; END IF;
 -- Owner, privileges, options, comments and every column (name, type, order) unchanged on both views.
 SELECT string_agg(o.relation,', ') INTO bad FROM v156_views o JOIN pg_class c ON c.oid=o.relid
  WHERE pg_get_userbyid(c.relowner)<>o.owner OR coalesce(c.relacl::text,'')<>o.acl OR coalesce(c.reloptions::text,'')<>o.options
   OR coalesce(obj_description(c.oid,'pg_class'),'')<>o.comment
   OR (SELECT coalesce(array_agg(coalesce(d.description,'') ORDER BY d.objsubid),'{}') FROM pg_description d
       WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) IS DISTINCT FROM o.column_comments
   OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod) ORDER BY a.attnum) FROM pg_attribute a
       WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) IS DISTINCT FROM o.columns;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V156 changed the owner, privileges, options, comments or columns of %',bad; END IF;
 IF (SELECT count(*) FROM v156_views)<>2 THEN RAISE EXCEPTION 'V156: a replaced view is missing'; END IF;
 -- The dependants still read the view.
 PERFORM count(*) FROM public.olap_borrowers_analytics;
 PERFORM count(*) FROM public.olap_portfolio_summary;
 PERFORM count(*) FROM public.reporting_borrower_directory_v1;
END $selfcheck$;
