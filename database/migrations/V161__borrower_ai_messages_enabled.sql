-- R210 borrower "AI Messages" flag (owner request and authorization of 5 December 2026 for the new column
-- "Borrowers"."AI Messages Enabled", this migration and PROD in this release; Archie's design D1, Byte's implementation).
-- The owner marks the borrowers who may later receive automated Instagram messages. Nothing reads the flag yet: no sender,
-- notification, agent or read-service path uses it (the read service stays off the column). "AI Collection Enabled" keeps
-- its meaning (inbound slip matching, the direct-message link, the group chat summary and review decisions).
-- Objects:
--  1. Column "Borrowers"."AI Messages Enabled" boolean NOT NULL DEFAULT false, no backfill (PostgreSQL stores the default
--     without rewriting the table), no index, no check (a boolean).
--  2. The borrower command: pwa_submit_operation_v2 accepts the optional input aiMessagesEnabled (a JSON boolean; null is
--     refused, the column is NOT NULL; canonical position last, right after igGroupInviteLink, only when present; canonical
--     text the JSON boolean). borrower.create writes it when present, else false; borrower.update writes it only when
--     present, so a command without the key keeps the stored flag. pwa_borrower_version_v2 hashes it after
--     igGroupInviteLink (the Node mirror versionSql in services/business/borrowers.mjs reads it through to_jsonb(b), absent
--     before V161).
-- Grants: none. The application roles read "Borrowers" at table level; the reader login holds column grants only and gets
-- none for this column (scripts/production/reader-capability-contract.json and scripts/configure-dev-read-role.py unchanged).
-- Every borrower version hash changes once (the version object gains "aiMessagesEnabled": false); a client editing with an
-- older version gets source_conflict and re-reads, as after V148 and V149.
-- Preflight: V149 is applied, the column does not exist, neither routine carries the R210 marker, the runner can replace
-- the routines. Self-check: owner, ACL, security, volatility, configuration and comment of both routines unchanged; the
-- column and its comment as designed; the R210 patches are in place.
-- Rollback: a later migration restores the V149 bodies; the column stays (false reads as not chosen).

DO $preflight$
DECLARE problems text[]:='{}'; r record;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Borrowers"'::regclass AND attname='IG Group Invite Link' AND attnum>0 AND NOT attisdropped)
   OR position('R154' IN pg_get_functiondef('public.pwa_submit_operation_v2(text)'::regprocedure))=0 THEN problems:=problems||'V161 needs V149 ("IG Group Invite Link")'::text; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Borrowers"'::regclass AND attname='AI Messages Enabled' AND attnum>0 AND NOT attisdropped) THEN
  problems:=problems||'V161: "Borrowers"."AI Messages Enabled" already exists'::text; END IF;
 IF position('R210' IN pg_get_functiondef('public.pwa_submit_operation_v2(text)'::regprocedure))>0 OR position('R210' IN pg_get_functiondef('public.pwa_borrower_version_v2(text)'::regprocedure))>0 THEN
  problems:=problems||'V161: a borrower routine is already patched'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  -- Replacing a routine needs its owner's authority (the owner window of the release).
  FOR r IN SELECT DISTINCT pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.oid IN ('public.pwa_submit_operation_v2(text)'::regprocedure,'public.pwa_borrower_version_v2(text)'::regprocedure) LOOP
   IF NOT pg_has_role(current_user,r.owner,'USAGE') THEN problems:=problems||format('%s cannot replace routines owned by %s (owner window required)',current_user,r.owner); END IF;
  END LOOP;
 END IF;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'V161 preflight: %',array_to_string(problems,'; '); END IF;
END $preflight$;

-- Snapshot of every routine this migration replaces in place: owner, effective ACL, security, volatility, configuration and
-- comment. The self-check compares them.
CREATE TEMP TABLE v161_routines ON COMMIT DROP AS
 SELECT r.name AS routine,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)','public.pwa_borrower_version_v2(text)']) r(name) JOIN pg_proc p ON p.oid=r.name::regprocedure;

-- 1. The column.
ALTER TABLE public."Borrowers" ADD COLUMN "AI Messages Enabled" boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public."Borrowers"."AI Messages Enabled" IS 'R210: the owner chose this borrower for automated Instagram messages (no sender reads it yet). Set by the owner in the PWA (Edit borrower, Borrowers > AI settings). Default false. Separate from AI Collection Enabled.';

-- Exact, counted replacements in a routine's current definition (V132/V135/V148/V149 method): every boundary must occur
-- exactly once, else the migration fails; bodies first created from a CRLF file keep CRLF line ends and are matched as written.
CREATE FUNCTION pg_temp.v161_patch(routine text, edits text[]) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE definition text:=pg_get_functiondef(routine::regprocedure); k integer; o text; n text;
BEGIN
 IF position('R210' IN definition)>0 THEN RAISE EXCEPTION 'V161: % is already patched',routine; END IF;
 FOR k IN 1..array_length(edits,1)/2 LOOP
  o:=edits[2*k-1];n:=edits[2*k];
  IF position(o IN definition)=0 AND position(E'\n' IN o)>0 THEN o:=replace(o,E'\n',E'\r\n');n:=replace(n,E'\n',E'\r\n'); END IF;
  IF (length(definition)-length(replace(definition,o,'')))/length(o)<>1 THEN RAISE EXCEPTION 'V161: unexpected % boundary %',routine,k; END IF;
  definition:=replace(definition,o,n);
 END LOOP;
 IF position('R210' IN definition)=0 THEN RAISE EXCEPTION 'V161: % patch carries no R210 marker',routine; END IF;
 EXECUTE definition;
END $patch$;

