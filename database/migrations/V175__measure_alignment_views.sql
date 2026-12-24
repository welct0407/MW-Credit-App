-- V175 (R243): reporting views follow the approved measures of 24 December 2026.
--
--  * Gross profit = interest + late charges received; default loss pairs (df10:, legacy pairs through
--    public.is_principal_writeoff) and loss recoveries (df10:r:, V174) are left out of it.
--  * Existing write-off columns stay net of recoveries (what net profit subtracts). New columns, always appended last:
--    "... Gross" is the amount written off, "... Recoveries"/"Recovered" the amount paid back; gross - recovered = net.
--
-- Views (exact, counted replacements in the current definitions; no column is renamed, retyped, moved or dropped):
--  1. reporting_charge_payment_health_v1, reporting_loan_schedule_health_v1: a df10: row is loss accounting, not an
--     obligation, so a write-off that keeps its charges no longer makes the borrower's records invalid.
--  2. reporting_borrower_payment_health_v1: a fully recovered loss still counts as default history (category unchanged).
--  3. reporting_borrower_matrix_v2, olap_loans_analytics, olap_borrowers_analytics: a recovery row is no income, charge or
--     due date, so posting one moves no category input, accrued interest or on-time count.
--  4. olap_charges_analytics: a df10: row is never something to collect, so a borrower who paid everything on a partly
--     written-off loan is no longer Overdue; a kept, unpaid charge still is.
--  5. olap_borrowers_analytics: on-time rates divide as numerics (were 0 or 1); projected contribution before write-offs
--     (adds up to olap_portfolio_summary "Projected Monthly Profit"); "Closed Loan Principle" and "Return on Closed Loans"
--     use the original principal of closed loans only.
--  6. reporting_borrower_activity_daily_v1 and reporting_borrower_period_v1: interest_received is gross profit and
--     principal_returned is principal received, both without loss pairs; principal_written_off, principal_recovered and
--     net_profit are appended. The function is dropped and created again (its result type grows) with the same owner,
--     ACL and comment.
--  7. olap_portfolio_summary, reporting_income_daily, reporting_income_events, reporting_income_monthly, "Cash Dashboard",
--     olap_loans_analytics, olap_borrowers_analytics: appended loss and recovery columns.
-- No table, trigger, role or data change. Owner, ACL, column ACLs, options, comments and existing columns are kept
-- (self-check). Rollback: a later migration restores the V174 definitions, keeping the appended columns.

DO $preflight$
DECLARE o record;
BEGIN
 IF current_database() NOT IN ('loan_manager_dev','payment_rehearsal','loan_manager_prod') THEN RAISE EXCEPTION 'Unsupported application database'; END IF;
 IF to_regprocedure('public.default_recovery_sync(text,text[],text,text)') IS NULL THEN RAISE EXCEPTION 'V175 needs V174 (public.default_recovery_sync)'; END IF;
 IF to_regprocedure('public.reporting_borrower_period_v1(date,date,text)') IS NULL THEN RAISE EXCEPTION 'V175: reporting_borrower_period_v1 is missing'; END IF;
END $preflight$;

