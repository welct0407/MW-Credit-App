-- V99 (R080), V100 (R081) and V103 (R089): the push content facts RPCs under the real roles, at the migration head, in a disposable
-- loopback cluster. One rolled-back transaction with synthetic rows: each event type, Thai/English/unset
-- recipient language, a missing and a deleted source row (found=false), the result shape (no actor column), the V88
-- lease fence, and the
-- capability boundary (only mw_notify_dispatch_dev executes; the API capability and other roles are denied).
-- V158 (R202): the review request (section E): eligibility, pwa_notify_content_v5 and pwa_notify_history_content_v2.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal') OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
  RAISE EXCEPTION 'Disposable loopback database required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.pwa_notify_content_v1(uuid,bigint)'::regprocedure
  AND prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig)) THEN
  RAISE EXCEPTION 'Content RPC ownership/security drift'; END IF;
END $$;
\ir Test-CashAccountFixtures.sql
-- V100 (R081): English recipients get "Description" (the English name) only, trimmed; blank or null gives no name.
INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES('NC-B','สมชาย ใจดี',E' Somchai Jaidee\t'),('NC-B2','สมหญิง ว่าง',E'  \t \n'),('NC-B3','สมศักดิ์ ไม่มี',NULL);
INSERT INTO "Partners"("Row ID","Partner Role","Partner Name","Login Email","Email","Language Preference") VALUES
 ('NC-ACTOR','A','นก','nc-actor@example.invalid','nc-actor@example.invalid',NULL),
 ('NC-TH','B','Thai recipient','nc-th@example.invalid','nc-th@example.invalid','ไทย'),
 ('NC-EN','B','English recipient','nc-en@example.invalid','nc-en@example.invalid','English'),
 ('NC-NONE','B','Unset recipient','nc-none@example.invalid','nc-none@example.invalid',NULL);
INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('NC-CA','NC-ACTOR',current_date-30,'Contribution',50000::money);
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled")
 VALUES('CI-LISA','NC-L','NC-B',current_date-10,20000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false),
       ('CI-LISA','NC-L2','NC-B',current_date-10,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false),
       ('CI-LISA','NC-L3','NC-B2',current_date-10,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false),
       ('CI-LISA','NC-L4','NC-B3',current_date-10,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false);
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('NC-C','NC-L',current_date-2,4900::money,100::money);
INSERT INTO "Payments"("Row ID","Ref Borrower","Status","Amount Received","Payment Date","Allocation Method","Ref Target Charge","Ref Received By Cash Account")
 VALUES('NC-P','NC-B','Processing',5000::money,current_date,'Lump Sum',NULL,'CI-DAD');
CREATE TEMP TABLE nc_case(name text PRIMARY KEY,delivery uuid,generation bigint) ON COMMIT DROP;
GRANT SELECT ON nc_case TO PUBLIC;
DO $$
DECLARE c record; e uuid; s uuid; d uuid; n integer:=0;
BEGIN
 FOR c IN SELECT * FROM (VALUES
   ('payment-th','payment.posted','payment','NC-P','NC-ACTOR','NC-TH','leased'),
   ('payment-en','payment.posted','payment','NC-P','NC-ACTOR','NC-EN','leased'),
   ('created-none','loan.created','loan','NC-L','NC-ACTOR','NC-NONE','leased'),
   ('closed-th','loan.closed','loan','NC-L',NULL,'NC-TH','leased'),
   ('missing-en','payment.posted','payment','NC-GONE','NC-ACTOR','NC-EN','leased'),
   ('deleted-th','loan.created','loan','NC-L2','NC-ACTOR','NC-TH','leased'),
   ('blank-en','loan.created','loan','NC-L3','NC-ACTOR','NC-EN','leased'),
   ('blank-th','loan.created','loan','NC-L3','NC-ACTOR','NC-TH','leased'),
   ('null-none','loan.created','loan','NC-L4','NC-ACTOR','NC-NONE','leased'),
   ('null-th','loan.created','loan','NC-L4','NC-ACTOR','NC-TH','leased'),
   ('pending-en','loan.created','loan','NC-L','NC-ACTOR','NC-EN','pending')) v(name,kind,source_kind,source_id,actor,recipient,state) LOOP
  n:=n+1;
  INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version,actor_partner_id,actor_login_email)
  VALUES('NC-'||c.name,c.kind,c.source_kind,c.source_id,'v1',c.actor,CASE WHEN c.actor IS NULL THEN NULL ELSE 'nc-actor@example.invalid' END) RETURNING event_id INTO e;
  INSERT INTO public.pwa_push_subscriptions(issuer,subject,partner_id,endpoint_hash,endpoint,p256dh,auth)
  VALUES('https://securetoken.google.com/clever-oasis-508610-n7','nc-'||c.name,c.recipient,encode(sha256(convert_to('nc-'||c.name,'UTF8')),'hex'),'https://fcm.googleapis.com/fcm/send/nc-'||c.name,'synthetic','synthetic') RETURNING subscription_id INTO s;
  INSERT INTO public.pwa_notification_deliveries(event_id,channel,destination_key,recipient_partner_id,subscription_id,subscription_version,state,lease_generation,lease_expires_at)
  VALUES(e,'web-push',encode(sha256(convert_to('nc-'||c.name,'UTF8')),'hex'),c.recipient,s,1,c.state,CASE WHEN c.state='leased' THEN 3 ELSE 0 END,CASE WHEN c.state='leased' THEN clock_timestamp()+interval '60 seconds' END) RETURNING delivery_id INTO d;
  INSERT INTO nc_case VALUES(c.name,d,CASE WHEN c.state='leased' THEN 3 ELSE 0 END);
 END LOOP;
 IF n<>11 THEN RAISE EXCEPTION 'fixture rows missing'; END IF;
