-- V158 (R202): the review items table, pwa_put_review_items_v1, pwa_review_items_v1, pwa_request_review_decision_v1,
-- pwa_waiting_review_decisions_v1, pwa_complete_review_decision_v1 and pwa_notify_review_requested_v1 under the real
-- roles, at the migration head, in a disposable cluster. One rolled-back transaction; every name is invented.
-- Covers: migration-owned grants; the put (insert, unchanged, changed, created_at kept, a closed item never reopened,
-- the closed list, the 30-day delete, malformed commands); the reviewer read (order, 7-day window, no image key,
-- non-reviewers 42501, not_found); the answer (slot, replay, second actor, another item or answer under the same
-- request ID, closed, expired, answers_off, each rejection, the slot free after a refusal and taken after an
-- acceptance); the waiting list and known; the outcome (replay, unknown); the notification event (one per new open item
-- with notify, dedupe, no actor); the table's own checks. Eligibility and content: Test-NotifyContent.sql.
\set ON_ERROR_STOP on
BEGIN;
-- A. Grants as the migration leaves them (before the operator-policy emulation below).
DO $$ DECLARE r text; fn text; fns text[]:=ARRAY['public.pwa_put_review_items_v1(text)','public.pwa_review_items_v1(jsonb,text)','public.pwa_request_review_decision_v1(jsonb,text)',
  'public.pwa_waiting_review_decisions_v1()','public.pwa_complete_review_decision_v1(text)','public.pwa_notify_review_requested_v1(text)']; BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p WHERE NOT has_table_privilege('mw_app_dev','public.pwa_review_items',p))
  OR has_table_privilege('mw_app_dev','public.pwa_review_items','TRUNCATE') THEN RAISE EXCEPTION 'mw_app_dev grants on the review items differ'; END IF;
 FOREACH fn IN ARRAY fns LOOP
  IF NOT has_function_privilege('mw_app_dev',fn,'EXECUTE') OR NOT has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam',fn,'EXECUTE') THEN
   RAISE EXCEPTION 'the application role and the command login must execute %',fn; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn::regprocedure AND a.grantee=0)
   OR (SELECT prosecdef FROM pg_proc WHERE oid=fn::regprocedure) IS DISTINCT FROM (fn LIKE '%pwa_notify_review_requested_v1%') THEN
   RAISE EXCEPTION '% security mode or PUBLIC execution differs',fn; END IF;
 END LOOP;
 IF NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_review_items','INSERT') THEN RAISE EXCEPTION 'command login must write review items'; END IF;
 FOR r IN SELECT rolname FROM pg_roles WHERE NOT rolsuper AND rolname NOT LIKE 'pg\_%' AND rolname NOT IN ('mw_app_dev','mw_app_dev_journal_owner','mw-credit-app-command-dev@clever-oasis-508610-n7.iam') LOOP
  IF EXISTS(SELECT 1 FROM unnest(fns) f WHERE has_function_privilege(r,f,'EXECUTE') AND NOT (r='mw_notify_owner_dev' AND f LIKE '%pwa_notify_review_requested_v1%'))
   OR EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(r,'public.pwa_review_items',p) AND r<>'mw_notify_owner_dev')
   OR (r<>'mw_notify_owner_dev' AND has_any_column_privilege(r,'public.pwa_review_items','SELECT')) THEN
   RAISE EXCEPTION 'unexpected review item access for %',r; END IF;
 END LOOP;
 IF NOT has_table_privilege('mw_notify_owner_dev','public.pwa_review_items','SELECT')
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_notify_owner_dev','public.pwa_review_items',p)) THEN
  RAISE EXCEPTION 'the notify owner reads the review items only'; END IF;
END $$;

-- The DEV capability grants the operator policy provides live (app-role-policy.mjs), as Test-RowChanges.sql emulates them.
GRANT USAGE ON SCHEMA public TO mw_app_dev; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO mw_app_dev;
REVOKE INSERT,UPDATE,DELETE ON "Cash Ledger",pwa_payment_commands,r005_cash_cutover_sources,r008_cash_account_cutover,pwa_row_changes,pwa_rebate_settlements,pwa_rebate_settlement_allocations FROM mw_app_dev;
INSERT INTO "Partners"("Row ID","Partner Role","Partner Name","Login Email","AI Reviewer","IG Integration Enabled") VALUES
 ('RV-P1','A','Reviewer One','rv-one@example.invalid',true,true),('RV-P2','B','Reviewer Two','RV-Two@Example.invalid ',true,true),
 ('RV-P3','B','Reviewer off','rv-three@example.invalid',true,false),('RV-P4','B','No reviewer','rv-four@example.invalid',false,true);
INSERT INTO "Borrowers"("Row ID","Borrower Name","AI Collection Enabled") VALUES('RV-B1','Synthetic review A',true),('RV-B2','Synthetic review B',false);
CREATE TEMP TABLE rv_mark ON COMMIT DROP AS SELECT coalesce(max(seq),0) AS seq FROM public.pwa_row_changes;
GRANT SELECT ON rv_mark TO PUBLIC;
CREATE FUNCTION pg_temp.rv_actor(partner text, email text) RETURNS jsonb LANGUAGE sql AS
 $$SELECT jsonb_build_object('issuer','https://issuer.example.invalid','subject','synthetic-subject','partnerId',partner,'loginEmail',email)$$;
