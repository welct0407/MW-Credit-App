-- V165 (R216): Daily Analytics "Interest Received" is gross interest, excluding principal write-offs (owner decision of
-- 7 December 2026, option 1; Archie's design, accepted).
-- Until now refresh_daily_analytics_scoped wrote the raw daily sum of "Interest Paid"+"Late Charge Paid" to "Interest
-- Received", so on a write-off date a loss pair (interest -X) lowered it by the write-off. The reporting views have read
-- gross income since V130 (public.is_principal_writeoff); the stored snapshot now does the same:
--   "Interest Received" = sum("Interest Paid"+"Late Charge Paid") of the date's repayments that are not principal
--   write-offs (df10: postings and legacy zero-cash loss pairs, V130's predicate and its exact charge lookup).
-- Everything else is unchanged: "Net Profit" stays raw interest less expenses (gross less write-offs less expenses),
-- profit_days and "Unsettled Profit EOD", the partner columns, "Principal Returned", "Outstanding Principal EOD",
-- "Repayments Count" and "Model Version" 3.
-- Sections:
--  1. refresh_daily_analytics_scoped: its current definition with exact, counted replacements (V130's pattern for
--     reporting_income_monthly), CREATE OR REPLACE, R216 marker; owner, security, volatility, configuration, ACL and
--     comment are proved unchanged.
--  2. Grant: repayment_days now reads "Repayments"."Row ID" and "Ref Payment" (the predicate's inputs). The jobs owner
--     mw_jobs_owner_<env> reads "Repayments" column by column (the reviewed R053 manifest plus V133), so without the grant
--     pwa_job_run_v1 -> refresh_daily_analytics_scoped fails with "permission denied for table Repayments" (as after V132).
--  3. Restatement of the stored history: on every snapshot date with a write-off, "Interest Received" only is set to the
--     source gross. Fail-closed: every other column of every row is unchanged (hash), each restated date rises by exactly
--     that date's write-off principal, and "Interest Received" - "Business Expenses" - write-offs = "Net Profit".
--  4. The column comment.
-- No table, column, trigger or view change; no trigger is disabled. The UPDATE fires the row-change trigger as any write.
-- Rollback: a later migration restores the V164 body; the stored rows are restated again by an explicit refresh.

DO $preflight$
DECLARE body text; owner text;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.is_principal_writeoff(text,text,numeric,numeric,text,numeric,numeric,bigint)') IS NULL THEN
  RAISE EXCEPTION 'V165 needs V130 (public.is_principal_writeoff)'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public."Repayments"'::regclass AND attname='Late Charge Paid' AND NOT attisdropped) THEN
  RAISE EXCEPTION 'V165 needs V132 (the late-charge columns)'; END IF;
 body:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
 IF position('R216' IN body)>0 THEN RAISE EXCEPTION 'V165: refresh_daily_analytics_scoped is already patched (R216 marker present)'; END IF;
 IF to_regrole('mw_jobs_owner_'||CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END) IS NULL THEN
  RAISE EXCEPTION 'V165: the jobs owner role is missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  owner:=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
  IF NOT pg_has_role(current_user,owner,'USAGE') THEN
   RAISE EXCEPTION 'V165: % cannot replace refresh_daily_analytics_scoped owned by % (owner window required)',current_user,owner; END IF;
 END IF;
END $preflight$;

-- Snapshot of the replaced routine: owner, effective ACL, security, volatility, configuration and comment.
CREATE TEMP TABLE v165_routine ON COMMIT DROP AS
 SELECT p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,
  p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,obj_description(p.oid,'pg_proc') AS comment
 FROM pg_proc p WHERE p.oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure;

-- 1. refresh_daily_analytics_scoped: repayment_days adds the gross sum (write-offs excluded); metrics carries it; the
--    insert writes it to "Interest Received". The raw interest still feeds profit_days and "Net Profit".
--    The row subquery names its columns (no wx.*): a column-level reader such as the jobs owner holds only those.
DO $patch$
DECLARE definition text:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure); k integer; nl text:=E'\n'; old_text text; new_text text; edits text[][]:=ARRAY[
 ARRAY[$o$     sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) AS interest,count(*) AS repayments -- R118: profit is interest plus late charge
   FROM public."Repayments" GROUP BY "Payment Date"$o$,
  $n$     sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) AS interest,count(*) AS repayments, -- R118: profit is interest plus late charge
     -- R216 (V165): "Interest Received" is gross, without principal write-offs (V130's predicate and charge lookup).
     sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT loss_pair) AS gross
   FROM (SELECT wx."Payment Date",wx."Principal Paid",wx."Interest Paid",wx."Late Charge Paid",public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair FROM public."Repayments" wx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true) repayments GROUP BY "Payment Date"$n$],
 ARRAY[$o$     r.principal,r.interest,r.repayments,r.returned_eod,c.pending,p.pool,$o$,
  $n$     r.principal,r.interest,r.gross,r.repayments,r.returned_eod,c.pending,p.pool,$n$],
 ARRAY[$o$       coalesce(sum(interest) FILTER(WHERE d=dates.d),0) AS interest,
$o$,
  $n$       coalesce(sum(interest) FILTER(WHERE d=dates.d),0) AS interest,
       sum(gross) FILTER(WHERE d=dates.d) AS gross,
$n$],
 ARRAY[$o$   issued::money,loans::integer,principal::money,interest::money,repayments::integer,$o$,
  $n$   issued::money,loans::integer,principal::money,coalesce(gross,0)::money,repayments::integer,$n$]];