CREATE TEMP TABLE v175_view ON COMMIT DROP AS
 SELECT v.name,c.oid AS relid,pg_get_userbyid(c.relowner) AS owner,coalesce(c.relacl::text,'') AS acl,coalesce(c.reloptions::text,'') AS options,
  coalesce(obj_description(c.oid,'pg_class'),'') AS comment,
  (SELECT coalesce(array_agg(d.objsubid||':'||d.description ORDER BY d.objsubid),'{}') FROM pg_description d WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) AS column_comments,
  (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||coalesce(a.attacl::text,'') ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  v.added
 FROM (VALUES
  ('reporting_charge_payment_health_v1',ARRAY[]::text[]),
  ('reporting_loan_schedule_health_v1',ARRAY[]::text[]),
  ('reporting_borrower_payment_health_v1',ARRAY[]::text[]),
  ('reporting_borrower_matrix_v2',ARRAY[]::text[]),
  ('olap_charges_analytics',ARRAY[]::text[]),
  ('olap_loans_analytics',ARRAY['Default Loss Recovered','Default Loss Written Off']::text[]),
  ('olap_borrowers_analytics',ARRAY['Interest Received Gross','Principal Written Off','Principal Recovered','Net Profit']::text[]),
  ('olap_portfolio_summary',ARRAY['Principal Write-offs Gross MTD','Principal Write-offs Gross','Principal Recoveries MTD','Principal Recoveries']::text[]),
  ('reporting_income_daily',ARRAY['Principal Write-offs Gross','Principal Recoveries']::text[]),
  ('reporting_income_events',ARRAY['Principal Write-offs Gross','Principal Recoveries']::text[]),
  ('reporting_income_monthly',ARRAY['Principal Write-offs Gross','Principal Recoveries']::text[]),
  ('Cash Dashboard',ARRAY['Principal Write-offs Gross MTD','Principal Recoveries MTD']::text[]),
  ('reporting_borrower_activity_daily_v1',ARRAY['principal_written_off','principal_recovered','net_profit']::text[])
 ) v(name,added) JOIN pg_class c ON c.oid=to_regclass('public.'||quote_ident(v.name)) AND c.relkind='v';

DO $owners$
DECLARE o record;
BEGIN
 IF (SELECT count(*) FROM v175_view)<>13 THEN RAISE EXCEPTION 'V175: a view to replace is missing (% of 13)',(SELECT count(*) FROM v175_view); END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
  FOR o IN SELECT owner FROM v175_view UNION SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.reporting_borrower_period_v1(date,date,text)'::regprocedure LOOP
   IF NOT pg_has_role(current_user,o.owner,'USAGE') THEN RAISE EXCEPTION 'V175: % cannot replace objects owned by % (owner window required)',current_user,o.owner; END IF;
  END LOOP;
 END IF;
END $owners$;

-- One view: every old text must occur exactly once in the current definition.
CREATE FUNCTION pg_temp.v175_patch(p_view text,p_edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_get_viewdef((SELECT relid FROM v175_view WHERE name=p_view),true); k integer;
BEGIN
 FOR k IN 1..cardinality(p_edits)/2 LOOP
  IF (length(definition)-length(replace(definition,p_edits[2*k-1],'')))/length(p_edits[2*k-1])<>1 THEN RAISE EXCEPTION 'V175: unexpected % boundary %',p_view,k; END IF;
  definition:=replace(definition,p_edits[2*k-1],p_edits[2*k]);
 END LOOP;
 EXECUTE format('CREATE OR REPLACE VIEW public.%I AS ',p_view)||definition;
END $$;

SELECT pg_temp.v175_patch('reporting_charge_payment_health_v1',ARRAY[
$o$ AND NOT COALESCE(l."Defaulted", false) THEN 'Invalid source'::text$o$,
$n$ AND NOT COALESCE(l."Defaulted", false) AND NOT starts_with(c."Row ID", 'df10:'::text) THEN 'Invalid source'::text$n$
]);

SELECT pg_temp.v175_patch('reporting_loan_schedule_health_v1',ARRAY[
$o$           FROM "Charges"
$o$,
$n$           FROM "Charges"
          WHERE NOT starts_with("Charges"."Row ID", 'df10:'::text)
$n$
]);

SELECT pg_temp.v175_patch('reporting_borrower_payment_health_v1',ARRAY[
$o$count(*) FILTER (WHERE l."Defaulted" OR COALESCE(l."Default Loss Amount"::numeric, 0::numeric) > 0::numeric)$o$,
$n$count(*) FILTER (WHERE l."Defaulted" OR COALESCE(l."Default Loss Amount"::numeric, 0::numeric) > 0::numeric OR (EXISTS (SELECT 1 FROM public."Charges" dc WHERE dc."Ref Loans" = l."Row ID" AND starts_with(dc."Row ID", 'df10:'::text))))$n$
]);

SELECT pg_temp.v175_patch('reporting_borrower_matrix_v2',ARRAY[
$o$          WHERE r."Payment Date" >= (olap_reporting_date() - 30) AND r."Payment Date" < olap_reporting_date()
$o$,
$n$          WHERE r."Payment Date" >= (olap_reporting_date() - 30) AND r."Payment Date" < olap_reporting_date() AND NOT starts_with(r."Row ID", 'df10:r:'::text)
$n$
]);

SELECT pg_temp.v175_patch('olap_charges_analytics',ARRAY[
$o$                        CASE
                            WHEN c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text AND c."Charge Date" <= ctx.d$o$,
$n$                        CASE
                            WHEN starts_with(c."Row ID", 'df10:'::text) THEN NULL::text
                            WHEN c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text AND c."Charge Date" <= ctx.d$n$
]);

SELECT pg_temp.v175_patch('olap_loans_analytics',ARRAY[
$o$                           FROM olap_charges_analytics
                             CROSS JOIN ctx
$o$,
$n$                           FROM olap_charges_analytics
                             CROSS JOIN ctx
                          WHERE NOT starts_with(olap_charges_analytics."Row ID", 'df10:r:'::text)
$n$,
$o$    l."Original Daily Interest Rate"
   FROM ($o$,
$n$    l."Original Daily Interest Rate",
    round(COALESCE(rec.amount, 0::numeric), 2) AS "Default Loss Recovered",
    round(COALESCE(existing."Default Loss Amount"::numeric, 0::numeric) + COALESCE(rec.amount, 0::numeric), 2) AS "Default Loss Written Off"
   FROM ($n$,
$o$     JOIN "Loans" l ON l."Row ID" = existing."Row ID";$o$,
$n$     JOIN "Loans" l ON l."Row ID" = existing."Row ID"
     LEFT JOIN (SELECT rc."Ref Loans" AS id, - sum(rc."Principal Due"::numeric) AS amount FROM public."Charges" rc WHERE starts_with(rc."Row ID", 'df10:r:'::text) GROUP BY rc."Ref Loans") rec ON rec.id = existing."Row ID";$n$
]);

SELECT pg_temp.v175_patch('olap_borrowers_analytics',ARRAY[
$o$    b."Payment Request Token"
   FROM ( WITH ctx AS ($o$,
$n$    b."Payment Request Token",
    old_view."Interest Received Gross",
    old_view."Principal Written Off",
    old_view."Principal Recovered",
    old_view."Net Profit"
   FROM ( WITH ctx AS ($n$,
$o$                    COALESCE(sum(l."Default Loss Amount"::numeric), 0::numeric) AS loss,
$o$,
$n$                    COALESCE(sum(l."Default Loss Amount"::numeric), 0::numeric) AS loss,
                    COALESCE(sum(l."Principal Amount"::numeric) FILTER (WHERE l."Loan Status" = 'ปิดยอดแล้ว'::text), 0::numeric) AS closed_principal,
$n$,
$o$r."Payment Date" <= ctx.d AND (r."Interest Paid"::numeric + r."Late Charge Paid"::numeric) > 0::numeric), 0::numeric) AS profit30$o$,
$n$r."Payment Date" <= ctx.d AND (r."Interest Paid"::numeric + r."Late Charge Paid"::numeric) > 0::numeric AND NOT r.loss_pair), 0::numeric) AS profit30$n$,
$o$r."Payment Date" < ctx.d AND (r."Interest Paid"::numeric + r."Late Charge Paid"::numeric) > 0::numeric), 0::numeric) AS profit10$o$,
$n$r."Payment Date" < ctx.d AND (r."Interest Paid"::numeric + r."Late Charge Paid"::numeric) > 0::numeric AND NOT r.loss_pair), 0::numeric) AS profit10$n$,
$o$r."Payment Date" <= ctx.me), 0::numeric) AS mtd,
$o$,
$n$r."Payment Date" <= ctx.me AND NOT r.loss_pair), 0::numeric) AS mtd,
                    COALESCE(sum(r."Interest Paid"::numeric + r."Late Charge Paid"::numeric) FILTER (WHERE NOT r.loss_pair), 0::numeric) AS gross,
                    COALESCE(sum(r."Principal Paid"::numeric) FILTER (WHERE r.loss_pair AND NOT starts_with(r."Row ID", 'df10:r:'::text)), 0::numeric) AS written_off,
                    COALESCE(- sum(r."Principal Paid"::numeric) FILTER (WHERE starts_with(r."Row ID", 'df10:r:'::text)), 0::numeric) AS recovered,