CREATE FUNCTION pg_temp.rv_time(at timestamptz) RETURNS text LANGUAGE sql AS $$SELECT to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')$$;
CREATE FUNCTION pg_temp.rv_payload(codes text[], extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS
 $$SELECT jsonb_build_object('answerable',true,'codes',to_jsonb(codes),'designationOpen',false,'notice',jsonb_build_object('en','Slip 1,100 from Synthetic: approval needed','th','สลิป 1,100 จากทดสอบ: รออนุมัติ'),
   'image',NULL,'decided',NULL,'result',NULL,'facts',jsonb_build_object('amount','1100.00'))||extra$$;
CREATE FUNCTION pg_temp.rv_item(id text, kind text, payload jsonb, state text DEFAULT 'open', notify boolean DEFAULT false, created timestamptz DEFAULT clock_timestamp()-interval '1 hour',
  expires timestamptz DEFAULT clock_timestamp()+interval '23 hours', closed timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS
 $$SELECT jsonb_build_object('id',id,'kind',kind,'state',state,'createdAt',pg_temp.rv_time(created),'expiresAt',pg_temp.rv_time(expires),'closedAt',pg_temp.rv_time(closed),
   'sha',encode(sha256(convert_to(payload::text,'UTF8')),'hex'),'notify',notify,'payload',payload)$$;
CREATE FUNCTION pg_temp.rv_put(items jsonb, closed jsonb DEFAULT '[]') RETURNS text LANGUAGE sql AS
 $$SELECT jsonb_build_object('command',jsonb_build_object('schemaVersion',1,'items',items,'closed',closed))::text$$;
CREATE FUNCTION pg_temp.rv_answer(item text, request text, code text, borrower text DEFAULT NULL) RETURNS text LANGUAGE sql AS
 $$SELECT jsonb_build_object('command',jsonb_strip_nulls(jsonb_build_object('schemaVersion',1,'itemId',item,'requestId',request,'code',code,'borrowerId',borrower)))::text$$;
CREATE FUNCTION pg_temp.rv_done(item text, request text, outcome text) RETURNS text LANGUAGE sql AS
 $$SELECT jsonb_build_object('command',jsonb_build_object('schemaVersion',1,'itemId',item,'requestId',request,'outcome',outcome))::text$$;
-- The SQLSTATE and message a statement raises, or 'ok'.
CREATE FUNCTION pg_temp.rv_try(statement text) RETURNS text LANGUAGE plpgsql AS
 $$BEGIN EXECUTE statement; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||' '||SQLERRM; END$$;
GRANT EXECUTE ON FUNCTION pg_temp.rv_actor(text,text),pg_temp.rv_time(timestamptz),pg_temp.rv_payload(text[],jsonb),pg_temp.rv_item(text,text,jsonb,text,boolean,timestamptz,timestamptz,timestamptz),
 pg_temp.rv_put(jsonb,jsonb),pg_temp.rv_answer(text,text,text,text),pg_temp.rv_done(text,text,text),pg_temp.rv_try(text) TO PUBLIC;

SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$
DECLARE one jsonb:=pg_temp.rv_actor('RV-P1','rv-one@example.invalid'); two jsonb:=pg_temp.rv_actor('RV-P2','rv-two@example.invalid');
 i1 text:=repeat('a',64); i2 text:=repeat('b',64); i3 text:=repeat('c',64); i4 text:=repeat('d',64); i5 text:=repeat('e',64); i6 text:=repeat('f',64);
 h1 text:='receipt-held:'||repeat('1',64)||':'||repeat('2',16); h2 text:='receipt-held:'||repeat('3',64)||':'||repeat('4',16); h3 text:='receipt-held:'||repeat('5',64)||':'||repeat('6',16);
 r1 text:='11111111-1111-4111-8111-111111111111'; r2 text:='22222222-2222-4222-8222-222222222222'; r3 text:='33333333-3333-4333-8333-333333333333';
 r4 text:='44444444-4444-4444-8444-444444444444'; r5 text:='55555555-5555-4555-8555-555555555555'; r6 text:='66666666-6666-4666-8666-666666666666';
 image jsonb:=jsonb_build_object('image',jsonb_build_object('receiptId','synthetic','objectKey','receipts/dev/2026/12/03/'||repeat('a',64)||'/'||repeat('b',64)||'.jpg','generation','1','rawSha256',repeat('b',64),'mimeType','image/jpeg','sizeBytes',123,'capturedAt','2026-12-03T04:05:06Z'));
 yes_no text[]:=ARRAY['yes','reject']; got jsonb; item jsonb; version xid; created timestamptz; body text; bad jsonb; outcome text;
BEGIN
 -- B. Put. Three new items: two open with notify, one open without.
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(
  pg_temp.rv_item(i1,'approve',pg_temp.rv_payload(yes_no,image),'open',true,clock_timestamp()-interval '3 hours'),
  pg_temp.rv_item(i2,'options',pg_temp.rv_payload(ARRAY['1','2','2 3','reject']),'open',false,clock_timestamp()-interval '2 hours'),
  pg_temp.rv_item(h1,'hold',pg_temp.rv_payload(ARRAY['reject','designate'],'{"designationOpen":true}'),'open',true,clock_timestamp()-interval '1 hour',NULL))));
 IF got<>'{"stored":3,"unchanged":0,"ignored":0,"closed":0,"notified":2}'::jsonb THEN RAISE EXCEPTION 'first put %',got; END IF;
 IF (SELECT count(*) FROM public.pwa_review_items)<>3 OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=h1 AND kind='hold' AND state='open' AND expires_at IS NULL AND closed_at IS NULL
   AND decision_request_id IS NULL AND payload_sha256 ~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'first put rows differ'; END IF;
 -- The same items again: nothing changes, nothing is notified (rows untouched).
 SELECT xmin,created_at INTO version,created FROM public.pwa_review_items WHERE id=i1;
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(
  pg_temp.rv_item(i1,'approve',pg_temp.rv_payload(yes_no,image),'open',true,clock_timestamp()-interval '3 hours'),
  pg_temp.rv_item(h1,'hold',pg_temp.rv_payload(ARRAY['reject','designate'],'{"designationOpen":true}'),'open',true,clock_timestamp()-interval '1 hour',NULL))));
 IF got<>'{"stored":0,"unchanged":2,"ignored":0,"closed":0,"notified":0}'::jsonb OR (SELECT xmin FROM public.pwa_review_items WHERE id=i1)<>version THEN RAISE EXCEPTION 'unchanged put %',got; END IF;
 -- A changed payload is stored; created_at never changes and no second event is asked for.
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i1,'approve',pg_temp.rv_payload(yes_no,image||'{"flags":{"updated":true}}'),'open',true,clock_timestamp()-interval '9 hours'))));
 IF got<>'{"stored":1,"unchanged":0,"ignored":0,"closed":0,"notified":0}'::jsonb OR (SELECT created_at FROM public.pwa_review_items WHERE id=i1)<>created
  OR (SELECT payload->'flags'->>'updated' FROM public.pwa_review_items WHERE id=i1)<>'true' THEN RAISE EXCEPTION 'changed put %',got; END IF;
 -- Closed by the agent, then sent open again: never reopened; a second close keeps the first closed_at.
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i2,'options',pg_temp.rv_payload(ARRAY[]::text[],'{"result":{"status":"EXPIRED"}}'),'closed',false,clock_timestamp()-interval '2 hours',NULL,clock_timestamp()-interval '10 minutes'))));
 IF got->>'stored'<>'1' OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i2 AND state='closed' AND closed_at<clock_timestamp()-interval '9 minutes') THEN RAISE EXCEPTION 'close put %',got; END IF;
 SELECT closed_at INTO created FROM public.pwa_review_items WHERE id=i2;
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i2,'options',pg_temp.rv_payload(ARRAY['1']),'open',true))));
 IF got<>'{"stored":0,"unchanged":0,"ignored":1,"closed":0,"notified":0}'::jsonb OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i2 AND state='closed' AND payload->'result'->>'status'='EXPIRED') THEN
  RAISE EXCEPTION 'reopen put %',got; END IF;
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i2,'options',pg_temp.rv_payload(ARRAY[]::text[],'{"result":{"status":"EXPIRED","en":"Expired"}}'),'closed',false,clock_timestamp(),NULL,clock_timestamp()))));
 IF got->>'stored'<>'1' OR (SELECT closed_at FROM public.pwa_review_items WHERE id=i2)<>created THEN RAISE EXCEPTION 'second close moved closed_at: %',got; END IF;
 -- The closed list: an open item closes with its status and decider; a closed or unknown one is ignored.
 PERFORM public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(h2,'hold',pg_temp.rv_payload(ARRAY['reject']),'open',false,clock_timestamp(),NULL))));
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put('[]',jsonb_build_array(
  jsonb_build_object('id',h2,'status','CLEARED','decided',jsonb_build_object('partnerId','RV-P2','name','Reviewer Two','channel','instagram')),
  jsonb_build_object('id',i2,'status','RESOLVED','decided',NULL),jsonb_build_object('id',h3,'status','DESIGNATED','decided',NULL))));
 IF got<>'{"stored":0,"unchanged":0,"ignored":2,"closed":1,"notified":0}'::jsonb OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=h2 AND state='closed' AND closed_at IS NOT NULL
   AND payload->'result'='{"status":"CLEARED"}'::jsonb AND payload->'decided'->>'channel'='instagram' AND payload_sha256=repeat('0',64) AND payload->'codes'='["reject"]'::jsonb) THEN RAISE EXCEPTION 'closed list %',got; END IF;
 -- Malformed commands: invalid_request (22023), nothing stored.
 FOR bad IN SELECT * FROM (VALUES
   ('{"schemaVersion":2,"items":[],"closed":[]}'::jsonb),('{"schemaVersion":1,"items":[]}'),('{"schemaVersion":1,"items":[],"closed":[],"environment":"dev"}'),
   ('{"schemaVersion":1,"items":{},"closed":[]}'),('{"schemaVersion":1,"items":[],"closed":[{"id":"x","status":"CLEARED","decided":null}]}'),
   (jsonb_build_object('schemaVersion',1,'items','[]'::jsonb,'closed',jsonb_build_array(jsonb_build_object('id',h3,'status','GONE','decided',NULL)))),
   (jsonb_build_object('schemaVersion',1,'items','[]'::jsonb,'closed',jsonb_build_array(jsonb_build_object('id',h3,'status','CLEARED','decided','{"channel":"phone"}'::jsonb)))),
   (jsonb_build_object('schemaVersion',1,'items','[]'::jsonb,'closed',jsonb_build_array(jsonb_build_object('id',h3,'status','CLEARED','decided',NULL),jsonb_build_object('id',h3,'status','CLEARED','decided',NULL)))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"id":"ABC"}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'review',pg_temp.rv_payload(ARRAY['yes']))))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']),'closed')))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']),'open',false,clock_timestamp(),NULL,clock_timestamp())))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"createdAt":"2026-02-31T00:00:00Z"}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"createdAt":"2026-12-03 04:05:06+07"}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"sha":"abc"}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"notify":"yes"}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))||'{"extra":1}'))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes'])-'notice')))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes'],'{"answerable":"yes"}'))))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes'],jsonb_build_object('notes',repeat('x',32000))))))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes'])),pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes']))))),
   (jsonb_build_object('schemaVersion',1,'closed','[]'::jsonb,'items',(SELECT jsonb_agg(pg_temp.rv_item(lpad(to_hex(n),64,'0'),'approve',pg_temp.rv_payload(ARRAY['yes']))) FROM generate_series(1,21) n)))) v(c) LOOP
  outcome:=pg_temp.rv_try(format('SELECT public.pwa_put_review_items_v1(%L)',jsonb_build_object('command',bad)::text));
  IF outcome<>'22023 invalid_request' THEN RAISE EXCEPTION 'malformed put accepted or wrong error: % for %',outcome,left(bad::text,200); END IF;
 END LOOP;
 FOREACH body IN ARRAY ARRAY['not json','[]','{}','{"command":[]}','{"command":{},"other":1}'] LOOP
  IF pg_temp.rv_try(format('SELECT public.pwa_put_review_items_v1(%L)',body))<>'22023 invalid_request' THEN RAISE EXCEPTION 'malformed put body accepted: %',body; END IF;
 END LOOP;
 IF pg_temp.rv_try('SELECT public.pwa_put_review_items_v1(NULL)')<>'22023 invalid_request' THEN RAISE EXCEPTION 'NULL put accepted'; END IF;
 IF (SELECT count(*) FROM public.pwa_review_items)<>4 THEN RAISE EXCEPTION 'a malformed put stored rows'; END IF;
 -- Twenty items are accepted; then the retention: items closed more than 30 days ago go with the next put, younger stay.
 got:=public.pwa_put_review_items_v1(pg_temp.rv_put((SELECT jsonb_agg(pg_temp.rv_item(lpad(to_hex(n),64,'0'),'manual',pg_temp.rv_payload(ARRAY[]::text[]),'closed',true,clock_timestamp()-interval '40 days',NULL,
   clock_timestamp()-CASE WHEN n<=15 THEN interval '31 days' ELSE interval '29 days' END)) FROM generate_series(1,20) n)));
 IF got<>'{"stored":20,"unchanged":0,"ignored":0,"closed":0,"notified":0}'::jsonb OR (SELECT count(*) FROM public.pwa_review_items)<>9 THEN
  RAISE EXCEPTION 'retention: % with % rows',got,(SELECT count(*) FROM public.pwa_review_items); END IF;

 -- C. The reviewer's read. Open by creation, then closed in the last 7 days newest first; never the image locator.
 got:=public.pwa_review_items_v1(one);
 IF (SELECT array_agg(v->>'id' ORDER BY o) FROM jsonb_array_elements(got->'items') WITH ORDINALITY x(v,o) WHERE o<=4) IS DISTINCT FROM ARRAY[i1,h1,h2,i2]
  OR jsonb_array_length(got->'items')<>4 OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(got) k)<>ARRAY['items'] THEN RAISE EXCEPTION 'list order %',(SELECT jsonb_agg(v->'id') FROM jsonb_array_elements(got->'items') v); END IF;
 item:=got->'items'->0;
 IF item ? 'image' OR item->'hasImage'<>'true'::jsonb OR item->>'kind'<>'approve' OR item->>'state'<>'open' OR item->'answerable'<>'true'::jsonb OR item->'codes'<>'["yes","reject"]'::jsonb
  OR item->>'createdAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' OR item->>'expiresAt' !~ 'Z$' OR item->'closedAt'<>'null'::jsonb OR item->>'updatedAt' !~ 'Z$'
  OR item->'decision'<>'{"state":"none","code":null,"outcome":null,"requestedAt":null,"completedAt":null,"by":null,"mine":false}'::jsonb
  OR item->'facts'->>'amount'<>'1100.00' OR item->'notice'->>'th'<>'สลิป 1,100 จากทดสอบ: รออนุมัติ' THEN RAISE EXCEPTION 'list item %',item; END IF;
 IF (got->'items'->1)->'hasImage'<>'false'::jsonb OR (got->'items'->1)->'expiresAt'<>'null'::jsonb OR (got->'items'->2)->'result'<>'{"status":"CLEARED"}'::jsonb
  OR (got->'items'->2)->>'closedAt' IS NULL THEN RAISE EXCEPTION 'list items differ'; END IF;
 IF public.pwa_review_items_v1(two,h1)<>jsonb_build_object('item',got->'items'->1) THEN RAISE EXCEPTION 'single read differs from the list'; END IF;
 -- A closed item leaves the read after 7 days (list and single); unknown and malformed IDs.
 UPDATE public.pwa_review_items SET closed_at=clock_timestamp()-interval '8 days' WHERE id=i2;
 IF jsonb_array_length(public.pwa_review_items_v1(one)->'items')<>3 OR pg_temp.rv_try(format('SELECT public.pwa_review_items_v1(%L,%L)',one,i2))<>'P0002 not_found'
  OR pg_temp.rv_try(format('SELECT public.pwa_review_items_v1(%L,%L)',one,i6))<>'P0002 not_found' OR pg_temp.rv_try(format('SELECT public.pwa_review_items_v1(%L,%L)',one,'x'))<>'22023 invalid_request' THEN
  RAISE EXCEPTION 'closed window or not_found differs'; END IF;
 -- Not a current reviewer: 42501 on every read and every answer.
 FOR bad IN SELECT * FROM (VALUES (pg_temp.rv_actor('RV-P3','rv-three@example.invalid')),(pg_temp.rv_actor('RV-P4','rv-four@example.invalid')),(pg_temp.rv_actor('RV-P1','rv-two@example.invalid')),
   (pg_temp.rv_actor('RV-P2','RV-Two@Example.invalid ')),(pg_temp.rv_actor('RV-NONE','rv-none@example.invalid')),(one-'subject'),(one||'{"extra":"x"}'),('[]'::jsonb),('null'::jsonb)) v(a) LOOP
  IF pg_temp.rv_try(format('SELECT public.pwa_review_items_v1(%L)',bad)) NOT LIKE '42501 %' OR pg_temp.rv_try(format('SELECT public.pwa_review_items_v1(%L,%L)',bad,i1)) NOT LIKE '42501 %'
   OR pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',bad,pg_temp.rv_answer(i1,r6,'yes'))) NOT LIKE '42501 %' THEN RAISE EXCEPTION 'non-reviewer accepted: %',bad; END IF;
 END LOOP;
 IF pg_temp.rv_try('SELECT public.pwa_review_items_v1(NULL)') NOT LIKE '42501 %' THEN RAISE EXCEPTION 'NULL actor accepted'; END IF;

 -- D. The answer. The first takes the slot; the same request again changes nothing.
 got:=public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i1,r1,'yes'));
 IF got<>jsonb_build_object('status','waiting','requestId',r1) OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i1 AND decision_request_id=r1::uuid AND decision_code='yes'
   AND decision_actor='RV-P1' AND decision_borrower_id IS NULL AND decision_requested_at IS NOT NULL AND decision_outcome IS NULL AND state='open') THEN RAISE EXCEPTION 'first answer %',got; END IF;
 SELECT xmin INTO version FROM public.pwa_review_items WHERE id=i1;
 -- (A read of the table sees the statement's snapshot, so every row check is its own statement after the call.)
 IF public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i1,r1,'yes'))<>got THEN RAISE EXCEPTION 'replay differs'; END IF;
 IF (SELECT xmin FROM public.pwa_review_items WHERE id=i1)<>version THEN RAISE EXCEPTION 'replay changed the slot'; END IF;
 item:=public.pwa_review_items_v1(two,i1)->'item'->'decision';
 IF item-'requestedAt'<>'{"state":"waiting","code":"yes","outcome":null,"completedAt":null,"by":{"partnerId":"RV-P1","name":"Reviewer One"},"mine":false}'::jsonb
  OR public.pwa_review_items_v1(one,i1)->'item'->'decision'->'mine'<>'true'::jsonb THEN RAISE EXCEPTION 'waiting decision %',item; END IF;
 -- A second reviewer is late; the same request ID under another actor, answer or item is refused.
 got:=public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(i1,r2,'reject'));
 IF got<>'{"status":"already_decided","decidedBy":{"partnerId":"RV-P1","name":"Reviewer One"},"channel":"app"}'::jsonb THEN RAISE EXCEPTION 'second answer %',got; END IF;
 IF pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',two,pg_temp.rv_answer(i1,r1,'yes')))<>'22023 invalid_request'
  OR pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,pg_temp.rv_answer(i1,r1,'reject')))<>'22023 invalid_request'
  OR pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,pg_temp.rv_answer(h1,r1,'reject')))<>'22023 invalid_request' THEN RAISE EXCEPTION 'request ID reuse accepted'; END IF;
 IF (SELECT xmin FROM public.pwa_review_items WHERE id=i1)<>version OR EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=h1 AND decision_request_id IS NOT NULL) THEN RAISE EXCEPTION 'request ID reuse changed a slot'; END IF;
 -- Malformed answers and a missing item.
 FOREACH body IN ARRAY ARRAY['not json','{}',pg_temp.rv_answer(i1,'not-a-uuid','yes'),pg_temp.rv_answer('x',r6,'yes'),pg_temp.rv_answer(i1,r6,'YES'),pg_temp.rv_answer(i1,r6,''),pg_temp.rv_answer(i1,r6,'1 0'),
   pg_temp.rv_answer(i1,r6,repeat('a',17)),pg_temp.rv_answer(i1,r6,'yes',''),jsonb_build_object('command',jsonb_build_object('schemaVersion',1,'itemId',i1,'requestId',r6,'code','yes','environment','dev'))::text,
   jsonb_build_object('command',jsonb_build_object('schemaVersion',1,'itemId',i1,'requestId',r6))::text] LOOP
  IF pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,body))<>'22023 invalid_request' THEN RAISE EXCEPTION 'malformed answer accepted: %',body; END IF;
 END LOOP;
 IF pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,pg_temp.rv_answer(i6,r6,'yes')))<>'P0002 not_found' THEN RAISE EXCEPTION 'missing item'; END IF;

 -- E. The waiting list and what the table knows.
 got:=public.pwa_waiting_review_decisions_v1();
 IF (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(got) k)<>ARRAY['decisions','known'] OR jsonb_array_length(got->'decisions')<>1
  OR (got->'decisions'->0)-'requestedAt'<>jsonb_build_object('itemId',i1,'requestId',r1,'code','yes','borrowerId',NULL,'actorPartnerId','RV-P1')
  OR got->'decisions'->0->>'requestedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' THEN RAISE EXCEPTION 'waiting list %',got->'decisions'; END IF;
 -- known: the open items, then the items closed in the last 7 days (i2 left the window), with 16 hex of the digest.
 IF (SELECT array_agg(v->>'id' ORDER BY o) FROM jsonb_array_elements(got->'known') WITH ORDINALITY x(v,o) WHERE (v->>'open')::boolean) IS DISTINCT FROM ARRAY[i1,h1]
  OR jsonb_array_length(got->'known')<>3 OR got->'known' @> jsonb_build_array(jsonb_build_object('id',i2))
  OR NOT got->'known' @> jsonb_build_array(jsonb_build_object('id',h2,'sha',repeat('0',16),'open',false))
  OR NOT got->'known' @> jsonb_build_array(jsonb_build_object('id',i1,'open',true,'sha',(SELECT left(payload_sha256,16) FROM public.pwa_review_items WHERE id=i1))) THEN RAISE EXCEPTION 'known %',got->'known'; END IF;

 -- F. The outcome. Another request ID, an empty slot or a missing item: unknown, nothing changes.
 IF public.pwa_complete_review_decision_v1(pg_temp.rv_done(i1,r2,'accepted'))<>'{"status":"unknown"}'::jsonb OR public.pwa_complete_review_decision_v1(pg_temp.rv_done(h1,r1,'accepted'))<>'{"status":"unknown"}'::jsonb
  OR public.pwa_complete_review_decision_v1(pg_temp.rv_done(i6,r1,'accepted'))<>'{"status":"unknown"}'::jsonb THEN RAISE EXCEPTION 'unknown outcome differs'; END IF;
 IF (SELECT xmin FROM public.pwa_review_items WHERE id=i1)<>version THEN RAISE EXCEPTION 'unknown outcome changed a row'; END IF;
 FOREACH body IN ARRAY ARRAY['not json','{}',pg_temp.rv_done(i1,r1,'ok'),pg_temp.rv_done(i1,r1,'refused'),pg_temp.rv_done(i1,r1,'refused:lower'),pg_temp.rv_done(i1,'x','accepted'),pg_temp.rv_done('x',r1,'accepted'),
   jsonb_build_object('command',jsonb_build_object('schemaVersion',1,'itemId',i1,'requestId',r1,'outcome','accepted','environment','dev'))::text] LOOP
  IF pg_temp.rv_try(format('SELECT public.pwa_complete_review_decision_v1(%L)',body))<>'22023 invalid_request' THEN RAISE EXCEPTION 'malformed outcome accepted: %',body; END IF;
 END LOOP;
 -- Refused: completed; the state stays open; a second report is a replay with the first outcome.
 got:=public.pwa_complete_review_decision_v1(pg_temp.rv_done(i1,r1,'refused:APPROVING_PARTNER_CHANGED'));
 IF got<>'{"status":"completed","outcome":"refused:APPROVING_PARTNER_CHANGED"}'::jsonb OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i1 AND state='open' AND decision_outcome='refused:APPROVING_PARTNER_CHANGED' AND decision_completed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'refused outcome %',got; END IF;
 IF public.pwa_complete_review_decision_v1(pg_temp.rv_done(i1,r1,'accepted'))<>'{"status":"completed","outcome":"refused:APPROVING_PARTNER_CHANGED","replayed":true}'::jsonb THEN RAISE EXCEPTION 'outcome replay differs'; END IF;
 IF public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i1,r1,'yes'))<>jsonb_build_object('status','refused','requestId',r1,'outcome','refused:APPROVING_PARTNER_CHANGED')
  THEN RAISE EXCEPTION 'refused replay differs'; END IF;
 IF public.pwa_review_items_v1(one,i1)->'item'->'decision'->>'state'<>'refused' OR jsonb_array_length(public.pwa_waiting_review_decisions_v1()->'decisions')<>0 THEN RAISE EXCEPTION 'refused decision read differs'; END IF;
 -- The slot is free again after a refusal: the next answer takes it; once accepted it stays taken while the item is open.
 got:=public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(i1,r2,'reject'));
 IF got<>jsonb_build_object('status','waiting','requestId',r2) OR NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i1 AND decision_request_id=r2::uuid AND decision_actor='RV-P2' AND decision_code='reject'
   AND decision_outcome IS NULL AND decision_completed_at IS NULL) THEN RAISE EXCEPTION 'slot after a refusal %',got; END IF;
 IF public.pwa_complete_review_decision_v1(pg_temp.rv_done(i1,r1,'accepted'))<>'{"status":"unknown"}'::jsonb THEN RAISE EXCEPTION 'the replaced request was completed'; END IF;
 IF public.pwa_complete_review_decision_v1(pg_temp.rv_done(i1,r2,'accepted'))<>'{"status":"completed","outcome":"accepted"}'::jsonb
  OR public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(i1,r2,'reject'))<>jsonb_build_object('status','accepted','requestId',r2,'outcome','accepted')
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i1,r3,'yes'))<>'{"status":"already_decided","decidedBy":{"partnerId":"RV-P2","name":"Reviewer Two"},"channel":"app"}'::jsonb THEN RAISE EXCEPTION 'accepted slot differs'; END IF;
 IF public.pwa_review_items_v1(two,i1)->'item'->'decision'->>'state'<>'accepted' OR public.pwa_review_items_v1(two,i1)->'item'->>'state'<>'open' THEN RAISE EXCEPTION 'accepted decision read differs'; END IF;
 -- The put closes the item: the answer of a closed item names who decided as the agent projected it; the replay still answers.
 PERFORM public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i1,'approve',pg_temp.rv_payload(ARRAY[]::text[],'{"decided":{"partnerId":"RV-P2","name":"Reviewer Two","channel":"app"},"result":{"status":"POSTED"}}'),'closed',false,clock_timestamp(),NULL,clock_timestamp()))));
 IF public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i1,r3,'yes'))<>'{"status":"already_decided","decidedBy":{"partnerId":"RV-P2","name":"Reviewer Two"},"channel":"app"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h2,r3,'reject'))<>'{"status":"already_decided","decidedBy":{"partnerId":"RV-P2","name":"Reviewer Two"},"channel":"instagram"}'::jsonb
  OR public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(i1,r2,'reject'))->>'status'<>'accepted' THEN RAISE EXCEPTION 'closed item answer differs'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i1 AND state='closed' AND decision_request_id=r2::uuid AND decision_outcome='accepted') THEN RAISE EXCEPTION 'closed item row differs'; END IF;

 -- G. Refusals of a free slot, in the order closed, expired, answers off, code, designation.
 PERFORM public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(
  pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes','reject','designate'],'{"designationOpen":true}')),
  pg_temp.rv_item(i4,'approve',pg_temp.rv_payload(yes_no,'{"answerable":false}'),'open',false,clock_timestamp()-interval '25 hours',clock_timestamp()-interval '1 hour'),
  pg_temp.rv_item(i5,'close',pg_temp.rv_payload(yes_no,'{"answerable":false}')),
  pg_temp.rv_item(h3,'hold',pg_temp.rv_payload(ARRAY['reject','designate'])),
  pg_temp.rv_item(i6,'approve',pg_temp.rv_payload(ARRAY[]::text[],'{"result":{"status":"EXPIRED"}}'),'closed',false,clock_timestamp()-interval '25 hours',clock_timestamp()-interval '1 hour',clock_timestamp()))));
 IF public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i6,r3,'yes'))<>'{"status":"already_decided","decidedBy":null,"channel":null}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i4,r3,'yes'))<>'{"status":"expired"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i5,r3,'yes'))<>'{"status":"answers_off"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i3,r3,'no'))<>'{"status":"rejected","code":"code_not_offered"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h1,r3,'yes'))<>'{"status":"rejected","code":"code_not_offered"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(i3,r3,'designate','RV-B1'))<>'{"status":"rejected","code":"designation_closed"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h3,r3,'designate','RV-B1'))<>'{"status":"rejected","code":"designation_closed"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h1,r3,'designate','RV-B2'))<>'{"status":"rejected","code":"borrower_not_eligible"}'::jsonb
  OR public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h1,r3,'designate','RV-GONE'))<>'{"status":"rejected","code":"borrower_not_eligible"}'::jsonb
  OR pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,pg_temp.rv_answer(h1,r3,'designate')))<>'22023 invalid_request'
  OR pg_temp.rv_try(format('SELECT public.pwa_request_review_decision_v1(%L,%L)',one,pg_temp.rv_answer(h1,r3,'reject','RV-B1')))<>'22023 invalid_request' THEN RAISE EXCEPTION 'a refusal differs'; END IF;
 IF EXISTS(SELECT 1 FROM public.pwa_review_items WHERE decision_request_id=r3::uuid) THEN RAISE EXCEPTION 'a refusal took a slot'; END IF;
 -- Naming a borrower on an open hold; an options answer with a number.
 IF public.pwa_request_review_decision_v1(one,pg_temp.rv_answer(h1,r3,'designate','RV-B1'))<>jsonb_build_object('status','waiting','requestId',r3)
  THEN RAISE EXCEPTION 'designate differs'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=h1 AND decision_code='designate' AND decision_borrower_id='RV-B1' AND decision_actor='RV-P1') THEN RAISE EXCEPTION 'designate row differs'; END IF;
 PERFORM public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(repeat('9',64),'options',pg_temp.rv_payload(ARRAY['1','2','2 3','reject'])))));
 IF public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(repeat('9',64),r4,'2 3'))<>jsonb_build_object('status','waiting','requestId',r4)
  OR public.pwa_request_review_decision_v1(two,pg_temp.rv_answer(i3,r5,'yes'))<>jsonb_build_object('status','waiting','requestId',r5) THEN RAISE EXCEPTION 'options answer differs'; END IF;
 got:=public.pwa_waiting_review_decisions_v1()->'decisions';
 IF (SELECT array_agg(v->>'requestId' ORDER BY o) FROM jsonb_array_elements(got) WITH ORDINALITY x(v,o)) IS DISTINCT FROM ARRAY[r3,r4,r5] OR got->0->>'borrowerId'<>'RV-B1' OR got->1->>'code'<>'2 3' THEN
  RAISE EXCEPTION 'waiting list order %',got; END IF;
 -- A put that changes a waiting item keeps its slot.
 PERFORM public.pwa_put_review_items_v1(pg_temp.rv_put(jsonb_build_array(pg_temp.rv_item(i3,'approve',pg_temp.rv_payload(ARRAY['yes'],'{"flags":{"updated":true}}')))));
 IF NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE id=i3 AND decision_request_id=r5::uuid AND decision_outcome IS NULL AND payload->'codes'='["yes"]'::jsonb) THEN RAISE EXCEPTION 'the put touched the slot'; END IF;

 -- H. The event insert: a repeat, an item that is not open and an unknown item insert nothing; a malformed ID is refused.
 IF public.pwa_notify_review_requested_v1(h1) OR public.pwa_notify_review_requested_v1(i6) OR public.pwa_notify_review_requested_v1(repeat('8',64))
  OR pg_temp.rv_try('SELECT public.pwa_notify_review_requested_v1(''x'')')<>'22023 invalid_request' OR pg_temp.rv_try('SELECT public.pwa_notify_review_requested_v1(NULL)')<>'22023 invalid_request' THEN
  RAISE EXCEPTION 'event insert repeat or refusal differs'; END IF;
 IF NOT public.pwa_notify_review_requested_v1(i3) OR public.pwa_notify_review_requested_v1(i3) THEN RAISE EXCEPTION 'event insert for an open item without one differs'; END IF;