END $$;
-- The source row of one event is deleted after capture.
DELETE FROM "Loans" WHERE "Row ID"='NC-L2';
CREATE ROLE v99_content_dispatch LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_notify_dispatch_dev TO v99_content_dispatch WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE ROLE v99_content_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_notify_api_dev TO v99_content_api WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT USAGE ON SCHEMA public TO v99_content_dispatch,v99_content_api;

-- The result carries no actor (owner decision: two users, the actor adds nothing).
DO $$ BEGIN
 IF (SELECT array_agg(u.n ORDER BY u.o) FROM pg_proc p,unnest(p.proargnames,p.proargmodes) WITH ORDINALITY u(n,m,o) WHERE p.oid='public.pwa_notify_content_v1(uuid,bigint)'::regprocedure AND u.m='t')
  IS DISTINCT FROM ARRAY['found','event_type','language','borrower_name','amount']::text[] THEN RAISE EXCEPTION 'Content RPC result columns differ'; END IF;
END $$;

-- A. Facts per case as the dispatch capability.
SET SESSION AUTHORIZATION v99_content_dispatch;
DO $$
DECLARE c record; got text; expected text;
BEGIN
 FOR c IN SELECT k.name,k.delivery,k.generation,x.expected FROM nc_case k JOIN (VALUES
   ('payment-th','t|payment.posted|th|สมชาย ใจดี|5000'),
   ('payment-en','t|payment.posted|en|Somchai Jaidee|5000'),
   ('created-none','t|loan.created|en|Somchai Jaidee|20000'),
   ('blank-en','t|loan.created|en|∅|1000'),
   ('blank-th','t|loan.created|th|สมหญิง ว่าง|1000'),
   ('null-none','t|loan.created|en|∅|1000'),
   ('null-th','t|loan.created|th|สมศักดิ์ ไม่มี|1000'),
   ('closed-th','t|loan.closed|th|สมชาย ใจดี|20000'),
   ('missing-en','f|payment.posted|en|∅|∅'),
   ('deleted-th','f|loan.created|th|∅|∅'),
   ('pending-en','none')) x(name,expected) USING(name) LOOP
  SELECT coalesce(string_agg(concat_ws('|',CASE WHEN r.found THEN 't' ELSE 'f' END,r.event_type,r.language,coalesce(r.borrower_name,'∅'),coalesce(trim_scale(r.amount)::text,'∅')),';'),'none')
   INTO got FROM public.pwa_notify_content_v1(c.delivery,c.generation) r;
  IF got IS DISTINCT FROM c.expected THEN RAISE EXCEPTION 'Content facts for % differ: % (expected %)',c.name,got,c.expected; END IF;
 END LOOP;
 -- Lease fence: a stale generation or an unknown delivery returns no row.
 IF EXISTS(SELECT 1 FROM nc_case k,LATERAL public.pwa_notify_content_v1(k.delivery,k.generation-1) WHERE k.name='payment-th') THEN RAISE EXCEPTION 'Stale lease generation returned content'; END IF;
 IF EXISTS(SELECT 1 FROM public.pwa_notify_content_v1(gen_random_uuid(),3)) THEN RAISE EXCEPTION 'Unknown delivery returned content'; END IF;
 -- The capability itself reads no source table directly.
 BEGIN PERFORM 1 FROM public."Payments" LIMIT 1; RAISE EXCEPTION 'dispatch capability read Payments directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;

