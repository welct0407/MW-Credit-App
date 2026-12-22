\set ON_ERROR_STOP on
-- R234 V173 upgrade route at the head (after Test-AgentIgAccounts-Before.sql at V172): the integration agent reads the
-- linked accounts of a borrower (receipt_master.LINKED_SQL), no other column, and writes nothing. V173 already took its
-- grant branch and self-check during the migrate; the harness then drops the role with PROD's default privileges, so it is
-- created again here and V173 is run a second time, which also proves that it can be repeated.
CREATE ROLE mw_integration_agent NOLOGIN NOSUPERUSER;
GRANT USAGE ON SCHEMA public TO mw_integration_agent;
\i database/migrations/V173__agent_ig_accounts_read.sql
BEGIN;
SET LOCAL ROLE mw_integration_agent;
DO $$ BEGIN
 IF (SELECT json_agg(a.username ORDER BY a.position)::text FROM public.borrower_ig_accounts a WHERE a.borrower_id='AIG-1' AND a.state='linked')
   IS DISTINCT FROM '["aig.primary", "aig.second"]' THEN RAISE EXCEPTION 'FAILED: linked accounts not readable'; END IF;
END $$;
DO $$ DECLARE s text; BEGIN
 FOREACH s IN ARRAY ARRAY['SELECT igsid FROM public.borrower_ig_accounts','SELECT * FROM public.borrower_ig_accounts','SELECT photo_sha256 FROM public.borrower_ig_accounts',
   'UPDATE public.borrower_ig_accounts SET position=9','DELETE FROM public.borrower_ig_accounts',
   'INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source) VALUES(''x'',''AIG-1'',''x'',''linked'',9,''owner'')'] LOOP
  BEGIN EXECUTE s; EXCEPTION WHEN insufficient_privilege THEN CONTINUE; END;
  RAISE EXCEPTION 'FAILED: allowed: %',s;
 END LOOP;
END $$;
ROLLBACK;
DELETE FROM public.borrower_ig_accounts WHERE borrower_id='AIG-1';
DELETE FROM "Borrowers" WHERE "Row ID"='AIG-1';
DROP OWNED BY mw_integration_agent;
DROP ROLE mw_integration_agent;
SELECT 'Agent Instagram accounts upgrade route passed' AS result;
