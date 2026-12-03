-- R202 Review page (owner decision and authorization of 3 December 2026 for the table public.pwa_review_items, its
-- functions and grants, and the widened notification checks; Archie's design, orchestrator-accepted). V157 is applied
-- and stays.
-- The integration agent projects each open review request and held slip to the command service after a receipt cycle
-- (POST /internal/agent/review-items); a reviewer reads them in the PWA (GET /api/review-items) and answers
-- (POST /api/review-items/{id}/decision); the agent pulls the waiting answers (GET /internal/agent/review-decisions),
-- applies each through its own decision core and reports the outcome (POST /internal/agent/review-decisions). The agent
-- journal stays the record: this table is a projection with one answer slot per item, nothing financial reads it, and it
-- is not part of the offline dataset (no change-log trigger).
-- Objects:
--  1. Table pwa_review_items (owner: the migration runner, postgres): the projected item (payload is display data; SQL
--     and the service interpret only answerable, codes, designationOpen, image, notice, decided and result), the agent's
--     change detector payload_sha256, and the answer slot (decision_*). No foreign key: a Partner or Borrower change is
--     never blocked by a projection.
--  2. pwa_put_review_items_v1(canonical_json text): the agent's idempotent upsert. A closed item is never reopened,
--     created_at never changes, closed_at keeps its first value. The `closed` list closes open items the agent no longer
--     composes. A newly inserted open item with notify=true gets one review.requested event. Closed rows older than 30
--     days are deleted. Result {stored, unchanged, ignored, closed, notified}.
--  3. pwa_review_items_v1(actor jsonb, item_id text DEFAULT NULL): the reviewer's read; open items, then items closed in
--     the last 7 days; never the image locator.
--  4. pwa_request_review_decision_v1(actor jsonb, canonical_json text): takes the item's answer slot under the row lock
--     (first answer wins between app users); the same requestId again returns the stored status.
--  5. pwa_waiting_review_decisions_v1(): the agent's read of the waiting answers and of the items the table knows.
--  6. pwa_complete_review_decision_v1(canonical_json text): the agent's outcome for one answer. A refused answer frees
--     the slot while the item stays open; the item's state changes only through the put.
--     2 to 6 run with the caller's rights (owner postgres, pinned search_path); EXECUTE for mw_app_<env> only. The
--     reviewer check of 3 and 4 is the V150 actor mapping plus "AI Reviewer" and "IG Integration Enabled" (42501).
--  7. pwa_notification_events accepts event_type 'review.requested' and source_kind 'review' (both CHECK constraints
--     widened under their names). pwa_notify_review_requested_v1(item_id text): the put's one write into the
--     notification boundary, owned by mw_notify_owner_<env>, SECURITY DEFINER, EXECUTE for mw_app_<env> only; one event
--     per item (dedupe key review.requested:<id>), no actor.
--  8. pwa_notify_eligible_v1: a review request goes to every current reviewer's subscriptions while the item is open,
--     not expired and the event is younger than 24 hours; every other event type keeps its expression.
--     pwa_notify_content_v5 and pwa_notify_history_content_v2: a review branch (found = the item exists; the composed
--     notice of the recipient's language in the name slot; amount and rebate columns null). All three are replaced in
--     place by an exact-count text replace of the current definition, so owner, ACL and comment are kept.
--  9. Grants: mw_app_<env> gets SELECT, INSERT, UPDATE, DELETE on the table and EXECUTE on the six routines. The notify
--     owner gets SELECT on the table and on Partners ("AI Reviewer", "IG Integration Enabled"). PUBLIC and every other
--     grantee, including PROD's default-privilege grantee mw_integration_agent, are revoked (the agent reaches the table
--     only through the command service).
-- Preflight: on Cloud SQL the runner needs the owner window for mw_notify_owner_<env> (owner-authority-cli.mjs prepare,
-- then restore), as V105 and V137.
-- Rollback: the command service switch REVIEW_APP_ENABLED and the agent switch review_app_enabled; the table can stay.

DO $preflight$
DECLARE problems text[]:='{}'; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; notify_owner text; fn text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 notify_owner:='mw_notify_owner_'||suffix;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_app_'||suffix) THEN problems:=problems||format('V158 needs the role mw_app_%s',suffix); END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=notify_owner AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls) THEN
  problems:=problems||format('role %s is missing or unsafe',notify_owner);
 ELSE
  IF to_regclass('public.pwa_notification_events') IS NULL THEN problems:=problems||'pwa_notification_events (V86) is missing'::text;
  ELSE
   IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_notification_events'::regclass)<>notify_owner THEN
    problems:=problems||format('pwa_notification_events is not owned by %s',notify_owner); END IF;
   IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND contype='c' AND conname='pwa_notification_events_event_type_check'
        AND pg_get_constraintdef(oid) LIKE '%chat.reply%' AND pg_get_constraintdef(oid) NOT LIKE '%review.requested%')<>1
    OR (SELECT count(*) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND contype='c' AND conname='pwa_notification_events_source_kind_check'
        AND pg_get_constraintdef(oid) LIKE '%chat%' AND pg_get_constraintdef(oid) NOT LIKE '%review%')<>1
    OR (SELECT count(*) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND contype='c' AND pg_get_constraintdef(oid) ~ '(event_type|source_kind)' AND pg_get_constraintdef(oid) !~ 'length')<>2 THEN
    problems:=problems||'pwa_notification_events must carry exactly the V105 event_type and source_kind checks'::text; END IF;
  END IF;
  FOREACH fn IN ARRAY ARRAY['public.pwa_notify_eligible_v1(uuid,uuid)','public.pwa_notify_content_v5(uuid,bigint)','public.pwa_notify_history_content_v2(jsonb,uuid[])'] LOOP
   IF to_regprocedure(fn) IS NULL THEN problems:=problems||format('%s is missing',fn);
   ELSIF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure(fn))<>notify_owner THEN problems:=problems||format('%s must be owned by %s',fn,notify_owner); END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
   -- ALTER FUNCTION ... OWNER and CREATE OR REPLACE run as an inheriting member or under SET ROLE; both need CREATE on public for the owner.
   IF NOT pg_has_role(current_user,notify_owner,'SET') THEN
    problems:=problems||format('%s cannot SET ROLE %s (owner window required: owner-authority-cli.mjs prepare --owner %s)',current_user,notify_owner,notify_owner); END IF;
   IF NOT has_schema_privilege(notify_owner,'public','CREATE') THEN problems:=problems||format('%s lacks CREATE on schema public (grant temporarily)',notify_owner); END IF;
  END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='AI Reviewer' AND NOT attisdropped)
  OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='IG Integration Enabled' AND NOT attisdropped)
  OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Borrowers"'::regclass AND attname='AI Collection Enabled' AND NOT attisdropped) THEN
  problems:=problems||'V158 needs Partners "AI Reviewer" and "IG Integration Enabled" and Borrowers "AI Collection Enabled"'::text; END IF;
 IF to_regclass('public.pwa_review_items') IS NOT NULL
   OR to_regprocedure('public.pwa_put_review_items_v1(text)') IS NOT NULL OR to_regprocedure('public.pwa_review_items_v1(jsonb,text)') IS NOT NULL
   OR to_regprocedure('public.pwa_request_review_decision_v1(jsonb,text)') IS NOT NULL OR to_regprocedure('public.pwa_waiting_review_decisions_v1()') IS NOT NULL
   OR to_regprocedure('public.pwa_complete_review_decision_v1(text)') IS NOT NULL OR to_regprocedure('public.pwa_notify_review_requested_v1(text)') IS NOT NULL THEN
  problems:=problems||'V158: a new object already exists'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) AND NOT has_schema_privilege(current_user,'public','CREATE') THEN
  problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V158 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- 1. The table: one projected review item with its answer slot.