-- B. An expired lease returns no row.
UPDATE public.pwa_notification_deliveries SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE delivery_id=(SELECT delivery FROM nc_case WHERE name='payment-en');
SET SESSION AUTHORIZATION v99_content_dispatch;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM nc_case k,LATERAL public.pwa_notify_content_v1(k.delivery,k.generation) WHERE k.name='payment-en') THEN RAISE EXCEPTION 'Expired lease returned content'; END IF;
END $$;
RESET SESSION AUTHORIZATION;

-- C. Other capabilities are denied: no EXECUTE for the API capability or the application role.
SET SESSION AUTHORIZATION v99_content_api;
DO $$ BEGIN
 BEGIN PERFORM public.pwa_notify_content_v1((SELECT delivery FROM nc_case WHERE name='payment-th'),3); RAISE EXCEPTION 'API capability executed the content RPC';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
 IF has_function_privilege('mw_notify_api_dev','public.pwa_notify_content_v1(uuid,bigint)','EXECUTE') OR has_function_privilege('mw_app_dev','public.pwa_notify_content_v1(uuid,bigint)','EXECUTE')
  OR has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_notify_content_v1(uuid,bigint)','EXECUTE')
  OR NOT has_function_privilege('mw_notify_dispatch_dev','public.pwa_notify_content_v1(uuid,bigint)','EXECUTE') THEN RAISE EXCEPTION 'Content RPC EXECUTE must be the dispatch capability only'; END IF;
END $$;

-- D. V103 (R089): history content for a page of events, as the API capability with the caller as recipient. Same facts
-- as the leased-delivery RPC (any delivery state); another partner's event is absent; over 26 ids or NULL is refused.
CREATE TEMP TABLE nc_event ON COMMIT DROP AS SELECT k.name,d.event_id FROM nc_case k JOIN public.pwa_notification_deliveries d ON d.delivery_id=k.delivery;
GRANT SELECT ON nc_event TO PUBLIC;
SET SESSION AUTHORIZATION v99_content_api;
DO $$
DECLARE th jsonb:=jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','nc-th','partnerId','NC-TH','loginEmail','nc-th@example.invalid');
 en jsonb:=jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','nc-en','partnerId','NC-EN','loginEmail','nc-en@example.invalid');
 got text; ids uuid[];
BEGIN
 SELECT array_agg(event_id) INTO ids FROM nc_event;
 SELECT string_agg(concat_ws('|',k.name,CASE WHEN r.found THEN 't' ELSE 'f' END,r."eventType",r.language,coalesce(r."borrowerName",'∅'),coalesce(trim_scale(r.amount)::text,'∅')),';' ORDER BY k.name)
  INTO got FROM public.pwa_notify_history_content_v1(th,ids||ids) r JOIN nc_event k ON k.event_id=r."eventId";
 IF got IS DISTINCT FROM 'blank-th|t|loan.created|th|สมหญิง ว่าง|1000;closed-th|t|loan.closed|th|สมชาย ใจดี|20000;deleted-th|f|loan.created|th|∅|∅;null-th|t|loan.created|th|สมศักดิ์ ไม่มี|1000;payment-th|t|payment.posted|th|สมชาย ใจดี|5000' THEN
  RAISE EXCEPTION 'Thai history content differs: %',got; END IF;
 SELECT string_agg(concat_ws('|',k.name,CASE WHEN r.found THEN 't' ELSE 'f' END,r."eventType",r.language,coalesce(r."borrowerName",'∅'),coalesce(trim_scale(r.amount)::text,'∅')),';' ORDER BY k.name)
  INTO got FROM public.pwa_notify_history_content_v1(en,ids) r JOIN nc_event k ON k.event_id=r."eventId";
 IF got IS DISTINCT FROM 'blank-en|t|loan.created|en|∅|1000;missing-en|f|payment.posted|en|∅|∅;payment-en|t|payment.posted|en|Somchai Jaidee|5000;pending-en|t|loan.created|en|Somchai Jaidee|20000' THEN
  RAISE EXCEPTION 'English history content differs: %',got; END IF;
 BEGIN PERFORM public.pwa_notify_history_content_v1(th,array_fill(gen_random_uuid(),ARRAY[27])); RAISE EXCEPTION 'over-page request accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_request' THEN RAISE; END IF; END;
 BEGIN PERFORM public.pwa_notify_history_content_v1(th,NULL); RAISE EXCEPTION 'NULL request accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_request' THEN RAISE; END IF; END;
