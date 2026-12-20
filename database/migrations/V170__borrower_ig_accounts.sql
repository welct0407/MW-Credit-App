-- V170 several Instagram accounts per borrower and their profile photos (R226 B11; owner approval of 20 December 2026 for
-- the table public.borrower_ig_accounts, its routines, triggers and grants, the guarded SELECT for metabase_borrower_reader
-- and this migration, tested in disposable databases only; Archie's design, Byte's implementation).
-- A borrower may have several Instagram accounts. Position 1 is the primary, and "Borrowers"."Instagram Username" always
-- holds the primary's username (lower case, no "@"), so everything that reads the column today (the integration agent,
-- Muse, the DM link, reports) keeps working. Muse (the owner's messaging tool) reports the accounts it sees in a borrower's
-- group through the command service: an account not linked anywhere is flagged (pending) once for Will, never linked
-- automatically; a rejected one stays rejected. Muse also uploads the current profile photo of each linked account; the
-- bytes live in a private bucket, this table records only the digest, type, size and time of the one current photo.
-- Objects:
--  1. Table borrower_ig_accounts (owner: the migration runner): id, borrower_id (FK "Borrowers", ON DELETE SET NULL; null
--     only in state removing), username (normalized), igsid, state (linked, pending, rejected, removing), position (1 =
--     primary, linked only), source (migration, owner, muse), first_seen_at, last_seen_at, decided_by, decided_at, the
--     photo columns (all set or all null; only linked or removing rows), created_at, updated_at. Partial unique indexes: a
--     username and a non-null igsid are linked to at most one borrower, a position once per borrower, one pending or
--     rejected row per borrower and username.
--  2. pwa_ig_username_v1(text): the integration agent's rule (strip, lstrip "@", lower case); null when blank.
--  3. pwa_ig_accounts_version_v1(text): the expected version of the account operations, sha256 of the borrower's linked
--     and pending rows (services/business/ig-accounts.mjs computes the same text); null for a missing borrower.
--  4. pwa_ig_renumber_v1(text,text) and pwa_ig_remove_v1(text): internal helpers (positions 1..n with an optional first
--     account; an account leaves: a row with a photo becomes removing, borrower and position cleared, for the service to
--     delete the photo object and then the row; a row without one is deleted).
--  5. pwa_apply_ig_account_v1(text): the governed apply of borrower.ig-account-link, -unlink, -set-primary, -confirm and
--     -reject (journal owner only, invoker rights): borrower lock, P5B02 for a missing borrower or account, P5B01 for a stale
--     version, P5B04 (invalid_reference) for a username linked to another borrower; "Instagram Username" follows the
--     primary (null after the last unlink). A username that becomes linked (link, confirm) retires the pending rows of
--     the same username, so no borrower is left with a flag that can only fail.
--  6. pwa_ig_observe_v1(jsonb): Muse's observations [{igsid, username, groupUrl, observedAt}] (at most 500): a linked
--     account gets its igsid, last_seen_at and, when matched by igsid, its new username; an account linked nowhere becomes
--     pending once for the borrower whose "IG Group URL" is the group; a pending or rejected row only records the sighting;
--     a username of a Partner is skipped; a rename retires the pending rows of the new username. Replays change nothing.
--     Returns the counts.
--  7. Triggers on "Borrowers": AFTER INSERT OR UPDATE OF "Instagram Username" (pwa_ig_sync_borrower_v1: the field of
--     borrower.create and borrower.update sets or replaces the primary; a secondary's username makes it the primary; blank
--     removes the primary; a username linked to another borrower raises P5B04, and so does a new or changed username that
--     fails the link rule ^[a-z0-9._]{1,30}$ (not dots only), while a stored value that is not written again is left alone;
--     a new primary retires the pending rows of its username) and BEFORE DELETE (pwa_ig_borrower_delete_v1: rows with a
--     photo become removing, the others are deleted). Both are the migration runner's SECURITY DEFINER functions with the
--     pinned search_path and no EXECUTE grant (as pwa_track_row_change), so the mirror holds for every writer of
--     "Borrowers" (the reviewer DML role has no right on the table); an insert without a username touches nothing.
--  8. pwa_submit_operation_v2 (the canonical gate): the five operations, inputs {username} (^[a-z0-9._]{1,30}$, not dots
--     only) for link and {accountId} for the others, dispatched to pwa_apply_ig_account_v1. Commands of every other
--     operation keep their canonical text, so recorded journals replay exactly.
--  9. Data: each borrower with a non-blank normalized username gets a linked row at position 1 (source migration); when
--     several borrowers share one, the earliest created (then by "Row ID") gets it linked and the others a pending row for
--     Will. A value the table cannot hold (a control character, over 1024 bytes, or one that normalizes differently a
--     second time) is skipped: its borrower keeps it in "Borrowers", and a NOTICE names the borrower's "Row ID" (never the
--     value). "Borrowers" is not altered.
-- 10. Change log (V97): zzzzzzz_pwa_row_change('borrower_id') and zzzzzzz_pwa_row_truncate, ENABLE ALWAYS.
-- 11. Grants: mw_app_<env> SELECT, INSERT, UPDATE, DELETE on the table (the journal owner inherits them) and EXECUTE on the
--     username, version, helper and observe routines; the journal owner EXECUTE on the apply; metabase_borrower_reader
--     SELECT on the table where the role exists (PROD, the V163 pattern), so Muse can resolve a sender. PUBLIC and every
--     other grantee, including PROD's default-privilege grantee mw_integration_agent, are revoked. The read service's
--     column grants are the operator's (reader-capability-contract.json, configure-dev-read-role.py).
-- Preflight: V169 applied, no new object exists, every counted boundary occurs once, the runner can replace the gate
-- (owner window for mw_app_<env>_journal_owner), attach pwa_track_row_change() (owner window for mw_changes_owner_<env>)
-- and create triggers on "Borrowers".
-- Rollback: the service switch MUSE_HANDOFF_ENABLED stops Muse; a later migration restores the V169 gate and drops the
-- triggers and the table after the service has deleted every photo object.