CREATE TABLE public.pwa_review_items (
 id text PRIMARY KEY CHECK (id ~ '^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$'),
 kind text NOT NULL CHECK (kind IN ('approve','options','close','manual','hold')),
 state text NOT NULL CHECK (state IN ('open','closed')),
 created_at timestamptz NOT NULL,
 expires_at timestamptz,
 closed_at timestamptz,
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=32768),
 payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision_request_id uuid UNIQUE,
 decision_code text CHECK (length(decision_code) BETWEEN 1 AND 16),
 decision_borrower_id text CHECK (length(decision_borrower_id) BETWEEN 1 AND 256),
 decision_actor text CHECK (length(decision_actor) BETWEEN 1 AND 256),
 decision_requested_at timestamptz,
 decision_outcome text CHECK (decision_outcome ~ '^(?:accepted|refused:[A-Z][A-Z0-9_]{1,63})$'),
 decision_completed_at timestamptz,
 CONSTRAINT pwa_review_items_closed CHECK ((state='closed')=(closed_at IS NOT NULL)),
 CONSTRAINT pwa_review_items_slot CHECK (num_nonnulls(decision_request_id,decision_code,decision_actor,decision_requested_at) IN (0,4)),
 CONSTRAINT pwa_review_items_slot_borrower CHECK (decision_borrower_id IS NULL OR decision_request_id IS NOT NULL),
 CONSTRAINT pwa_review_items_completed CHECK ((decision_outcome IS NULL)=(decision_completed_at IS NULL)),
 CONSTRAINT pwa_review_items_outcome_slot CHECK (decision_outcome IS NULL OR decision_request_id IS NOT NULL)
);
COMMENT ON TABLE public.pwa_review_items IS 'R202: the integration agent''s projection of each open review request and held slip, with one answer slot per item for the Review page. Written only by pwa_put_review_items_v1, pwa_request_review_decision_v1 and pwa_complete_review_decision_v1. The agent journal is the record; nothing financial reads it; not in the offline dataset.';
COMMENT ON COLUMN public.pwa_review_items.id IS 'R202: the agent''s review ID (64 hex) or the hold key receipt-held:<64 hex>:<16 hex>.';
COMMENT ON COLUMN public.pwa_review_items.kind IS 'R202: approve, options, close, manual or hold (a held slip).';
COMMENT ON COLUMN public.pwa_review_items.state IS 'R202: open or closed; set by the agent''s put only, and a closed item is never reopened.';
COMMENT ON COLUMN public.pwa_review_items.created_at IS 'R202: the agent''s creation time of the request or hold; never updated.';
COMMENT ON COLUMN public.pwa_review_items.expires_at IS 'R202: when the request expires (the agent''s 24 hours); null for a hold.';
COMMENT ON COLUMN public.pwa_review_items.closed_at IS 'R202: when the item closed; set once, null while open. Reads show closed items for 7 days; the put deletes them after 30.';
COMMENT ON COLUMN public.pwa_review_items.payload IS 'R202: the item as the agent composed it (display text in English and Thai, facts, choices, flags). Interpreted keys: answerable, codes, designationOpen, image (the archived slip''s locator, never returned to the PWA), notice, decided, result.';
COMMENT ON COLUMN public.pwa_review_items.payload_sha256 IS 'R202: the agent''s SHA-256 of the payload, a change detector only; 64 zeros after the put closed the item from its closed list.';
COMMENT ON COLUMN public.pwa_review_items.updated_at IS 'R202: when the row last changed (put, answer or outcome).';
COMMENT ON COLUMN public.pwa_review_items.decision_request_id IS 'R202: the request ID of the answer in the slot (the PWA''s idempotency key); null while the slot is free.';
COMMENT ON COLUMN public.pwa_review_items.decision_code IS 'R202: the answer code, one of payload.codes (for example yes, reject, 1, designate).';
COMMENT ON COLUMN public.pwa_review_items.decision_borrower_id IS 'R202: the Borrower named with the code designate; null otherwise.';
COMMENT ON COLUMN public.pwa_review_items.decision_actor IS 'R202: the answering reviewer, Partners."Row ID".';
COMMENT ON COLUMN public.pwa_review_items.decision_requested_at IS 'R202: when the answer took the slot.';
COMMENT ON COLUMN public.pwa_review_items.decision_outcome IS 'R202: the agent''s outcome for the answer: accepted or refused:<CODE>; null while the answer waits. A refused answer leaves the slot free for the next one while the item is open.';
COMMENT ON COLUMN public.pwa_review_items.decision_completed_at IS 'R202: when the agent reported the outcome; null while the answer waits.';