END $$;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION v99_content_dispatch;
DO $$ BEGIN
 BEGIN PERFORM public.pwa_notify_history_content_v1('{}'::jsonb,ARRAY[]::uuid[]); RAISE EXCEPTION 'dispatch capability executed the history content RPC';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
 IF has_function_privilege('mw_app_dev','public.pwa_notify_history_content_v1(jsonb,uuid[])','EXECUTE')
  OR has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_notify_history_content_v1(jsonb,uuid[])','EXECUTE')
  OR NOT has_function_privilege('mw_notify_api_dev','public.pwa_notify_history_content_v1(jsonb,uuid[])','EXECUTE') THEN RAISE EXCEPTION 'History content RPC EXECUTE must be the API capability only'; END IF;
END $$;
-- E. V158 (R202): a review request. Eligibility: every current reviewer's subscription while the item is open, not
-- expired and the event is younger than 24 hours, with no actor; other event types keep their actor rule. Content
-- (pwa_notify_content_v5, pwa_notify_history_content_v2): the composed notice of the recipient's language in the name
-- slot, found = the item exists, amount and rebate columns null.
INSERT INTO "Partners"("Row ID","Partner Role","Partner Name","Login Email","Email","Language Preference","AI Reviewer","IG Integration Enabled") VALUES
 ('NC-RV1','A','Reviewer Thai','nc-rv1@example.invalid','nc-rv1@example.invalid','ไทย',true,true),
 ('NC-RV2','B','Reviewer English','nc-rv2@example.invalid','nc-rv2@example.invalid','English',true,true),
 ('NC-RV3','B','Reviewer off','nc-rv3@example.invalid','nc-rv3@example.invalid','English',true,false);
INSERT INTO public.pwa_review_items(id,kind,state,created_at,expires_at,closed_at,payload,payload_sha256)
SELECT v.id,'approve',v.state,clock_timestamp(),v.expires,CASE WHEN v.state='closed' THEN clock_timestamp() END,
 jsonb_build_object('answerable',true,'codes','["yes","reject"]'::jsonb,'notice',jsonb_build_object('en','Slip 1,100 from Somchai K.: approval needed','th','สลิป 1,100 จากสมชาย: รออนุมัติ')),repeat('0',64)
FROM (VALUES (repeat('a',64),'open',clock_timestamp()+interval '1 hour'),(repeat('b',64),'closed',clock_timestamp()+interval '1 hour'),(repeat('c',64),'open',clock_timestamp()-interval '1 second'),
  ('receipt-held:'||repeat('d',64)||':'||repeat('e',16),'open',NULL::timestamptz)) v(id,state,expires);
