-- V172 closed-app icon badge (R228 B1; the owner's R228 instruction of 20 December 2026, "start R228. push all the way to
-- prod", for this function, its grant and the dispatcher, web-push and service-worker changes; the orchestrator's
-- specification, Byte's implementation). V171 is applied and stays.
-- The app icon badge shows the Review count while the app is open (R225 B10a). With the app closed, the service worker
-- sets it from a push. This migration adds the one read the dispatcher needs for that:
--  pwa_notify_badge_v1(delivery uuid, generation bigint) RETURNS integer: the Review count of the delivery's recipient
--  (pwa_notification_deliveries.recipient_partner_id) under the same lease fence as pwa_notify_content_v5
--  (delivery_id, lease_generation, state leased, lease not expired). NULL when the lease does not match or the recipient
--  is not a current reviewer ("AI Reviewer" and "IG Integration Enabled", the rule of pwa_review_items_v1 and of the
--  review.requested eligibility). Otherwise the open items minus those whose answer slot holds the recipient's own answer
--  still with the agent (waiting, or accepted and not yet closed), capped at 99: the PWA's todoCount and awaitingResult
--  (apps/pwa/src/review-items.ts) on the reviewer's read. Shared parity fixture: tests/fixtures/review-badge-cases.json.
--  Same shape as v5: the notify owner's SECURITY DEFINER with a pinned search_path, pwa_worker_guard_v1('dispatch'),
--  EXECUTE for mw_notify_dispatch_<env> only. The notify owner already reads pwa_review_items, Partners ("Row ID",
--  "AI Reviewer", "IG Integration Enabled") and owns the delivery table (V86, V88, V158): no grant on a table changes.
-- No table, column, row or other routine changes; nothing writes.
-- Preflight: V158 applied, the new function absent, the roles present; on Cloud SQL the runner needs the owner window
-- for mw_notify_owner_<env> (owner-authority-cli.mjs prepare, then restore), as V137 and V158.
-- Rollback: none needed; an older dispatcher never calls it and the dispatcher sends without a badge when it fails. A
-- later migration may drop it.

DO $preflight$
DECLARE problems text[]:='{}'; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; notify_owner text; r text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 notify_owner:='mw_notify_owner_'||suffix;
 IF to_regclass('public.pwa_review_items') IS NULL OR to_regprocedure('public.pwa_review_items_v1(jsonb,text)') IS NULL
   OR to_regprocedure('public.pwa_notify_content_v5(uuid,bigint)') IS NULL OR to_regprocedure('public.pwa_worker_guard_v1(text)') IS NULL THEN
  problems:=problems||'V172 needs V158'::text; END IF;
 IF to_regprocedure('public.pwa_notify_badge_v1(uuid,bigint)') IS NOT NULL THEN problems:=problems||'V172: a new object already exists'::text; END IF;
 FOREACH r IN ARRAY ARRAY[notify_owner,'mw_notify_dispatch_'||suffix] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN problems:=problems||format('V172 needs the role %s',r); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=notify_owner) AND to_regclass('public.pwa_review_items') IS NOT NULL THEN
  -- The function reads only what the notify owner can already read.
  IF NOT has_table_privilege(notify_owner,'public.pwa_review_items','SELECT')
    OR NOT has_column_privilege(notify_owner,'public."Partners"','Row ID','SELECT') OR NOT has_column_privilege(notify_owner,'public."Partners"','AI Reviewer','SELECT')
    OR NOT has_column_privilege(notify_owner,'public."Partners"','IG Integration Enabled','SELECT')
    OR NOT has_column_privilege(notify_owner,'public.pwa_notification_deliveries','recipient_partner_id','SELECT') THEN
   problems:=problems||format('V172: %s lacks the reads of V158 (pwa_review_items, Partners reviewer flags, deliveries)',notify_owner); END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  IF NOT has_schema_privilege(current_user,'public','CREATE') THEN problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=notify_owner) THEN
   -- ALTER FUNCTION ... OWNER runs as a member of the new owner that can SET ROLE to it; the owner needs CREATE on public.
   IF NOT pg_has_role(current_user,notify_owner,'SET') THEN
    problems:=problems||format('%s cannot SET ROLE %s (owner window required: owner-authority-cli.mjs prepare --owner %s)',current_user,notify_owner,notify_owner); END IF;
   IF NOT has_schema_privilege(notify_owner,'public','CREATE') THEN problems:=problems||format('%s lacks CREATE on schema public (grant temporarily)',notify_owner); END IF;
  END IF;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V172 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- The recipient's Review count for the badge (the PWA's todoCount), or NULL.