-- 2. The agent's put (command service, integration agent route). Invoker rights: mw_app_<env> holds the table DML itself.
CREATE FUNCTION public.pwa_put_review_items_v1(canonical_json text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE root jsonb; c jsonb; entry jsonb; existing record; incoming_state text; incoming_closed timestamptz;
 n_stored integer:=0; n_unchanged integer:=0; n_ignored integer:=0; n_closed integer:=0; n_notified integer:=0;
 id_rule text:='^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$';
 time_rule text:='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z$';
BEGIN
 -- Shape. Every rule is a positive condition that must be true (a NULL fails); a failure raises invalid_request (22023).
 BEGIN
  root:=canonical_json::jsonb;
  IF (jsonb_typeof(root)='object' AND ARRAY(SELECT jsonb_object_keys(root))=ARRAY['command'] AND jsonb_typeof(root->'command')='object') IS NOT TRUE THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  c:=root->'command';
  IF (ARRAY(SELECT k FROM jsonb_object_keys(c) k ORDER BY k COLLATE "C")=ARRAY['closed','items','schemaVersion']
    AND jsonb_typeof(c->'schemaVersion')='number' AND c->>'schemaVersion'='1'
    AND jsonb_typeof(c->'items')='array' AND jsonb_array_length(c->'items')<=20
    AND jsonb_typeof(c->'closed')='array' AND jsonb_array_length(c->'closed')<=50) IS NOT TRUE THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  -- An item's payload leaves 1,024 bytes of the table's 32,768 for the result and decider the closed list may add.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(c->'items') x(v) WHERE (jsonb_typeof(v)='object'
     AND ARRAY(SELECT k FROM jsonb_object_keys(v) k ORDER BY k COLLATE "C")=ARRAY['closedAt','createdAt','expiresAt','id','kind','notify','payload','sha','state']
     AND jsonb_typeof(v->'id')='string' AND v->>'id' ~ id_rule
     AND jsonb_typeof(v->'kind')='string' AND v->>'kind' IN ('approve','options','close','manual','hold')
     AND jsonb_typeof(v->'state')='string' AND v->>'state' IN ('open','closed')
     AND jsonb_typeof(v->'createdAt')='string' AND v->>'createdAt' ~ time_rule
     AND (jsonb_typeof(v->'expiresAt')='null' OR (jsonb_typeof(v->'expiresAt')='string' AND v->>'expiresAt' ~ time_rule))
     AND (jsonb_typeof(v->'closedAt')='null' OR (jsonb_typeof(v->'closedAt')='string' AND v->>'closedAt' ~ time_rule))
     AND (v->>'state'='closed')=(jsonb_typeof(v->'closedAt')='string')
     AND jsonb_typeof(v->'sha')='string' AND v->>'sha' ~ '^[a-f0-9]{64}$'
     AND jsonb_typeof(v->'notify')='boolean'
     AND jsonb_typeof(v->'payload')='object' AND octet_length((v->'payload')::text)<=31744
     AND jsonb_typeof(v->'payload'->'answerable')='boolean'
     AND jsonb_typeof(v->'payload'->'codes')='array'
     AND jsonb_typeof(v->'payload'->'notice')='object'
     AND jsonb_typeof(v->'payload'->'notice'->'en')='string' AND length(v->'payload'->'notice'->>'en') BETWEEN 1 AND 120
     AND jsonb_typeof(v->'payload'->'notice'->'th')='string' AND length(v->'payload'->'notice'->>'th') BETWEEN 1 AND 120) IS NOT TRUE)
   OR (SELECT count(DISTINCT v->>'id') FROM jsonb_array_elements(c->'items') x(v))<>jsonb_array_length(c->'items') THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(c->'closed') x(v) WHERE (jsonb_typeof(v)='object'
     AND ARRAY(SELECT k FROM jsonb_object_keys(v) k ORDER BY k COLLATE "C")=ARRAY['decided','id','status']
     AND jsonb_typeof(v->'id')='string' AND v->>'id' ~ id_rule
     AND jsonb_typeof(v->'status')='string' AND v->>'status' IN ('RESOLVED','CLEARED','DESIGNATED')
     AND (jsonb_typeof(v->'decided')='null' OR (jsonb_typeof(v->'decided')='object' AND octet_length((v->'decided')::text)<=960
       AND jsonb_typeof(v->'decided'->'channel')='string' AND v->'decided'->>'channel' IN ('instagram','app','automatic')))) IS NOT TRUE)
   OR (SELECT count(DISTINCT v->>'id') FROM jsonb_array_elements(c->'closed') x(v))<>jsonb_array_length(c->'closed') THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  -- Every time is a real one (a 31 February fails here, class 22).
  PERFORM (v->>'createdAt')::timestamptz,(v->>'expiresAt')::timestamptz,(v->>'closedAt')::timestamptz FROM jsonb_array_elements(c->'items') x(v);
 EXCEPTION WHEN data_exception THEN
  -- Class 22 only: malformed JSON and the rules above. Any other error is a real one and propagates.
  RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
 END;
 -- One lock order for the whole put: every stored row either list names is locked first, by ID, so two overlapping puts
 -- (one's items being the other's closed entries) wait in a line and never in a cycle. New rows are inserted in ID order.
 PERFORM 1 FROM public.pwa_review_items t WHERE t.id IN (SELECT v->>'id' FROM jsonb_array_elements((c->'items')||(c->'closed')) x(v))
  ORDER BY t.id COLLATE "C" FOR UPDATE;
 FOR entry IN SELECT v FROM jsonb_array_elements(c->'items') x(v) ORDER BY v->>'id' COLLATE "C" LOOP
  incoming_state:=entry->>'state'; incoming_closed:=(entry->>'closedAt')::timestamptz;
  INSERT INTO public.pwa_review_items(id,kind,state,created_at,expires_at,closed_at,payload,payload_sha256)
   VALUES(entry->>'id',entry->>'kind',incoming_state,(entry->>'createdAt')::timestamptz,(entry->>'expiresAt')::timestamptz,incoming_closed,entry->'payload',entry->>'sha')
   ON CONFLICT (id) DO NOTHING;
  IF FOUND THEN
   n_stored:=n_stored+1;
   -- One event the first time an open item appears, when the agent asks for it (its cutoff).
   IF incoming_state='open' AND (entry->'notify')='true'::jsonb AND public.pwa_notify_review_requested_v1(entry->>'id') THEN n_notified:=n_notified+1; END IF;
   CONTINUE;
  END IF;
  SELECT t.state,t.payload_sha256 INTO existing FROM public.pwa_review_items t WHERE t.id=entry->>'id' FOR UPDATE;
  IF NOT FOUND THEN n_ignored:=n_ignored+1;
  ELSIF existing.payload_sha256=entry->>'sha' AND existing.state=incoming_state THEN n_unchanged:=n_unchanged+1;
  -- A closed item is never reopened.
  ELSIF existing.state='closed' AND incoming_state='open' THEN n_ignored:=n_ignored+1;
  ELSE
   UPDATE public.pwa_review_items t SET kind=entry->>'kind',state=incoming_state,expires_at=(entry->>'expiresAt')::timestamptz,closed_at=coalesce(t.closed_at,incoming_closed),
    payload=entry->'payload',payload_sha256=entry->>'sha',updated_at=clock_timestamp() WHERE t.id=entry->>'id';
   n_stored:=n_stored+1;
  END IF;
 END LOOP;
 -- Open items the agent no longer composes (a hold that left REVIEW): closed here with their status and decider.
 FOR entry IN SELECT v FROM jsonb_array_elements(c->'closed') x(v) ORDER BY v->>'id' COLLATE "C" LOOP
  UPDATE public.pwa_review_items t SET state='closed',closed_at=clock_timestamp(),
   payload=t.payload||jsonb_build_object('result',jsonb_build_object('status',entry->>'status'),'decided',entry->'decided'),
   payload_sha256=repeat('0',64),updated_at=clock_timestamp() WHERE t.id=entry->>'id' AND t.state='open';
  IF FOUND THEN n_closed:=n_closed+1; ELSE n_ignored:=n_ignored+1; END IF;
 END LOOP;
 -- Retention: the agent journal is the record.
 -- A row another put holds is left for a later put (never waited for).
 DELETE FROM public.pwa_review_items t WHERE t.id IN (SELECT o.id FROM public.pwa_review_items o
  WHERE o.state='closed' AND o.closed_at<clock_timestamp()-interval '30 days' ORDER BY o.id COLLATE "C" FOR UPDATE SKIP LOCKED);
 RETURN jsonb_build_object('stored',n_stored,'unchanged',n_unchanged,'ignored',n_ignored,'closed',n_closed,'notified',n_notified);
