\set ON_ERROR_STOP on
-- R213 V164 upgrade route at the head (after Test-ReportingReaderProposals-Before.sql at V163): the reporting login reads
-- today's proposed bank of a borrower, joined to public."Borrowers" as the messaging tool does, inside a read-only
-- transaction, and cannot write to the table.
BEGIN;
SET LOCAL ROLE metabase_borrower_reader;
SET LOCAL transaction_read_only=on;
DO $$ BEGIN
 IF (SELECT p.bank FROM public."Borrowers" b LEFT JOIN public.pwa_payment_account_proposals p
      ON p.borrower_id=b."Row ID" AND p.business_date=(now() AT TIME ZONE 'Asia/Bangkok')::date
     WHERE b."Row ID"='RRP-1') IS DISTINCT FROM 'TTB' THEN
  RAISE EXCEPTION 'FAILED: the reader cannot read the proposed bank';
 END IF;
END $$;
ROLLBACK;
BEGIN;
SET LOCAL ROLE metabase_borrower_reader;
DO $$ BEGIN
 BEGIN
  UPDATE public.pwa_payment_account_proposals SET bank='SCB' WHERE borrower_id='RRP-1';
 EXCEPTION WHEN insufficient_privilege THEN RETURN;
 END;
 RAISE EXCEPTION 'FAILED: the reader could update the proposals';
END $$;
ROLLBACK;
DO $$ BEGIN
 IF has_table_privilege('metabase_borrower_reader','public.pwa_payment_account_proposals','INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'FAILED: write privilege'; END IF;
END $$;
DELETE FROM "Borrowers" WHERE "Row ID"='RRP-1';
DROP OWNED BY metabase_borrower_reader;
DROP ROLE metabase_borrower_reader;
SELECT 'Reporting reader proposals upgrade route passed' AS result;
