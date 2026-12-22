\set ON_ERROR_STOP on
-- R234 V173 upgrade route, state at V172 (disposable cluster only): the integration agent's role exists (as in PROD) and
-- cannot read public.borrower_ig_accounts (V170 revoked it), so V173 takes its grant branch.
DO $$ BEGIN
 IF to_regrole('mw_integration_agent') IS NULL THEN CREATE ROLE mw_integration_agent NOLOGIN NOSUPERUSER; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO mw_integration_agent;
INSERT INTO "Borrowers"("Row ID","Borrower Name","Instagram Username") VALUES('AIG-1','Agent accounts fixture','aig.primary');
INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source)
 VALUES('aig-second','AIG-1','aig.second','linked',2,'owner'),('aig-pending','AIG-1','aig.pending','pending',NULL,'muse');
DO $$ BEGIN
 IF has_any_column_privilege('mw_integration_agent','public.borrower_ig_accounts','SELECT') THEN RAISE EXCEPTION 'FAILED: readable before V173'; END IF;
END $$;