END $function$;
COMMENT ON FUNCTION public.pwa_put_review_items_v1(text) IS 'R202: the integration agent''s put of review items, command {"command":{schemaVersion,items:[{id,kind,state,createdAt,expiresAt,closedAt,sha,notify,payload}] (at most 20),closed:[{id,status,decided}] (at most 50)}}. Inserts a new item; updates a stored one when its digest or state differs, never reopening a closed item and never changing created_at; closes open items named in closed; sends one review.requested event for a new open item with notify; deletes items closed more than 30 days ago. Returns {stored, unchanged, ignored, closed, notified}. Raises invalid_request (22023). Invoker rights.';

-- 3. The reviewer's read (command service, signed-in user). Invoker rights.
CREATE FUNCTION public.pwa_review_items_v1(actor jsonb, item_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $function$
DECLARE matches integer; partner text; now_at timestamptz:=clock_timestamp(); found_items jsonb; iso text:='YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
BEGIN
 -- The actor: exactly {issuer, loginEmail, partnerId, subject}, the login email maps to exactly that Partner (V150), and
 -- that Partner is a current reviewer (the predicate of the agent receipt route).
 IF actor IS NULL OR jsonb_typeof(actor) IS DISTINCT FROM 'object'
  OR (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(actor) key) IS DISTINCT FROM ARRAY['issuer','loginEmail','partnerId','subject']::text[]
  OR EXISTS(SELECT 1 FROM jsonb_each(actor) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
  OR coalesce(length(actor->>'issuer'),0) NOT BETWEEN 1 AND 1024 OR coalesce(length(actor->>'subject'),0) NOT BETWEEN 1 AND 128
  OR coalesce(length(actor->>'partnerId'),0) NOT BETWEEN 1 AND 256 OR coalesce(length(actor->>'loginEmail'),0) NOT BETWEEN 1 AND 320
  OR actor->>'loginEmail'<>lower(btrim(actor->>'loginEmail')) THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 SELECT count(*),min("Row ID") INTO matches,partner FROM public."Partners" WHERE lower(btrim("Login Email"))=actor->>'loginEmail';
 IF matches<>1 OR partner IS DISTINCT FROM actor->>'partnerId' THEN RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."Partners" p WHERE p."Row ID"=partner AND p."AI Reviewer" IS TRUE AND p."IG Integration Enabled" IS TRUE) THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 IF item_id IS NOT NULL AND item_id !~ '^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$' THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 -- Open items by creation, then items closed in the last 7 days, newest first. The image locator never leaves.
 SELECT coalesce(jsonb_agg((x.payload-'image')||jsonb_build_object('id',x.id,'kind',x.kind,'state',x.state,
   'createdAt',to_char(x.created_at AT TIME ZONE 'UTC',iso),'expiresAt',to_char(x.expires_at AT TIME ZONE 'UTC',iso),
   'closedAt',to_char(x.closed_at AT TIME ZONE 'UTC',iso),'updatedAt',to_char(x.updated_at AT TIME ZONE 'UTC',iso),
   'hasImage',coalesce(jsonb_typeof(x.payload->'image')='object',false),
   'decision',jsonb_build_object(
    'state',CASE WHEN x.decision_request_id IS NULL THEN 'none' WHEN x.decision_outcome IS NULL THEN 'waiting' WHEN x.decision_outcome='accepted' THEN 'accepted' ELSE 'refused' END,
    'code',x.decision_code,'outcome',x.decision_outcome,
    'requestedAt',to_char(x.decision_requested_at AT TIME ZONE 'UTC',iso),'completedAt',to_char(x.decision_completed_at AT TIME ZONE 'UTC',iso),
    'by',CASE WHEN x.decision_actor IS NULL THEN NULL ELSE jsonb_build_object('partnerId',x.decision_actor,'name',(SELECT p."Partner Name" FROM public."Partners" p WHERE p."Row ID"=x.decision_actor)) END,
    'mine',coalesce(x.decision_actor=partner,false))) ORDER BY x.position),'[]'::jsonb) INTO found_items
 FROM (SELECT t.*,row_number() OVER (ORDER BY (t.state='closed'),CASE WHEN t.state='open' THEN t.created_at END,t.closed_at DESC,t.id COLLATE "C") AS position
  FROM public.pwa_review_items t
  WHERE (t.state='open' OR t.closed_at>now_at-interval '7 days') AND (item_id IS NULL OR t.id=item_id)
  ORDER BY position LIMIT 200) x;
 IF item_id IS NULL THEN RETURN jsonb_build_object('items',found_items); END IF;
 IF jsonb_array_length(found_items)<>1 THEN RAISE EXCEPTION 'not_found' USING ERRCODE='P0002'; END IF;
 RETURN jsonb_build_object('item',found_items->0);
END $function$;
COMMENT ON FUNCTION public.pwa_review_items_v1(jsonb,text) IS 'R202: the review items for a reviewer (the actor''s login email maps to exactly its Partner, and that Partner has "AI Reviewer" and "IG Integration Enabled"; 42501 otherwise). Without item_id: {items} = open items by creation, then items closed in the last 7 days, newest first, at most 200. With item_id: {item} or not_found (P0002). An item is the payload without image plus id, kind, state, createdAt, expiresAt, closedAt, updatedAt, hasImage and decision {state none|waiting|accepted|refused, code, outcome, requestedAt, completedAt, by {partnerId, name}, mine}. Invoker rights.';

-- 4. The reviewer's answer (command service, signed-in user). Invoker rights. The row lock serialises app users.
CREATE FUNCTION public.pwa_request_review_decision_v1(actor jsonb, canonical_json text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE matches integer; partner text; root jsonb; c jsonb; wanted_item text; wanted_request uuid; wanted_code text; wanted_borrower text;
 r public.pwa_review_items%ROWTYPE;
BEGIN
 -- The reviewer check of pwa_review_items_v1.
 IF actor IS NULL OR jsonb_typeof(actor) IS DISTINCT FROM 'object'
  OR (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(actor) key) IS DISTINCT FROM ARRAY['issuer','loginEmail','partnerId','subject']::text[]
  OR EXISTS(SELECT 1 FROM jsonb_each(actor) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
  OR coalesce(length(actor->>'issuer'),0) NOT BETWEEN 1 AND 1024 OR coalesce(length(actor->>'subject'),0) NOT BETWEEN 1 AND 128
  OR coalesce(length(actor->>'partnerId'),0) NOT BETWEEN 1 AND 256 OR coalesce(length(actor->>'loginEmail'),0) NOT BETWEEN 1 AND 320
  OR actor->>'loginEmail'<>lower(btrim(actor->>'loginEmail')) THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 SELECT count(*),min("Row ID") INTO matches,partner FROM public."Partners" WHERE lower(btrim("Login Email"))=actor->>'loginEmail';
 IF matches<>1 OR partner IS DISTINCT FROM actor->>'partnerId' THEN RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."Partners" p WHERE p."Row ID"=partner AND p."AI Reviewer" IS TRUE AND p."IG Integration Enabled" IS TRUE) THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 -- Shape: {"command":{schemaVersion,itemId,requestId,code[,borrowerId]}}.
 BEGIN
  root:=canonical_json::jsonb;
  IF (jsonb_typeof(root)='object' AND ARRAY(SELECT jsonb_object_keys(root))=ARRAY['command'] AND jsonb_typeof(root->'command')='object') IS NOT TRUE THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  c:=root->'command';
  IF (ARRAY(SELECT k FROM jsonb_object_keys(c) k WHERE k<>'borrowerId' ORDER BY k COLLATE "C")=ARRAY['code','itemId','requestId','schemaVersion']
    AND jsonb_typeof(c->'schemaVersion')='number' AND c->>'schemaVersion'='1'
    AND jsonb_typeof(c->'itemId')='string' AND c->>'itemId' ~ '^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$'
    AND jsonb_typeof(c->'requestId')='string' AND c->>'requestId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(c->'code')='string' AND length(c->>'code') BETWEEN 1 AND 16 AND c->>'code' ~ '^[a-z0-9]+(?: [1-9])?$'
    AND (NOT c ? 'borrowerId' OR (jsonb_typeof(c->'borrowerId')='string' AND length(c->>'borrowerId') BETWEEN 1 AND 256))) IS NOT TRUE THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  wanted_item:=c->>'itemId'; wanted_request:=(c->>'requestId')::uuid; wanted_code:=c->>'code'; wanted_borrower:=c->>'borrowerId';
 EXCEPTION WHEN data_exception THEN
  RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
 END;
 SELECT * INTO r FROM public.pwa_review_items t WHERE t.id=wanted_item FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE='P0002'; END IF;
 -- (1) The same request again (a retry after an unknown outcome): the stored status, nothing changes.
 IF r.decision_request_id=wanted_request THEN
  -- (2) ... but never for another actor or another answer.
  IF r.decision_actor IS DISTINCT FROM partner OR r.decision_code IS DISTINCT FROM wanted_code OR r.decision_borrower_id IS DISTINCT FROM wanted_borrower THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('status',CASE WHEN r.decision_outcome IS NULL THEN 'waiting' WHEN r.decision_outcome='accepted' THEN 'accepted' ELSE 'refused' END,
   'requestId',wanted_request::text,'outcome',r.decision_outcome));
 END IF;
 -- (2) A request ID belongs to one item.
 IF EXISTS(SELECT 1 FROM public.pwa_review_items t WHERE t.decision_request_id=wanted_request) THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 -- (3) Closed: who decided, as the agent projected it.
 IF r.state='closed' THEN
  RETURN jsonb_build_object('status','already_decided',
   'decidedBy',CASE WHEN jsonb_typeof(r.payload->'decided')='object' THEN jsonb_build_object('partnerId',r.payload->'decided'->'partnerId','name',r.payload->'decided'->'name') END,
   'channel',r.payload->'decided'->'channel');
 END IF;
 -- (4) Expired.
 IF r.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status','expired'); END IF;
 -- (5) The slot is taken: an answer waits for the agent, or the agent accepted one and the put has not closed the item yet.
 IF r.decision_request_id IS NOT NULL AND (r.decision_outcome IS NULL OR r.decision_outcome='accepted') THEN
  RETURN jsonb_build_object('status','already_decided',
   'decidedBy',jsonb_build_object('partnerId',r.decision_actor,'name',(SELECT p."Partner Name" FROM public."Partners" p WHERE p."Row ID"=r.decision_actor)),
   'channel','app');
 END IF;
 -- (6) The agent does not take app answers yet.
 IF (r.payload->'answerable') IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('status','answers_off'); END IF;
 -- (7) The answer must be one the item offers.
 IF (jsonb_typeof(r.payload->'codes')='array' AND r.payload->'codes' ? wanted_code) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','rejected','code','code_not_offered'); END IF;
 IF wanted_borrower IS NOT NULL AND wanted_code<>'designate' THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 IF wanted_code='designate' THEN
  IF r.kind<>'hold' OR (r.payload->'designationOpen') IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('status','rejected','code','designation_closed'); END IF;
  IF wanted_borrower IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public."Borrowers" b WHERE b."Row ID"=wanted_borrower AND b."AI Collection Enabled" IS TRUE) THEN
   RETURN jsonb_build_object('status','rejected','code','borrower_not_eligible'); END IF;
 END IF;
 -- (8) Take the slot (free, or freed by a refused answer).
 BEGIN
  UPDATE public.pwa_review_items t SET decision_request_id=wanted_request,decision_code=wanted_code,decision_borrower_id=wanted_borrower,decision_actor=partner,
   decision_requested_at=clock_timestamp(),decision_outcome=NULL,decision_completed_at=NULL,updated_at=clock_timestamp() WHERE t.id=wanted_item;
 EXCEPTION WHEN unique_violation THEN
  -- The same request ID reached another item at the same moment.
  RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
 END;
 RETURN jsonb_build_object('status','waiting','requestId',wanted_request::text);
