-- R243: every view V175 and V176 change, one jsonb per row with its borrower where it has one. Included by
-- Test-MeasureAlignment-Before.sql (V173) and Test-MeasureAlignment.sql (head), so both read the same rows.
CREATE FUNCTION pg_temp.ma_rows() RETURNS TABLE(view text,key text,borrower text,j jsonb) LANGUAGE sql AS $$
 SELECT x.view,x.key,x.borrower,x.j-'calculated_at' FROM (
 SELECT 'reporting_charge_payment_health_v1' AS view,v.charge_id AS key,v.borrower_id AS borrower,to_jsonb(v) AS j FROM public.reporting_charge_payment_health_v1 v
 UNION ALL SELECT 'reporting_loan_schedule_health_v1',v.loan_id,v.borrower_id,to_jsonb(v) FROM public.reporting_loan_schedule_health_v1 v
 UNION ALL SELECT 'reporting_borrower_payment_health_v1',v.borrower_id,v.borrower_id,to_jsonb(v) FROM public.reporting_borrower_payment_health_v1 v
 UNION ALL SELECT 'reporting_borrower_matrix_v2',v.borrower_id,v.borrower_id,to_jsonb(v) FROM public.reporting_borrower_matrix_v2 v
 UNION ALL SELECT 'reporting_borrower_matrix_v3',v.borrower_id,v.borrower_id,to_jsonb(v) FROM public.reporting_borrower_matrix_v3 v
 UNION ALL SELECT 'olap_charges_analytics',v."Row ID",l."Ref Borrowers",to_jsonb(v) FROM public.olap_charges_analytics v LEFT JOIN public."Loans" l ON l."Row ID"=v."Ref Loans"
 UNION ALL SELECT 'olap_loans_analytics',v."Row ID",v."Ref Borrowers",to_jsonb(v) FROM public.olap_loans_analytics v
 UNION ALL SELECT 'olap_borrowers_analytics',v."Row ID",v."Row ID",to_jsonb(v) FROM public.olap_borrowers_analytics v
 UNION ALL SELECT 'olap_portfolio_summary','one',NULL,to_jsonb(v) FROM (SELECT * FROM public.olap_portfolio_summary LIMIT 1) v
 UNION ALL SELECT 'reporting_income_daily',v."Date"::text,NULL,to_jsonb(v) FROM public.reporting_income_daily v
 UNION ALL SELECT 'reporting_income_events',v."Event ID",NULL,to_jsonb(v) FROM public.reporting_income_events v
 UNION ALL SELECT 'reporting_income_monthly',v."Month"::text,NULL,to_jsonb(v) FROM public.reporting_income_monthly v
 UNION ALL SELECT 'Cash Dashboard','one',NULL,to_jsonb(v) FROM public."Cash Dashboard" v
 UNION ALL SELECT 'reporting_cash_daily',v."Date"::text,NULL,to_jsonb(v) FROM public.reporting_cash_daily v
 UNION ALL SELECT 'reporting_borrower_activity_daily_v1',v.borrower_id||'|'||v.activity_date,v.borrower_id,to_jsonb(v) FROM public.reporting_borrower_activity_daily_v1 v
 UNION ALL SELECT 'reporting_borrower_period_v1',v.borrower_id,v.borrower_id,to_jsonb(v) FROM public.reporting_borrower_period_v1(public.olap_reporting_date()-40,public.olap_reporting_date()) v
 UNION ALL SELECT 'reporting_forecast_actuals_v1',v.repayment_id,v.borrower_id,to_jsonb(v) FROM public.reporting_forecast_actuals_v1 v
 UNION ALL SELECT 'reporting_forecast_inputs_v1',v.loan_id,v.borrower_id,to_jsonb(v) FROM public.reporting_forecast_inputs_v1 v
 UNION ALL SELECT 'reporting_forecast_events_v1',v.loan_id||'|'||coalesce(v.due_date::text,'')||'|'||v.origin||'|'||coalesce(v.issue,'')||'|'||row_number() OVER (PARTITION BY v.loan_id,v.due_date,v.origin,v.issue ORDER BY v.principal,v.interest),v.borrower_id,to_jsonb(v) FROM public.reporting_forecast_events_v1 v
 UNION ALL SELECT 'reporting_forecast_context_v1','one',NULL,to_jsonb(v) FROM public.reporting_forecast_context_v1 v
 ) x
$$;
