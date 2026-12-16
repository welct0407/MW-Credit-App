\set ON_ERROR_STOP on
-- V169 per-account theme colour at the head (disposable cluster only; synthetic rows; everything rolls back). Runs after
-- Test-ThemeColour-Before.sql at V168. preference.update runs as the DEV command IAM user through pwa_submit_operation_v2 with
-- the canonical text of services/contracts/operation-command.mjs; the defence-in-depth checks call pwa_apply_preference_v2
-- as the journal owner; setup and checks run as postgres.
--  1. Upgrade: both V168 preference versions are unchanged and the colour is NULL.
--  2. Set a colour; 3. a command without themeColour keeps it (and still writes the language); 4. null clears it and the
--     version is again the V168 formula; 5. a stale version is source_conflict and writes nothing; 6. uppercase, short,
--     named and non-string colours are refused by the canonical gate (22023) and by the apply function (22023);
--  7. a direct UPDATE outside the pattern hits the CHECK (23514); 8. the partner (management) version leaves the colour
--     out: unchanged by V169 and by a colour, so a partner.update with the V168 version still applies after a theme change.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
END $$;
CREATE FUNCTION pg_temp.tc_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
-- The V168 version formula (no theme colour), for comparison.
CREATE FUNCTION pg_temp.tc_v168(id text) RETURNS text LANGUAGE sql AS $f$
 SELECT encode(sha256(convert_to(jsonb_build_object('partnerId',p."Row ID",'language',p."Language Preference",'context',to_jsonb(c))::text,'UTF8')),'hex')
 FROM public."Partners" p LEFT JOIN public."Cash Statement Context" c ON c."Ref Partner"=p."Row ID" WHERE p."Row ID"=id $f$;

-- The partner version as services/business/management.mjs computes it from V169 on.
CREATE FUNCTION pg_temp.tc_partner_version(id text) RETURNS text LANGUAGE sql AS $f$
 SELECT encode(sha256(convert_to((to_jsonb(p)-'theme_colour')::text,'UTF8')),'hex') FROM public."Partners" p WHERE p."Row ID"=id $f$;

-- 1. The upgrade kept every version.
DO $$ BEGIN
 PERFORM pg_temp.tc_assert(NOT EXISTS(SELECT 1 FROM theme_fixture.before b WHERE pg_temp.tc_partner_version(b.id) IS DISTINCT FROM b.partner_version),'1: V169 left the partner versions unchanged');
 PERFORM pg_temp.tc_assert((SELECT count(*) FROM theme_fixture.before)=2,'1: the V168 fixture is present');
 PERFORM pg_temp.tc_assert(NOT EXISTS(SELECT 1 FROM theme_fixture.before b WHERE public.pwa_preference_version_v2(b.id) IS DISTINCT FROM b.version),'1: V169 left the preference versions unchanged');
 PERFORM pg_temp.tc_assert(NOT EXISTS(SELECT 1 FROM public."Partners" WHERE theme_colour IS NOT NULL),'1: every partner reads the environment colour');
 PERFORM pg_temp.tc_assert(public.pwa_preference_version_v2('TC-A')=pg_temp.tc_v168('TC-A'),'1: a NULL colour hashes as V168');
END $$;

-- Operator grants, emulated and rolled back (as Test-Rollover.sql).
GRANT USAGE ON SCHEMA public TO mw_app_dev; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO mw_app_dev; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO mw_app_dev;
REVOKE INSERT,UPDATE,DELETE ON "Cash Ledger",pwa_payment_commands,r005_cash_cutover_sources,r008_cash_account_cutover,pwa_row_changes,pwa_rebate_settlements,pwa_rebate_settlement_allocations FROM mw_app_dev;
REVOKE USAGE,UPDATE ON SEQUENCE pwa_row_changes_seq_seq FROM mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_submit_operation_v2(text) TO mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_operation_status_v2(uuid,text,text) TO mw_app_dev;
GRANT SELECT ON ALL TABLES IN SCHEMA theme_fixture TO PUBLIC; GRANT USAGE ON SCHEMA theme_fixture TO PUBLIC;

