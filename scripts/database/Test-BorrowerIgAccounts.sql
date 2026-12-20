\set ON_ERROR_STOP on
-- V170 and V171 Instagram accounts at the head (disposable cluster only; synthetic rows; everything rolls back). Runs after
-- Test-BorrowerIgAccounts-Before.sql at V169. The account operations run as the DEV command IAM user through
-- pwa_submit_operation_v2 with the canonical text of services/contracts/operation-command.mjs; setup and checks run as
-- postgres.
--  1. Migration: one linked row per username (the earliest borrower), pending rows for the other holders, nothing for
--     blank or null, nothing for a value the table cannot hold (a tab, over 1024 bytes, an unstable form), "Borrowers"
--     unchanged, the version text of services/business/ig-accounts.mjs.
--  2. Operations: link, replay, stale version (source_conflict), a username linked elsewhere (invalid_reference), set
--     primary, unlink, confirm (taken: invalid_reference; free: applied), reject, unknown account (not_found), refused
--     inputs (22023); "Instagram Username" equals the primary after every operation; the change log sees the borrower.
--  3. borrower.create and borrower.update: the field sets or replaces the primary; a username linked elsewhere, or a new
--     or changed one that fails the link rule, is invalid_reference; an update without a change leaves the accounts alone,
--     also for a stored value that fails the rule.
--  4. Photos: unlink and borrower delete leave rows with a photo as removing; the photo checks hold.
--  5. Muse's observations: flagged once, replay unchanged, rejected stays rejected, partner and unknown group skipped, a
--     linked account gets its igsid and, by igsid, a rename that "Instagram Username" follows; malformed input is 22023;
--     a username that becomes linked (link, confirm, borrower.create, a rename) retires its pending rows; a replay with
--     the same request id and other inputs is a conflict.
--  6. Access: the command login runs the gate and the observe function, not the apply.
--  7. Every writer of "Borrowers" keeps the mirror (V171: the two triggers are definers): a synthetic role shaped as the reviewer
--     DML role (table reads, "Borrowers" DML, nothing on borrower_ig_accounts) creates a borrower without a username (no
--     account) and one with a valid username (its linked primary), and deletes both; it still has no right on the table.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
END $$;
CREATE FUNCTION pg_temp.ig_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.ig_list(borrower text) RETURNS text LANGUAGE sql AS $f$
 SELECT coalesce(string_agg(t.username||':'||t.state||':'||coalesce(t.position::text,'-'),',' ORDER BY t.state COLLATE "C",t.position NULLS LAST,t.username COLLATE "C"),'')
 FROM public.borrower_ig_accounts t WHERE t.borrower_id=borrower $f$;
CREATE FUNCTION pg_temp.ig_id(borrower text,name text) RETURNS text LANGUAGE sql AS $f$
 SELECT t.id FROM public.borrower_ig_accounts t WHERE t.borrower_id=borrower AND t.username=name $f$;

-- 1. The migration.
DO $$ BEGIN
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B0')='alpha.one:linked:1','1: the earliest holder (by date, then Row ID) is linked: '||pg_temp.ig_list('IG-B0'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B1')='alpha.one:pending:-' AND pg_temp.ig_list('IG-B2')='alpha.one:pending:-','1: the other holders are pending');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B3')='' AND pg_temp.ig_list('IG-B4')='','1: blank and null give no row');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B5')='bravo_5:linked:1' AND pg_temp.ig_list('IG-B6')='charlie:linked:1','1: case and "@" are normalized');
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts WHERE borrower_id LIKE 'IG-B%' AND source<>'migration'),'1: source migration');
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B1')='  @Alpha.One ','1: "Borrowers" is not altered');
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public.pwa_row_changes WHERE table_name='borrower_ig_accounts'),'1: the copy writes no change-log row');
 PERFORM pg_temp.ig_assert(public.pwa_ig_accounts_version_v1('IG-MISSING') IS NULL,'1: no version for a missing borrower');
 PERFORM pg_temp.ig_assert(public.pwa_ig_accounts_version_v1('IG-B3')=encode(sha256(convert_to('ig-accounts-v1','UTF8')),'hex'),'1: the empty list version');
 PERFORM pg_temp.ig_assert(public.pwa_ig_accounts_version_v1('IG-B0')=encode(sha256(convert_to('ig-accounts-v1'||E'\n'||pg_temp.ig_id('IG-B0','alpha.one')||':alpha.one:linked:1','UTF8')),'hex'),'1: the version text');
 PERFORM pg_temp.ig_assert(public.pwa_ig_username_v1(E' \t@@Mixed.Case ')='mixed.case' AND public.pwa_ig_username_v1(' @ ') IS NULL,'1: the username rule');
 -- D1: values the table cannot hold are skipped; "Borrowers" keeps them.
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-H1')='' AND pg_temp.ig_list('IG-H2')='' AND pg_temp.ig_list('IG-H3')='','1: hostile values are skipped');
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-H1')='bad'||chr(9)||'name'
   AND (SELECT octet_length("Instagram Username") FROM public."Borrowers" WHERE "Row ID"='IG-H2')=1025
   AND (SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-H3')='@ x','1: "Borrowers" keeps the skipped values');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-L1')='legacy name:linked:1','1: a stored value outside the link rule that fits the table is migrated');