BEGIN
 -- The stored body has CRLF line ends (its source migrations did); the edits follow the body's line end, so a body
 -- with mixed line ends fails the count below.
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..array_length(edits,1) LOOP
  old_text:=replace(edits[k][1],E'\n',nl); new_text:=replace(edits[k][2],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN
   RAISE EXCEPTION 'V165: unexpected refresh_daily_analytics_scoped boundary %',k; END IF;
  definition:=replace(definition,old_text,new_text);
 END LOOP;
 -- pg_get_functiondef starts with CREATE OR REPLACE FUNCTION, so this replaces the function in place.
 EXECUTE definition;
END $patch$;

DO $check_function$
DECLARE o v165_routine; body text;
BEGIN
 SELECT * INTO o FROM v165_routine;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=o.old_oid AND p.oid='public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure
   AND pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective AND p.prosecdef=o.definer
   AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM o.comment) THEN
  RAISE EXCEPTION 'V165 changed the owner, ACL, security, volatility, configuration or comment of refresh_daily_analytics_scoped'; END IF;
 body:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
 IF position('R216 (V165)' IN body)=0 OR position('is_principal_writeoff' IN body)=0 OR position('coalesce(gross,0)::money' IN body)=0 THEN
  RAISE EXCEPTION 'V165: the R216 marker or the gross interest is missing from refresh_daily_analytics_scoped'; END IF;
END $check_function$;

-- 2. The jobs owner reads the two predicate inputs (V99/V132/V133 column-grant form; GRANT is idempotent).
DO $grant$
DECLARE jobs_owner text:='mw_jobs_owner_'||CASE current_database() WHEN 'loan_manager_prod' THEN 'prod' ELSE 'dev' END;
BEGIN
 EXECUTE format('GRANT SELECT ("Row ID","Ref Payment") ON public."Repayments" TO %I',jobs_owner);
 IF NOT (has_column_privilege(jobs_owner,'public."Repayments"','Row ID','SELECT') AND has_column_privilege(jobs_owner,'public."Repayments"','Ref Payment','SELECT')) THEN
  RAISE EXCEPTION 'V165: % does not read "Repayments"."Row ID" and "Ref Payment"',jobs_owner; END IF;
END $grant$;

-- 3. Restatement. The source per date, with the same predicate and lookup as the refresh: gross and write-off principal.
CREATE TEMP TABLE v165_source ON COMMIT DROP AS
 SELECT "Payment Date" AS d,
  coalesce(sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT loss_pair),0) AS gross,
  sum("Principal Paid"::numeric) FILTER(WHERE loss_pair) AS writeoff
 FROM (SELECT wx."Payment Date",wx."Principal Paid",wx."Interest Paid",wx."Late Charge Paid",public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair FROM public."Repayments" wx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true) repayments
 GROUP BY "Payment Date";

CREATE TEMP TABLE v165_before ON COMMIT DROP AS
 SELECT "Snapshot Date" AS d,"Interest Received"::numeric AS interest FROM public."Daily Analytics";
CREATE TEMP TABLE v165_others ON COMMIT DROP AS
 SELECT md5(coalesce(string_agg((to_jsonb(a)-'Interest Received')::text,E'\n' ORDER BY a."Snapshot Date"),'')) AS others,count(*) AS total
 FROM public."Daily Analytics" a;

UPDATE public."Daily Analytics" a SET "Interest Received"=s.gross::money
FROM v165_source s WHERE s.d=a."Snapshot Date" AND s.writeoff>0;

DO $check_restatement$
DECLARE bad text; v_others text; v_total bigint;
BEGIN
 SELECT md5(coalesce(string_agg((to_jsonb(a)-'Interest Received')::text,E'\n' ORDER BY a."Snapshot Date"),'')),count(*) INTO v_others,v_total FROM public."Daily Analytics" a;
 IF NOT EXISTS(SELECT 1 FROM v165_others o WHERE o.others=v_others AND o.total=v_total) THEN
  RAISE EXCEPTION 'V165: the restatement changed a column other than "Interest Received" or the row set of "Daily Analytics"'; END IF;
 -- Every date: unchanged without a write-off; raised by exactly the write-off and reconciling to "Net Profit" with one.
 SELECT string_agg(a."Snapshot Date"::text,', ' ORDER BY a."Snapshot Date") INTO bad
 FROM public."Daily Analytics" a JOIN v165_before b ON b.d=a."Snapshot Date" LEFT JOIN v165_source s ON s.d=a."Snapshot Date"
 WHERE CASE WHEN coalesce(s.writeoff,0)>0 THEN
   a."Interest Received"::numeric-b.interest IS DISTINCT FROM s.writeoff
   OR a."Interest Received"::numeric IS DISTINCT FROM s.gross
   OR a."Interest Received"::numeric-coalesce(a."Business Expenses"::numeric,0)-s.writeoff IS DISTINCT FROM a."Net Profit"::numeric
  ELSE a."Interest Received"::numeric IS DISTINCT FROM b.interest END;
 IF bad IS NOT NULL THEN
  RAISE EXCEPTION 'V165: restatement does not reconcile on % (stale snapshot: refresh the range, then migrate)',bad; END IF;
END $check_restatement$;

-- 4. The column meaning (data dictionary).
COMMENT ON COLUMN public."Daily Analytics"."Interest Received" IS 'Gross interest plus late charges paid on the date, excluding principal write-offs (df10: loss pairs and legacy ones per public.is_principal_writeoff). Net Profit still includes the write-off. R216 (V165).';
