-- V171 rights of the two "Borrowers" Instagram triggers (R226 B11; owner approval of 20 December 2026, "Approve and start
-- B11", for the table public.borrower_ig_accounts, its routines, triggers and grants and this follow-up migration, tested in
-- disposable databases only; Archie's design, Byte's implementation).
-- V170's triggers on "Borrowers" ran with the rights of the writer. Every writer of "Borrowers" that holds no right on
-- public.borrower_ig_accounts (the reviewer DML role, a guarded maintenance login) then failed, even when it wrote no
-- Instagram username. V170 is shipped and immutable, so this migration changes the two triggers' functions in place:
--  1. pwa_ig_sync_borrower_v1 (AFTER INSERT OR UPDATE OF "Instagram Username"): replaced with one added early return, an
--     insert without a username touches nothing (there is no account to mirror); the rest of the body is V170's,
--     unchanged. It becomes SECURITY DEFINER.
--  2. pwa_ig_borrower_delete_v1 (BEFORE DELETE): becomes SECURITY DEFINER; its body is unchanged.
--  Both keep their owner (the migration runner, the owner of borrower_ig_accounts), the pinned search_path
--  pg_catalog, public, volatility and triggers; their comments say "definer" instead of "Invoker rights". EXECUTE stays
--  revoked from PUBLIC, every other grantee and mw_integration_agent (a trigger function needs no grant), as for
--  pwa_track_row_change. The routines the triggers call are the same owner's, so the mirror holds for every writer of
--  "Borrowers"; the account routines and the gate keep their invoker rights and grants.
-- No table, column, row, grant to a role or other routine changes.
-- Preflight: V170 applied and V171 not yet (both functions invoker rights, the early return absent), the triggers attached,
-- the runner can act for the functions' owner and create in schema public. Owner window: none beyond V170's (the runner
-- owns both functions; a promotion that applies V170 and V171 together keeps V170's windows).
-- Rollback: a later migration restores invoker rights and V170's body; the triggers stay attached throughout.

DO $preflight$
DECLARE problems text[]:='{}'; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regclass('public.borrower_ig_accounts') IS NULL OR to_regprocedure('public.pwa_ig_sync_borrower_v1()') IS NULL
   OR to_regprocedure('public.pwa_ig_borrower_delete_v1()') IS NULL OR to_regprocedure('public.pwa_ig_username_v1(text)') IS NULL THEN
  problems:=problems||'V171 needs V170'::text;
 ELSE
  IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN ('public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure) AND p.prosecdef)
    OR position('TG_OP=''INSERT'' AND new_u IS NULL' IN (SELECT p.prosrc FROM pg_proc p WHERE p.oid='public.pwa_ig_sync_borrower_v1()'::regprocedure))>0 THEN
   problems:=problems||'V171: already applied'::text; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN ('public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure)
    AND (p.proowner IS DISTINCT FROM (SELECT c.relowner FROM pg_class c WHERE c.oid='public.borrower_ig_accounts'::regclass)
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public'])) THEN
   problems:=problems||'V171: the trigger functions differ from V170 (owner or search_path)'::text; END IF;
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public."Borrowers"'::regclass AND NOT t.tgisinternal
    AND ((t.tgname='zz_ig_accounts_sync' AND t.tgfoid='public.pwa_ig_sync_borrower_v1()'::regprocedure) OR (t.tgname='zz_ig_accounts_delete' AND t.tgfoid='public.pwa_ig_borrower_delete_v1()'::regprocedure)))<>2 THEN
   problems:=problems||'V171: the "Borrowers" triggers differ from V170'::text; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
   IF NOT has_schema_privilege(current_user,'public','CREATE') THEN problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
   -- Replacing a function or changing its security needs its owner's authority.
   FOR owner IN SELECT DISTINCT pg_get_userbyid(p.proowner) FROM pg_proc p
     WHERE p.oid IN ('public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure) LOOP
    IF NOT pg_has_role(current_user,owner,'USAGE') THEN problems:=problems||format('%s cannot act for %s (owner window required)',current_user,owner); END IF;
   END LOOP;
  END IF;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V171 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot: owner, volatility, body and effective ACL of both functions (the self-check compares).
CREATE TEMP TABLE v171_routines ON COMMIT DROP AS
 SELECT r.name AS routine,p.proowner AS owner,p.provolatile AS volatile,p.prosrc AS body,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective
 FROM unnest(ARRAY['public.pwa_ig_sync_borrower_v1()','public.pwa_ig_borrower_delete_v1()']) r(name) JOIN pg_proc p ON p.oid=r.name::regprocedure;

-- 1. The sync trigger: V170's body with the early return for an insert without a username; the runner's definer.
CREATE OR REPLACE FUNCTION public.pwa_ig_sync_borrower_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE new_u text:=public.pwa_ig_username_v1(NEW."Instagram Username"); head public.borrower_ig_accounts%ROWTYPE; other public.borrower_ig_accounts%ROWTYPE;
 next_position integer; new_id text; first text;
BEGIN
 -- A borrower created without a username has no account to mirror.
 IF TG_OP='INSERT' AND new_u IS NULL THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND new_u IS NOT DISTINCT FROM public.pwa_ig_username_v1(OLD."Instagram Username") THEN RETURN NULL; END IF;
 SELECT * INTO head FROM public.borrower_ig_accounts t WHERE t.borrower_id=NEW."Row ID" AND t.state='linked' AND t.position=1 FOR UPDATE;
 -- Already the primary (also the write-back of the V170 routines): nothing to do.
 IF new_u IS NOT DISTINCT FROM head.username THEN RETURN NULL; END IF;
 -- A new or changed username follows the link rule (a stored value that is not written again is never checked).
 IF new_u IS NOT NULL AND (new_u!~'^[a-z0-9._]{1,30}$' OR new_u~'^[.]+$') THEN
  RAISE EXCEPTION USING ERRCODE='P5B04',MESSAGE='Instagram username invalid';
 END IF;
 IF new_u IS NULL THEN
  PERFORM public.pwa_ig_remove_v1(head.id);
 ELSE
  PERFORM pg_advisory_xact_lock(public.pwa_lock_key_v1('ig-username',new_u));
  SELECT * INTO other FROM public.borrower_ig_accounts t WHERE t.username=new_u AND t.state='linked' FOR UPDATE;
  IF FOUND AND other.borrower_id<>NEW."Row ID" THEN
   RAISE EXCEPTION USING ERRCODE='P5B04',MESSAGE='Instagram account linked to another borrower';
  ELSIF FOUND THEN
   -- A secondary account of this borrower becomes the primary.
   PERFORM public.pwa_ig_renumber_v1(NEW."Row ID",other.id);
  ELSE
   -- A new primary replaces the old one.
   IF head.id IS NOT NULL THEN PERFORM public.pwa_ig_remove_v1(head.id); END IF;
   SELECT coalesce(max(t.position),0)+1 INTO next_position FROM public.borrower_ig_accounts t WHERE t.borrower_id=NEW."Row ID" AND t.state='linked';
   UPDATE public.borrower_ig_accounts t SET state='linked',position=next_position,updated_at=clock_timestamp()
    WHERE t.borrower_id=NEW."Row ID" AND t.username=new_u AND t.state IN ('pending','rejected') RETURNING t.id INTO new_id;
   IF new_id IS NULL THEN
    INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source) VALUES(gen_random_uuid()::text,NEW."Row ID",new_u,'linked',next_position,'owner') RETURNING id INTO new_id;
   END IF;
   -- The username is linked now: a pending flag of it (any borrower) could only fail, so it is retired.
   DELETE FROM public.borrower_ig_accounts t WHERE t.username=new_u AND t.state='pending';
   PERFORM public.pwa_ig_renumber_v1(NEW."Row ID",new_id);
  END IF;
 END IF;
 first:=public.pwa_ig_renumber_v1(NEW."Row ID",NULL);
 -- Blank with a secondary left: the secondary is now the primary, and the column says so.
 IF new_u IS NULL AND first IS NOT NULL THEN UPDATE public."Borrowers" SET "Instagram Username"=first WHERE "Row ID"=NEW."Row ID"; END IF;
 RETURN NULL;
END $function$;
COMMENT ON FUNCTION public.pwa_ig_sync_borrower_v1() IS 'R226: AFTER INSERT OR UPDATE OF "Instagram Username" on "Borrowers": the username becomes the primary Instagram account (a secondary is promoted, a new one replaces the old primary and retires the pending rows of its username, blank removes it; an insert without a username touches nothing); a username linked to another borrower, or a new or changed one that fails ^[a-z0-9._]{1,30}$ (not dots only), raises P5B04. The migration runner''s definer (V171), so every writer of "Borrowers" keeps the mirror; no EXECUTE grant.';

-- 2. The delete trigger: body unchanged; the runner's definer.
ALTER FUNCTION public.pwa_ig_borrower_delete_v1() SECURITY DEFINER;
COMMENT ON FUNCTION public.pwa_ig_borrower_delete_v1() IS 'R226: BEFORE DELETE on "Borrowers": the borrower''s Instagram accounts leave with it (rows with a photo become removing for the command service to delete the object and the row; the others are deleted). The migration runner''s definer (V171), so every writer of "Borrowers" keeps the mirror; no EXECUTE grant.';

-- 3. No EXECUTE grant on either: PUBLIC, every other grantee and PROD's default-privilege grantee are revoked.
DO $grants$
DECLARE grantee text; fn regprocedure;
BEGIN
 FOREACH fn IN ARRAY ARRAY['public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
  FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
  END LOOP;
  IF to_regrole('mw_integration_agent') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn); END IF;
 END LOOP;
END $grants$;

-- Self-check.
DO $selfcheck$
DECLARE got text[]; fn regprocedure; o record;
BEGIN
 FOR o IN SELECT * FROM v171_routines LOOP
  fn:=o.routine::regprocedure;
  -- Owner unchanged (the owner of borrower_ig_accounts), definer, pinned search_path, volatility unchanged.
  IF (SELECT p.proowner FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM o.owner
    OR o.owner IS DISTINCT FROM (SELECT c.relowner FROM pg_class c WHERE c.oid='public.borrower_ig_accounts'::regclass) THEN
   RAISE EXCEPTION 'V171: % must keep its owner, the owner of borrower_ig_accounts',fn; END IF;
  IF (SELECT NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public'] OR p.provolatile<>o.volatile FROM pg_proc p WHERE p.oid=fn) THEN
   RAISE EXCEPTION 'V171: % must be a definer with the pinned search_path and its volatility',fn; END IF;
  -- No grant to anyone but the owner.
  SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
  IF got IS NOT NULL THEN RAISE EXCEPTION 'V171: grants of % are %',fn,got; END IF;
  IF obj_description(fn,'pg_proc') NOT LIKE '%definer (V171)%' THEN RAISE EXCEPTION 'V171: the comment of % is not updated',fn; END IF;
 END LOOP;
 IF (SELECT count(*) FROM v171_routines)<>2 THEN RAISE EXCEPTION 'V171: unexpected routine set'; END IF;
 -- The bodies: the delete trigger's unchanged; the sync trigger's is V170's plus the early return only.
 IF (SELECT p.prosrc FROM pg_proc p WHERE p.oid='public.pwa_ig_borrower_delete_v1()'::regprocedure)
   IS DISTINCT FROM (SELECT s.body FROM v171_routines s WHERE s.routine='public.pwa_ig_borrower_delete_v1()') THEN
  RAISE EXCEPTION 'V171: the delete trigger body changed'; END IF;
 IF (SELECT replace(p.prosrc,E'\n -- A borrower created without a username has no account to mirror.\n IF TG_OP=''INSERT'' AND new_u IS NULL THEN RETURN NULL; END IF;','')
   FROM pg_proc p WHERE p.oid='public.pwa_ig_sync_borrower_v1()'::regprocedure)
   IS DISTINCT FROM (SELECT s.body FROM v171_routines s WHERE s.routine='public.pwa_ig_sync_borrower_v1()')
  OR position('TG_OP=''INSERT'' AND new_u IS NULL' IN (SELECT p.prosrc FROM pg_proc p WHERE p.oid='public.pwa_ig_sync_borrower_v1()'::regprocedure))=0 THEN
  RAISE EXCEPTION 'V171: the sync trigger body differs from V170''s plus the early return'; END IF;
 -- The triggers: still attached, enabled and the same functions.
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public."Borrowers"'::regclass AND NOT t.tgisinternal AND t.tgenabled='O'
   AND ((t.tgname='zz_ig_accounts_sync' AND t.tgfoid='public.pwa_ig_sync_borrower_v1()'::regprocedure) OR (t.tgname='zz_ig_accounts_delete' AND t.tgfoid='public.pwa_ig_borrower_delete_v1()'::regprocedure)))<>2 THEN
  RAISE EXCEPTION 'V171: the "Borrowers" triggers differ'; END IF;
END $selfcheck$;
