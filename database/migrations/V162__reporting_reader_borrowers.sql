-- V162 (R211): table-level SELECT on public."Borrowers" for the PROD Metabase reporting login metabase_borrower_reader.
--
-- Owner decision of 5 December 2026: the owner's Instagram messaging tool (Meta Muse) reads each borrower's group chat
-- link ("IG Group URL", "IG Group Invite Link") with the existing reporting credential mw-metabase-reporting-password.
-- The owner chose the whole table over the three link columns ("grant a bigger scope of access"). The login stays
-- read-only (default_transaction_read_only=on, project/scripts/metabase/reporting-role.sql); this adds no write, no
-- table, column, trigger, function or data change.
--
-- metabase_borrower_reader exists in PROD only (V133), so DEV and a disposable rebuild skip the grant. GRANT is
-- idempotent. Undo: REVOKE SELECT ON public."Borrowers" FROM metabase_borrower_reader (its column grants elsewhere are
-- untouched by this migration).
DO $grant$
BEGIN
 IF to_regrole('metabase_borrower_reader') IS NOT NULL THEN
  GRANT SELECT ON public."Borrowers" TO metabase_borrower_reader;
 END IF;
END $grant$;

-- Self-check: where the login exists it reads the table and the two link columns, and holds no write on it.
DO $selfcheck$
BEGIN
 IF to_regrole('metabase_borrower_reader') IS NULL THEN RETURN; END IF;
 IF NOT has_table_privilege('metabase_borrower_reader','public."Borrowers"','SELECT')
    OR NOT has_column_privilege('metabase_borrower_reader','public."Borrowers"','IG Group URL','SELECT')
    OR NOT has_column_privilege('metabase_borrower_reader','public."Borrowers"','IG Group Invite Link','SELECT') THEN
  RAISE EXCEPTION 'V162: metabase_borrower_reader cannot read public."Borrowers"';
 END IF;
 IF has_table_privilege('metabase_borrower_reader','public."Borrowers"','INSERT,UPDATE,DELETE,TRUNCATE') THEN
  RAISE EXCEPTION 'V162: metabase_borrower_reader holds a write privilege on public."Borrowers"';
 END IF;
END $selfcheck$;
