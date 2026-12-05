\set ON_ERROR_STOP on
-- R211 V162 upgrade route, state at V161 (disposable cluster only): the PROD-only reporting login metabase_borrower_reader,
-- created as project/scripts/metabase/reporting-role.sql creates it (no password here), so V162 takes its grant branch.
CREATE ROLE metabase_borrower_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE metabase_borrower_reader SET default_transaction_read_only=on;
GRANT USAGE ON SCHEMA public TO metabase_borrower_reader;
INSERT INTO "Borrowers"("Row ID","Borrower Name","IG Group URL") VALUES('RRB-1','Reader fixture','https://ig.me/rrb-fixture');
DO $$ BEGIN
 IF has_table_privilege('metabase_borrower_reader','public."Borrowers"','SELECT') THEN RAISE EXCEPTION 'FAILED: SELECT before V162'; END IF;
END $$;