$n$,
$o$                   FROM olap_repayments_analytics r
                     JOIN "Loans" l ON l."Row ID" = r."Ref Loans"
$o$,
$n$                   FROM (SELECT wx.*,public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair FROM public.olap_repayments_analytics wx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true) r
                     JOIN "Loans" l ON l."Row ID" = r."Ref Loans"
$n$,
$o$c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text), 0::numeric) AS overdue,
                    count(*) FILTER (WHERE c."Charge Date" < ctx.d AND c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text) AS overdue_count$o$,
$n$c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text), 0::numeric) AS overdue,
                    count(*) FILTER (WHERE c."Charge Date" < ctx.d AND c."Payment Status" IS DISTINCT FROM 'ชำระแล้ว'::text AND NOT starts_with(c."Row ID", 'df10:'::text)) AS overdue_count$n$,
$o$                   FROM olap_charges_analytics c
                     JOIN "Loans" l ON l."Row ID" = c."Ref Loans"
                     CROSS JOIN ctx
$o$,
$n$                   FROM olap_charges_analytics c
                     JOIN "Loans" l ON l."Row ID" = c."Ref Loans"
                     CROSS JOIN ctx
                  WHERE NOT starts_with(c."Row ID", 'df10:r:'::text)
$n$,
$o$                    COALESCE(b_1."Total Amount Loaned", 0::numeric) - COALESCE(b_1."Total Outstanding Principal", 0::numeric) AS "Closed Loan Principle",
$o$,
$n$                    COALESCE(lr.closed_principal, 0::numeric) AS "Closed Loan Principle",
$n$,
$o$                    COALESCE(er.rebate, 0::numeric) AS "Total Referral Rebate Earned"
$o$,
$n$                    COALESCE(er.rebate, 0::numeric) AS "Total Referral Rebate Earned",
                    COALESCE(rr.gross, 0::numeric) AS "Interest Received Gross",
                    COALESCE(rr.written_off, 0::numeric) AS "Principal Written Off",
                    COALESCE(rr.recovered, 0::numeric) AS "Principal Recovered",
                    COALESCE(rr.gross, 0::numeric) - COALESCE(rr.written_off, 0::numeric) + COALESCE(rr.recovered, 0::numeric) AS "Net Profit"