END $function$;
COMMENT ON FUNCTION public.pwa_request_review_decision_v1(jsonb,text) IS 'R202: a reviewer''s answer to a review item, command {"command":{schemaVersion,itemId,requestId,code[,borrowerId]}} (reviewer check as pwa_review_items_v1, 42501). Under the item''s row lock, in this order: the same requestId by the same actor returns the stored status {status: waiting|accepted|refused, requestId[, outcome]}; a closed item or a taken slot returns {status: already_decided, decidedBy, channel}; an expired item {status: expired}; payload.answerable not true {status: answers_off}; an answer the item does not offer {status: rejected, code: code_not_offered|designation_closed|borrower_not_eligible}; otherwise the slot is taken: {status: waiting, requestId}. Raises invalid_request (22023) or not_found (P0002). Invoker rights.';

-- 5. The agent's read of the waiting answers and of what the table knows (command service, integration agent route).
CREATE FUNCTION public.pwa_waiting_review_decisions_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $function$
DECLARE now_at timestamptz:=clock_timestamp(); iso text:='YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
BEGIN
 RETURN jsonb_build_object(
  'decisions',(SELECT coalesce(jsonb_agg(jsonb_build_object('itemId',x.id,'requestId',x.decision_request_id::text,'code',x.decision_code,'borrowerId',x.decision_borrower_id,
     'actorPartnerId',x.decision_actor,'requestedAt',to_char(x.decision_requested_at AT TIME ZONE 'UTC',iso)) ORDER BY x.decision_requested_at,x.id COLLATE "C"),'[]'::jsonb)
   FROM (SELECT t.* FROM public.pwa_review_items t WHERE t.decision_request_id IS NOT NULL AND t.decision_completed_at IS NULL
    ORDER BY t.decision_requested_at,t.id COLLATE "C" LIMIT 20) x),
  'known',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'sha',left(x.payload_sha256,16),'open',x.state='open') ORDER BY x.position),'[]'::jsonb)
   FROM (SELECT t.id,t.payload_sha256,t.state,row_number() OVER (ORDER BY (t.state='closed'),t.created_at,t.id COLLATE "C") AS position
    FROM public.pwa_review_items t WHERE t.state='open' OR t.closed_at>now_at-interval '7 days' ORDER BY position LIMIT 500) x));