-- 2. The borrower command: one optional boolean input last, right after igGroupInviteLink, written only when present.
SELECT pg_temp.v161_patch('public.pwa_submit_operation_v2(text)',ARRAY[
 $o$jsonb_object_keys(i-'aiCollectionEnabled'-'referralRebateRate'-'referralRebateCap'-'igGroupUrl'-'igGroupInviteLink') key)$o$,
 $n$jsonb_object_keys(i-'aiCollectionEnabled'-'referralRebateRate'-'referralRebateCap'-'igGroupUrl'-'igGroupInviteLink'-'aiMessagesEnabled') key)$n$,
 $o$||CASE WHEN i?'igGroupInviteLink' THEN ARRAY['igGroupInviteLink'] ELSE ARRAY[]::text[] END LOOP$o$,
 $n$||CASE WHEN i?'igGroupInviteLink' THEN ARRAY['igGroupInviteLink'] ELSE ARRAY[]::text[] END||CASE WHEN i?'aiMessagesEnabled' THEN ARRAY['aiMessagesEnabled'] ELSE ARRAY[]::text[] END LOOP$n$,
 $o$THEN RAISE EXCEPTION 'invite';END IF;$o$,
 $n$THEN RAISE EXCEPTION 'invite';END IF;
  -- R210: the AI Messages flag, a JSON boolean (never null: the "AI Messages Enabled" column is NOT NULL).
  ELSIF k='aiMessagesEnabled' THEN IF jsonb_typeof(i->k) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'boolean';END IF;$n$,
 $o$WHEN k IN('hidden','aiCollectionEnabled','referralRebateRate','referralRebateCap') THEN (i->k)::text$o$,
 $n$WHEN k IN('hidden','aiCollectionEnabled','referralRebateRate','referralRebateCap','aiMessagesEnabled') THEN (i->k)::text$n$,
 $o$"Referral Rebate Cap","IG Group URL","IG Group Invite Link") VALUES($o$,
 $n$"Referral Rebate Cap","IG Group URL","IG Group Invite Link","AI Messages Enabled") VALUES($n$,
 $o$,i->>'igGroupUrl',i->>'igGroupInviteLink');$o$,
 $n$,i->>'igGroupUrl',i->>'igGroupInviteLink',CASE WHEN i?'aiMessagesEnabled' THEN (i->>'aiMessagesEnabled')::boolean ELSE false END);$n$,
 $o$"IG Group Invite Link"=CASE WHEN i?'igGroupInviteLink' THEN i->>'igGroupInviteLink' ELSE "IG Group Invite Link" END WHERE "Row ID"=target;$o$,
 $n$"IG Group Invite Link"=CASE WHEN i?'igGroupInviteLink' THEN i->>'igGroupInviteLink' ELSE "IG Group Invite Link" END,"AI Messages Enabled"=CASE WHEN i?'aiMessagesEnabled' THEN (i->>'aiMessagesEnabled')::boolean ELSE "AI Messages Enabled" END WHERE "Row ID"=target;$n$]);

-- The borrower version hashes the flag after the invite link (services/business/borrowers.mjs versionSql is the same
-- jsonb text).
SELECT pg_temp.v161_patch('public.pwa_borrower_version_v2(text)',ARRAY[
 $o$'igGroupInviteLink',b."IG Group Invite Link" )::text$o$,
 $n$'igGroupInviteLink',b."IG Group Invite Link",'aiMessagesEnabled',b."AI Messages Enabled" )::text$n$,
 $o$ -- R154: the Instagram group invite link is part of the version.$o$,
 $n$ -- R154: the Instagram group invite link is part of the version.
 -- R210: the AI Messages flag is part of the version.$n$]);

-- Self-check.
DO $check$
DECLARE bad text;
BEGIN
 SELECT string_agg(o.routine,', ') INTO bad FROM v161_routines o JOIN pg_proc p ON p.oid=o.routine::regprocedure
  WHERE pg_get_userbyid(p.proowner)<>o.owner OR p.prosecdef<>o.definer OR p.provolatile<>o.volatile OR p.proconfig IS DISTINCT FROM o.config
   OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM o.comment
   OR (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner)
    IS DISTINCT FROM (SELECT array_agg(a.grantee::text||':'||a.privilege_type ORDER BY a.grantee,a.privilege_type) FROM aclexplode(o.effective) a WHERE a.grantee<>p.proowner);
 IF bad IS NOT NULL OR (SELECT count(*) FROM v161_routines)<>2 THEN RAISE EXCEPTION 'V161 changed the owner, privileges, attributes or comment of %',coalesce(bad,'an unexpected routine set'); END IF;
 SELECT string_agg(r,', ') INTO bad FROM unnest(ARRAY['public.pwa_submit_operation_v2(text)','public.pwa_borrower_version_v2(text)']) r
  WHERE position('R210' IN pg_get_functiondef(r::regprocedure))=0 OR position('aiMessagesEnabled' IN pg_get_functiondef(r::regprocedure))=0;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V161: not patched: %',bad; END IF;
 -- The column: boolean, NOT NULL, default false, its comment.
 IF (SELECT array_agg(format('%s:%s:%s',format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid))) FROM pg_attribute a
     LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE a.attrelid='public."Borrowers"'::regclass AND a.attname='AI Messages Enabled' AND NOT a.attisdropped AND col_description(a.attrelid,a.attnum) LIKE 'R210:%')
    IS DISTINCT FROM ARRAY['boolean:t:false'] THEN RAISE EXCEPTION 'V161: the "AI Messages Enabled" column differs from the design'; END IF;
 -- Every existing borrower reads false.
 IF EXISTS(SELECT 1 FROM public."Borrowers" WHERE "AI Messages Enabled" IS DISTINCT FROM false) THEN RAISE EXCEPTION 'V161: an existing borrower is not false'; END IF;
END $check$;