$n$,
$o$                    a."Total Referral Rebate Earned",
$o$,
$n$                    a."Total Referral Rebate Earned",
                    a."Interest Received Gross",
                    a."Principal Written Off",
                    a."Principal Recovered",
                    a."Net Profit",
$n$,
$o$                    b_1."Total Referral Rebate Earned",
$o$,
$n$                    b_1."Total Referral Rebate Earned",
                    b_1."Interest Received Gross",
                    b_1."Principal Written Off",
                    b_1."Principal Recovered",
                    b_1."Net Profit",
$n$,
$o$                    c."Total Referral Rebate Earned",
$o$,
$n$                    c."Total Referral Rebate Earned",
                    c."Interest Received Gross",
                    c."Principal Written Off",
                    c."Principal Recovered",
                    c."Net Profit",
$n$,
$o$            WHEN a."Historical Charge Count" = 0 THEN 0::bigint
                            ELSE a."On Time Charge Count" / a."Historical Charge Count"$o$,
$n$            WHEN a."Historical Charge Count" = 0 THEN 0::numeric
                            ELSE a."On Time Charge Count"::numeric / a."Historical Charge Count"::numeric$n$,
$o$            WHEN a."Recent 30D Charge Count" = 0 THEN 0::bigint
                            ELSE a."Recent 30D On Time Count" / a."Recent 30D Charge Count"$o$,
$n$            WHEN a."Recent 30D Charge Count" = 0 THEN 0::numeric
                            ELSE a."Recent 30D On Time Count"::numeric / a."Recent 30D Charge Count"::numeric$n$,
$o$            round(x."Total Referral Rebate Earned", 0) AS "Total Referral Rebate Earned"
$o$,
$n$            round(x."Total Referral Rebate Earned", 0) AS "Total Referral Rebate Earned",
            round(x."Interest Received Gross", 0) AS "Interest Received Gross",
            round(x."Principal Written Off", 0) AS "Principal Written Off",
            round(x."Principal Recovered", 0) AS "Principal Recovered",
            round(x."Net Profit", 0) AS "Net Profit"
$n$
]);