END $$;

-- Operator grants, emulated and rolled back (as Test-ThemeColour.sql).
GRANT USAGE ON SCHEMA public TO mw_app_dev; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO mw_app_dev; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO mw_app_dev;
REVOKE INSERT,UPDATE,DELETE ON "Cash Ledger",pwa_payment_commands,r005_cash_cutover_sources,r008_cash_account_cutover,pwa_row_changes,pwa_rebate_settlements,pwa_rebate_settlement_allocations FROM mw_app_dev;
REVOKE USAGE,UPDATE ON SEQUENCE pwa_row_changes_seq_seq FROM mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_submit_operation_v2(text) TO mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_operation_status_v2(uuid,text,text) TO mw_app_dev;
UPDATE public."Borrowers" SET "IG Group URL"='https://www.instagram.com/direct/t/170005/' WHERE "Row ID"='IG-B5';
UPDATE public."Borrowers" SET "IG Group URL"='https://www.instagram.com/direct/t/170002/' WHERE "Row ID"='IG-B2';

-- The canonical text services/contracts/operation-command.mjs sends for an account operation.
CREATE FUNCTION pg_temp.ig_cmd(request text,op text,borrower text,inputs text,expected text DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
 SELECT '{"contractVersion":2,"requestId":'||to_json(request)::text||',"actor":{"issuer":"https://securetoken.google.com/clever-oasis-508610-n7","subject":"ig-owner","partnerId":"IG-P1","loginEmail":"ig-actor@example.invalid"},'
  ||'"command":{"schemaVersion":1,"operation":'||to_json(op)::text||',"targetType":"borrower","targetId":'||to_json(borrower)::text||',"expectedVersion":'
  ||to_json(coalesce(expected,public.pwa_ig_accounts_version_v1(borrower)))::text||',"predecessorRequestId":null,"inputs":'||inputs||'},"receipt":null}' $f$;
-- borrower.update with the stored fields and one Instagram username (the shape of Test-RebateOffset.sql's builder).
CREATE FUNCTION pg_temp.ig_borrower(request text,op text,id text,username text) RETURNS text LANGUAGE sql AS $f$
 SELECT '{"contractVersion":2,"requestId":'||to_json(request)::text||',"actor":{"issuer":"https://securetoken.google.com/clever-oasis-508610-n7","subject":"ig-owner","partnerId":"IG-P1","loginEmail":"ig-actor@example.invalid"},"command":{"schemaVersion":1,"operation":'||to_json(op)::text||',"targetType":"borrower","targetId":'
  ||to_json(id)::text||',"expectedVersion":'||coalesce(to_json(public.pwa_borrower_version_v2(id))::text,'null')||',"predecessorRequestId":null,"inputs":{"name":'||to_json(coalesce(b."Borrower Name",'Synthetic IG '||id))::text
  ||',"description":null,"communicationName":null,"instagramUsername":'||coalesce(to_json(username)::text,'null')||',"city":null,"workingLocation":null,"address":null,"hidden":'||coalesce(to_json(b."Hidden Flag")::text,'null')
  ||',"referrerId":null,"preferredReceivingAccountId":null,"note":null}},"receipt":null}'
 FROM (SELECT 1) one LEFT JOIN public."Borrowers" b ON b."Row ID"=id $f$;
CREATE FUNCTION pg_temp.ig_outcome(r jsonb) RETURNS text LANGUAGE sql AS $f$ SELECT r#>>'{originalOutcome,status}'||coalesce(':'||(r#>>'{originalOutcome,code}'),'') $f$;
CREATE TEMP TABLE ig_state(step text PRIMARY KEY,value text) ON COMMIT DROP;
GRANT ALL ON ig_state TO PUBLIC;
INSERT INTO ig_state VALUES('b5_start',public.pwa_ig_accounts_version_v1('IG-B5')),('changes',(SELECT coalesce(max(seq),0)::text FROM public.pwa_row_changes));

SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$
DECLARE r jsonb; bad text; link text;
BEGIN
 -- 2. Link a second account; the primary and the column stay.
 link:=pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000001','borrower.ig-account-link','IG-B5','{"username":"delta"}');
 r:=public.pwa_submit_operation_v2(link);
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied','2: link applied: '||r::text);
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B5')='bravo_5:linked:1,delta:linked:2','2: delta is the second account: '||pg_temp.ig_list('IG-B5'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B5')='BRAVO_5','2: the column keeps its primary as written');
 -- Replay: the recorded outcome, nothing written twice.
 r:=public.pwa_submit_operation_v2(link);
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B5')='bravo_5:linked:1,delta:linked:2','2: the link replays');
 -- A stale version is source_conflict.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000002','borrower.ig-account-link','IG-B5','{"username":"echo"}',(SELECT value FROM ig_state WHERE step='b5_start')));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:source_conflict','2: stale version: '||r::text);
 -- A username linked to another borrower is invalid_reference.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000003','borrower.ig-account-link','IG-B5','{"username":"charlie"}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference','2: linked elsewhere: '||r::text);
 -- Make delta the primary: the column follows.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000004','borrower.ig-account-set-primary','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B5','delta'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B5')='delta:linked:1,bravo_5:linked:2','2: set primary: '||pg_temp.ig_list('IG-B5'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B5')='delta','2: the column is the new primary');
 -- Unlink the primary (no photo): the row goes, bravo_5 is the primary again.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000005','borrower.ig-account-unlink','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B5','delta'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B5')='bravo_5:linked:1','2: unlink: '||pg_temp.ig_list('IG-B5'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B5')='bravo_5','2: the column follows the unlink');
 -- Confirm a pending account another borrower holds: invalid_reference; reject it: the column clears.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000006','borrower.ig-account-confirm','IG-B1','{"accountId":'||to_json(pg_temp.ig_id('IG-B1','alpha.one'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference','2: confirm a taken account: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000007','borrower.ig-account-reject','IG-B1','{"accountId":'||to_json(pg_temp.ig_id('IG-B1','alpha.one'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B1')='alpha.one:rejected:-','2: reject: '||pg_temp.ig_list('IG-B1'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B1') IS NULL,'2: a rejected duplicate no longer names the borrower');
 -- Unlink IG-B0's account, then IG-B2 can confirm it: the column of both follows.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000008','borrower.ig-account-unlink','IG-B0','{"accountId":'||to_json(pg_temp.ig_id('IG-B0','alpha.one'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B0')='' AND (SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B0') IS NULL,'2: the last unlink clears the column');
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000009','borrower.ig-account-confirm','IG-B2','{"accountId":'||to_json(pg_temp.ig_id('IG-B2','alpha.one'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B2')='alpha.one:linked:1','2: confirm: '||pg_temp.ig_list('IG-B2'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B2')='alpha.one','2: the confirmed primary is the column');
 -- An account of another borrower, or one in the wrong state, is not_found.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-00000000000a','borrower.ig-account-unlink','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B2','alpha.one'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:not_found','2: another borrower''s account: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-00000000000b','borrower.ig-account-confirm','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B5','bravo_5'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:not_found','2: confirm a linked account: '||r::text);
 -- Refused inputs: never recorded.
 FOREACH bad IN ARRAY ARRAY['{"username":"Bravo"}','{"username":"@bravo"}','{"username":"..."}','{"username":"a b"}','{"username":"abcdefghijabcdefghijabcdefghijk"}','{"username":""}','{"username":1}','{"accountId":"x"}','{"username":"x","extra":1}'] LOOP
  BEGIN
   PERFORM public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-0000000000f1','borrower.ig-account-link','IG-B5',bad));
   RAISE EXCEPTION 'FAILED: 2: % was accepted',bad;
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;
 FOREACH bad IN ARRAY ARRAY['{"accountId":"a/b"}','{"accountId":""}','{"accountId":null}','{"username":"bravo"}'] LOOP
  BEGIN
   PERFORM public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-0000000000f2','borrower.ig-account-unlink','IG-B5',bad));
   RAISE EXCEPTION 'FAILED: 2: % was accepted',bad;
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;

 -- 3. borrower.update replaces the primary; a username linked elsewhere is invalid_reference; borrower.create sets one.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('c1700000-0000-4000-8000-000000000010','borrower.update','IG-B6','@Foxtrot'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B6')='foxtrot:linked:1','3: update replaces the primary: '||pg_temp.ig_list('IG-B6'));
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts WHERE username='charlie'),'3: the replaced account without a photo is gone');
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('c1700000-0000-4000-8000-000000000011','borrower.update','IG-B6','bravo_5'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference' AND pg_temp.ig_list('IG-B6')='foxtrot:linked:1','3: update to an account linked elsewhere: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('c1700000-0000-4000-8000-000000000012','borrower.update','IG-B6','@Foxtrot'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B6')='foxtrot:linked:1','3: an update without an account change leaves the accounts');
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('a1700000-0000-4000-8000-000000000013','borrower.create','a1700000-0000-4000-8000-0000000000b7','Golf'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('a1700000-0000-4000-8000-0000000000b7')='golf:linked:1','3: create sets the primary');
 -- L5: a stored value outside the rule survives an unrelated edit; a new or changed one outside it is invalid_reference.
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('c1700000-0000-4000-8000-000000000015','borrower.update','IG-L1','Legacy Name'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-L1')='legacy name:linked:1','3: an unrelated edit keeps a legacy value: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('c1700000-0000-4000-8000-000000000016','borrower.update','IG-L1','Other Name'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference' AND pg_temp.ig_list('IG-L1')='legacy name:linked:1','3: a changed value outside the rule: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('a1700000-0000-4000-8000-000000000017','borrower.create','a1700000-0000-4000-8000-0000000000b8','Not Valid!'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference' AND NOT EXISTS(SELECT 1 FROM public."Borrowers" WHERE "Row ID"='a1700000-0000-4000-8000-0000000000b8'),'3: create with a value outside the rule: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('a1700000-0000-4000-8000-000000000018','borrower.create','a1700000-0000-4000-8000-0000000000b9','@...'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='rejected:invalid_reference','3: create with dots only: '||r::text);
 -- 5. Muse's observations.
 r:=public.pwa_ig_observe_v1('[{"igsid":"1001","username":"@Hotel","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-19T10:00:00Z"},
   {"igsid":null,"username":"will.partner","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-19T10:00:00Z"},
   {"igsid":"1002","username":"india","groupUrl":"https://www.instagram.com/direct/t/999/","observedAt":"2026-12-19T10:00:00Z"},
   {"igsid":"2002","username":"alpha.one","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-19T10:00:00Z"}]');
 PERFORM pg_temp.ig_assert(r='{"flagged":1,"skipped":2,"updated":1,"unchanged":0}'::jsonb,'5: first report: '||r::text);
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B5')='bravo_5:linked:1,hotel:pending:-','5: hotel is flagged for the group''s borrower, never linked');
 PERFORM pg_temp.ig_assert((SELECT igsid='2002' AND last_seen_at='2026-12-19T10:00:00Z' FROM public.borrower_ig_accounts WHERE username='alpha.one' AND state='linked'),'5: the linked account of another group gets its igsid');
 r:=public.pwa_ig_observe_v1('[{"igsid":"1001","username":"hotel","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-19T09:00:00Z"}]');
 PERFORM pg_temp.ig_assert(r='{"flagged":0,"skipped":0,"updated":0,"unchanged":1}'::jsonb,'5: an older replay changes nothing: '||r::text);
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000014','borrower.ig-account-reject','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B5','hotel'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied','5: Will rejects hotel');
 r:=public.pwa_ig_observe_v1('[{"igsid":"1001","username":"hotel","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-20T09:00:00Z"}]');
 PERFORM pg_temp.ig_assert(r='{"flagged":0,"skipped":0,"updated":1,"unchanged":0}'::jsonb AND pg_temp.ig_list('IG-B5')='bravo_5:linked:1,hotel:rejected:-','5: a rejected account stays rejected: '||r::text);
 -- A rename by igsid: the primary's column follows.
 r:=public.pwa_ig_observe_v1('[{"igsid":"2002","username":"alpha.two","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T10:00:00Z"}]');
 PERFORM pg_temp.ig_assert(r='{"flagged":0,"skipped":0,"updated":1,"unchanged":0}'::jsonb AND pg_temp.ig_list('IG-B2')='alpha.two:linked:1','5: rename by igsid: '||pg_temp.ig_list('IG-B2'));
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B2')='alpha.two','5: the column follows the rename');
 -- L2: a username that becomes linked retires its pending rows: link (kilo), confirm (lima), borrower.create (mike).
 r:=public.pwa_ig_observe_v1('[{"igsid":null,"username":"kilo","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-20T11:00:00Z"},
   {"igsid":null,"username":"kilo","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T11:00:00Z"},
   {"igsid":null,"username":"lima","groupUrl":"https://www.instagram.com/direct/t/170005/","observedAt":"2026-12-20T11:00:00Z"},
   {"igsid":null,"username":"lima","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T11:00:00Z"},
   {"igsid":null,"username":"mike","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T11:00:00Z"}]');
 PERFORM pg_temp.ig_assert(r->>'flagged'='5' AND pg_temp.ig_list('IG-B2')='alpha.two:linked:1,kilo:pending:-,lima:pending:-,mike:pending:-','L2: flagged: '||pg_temp.ig_list('IG-B2'));
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000017','borrower.ig-account-link','IG-B0','{"username":"kilo"}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B0')='kilo:linked:1','L2: link kilo: '||r::text);
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts WHERE username='kilo' AND state='pending'),'L2: link retires the pending rows of kilo');
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000018','borrower.ig-account-confirm','IG-B5','{"accountId":'||to_json(pg_temp.ig_id('IG-B5','lima'))::text||'}'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B5')='bravo_5:linked:1,lima:linked:2,hotel:rejected:-','L2: confirm lima: '||pg_temp.ig_list('IG-B5'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B2')='alpha.two:linked:1,mike:pending:-','L2: confirm retires the other borrower''s lima: '||pg_temp.ig_list('IG-B2'));
 r:=public.pwa_submit_operation_v2(pg_temp.ig_borrower('a1700000-0000-4000-8000-000000000019','borrower.create','a1700000-0000-4000-8000-0000000000ba','Mike'));
 PERFORM pg_temp.ig_assert(pg_temp.ig_outcome(r)='applied' AND pg_temp.ig_list('IG-B2')='alpha.two:linked:1','L2: the sync trigger retires mike: '||pg_temp.ig_list('IG-B2'));
 -- L4: a rename onto a username this borrower has pending retires that row (Confirm could only fail).
 r:=public.pwa_ig_observe_v1('[{"igsid":"3003","username":"november","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T12:00:00Z"}]');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B2')='alpha.two:linked:1,november:pending:-','L4: november flagged');
 r:=public.pwa_ig_observe_v1('[{"igsid":"2002","username":"november","groupUrl":"https://www.instagram.com/direct/t/170002/","observedAt":"2026-12-20T12:30:00Z"}]');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-B2')='november:linked:1' AND (SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='IG-B2')='november','L4: the rename retires the pending row: '||pg_temp.ig_list('IG-B2'));
 -- L8: the same request id with other inputs is the gate's conflict, as for every operation (409 command_conflict).
 r:=public.pwa_submit_operation_v2(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000001','borrower.ig-account-link','IG-B5','{"username":"zulu"}'));
 PERFORM pg_temp.ig_assert(r='{"kind":"conflict"}'::jsonb,'L8: replay with other inputs: '||r::text);
 FOREACH bad IN ARRAY ARRAY['{}','[{"igsid":"x1","username":"a","groupUrl":"g","observedAt":"2026-12-20T10:00:00Z"}]','[{"username":"a","groupUrl":"g","observedAt":"2026-12-20T10:00:00Z"}]',
   '[{"igsid":null,"username":"a","groupUrl":"g","observedAt":"yesterday"}]','[{"igsid":null,"username":"a","groupUrl":"g","observedAt":"2026-13-40T10:00:00Z"}]','[1]'] LOOP
  BEGIN
   PERFORM public.pwa_ig_observe_v1(bad::jsonb);
   RAISE EXCEPTION 'FAILED: 5: % was accepted',bad;
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;
 -- 6. The command login cannot call the apply directly.
 BEGIN
  PERFORM public.pwa_apply_ig_account_v1(link);
  RAISE EXCEPTION 'FAILED: 6: the command login ran the apply';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;

DO $$ BEGIN
 PERFORM pg_temp.ig_assert((SELECT count(*) FROM public.pwa_payment_commands WHERE request_id::text LIKE 'c1700000-%' OR request_id::text LIKE 'a1700000-%')=23,'2: twenty-three recorded commands (refused texts and conflicts record nothing): '||(SELECT count(*) FROM public.pwa_payment_commands WHERE request_id::text LIKE 'c1700000-%' OR request_id::text LIKE 'a1700000-%'));
 PERFORM pg_temp.ig_assert(EXISTS(SELECT 1 FROM public.pwa_row_changes WHERE table_name='borrower_ig_accounts' AND row_key='IG-B5' AND seq>(SELECT value::bigint FROM ig_state WHERE step='changes')),'2: the change log names the borrower');
 PERFORM pg_temp.ig_assert((SELECT decided_by FROM public.borrower_ig_accounts WHERE username='november')='IG-P1','2: the decision records the partner');
 -- L5: a skipped hostile value written again unchanged does not fire the rule.
 UPDATE public."Borrowers" SET "Instagram Username"="Instagram Username" WHERE "Row ID" IN ('IG-H1','IG-H2','IG-H3','IG-L1');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-H1')='' AND pg_temp.ig_list('IG-L1')='legacy name:linked:1','L5: unchanged values are left alone');
 -- Every borrower's column is its primary (or the untouched duplicate holder IG-B3/IG-B4 blank).
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public."Borrowers" b WHERE b."Row ID" IN ('IG-B0','IG-B1','IG-B2','IG-B5','IG-B6','IG-L1','a1700000-0000-4000-8000-0000000000b7','a1700000-0000-4000-8000-0000000000ba')
   AND public.pwa_ig_username_v1(b."Instagram Username") IS DISTINCT FROM (SELECT t.username FROM public.borrower_ig_accounts t WHERE t.borrower_id=b."Row ID" AND t.state='linked' AND t.position=1)),'2: "Instagram Username" equals the primary');
END $$;

-- 4. Photos: an account with a photo leaves as removing (unlink, replacement and borrower delete); the checks hold.
DO $$
DECLARE golf text:=pg_temp.ig_id('a1700000-0000-4000-8000-0000000000b7','golf'); fox text:=pg_temp.ig_id('IG-B6','foxtrot');
BEGIN
 UPDATE public.borrower_ig_accounts SET photo_sha256=repeat('a',64),photo_content_type='image/jpeg',photo_bytes=1024,photo_fetched_at=clock_timestamp() WHERE id IN (golf,fox);
 EXECUTE 'SET LOCAL ROLE mw_app_dev_journal_owner';
 PERFORM public.pwa_apply_ig_account_v1(pg_temp.ig_cmd('c1700000-0000-4000-8000-000000000020','borrower.ig-account-unlink','a1700000-0000-4000-8000-0000000000b7','{"accountId":'||to_json(golf)::text||'}'));
 EXECUTE 'RESET ROLE';
 PERFORM pg_temp.ig_assert((SELECT state='removing' AND borrower_id IS NULL AND position IS NULL AND photo_sha256 IS NOT NULL FROM public.borrower_ig_accounts WHERE id=golf),'4: unlink keeps a photo row as removing');
 PERFORM pg_temp.ig_assert((SELECT "Instagram Username" FROM public."Borrowers" WHERE "Row ID"='a1700000-0000-4000-8000-0000000000b7') IS NULL,'4: the column clears');
 DELETE FROM public."Borrowers" WHERE "Row ID"='IG-B6';
 PERFORM pg_temp.ig_assert((SELECT state='removing' AND borrower_id IS NULL FROM public.borrower_ig_accounts WHERE id=fox),'4: borrower delete keeps a photo row as removing');
 DELETE FROM public."Borrowers" WHERE "Row ID"='IG-B5';
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts WHERE username IN ('bravo_5','hotel','lima')),'4: borrower delete removes rows without a photo');
 BEGIN UPDATE public.borrower_ig_accounts SET photo_bytes=NULL WHERE id=fox; RAISE EXCEPTION 'FAILED: 4: a partial photo was stored'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.borrower_ig_accounts SET photo_sha256=NULL,photo_content_type=NULL,photo_bytes=NULL,photo_fetched_at=NULL WHERE id=fox; RAISE EXCEPTION 'FAILED: 4: removing without a photo'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.borrower_ig_accounts SET photo_sha256=repeat('b',64),photo_content_type='image/gif',photo_bytes=10,photo_fetched_at=clock_timestamp() WHERE id=pg_temp.ig_id('IG-B1','alpha.one'); RAISE EXCEPTION 'FAILED: 4: a photo on a rejected account'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source) VALUES('dup','IG-B2','november','linked',2,'owner'); RAISE EXCEPTION 'FAILED: 4: a username linked twice'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source) VALUES('up','IG-B2','Upper','linked',2,'owner'); RAISE EXCEPTION 'FAILED: 4: an unnormalized username'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- Removing rows are the service's: deleting one writes no change-log key (borrower_id is null).
 DELETE FROM public.borrower_ig_accounts WHERE id IN (golf,fox);