END $$;
RESET SESSION AUTHORIZATION;

-- I. The events as stored: one per new open item with notify (i1, h1) plus the direct insert (i3); no actor; none for the
-- item without notify (i2), the closed inserts or a changed item. The table is not in the change log.
DO $$ DECLARE got text; BEGIN
 SELECT string_agg(left(source_id,14)||'|'||event_type||'|'||source_kind||'|'||source_version||'|'||(dedupe_key='review.requested:'||source_id)::text||'|'||coalesce(actor_partner_id,'∅')||'|'||coalesce(actor_login_email,'∅'),';' ORDER BY source_id COLLATE "C")
  INTO got FROM public.pwa_notification_events WHERE source_kind='review';
 IF got IS DISTINCT FROM 'aaaaaaaaaaaaaa|review.requested|review|1|true|∅|∅;cccccccccccccc|review.requested|review|1|true|∅|∅;receipt-held:1|review.requested|review|1|true|∅|∅' THEN RAISE EXCEPTION 'review events: %',got; END IF;
 IF EXISTS(SELECT 1 FROM public.pwa_row_changes WHERE seq>(SELECT seq FROM rv_mark) AND table_name='pwa_review_items') THEN RAISE EXCEPTION 'review items reached the change log'; END IF;
END $$;

-- J. Only the application capability inserts the event: the notify API capability and the notify owner's members are refused.
CREATE ROLE v158_review_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_notify_api_dev TO v158_review_api WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT USAGE ON SCHEMA public TO v158_review_api;
SET SESSION AUTHORIZATION v158_review_api;
DO $$ BEGIN
 IF pg_temp.rv_try(format('SELECT public.pwa_notify_review_requested_v1(%L)',repeat('c',64))) NOT LIKE '42501 %'
  OR pg_temp.rv_try('SELECT public.pwa_waiting_review_decisions_v1()') NOT LIKE '42501 %' OR pg_temp.rv_try('SELECT 1 FROM public.pwa_review_items LIMIT 1') NOT LIKE '42501 %' THEN
  RAISE EXCEPTION 'the notify API capability reached the review items'; END IF;