SELECT pg_temp.v175_patch('olap_portfolio_summary',ARRAY[
$o$repayments."Payment Date" <= ctx.me AND repayments.loss_pair), 0::numeric) AS writeoff_mtd
$o$,
$n$repayments."Payment Date" <= ctx.me AND repayments.loss_pair), 0::numeric) AS writeoff_mtd,
            COALESCE(sum(- repayments."Principal Paid"::numeric) FILTER (WHERE starts_with(repayments."Row ID", 'df10:r:'::text)), 0::numeric) AS recovery,
            COALESCE(sum(- repayments."Principal Paid"::numeric) FILTER (WHERE repayments."Payment Date" >= ctx.ms AND repayments."Payment Date" <= ctx.me AND starts_with(repayments."Row ID", 'df10:r:'::text)), 0::numeric) AS recovery_mtd
$n$,
$o$            rr.writeoff AS "Principal Write-offs"
$o$,
$n$            rr.writeoff AS "Principal Write-offs",
            rr.writeoff_mtd + rr.recovery_mtd AS "Principal Write-offs Gross MTD",
            rr.writeoff + rr.recovery AS "Principal Write-offs Gross",
            rr.recovery_mtd AS "Principal Recoveries MTD",
            rr.recovery AS "Principal Recoveries"
$n$,
$o$            a."Principal Write-offs",
$o$,
$n$            a."Principal Write-offs",
            a."Principal Write-offs Gross MTD",
            a."Principal Write-offs Gross",
            a."Principal Recoveries MTD",
            a."Principal Recoveries",
$n$,
$o$    round("Principal Write-offs", 0) AS "Principal Write-offs"
$o$,
$n$    round("Principal Write-offs", 0) AS "Principal Write-offs",
    round("Principal Write-offs Gross MTD", 0) AS "Principal Write-offs Gross MTD",
    round("Principal Write-offs Gross", 0) AS "Principal Write-offs Gross",
    round("Principal Recoveries MTD", 0) AS "Principal Recoveries MTD",
    round("Principal Recoveries", 0) AS "Principal Recoveries"
$n$
]);

SELECT pg_temp.v175_patch('reporting_income_daily',ARRAY[
$o$            sum(repayments."Late Charge Paid"::numeric) FILTER (WHERE NOT repayments.loss_pair) AS late
$o$,
$n$            sum(repayments."Late Charge Paid"::numeric) FILTER (WHERE NOT repayments.loss_pair) AS late,
            sum(- repayments."Principal Paid"::numeric) FILTER (WHERE starts_with(repayments."Row ID", 'df10:r:'::text)) AS recovery
$n$,
$o$            COALESCE(i.late, 0::numeric) AS late
$o$,
$n$            COALESCE(i.late, 0::numeric) AS late,
            COALESCE(i.recovery, 0::numeric) AS recovery
$n$,
$o$    late AS "Late Charges Received"
$o$,
$n$    late AS "Late Charges Received",
    writeoff + recovery AS "Principal Write-offs Gross",
    recovery AS "Principal Recoveries"
$n$
]);

SELECT pg_temp.v175_patch('reporting_income_events',ARRAY[
$o$            ELSE repayments."Late Charge Paid"::numeric
        END AS "Late Charges Received"
$o$,
$n$            ELSE repayments."Late Charge Paid"::numeric
        END AS "Late Charges Received",
        CASE
            WHEN repayments.loss_pair AND NOT starts_with(repayments."Row ID", 'df10:r:'::text) THEN repayments."Principal Paid"::numeric
            ELSE 0::numeric
        END AS "Principal Write-offs Gross",
        CASE
            WHEN starts_with(repayments."Row ID", 'df10:r:'::text) THEN - repayments."Principal Paid"::numeric
            ELSE 0::numeric
        END AS "Principal Recoveries"
$n$,
$o$    0::numeric AS "Late Charges Received"
$o$,
$n$    0::numeric AS "Late Charges Received",
    0::numeric AS "Principal Write-offs Gross",
    0::numeric AS "Principal Recoveries"
$n$
]);

SELECT pg_temp.v175_patch('reporting_income_monthly',ARRAY[
$o$            sum(unnamed_subquery."Principal Paid") FILTER (WHERE unnamed_subquery."Loss Pair") AS writeoff
$o$,
$n$            sum(unnamed_subquery."Principal Paid") FILTER (WHERE unnamed_subquery."Loss Pair") AS writeoff,
            sum(- unnamed_subquery."Principal Paid") FILTER (WHERE starts_with(unnamed_subquery."Repayment ID", 'df10:r:'::text)) AS recovery
$n$,
$o$    COALESCE(i.late, 0::numeric) AS "Late Charges Received"
$o$,
$n$    COALESCE(i.late, 0::numeric) AS "Late Charges Received",
    COALESCE(i.writeoff, 0::numeric) + COALESCE(i.recovery, 0::numeric) AS "Principal Write-offs Gross",
    COALESCE(i.recovery, 0::numeric) AS "Principal Recoveries"
$n$
]);