DO $preflight$
DECLARE problems text[]:='{}'; suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; r text; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 FOREACH r IN ARRAY ARRAY['mw_app_'||suffix,'mw_app_'||suffix||'_journal_owner','mw_changes_owner_'||suffix] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN problems:=problems||format('V170 needs the role %s',r); END IF;
 END LOOP;
 IF to_regclass('public.borrower_ig_accounts') IS NOT NULL
   OR to_regprocedure('public.pwa_ig_username_v1(text)') IS NOT NULL OR to_regprocedure('public.pwa_ig_accounts_version_v1(text)') IS NOT NULL
   OR to_regprocedure('public.pwa_ig_renumber_v1(text,text)') IS NOT NULL OR to_regprocedure('public.pwa_ig_remove_v1(text)') IS NOT NULL
   OR to_regprocedure('public.pwa_apply_ig_account_v1(text)') IS NOT NULL OR to_regprocedure('public.pwa_ig_observe_v1(jsonb)') IS NOT NULL
   OR to_regprocedure('public.pwa_ig_sync_borrower_v1()') IS NOT NULL OR to_regprocedure('public.pwa_ig_borrower_delete_v1()') IS NOT NULL THEN
  problems:=problems||'V170: a new object already exists'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='theme_colour' AND NOT attisdropped) THEN
  problems:=problems||'V170 needs V169'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid='public."Borrowers"'::regclass AND k.contype='p' AND cardinality(k.conkey)=1
   AND (SELECT attname FROM pg_attribute WHERE attrelid=k.conrelid AND attnum=k.conkey[1])='Row ID') THEN problems:=problems||'V170: "Borrowers" primary key is not ("Row ID")'::text; END IF;
 IF (SELECT format_type(atttypid,atttypmod) FROM pg_attribute WHERE attrelid='public."Borrowers"'::regclass AND attname='Instagram Username' AND NOT attisdropped) IS DISTINCT FROM 'text'
   OR (SELECT format_type(atttypid,atttypmod) FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='Instagram Username' AND NOT attisdropped) IS DISTINCT FROM 'text'
   OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Borrowers"'::regclass AND attname='IG Group URL' AND NOT attisdropped) THEN
  problems:=problems||'V170: the Instagram columns of "Borrowers" and "Partners" differ'::text; END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public."Borrowers"'::regclass AND tgname IN ('zz_ig_accounts_sync','zz_ig_accounts_delete')) THEN
  problems:=problems||'V170: a "Borrowers" trigger already exists'::text; END IF;
 IF to_regprocedure('public.pwa_track_row_change()') IS NULL OR to_regprocedure('public.pwa_lock_key_v1(text,text)') IS NULL OR to_regprocedure('public.pwa_submit_operation_v2(text)') IS NULL THEN
  problems:=problems||'V170 needs pwa_track_row_change() (V97), pwa_lock_key_v1(text,text) (V93) and pwa_submit_operation_v2(text)'::text;
 ELSE
  IF NOT has_function_privilege(current_user,'public.pwa_track_row_change()','EXECUTE') THEN
   problems:=problems||format('%s cannot attach pwa_track_row_change() (owner window required: owner-authority-cli.mjs prepare --owner mw_changes_owner_%s)',current_user,suffix); END IF;
  IF position('V170' IN pg_get_functiondef('public.pwa_submit_operation_v2(text)'::regprocedure))>0 THEN problems:=problems||'V170: the gate is already patched'::text; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  IF NOT has_schema_privilege(current_user,'public','CREATE') THEN problems:=problems||format('%s lacks CREATE on schema public',current_user); END IF;
  -- Replacing the gate needs its owner's authority; a trigger on "Borrowers" needs the table owner's.
  FOR owner IN SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid='public.pwa_submit_operation_v2(text)'::regprocedure
   UNION SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid='public."Borrowers"'::regclass LOOP
   IF NOT pg_has_role(current_user,owner,'USAGE') THEN problems:=problems||format('%s cannot act for %s (owner window required)',current_user,owner); END IF;
  END LOOP;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V170 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot of the gate: owner, effective ACL, security, volatility, configuration and comment (the self-check compares).
CREATE TEMP TABLE v170_routines ON COMMIT DROP AS
 SELECT r.name AS routine,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)']) r(name) JOIN pg_proc p ON p.oid=r.name::regprocedure;

-- 2. The username rule (integration-agent receipt_master.username: strip, lstrip "@", casefold); null when blank.
CREATE FUNCTION public.pwa_ig_username_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $function$
 SELECT nullif(lower(ltrim(btrim(value,E' \t\n\r\f'||chr(11)),'@')),'')
$function$;
COMMENT ON FUNCTION public.pwa_ig_username_v1(text) IS 'R226: the Instagram username rule of the integration agent (strip whitespace, strip leading "@", lower case); null when blank.';

