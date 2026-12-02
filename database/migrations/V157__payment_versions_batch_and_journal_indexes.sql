-- R198 (owner instruction of 2 December 2026: "I'm ok with larger db change. The goal is to minimize the sync time"):
-- the offline records walk spends most of its database time on payment details: per payment the provenance
-- (pwa_effective_payment_plan_v2), the row version (pwa_payment_version_v2) and the original outcome (the journal read of
-- services/business/payments.mjs). Why it was slow: the journal's receipt index pwa_operation_receipt_v2 lists four
-- operations where the readers ask for five or six, so each read fell back to pwa_operation_target_v2 and fetched every
-- loan.create, charge.create and loan.close row; no index covered the {rebate,offsetPaymentId} arm of the provenance; and
-- the version re-aggregated the borrower's loans, charges and repayments once per payment.
--
-- Objects, all new and additive (no table, column, trigger or existing function is touched; nothing is rewritten):
--  1. public.pwa_payment_versions_v1(text[]): the versions of many payments in one statement. The same expressions as
--     pwa_payment_version_v2 (V83), with the three per-borrower aggregates read once per borrower instead of once per
--     payment. Read-only, STABLE, invoker rights, pinned search_path. EXECUTE for mw_app_<env> only (PUBLIC and
--     mw_integration_agent explicitly revoked: PROD's default privileges would otherwise grant them; see V103).
--     The migration proves, for every row of "Payments", that it returns the version pwa_payment_version_v2 returns; any
--     difference raises and rolls the migration back. pwa_payment_version_v2 stays the version the commands check.
--  2. public.pwa_operation_payment_v1: an index on the journal's result_json->>'paymentId' for applied contract 2 rows,
--     whatever the operation (the receipt read of the provenance and of the original outcome).
--  3. public.pwa_operation_rebate_offset_receipt_v1: an index on result_json#>>'{rebate,offsetPaymentId}' for applied
--     loan.close rows (the rebate-offset arm of the provenance).
--     Both are plain, non-unique indexes (uniqueness stays with the existing indexes). CREATE INDEX without CONCURRENTLY:
--     the journal is small, the SHARE lock is short and the migration stays one transaction. They are created last.
-- Rollback: DROP INDEX public.pwa_operation_payment_v1, public.pwa_operation_rebate_offset_receipt_v1 and
-- DROP FUNCTION public.pwa_payment_versions_v1(text[]) in a later migration; the service falls back to
-- pwa_payment_version_v2 when the function is absent.

DO $preflight$
DECLARE problems text[]:='{}'; app text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'mw_app_prod' ELSE 'mw_app_dev' END;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF position('"Charge Date" <= (ctx.d - 7)' IN pg_get_viewdef('public.olap_borrowers_analytics'::regclass,true))=0 THEN problems:=problems||'V157 needs V156'::text; END IF;
 IF to_regrole(app) IS NULL THEN problems:=problems||format('role %s is missing',app); END IF;
 IF to_regprocedure('public.pwa_payment_version_v2(text)') IS NULL THEN problems:=problems||'pwa_payment_version_v2(text) is missing'::text; END IF;
 IF to_regprocedure('public.pwa_payment_versions_v1(text[])') IS NOT NULL THEN problems:=problems||'pwa_payment_versions_v1(text[]) already exists'::text; END IF;
 IF to_regclass('public.pwa_operation_payment_v1') IS NOT NULL THEN problems:=problems||'pwa_operation_payment_v1 already exists'::text; END IF;
 IF to_regclass('public.pwa_operation_rebate_offset_receipt_v1') IS NOT NULL THEN problems:=problems||'pwa_operation_rebate_offset_receipt_v1 already exists'::text; END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V157 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- 1. The batch version read. Each expression below is the one of pwa_payment_version_v2 (V83), unchanged: p is still the
-- "Payments" row, so 'source' is the same to_jsonb(p); 'allocations', 'cash' and 'revisionHead' are per payment as there;
-- 'loans', 'charges' and 'repayments' are the same aggregates over the payment's borrower, read once per borrower in the
-- same statement (one snapshot). A payment without a borrower has no history row and gets '[]', as the single read gives.
-- An unknown or NULL id gives no row; a repeated id gives one row.
CREATE FUNCTION public.pwa_payment_versions_v1(ids text[]) RETURNS TABLE(id text, version text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $versions$
 WITH wanted AS MATERIALIZED (SELECT DISTINCT u.id FROM unnest($1) u(id) WHERE u.id IS NOT NULL),
 history AS MATERIALIZED (SELECT b.borrower,
   coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l."Row ID" COLLATE "C") FROM public."Loans" l WHERE l."Ref Borrowers"=b.borrower),'[]') AS loans,
   coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c."Row ID" COLLATE "C") FROM public."Charges" c JOIN public."Loans" l ON l."Row ID"=c."Ref Loans" WHERE l."Ref Borrowers"=b.borrower),'[]') AS charges,
   coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."Row ID" COLLATE "C") FROM public."Repayments" r JOIN public."Loans" l ON l."Row ID"=r."Ref Loans" WHERE l."Ref Borrowers"=b.borrower),'[]') AS repayments
  FROM (SELECT DISTINCT p."Ref Borrower" AS borrower FROM public."Payments" p JOIN wanted w ON w.id=p."Row ID" WHERE p."Ref Borrower" IS NOT NULL) b)
 SELECT p."Row ID",encode(sha256(convert_to(jsonb_build_object(
  'source',to_jsonb(p),
  'loans',coalesce(h.loans,'[]'),
  'charges',coalesce(h.charges,'[]'),
  'repayments',coalesce(h.repayments,'[]'),
  'allocations',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a."Row ID" COLLATE "C") FROM public."Payment Allocations" a WHERE a."Ref Payment"=p."Row ID"),'[]'),
  'cash',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c."Row ID" COLLATE "C") FROM public."Cash Ledger" c WHERE c."Ref Payment"=p."Row ID"),'[]'),
  'revisionHead',(SELECT j.request_id FROM public.pwa_payment_commands j WHERE j.contract_version=2 AND j.outcome='applied' AND j.canonical_json::jsonb#>>'{command,operation}'='payment.correct' AND j.canonical_json::jsonb#>>'{command,targetId}'=p."Row ID" AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_commands successor WHERE successor.contract_version=2 AND successor.outcome='applied' AND successor.canonical_json::jsonb#>>'{command,operation}'='payment.correct' AND successor.canonical_json::jsonb#>>'{command,targetId}'=p."Row ID" AND successor.canonical_json::jsonb#>>'{command,predecessorRequestId}'=j.request_id::text))
 )::text,'UTF8')),'hex')
 FROM wanted w JOIN public."Payments" p ON p."Row ID"=w.id LEFT JOIN history h ON h.borrower=p."Ref Borrower";