-- The canonical text services/contracts/operation-command.mjs sends: themeColour last, only when the key is present.
CREATE FUNCTION pg_temp.tc_cmd(request text,expected text,language text,theme jsonb DEFAULT NULL,with_theme boolean DEFAULT false) RETURNS text LANGUAGE sql AS $f$
 SELECT '{"contractVersion":2,"requestId":'||to_json(request)::text||',"actor":{"issuer":"https://securetoken.google.com/clever-oasis-508610-n7","subject":"tc-owner","partnerId":"TC-A","loginEmail":"tc-actor@example.invalid"},'
  ||'"command":{"schemaVersion":1,"operation":"preference.update","targetType":"preference","targetId":"TC-A","expectedVersion":'||to_json(expected)::text||',"predecessorRequestId":null,"inputs":{'
  ||'"language":'||to_json(language)::text||',"statementAccountId":"CI-LISA","statementDate":"2026-12-01"'
  ||CASE WHEN with_theme THEN ',"themeColour":'||coalesce(theme::text,'null') ELSE '' END||'}},"receipt":null}' $f$;
CREATE TEMP TABLE tc_state(step text PRIMARY KEY,version text,outcome jsonb) ON COMMIT DROP;
GRANT ALL ON tc_state TO PUBLIC;
INSERT INTO tc_state(step,version) VALUES('start',public.pwa_preference_version_v2('TC-A'));

SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$
DECLARE r jsonb; v text; bad jsonb;
BEGIN
 -- 2. Set Violet.
 v:=(SELECT version FROM tc_state WHERE step='start');
 r:=public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000001',v,'English','"#5b3cc4"',true));
 PERFORM pg_temp.tc_assert(r#>>'{originalOutcome,status}'='applied','2: set applied: '||r::text);
 INSERT INTO tc_state(step,version,outcome) VALUES('set',public.pwa_preference_version_v2('TC-A'),r);
 -- 3. Without the key: the language changes, the colour stays.
 v:=public.pwa_preference_version_v2('TC-A');
 r:=public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000002',v,'ไทย'));
 PERFORM pg_temp.tc_assert(r#>>'{originalOutcome,status}'='applied','3: omitted key applied: '||r::text);
 INSERT INTO tc_state(step,version,outcome) VALUES('omitted',public.pwa_preference_version_v2('TC-A'),r);
 -- 5. A stale version (the start version) is source_conflict and recorded as rejected.
 r:=public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000003',(SELECT version FROM tc_state WHERE step='start'),'ไทย','"#0b6e78"',true));
 PERFORM pg_temp.tc_assert(r#>>'{originalOutcome,status}'='rejected' AND r#>>'{originalOutcome,code}'='source_conflict','5: stale version: '||r::text);
 -- 6. The canonical gate refuses a colour outside lowercase #rrggbb.
 v:=public.pwa_preference_version_v2('TC-A');
 FOREACH bad IN ARRAY ARRAY['"#5B3CC4"','"#5b3cc"','"red"','"5b3cc4"','"#5b3cc4 "','12','true','{}']::jsonb[] LOOP
  BEGIN
   PERFORM public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000004',v,'ไทย',bad,true));
   RAISE EXCEPTION 'FAILED: 6: % was accepted',bad;
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;
 -- 4. null clears it.
 r:=public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000005',v,'ไทย','null',true));
 PERFORM pg_temp.tc_assert(r#>>'{originalOutcome,status}'='applied','4: clear applied: '||r::text);
 -- Idempotency: the same request replays its recorded outcome.
 PERFORM pg_temp.tc_assert(public.pwa_submit_operation_v2(pg_temp.tc_cmd('c1690000-0000-4000-8000-000000000001',(SELECT version FROM tc_state WHERE step='start'),'English','"#5b3cc4"',true))#>>'{originalOutcome,status}'='applied','2: the set replays');
END $$;
RESET SESSION AUTHORIZATION;

DO $$ BEGIN
 PERFORM pg_temp.tc_assert((SELECT theme_colour FROM public."Partners" WHERE "Row ID"='TC-A') IS NULL,'4: the colour is cleared');
 PERFORM pg_temp.tc_assert((SELECT "Language Preference" FROM public."Partners" WHERE "Row ID"='TC-A')='ไทย','3: the language was written');
 PERFORM pg_temp.tc_assert(public.pwa_preference_version_v2('TC-A')=pg_temp.tc_v168('TC-A'),'4: a cleared colour hashes as V168');
 PERFORM pg_temp.tc_assert((SELECT version FROM tc_state WHERE step='set') IS DISTINCT FROM (SELECT version FROM tc_state WHERE step='start'),'2: the version changed with the colour');
 PERFORM pg_temp.tc_assert((SELECT count(*) FROM public.pwa_payment_commands WHERE request_id::text LIKE 'c1690000-%')=4,'5 and 6: four recorded commands (three applied, one rejected; refused texts record nothing)');
 PERFORM pg_temp.tc_assert((SELECT rejection_code FROM public.pwa_payment_commands WHERE request_id='c1690000-0000-4000-8000-000000000003')='source_conflict','5: the stale command is recorded as source_conflict');
 PERFORM pg_temp.tc_assert(NOT EXISTS(SELECT 1 FROM public."Partners" WHERE "Row ID"='TC-B' AND (theme_colour IS NOT NULL OR public.pwa_preference_version_v2("Row ID") IS DISTINCT FROM (SELECT version FROM theme_fixture.before WHERE id='TC-B'))),'the other partner is untouched');
END $$;
-- The colour of step 2 was set and step 3 kept it: read back from the recorded journal order.
DO $$ BEGIN
 PERFORM pg_temp.tc_assert((SELECT canonical_json::jsonb#>>'{command,inputs,themeColour}' FROM public.pwa_payment_commands WHERE request_id='c1690000-0000-4000-8000-000000000001')='#5b3cc4','2: the journal holds the colour');
 PERFORM pg_temp.tc_assert(NOT ((SELECT canonical_json::jsonb FROM public.pwa_payment_commands WHERE request_id='c1690000-0000-4000-8000-000000000002')#>'{command,inputs}' ? 'themeColour'),'3: the omitted key stays omitted in the journal');
END $$;

-- 2 and 3 in place (the end state above is cleared): set, then a command without the key, read between the steps.
CREATE FUNCTION pg_temp.tc_apply(inputs jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
 EXECUTE 'SET LOCAL ROLE mw_app_dev_journal_owner';
 BEGIN r:=public.pwa_apply_preference_v2(jsonb_build_object('contractVersion',2,'requestId','c1690000-0000-4000-8000-0000000000a1',
  'actor',jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','tc-owner','partnerId','TC-A','loginEmail','tc-actor@example.invalid'),
  'command',jsonb_build_object('schemaVersion',1,'operation','preference.update','targetType','preference','targetId','TC-A','expectedVersion',public.pwa_preference_version_v2('TC-A'),'predecessorRequestId',NULL,'inputs',inputs),'receipt',NULL)::text);
 EXCEPTION WHEN OTHERS THEN EXECUTE 'RESET ROLE'; RAISE; END;
 EXECUTE 'RESET ROLE';
 RETURN r;
END $f$;
DO $$
DECLARE bad jsonb;
BEGIN
 PERFORM pg_temp.tc_apply('{"language":"English","statementAccountId":"CI-LISA","statementDate":"2026-12-01","themeColour":"#0b6e78"}');
 PERFORM pg_temp.tc_assert((SELECT theme_colour FROM public."Partners" WHERE "Row ID"='TC-A')='#0b6e78','2: apply sets the colour');
 PERFORM pg_temp.tc_assert(public.pwa_preference_version_v2('TC-A') IS DISTINCT FROM pg_temp.tc_v168('TC-A'),'2: a set colour is part of the version');
 PERFORM pg_temp.tc_apply('{"language":"ไทย","statementAccountId":"CI-LISA","statementDate":"2026-12-01"}');
 PERFORM pg_temp.tc_assert((SELECT theme_colour='#0b6e78' AND "Language Preference"='ไทย' FROM public."Partners" WHERE "Row ID"='TC-A'),'3: the omitted key keeps the colour');
 -- 6. Defence in depth: the apply function refuses the same values with 22023 and writes nothing.
 FOREACH bad IN ARRAY ARRAY['"#0B6E78"','"#0b6e7"','"teal"','7','false']::jsonb[] LOOP
  BEGIN
   PERFORM pg_temp.tc_apply(jsonb_build_object('language','English','statementAccountId','CI-LISA','statementDate','2026-12-01','themeColour',bad));
   RAISE EXCEPTION 'FAILED: 6: apply accepted %',bad;
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;
 PERFORM pg_temp.tc_assert((SELECT theme_colour='#0b6e78' AND "Language Preference"='ไทย' FROM public."Partners" WHERE "Row ID"='TC-A'),'6: refused values wrote nothing');
 -- 7. The column CHECK holds outside the functions.
 FOREACH bad IN ARRAY ARRAY['"#FFFFFF"','"#fff"','"white"','"#ffd54f0"']::jsonb[] LOOP
  BEGIN
   UPDATE public."Partners" SET theme_colour=bad#>>'{}' WHERE "Row ID"='TC-B';
   RAISE EXCEPTION 'FAILED: 7: the CHECK accepted %',bad;
  EXCEPTION WHEN check_violation THEN NULL; END;
 END LOOP;
 UPDATE public."Partners" SET theme_colour='#ffd54f' WHERE "Row ID"='TC-B';
 PERFORM pg_temp.tc_assert((SELECT theme_colour FROM public."Partners" WHERE "Row ID"='TC-B')='#ffd54f','7: a lowercase colour is stored');
END $$;
-- 8. The partner version: TC-B now has a colour (7) and still hashes as at V168; partner.update with that version applies.
CREATE FUNCTION pg_temp.tc_management(inputs jsonb,expected text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
 EXECUTE 'SET LOCAL ROLE mw_app_dev_journal_owner';
 BEGIN r:=public.pwa_apply_management_v2(jsonb_build_object('contractVersion',2,'requestId','c1690000-0000-4000-8000-0000000000b1',
  'actor',jsonb_build_object('issuer','https://securetoken.google.com/clever-oasis-508610-n7','subject','tc-owner','partnerId','TC-A','loginEmail','tc-actor@example.invalid'),
  'command',jsonb_build_object('schemaVersion',1,'operation','partner.update','targetType','partner','targetId','TC-B','expectedVersion',expected,'predecessorRequestId',NULL,'inputs',inputs),'receipt',NULL)::text);
 EXCEPTION WHEN OTHERS THEN EXECUTE 'RESET ROLE'; RAISE; END;
 EXECUTE 'RESET ROLE';
 RETURN r;
END $f$;
DO $$
DECLARE v168 text:=(SELECT partner_version FROM theme_fixture.before WHERE id='TC-B');
 inputs jsonb:='{"partnerName":"Synthetic theme partner renamed","partnerRole":"B","loginEmail":null,"email":null,"instagramUsername":null,"languagePreference":null,"igIntegrationEnabled":false,"aiReviewer":false}';
BEGIN
 PERFORM pg_temp.tc_assert((SELECT theme_colour FROM public."Partners" WHERE "Row ID"='TC-B')='#ffd54f' AND pg_temp.tc_partner_version('TC-B')=v168,'8: a colour leaves the partner version as at V168');
 PERFORM pg_temp.tc_management(inputs,v168);
 PERFORM pg_temp.tc_assert((SELECT "Partner Name"='Synthetic theme partner renamed' AND theme_colour='#ffd54f' FROM public."Partners" WHERE "Row ID"='TC-B'),'8: partner.update with the pre-colour version applied and kept the colour');
 UPDATE public."Partners" SET theme_colour='#303030' WHERE "Row ID"='TC-B';
 PERFORM pg_temp.tc_management(inputs||'{"partnerName":"Synthetic theme partner again"}',pg_temp.tc_partner_version('TC-B'));
 BEGIN PERFORM pg_temp.tc_management(inputs,v168);RAISE EXCEPTION 'FAILED: 8: a stale partner version was accepted';
 EXCEPTION WHEN SQLSTATE 'P5B01' THEN NULL; END;
END $$;
ROLLBACK;
\echo 'V169 theme colour checks passed'