CREATE FUNCTION public.pwa_notify_badge_v1(delivery uuid,generation bigint) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE partner text;
BEGIN
 PERFORM public.pwa_worker_guard_v1('dispatch');
 -- The lease fence of pwa_notify_content_v5: no matching lease, no badge.
 SELECT d.recipient_partner_id INTO partner FROM public.pwa_notification_deliveries d
  WHERE d.delivery_id=$1 AND d.lease_generation=$2 AND d.state='leased' AND d.lease_expires_at>clock_timestamp();
 -- A current reviewer only (pwa_review_items_v1's rule); anyone else gets no badge.
 IF partner IS NULL OR NOT EXISTS(SELECT 1 FROM public."Partners" p WHERE p."Row ID"=partner AND p."AI Reviewer" IS TRUE AND p."IG Integration Enabled" IS TRUE) THEN
  RETURN NULL; END IF;
 -- todoCount: open items except mine-waiting (my answer in the slot, outcome none yet or accepted).
 RETURN (SELECT least(count(*),99)::integer FROM public.pwa_review_items t
  WHERE t.state='open'
   AND NOT coalesce(t.decision_actor=partner AND t.decision_request_id IS NOT NULL AND (t.decision_outcome IS NULL OR t.decision_outcome='accepted'),false));
END $$;

DO $acl$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; notify_owner text; dispatcher text; grantee text;
BEGIN
 notify_owner:='mw_notify_owner_'||suffix; dispatcher:='mw_notify_dispatch_'||suffix;
 REVOKE ALL ON FUNCTION public.pwa_notify_badge_v1(uuid,bigint) FROM PUBLIC;
 -- Every other grantee, including PROD's default-privilege grantee mw_integration_agent.
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
   WHERE p.oid='public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION public.pwa_notify_badge_v1(uuid,bigint) FROM %I',grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN REVOKE ALL ON FUNCTION public.pwa_notify_badge_v1(uuid,bigint) FROM mw_integration_agent; END IF;
 -- V99 pattern: grant and comment while the runner still owns it, then the owner change.
 COMMENT ON FUNCTION public.pwa_notify_badge_v1(uuid,bigint) IS 'mw-access:governance fixed notification boundary; explicit capability only';
 EXECUTE format('GRANT EXECUTE ON FUNCTION public.pwa_notify_badge_v1(uuid,bigint) TO %I',dispatcher);
 EXECUTE format('ALTER FUNCTION public.pwa_notify_badge_v1(uuid,bigint) OWNER TO %I',notify_owner);
END $acl$;

-- Self-check: the notify owner's pinned definer, its comment and exactly the dispatcher's EXECUTE.
DO $check$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; notify_owner text; dispatcher text;
BEGIN
 notify_owner:='mw_notify_owner_'||suffix; dispatcher:='mw_notify_dispatch_'||suffix;
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)=notify_owner AND proconfig=ARRAY['search_path=pg_catalog, public'] AND prorettype='integer'::regtype
   FROM pg_proc WHERE oid='public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure) THEN
  RAISE EXCEPTION 'V172: pwa_notify_badge_v1 security, owner, search_path or result differs from the design'; END IF;
 IF obj_description('public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure,'pg_proc') IS DISTINCT FROM 'mw-access:governance fixed notification boundary; explicit capability only' THEN
  RAISE EXCEPTION 'V172: pwa_notify_badge_v1 comment differs'; END IF;
 IF (SELECT array_agg(x.entry ORDER BY x.entry COLLATE "C") FROM (SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type AS entry
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure AND a.grantee<>p.proowner) x)
  IS DISTINCT FROM ARRAY[dispatcher||':EXECUTE'] THEN RAISE EXCEPTION 'V172: unexpected access to pwa_notify_badge_v1'; END IF;
END $check$;