SELECT pg_temp.v175_patch('Cash Dashboard',ARRAY[
$o$ AND r.loss_pair), 0::numeric) AS writeoff
$o$,
$n$ AND r.loss_pair), 0::numeric) AS writeoff,
            COALESCE(sum(- r."Principal Paid"::numeric) FILTER (WHERE r."Payment Date" >= ctx.ms AND starts_with(r."Row ID", 'df10:r:'::text)), 0::numeric) AS recovery
$n$,
$o$            profit.writeoff,
$o$,
$n$            profit.writeoff,
            profit.recovery,
$n$,
$o$    allocated.writeoff AS "Principal Write-offs MTD"
$o$,
$n$    allocated.writeoff AS "Principal Write-offs MTD",
    allocated.writeoff + allocated.recovery AS "Principal Write-offs Gross MTD",
    allocated.recovery AS "Principal Recoveries MTD"
$n$
]);

SELECT pg_temp.v175_patch('reporting_borrower_activity_daily_v1',ARRAY[
$o$            (reporting_borrower_loan_facts_v1.loan_date IS NULL OR reporting_borrower_loan_facts_v1.original_principal IS NULL OR reporting_borrower_loan_facts_v1.borrower_id IS NULL)::integer::bigint AS invalid_events
$o$,
$n$            (reporting_borrower_loan_facts_v1.loan_date IS NULL OR reporting_borrower_loan_facts_v1.original_principal IS NULL OR reporting_borrower_loan_facts_v1.borrower_id IS NULL)::integer::bigint AS invalid_events,
            0::numeric AS written_off,
            0::numeric AS recovered
$n$,
$o$            r."Principal Paid"::numeric AS "Principal Paid",
            r."Interest Paid"::numeric + r."Late Charge Paid"::numeric AS "Interest Paid",
$o$,
$n$            CASE WHEN r.loss_pair THEN 0::numeric ELSE r."Principal Paid"::numeric END AS "Principal Paid",
            CASE WHEN r.loss_pair THEN 0::numeric ELSE r."Interest Paid"::numeric + r."Late Charge Paid"::numeric END AS "Interest Paid",
$n$,
$o$l."Ref Borrowers" IS NULL)::integer::bigint AS int8
           FROM olap_repayments_analytics r
$o$,
$n$l."Ref Borrowers" IS NULL)::integer::bigint AS int8,
            CASE WHEN r.loss_pair AND NOT starts_with(r."Row ID", 'df10:r:'::text) THEN r."Principal Paid"::numeric ELSE 0::numeric END AS written_off,
            CASE WHEN starts_with(r."Row ID", 'df10:r:'::text) THEN - r."Principal Paid"::numeric ELSE 0::numeric END AS recovered
           FROM (SELECT wx.*,public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair FROM public.olap_repayments_analytics wx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true) r
$n$,
$o$    sum(invalid_events)::bigint AS invalid_events
$o$,
$n$    sum(invalid_events)::bigint AS invalid_events,
    sum(written_off) AS principal_written_off,
    sum(recovered) AS principal_recovered,
        CASE
            WHEN bool_and(interest_received IS NOT NULL) THEN sum(interest_received) - sum(written_off) + sum(recovered)
            ELSE NULL::numeric
        END AS net_profit
$n$
]);

-- reporting_borrower_period_v1: three result columns are appended, so the function is dropped and created again.
DO $period$
DECLARE old regprocedure:='public.reporting_borrower_period_v1(date,date,text)'::regprocedure; made regprocedure; definition text:=pg_get_functiondef(old); nl text:=E'\n';
 holder text; note text; acl aclitem[]; k integer; g record; old_text text; edits text[]:=ARRAY[
$o$reporting_date date, calculated_at timestamp with time zone)$o$,
$n$reporting_date date, calculated_at timestamp with time zone, principal_written_off numeric, principal_recovered numeric, net_profit numeric)$n$,
$o$ sum(a.loans_issued)::bigint loans_issued,$o$,
$n$ sum(a.principal_written_off) principal_written_off,sum(a.principal_recovered) principal_recovered,
 CASE WHEN bool_and(a.net_profit IS NOT NULL) THEN sum(a.net_profit) END net_profit,
 sum(a.loans_issued)::bigint loans_issued,$n$,
