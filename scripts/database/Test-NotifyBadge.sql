-- V172 (R228 B1): pwa_notify_badge_v1, the closed-app icon badge, under the real roles at the migration head in a disposable
-- loopback cluster. One rolled-back transaction with synthetic rows. The cases are the shared fixture
-- tests/fixtures/review-badge-cases.json, embedded below as it is (tests/unit/review-badge-parity.test.mjs compares the two
-- and checks the same cases against the PWA's todoCount).
-- Covers: the migration's ACL (EXECUTE for mw_notify_dispatch_dev only, the notify owner's pinned definer); every fixture
-- case as the dispatch capability (a non-reviewer and a reviewer without Instagram get NULL; a reviewer's own waiting or
-- accepted answer is excluded and counted for the other reviewer; a refused answer counts again; closed items excluded;
-- the cap of 99); the lease fence (wrong generation, a pending delivery, an expired lease: NULL); refusals (the app role
-- and the API capability 42501, postgres itself access_denied by the worker guard); nothing written.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal') OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
  RAISE EXCEPTION 'Disposable loopback database required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure AND prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev'
   AND proconfig=ARRAY['search_path=pg_catalog, public'] AND prorettype='integer'::regtype) THEN RAISE EXCEPTION 'Badge RPC ownership/security drift'; END IF;
 IF NOT has_function_privilege('mw_notify_dispatch_dev','public.pwa_notify_badge_v1(uuid,bigint)','EXECUTE')
  OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='public.pwa_notify_badge_v1(uuid,bigint)'::regprocedure AND a.grantee<>p.proowner AND a.grantee<>'mw_notify_dispatch_dev'::regrole) THEN
  RAISE EXCEPTION 'Badge RPC ACL differs: EXECUTE for mw_notify_dispatch_dev only'; END IF;
 IF has_function_privilege('mw_app_dev','public.pwa_notify_badge_v1(uuid,bigint)','EXECUTE') OR has_function_privilege('mw_notify_api_dev','public.pwa_notify_badge_v1(uuid,bigint)','EXECUTE') THEN
  RAISE EXCEPTION 'Badge RPC reachable by the app or the API capability'; END IF;
END $$;

-- The shared fixture, as it is in tests/fixtures/review-badge-cases.json.
CREATE TEMP TABLE rb_fixture ON COMMIT DROP AS SELECT $fixture${
  "about": "R228 B1: one shared fixture for the closed-app badge. tests/unit/review-badge-parity.test.mjs checks each case against todoCount (apps/pwa/src/review-items.ts) on the reviewer read's decision shape; scripts/database/Test-NotifyBadge.sql embeds this same JSON (the unit test compares the two) and checks pwa_notify_badge_v1 (V172). An item is a pwa_review_items row: state, the slot's actor (null = free slot) and outcome (null = still with the agent). count repeats the item. expected: the badge per partner, null when no badge.",
  "partners": [
    {"id": "RB-A", "aiReviewer": true, "igEnabled": true},
    {"id": "RB-B", "aiReviewer": true, "igEnabled": true},
    {"id": "RB-N", "aiReviewer": false, "igEnabled": true},
    {"id": "RB-I", "aiReviewer": true, "igEnabled": false}
  ],
  "cases": [
    {
      "name": "three open, one my waiting answer, closed excluded",
      "items": [
        {"state": "open", "actor": null, "outcome": null},
        {"state": "open", "actor": "RB-A", "outcome": null},
        {"state": "open", "actor": null, "outcome": null},
        {"state": "closed", "actor": "RB-A", "outcome": null},
        {"state": "closed", "actor": null, "outcome": null},
        {"state": "closed", "actor": "RB-B", "outcome": "accepted"}
      ],
      "expected": {"RB-A": 2, "RB-B": 3, "RB-N": null, "RB-I": null}
    },
    {
      "name": "slot states: accepted counts as waiting, refused counts again",
      "items": [
        {"state": "open", "actor": "RB-A", "outcome": "accepted"},
        {"state": "open", "actor": "RB-A", "outcome": "refused:STALE_REQUEST"},
        {"state": "open", "actor": "RB-B", "outcome": null},
        {"state": "open", "actor": "RB-B", "outcome": "accepted"},
        {"state": "open", "actor": "RB-B", "outcome": "refused:ANSWERED_ELSEWHERE"},
        {"state": "open", "actor": null, "outcome": null, "kind": "hold"}
      ],
      "expected": {"RB-A": 5, "RB-B": 4, "RB-N": null, "RB-I": null}
    },
    {
      "name": "nothing open",
      "items": [
        {"state": "closed", "actor": "RB-A", "outcome": "accepted"}
      ],
      "expected": {"RB-A": 0, "RB-B": 0, "RB-N": null, "RB-I": null}
    },
    {
      "name": "capped at 99",
      "items": [
        {"state": "open", "actor": null, "outcome": null, "count": 101},
        {"state": "open", "actor": "RB-A", "outcome": null, "count": 3}
      ],
      "expected": {"RB-A": 99, "RB-B": 99, "RB-N": null, "RB-I": null}
    }
  ]
}$fixture$::jsonb AS doc;
INSERT INTO "Partners"("Row ID","Partner Role","Partner Name","Login Email","AI Reviewer","IG Integration Enabled")
 SELECT p->>'id','B','Synthetic '||(p->>'id'),lower(p->>'id')||'@example.invalid',(p->>'aiReviewer')::boolean,(p->>'igEnabled')::boolean
 FROM rb_fixture f CROSS JOIN LATERAL jsonb_array_elements(f.doc->'partners') p;
