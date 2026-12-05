\set ON_ERROR_STOP on
-- R212 V163 upgrade route at the head (after Test-ReportingReaderBorrowers-Before.sql at V162): the reporting login reads
-- public."Borrowers", including the group link columns, inside a read-only transaction, and cannot write to it.
BEGIN;
SET LOCAL ROLE metabase_borrower_reader;
SET LOCAL transaction_read_only=on;
DO $$ BEGIN
 IF (SELECT "IG Group URL" FROM public."Borrowers" WHERE "Row ID"='RRB-1') IS DISTINCT FROM 'https://ig.me/rrb-fixture' THEN
  RAISE EXCEPTION 'FAILED: the reader cannot read the group link';
 END IF;
END $$;
ROLLBACK;
BEGIN;
SET LOCAL ROLE metabase_borrower_reader;
DO $$ BEGIN
 BEGIN
  UPDATE public."Borrowers" SET "Borrower Note"='x' WHERE "Row ID"='RRB-1';
 EXCEPTION WHEN insufficient_privilege THEN RETURN;
 END;
 RAISE EXCEPTION 'FAILED: the reader could update Borrowers';
END $$;
ROLLBACK;
DO $$ BEGIN
 IF has_table_privilege('metabase_borrower_reader','public."Borrowers"','INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'FAILED: write privilege'; END IF;
END $$;
DELETE FROM "Borrowers" WHERE "Row ID"='RRB-1';
DROP OWNED BY metabase_borrower_reader;
DROP ROLE metabase_borrower_reader;
SELECT 'Reporting reader Borrowers upgrade route passed' AS result;
