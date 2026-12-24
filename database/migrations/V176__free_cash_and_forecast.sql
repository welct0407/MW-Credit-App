-- V176 (R243): the cash check knows what is owed, and the forecast starts from free cash and gross profit (approved
-- measures of 24 December 2026).
--
--  1. reporting_cash_daily: money booked as an expense but not yet paid is still held, so the reconciliation difference also
--     subtracts, for each date, the referral rebates still pending (REFERRAL_REBATE_V3: amount less its offset from the
--     Expense Date, less settlements from their settlement date) and the manual expenses still unpaid (no payer: from the
--     Expense Date; paid on a later Paid Date: until that day). Both follow what sync_cash_ledger moves, so a real gap still
--     shows. Appended: "Pending Rebates", "Unpaid Expenses", "Free Cash" (held - advance due - rebates - unpaid expenses).
--  2. reporting_forecast_context_v1: owed_to_cash_holders, pending_rebates, unpaid_expenses, free_cash appended for the
--     reporting date; current_cash stays the business cash held.
--  3. reporting_forecast_actuals_v1: interest is gross profit (interest + late charges); default loss pairs and loss
--     recoveries are not receipts and are left out.
--  4. reporting_forecast_inputs_v1 and forecast_schedule_v1: kept charges of a written-off loan ask for principal that
--     "Outstanding Principal" no longer holds, so the schedule compares them with the outstanding principal plus the
--     remaining loss (loan key loss; 0 when missing, so every loan without a loss is forecast exactly as before).
-- No table, column, trigger, role or data change. Owner, ACL, options, comments and existing columns are kept (self-check).
-- Rollback: a later migration restores the V175 definitions, keeping the appended columns.

DO $preflight$
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.reporting_income_daily'::regclass AND attname='Principal Recoveries' AND NOT attisdropped) THEN RAISE EXCEPTION 'V176 needs V175'; END IF;
END $preflight$;

