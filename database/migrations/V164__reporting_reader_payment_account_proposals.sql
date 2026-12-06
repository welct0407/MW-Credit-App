-- V164 (R213): table-level SELECT on public.pwa_payment_account_proposals for the PROD Metabase reporting login
-- metabase_borrower_reader.
--
-- Owner decision of 6 December 2026 ("Grant and promote to PROD"): the owner's Instagram messaging tool (Meta Muse)
-- sends, after its daily amount line, the payment instruction picture of the bank proposed for the borrower that day
-- (the Collection pane's "Proposed account", V162). It reads today's bank per borrower with the existing reporting
-- credential mw-metabase-reporting-password, as it reads public."Borrowers" (V163). The login stays read-only
-- (default_transaction_read_only=on, project/scripts/metabase/reporting-role.sql); this adds no write, no table, column,
-- trigger, function or data change. V162's rule otherwise holds: only mw_app_<env> and this login read the table.
--
-- metabase_borrower_reader exists in PROD only (V133) but database roles are instance-wide, so the grant also lands in
-- loan_manager_dev, where the login has no CONNECT and it has no effect; a disposable rebuild has no such role and skips
-- it. GRANT is idempotent. Undo: REVOKE SELECT ON public.pwa_payment_account_proposals FROM metabase_borrower_reader.
DO $grant$
BEGIN
 IF to_regrole('metabase_borrower_reader') IS NOT NULL THEN
  GRANT SELECT ON public.pwa_payment_account_proposals TO metabase_borrower_reader;
 END IF;
END $grant$;

-- Self-check: where the login exists it reads the table and holds no write on it.
DO $selfcheck$
BEGIN
 IF to_regrole('metabase_borrower_reader') IS NULL THEN RETURN; END IF;
 IF NOT has_table_privilege('metabase_borrower_reader','public.pwa_payment_account_proposals','SELECT') THEN
  RAISE EXCEPTION 'V164: metabase_borrower_reader cannot read public.pwa_payment_account_proposals';
 END IF;
 IF has_table_privilege('metabase_borrower_reader','public.pwa_payment_account_proposals','INSERT,UPDATE,DELETE,TRUNCATE') THEN
  RAISE EXCEPTION 'V164: metabase_borrower_reader holds a write privilege on public.pwa_payment_account_proposals';
 END IF;
END $selfcheck$;
