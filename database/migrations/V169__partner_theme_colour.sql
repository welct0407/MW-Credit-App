-- V169 per-account theme colour (owner decisions and authorization of 16 December 2026 for one new nullable column and this
-- migration, tested in disposable databases only; Archie's design, Byte's implementation).
-- The PWA fills its header and bottom navigation with the colour the signed-in partner chose and derives its accent from it.
-- NULL is the default, "Environment colour": today's look exactly. The environment stays visible (the PWA keeps the
-- environment border, the theme-color meta and the DEV tag), so nothing here identifies DEV or PROD.
-- Objects:
--  1. Column "Partners".theme_colour text NULL, CHECK (lowercase #rrggbb), no default, no backfill, no index, a comment.
--  2. pwa_submit_operation_v2 (the canonical gate): preference.update accepts the optional input themeColour (JSON null or a
--     lowercase #rrggbb string; canonical position last, after statementDate, only when present). Commands without the key
--     keep their canonical text, so recorded journals replay exactly.
--  3. pwa_apply_preference_v2: theme_colour changes only when the key is present (null clears it); any other value raises
--     22023. Language and the statement context are written as before.
--  4. pwa_preference_version_v2: the hash gains "themeColour" only while the colour is not NULL, so every existing
--     preference version (all NULL after this migration) is unchanged.
--  5. pwa_apply_management_v2: the partner version (sha256 of to_jsonb of the row) leaves theme_colour out, as
--     services/business/management.mjs does, so a theme change never conflicts with an open partner form or a queued
--     partner.update, and every partner version is unchanged by this migration.
-- Signatures, owners, grants, security, volatility, configuration and comments of the four routines are unchanged (proved
-- below). Grants: none. The application roles read and write "Partners" at table level; the column-granted owners (notify,
-- chat) and the reader login get nothing for this column.
-- Rollback: a later migration restores the V168 bodies; the column stays (NULL reads as the environment colour).

DO $preflight$
DECLARE problems text[]:='{}'; r record;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Partners"'::regclass AND attname='theme_colour' AND attnum>0 AND NOT attisdropped) THEN
  problems:=problems||'V169: "Partners".theme_colour already exists'::text; END IF;
 FOR r IN SELECT x AS routine FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)','public.pwa_apply_preference_v2(text)','public.pwa_preference_version_v2(text)','public.pwa_apply_management_v2(text)']) x LOOP
  IF to_regprocedure(r.routine) IS NULL THEN problems:=problems||format('V169: %s is missing',r.routine);
  ELSIF position('V169' IN pg_get_functiondef(r.routine::regprocedure))>0 THEN problems:=problems||format('V169: %s is already patched',r.routine); END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  -- Replacing a routine needs its owner's authority (the owner window of the release).
  FOR r IN SELECT DISTINCT pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.oid IN ('public.pwa_submit_operation_v2(text)'::regprocedure,'public.pwa_apply_preference_v2(text)'::regprocedure,'public.pwa_preference_version_v2(text)'::regprocedure,'public.pwa_apply_management_v2(text)'::regprocedure) LOOP
   IF NOT pg_has_role(current_user,r.owner,'USAGE') THEN problems:=problems||format('%s cannot replace routines owned by %s (owner window required)',current_user,r.owner); END IF;
  END LOOP;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V169 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot of every routine this migration replaces in place: owner, effective ACL, security, volatility, configuration and
-- comment. The self-check compares them.
CREATE TEMP TABLE v169_routines ON COMMIT DROP AS
 SELECT r.name AS routine,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)','public.pwa_apply_preference_v2(text)','public.pwa_preference_version_v2(text)','public.pwa_apply_management_v2(text)']) r(name)
 JOIN pg_proc p ON p.oid=r.name::regprocedure;

-- Preference and partner (management) versions before the change; the self-check proves every one is unchanged.
CREATE TEMP TABLE v169_versions ON COMMIT DROP AS
 SELECT "Row ID" AS id,public.pwa_preference_version_v2("Row ID") AS version,encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') AS partner_version
 FROM public."Partners" p;