CREATE TEMP TABLE v176_view ON COMMIT DROP AS
 SELECT v.name,c.oid AS relid,pg_get_userbyid(c.relowner) AS owner,coalesce(c.relacl::text,'') AS acl,coalesce(c.reloptions::text,'') AS options,
  coalesce(obj_description(c.oid,'pg_class'),'') AS comment,
  (SELECT coalesce(array_agg(d.objsubid||':'||d.description ORDER BY d.objsubid),'{}') FROM pg_description d WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) AS column_comments,
  (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||coalesce(a.attacl::text,'') ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  v.added
 FROM (VALUES
  ('reporting_cash_daily',ARRAY['Pending Rebates','Unpaid Expenses','Free Cash']::text[]),
  ('reporting_forecast_context_v1',ARRAY['owed_to_cash_holders','pending_rebates','unpaid_expenses','free_cash']::text[]),
  ('reporting_forecast_actuals_v1',ARRAY[]::text[]),
  ('reporting_forecast_inputs_v1',ARRAY[]::text[])
 ) v(name,added) JOIN pg_class c ON c.oid=to_regclass('public.'||quote_ident(v.name)) AND c.relkind='v';

CREATE TEMP TABLE v176_routine ON COMMIT DROP AS
 SELECT p.oid AS old_oid,pg_get_userbyid(p.proowner) AS owner,coalesce(p.proacl,acldefault('f',p.proowner)) AS effective,p.prosecdef AS definer,p.provolatile AS volatile,p.proconfig AS config,
  obj_description(p.oid,'pg_proc') AS comment FROM pg_proc p WHERE p.oid=to_regprocedure('public.forecast_schedule_v1(jsonb,jsonb,date,date)');

DO $owners$
DECLARE o record;
BEGIN
 IF (SELECT count(*) FROM v176_view)<>4 OR (SELECT count(*) FROM v176_routine)<>1 THEN RAISE EXCEPTION 'V176: an object to replace is missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  FOR o IN SELECT owner FROM v176_view UNION SELECT owner FROM v176_routine LOOP
   IF NOT pg_has_role(current_user,o.owner,'USAGE') THEN RAISE EXCEPTION 'V176: % cannot replace objects owned by % (owner window required)',current_user,o.owner; END IF;
  END LOOP;
 END IF;
END $owners$;

-- One view: every old text must occur exactly once in the current definition.
CREATE FUNCTION pg_temp.v176_patch(p_view text,p_edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_get_viewdef((SELECT relid FROM v176_view WHERE name=p_view),true); k integer;
BEGIN
 FOR k IN 1..cardinality(p_edits)/2 LOOP
  IF (length(definition)-length(replace(definition,p_edits[2*k-1],'')))/length(p_edits[2*k-1])<>1 THEN RAISE EXCEPTION 'V176: unexpected % boundary %',p_view,k; END IF;
  definition:=replace(definition,p_edits[2*k-1],p_edits[2*k]);
 END LOOP;
 EXECUTE format('CREATE OR REPLACE VIEW public.%I AS ',p_view)||definition;
END $$;

SELECT pg_temp.v176_patch('reporting_cash_daily',ARRAY[
$o$        ), amounts AS (
         SELECT d."Date",
$o$,
$n$        ), rebate_moves AS (
         SELECT x."Expense Date" AS d,
            GREATEST(x."Amount"::numeric - COALESCE(o."Amount Received"::numeric, 0::numeric), 0::numeric) AS amount
           FROM public."Business Expenses" x
             LEFT JOIN public."Payments" o ON o."Row ID" = x."Ref Offset Payment" AND o."Status" = 'Posted'::text
          WHERE x."Source Type" = 'Referral Rebate'::text AND x."Rule Version" = 'REFERRAL_REBATE_V3'::text
        UNION ALL
         SELECT GREATEST(s.settlement_date, x."Expense Date"),
            - a.amount
           FROM public.pwa_rebate_settlement_allocations a
             JOIN public.pwa_rebate_settlements s ON s.id = a.settlement_id
             JOIN public."Business Expenses" x ON x."Row ID" = a.expense_id
          WHERE x."Source Type" = 'Referral Rebate'::text AND x."Rule Version" = 'REFERRAL_REBATE_V3'::text
        ), rebates AS (
         SELECT rebate_moves.d,
            sum(rebate_moves.amount) AS amount
           FROM rebate_moves
          GROUP BY rebate_moves.d
        ), unpaid AS (
         SELECT m.d,
            sum(m.amount) AS amount
           FROM public."Business Expenses" x
             CROSS JOIN LATERAL ( VALUES (x."Expense Date",x."Amount"::numeric), (
                        CASE
                            WHEN x."Ref Paid By Cash Holder" IS NULL AND x."Ref Paid By Cash Account" IS NULL THEN NULL::date
                            ELSE x."Paid Date"
                        END,- x."Amount"::numeric)) m(d, amount)
          WHERE x."Source Type" = 'Manual'::text AND x."Amount"::numeric > 0::numeric AND (x."Ref Paid By Cash Holder" IS NULL AND x."Ref Paid By Cash Account" IS NULL OR x."Paid Date" > x."Expense Date") AND NOT (EXISTS ( SELECT 1
                   FROM public.r005_cash_cutover_sources r
                  WHERE r.source_type = 'Business Expense'::text AND r.source_row_id = x."Row ID"))
          GROUP BY m.d
        ), amounts AS (
         SELECT d."Date",
            COALESCE(( SELECT sum(b.amount) AS sum
                   FROM rebates b
                  WHERE b.d <= d."Date"), 0::numeric) AS rebates,
            COALESCE(( SELECT sum(u.amount) AS sum
                   FROM unpaid u
                  WHERE u.d <= d."Date"), 0::numeric) AS unpaid,
$n$,
$o$    held - advance - pool - retained AS "Cash Reconciliation Difference",
$o$,
$n$    held - advance - pool - retained - rebates - unpaid AS "Cash Reconciliation Difference",
$n$,
$o$            WHEN abs(held - advance - pool - retained) < 0.005 THEN 'Reconciled'::text
            ELSE 'Includes a cash reconciliation difference'::text
        END AS "Cash Status"
$o$,
$n$            WHEN abs(held - advance - pool - retained - rebates - unpaid) < 0.005 THEN 'Reconciled'::text
            ELSE 'Includes a cash reconciliation difference'::text
        END AS "Cash Status",
    rebates AS "Pending Rebates",
    unpaid AS "Unpaid Expenses",
    held - advance - rebates - unpaid AS "Free Cash"
$n$
]);

SELECT pg_temp.v176_patch('reporting_forecast_context_v1',ARRAY[
$o$          WHERE l."Row ID" IS NULL) AS orphan_charges
$o$,
$n$          WHERE l."Row ID" IS NULL) AS orphan_charges,
    c."Advance Due" AS owed_to_cash_holders,
    c."Pending Rebates" AS pending_rebates,
    c."Unpaid Expenses" AS unpaid_expenses,
    c."Free Cash" AS free_cash
$n$
]);

