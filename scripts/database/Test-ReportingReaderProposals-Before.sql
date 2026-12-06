\set ON_ERROR_STOP on
-- R213 V164 upgrade route, state at V163 (disposable cluster only): the PROD-only reporting login metabase_borrower_reader,
-- created as project/scripts/metabase/reporting-role.sql creates it (no password here), so V164 takes its grant branch.
CREATE ROLE metabase_borrower_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE metabase_borrower_reader SET default_transaction_read_only=on;
GRANT USAGE ON SCHEMA public TO metabase_borrower_reader;
GRANT SELECT ON public."Borrowers" TO metabase_borrower_reader;
INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES('RRP-1','Reader fixture');
INSERT INTO public.pwa_payment_account_proposals(borrower_id,business_date,bank,amount_due,likelihood,expected_amount,overdue,reason)
 VALUES('RRP-1',(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date,'TTB',100,0.5,50,false,'balance');
DO $$ BEGIN
 IF has_table_privilege('metabase_borrower_reader','public.pwa_payment_account_proposals','SELECT') THEN RAISE EXCEPTION 'FAILED: SELECT before V164'; END IF;
END $$;