$versions$;
COMMENT ON FUNCTION public.pwa_payment_versions_v1(text[]) IS 'R198: the row versions of the named payments in one statement: for each id that is a payment, the value pwa_payment_version_v2(id) returns (same expressions; the borrower''s loans, charges and repayments are aggregated once per borrower). No row for an unknown or NULL id, one row for a repeated id. Read-only, STABLE, invoker rights, pinned search_path. Used by the offline dataset read (services/business/offline-dataset-chunks.mjs); the commands keep checking pwa_payment_version_v2.';

DO $grants$
DECLARE app text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'mw_app_prod' ELSE 'mw_app_dev' END; grantee text; fn regprocedure:='public.pwa_payment_versions_v1(text[])'::regprocedure;
BEGIN
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn); END IF;
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,app);
END $grants$;

-- Self-check of the function: catalog properties, the exact ACL, and equality with pwa_payment_version_v2 for every payment.
DO $selfcheck$
DECLARE app text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'mw_app_prod' ELSE 'mw_app_dev' END; got text[]; fn regprocedure:='public.pwa_payment_versions_v1(text[])'::regprocedure;
 total bigint; returned bigint; distinct_ids bigint; different bigint;
BEGIN
 IF (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid=fn)<>current_user THEN RAISE EXCEPTION 'V157: % must be owned by the migration runner',fn; END IF;
 IF (SELECT p.prosecdef OR p.provolatile<>'s' OR p.proretset IS NOT TRUE OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public'] OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='sql') FROM pg_proc p WHERE p.oid=fn) THEN
  RAISE EXCEPTION 'V157: % must be a stable invoker-rights SQL function with a pinned search_path',fn; END IF;
 SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
 IF got IS DISTINCT FROM ARRAY[app||':EXECUTE'] THEN RAISE EXCEPTION 'V157: grants of % are %',fn,got; END IF;
 -- Equality: one row per payment, each with the version the single function returns (NULL never equals: IS DISTINCT FROM).
 SELECT count(*) INTO total FROM public."Payments";
 SELECT count(*),count(DISTINCT v.id),count(*) FILTER (WHERE v.version IS NULL OR v.version IS DISTINCT FROM public.pwa_payment_version_v2(v.id))
  INTO returned,distinct_ids,different FROM public.pwa_payment_versions_v1(ARRAY(SELECT p."Row ID" FROM public."Payments" p)) v;
 IF returned<>total OR distinct_ids<>total OR different<>0 THEN
  RAISE EXCEPTION 'V157: pwa_payment_versions_v1 differs from pwa_payment_version_v2 (payments %, rows %, distinct ids %, different versions %)',total,returned,distinct_ids,different; END IF;
 IF (SELECT count(*) FROM public.pwa_payment_versions_v1(ARRAY[NULL,'v157-no-such-payment']::text[]))<>0 OR (SELECT count(*) FROM public.pwa_payment_versions_v1('{}'::text[]))<>0 OR (SELECT count(*) FROM public.pwa_payment_versions_v1(NULL))<>0 THEN
  RAISE EXCEPTION 'V157: an unknown, NULL or missing id must give no row'; END IF;
 RAISE NOTICE 'V157: pwa_payment_versions_v1 equals pwa_payment_version_v2 for all % payments',total;
END $selfcheck$;

-- 2 and 3. The journal indexes, last (a short SHARE lock on pwa_payment_commands; no CONCURRENTLY inside the transaction).
CREATE INDEX pwa_operation_payment_v1 ON public.pwa_payment_commands((result_json->>'paymentId'))
 WHERE contract_version=2 AND outcome='applied';
COMMENT ON INDEX public.pwa_operation_payment_v1 IS 'R198: the applied contract 2 journal row(s) that name a payment in result_json.paymentId, whatever the operation (the receipt lookup of pwa_effective_payment_plan_v2 and of the payment record''s original outcome, which name more operations than pwa_operation_receipt_v2 lists). Not unique: uniqueness stays with pwa_operation_receipt_v2.';
CREATE INDEX pwa_operation_rebate_offset_receipt_v1 ON public.pwa_payment_commands((result_json#>>'{rebate,offsetPaymentId}'))
 WHERE contract_version=2 AND outcome='applied' AND canonical_json::jsonb#>>'{command,operation}'='loan.close';
COMMENT ON INDEX public.pwa_operation_rebate_offset_receipt_v1 IS 'R198: the applied loan.close journal row whose referral rebate was offset by a payment (result_json.rebate.offsetPaymentId), for the rebate-offset arm of pwa_effective_payment_plan_v2. Not unique.';

DO $indexcheck$
DECLARE definition text;
BEGIN
 IF (SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE i.indrelid='public.pwa_payment_commands'::regclass AND c.relname IN ('pwa_operation_payment_v1','pwa_operation_rebate_offset_receipt_v1')
   AND i.indisvalid AND i.indisready AND NOT i.indisunique AND pg_get_userbyid(c.relowner)=(SELECT pg_get_userbyid(t.relowner) FROM pg_class t WHERE t.oid='public.pwa_payment_commands'::regclass))<>2 THEN
  RAISE EXCEPTION 'V157: the two journal indexes must be valid, non-unique and owned by the table owner'; END IF;
 definition:=pg_get_indexdef('public.pwa_operation_payment_v1'::regclass);
 IF position('((result_json ->> ''paymentId''::text))' IN definition)=0 OR position('WHERE ((contract_version = 2) AND (outcome = ''applied''::text))' IN definition)=0 THEN
  RAISE EXCEPTION 'V157: pwa_operation_payment_v1 is %',definition; END IF;
 definition:=pg_get_indexdef('public.pwa_operation_rebate_offset_receipt_v1'::regclass);
 IF position('((result_json #>> ''{rebate,offsetPaymentId}''::text[]))' IN definition)=0 OR position('''loan.close''::text' IN definition)=0 OR position('(contract_version = 2)' IN definition)=0 OR position('(outcome = ''applied''::text)' IN definition)=0 THEN
  RAISE EXCEPTION 'V157: pwa_operation_rebate_offset_receipt_v1 is %',definition; END IF;
END $indexcheck$;

ANALYZE public.pwa_payment_commands;