-- One leased delivery (generation 3) per partner; for RB-A also a pending one and one with an expired lease.
CREATE TEMP TABLE rb_delivery(name text PRIMARY KEY,partner text,delivery uuid) ON COMMIT DROP;
GRANT SELECT ON rb_delivery TO PUBLIC;
DO $$
DECLARE c record; e uuid; s uuid; d uuid;
BEGIN
 FOR c IN SELECT p->>'id' AS name,p->>'id' AS partner,'leased' AS state,clock_timestamp()+interval '60 seconds' AS expires FROM rb_fixture f CROSS JOIN LATERAL jsonb_array_elements(f.doc->'partners') p
   UNION ALL SELECT 'RB-A-pending','RB-A','pending',NULL UNION ALL SELECT 'RB-A-expired','RB-A','leased',clock_timestamp()-interval '1 second' LOOP
  INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version)
  VALUES('RB-'||c.name,'loan.created','loan','RB-L','v1') RETURNING event_id INTO e;
  INSERT INTO public.pwa_push_subscriptions(issuer,subject,partner_id,endpoint_hash,endpoint,p256dh,auth)
  VALUES('https://securetoken.google.com/clever-oasis-508610-n7','rb-'||c.name,c.partner,encode(sha256(convert_to('rb-'||c.name,'UTF8')),'hex'),'https://fcm.googleapis.com/fcm/send/rb-'||c.name,'synthetic','synthetic') RETURNING subscription_id INTO s;
  INSERT INTO public.pwa_notification_deliveries(event_id,channel,destination_key,recipient_partner_id,subscription_id,subscription_version,state,lease_generation,lease_expires_at)
  VALUES(e,'web-push',encode(sha256(convert_to('rb-'||c.name,'UTF8')),'hex'),c.partner,s,1,c.state,CASE WHEN c.state='leased' THEN 3 ELSE 0 END,c.expires) RETURNING delivery_id INTO d;
  INSERT INTO rb_delivery VALUES(c.name,c.partner,d);
 END LOOP;
END $$;
CREATE TEMP TABLE rb_before ON COMMIT DROP AS SELECT d.*::text AS row FROM public.pwa_notification_deliveries d JOIN rb_delivery r ON r.delivery=d.delivery_id;
-- Loads one fixture case into an otherwise empty pwa_review_items (rolled back with the rest).
CREATE FUNCTION pg_temp.rb_load(case_no integer) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE i jsonb; k integer; n integer:=0; at timestamptz:=clock_timestamp()-interval '1 hour';
BEGIN
 DELETE FROM public.pwa_review_items;
 FOR i IN SELECT x FROM rb_fixture f CROSS JOIN LATERAL jsonb_array_elements(f.doc->'cases'->case_no->'items') x LOOP
  FOR k IN 1..coalesce((i->>'count')::integer,1) LOOP
   n:=n+1;
   INSERT INTO public.pwa_review_items(id,kind,state,created_at,expires_at,closed_at,payload,payload_sha256,decision_request_id,decision_code,decision_actor,decision_requested_at,decision_outcome,decision_completed_at)
   VALUES(encode(sha256(convert_to('rb-'||case_no||'-'||n,'UTF8')),'hex'),coalesce(i->>'kind','approve'),i->>'state',at,CASE WHEN i->>'kind'='hold' THEN NULL ELSE at+interval '24 hours' END,
    CASE WHEN i->>'state'='closed' THEN at+interval '30 minutes' END,'{}'::jsonb,repeat('0',64),
    CASE WHEN i->>'actor' IS NOT NULL THEN gen_random_uuid() END,CASE WHEN i->>'actor' IS NOT NULL THEN 'yes' END,i->>'actor',CASE WHEN i->>'actor' IS NOT NULL THEN at+interval '5 minutes' END,
    i->>'outcome',CASE WHEN i->>'outcome' IS NOT NULL THEN at+interval '10 minutes' END);
  END LOOP;
 END LOOP;
