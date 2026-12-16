\set ON_ERROR_STOP on
-- V169 per-account theme colour upgrade route, state at V168 (disposable cluster only; committed on purpose, like
-- Test-PrincipalReturned-Before.sql). Two synthetic partners: TC-A with a login, a language and a statement context
-- (account and date), TC-B with neither. Their V168 preference versions and partner (management) versions, the whole-row hash
-- services/business/management.mjs and pwa_apply_management_v2 used before V169, are copied to theme_fixture.before for
-- Test-ThemeColour.sql, which runs at the head after V169 and proves both unchanged, the partner version also by a colour.
INSERT INTO "Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name") VALUES ('CI-LISA','ch:lisa','Synthetic CI Lisa','Synthetic')
 ON CONFLICT ("Row ID") DO NOTHING;
INSERT INTO "Partners"("Row ID","Partner Name","Partner Role","Login Email","Language Preference","IG Integration Enabled","AI Reviewer") VALUES
 ('TC-A','Synthetic theme actor','A','tc-actor@example.invalid','English',false,false),('TC-B','Synthetic theme partner','B',NULL,NULL,false,false);
INSERT INTO "Cash Statement Context"("Ref Partner","Ref Cash Account","Statement Date") VALUES ('TC-A','CI-LISA',DATE '2026-12-01')
 ON CONFLICT ("Ref Partner") DO UPDATE SET "Ref Cash Account"=EXCLUDED."Ref Cash Account","Statement Date"=EXCLUDED."Statement Date";
CREATE SCHEMA theme_fixture;
CREATE TABLE theme_fixture.before AS
 SELECT "Row ID" AS id,public.pwa_preference_version_v2("Row ID") AS version,encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') AS partner_version
 FROM "Partners" p WHERE "Row ID" IN ('TC-A','TC-B');
DO $$ BEGIN
 IF to_regclass('public."Partners"') IS NULL OR EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='theme_colour' AND NOT attisdropped) THEN
  RAISE EXCEPTION 'FAILED: the fixture must run at V168, before the theme_colour column'; END IF;
 IF (SELECT count(*) FROM theme_fixture.before WHERE version~'^[a-f0-9]{64}$')<>2 THEN RAISE EXCEPTION 'FAILED: two V168 preference versions expected'; END IF;
END $$;