SELECT pg_temp.v176_patch('reporting_forecast_actuals_v1',ARRAY[
$o$  WHERE r."Payment Date" >= date_trunc($o$,
$n$     LEFT JOIN LATERAL ( SELECT c."Principal Due"::numeric AS principal,
            c."Interest Due"::numeric AS interest,
            ( SELECT count(*) AS count
                   FROM public."Repayments" n
                  WHERE n."Ref Charges" = c."Row ID") AS repayments
           FROM public."Charges" c
          WHERE c."Row ID" = r."Ref Charges" AND r."Ref Payment" IS NULL AND r."Principal Paid"::numeric > 0::numeric AND r."Interest Paid"::numeric = (- r."Principal Paid"::numeric)) wc ON true
  WHERE NOT public.is_principal_writeoff(r."Row ID", r."Ref Payment", r."Principal Paid"::numeric, r."Interest Paid"::numeric, r."Ref Charges", wc.principal, wc.interest, wc.repayments) AND r."Payment Date" >= date_trunc($n$
]);

SELECT pg_temp.v176_patch('reporting_forecast_inputs_v1',ARRAY[
$o$jsonb_build_object('original_rate', l."Original Daily Interest Rate")$o$,
$n$jsonb_build_object('original_rate', l."Original Daily Interest Rate", 'loss', GREATEST(COALESCE(l."Default Loss Amount"::numeric, 0::numeric), 0::numeric))$n$
]);

DO $schedule$
DECLARE definition text:=pg_get_functiondef((SELECT old_oid FROM v176_routine)); nl text:=E'\n'; k integer; old_text text; edits text[]:=ARRAY[
$o$ blocked boolean:=false; scheduled_principal$o$,
$n$ loss numeric; -- R243: principal written off and not recovered; kept charges still ask for it
 blocked boolean:=false; scheduled_principal$n$,
$o$ balance:=(l->>'balance')::numeric;daily_rate$o$,
$n$ balance:=(l->>'balance')::numeric;loss:=greatest(0,coalesce((l->>'loss')::numeric,0));daily_rate$n$,
$o$balance<0 OR scheduled_principal>balance+0.005 THEN$o$,
$n$balance<0 OR scheduled_principal>balance+loss+0.005 THEN$n$,
$o$   p:=balance;i:=(l->>'fixed')::numeric;$o$,
$n$   p:=CASE WHEN loss>0 THEN greatest(0,balance) ELSE balance END;i:=(l->>'fixed')::numeric;$n$,
$o$p>balance+0.005 OR scheduled_principal+simulated_principal+p>(l->>'balance')::numeric+0.005 THEN$o$,
$n$p>balance+loss+0.005 OR scheduled_principal+simulated_principal+p>(l->>'balance')::numeric+loss+0.005 THEN$n$];
BEGIN
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..cardinality(edits)/2 LOOP
  old_text:=replace(edits[2*k-1],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'V176: unexpected forecast_schedule_v1 boundary %',k; END IF;
  definition:=replace(definition,old_text,replace(edits[2*k],E'\n',nl));
 END LOOP;
 EXECUTE definition;
 IF NOT EXISTS(SELECT 1 FROM v176_routine o JOIN pg_proc p ON p.oid=o.old_oid WHERE pg_get_userbyid(p.proowner)=o.owner AND coalesce(p.proacl,acldefault('f',p.proowner))=o.effective
   AND p.prosecdef=o.definer AND p.provolatile=o.volatile AND p.proconfig IS NOT DISTINCT FROM o.config AND obj_description(p.oid,'pg_proc') IS NOT DISTINCT FROM o.comment) THEN
  RAISE EXCEPTION 'V176 changed the owner, ACL, security, volatility, configuration or comment of forecast_schedule_v1'; END IF;
END $schedule$;

DO $check$
DECLARE bad text;
BEGIN
 SELECT string_agg(o.name,', ' ORDER BY o.name) INTO bad FROM v176_view o LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||quote_ident(o.name))
 WHERE c.oid IS DISTINCT FROM o.relid OR pg_get_userbyid(c.relowner)<>o.owner OR coalesce(c.relacl::text,'')<>o.acl OR coalesce(c.reloptions::text,'')<>o.options
  OR coalesce(obj_description(c.oid,'pg_class'),'')<>o.comment
  OR (SELECT coalesce(array_agg(d.objsubid||':'||d.description ORDER BY d.objsubid),'{}') FROM pg_description d WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) IS DISTINCT FROM o.column_comments
  OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||coalesce(a.attacl::text,'') ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)
   IS DISTINCT FROM o.columns||ARRAY(SELECT n||':numeric:' FROM unnest(o.added) WITH ORDINALITY u(n,k) ORDER BY k);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V176 changed the owner, privileges, options, comments or existing columns of %',bad; END IF;
END $check$;