CREATE TEMP TABLE nc_review(name text PRIMARY KEY,event_id uuid,subscription_id uuid,delivery uuid) ON COMMIT DROP;
GRANT SELECT ON nc_review TO PUBLIC;
DO $$
DECLARE c record; e uuid; s uuid; d uuid;
BEGIN
 -- Subscriptions first (a subscription receives events that occur after it was created).
 FOR c IN SELECT * FROM (VALUES ('NC-RV1'),('NC-RV2'),('NC-RV3'),('NC-EN'),('NC-ACTOR')) v(partner) LOOP
  INSERT INTO public.pwa_push_subscriptions(issuer,subject,partner_id,endpoint_hash,endpoint,p256dh,auth,created_at)
  VALUES('https://securetoken.google.com/clever-oasis-508610-n7','nc-review-'||c.partner,c.partner,encode(sha256(convert_to('nc-review-'||c.partner,'UTF8')),'hex'),'https://fcm.googleapis.com/fcm/send/nc-review-'||c.partner,'synthetic','synthetic',clock_timestamp()-interval '3 days')
  RETURNING subscription_id INTO s;
  INSERT INTO nc_review(name,subscription_id) VALUES('sub:'||c.partner,s);
 END LOOP;
 FOR c IN SELECT * FROM (VALUES ('open',repeat('a',64)),('closed',repeat('b',64)),('expired',repeat('c',64)),('hold','receipt-held:'||repeat('d',64)||':'||repeat('e',16)),('gone',repeat('f',64))) v(name,item) LOOP
  INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version) VALUES('review.requested:'||c.item,'review.requested','review',c.item,'1') RETURNING event_id INTO e;
  INSERT INTO nc_review(name,event_id) VALUES('event:'||c.name,e);
 END LOOP;
 INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version,actor_partner_id,actor_login_email) VALUES('NC-review-payment','payment.posted','payment','NC-P','v1','NC-ACTOR','nc-actor@example.invalid') RETURNING event_id INTO e;
 INSERT INTO nc_review(name,event_id) VALUES('event:payment',e);
 -- Leased deliveries of the open item for the Thai and the English reviewer, and of the missing item.
 FOR c IN SELECT * FROM (VALUES ('lease:th','open','NC-RV1'),('lease:en','open','NC-RV2'),('lease:hold','hold','NC-RV2'),('lease:gone','gone','NC-RV1')) v(name,event,partner) LOOP
  INSERT INTO public.pwa_notification_deliveries(event_id,channel,destination_key,recipient_partner_id,subscription_id,subscription_version,state,lease_generation,lease_expires_at)
  SELECT (SELECT event_id FROM nc_review WHERE name='event:'||c.event),'web-push',encode(sha256(convert_to('nc-review-'||c.partner,'UTF8')),'hex'),c.partner,(SELECT subscription_id FROM nc_review WHERE name='sub:'||c.partner),1,'leased',3,clock_timestamp()+interval '60 seconds'
  RETURNING delivery_id INTO d;
  INSERT INTO nc_review(name,delivery) VALUES(c.name,d);
 END LOOP;
END $$;
CREATE FUNCTION pg_temp.nc_eligible(event text, partner text) RETURNS boolean LANGUAGE sql AS
 $$SELECT public.pwa_notify_eligible_v1((SELECT event_id FROM nc_review WHERE name='event:'||event),(SELECT subscription_id FROM nc_review WHERE name='sub:'||partner))$$;
DO $$ DECLARE got text; BEGIN
 -- Reviewers only; an item that is closed, expired or gone sends nothing.
 SELECT string_agg(e||'/'||p||'='||pg_temp.nc_eligible(e,p)::text,' ' ORDER BY e,p) INTO got FROM unnest(ARRAY['open','hold','closed','expired','gone']) e,unnest(ARRAY['NC-RV1','NC-RV2','NC-RV3','NC-EN']) p;
 IF got IS DISTINCT FROM 'closed/NC-EN=false closed/NC-RV1=false closed/NC-RV2=false closed/NC-RV3=false expired/NC-EN=false expired/NC-RV1=false expired/NC-RV2=false expired/NC-RV3=false '
  ||'gone/NC-EN=false gone/NC-RV1=false gone/NC-RV2=false gone/NC-RV3=false hold/NC-EN=false hold/NC-RV1=true hold/NC-RV2=true hold/NC-RV3=false open/NC-EN=false open/NC-RV1=true open/NC-RV2=true open/NC-RV3=false' THEN
  RAISE EXCEPTION 'review eligibility differs: %',got; END IF;
 -- The other types keep their rule: the other Partner, never the actor.
 IF NOT pg_temp.nc_eligible('payment','NC-RV1') OR NOT pg_temp.nc_eligible('payment','NC-EN') OR pg_temp.nc_eligible('payment','NC-ACTOR') THEN RAISE EXCEPTION 'payment eligibility changed'; END IF;
