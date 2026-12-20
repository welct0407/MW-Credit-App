\set ON_ERROR_STOP on
-- V170 Instagram accounts upgrade route, state at V169 (disposable cluster only; committed on purpose, like
-- Test-ThemeColour-Before.sql). Synthetic borrowers whose "Instagram Username" covers what the migration must handle:
-- IG-B0, IG-B1 and IG-B2 share one account written three ways (IG-B0 and IG-B1 created the same day, so "Row ID" decides:
-- IG-B0 gets it linked, the others a pending row), IG-B3 blank, IG-B4 null, IG-B5 upper case, IG-B6 two "@" and spaces.
-- A partner with an Instagram username (skipped by Muse's observations). Hostile values the account table cannot hold
-- (Chase's D1 repro): IG-H1 a tab inside, IG-H2 over 1024 bytes, IG-H3 "@ x" (normalizes to " x", then to "x"); V170
-- skips them and keeps "Borrowers". IG-L1 a stored value that fails the link rule but fits the table (migrated, and an
-- unrelated edit must keep working). Test-BorrowerIgAccounts.sql runs at the head.
INSERT INTO "Borrowers"("Row ID","Borrower Name","Instagram Username","Creation Date") VALUES
 ('IG-B0','Synthetic IG zero','@ALPHA.ONE',DATE '2026-01-01'),
 ('IG-B1','Synthetic IG one','  @Alpha.One ',DATE '2026-01-01'),
 ('IG-B2','Synthetic IG two','alpha.one',DATE '2026-02-01'),
 ('IG-B3','Synthetic IG three','   ',DATE '2026-02-01'),
 ('IG-B4','Synthetic IG four',NULL,DATE '2026-02-01'),
 ('IG-B5','Synthetic IG five','BRAVO_5',DATE '2026-03-01'),
 ('IG-B6','Synthetic IG six',' @@charlie',DATE '2026-03-01'),
 ('IG-H1','Hostile tab','bad'||chr(9)||'name',DATE '2026-01-01'),
 ('IG-H2','Hostile oversize',repeat('x',1025),DATE '2026-01-01'),
 ('IG-H3','Hostile unstable','@ x',DATE '2026-01-01'),
 ('IG-L1','Synthetic IG legacy','Legacy Name',DATE '2026-03-01');
INSERT INTO "Partners"("Row ID","Partner Name","Partner Role","Login Email","Instagram Username","Language Preference","IG Integration Enabled","AI Reviewer") VALUES
 ('IG-P1','Synthetic IG actor','A','ig-actor@example.invalid','@Will.Partner','English',false,false);
DO $$ BEGIN
 IF to_regclass('public.borrower_ig_accounts') IS NOT NULL THEN RAISE EXCEPTION 'FAILED: the fixture must run at V169, before borrower_ig_accounts'; END IF;
 IF (SELECT count(*) FROM "Borrowers" WHERE "Row ID" LIKE 'IG-B%')<>7 THEN RAISE EXCEPTION 'FAILED: seven synthetic borrowers expected'; END IF;
 IF (SELECT count(*) FROM "Borrowers" WHERE "Row ID" IN ('IG-H1','IG-H2','IG-H3','IG-L1'))<>4 THEN RAISE EXCEPTION 'FAILED: three hostile and one legacy borrower expected'; END IF;
END $$;
