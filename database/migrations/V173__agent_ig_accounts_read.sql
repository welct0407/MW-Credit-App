-- V173 the integration agent reads a borrower's linked Instagram accounts (R234; the owner's instruction of 22 December
-- 2026, "start building, testing, push to dev then prod, then close the release").
-- A slip sent from a borrower's second Instagram account must count as that borrower's. V170 revoked every privilege of
-- mw_integration_agent on public.borrower_ig_accounts; this grants SELECT on the four columns its receipt masters read
-- (borrower_id, username, state, position) and nothing else: no Instagram id, photo, decision or time column, no write.
-- No table, column, row, routine or trigger changes.
-- The role exists only where the agent does, so a database without it skips the grant. Idempotent.
-- Rollback: turn receipt_people_rules_enabled off first (the agent then never reads the table); a later migration may revoke.

DO $grant$
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regclass('public.borrower_ig_accounts') IS NULL THEN RAISE EXCEPTION 'V173 needs V170'; END IF;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN
  GRANT SELECT (borrower_id,username,state,position) ON TABLE public.borrower_ig_accounts TO mw_integration_agent;
 END IF;
END $grant$;

-- Self-check: exactly these four columns, no table-level privilege and no write.
DO $selfcheck$
DECLARE got text[];
BEGIN
 IF to_regrole('mw_integration_agent') IS NULL THEN RETURN; END IF;
 SELECT array_agg(a.attname::text ORDER BY a.attname) INTO got FROM pg_attribute a
  WHERE a.attrelid='public.borrower_ig_accounts'::regclass AND a.attnum>0 AND NOT a.attisdropped
   AND has_column_privilege('mw_integration_agent',a.attrelid,a.attnum,'SELECT');
 IF got IS DISTINCT FROM ARRAY['borrower_id','position','state','username'] THEN RAISE EXCEPTION 'V173: unexpected readable columns %',got; END IF;
 IF has_table_privilege('mw_integration_agent','public.borrower_ig_accounts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege('mw_integration_agent','public.borrower_ig_accounts','INSERT,UPDATE,REFERENCES') THEN
  RAISE EXCEPTION 'V173: mw_integration_agent holds more than the column read'; END IF;
END $selfcheck$;