END $function$;
COMMENT ON FUNCTION public.pwa_waiting_review_decisions_v1() IS 'R202: for the integration agent: {decisions: [{itemId, requestId, code, borrowerId, actorPartnerId, requestedAt}]} = the answers waiting for an outcome, oldest first, at most 20; {known: [{id, sha, open}]} = open items and items closed in the last 7 days with the first 16 hex of their payload digest, at most 500. Invoker rights.';

-- 6. The agent's outcome for one answer (command service, integration agent route). Invoker rights.
CREATE FUNCTION public.pwa_complete_review_decision_v1(canonical_json text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE root jsonb; c jsonb; wanted_item text; wanted_request uuid; reported text; r public.pwa_review_items%ROWTYPE;
BEGIN
 BEGIN
  root:=canonical_json::jsonb;
  IF (jsonb_typeof(root)='object' AND ARRAY(SELECT jsonb_object_keys(root))=ARRAY['command'] AND jsonb_typeof(root->'command')='object') IS NOT TRUE THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  c:=root->'command';
  IF (ARRAY(SELECT k FROM jsonb_object_keys(c) k ORDER BY k COLLATE "C")=ARRAY['itemId','outcome','requestId','schemaVersion']
    AND jsonb_typeof(c->'schemaVersion')='number' AND c->>'schemaVersion'='1'
    AND jsonb_typeof(c->'itemId')='string' AND c->>'itemId' ~ '^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$'
    AND jsonb_typeof(c->'requestId')='string' AND c->>'requestId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(c->'outcome')='string' AND c->>'outcome' ~ '^(?:accepted|refused:[A-Z][A-Z0-9_]{1,63})$') IS NOT TRUE THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  wanted_item:=c->>'itemId'; wanted_request:=(c->>'requestId')::uuid; reported:=c->>'outcome';
 EXCEPTION WHEN data_exception THEN
  RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
 END;
 SELECT * INTO r FROM public.pwa_review_items t WHERE t.id=wanted_item FOR UPDATE;
 -- No item, an empty slot or a newer answer in it: nothing to complete.
 IF NOT FOUND OR r.decision_request_id IS DISTINCT FROM wanted_request THEN RETURN jsonb_build_object('status','unknown'); END IF;
 -- A replay (or a second report) leaves the first outcome as it is.
 IF r.decision_completed_at IS NOT NULL THEN RETURN jsonb_build_object('status','completed','outcome',r.decision_outcome,'replayed',true); END IF;
 -- The item's state is the put's to change, never this function's.
 UPDATE public.pwa_review_items t SET decision_outcome=reported,decision_completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE t.id=wanted_item;
 RETURN jsonb_build_object('status','completed','outcome',reported);
END $function$;
COMMENT ON FUNCTION public.pwa_complete_review_decision_v1(text) IS 'R202: the integration agent''s outcome for a waiting answer, command {"command":{schemaVersion,itemId,requestId,outcome}} (outcome accepted or refused:<CODE>). Returns {status: completed, outcome[, replayed: true]} or {status: unknown} (no item, or the slot holds no or another request; nothing changes). Never changes the item''s state. Raises invalid_request (22023). Invoker rights.';

-- 7. Event type and source kind (the notify owner owns the table), V105 pattern.
DO $events$
DECLARE notify_owner text:='mw_notify_owner_'||CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; switched boolean:=false;
BEGIN
 IF NOT pg_has_role(current_user,notify_owner,'USAGE') THEN EXECUTE format('SET LOCAL ROLE %I',notify_owner); switched:=true; END IF;
 ALTER TABLE public.pwa_notification_events DROP CONSTRAINT pwa_notification_events_event_type_check;
 ALTER TABLE public.pwa_notification_events DROP CONSTRAINT pwa_notification_events_source_kind_check;
 ALTER TABLE public.pwa_notification_events ADD CONSTRAINT pwa_notification_events_event_type_check CHECK(event_type IN ('loan.created','loan.closed','payment.posted','chat.reply','review.requested'));
 ALTER TABLE public.pwa_notification_events ADD CONSTRAINT pwa_notification_events_source_kind_check CHECK(source_kind IN ('loan','payment','chat','review'));
 IF switched THEN RESET ROLE; END IF;
END $events$;
RESET ROLE;

-- 8. The put's event. One event per item; true when the event was inserted, false for a repeat or an item that is not open.
CREATE FUNCTION public.pwa_notify_review_requested_v1(item_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE suffix text; inserted boolean;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 suffix:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END;
 -- The caller check of pwa_notify_chat_reply_v1, for the application role.
 IF current_user<>'mw_notify_owner_'||suffix OR NOT pg_has_role(session_user,'mw_app_'||suffix,'USAGE') OR pg_has_role(session_user,'mw_notify_owner_'||suffix,'MEMBER') THEN
  RAISE EXCEPTION 'access_denied' USING ERRCODE='42501'; END IF;
 IF item_id IS NULL OR item_id !~ '^(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})$' THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pwa_review_items i WHERE i.id=item_id AND i.state='open') THEN RETURN false; END IF;
 INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version)
 VALUES('review.requested:'||item_id,'review.requested','review',item_id,'1')
 ON CONFLICT(dedupe_key) DO NOTHING;
 inserted:=FOUND;
 IF inserted THEN PERFORM pg_catalog.pg_notify('mw_pwa_notifications_v1',''); END IF;
 RETURN inserted;
END $function$;

-- 9. Grants. PROD's default privileges may add grantees to an object postgres creates (mw_integration_agent, R085): every
-- grantee other than the owner is removed before the intended grants. Then the notify insert goes to its owner.
DO $grants$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; app text; notify_owner text; grantee text; fn regprocedure;
BEGIN
 app:='mw_app_'||suffix; notify_owner:='mw_notify_owner_'||suffix;
 REVOKE ALL ON TABLE public.pwa_review_items FROM PUBLIC;
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid='public.pwa_review_items'::regclass AND a.grantee<>0 AND a.grantee<>c.relowner LOOP
  EXECUTE format('REVOKE ALL ON TABLE public.pwa_review_items FROM %I',grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN REVOKE ALL ON TABLE public.pwa_review_items FROM mw_integration_agent; END IF;
 FOREACH fn IN ARRAY ARRAY['public.pwa_put_review_items_v1(text)'::regprocedure,'public.pwa_review_items_v1(jsonb,text)'::regprocedure,
   'public.pwa_request_review_decision_v1(jsonb,text)'::regprocedure,'public.pwa_waiting_review_decisions_v1()'::regprocedure,
   'public.pwa_complete_review_decision_v1(text)'::regprocedure,'public.pwa_notify_review_requested_v1(text)'::regprocedure] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
  FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
  END LOOP;
  IF to_regrole('mw_integration_agent') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn); END IF;
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,app);
 END LOOP;
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.pwa_review_items TO %I',app);
 -- The notify owner reads the item (eligibility, content, the insert's own check) and the two reviewer flags.
 EXECUTE format('GRANT SELECT ON TABLE public.pwa_review_items TO %I',notify_owner);
 EXECUTE format('GRANT SELECT ("AI Reviewer","IG Integration Enabled") ON public."Partners" TO %I',notify_owner);
 COMMENT ON FUNCTION public.pwa_notify_review_requested_v1(text) IS 'mw-access:governance fixed notification boundary; explicit capability only';
 EXECUTE format('ALTER FUNCTION public.pwa_notify_review_requested_v1(text) OWNER TO %I',notify_owner);
END $grants$;

-- 10. Eligibility and content, replaced as the notify owner so owner, ACL and comment are kept. Each change is an
-- exact-count replace of one fragment of the current definition (V94/V105 pattern): everything else stays as it is.
DO $replace$
DECLARE notify_owner text:='mw_notify_owner_'||CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; switched boolean:=false;
 target text; definition text; step text[]; found integer;
 actor_test text:=$t$e.actor_partner_id IS NOT NULL AND CASE WHEN e.event_type='chat.reply' THEN s.partner_id=e.actor_partner_id ELSE s.partner_id<>e.actor_partner_id END$t$;
 actor_unique text:=$t$AND (SELECT count(*) FROM public."Partners" p WHERE lower(btrim(p."Login Email"))=e.actor_login_email)=1$t$;
 actor_mapped text:=$t$AND EXISTS(SELECT 1 FROM public."Partners" p WHERE p."Row ID"=e.actor_partner_id AND lower(btrim(p."Login Email"))=e.actor_login_email)$t$;
 name_slot text:=$t$CASE WHEN e.source_kind='chat' THEN src.source_title WHEN$t$;
 rebates_slot text:=$t$CASE WHEN e.source_kind='chat' THEN NULL ELSE ($t$;
 content_chat text:=$t$WHERE e.source_kind='chat' AND t.id::text=e.source_id AND t.partner_id=d.recipient_partner_id$t$;
 history_chat text:=$t$WHERE e.source_kind='chat' AND t.id::text=e.source_id AND t.partner_id=partner$t$;
 notice text:=$t$i.payload->'notice'->>CASE WHEN recipient."Language Preference"='ไทย' THEN 'th' ELSE 'en' END$t$;
 steps text[];
BEGIN
 IF NOT pg_has_role(current_user,notify_owner,'USAGE') THEN EXECUTE format('SET LOCAL ROLE %I',notify_owner); switched:=true; END IF;
 steps:=ARRAY[
  -- A review request has no actor: it goes to every current reviewer while the item is open, not expired and the event
  -- is younger than 24 hours (a worker switched on later sends nothing stale). The subscription and preference
  -- conditions apply as to every type; every other type keeps its actor conditions.
  ['public.pwa_notify_eligible_v1(uuid,uuid)',actor_test,
   $t$CASE WHEN e.event_type='review.requested' THEN EXISTS(SELECT 1 FROM public."Partners" r WHERE r."Row ID"=s.partner_id AND r."AI Reviewer" IS TRUE AND r."IG Integration Enabled" IS TRUE)
   AND EXISTS(SELECT 1 FROM public.pwa_review_items i WHERE i.id=e.source_id AND i.state='open' AND (i.expires_at IS NULL OR i.expires_at>statement_timestamp()))
   AND e.occurred_at>statement_timestamp()-interval '24 hours'
   ELSE $t$||actor_test||$t$ END$t$],
  ['public.pwa_notify_eligible_v1(uuid,uuid)',actor_unique,$t$AND (e.event_type='review.requested' OR $t$||substr(actor_unique,5)||$t$)$t$],
  ['public.pwa_notify_eligible_v1(uuid,uuid)',actor_mapped,$t$AND (e.event_type='review.requested' OR $t$||substr(actor_mapped,5)||$t$)$t$],
  -- Content: a review event's fact is the notice the agent composed, in the recipient's language, in the name slot
  -- (as the chat thread title); found = the item exists; amount and rebate columns null.
  ['public.pwa_notify_content_v5(uuid,bigint)',name_slot,$t$CASE WHEN e.source_kind IN ('chat','review') THEN src.source_title WHEN$t$],
  ['public.pwa_notify_content_v5(uuid,bigint)',rebates_slot,$t$CASE WHEN e.source_kind IN ('chat','review') THEN NULL ELSE ($t$],
  ['public.pwa_notify_content_v5(uuid,bigint)',content_chat,content_chat||$t$
  UNION ALL
  SELECT true,NULL::text,NULL::numeric,$t$||notice||$t$,NULL::text FROM public.pwa_review_items i WHERE e.source_kind='review' AND i.id=e.source_id$t$],
  ['public.pwa_notify_history_content_v2(jsonb,uuid[])',name_slot,$t$CASE WHEN e.source_kind IN ('chat','review') THEN src.source_title WHEN$t$],
  ['public.pwa_notify_history_content_v2(jsonb,uuid[])',history_chat,history_chat||$t$
  UNION ALL
  SELECT true,NULL::text,NULL::numeric,$t$||notice||$t$ FROM public.pwa_review_items i WHERE e.source_kind='review' AND i.id=e.source_id$t$]];
 FOREACH step SLICE 1 IN ARRAY steps LOOP
  target:=step[1];
  definition:=pg_get_functiondef(target::regprocedure);
  found:=(length(definition)-length(replace(definition,step[2],'')))/length(step[2]);
  IF found<>1 THEN RAISE EXCEPTION 'V158: % occurrence(s) of "%" in %, expected 1',found,step[2],target; END IF;
  EXECUTE replace(definition,step[2],step[3]);
 END LOOP;
 IF switched THEN RESET ROLE; END IF;
END $replace$;
RESET ROLE;

-- Self-check: ownership, security mode, exact ACLs, the widened checks, the replaced routines and the notify owner's reads.
DO $selfcheck$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; app text; notify_owner text; got text[]; fn regprocedure; insert_fn regprocedure:='public.pwa_notify_review_requested_v1(text)';
BEGIN
 app:='mw_app_'||suffix; notify_owner:='mw_notify_owner_'||suffix;
 IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid='public.pwa_review_items'::regclass)<>current_user THEN
  RAISE EXCEPTION 'V158: the table must be owned by the migration runner'; END IF;
 SELECT array_agg(x.entry ORDER BY x.entry COLLATE "C") INTO got FROM (SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type AS entry
  FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='public.pwa_review_items'::regclass AND a.grantee<>c.relowner) x;
 IF got IS DISTINCT FROM ARRAY[app||':DELETE',app||':INSERT',app||':SELECT',app||':UPDATE',notify_owner||':SELECT'] THEN RAISE EXCEPTION 'V158: table grants are %',got; END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.pwa_review_items'::regclass AND NOT t.tgisinternal) THEN RAISE EXCEPTION 'V158: pwa_review_items carries no trigger'; END IF;
 FOREACH fn IN ARRAY ARRAY['public.pwa_put_review_items_v1(text)'::regprocedure,'public.pwa_review_items_v1(jsonb,text)'::regprocedure,
   'public.pwa_request_review_decision_v1(jsonb,text)'::regprocedure,'public.pwa_waiting_review_decisions_v1()'::regprocedure,
   'public.pwa_complete_review_decision_v1(text)'::regprocedure,insert_fn] LOOP
  IF fn=insert_fn THEN
   IF NOT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner)=notify_owner AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=pg_catalog, public'] FROM pg_proc p WHERE p.oid=fn)
    OR obj_description(fn,'pg_proc') IS DISTINCT FROM 'mw-access:governance fixed notification boundary; explicit capability only' THEN
    RAISE EXCEPTION 'V158: % must be the notify owner''s pinned definer with the boundary comment',fn; END IF;
  ELSE
   IF (SELECT p.proowner FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM (SELECT c.relowner FROM pg_class c WHERE c.oid='public.pwa_review_items'::regclass) THEN
    RAISE EXCEPTION 'V158: % must be owned by the migration runner',fn; END IF;
   IF (SELECT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']
     OR p.provolatile<>CASE WHEN fn IN ('public.pwa_review_items_v1(jsonb,text)'::regprocedure,'public.pwa_waiting_review_decisions_v1()'::regprocedure) THEN 's' ELSE 'v' END FROM pg_proc p WHERE p.oid=fn) THEN
    RAISE EXCEPTION 'V158: % must be an invoker-rights function with a pinned search_path and its volatility',fn; END IF;
  END IF;
  SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
  IF got IS DISTINCT FROM ARRAY[app||':EXECUTE'] THEN RAISE EXCEPTION 'V158: grants of % are %',fn,got; END IF;
 END LOOP;
 IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND conname='pwa_notification_events_event_type_check') NOT LIKE '%''review.requested''%'
  OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND conname='pwa_notification_events_source_kind_check') NOT LIKE '%''review''%'
  OR (SELECT count(*) FROM pg_constraint WHERE conrelid='public.pwa_notification_events'::regclass AND contype='c' AND pg_get_constraintdef(oid) ~ '(event_type|source_kind)' AND pg_get_constraintdef(oid) !~ 'length')<>2 THEN
  RAISE EXCEPTION 'V158: pwa_notification_events must carry exactly the widened event_type and source_kind checks'; END IF;
 IF NOT (SELECT NOT prosecdef AND pg_get_userbyid(proowner)=notify_owner AND prosrc LIKE '%review.requested%' AND prosrc LIKE '%pwa_review_items%' FROM pg_proc WHERE oid='public.pwa_notify_eligible_v1(uuid,uuid)'::regprocedure)
  OR NOT (SELECT prosecdef AND pg_get_userbyid(proowner)=notify_owner AND 'search_path=pg_catalog, public'=ANY(proconfig) AND prosrc LIKE '%pwa_review_items%' FROM pg_proc WHERE oid='public.pwa_notify_content_v5(uuid,bigint)'::regprocedure)
  OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.pwa_notify_content_v5(uuid,bigint)'::regprocedure AND a.privilege_type='EXECUTE' AND a.grantee NOT IN (p.proowner,('mw_notify_dispatch_'||suffix)::regrole))
  OR NOT (SELECT prosecdef AND pg_get_userbyid(proowner)=notify_owner AND 'search_path=pg_catalog, public'=ANY(proconfig) AND prosrc LIKE '%pwa_review_items%' FROM pg_proc WHERE oid='public.pwa_notify_history_content_v2(jsonb,uuid[])'::regprocedure)
  OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.pwa_notify_history_content_v2(jsonb,uuid[])'::regprocedure AND a.privilege_type='EXECUTE' AND a.grantee NOT IN (p.proowner,('mw_notify_api_'||suffix)::regrole)) THEN
  RAISE EXCEPTION 'V158: eligibility, content and history content must stay the notify owner''s routines with their ACLs and carry the review branch'; END IF;
 IF NOT has_column_privilege(notify_owner,'public."Partners"','AI Reviewer','SELECT') OR NOT has_column_privilege(notify_owner,'public."Partners"','IG Integration Enabled','SELECT')
  OR has_table_privilege(notify_owner,'public."Partners"','SELECT') THEN RAISE EXCEPTION 'V158: % must read the reviewer flags of Partners by column grant only',notify_owner; END IF;
END $selfcheck$;