END $$;
-- The dispatcher's candidate read evaluates eligibility as the notify owner: its migration grants (the review items and
-- the two reviewer flags of Partners) are enough.
SET ROLE mw_notify_owner_dev;
DO $$ BEGIN
 IF NOT pg_temp.nc_eligible('open','NC-RV1') OR pg_temp.nc_eligible('open','NC-RV3') OR pg_temp.nc_eligible('closed','NC-RV1') THEN RAISE EXCEPTION 'review eligibility as the notify owner differs'; END IF;
 BEGIN PERFORM "Partner Name" FROM public."Partners" LIMIT 1; RAISE EXCEPTION 'the notify owner read Partner Name';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- The unchanged conditions apply to a review request too: a disabled preference, a later subscription, a disabled subscription.
INSERT INTO public.pwa_notification_preferences(partner_id,channel,enabled,updated_at) VALUES('NC-RV2','web-push',false,clock_timestamp()-interval '2 days');
DO $$ BEGIN IF pg_temp.nc_eligible('open','NC-RV2') OR NOT pg_temp.nc_eligible('open','NC-RV1') THEN RAISE EXCEPTION 'a disabled preference still received the review request'; END IF; END $$;
DELETE FROM public.pwa_notification_preferences WHERE partner_id='NC-RV2';
UPDATE public.pwa_push_subscriptions SET created_at=clock_timestamp()+interval '1 minute' WHERE subscription_id=(SELECT subscription_id FROM nc_review WHERE name='sub:NC-RV2');
DO $$ BEGIN IF pg_temp.nc_eligible('open','NC-RV2') THEN RAISE EXCEPTION 'a later subscription received the review request'; END IF; END $$;
UPDATE public.pwa_push_subscriptions SET created_at=clock_timestamp()-interval '3 days' WHERE subscription_id=(SELECT subscription_id FROM nc_review WHERE name='sub:NC-RV2');
-- A reviewer flag removed after the event: nothing more is sent to that Partner.
UPDATE "Partners" SET "AI Reviewer"=false WHERE "Row ID"='NC-RV2';
DO $$ BEGIN IF pg_temp.nc_eligible('open','NC-RV2') OR NOT pg_temp.nc_eligible('open','NC-RV1') THEN RAISE EXCEPTION 'a removed reviewer still received the review request'; END IF; END $$;
UPDATE "Partners" SET "AI Reviewer"=true WHERE "Row ID"='NC-RV2';
-- Older than 24 hours: nothing is sent (a worker switched on later sends nothing stale); just under 24 hours still is.
UPDATE public.pwa_notification_events SET occurred_at=clock_timestamp()-interval '23 hours 59 minutes' WHERE event_id=(SELECT event_id FROM nc_review WHERE name='event:open');
DO $$ BEGIN IF NOT pg_temp.nc_eligible('open','NC-RV1') THEN RAISE EXCEPTION 'a review request under 24 hours was not eligible'; END IF; END $$;
UPDATE public.pwa_notification_events SET occurred_at=clock_timestamp()-interval '24 hours 1 minute' WHERE event_id=(SELECT event_id FROM nc_review WHERE name='event:open');
DO $$ BEGIN IF pg_temp.nc_eligible('open','NC-RV1') OR pg_temp.nc_eligible('open','NC-RV2') OR NOT pg_temp.nc_eligible('hold','NC-RV1') THEN RAISE EXCEPTION 'a review request older than 24 hours was eligible'; END IF; END $$;
-- Content as the dispatch capability: the notice in the recipient's language; every amount and rebate column null.
SET SESSION AUTHORIZATION v99_content_dispatch;
DO $$
DECLARE c record; got text;
BEGIN
 FOR c IN SELECT k.name,k.delivery,x.expected FROM nc_review k JOIN (VALUES
   ('lease:th','t|review.requested|th|สลิป 1,100 จากสมชาย: รออนุมัติ|∅'),
   ('lease:en','t|review.requested|en|Slip 1,100 from Somchai K.: approval needed|∅'),
   ('lease:hold','t|review.requested|en|Slip 1,100 from Somchai K.: approval needed|∅'),
   ('lease:gone','f|review.requested|th|∅|∅')) x(name,expected) USING(name) LOOP
  SELECT coalesce(string_agg(concat_ws('|',CASE WHEN r.found THEN 't' ELSE 'f' END,r.event_type,r.language,coalesce(r.borrower_name,'∅'),
    coalesce(nullif(concat_ws(',',r.amount::text,r.rebate_amount::text,r.rebate_payee,r.rebate_payable::text,r.payment_method,r.rebate_loan,r.late_charge_amount::text,r.rebates::text),''),'∅')),';'),'none')
   INTO got FROM public.pwa_notify_content_v5(c.delivery,3) r;
  IF got IS DISTINCT FROM c.expected THEN RAISE EXCEPTION 'Review content facts for % differ: % (expected %)',c.name,got,c.expected; END IF;
 END LOOP;
 -- The earlier types are untouched by the review branch (the payment of section A, with its rebates array).
 SELECT concat_ws('|',CASE WHEN r.found THEN 't' ELSE 'f' END,r.event_type,r.language,r.borrower_name,trim_scale(r.amount)::text,r.rebates::text) INTO got
  FROM nc_case k,LATERAL public.pwa_notify_content_v5(k.delivery,k.generation) r WHERE k.name='payment-th';
 IF got IS DISTINCT FROM 't|payment.posted|th|สมชาย ใจดี|5000|[]' THEN RAISE EXCEPTION 'Payment content v5 differs: %',got; END IF;