END $$;
-- 5. The version mirror: services/business/ig-accounts.mjs igAccountsVersion gives this digest for the same rows
-- (tests/unit/ig-accounts.test.mjs pins it), so the PWA's expectedVersion and the SQL check agree.
DO $$
BEGIN
 INSERT INTO public."Borrowers"("Row ID","Borrower Name","Creation Date") VALUES('IG-V1','Version Mirror','2026-12-20');
 INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source) VALUES
  ('acc-2','IG-V1','second','linked',2,'owner'),('acc-3','IG-V1','flagged','pending',NULL,'muse'),('acc-1','IG-V1','first','linked',1,'owner'),('acc-4','IG-V1','gone','rejected',NULL,'muse');
 PERFORM pg_temp.ig_assert(public.pwa_ig_accounts_version_v1('IG-V1')='a5e81e1636b8d8ae0cfbc70bdb55b2b0f4d5cf7adfea189d85a3519d3df8985d','5: the version matches the service mirror');
 PERFORM pg_temp.ig_assert(public.pwa_ig_accounts_version_v1('IG-V0') IS NULL,'5: no version for a missing borrower');
END $$;
-- 7. A writer shaped as the reviewer DML role (SELECT on the tables that "Borrowers"' own derived-value triggers read, DML on
-- "Borrowers" only, nothing on borrower_ig_accounts): the definer triggers (V171) keep the mirror for it.
CREATE ROLE ig_borrowers_writer NOLOGIN;
GRANT USAGE ON SCHEMA public TO ig_borrowers_writer;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ig_borrowers_writer;
REVOKE ALL ON public.borrower_ig_accounts FROM ig_borrowers_writer;
GRANT INSERT,UPDATE,DELETE ON public."Borrowers" TO ig_borrowers_writer;
SET LOCAL ROLE ig_borrowers_writer;
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES('IG-W1','Synthetic writer, no username');
INSERT INTO public."Borrowers"("Row ID","Borrower Name","Instagram Username") VALUES('IG-W2','Synthetic writer, username','@Writer.Two');
DO $$ BEGIN
 BEGIN PERFORM 1 FROM public.borrower_ig_accounts LIMIT 1; RAISE EXCEPTION 'FAILED: 7: the writer reads borrower_ig_accounts'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-W1')='','7: a borrower without a username has no account');
 PERFORM pg_temp.ig_assert(pg_temp.ig_list('IG-W2')='writer.two:linked:1','7: the writer''s username is the linked primary');
 PERFORM pg_temp.ig_assert(NOT has_any_column_privilege('ig_borrowers_writer','public.borrower_ig_accounts','SELECT')
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('ig_borrowers_writer','public.borrower_ig_accounts',p))
  AND NOT has_function_privilege('ig_borrowers_writer','public.pwa_ig_sync_borrower_v1()','EXECUTE')
  AND NOT has_function_privilege('ig_borrowers_writer','public.pwa_ig_borrower_delete_v1()','EXECUTE'),'7: the writer has no right on the accounts or the triggers');
END $$;
SET LOCAL ROLE ig_borrowers_writer;
DELETE FROM public."Borrowers" WHERE "Row ID" IN ('IG-W1','IG-W2');
RESET ROLE;
DO $$ BEGIN
 PERFORM pg_temp.ig_assert(NOT EXISTS(SELECT 1 FROM public."Borrowers" WHERE "Row ID" IN ('IG-W1','IG-W2'))
  AND NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts WHERE username='writer.two'),'7: the writer deletes the borrowers and the account leaves with them');
END $$;
ROLLBACK;