$o$ coalesce(a.loans_issued,0) loans_issued,$o$,
$n$ coalesce(a.principal_written_off,0) principal_written_off,coalesce(a.principal_recovered,0) principal_recovered,
 CASE WHEN a.borrower_id IS NULL THEN 0 ELSE a.net_profit END net_profit,
 coalesce(a.loans_issued,0) loans_issued,$n$,
$o$t.invalid_fact_count,t.reporting_date,t.calculated_at FROM totals t$o$,
$n$t.invalid_fact_count,t.reporting_date,t.calculated_at,
 t.principal_written_off,t.principal_recovered,t.net_profit FROM totals t$n$];
BEGIN
 SELECT pg_get_userbyid(proowner),obj_description(oid,'pg_proc'),coalesce(proacl,acldefault('f',proowner)) INTO holder,note,acl FROM pg_proc WHERE oid=old;
 IF position(E'\r\n' IN definition)>0 THEN nl:=E'\r\n'; END IF;
 FOR k IN 1..cardinality(edits)/2 LOOP
  old_text:=replace(edits[2*k-1],E'\n',nl);
  IF (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION 'V175: unexpected reporting_borrower_period_v1 boundary %',k; END IF;
  definition:=replace(definition,old_text,replace(edits[2*k],E'\n',nl));
 END LOOP;
 DROP FUNCTION public.reporting_borrower_period_v1(date,date,text);
 EXECUTE definition;
 made:='public.reporting_borrower_period_v1(date,date,text)'::regprocedure;
 EXECUTE format('ALTER FUNCTION %s OWNER TO %I',made,holder);
 -- Exactly the former grants: what default privileges added is revoked first.
 FOR g IN SELECT DISTINCT a.grantee FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=made AND a.grantee<>p.proowner LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s',made,CASE g.grantee WHEN 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END);
 END LOOP;
 FOR g IN SELECT a.* FROM aclexplode(acl) a WHERE a.grantee<>to_regrole(quote_ident(holder)) LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s%s',made,CASE g.grantee WHEN 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END,CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
 END LOOP;
 IF note IS NOT NULL THEN EXECUTE format('COMMENT ON FUNCTION %s IS %L',made,note); END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=made AND (pg_get_userbyid(p.proowner)<>holder OR obj_description(p.oid,'pg_proc') IS DISTINCT FROM note
   OR (SELECT array_agg(a.grantee::text||a.privilege_type||a.is_grantable ORDER BY a.grantee) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a)
     IS DISTINCT FROM (SELECT array_agg(a.grantee::text||a.privilege_type||a.is_grantable ORDER BY a.grantee) FROM aclexplode(acl) a))) THEN
  RAISE EXCEPTION 'V175 changed the owner, ACL or comment of reporting_borrower_period_v1'; END IF;
END $period$;

DO $check$
DECLARE bad text;
BEGIN
 SELECT string_agg(o.name,', ' ORDER BY o.name) INTO bad FROM v175_view o LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||quote_ident(o.name))
 WHERE c.oid IS DISTINCT FROM o.relid OR pg_get_userbyid(c.relowner)<>o.owner OR coalesce(c.relacl::text,'')<>o.acl OR coalesce(c.reloptions::text,'')<>o.options
  OR coalesce(obj_description(c.oid,'pg_class'),'')<>o.comment
  OR (SELECT coalesce(array_agg(d.objsubid||':'||d.description ORDER BY d.objsubid),'{}') FROM pg_description d WHERE d.objoid=c.oid AND d.classoid='pg_class'::regclass AND d.objsubid>0) IS DISTINCT FROM o.column_comments
  OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||coalesce(a.attacl::text,'') ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)
   IS DISTINCT FROM o.columns||ARRAY(SELECT n||':numeric:' FROM unnest(o.added) WITH ORDINALITY u(n,k) ORDER BY k);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'V175 changed the owner, privileges, options, comments or existing columns of %',bad; END IF;
END $check$;