-- 1. The table.
CREATE TABLE public.borrower_ig_accounts (
 id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9-]{1,64}$'),
 borrower_id text REFERENCES public."Borrowers"("Row ID") ON DELETE SET NULL,
 username text NOT NULL CHECK (octet_length(username) BETWEEN 1 AND 1024 AND username=public.pwa_ig_username_v1(username) AND username !~ '[[:cntrl:]]'),
 igsid text CHECK (igsid ~ '^[0-9]{1,32}$'),
 state text NOT NULL CHECK (state IN ('linked','pending','rejected','removing')),
 position integer CHECK (position>=1),
 source text NOT NULL CHECK (source IN ('migration','owner','muse')),
 first_seen_at timestamptz,
 last_seen_at timestamptz,
 decided_by text,
 decided_at timestamptz,
 photo_sha256 text CHECK (photo_sha256 ~ '^[0-9a-f]{64}$'),
 photo_content_type text CHECK (photo_content_type IN ('image/jpeg','image/png')),
 photo_bytes integer CHECK (photo_bytes BETWEEN 1 AND 524288),
 photo_fetched_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT borrower_ig_accounts_removing CHECK ((state='removing')=(borrower_id IS NULL)),
 CONSTRAINT borrower_ig_accounts_position CHECK ((state='linked')=(position IS NOT NULL)),
 CONSTRAINT borrower_ig_accounts_photo CHECK ((photo_sha256 IS NULL)=(photo_content_type IS NULL) AND (photo_sha256 IS NULL)=(photo_bytes IS NULL) AND (photo_sha256 IS NULL)=(photo_fetched_at IS NULL)),
 CONSTRAINT borrower_ig_accounts_photo_state CHECK (photo_sha256 IS NULL OR state IN ('linked','removing')),
 CONSTRAINT borrower_ig_accounts_removing_photo CHECK (state<>'removing' OR photo_sha256 IS NOT NULL),
 CONSTRAINT borrower_ig_accounts_seen CHECK (last_seen_at IS NULL OR first_seen_at IS NULL OR last_seen_at>=first_seen_at)
);
CREATE UNIQUE INDEX borrower_ig_accounts_linked_username ON public.borrower_ig_accounts(username) WHERE state='linked';
CREATE UNIQUE INDEX borrower_ig_accounts_linked_igsid ON public.borrower_ig_accounts(igsid) WHERE state='linked' AND igsid IS NOT NULL;
CREATE UNIQUE INDEX borrower_ig_accounts_linked_position ON public.borrower_ig_accounts(borrower_id,position) WHERE state='linked';
CREATE UNIQUE INDEX borrower_ig_accounts_flagged ON public.borrower_ig_accounts(borrower_id,username) WHERE state IN ('pending','rejected');
CREATE INDEX borrower_ig_accounts_borrower ON public.borrower_ig_accounts(borrower_id);
CREATE INDEX borrower_ig_accounts_cleanup ON public.borrower_ig_accounts(photo_fetched_at) WHERE photo_sha256 IS NOT NULL;
COMMENT ON TABLE public.borrower_ig_accounts IS 'R226: the Instagram accounts of each borrower (linked, position 1 the primary whose username "Borrowers"."Instagram Username" holds), the accounts Muse flagged for Will (pending, rejected) and accounts whose photo object is still to be deleted (removing). Holds the digest of the one current profile photo, never the bytes. Written only by the V170 routines and the command service.';
COMMENT ON COLUMN public.borrower_ig_accounts.id IS 'R226: generated id; also the photo object name under the environment prefix.';
COMMENT ON COLUMN public.borrower_ig_accounts.borrower_id IS 'R226: the borrower; null only in state removing (the account left, its photo object is being deleted).';
COMMENT ON COLUMN public.borrower_ig_accounts.username IS 'R226: Instagram username, lower case without "@" (pwa_ig_username_v1); linked to at most one borrower.';
COMMENT ON COLUMN public.borrower_ig_accounts.igsid IS 'R226: Instagram-scoped id Muse reported; linked to at most one borrower.';
COMMENT ON COLUMN public.borrower_ig_accounts.state IS 'R226: linked (the borrower''s account), pending (flagged by Muse, waiting for Will), rejected (Will said it is not theirs; never flagged again), removing (photo deletion outstanding).';
COMMENT ON COLUMN public.borrower_ig_accounts.position IS 'R226: 1 = primary, then the order Will sees; linked rows only.';
COMMENT ON COLUMN public.borrower_ig_accounts.source IS 'R226: migration (the V170 copy of "Instagram Username"), owner (Will, in the app) or muse (flagged by Muse).';
COMMENT ON COLUMN public.borrower_ig_accounts.first_seen_at IS 'R226: first time Muse saw the account in the borrower''s group.';
COMMENT ON COLUMN public.borrower_ig_accounts.last_seen_at IS 'R226: latest time Muse saw the account in the borrower''s group.';
COMMENT ON COLUMN public.borrower_ig_accounts.decided_by IS 'R226: Partner ("Row ID") who linked, confirmed or rejected the account in the app.';
COMMENT ON COLUMN public.borrower_ig_accounts.decided_at IS 'R226: when that Partner decided.';
COMMENT ON COLUMN public.borrower_ig_accounts.photo_sha256 IS 'R226: sha256 of the current profile photo (JPEG or PNG, at most 512 KB, in the private photo bucket); null without one. Its first 16 hex are the avatarVersion of the borrower lists.';
COMMENT ON COLUMN public.borrower_ig_accounts.photo_content_type IS 'R226: image/jpeg or image/png, from the photo''s magic bytes.';
COMMENT ON COLUMN public.borrower_ig_accounts.photo_bytes IS 'R226: size of the current photo in bytes (at most 524288).';
COMMENT ON COLUMN public.borrower_ig_accounts.photo_fetched_at IS 'R226: when Muse last sent or confirmed the photo; a photo not refreshed for 30 days is deleted.';
COMMENT ON COLUMN public.borrower_ig_accounts.created_at IS 'R226: when the row was created.';
COMMENT ON COLUMN public.borrower_ig_accounts.updated_at IS 'R226: when the row last changed.';

-- 3. The version of a borrower's account list (the expected version of the account operations). The text hashed is
-- "ig-accounts-v1" and one line per linked or pending row, "id:username:state:position", ordered by state, position
-- (nulls last), username and id (byte order); services/business/ig-accounts.mjs computes the same text.
CREATE FUNCTION public.pwa_ig_accounts_version_v1(borrower text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $function$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM public."Borrowers" b WHERE b."Row ID"=borrower) THEN
  encode(sha256(convert_to('ig-accounts-v1'||coalesce((SELECT string_agg(E'\n'||t.id||':'||t.username||':'||t.state||':'||coalesce(t.position::text,''),'' ORDER BY t.state COLLATE "C",t.position NULLS LAST,t.username COLLATE "C",t.id COLLATE "C")
   FROM public.borrower_ig_accounts t WHERE t.borrower_id=borrower AND t.state IN ('linked','pending')),''),'UTF8')),'hex') END
$function$;
COMMENT ON FUNCTION public.pwa_ig_accounts_version_v1(text) IS 'R226: sha256 of the borrower''s linked and pending Instagram accounts (see V170; services/business/ig-accounts.mjs computes the same); null for a missing borrower. Invoker rights.';