-- 1. The column.
ALTER TABLE public."Partners" ADD COLUMN theme_colour text NULL CONSTRAINT "Partners_theme_colour_check" CHECK (theme_colour ~ '^#[0-9a-f]{6}$');
COMMENT ON COLUMN public."Partners".theme_colour IS 'V169: the PWA theme colour this partner chose (lowercase #rrggbb) for the header, bottom navigation and accent; NULL is the environment colour (default). Set by the partner in About > Appearance through preference.update.';

-- Exact, counted replacements in a routine's current definition (V161 method): every boundary must occur exactly once, else
-- the migration fails; bodies first created from a CRLF file keep CRLF line ends and are matched as written.
CREATE FUNCTION pg_temp.v169_patch(routine text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_functiondef(routine::regprocedure); k integer; o text; n text;
BEGIN
 IF position('V169' IN definition)>0 THEN RAISE EXCEPTION 'V169: % is already patched',routine; END IF;
 FOR k IN 1..array_length(edits,1)/2 LOOP
  o:=edits[2*k-1];n:=edits[2*k];
  IF position(o IN definition)=0 AND position(E'\n' IN o)>0 THEN o:=replace(o,E'\n',E'\r\n');n:=replace(n,E'\n',E'\r\n'); END IF;
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>1 THEN RAISE EXCEPTION 'V169: unexpected % boundary %',routine,k; END IF;
  definition:=replace(definition,o,n);
 END LOOP;
 IF position('V169' IN definition)=0 THEN RAISE EXCEPTION 'V169: % patch carries no V169 marker',routine; END IF;
 EXECUTE definition;
END $patch$;

-- 2. The canonical gate: one optional input last, JSON null or a lowercase #rrggbb string.
SELECT pg_temp.v169_patch('public.pwa_submit_operation_v2(text)',ARRAY[
 $o$FROM jsonb_object_keys(i) key) IS DISTINCT FROM ARRAY['language','statementAccountId','statementDate'] OR$o$,
 $n$FROM jsonb_object_keys(i-'themeColour') key) IS DISTINCT FROM ARRAY['language','statementAccountId','statementDate'] /* V169: optional themeColour */ OR (i?'themeColour' AND i->'themeColour'<>'null'::jsonb AND (jsonb_typeof(i->'themeColour')<>'string' OR i->>'themeColour'!~'^#[0-9a-f]{6}$')) OR$n$,
 $o$,"statementDate":'||coalesce(to_json(i->>'statementDate')::text,'null')||'}';$o$,
 $n$,"statementDate":'||coalesce(to_json(i->>'statementDate')::text,'null')||CASE WHEN i?'themeColour' THEN ',"themeColour":'||coalesce(to_json(i->>'themeColour')::text,'null') ELSE '' END||'}';$n$]);

-- 3. The preference write: the colour only when the key is present.
SELECT pg_temp.v169_patch('public.pwa_apply_preference_v2(text)',ARRAY[
 $o$ UPDATE public."Partners" SET "Language Preference"=i->>'language' WHERE "Row ID"=target;$o$,
 $n$ -- V169: the theme colour changes only when themeColour is present; null clears it (the environment colour).
 IF i?'themeColour' AND i->'themeColour'<>'null'::jsonb AND (jsonb_typeof(i->'themeColour')<>'string' OR i->>'themeColour'!~'^#[0-9a-f]{6}$') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid theme colour';END IF;
 UPDATE public."Partners" SET "Language Preference"=i->>'language',theme_colour=CASE WHEN i?'themeColour' THEN i->>'themeColour' ELSE theme_colour END WHERE "Row ID"=target;$n$]);