END $f$;
CREATE TEMP TABLE rb_got(case_no integer,partner text,badge integer,PRIMARY KEY(case_no,partner)) ON COMMIT DROP;
GRANT SELECT,INSERT ON rb_got TO PUBLIC;
CREATE ROLE v172_badge_dispatch LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_notify_dispatch_dev TO v172_badge_dispatch WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE ROLE v172_badge_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_app_dev TO v172_badge_app WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE ROLE v172_badge_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_notify_api_dev TO v172_badge_api WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT USAGE ON SCHEMA public TO v172_badge_dispatch,v172_badge_app,v172_badge_api;

-- A. Every fixture case as the dispatch capability, one leased delivery per partner.
SELECT pg_temp.rb_load(0);
SET SESSION AUTHORIZATION v172_badge_dispatch;
INSERT INTO rb_got SELECT 0,d.partner,public.pwa_notify_badge_v1(d.delivery,3) FROM rb_delivery d WHERE d.name=d.partner;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.rb_load(1);
SET SESSION AUTHORIZATION v172_badge_dispatch;
INSERT INTO rb_got SELECT 1,d.partner,public.pwa_notify_badge_v1(d.delivery,3) FROM rb_delivery d WHERE d.name=d.partner;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.rb_load(2);
SET SESSION AUTHORIZATION v172_badge_dispatch;
INSERT INTO rb_got SELECT 2,d.partner,public.pwa_notify_badge_v1(d.delivery,3) FROM rb_delivery d WHERE d.name=d.partner;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.rb_load(3);
SET SESSION AUTHORIZATION v172_badge_dispatch;
INSERT INTO rb_got SELECT 3,d.partner,public.pwa_notify_badge_v1(d.delivery,3) FROM rb_delivery d WHERE d.name=d.partner;
RESET SESSION AUTHORIZATION;
DO $$
DECLARE bad text;
BEGIN
 IF (SELECT jsonb_array_length(doc->'cases') FROM rb_fixture)<>4 THEN RAISE EXCEPTION 'Test-NotifyBadge.sql runs four cases; the fixture has %',(SELECT jsonb_array_length(doc->'cases') FROM rb_fixture); END IF;
 SELECT string_agg(format('%s %s: expected %s, got %s',c.ord-1,e.key,e.value,g.badge),'; ') INTO bad
 FROM rb_fixture f CROSS JOIN LATERAL jsonb_array_elements(f.doc->'cases') WITH ORDINALITY c(doc,ord) CROSS JOIN LATERAL jsonb_each(c.doc->'expected') e
 LEFT JOIN rb_got g ON g.case_no=c.ord-1 AND g.partner=e.key
 WHERE g.partner IS NULL OR g.badge IS DISTINCT FROM (CASE WHEN jsonb_typeof(e.value)='null' THEN NULL ELSE e.value::text::integer END);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Badge differs from the shared fixture: %',bad; END IF;
 IF (SELECT count(*) FROM rb_got)<>16 THEN RAISE EXCEPTION 'Badge cases incomplete'; END IF;
END $$;

-- B. The lease fence (case 0 loaded: RB-A has 2 on a matching lease) and the read-only result.
SELECT pg_temp.rb_load(0);
SET SESSION AUTHORIZATION v172_badge_dispatch;
DO $$ BEGIN
 IF public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),3) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'matching lease must answer 2'; END IF;
 IF public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),4) IS NOT NULL
  OR public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),2) IS NOT NULL THEN RAISE EXCEPTION 'wrong lease generation answered'; END IF;
 IF public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A-pending'),0) IS NOT NULL THEN RAISE EXCEPTION 'pending delivery answered'; END IF;
 IF public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A-expired'),3) IS NOT NULL THEN RAISE EXCEPTION 'expired lease answered'; END IF;
 IF public.pwa_notify_badge_v1(gen_random_uuid(),3) IS NOT NULL OR public.pwa_notify_badge_v1(NULL,NULL) IS NOT NULL THEN RAISE EXCEPTION 'unknown delivery answered'; END IF;
END $$;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
 IF EXISTS(SELECT row FROM rb_before EXCEPT SELECT d.*::text FROM public.pwa_notification_deliveries d JOIN rb_delivery r ON r.delivery=d.delivery_id) THEN
  RAISE EXCEPTION 'the badge read changed a delivery'; END IF;
END $$;

-- C. Refusals: the app role and the API capability have no EXECUTE (42501); postgres itself fails the worker guard.
SET SESSION AUTHORIZATION v172_badge_app;
DO $$ BEGIN
 PERFORM public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),3); RAISE EXCEPTION 'app role executed the badge RPC';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION v172_badge_api;
DO $$ BEGIN
 PERFORM public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),3); RAISE EXCEPTION 'API capability executed the badge RPC';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
 PERFORM public.pwa_notify_badge_v1((SELECT delivery FROM rb_delivery WHERE name='RB-A'),3); RAISE EXCEPTION 'postgres passed the worker guard';
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'access_denied' THEN RAISE; END IF; END $$;
SELECT 'Notification badge regression passed' AS result;
ROLLBACK;