-- 4. Helpers. Positions 1..n of the borrower's linked rows, the account p_first (when given) first and the others in their
-- order; rows are only written when a position changes. Returns the primary's username (null without a linked row).
CREATE FUNCTION public.pwa_ig_renumber_v1(p_borrower text,p_first text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
BEGIN
 IF EXISTS(SELECT 1 FROM (SELECT t.position,row_number() OVER (ORDER BY (t.id=p_first) IS NOT TRUE,t.position,t.id COLLATE "C") AS n
   FROM public.borrower_ig_accounts t WHERE t.borrower_id=p_borrower AND t.state='linked') x WHERE x.position<>x.n) THEN
  -- Two steps, so the per-borrower unique position never sees two rows at one position.
  UPDATE public.borrower_ig_accounts t SET position=t.position+100000 WHERE t.borrower_id=p_borrower AND t.state='linked';
  UPDATE public.borrower_ig_accounts t SET position=x.n,updated_at=clock_timestamp()
   FROM (SELECT s.id,row_number() OVER (ORDER BY (s.id=p_first) IS NOT TRUE,s.position,s.id COLLATE "C") AS n FROM public.borrower_ig_accounts s WHERE s.borrower_id=p_borrower AND s.state='linked') x
   WHERE t.id=x.id;
 END IF;
 RETURN (SELECT t.username FROM public.borrower_ig_accounts t WHERE t.borrower_id=p_borrower AND t.state='linked' AND t.position=1);
END $function$;
COMMENT ON FUNCTION public.pwa_ig_renumber_v1(text,text) IS 'R226: renumbers the borrower''s linked Instagram accounts 1..n (p_first first when given) and returns the primary''s username. Internal to the V170 routines. Invoker rights.';

CREATE FUNCTION public.pwa_ig_remove_v1(p_id text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
BEGIN
 -- A photo object outlives the row only as state removing: the command service deletes the object, then the row.
 UPDATE public.borrower_ig_accounts t SET state='removing',borrower_id=NULL,position=NULL,updated_at=clock_timestamp() WHERE t.id=p_id AND t.photo_sha256 IS NOT NULL;
 IF NOT FOUND THEN DELETE FROM public.borrower_ig_accounts t WHERE t.id=p_id; END IF;
END $function$;
COMMENT ON FUNCTION public.pwa_ig_remove_v1(text) IS 'R226: an Instagram account leaves its borrower: with a photo the row becomes removing (borrower and position cleared) for the command service to delete the object and then the row; without one it is deleted. Internal to the V170 routines. Invoker rights.';

-- 9. Data: the current usernames, before any trigger exists ("Borrowers" is not altered). pg_temp.v170_storable is the
-- table's username CHECK: a value that fails it is skipped (named by "Row ID" only), never allowed to abort the migration.
CREATE FUNCTION pg_temp.v170_storable(u text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
 $storable$SELECT u IS NOT NULL AND octet_length(u) BETWEEN 1 AND 1024 AND u=public.pwa_ig_username_v1(u) AND u!~'[[:cntrl:]]'$storable$;
DO $skipped$
DECLARE ids text;
BEGIN
 SELECT string_agg(b."Row ID",', ' ORDER BY b."Row ID" COLLATE "C") INTO ids FROM public."Borrowers" b
  WHERE public.pwa_ig_username_v1(b."Instagram Username") IS NOT NULL AND NOT pg_temp.v170_storable(public.pwa_ig_username_v1(b."Instagram Username"));
 IF ids IS NOT NULL THEN
  RAISE NOTICE 'V170: "Instagram Username" not migrated (a control character, over 1024 bytes or an unstable form; "Borrowers" keeps it) for borrowers %',ids;
 END IF;
END $skipped$;
INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source)
 SELECT gen_random_uuid()::text,x.id,x.username,CASE WHEN x.n=1 THEN 'linked' ELSE 'pending' END,CASE WHEN x.n=1 THEN 1 END,'migration'
 FROM (SELECT y.id,y.username,row_number() OVER (PARTITION BY y.username ORDER BY y.created NULLS LAST,y.id COLLATE "C") AS n
  FROM (SELECT b."Row ID" AS id,b."Creation Date" AS created,public.pwa_ig_username_v1(b."Instagram Username") AS username FROM public."Borrowers" b) y
  WHERE pg_temp.v170_storable(y.username)) x;

-- 7. "Borrowers" keeps the primary: the field of borrower.create and borrower.update sets or replaces it.
CREATE FUNCTION public.pwa_ig_sync_borrower_v1() RETURNS trigger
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
COMMENT ON FUNCTION public.pwa_ig_sync_borrower_v1() IS 'R226: AFTER INSERT OR UPDATE OF "Instagram Username" on "Borrowers": the username becomes the primary Instagram account (a secondary is promoted, a new one replaces the old primary and retires the pending rows of its username, blank removes it); a username linked to another borrower, or a new or changed one that fails ^[a-z0-9._]{1,30}$ (not dots only), raises P5B04. The migration runner''s definer, so every writer of "Borrowers" keeps the mirror; no EXECUTE grant.';

CREATE FUNCTION public.pwa_ig_borrower_delete_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
BEGIN
 UPDATE public.borrower_ig_accounts t SET state='removing',borrower_id=NULL,position=NULL,updated_at=clock_timestamp() WHERE t.borrower_id=OLD."Row ID" AND t.photo_sha256 IS NOT NULL;
 DELETE FROM public.borrower_ig_accounts t WHERE t.borrower_id=OLD."Row ID";
 RETURN OLD;
END $function$;
COMMENT ON FUNCTION public.pwa_ig_borrower_delete_v1() IS 'R226: BEFORE DELETE on "Borrowers": the borrower''s Instagram accounts leave with it (rows with a photo become removing for the command service to delete the object and the row; the others are deleted). The migration runner''s definer, so every writer of "Borrowers" keeps the mirror; no EXECUTE grant.';

CREATE TRIGGER zz_ig_accounts_sync AFTER INSERT OR UPDATE OF "Instagram Username" ON public."Borrowers" FOR EACH ROW EXECUTE FUNCTION public.pwa_ig_sync_borrower_v1();
CREATE TRIGGER zz_ig_accounts_delete BEFORE DELETE ON public."Borrowers" FOR EACH ROW EXECUTE FUNCTION public.pwa_ig_borrower_delete_v1();

-- 5. The governed apply of the five account operations (journal owner only, invoker rights like pwa_apply_loan_close_v2).
CREATE FUNCTION public.pwa_apply_ig_account_v1(canonical text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE e jsonb:=canonical::jsonb; i jsonb:=e#>'{command,inputs}'; op text:=e#>>'{command,operation}'; target text:=e#>>'{command,targetId}';
 actor text:=e#>>'{actor,partnerId}'; now_at timestamptz:=clock_timestamp(); account public.borrower_ig_accounts%ROWTYPE; next_position integer; first text; u text;
BEGIN
 IF (current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') OR current_user<>CASE current_database() WHEN 'loan_manager_prod' THEN 'mw_app_prod_journal_owner' ELSE 'mw_app_dev_journal_owner' END)
   OR op IS NULL OR op NOT IN ('borrower.ig-account-link','borrower.ig-account-unlink','borrower.ig-account-set-primary','borrower.ig-account-confirm','borrower.ig-account-reject') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Governed operation required'; END IF;
 PERFORM pg_advisory_xact_lock(public.pwa_lock_key_v1('borrower',target));
 PERFORM 1 FROM public."Borrowers" WHERE "Row ID"=target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P5B02'; END IF;
 IF public.pwa_ig_accounts_version_v1(target) IS DISTINCT FROM e#>>'{command,expectedVersion}' THEN RAISE EXCEPTION USING ERRCODE='P5B01'; END IF;
 IF op='borrower.ig-account-link' THEN
  u:=i->>'username';
  PERFORM pg_advisory_xact_lock(public.pwa_lock_key_v1('ig-username',u));
  SELECT * INTO account FROM public.borrower_ig_accounts t WHERE t.username=u AND t.state='linked' FOR UPDATE;
  IF FOUND AND account.borrower_id<>target THEN RAISE EXCEPTION USING ERRCODE='P5B04'; END IF;
  IF NOT FOUND THEN
   SELECT coalesce(max(t.position),0)+1 INTO next_position FROM public.borrower_ig_accounts t WHERE t.borrower_id=target AND t.state='linked';
   UPDATE public.borrower_ig_accounts t SET state='linked',position=next_position,decided_by=actor,decided_at=now_at,updated_at=now_at
    WHERE t.borrower_id=target AND t.username=u AND t.state IN ('pending','rejected') RETURNING * INTO account;
   IF NOT FOUND THEN
    INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,state,position,source,decided_by,decided_at,created_at,updated_at)
     VALUES(gen_random_uuid()::text,target,u,'linked',next_position,'owner',actor,now_at,now_at,now_at);
   END IF;
   -- Linked now: the pending flags of this username (other borrowers) are retired.
   DELETE FROM public.borrower_ig_accounts t WHERE t.username=u AND t.state='pending';
  END IF;
 ELSE
  SELECT * INTO account FROM public.borrower_ig_accounts t WHERE t.id=i->>'accountId' AND t.borrower_id=target FOR UPDATE;
  IF NOT FOUND OR account.state<>(CASE WHEN op IN ('borrower.ig-account-unlink','borrower.ig-account-set-primary') THEN 'linked' ELSE 'pending' END) THEN
   RAISE EXCEPTION USING ERRCODE='P5B02'; END IF;
  IF op='borrower.ig-account-unlink' THEN PERFORM public.pwa_ig_remove_v1(account.id);
  ELSIF op='borrower.ig-account-set-primary' THEN PERFORM public.pwa_ig_renumber_v1(target,account.id);
  ELSIF op='borrower.ig-account-reject' THEN
   UPDATE public.borrower_ig_accounts t SET state='rejected',decided_by=actor,decided_at=now_at,updated_at=now_at WHERE t.id=account.id;
  ELSE
   PERFORM pg_advisory_xact_lock(public.pwa_lock_key_v1('ig-username',account.username));
   IF EXISTS(SELECT 1 FROM public.borrower_ig_accounts t WHERE t.username=account.username AND t.state='linked') THEN RAISE EXCEPTION USING ERRCODE='P5B04'; END IF;
   SELECT coalesce(max(t.position),0)+1 INTO next_position FROM public.borrower_ig_accounts t WHERE t.borrower_id=target AND t.state='linked';
   UPDATE public.borrower_ig_accounts t SET state='linked',position=next_position,decided_by=actor,decided_at=now_at,updated_at=now_at WHERE t.id=account.id;
   DELETE FROM public.borrower_ig_accounts t WHERE t.username=account.username AND t.state='pending';
  END IF;
 END IF;
 first:=public.pwa_ig_renumber_v1(target,NULL);
 -- "Instagram Username" follows the primary (null after the last unlink); the sync trigger sees its own primary and stops.
 UPDATE public."Borrowers" SET "Instagram Username"=first WHERE "Row ID"=target AND public.pwa_ig_username_v1("Instagram Username") IS DISTINCT FROM first;
 RETURN jsonb_build_object('operation',op,'targetType','borrower','targetId',target,'paymentId',NULL,'plan',NULL,'predecessorRequestId',NULL);
END $function$;
COMMENT ON FUNCTION public.pwa_apply_ig_account_v1(text) IS 'mw-access:governance R226 borrower.ig-account-link, -unlink, -set-primary, -confirm and -reject for pwa_submit_operation_v2: under the borrower lock, P5B02 for a missing borrower or account, P5B01 for a stale pwa_ig_accounts_version_v1, P5B04 for a username linked to another borrower; a username linked by link or confirm retires its pending rows; "Instagram Username" follows the primary. Journal owner only; invoker rights.';

-- 6. Muse's observations (command service, Muse route). Invoker rights: mw_app_<env> holds the table DML itself.
CREATE FUNCTION public.pwa_ig_observe_v1(observations jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
DECLARE o jsonb; u text; sid text; seen timestamptz; now_at timestamptz:=clock_timestamp(); matches integer; borrower text; account public.borrower_ig_accounts%ROWTYPE;
 new_name text; new_sid text; updated integer:=0; flagged integer:=0; unchanged integer:=0; skipped integer:=0; n integer;
BEGIN
 IF observations IS NULL OR jsonb_typeof(observations) IS DISTINCT FROM 'array' OR jsonb_array_length(observations)>500 THEN
  RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
 FOR o IN SELECT x.value FROM jsonb_array_elements(observations) WITH ORDINALITY x(value,k) ORDER BY x.k LOOP
  -- Shape: igsid (digits or null), username, groupUrl and observedAt (an ISO time); a malformed one raises 22023.
  IF jsonb_typeof(o) IS DISTINCT FROM 'object' OR (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(o) key) IS DISTINCT FROM ARRAY['groupUrl','igsid','observedAt','username']
    OR (o->'igsid'<>'null'::jsonb AND (jsonb_typeof(o->'igsid') IS DISTINCT FROM 'string' OR o->>'igsid'!~'^[0-9]{1,32}$'))
    OR jsonb_typeof(o->'username') IS DISTINCT FROM 'string' OR jsonb_typeof(o->'groupUrl') IS DISTINCT FROM 'string' OR octet_length(o->>'groupUrl')>1024
    OR jsonb_typeof(o->'observedAt') IS DISTINCT FROM 'string' OR o->>'observedAt'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$' THEN
   RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  u:=public.pwa_ig_username_v1(o->>'username'); sid:=o->>'igsid';
  BEGIN seen:=least((o->>'observedAt')::timestamptz,now_at); EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END;
  -- Not an Instagram username, or a Partner's own account (Will, Lisa, Muse's page): never an account of a borrower.
  IF u IS NULL OR u!~'^[a-z0-9._]{1,30}$' OR u~'^[.]+$' OR EXISTS(SELECT 1 FROM public."Partners" p WHERE public.pwa_ig_username_v1(p."Instagram Username")=u) THEN
   skipped:=skipped+1; CONTINUE; END IF;
  PERFORM pg_advisory_xact_lock(public.pwa_lock_key_v1('ig-username',u));
  account:=NULL;
  IF sid IS NOT NULL THEN SELECT * INTO account FROM public.borrower_ig_accounts t WHERE t.igsid=sid AND t.state='linked' FOR UPDATE; END IF;
  IF account.id IS NULL THEN SELECT * INTO account FROM public.borrower_ig_accounts t WHERE t.username=u AND t.state='linked' FOR UPDATE; END IF;
  IF account.id IS NOT NULL THEN
   -- A linked account (of any borrower): its igsid, its sighting and, when matched by igsid, a free new username.
   new_name:=CASE WHEN account.username<>u AND sid IS NOT NULL AND account.igsid=sid AND NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts t WHERE t.username=u AND t.state='linked') THEN u ELSE account.username END;
   new_sid:=CASE WHEN account.igsid IS NULL AND sid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.borrower_ig_accounts t WHERE t.igsid=sid AND t.state='linked') THEN sid ELSE account.igsid END;
   UPDATE public.borrower_ig_accounts t SET username=new_name,igsid=new_sid,first_seen_at=coalesce(t.first_seen_at,seen),last_seen_at=greatest(t.last_seen_at,seen),updated_at=now_at
    WHERE t.id=account.id AND (t.username,t.igsid,t.first_seen_at,t.last_seen_at) IS DISTINCT FROM (new_name,new_sid,coalesce(t.first_seen_at,seen),greatest(t.last_seen_at,seen));
   GET DIAGNOSTICS n=ROW_COUNT;
   IF n>0 THEN updated:=updated+1; ELSE unchanged:=unchanged+1; END IF;
   -- A rename links the new username: its pending flags (this borrower's included) are retired.
   IF new_name<>account.username THEN DELETE FROM public.borrower_ig_accounts t WHERE t.username=new_name AND t.state='pending'; END IF;
   IF new_name<>account.username AND account.position=1 THEN
    UPDATE public."Borrowers" SET "Instagram Username"=new_name WHERE "Row ID"=account.borrower_id;
   END IF;
   CONTINUE;
  END IF;
  SELECT count(*),min(b."Row ID") INTO matches,borrower FROM public."Borrowers" b WHERE b."IG Group URL"=o->>'groupUrl';
  IF matches<>1 THEN skipped:=skipped+1; CONTINUE; END IF;
  -- Linked nowhere: pending once for the group's borrower; a pending or rejected row only records the sighting.
  UPDATE public.borrower_ig_accounts t SET igsid=CASE WHEN t.state='pending' THEN coalesce(sid,t.igsid) ELSE t.igsid END,
    first_seen_at=coalesce(t.first_seen_at,seen),last_seen_at=greatest(t.last_seen_at,seen),updated_at=now_at
   WHERE t.borrower_id=borrower AND t.username=u AND t.state IN ('pending','rejected')
    AND (t.igsid,t.first_seen_at,t.last_seen_at) IS DISTINCT FROM (CASE WHEN t.state='pending' THEN coalesce(sid,t.igsid) ELSE t.igsid END,coalesce(t.first_seen_at,seen),greatest(t.last_seen_at,seen));
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n>0 THEN updated:=updated+1;
  ELSIF EXISTS(SELECT 1 FROM public.borrower_ig_accounts t WHERE t.borrower_id=borrower AND t.username=u AND t.state IN ('pending','rejected')) THEN unchanged:=unchanged+1;
  ELSE
   INSERT INTO public.borrower_ig_accounts(id,borrower_id,username,igsid,state,source,first_seen_at,last_seen_at,created_at,updated_at)
    VALUES(gen_random_uuid()::text,borrower,u,sid,'pending','muse',seen,seen,now_at,now_at);
   flagged:=flagged+1;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('updated',updated,'flagged',flagged,'unchanged',unchanged,'skipped',skipped);
END $function$;
COMMENT ON FUNCTION public.pwa_ig_observe_v1(jsonb) IS 'R226: Muse''s observations [{igsid, username, groupUrl, observedAt}] (at most 500; 22023 when malformed): a linked account gets its igsid, sighting and (matched by igsid) a free new username, which retires the pending rows of that username; an account linked nowhere becomes pending once for the borrower whose "IG Group URL" is groupUrl; pending and rejected rows only record the sighting; Partner usernames and unknown groups are skipped. Returns {updated, flagged, unchanged, skipped}. Invoker rights.';

-- 8. The canonical gate: the five operations (exact, counted replacements, V161 method).
CREATE FUNCTION pg_temp.v170_patch(routine text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_functiondef(routine::regprocedure); k integer; o text; n text;
BEGIN
 IF position('V170' IN definition)>0 THEN RAISE EXCEPTION 'V170: % is already patched',routine; END IF;
 FOR k IN 1..array_length(edits,1)/2 LOOP
  o:=edits[2*k-1];n:=edits[2*k];
  IF position(o IN definition)=0 AND position(E'\n' IN o)>0 THEN o:=replace(o,E'\n',E'\r\n');n:=replace(n,E'\n',E'\r\n'); END IF;
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>1 THEN RAISE EXCEPTION 'V170: unexpected % boundary %',routine,k; END IF;
  definition:=replace(definition,o,n);
 END LOOP;
 IF position('V170' IN definition)=0 THEN RAISE EXCEPTION 'V170: % patch carries no V170 marker',routine; END IF;
 EXECUTE definition;
END $patch$;

SELECT pg_temp.v170_patch('public.pwa_submit_operation_v2(text)',ARRAY[
 $o$'rebate-settlement.create','rebate-settlement.delete') THEN RAISE EXCEPTION 'target'$o$,
 $n$'rebate-settlement.create','rebate-settlement.delete','borrower.ig-account-link','borrower.ig-account-unlink','borrower.ig-account-set-primary','borrower.ig-account-confirm','borrower.ig-account-reject') THEN RAISE EXCEPTION 'target'$n$,
 $o$ ELSIF op IN('borrower.delete','loan.delete','loan.undo-default','charge.delete','payment.delete','expense.delete','rebate-settlement.delete') THEN IF i<>'{}'::jsonb$o$,
 $n$ ELSIF op='borrower.ig-account-link' THEN /* V170: one normalized Instagram username */
 IF (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(i) key) IS DISTINCT FROM ARRAY['username'] OR jsonb_typeof(i->'username') IS DISTINCT FROM 'string' OR i->>'username'!~'^[a-z0-9._]{1,30}$' OR i->>'username'~'^[.]+$' THEN RAISE EXCEPTION 'ig account';END IF;
 input_text:='{"username":'||to_json(i->>'username')::text||'}';
 ELSIF op IN('borrower.ig-account-unlink','borrower.ig-account-set-primary','borrower.ig-account-confirm','borrower.ig-account-reject') THEN /* V170: one account of the borrower */
 IF (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(i) key) IS DISTINCT FROM ARRAY['accountId'] OR jsonb_typeof(i->'accountId') IS DISTINCT FROM 'string' OR i->>'accountId'!~'^[A-Za-z0-9-]{1,64}$' THEN RAISE EXCEPTION 'ig account';END IF;
 input_text:='{"accountId":'||to_json(i->>'accountId')::text||'}';
 ELSIF op IN('borrower.delete','loan.delete','loan.undo-default','charge.delete','payment.delete','expense.delete','rebate-settlement.delete') THEN IF i<>'{}'::jsonb$n$,
 $o$ELSIF split_part(op,'.',1)='charge' THEN result_value:=public.pwa_apply_charge_v2($1);ELSE$o$,
 $n$ELSIF split_part(op,'.',1)='charge' THEN result_value:=public.pwa_apply_charge_v2($1);ELSIF op LIKE 'borrower.ig-account-%' THEN result_value:=public.pwa_apply_ig_account_v1($1); /* V170 */ELSE$n$]);

-- 10. Change log (V97): every device's offline dataset sees an account change under its borrower.
CREATE TRIGGER zzzzzzz_pwa_row_change AFTER INSERT OR UPDATE OR DELETE ON public.borrower_ig_accounts FOR EACH ROW EXECUTE FUNCTION public.pwa_track_row_change('borrower_id');
CREATE TRIGGER zzzzzzz_pwa_row_truncate AFTER TRUNCATE ON public.borrower_ig_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.pwa_track_row_change('borrower_id');
ALTER TABLE public.borrower_ig_accounts ENABLE ALWAYS TRIGGER zzzzzzz_pwa_row_change;
ALTER TABLE public.borrower_ig_accounts ENABLE ALWAYS TRIGGER zzzzzzz_pwa_row_truncate;

-- 11. Grants. PROD's default privileges may add grantees to an object postgres creates (mw_integration_agent, R085): every
-- grantee other than the owner is removed before the roles' own grants.
DO $grants$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; app text; journal text; grantee text; fn regprocedure;
BEGIN
 app:='mw_app_'||suffix; journal:=app||'_journal_owner';
 REVOKE ALL ON TABLE public.borrower_ig_accounts FROM PUBLIC;
 FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid='public.borrower_ig_accounts'::regclass AND a.grantee<>0 AND a.grantee<>c.relowner LOOP
  EXECUTE format('REVOKE ALL ON TABLE public.borrower_ig_accounts FROM %I',grantee);
 END LOOP;
 IF to_regrole('mw_integration_agent') IS NOT NULL THEN REVOKE ALL ON TABLE public.borrower_ig_accounts FROM mw_integration_agent; END IF;
 FOREACH fn IN ARRAY ARRAY['public.pwa_ig_username_v1(text)'::regprocedure,'public.pwa_ig_accounts_version_v1(text)'::regprocedure,'public.pwa_ig_renumber_v1(text,text)'::regprocedure,
   'public.pwa_ig_remove_v1(text)'::regprocedure,'public.pwa_apply_ig_account_v1(text)'::regprocedure,'public.pwa_ig_observe_v1(jsonb)'::regprocedure,
   'public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
  FOR grantee IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid=fn AND a.grantee<>0 AND a.grantee<>p.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,grantee);
  END LOOP;
  IF to_regrole('mw_integration_agent') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mw_integration_agent',fn); END IF;
 END LOOP;
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.borrower_ig_accounts TO %I',app);
 FOREACH fn IN ARRAY ARRAY['public.pwa_ig_username_v1(text)'::regprocedure,'public.pwa_ig_accounts_version_v1(text)'::regprocedure,'public.pwa_ig_renumber_v1(text,text)'::regprocedure,
   'public.pwa_ig_remove_v1(text)'::regprocedure,'public.pwa_ig_observe_v1(jsonb)'::regprocedure] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,app);
 END LOOP;
 EXECUTE format('GRANT EXECUTE ON FUNCTION public.pwa_apply_ig_account_v1(text) TO %I',journal);
 -- Muse resolves a sender to a borrower through the PROD reporting login (V163); DEV and a disposable rebuild skip it.
 IF to_regrole('metabase_borrower_reader') IS NOT NULL THEN GRANT SELECT ON TABLE public.borrower_ig_accounts TO metabase_borrower_reader; END IF;