-- 4. The preference version: themeColour only while it is set, so a NULL colour leaves the hash as before.
SELECT pg_temp.v169_patch('public.pwa_preference_version_v2(text)',ARRAY[
 $o$ SELECT encode(sha256(convert_to(jsonb_build_object('partnerId',p."Row ID",'language',p."Language Preference",'context',to_jsonb(c))::text,'UTF8')),'hex')$o$,
 $n$ -- V169: the theme colour is part of the version only while it is set.
 SELECT encode(sha256(convert_to((jsonb_build_object('partnerId',p."Row ID",'language',p."Language Preference",'context',to_jsonb(c))||CASE WHEN p.theme_colour IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('themeColour',p.theme_colour) END)::text,'UTF8')),'hex')$n$]);

-- 5. The partner version leaves the theme colour out (services/business/management.mjs hashes the same jsonb).
SELECT pg_temp.v169_patch('public.pwa_apply_management_v2(text)',ARRAY[
 $o$ ELSIF kind='partner' THEN SELECT to_jsonb(t) INTO snapshot FROM public."Partners" t WHERE t."Row ID"=target FOR UPDATE;$o$,
 $n$ ELSIF kind='partner' THEN SELECT to_jsonb(t)-'theme_colour' INTO snapshot FROM public."Partners" t WHERE t."Row ID"=target FOR UPDATE; /* V169: the theme colour is a preference, not part of the partner version */$n$]);

-- Self-check.
DO $check$
DECLARE bad text;
BEGIN
 SELECT string_agg(o.routine,', ') INTO bad FROM v169_routines o JOIN pg_proc p ON p.oid=o.routine::regprocedure
  WHERE pg_get_userbyid(p.proowner)<>o.owner OR p.prosecdef<>o.definer OR p.provolatile<>o.volatile OR p.proconfig IS DISTINCT FROM o.config
   OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM o.comment
   OR (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner)
    IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(o.effective) a WHERE a.grantee<>p.proowner);
 IF bad IS NOT NULL OR (SELECT count(*) FROM v169_routines)<>4 THEN RAISE EXCEPTION 'V169 changed the owner, privileges, attributes or comment of %',coalesce(bad,'an unexpected routine set'); END IF;
 SELECT string_agg(r,', ') INTO bad FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)','public.pwa_apply_preference_v2(text)','public.pwa_preference_version_v2(text)','public.pwa_apply_management_v2(text)']) r
  WHERE position('V169' IN pg_get_functiondef(r::regprocedure))=0 OR position(CASE WHEN r LIKE '%management%' THEN '-''theme_colour''' ELSE 'themeColour' END IN pg_get_functiondef(r::regprocedure))=0;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V169: not patched: %',bad; END IF;
 -- The column: text, nullable, no default, its check and comment.
 IF (SELECT array_agg(format('%s:%s:%s',format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid))) FROM pg_attribute a
     LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE a.attrelid='public."Partners"'::regclass AND a.attname='theme_colour' AND NOT a.attisdropped AND col_description(a.attrelid,a.attnum) LIKE 'V169:%')
    IS DISTINCT FROM ARRAY['text:f:'] THEN RAISE EXCEPTION 'V169: the theme_colour column differs from the design'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public."Partners"'::regclass AND conname='Partners_theme_colour_check' AND contype='c' AND convalidated) THEN
  RAISE EXCEPTION 'V169: the theme_colour check is missing'; END IF;
 -- Every existing partner reads NULL and keeps its preference version.
 IF EXISTS(SELECT 1 FROM public."Partners" WHERE theme_colour IS NOT NULL) THEN RAISE EXCEPTION 'V169: an existing partner has a theme colour'; END IF;
 IF EXISTS(SELECT 1 FROM v169_versions v WHERE public.pwa_preference_version_v2(v.id) IS DISTINCT FROM v.version) THEN
  RAISE EXCEPTION 'V169: a preference version changed'; END IF;
 IF EXISTS(SELECT 1 FROM v169_versions v JOIN public."Partners" p ON p."Row ID"=v.id WHERE encode(sha256(convert_to((to_jsonb(p)-'theme_colour')::text,'UTF8')),'hex') IS DISTINCT FROM v.partner_version) THEN
  RAISE EXCEPTION 'V169: a partner version changed'; END IF;
END $check$;