END $$;
RESET SESSION AUTHORIZATION;
-- History as the API capability: the same facts for the calling reviewer; another Partner's delivery is absent.
SET SESSION AUTHORIZATION v99_content_api;
DO $$
DECLARE th jsonb:=jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','nc-review-NC-RV1','partnerId','NC-RV1','loginEmail','nc-rv1@example.invalid');
 en jsonb:=jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','nc-review-NC-RV2','partnerId','NC-RV2','loginEmail','nc-rv2@example.invalid');
 got text; ids uuid[];
BEGIN
 SELECT array_agg(event_id) INTO ids FROM nc_review WHERE name LIKE 'event:%';
 SELECT string_agg(concat_ws('|',substr(k.name,7),CASE WHEN r.found THEN 't' ELSE 'f' END,r."eventType",r.language,coalesce(r."borrowerName",'∅'),coalesce(r.amount::text,'∅'),coalesce(r."lateChargeAmount"::text,'∅')),';' ORDER BY k.name)
  INTO got FROM public.pwa_notify_history_content_v2(th,ids) r JOIN nc_review k ON k.event_id=r."eventId";
 IF got IS DISTINCT FROM 'gone|f|review.requested|th|∅|∅|∅;open|t|review.requested|th|สลิป 1,100 จากสมชาย: รออนุมัติ|∅|∅' THEN RAISE EXCEPTION 'Thai review history differs: %',got; END IF;
 SELECT string_agg(concat_ws('|',substr(k.name,7),CASE WHEN r.found THEN 't' ELSE 'f' END,r."eventType",r.language,coalesce(r."borrowerName",'∅'),coalesce(r.amount::text,'∅'),coalesce(r."lateChargeAmount"::text,'∅')),';' ORDER BY k.name)
  INTO got FROM public.pwa_notify_history_content_v2(en,ids) r JOIN nc_review k ON k.event_id=r."eventId";
 IF got IS DISTINCT FROM 'hold|t|review.requested|en|Slip 1,100 from Somchai K.: approval needed|∅|∅;open|t|review.requested|en|Slip 1,100 from Somchai K.: approval needed|∅|∅' THEN RAISE EXCEPTION 'English review history differs: %',got; END IF;
 -- The tap target of a review notification is the item.
 IF (SELECT kind||'|'||(id=repeat('a',64))::text FROM public.pwa_notify_target_v1(th,(SELECT event_id FROM nc_review WHERE name='event:open'))) IS DISTINCT FROM 'review|true' THEN RAISE EXCEPTION 'review target differs'; END IF;
END $$;
RESET SESSION AUTHORIZATION;
-- The checks accept the new type and kind and still refuse an unknown one.
DO $$ BEGIN
 BEGIN INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version) VALUES('NC-bad-type','review.closed','review','x','1'); RAISE EXCEPTION 'unknown event type accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.pwa_notification_events(dedupe_key,event_type,source_kind,source_id,source_version) VALUES('NC-bad-kind','review.requested','hold','x','1'); RAISE EXCEPTION 'unknown source kind accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT 'Notification content regression passed' AS result;
ROLLBACK;