END $$;
RESET SESSION AUTHORIZATION;
-- The definer refuses a session that is not the application capability even with EXECUTE (here: postgres, a member of everything).
DO $$ BEGIN
 IF pg_temp.rv_try(format('SELECT public.pwa_notify_review_requested_v1(%L)',repeat('c',64))) NOT LIKE '42501 %' THEN RAISE EXCEPTION 'the event insert accepted a session outside the application capability'; END IF;
END $$;

-- K. The table's own checks.
DO $$ DECLARE bad text; base text:=$q$INSERT INTO public.pwa_review_items(id,kind,state,created_at,closed_at,payload,payload_sha256,decision_request_id,decision_code,decision_actor,decision_requested_at,decision_borrower_id,decision_outcome,decision_completed_at) VALUES($q$; BEGIN
 FOREACH bad IN ARRAY ARRAY[
  $q$'short','approve','open',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'other','open',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','waiting',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','closed',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),now(),'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'[]',repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,jsonb_build_object('x',repeat('x',32768)),repeat('0',64),NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}','abc',NULL,NULL,NULL,NULL,NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),gen_random_uuid(),'yes',NULL,now(),NULL,NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,'RV-B1',NULL,NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),NULL,NULL,NULL,NULL,NULL,'accepted',now())$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),gen_random_uuid(),'yes','RV-P1',now(),NULL,'accepted',NULL)$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),gen_random_uuid(),'yes','RV-P1',now(),NULL,'done',now())$q$,
  $q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),gen_random_uuid(),repeat('a',17),'RV-P1',now(),NULL,NULL,NULL)$q$] LOOP
  IF pg_temp.rv_try(base||bad) NOT LIKE '23514 %' THEN RAISE EXCEPTION 'table check accepted: % (%)',bad,pg_temp.rv_try(base||bad); END IF;
 END LOOP;
 -- One request ID, one item.
 IF pg_temp.rv_try(base||$q$repeat('7',64),'approve','open',now(),NULL,'{}',repeat('0',64),'33333333-3333-4333-8333-333333333333','yes','RV-P1',now(),NULL,NULL,NULL)$q$) NOT LIKE '23505 %' THEN RAISE EXCEPTION 'request ID is not unique'; END IF;
 -- No foreign key: a Partner or a Borrower an item names can go.
 DELETE FROM "Borrowers" WHERE "Row ID"='RV-B1'; DELETE FROM "Partners" WHERE "Row ID"='RV-P1';
 IF NOT EXISTS(SELECT 1 FROM public.pwa_review_items WHERE decision_borrower_id='RV-B1' AND decision_actor='RV-P1') THEN RAISE EXCEPTION 'a projection row went with its Partner or Borrower'; END IF;
END $$;
SELECT 'Review items regression passed' AS result;
ROLLBACK;
