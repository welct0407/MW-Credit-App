-- V168 (R221): Daily Analytics "Principal Returned" excludes principal write-offs (owner request of 16 December 2026, "fix
-- the snapshot principal returned with a migration"; Archie's design, cloned from V165).
-- Until now refresh_daily_analytics_scoped wrote the raw daily sum of "Principal Paid" to "Principal Returned", so on a
-- write-off date a loss pair (principal +X, interest -X, no money received) counted as principal returned. The stored
-- snapshot now uses the same rule as "Interest Received" since V165:
--   "Principal Returned" = sum("Principal Paid") of the date's repayments that are not principal write-offs (df10:
--   postings and legacy zero-cash loss pairs, V130's predicate and V165's exact charge lookup, its loss_pair flag).
-- Everything else is unchanged: returned_eod stays the cumulative raw principal, so "Outstanding Principal EOD" and
-- "Available Cash EOD" still fall by the write-off; "Interest Received", "Net Profit", "Repayments Count", the partner
-- columns and "Model Version" 3 are as V165 left them.
-- Sections:
--  1. refresh_daily_analytics_scoped: its current definition with exact, counted replacements (V165's pattern),
--     CREATE OR REPLACE, R221 marker; owner, security, volatility, configuration, ACL and comment are proved unchanged.
--     No grant: repayment_days already reads "Principal Paid" and V165's predicate inputs.
--  2. Restatement of the stored history: on every snapshot date with a write-off, "Principal Returned" only is set to
--     the source principal without write-offs. Fail-closed: every other column of every row is unchanged (hash,
--     "Generated At" included), each restated date falls by exactly that date's write-off principal and equals the
--     source; a stale snapshot aborts.
--  3. The column comment.
-- No table, column, trigger or view change; no trigger is disabled. The UPDATE fires the row-change trigger as any write.
-- Rollback: a later migration restores the V165 body; the stored rows are restated again by an explicit refresh.

-- 0. The analytics refresh lock, before any read or edit (Chase's finding): refresh_daily_analytics_scoped takes
--    pg_try_advisory_xact_lock(7112026,7), so while V168 holds it no refresh runs (a new one fails "busy"), and a
--    refresh already running with the old body finishes and commits first, so its rows are what V168 reads and restates.
--    Blocking, bounded by the runner's lock_timeout (5s in Invoke-CloudFlyway.py): a running refresh usually ends within
--    it; past it V168 aborts and writes nothing.
DO $lock$
BEGIN
 PERFORM pg_advisory_xact_lock(7112026,7);
EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'V168: an analytics refresh holds the refresh lock (7112026,7) past lock_timeout; nothing was written, retry when it finishes';
END $lock$;

DO $preflight$
DECLARE body text; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.is_principal_writeoff(text,text,numeric,numeric,text,numeric,numeric,bigint)') IS NULL THEN
  RAISE EXCEPTION 'V168 needs V130 (public.is_principal_writeoff)'; END IF;
 body:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
 IF position('R216 (V165)' IN body)=0 THEN RAISE EXCEPTION 'V168 needs V165 (the loss_pair flag in refresh_daily_analytics_scoped)'; END IF;
 IF position('R221' IN body)>0 THEN RAISE EXCEPTION 'V168: refresh_daily_analytics_scoped is already patched (R221 marker present)'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  owner:=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
  IF NOT pg_has_role(current_user,owner,'USAGE') THEN
   RAISE EXCEPTION 'V168: % cannot replace refresh_daily_analytics_scoped owned by % (owner window required)',current_user,owner; END IF;
 END IF;
END $preflight$;

-- Snapshot of the replaced routine: owner, effective ACL, security, volatility, configuration and comment.
CREATE TEMP TABLE v168_routine ON COMMIT DROP AS
 SELECT p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM pg_proc p WHERE p.oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure;

-- 1. refresh_daily_analytics_scoped: repayment_days adds the principal without write-offs; metrics carries it; the
--    insert writes it to "Principal Returned". The raw principal still feeds returned_eod (Outstanding Principal EOD and
--    Available Cash EOD).
DO $patch$
DECLARE definition text:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure); k integer; nl text:=E'\n'; old_text text; new_text text; edits text[][]:=ARRAY[
 ARRAY[$o$     sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT loss_pair) AS gross
   FROM (SELECT wx."Payment Date"$o$,
  $n$     sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT loss_pair) AS gross,
     -- R221 (V168): "Principal Returned" is principal without principal write-offs (the same loss_pair flag).
     sum("Principal Paid"::numeric) FILTER(WHERE NOT loss_pair) AS returned
   FROM (SELECT wx."Payment Date"$n$],
 ARRAY[$o$     r.principal,r.interest,r.gross,r.repayments,r.returned_eod,c.pending,p.pool,$o$,
  $n$     r.principal,r.returned,r.interest,r.gross,r.repayments,r.returned_eod,c.pending,p.pool,$n$],
 ARRAY[$o$       sum(gross) FILTER(WHERE d=dates.d) AS gross,
$o$,
  $n$       sum(gross) FILTER(WHERE d=dates.d) AS gross,
       sum(returned) FILTER(WHERE d=dates.d) AS returned,
$n$],
 ARRAY[$o$   issued::money,loans::integer,principal::money,coalesce(gross,0)::money,repayments::integer,$o$,
  $n$   issued::money,loans::integer,coalesce(returned,0)::money,coalesce(gross,0)::money,repayments::integer,$n$]];
BEGIN
 -- The stored body may have CRLF line ends (its source migrations did); the edits follow the body's line end, so a body
 -- with mixed line ends fails the count below.
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..array_length(edits,1) LOOP
  old_text:=replace(edits[k][1],E'\n',nl); new_text:=replace(edits[k][2],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'V168: unexpected refresh_daily_analytics_scoped boundary %',k; END IF;
  definition:=replace(definition,old_text,new_text);
 END LOOP;
 -- pg_get_functiondef starts with CREATE OR REPLACE FUNCTION, so this replaces the function in place.
 EXECUTE definition;
END $patch$;

DO $check_function$
DECLARE o v168_routine; body text;
BEGIN
 SELECT * INTO o FROM v168_routine;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=o.old_oid AND p.oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure
   AND pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective AND p.prosecdef=o.definer
   AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM o.comment) THEN
  RAISE EXCEPTION 'V168 changed the owner, ACL, security, volatility, configuration or comment of refresh_daily_analytics_scoped'; END IF;
 body:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
 IF position('R221 (V168)' IN body)=0 OR position('coalesce(returned,0)::money' IN body)=0 OR position('principal::money' IN body)>0
   OR position('coalesce(sum(principal),0) AS returned_eod' IN body)=0 THEN
  RAISE EXCEPTION 'V168: the R221 marker, the principal without write-offs or the raw returned_eod is wrong in refresh_daily_analytics_scoped'; END IF;
END $check_function$;

-- 2. Restatement. The source per date, with the same predicate and lookup as the refresh: principal without write-offs
--    and write-off principal.
CREATE TEMP TABLE v168_source ON COMMIT DROP AS
 SELECT "Payment Date" AS d,
  coalesce(sum("Principal Paid"::numeric) FILTER(WHERE NOT loss_pair),0) AS returned,
  sum("Principal Paid"::numeric) FILTER(WHERE loss_pair) AS writeoff
 FROM (SELECT wx."Payment Date",wx."Principal Paid",public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair FROM public."Repayments" wx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true) repayments
 GROUP BY "Payment Date";

CREATE TEMP TABLE v168_before ON COMMIT DROP AS
 SELECT "Snapshot Date" AS d,"Principal Returned"::numeric AS returned FROM public."Daily Analytics";
CREATE TEMP TABLE v168_others ON COMMIT DROP AS
 SELECT md5(coalesce(string_agg((to_jsonb(a)-'Principal Returned')::text,E'\n' ORDER BY a."Snapshot Date"),'')) AS others,count(*) AS total
 FROM public."Daily Analytics" a;

UPDATE public."Daily Analytics" a SET "Principal Returned"=s.returned::money
FROM v168_source s WHERE s.d=a."Snapshot Date" AND s.writeoff>0;

DO $check_restatement$
DECLARE bad text; v_others text; v_total bigint;
BEGIN
 SELECT md5(coalesce(string_agg((to_jsonb(a)-'Principal Returned')::text,E'\n' ORDER BY a."Snapshot Date"),'')),count(*) INTO v_others,v_total FROM public."Daily Analytics" a;
 IF NOT EXISTS(SELECT 1 FROM v168_others o WHERE o.others=v_others AND o.total=v_total) THEN
  RAISE EXCEPTION 'V168: the restatement changed a column other than "Principal Returned" or the row set of "Daily Analytics"'; END IF;
 -- Every date: unchanged without a write-off; lowered by exactly the write-off and equal to the source with one.
 SELECT string_agg(a."Snapshot Date"::text,', ' ORDER BY a."Snapshot Date") INTO bad
 FROM public."Daily Analytics" a JOIN v168_before b ON b.d=a."Snapshot Date" LEFT JOIN v168_source s ON s.d=a."Snapshot Date"
 WHERE CASE WHEN coalesce(s.writeoff,0)>0 THEN
   b.returned-a."Principal Returned"::numeric IS DISTINCT FROM s.writeoff
   OR a."Principal Returned"::numeric IS DISTINCT FROM s.returned
  ELSE a."Principal Returned"::numeric IS DISTINCT FROM b.returned END;
 IF bad IS NOT NULL THEN
  RAISE EXCEPTION 'V168: restatement does not reconcile on % (stale snapshot: refresh the range, then migrate)',bad; END IF;
END $check_restatement$;

-- 3. The column meaning (data dictionary).
COMMENT ON COLUMN public."Daily Analytics"."Principal Returned" IS 'Principal repaid on the date, excluding principal write-offs (df10: loss pairs and legacy ones per public.is_principal_writeoff). Outstanding Principal EOD and Available Cash EOD still fall by the write-off. R221 (V168).';