END $grants$;

-- Self-check.
DO $selfcheck$
DECLARE suffix text:=CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END; app text; journal text; got text[]; bad text; fn regprocedure; expected text[];
BEGIN
 app:='mw_app_'||suffix; journal:=app||'_journal_owner';
 -- The gate: patched, and its owner, ACL, security, volatility, configuration and comment unchanged.
 SELECT string_agg(o.routine,', ') INTO bad FROM v170_routines o JOIN pg_proc p ON p.oid=o.routine::regprocedure
  WHERE pg_get_userbyid(p.proowner)<>o.owner OR p.prosecdef<>o.definer OR p.provolatile<>o.volatile OR p.proconfig IS DISTINCT FROM o.config
   OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM o.comment
   OR (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner)
    IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(o.effective) a WHERE a.grantee<>p.proowner);
 IF bad IS NOT NULL OR (SELECT count(*) FROM v170_routines)<>1 THEN RAISE EXCEPTION 'V170 changed the owner, privileges, attributes or comment of %',coalesce(bad,'an unexpected routine set'); END IF;
 IF position('pwa_apply_ig_account_v1' IN pg_get_functiondef('public.pwa_submit_operation_v2(text)'::regprocedure))=0 THEN RAISE EXCEPTION 'V170: the gate is not patched'; END IF;
 -- The table: owned by the runner, exact grants, both ALWAYS change-log triggers.
 IF (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid='public.borrower_ig_accounts'::regclass)<>current_user THEN
  RAISE EXCEPTION 'V170: the table must be owned by the migration runner'; END IF;
 SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type ORDER BY (CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) COLLATE "C") INTO got
  FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='public.borrower_ig_accounts'::regclass AND a.grantee<>c.relowner;
 expected:=ARRAY[app||':DELETE',app||':INSERT',app||':SELECT',app||':UPDATE']||CASE WHEN to_regrole('metabase_borrower_reader') IS NULL THEN ARRAY[]::text[] ELSE ARRAY['metabase_borrower_reader:SELECT'] END;
 IF got IS DISTINCT FROM (SELECT array_agg(x ORDER BY x COLLATE "C") FROM unnest(expected) x) THEN RAISE EXCEPTION 'V170: table grants are %',got; END IF;
 IF to_regrole('metabase_borrower_reader') IS NOT NULL AND has_table_privilege('metabase_borrower_reader','public.borrower_ig_accounts','INSERT,UPDATE,DELETE,TRUNCATE') THEN
  RAISE EXCEPTION 'V170: metabase_borrower_reader holds a write privilege on public.borrower_ig_accounts'; END IF;
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.borrower_ig_accounts'::regclass AND NOT t.tgisinternal AND t.tgenabled='A'
   AND t.tgfoid='public.pwa_track_row_change()'::regprocedure AND t.tgnargs=1 AND t.tgargs=decode('626f72726f7765725f696400','hex')
   AND ((t.tgname='zzzzzzz_pwa_row_change' AND t.tgtype=29) OR (t.tgname='zzzzzzz_pwa_row_truncate' AND t.tgtype=32)))<>2
  OR (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public.borrower_ig_accounts'::regclass AND NOT t.tgisinternal)<>2 THEN
  RAISE EXCEPTION 'V170: the change-log triggers on borrower_ig_accounts differ'; END IF;
 IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid='public."Borrowers"'::regclass AND NOT t.tgisinternal AND t.tgenabled='O'
   AND ((t.tgname='zz_ig_accounts_sync' AND t.tgfoid='public.pwa_ig_sync_borrower_v1()'::regprocedure) OR (t.tgname='zz_ig_accounts_delete' AND t.tgfoid='public.pwa_ig_borrower_delete_v1()'::regprocedure)))<>2 THEN
  RAISE EXCEPTION 'V170: the "Borrowers" triggers differ'; END IF;
 -- The new routines: owned by the runner, invoker rights (the two "Borrowers" triggers: definers), pinned search_path, exact grants.
 FOR fn,expected IN SELECT x.fn::regprocedure,x.grants FROM (VALUES
   ('public.pwa_ig_username_v1(text)',ARRAY[app||':EXECUTE']),('public.pwa_ig_accounts_version_v1(text)',ARRAY[app||':EXECUTE']),
   ('public.pwa_ig_renumber_v1(text,text)',ARRAY[app||':EXECUTE']),('public.pwa_ig_remove_v1(text)',ARRAY[app||':EXECUTE']),
   ('public.pwa_ig_observe_v1(jsonb)',ARRAY[app||':EXECUTE']),('public.pwa_apply_ig_account_v1(text)',ARRAY[journal||':EXECUTE']),
   ('public.pwa_ig_sync_borrower_v1()',NULL::text[]),('public.pwa_ig_borrower_delete_v1()',NULL::text[])) x(fn,grants) LOOP
  IF (SELECT p.proowner FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM (SELECT c.relowner FROM pg_class c WHERE c.oid='public.borrower_ig_accounts'::regclass) THEN
   RAISE EXCEPTION 'V170: % must be owned by the migration runner',fn; END IF;
  -- The two "Borrowers" triggers are definers (every writer of "Borrowers" keeps the mirror); the others run as the caller.
  IF (SELECT p.prosecdef IS DISTINCT FROM (fn IN ('public.pwa_ig_sync_borrower_v1()'::regprocedure,'public.pwa_ig_borrower_delete_v1()'::regprocedure))
    OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public'] FROM pg_proc p WHERE p.oid=fn) THEN
   RAISE EXCEPTION 'V170: % has the wrong security mode or search_path',fn; END IF;
  SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) INTO got
   FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=fn AND a.grantee<>p.proowner;
  IF got IS DISTINCT FROM expected THEN RAISE EXCEPTION 'V170: grants of % are %',fn,got; END IF;
 END LOOP;
 IF obj_description('public.pwa_apply_ig_account_v1(text)'::regprocedure,'pg_proc') NOT LIKE 'mw-access:governance%' THEN RAISE EXCEPTION 'V170: the apply must carry the governance comment'; END IF;
 -- The data: one row per borrower with a storable username; per username one linked row, the earliest borrower's; nothing else.
 IF (SELECT count(*) FROM public.borrower_ig_accounts)<>(SELECT count(*) FROM public."Borrowers" WHERE pg_temp.v170_storable(public.pwa_ig_username_v1("Instagram Username")))
  OR (SELECT count(*) FROM public.borrower_ig_accounts WHERE state='linked')<>(SELECT count(DISTINCT public.pwa_ig_username_v1("Instagram Username")) FROM public."Borrowers" WHERE pg_temp.v170_storable(public.pwa_ig_username_v1("Instagram Username")))
  OR EXISTS(SELECT 1 FROM public.borrower_ig_accounts t JOIN public."Borrowers" b ON b."Row ID"=t.borrower_id
    WHERE t.username IS DISTINCT FROM public.pwa_ig_username_v1(b."Instagram Username") OR t.source<>'migration' OR t.state NOT IN ('linked','pending') OR (t.state='linked')<>(t.position IS NOT DISTINCT FROM 1))
  OR EXISTS(SELECT 1 FROM public.borrower_ig_accounts t JOIN public."Borrowers" b ON b."Row ID"=t.borrower_id JOIN public.borrower_ig_accounts l ON l.username=t.username AND l.state='linked'
    JOIN public."Borrowers" lb ON lb."Row ID"=l.borrower_id WHERE t.state='pending' AND (lb."Creation Date",lb."Row ID" COLLATE "C")>(b."Creation Date",b."Row ID" COLLATE "C")) THEN
  RAISE EXCEPTION 'V170: the migrated accounts differ from "Borrowers"."Instagram Username"'; END IF;
END $selfcheck$;
