\set ON_ERROR_STOP on
-- R243 V174-V176 upgrade route, at the head: the fixture of Test-MeasureAlignment-Before.sql read again. The migrations
-- change no source row and post no recovery; loans and borrowers without a write-off keep every figure except the four
-- corrected ones; every BCG quadrant is the same; the corrected measures have their exact values; then the one legacy
-- payment is recovered through default_recovery_sync and every total moves by exactly that amount.
SET TIME ZONE 'Asia/Bangkok';
SET jit=off;
CREATE FUNCTION pg_temp.ma_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Measure alignment assertion: %',label; END IF; END $$;
SELECT pg_temp.ma_assert((SELECT d FROM ma_before.day)=public.olap_reporting_date(),'the fixture and this test run on one Bangkok day (rerun after midnight)');
\ir Test-MeasureAlignment-Views.sql
CREATE TEMP TABLE ma_after AS SELECT * FROM pg_temp.ma_rows();
CREATE FUNCTION pg_temp.ma_sums() RETURNS TABLE(name text,n bigint,digest text) LANGUAGE sql AS $$
 SELECT 'Charges',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Charges" x
 UNION ALL SELECT 'Repayments',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Repayments" x
 UNION ALL SELECT 'Loans',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Loans" x
 UNION ALL SELECT 'Payments',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Payments" x
 UNION ALL SELECT 'Business Expenses',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Business Expenses" x
 UNION ALL SELECT 'Cash Ledger',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM public."Cash Ledger" x $$;

-- 1. No source row changed, nothing posted, and the drift names the legacy payment alone.
SELECT pg_temp.ma_assert(NOT EXISTS(SELECT 1 FROM ma_before.checksums b FULL JOIN pg_temp.ma_sums() a USING(name) WHERE (b.n,b.digest) IS DISTINCT FROM (a.n,a.digest)),'the migrations change no source row');
SELECT pg_temp.ma_assert((SELECT jsonb_agg(to_jsonb(x)) FROM public.default_recovery_drift_v1() x)
 =jsonb_build_array(jsonb_build_object('loan_id','MA-L1','payment_id','pay:MA-L1-kept','recovery_date',current_date-6,'expected',1000,'posted',0)),'drift lists the legacy payment only');

-- 2. Rows of borrowers without a write-off, and portfolio-wide rows: every former column has its former value, except the
--    corrected ones. The loan object of the forecast inputs only gains loss 0.
CREATE FUNCTION pg_temp.ma_corrected(p_view text) RETURNS text[] LANGUAGE sql AS $$ SELECT CASE p_view
 WHEN 'olap_borrowers_analytics' THEN ARRAY['Closed Loan Principle','Return on Closed Loans','Lifetime On Time Rate','Recent 30D On Time Rate']
 WHEN 'reporting_borrower_period_v1' THEN ARRAY['interest_share','interest_rank'] -- a share of a corrected total
 WHEN 'olap_portfolio_summary' THEN ARRAY['Borrowers Fully Paid Today','Borrowers Not Paid Today','Borrowers with Overdue Payment'] -- MA-P and MA-L were Overdue by the loss row alone
 WHEN 'reporting_cash_daily' THEN ARRAY['Cash Reconciliation Difference','Cash Status']
 WHEN 'reporting_forecast_context_v1' THEN ARRAY['cash_status'] ELSE '{}'::text[] END $$;
DO $$ DECLARE bad text; BEGIN
 SELECT string_agg(format('%s %s: %s -> %s',b.view,b.key,x.key,a.j->x.key),'; ') INTO bad FROM ma_before.rows b LEFT JOIN ma_after a USING(view,key)
  CROSS JOIN LATERAL jsonb_each(b.j-pg_temp.ma_corrected(b.view)) x
  WHERE coalesce(b.borrower,'MA-N') IN ('MA-N','MA-C','MA-R')
   AND (a.j IS NULL OR x.value IS DISTINCT FROM CASE WHEN b.view='reporting_forecast_inputs_v1' AND x.key='loan' THEN (a.j->'loan')-'loss' ELSE a.j->x.key END);
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Measure alignment: an unaffected figure moved: %',bad; END IF;
END $$;
SELECT pg_temp.ma_assert(NOT EXISTS(SELECT 1 FROM ma_after a WHERE a.borrower IN ('MA-N','MA-C','MA-R') AND NOT EXISTS(SELECT 1 FROM ma_before.rows b WHERE b.view=a.view AND b.key=a.key)),'no new row for a borrower without a write-off');
SELECT pg_temp.ma_assert((SELECT bool_and((a.j#>>'{loan,loss}')::numeric=CASE a.key WHEN 'MA-K1' THEN 6000 WHEN 'MA-L1' THEN 6000 WHEN 'MA-P1' THEN 2000 ELSE 0 END) FROM ma_after a WHERE view='reporting_forecast_inputs_v1'),'loss of each forecast input');

-- 3. Categories: the quadrant, the payment-only quadrant and the income share of every borrower; the older matrix columns of
--    olap_borrowers_analytics.
SELECT pg_temp.ma_assert((SELECT bool_and((b.j->'quadrant',b.j->'payment_only_quadrant',b.j->'contribution_30d',b.j->'contribution_share',b.j->'relative_contribution',b.j->'arrangement_gate') IS NOT DISTINCT FROM
  (a.j->'quadrant',a.j->'payment_only_quadrant',a.j->'contribution_30d',a.j->'contribution_share',a.j->'relative_contribution',a.j->'arrangement_gate')) AND count(*)=5 AND count(DISTINCT b.j->>'quadrant')>=3
 FROM ma_before.rows b LEFT JOIN ma_after a USING(view,key) WHERE b.view='reporting_borrower_matrix_v3'),'BCG category of every borrower is unchanged');
SELECT pg_temp.ma_assert(NOT EXISTS(SELECT 1 FROM ma_before.rows b JOIN ma_after a USING(view,key) CROSS JOIN LATERAL jsonb_each(b.j) x
 WHERE b.view='olap_borrowers_analytics' AND (x.key LIKE 'Matrix %' OR x.key IN ('Profit Last 30 Days','Profit Last 10 Days')) AND x.value IS DISTINCT FROM a.j->x.key),'matrix inputs and scores are unchanged');

-- 4. Corrected values.
SELECT pg_temp.ma_assert((SELECT "Lifetime On Time Rate"=0.7778 AND "Recent 30D On Time Rate"=0.7778 AND "On Time Charge Count"=7 AND "Historical Charge Count"=9 AND "Closed Loan Principle"=0 AND "Return on Closed Loans"=0
 FROM public.olap_borrowers_analytics WHERE "Row ID"='MA-N'),'7 of 9 on time reads 0.7778, and principal repaid on an open loan is no closed loan');
SELECT pg_temp.ma_assert((SELECT "Closed Loan Principle"=5000 AND "Return on Closed Loans"=0.60 FROM public.olap_borrowers_analytics WHERE "Row ID"='MA-C'),'3,000 on a closed loan of 5,000 returns 0.60');
SELECT pg_temp.ma_assert((SELECT "Daily Collection Status"='Fully Paid' AND "Overdue Charge Count"=0 AND "Overdue Amount"=0 FROM public.olap_borrowers_analytics WHERE "Row ID"='MA-P'),
 'a partly written-off borrower who paid everything is Fully Paid');
SELECT pg_temp.ma_assert((SELECT "Daily Collection Status"='Overdue' OR "Daily Collection Status"='Long Overdue' FROM public.olap_borrowers_analytics WHERE "Row ID"='MA-K')
 AND (SELECT "Overdue Amount"=1100 AND "Overdue Charge Count"=1 FROM public.olap_borrowers_analytics WHERE "Row ID"='MA-K')
 AND (SELECT overdue_amount=1100 AND overdue_principal=1000 AND overdue_charge_count=1 AND current_health_status='Overdue' AND default_count=1 FROM public.reporting_borrower_payment_health_v1 WHERE borrower_id='MA-K'),
 'a kept unpaid charge still counts as overdue');
SELECT pg_temp.ma_assert((SELECT count(*)=0 FROM public.reporting_charge_payment_health_v1 WHERE data_quality_status<>'OK')
 AND (SELECT count(*)=3 AND bool_and(exclusion_reason='Default accounting' AND NOT history_eligible AND NOT is_overdue) FROM public.reporting_charge_payment_health_v1 WHERE starts_with(charge_id,'df10:')),'a loss row is default accounting, not invalid data');
SELECT pg_temp.ma_assert((SELECT NOT incomplete AND issues IS NULL AND op=1000 AND oi=100 FROM public.reporting_forecast_loans_v1 WHERE loan_id='MA-K1'),'a fully written-off loan with kept principal is forecast');
SELECT pg_temp.ma_assert((SELECT incomplete FROM public.reporting_forecast_loans_v1 WHERE loan_id='MA-L1'),'an overpaid loan stays an exception until its recovery is posted');

-- 5. Totals: the borrower rows add up to the portfolio, for any dates, and the month to date is one figure everywhere.
CREATE FUNCTION pg_temp.ma_totals(label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE span record; bad text;
BEGIN
 FOR span IN SELECT * FROM (VALUES (current_date-40,current_date),(current_date-14,current_date-14),(current_date-9,current_date-5),(current_date-6,current_date-6)) v(s,e) LOOP
  SELECT concat_ws(', ',CASE WHEN p.gross<>d.gross THEN 'gross profit' END,CASE WHEN p.off<>d.off THEN 'written off' END,CASE WHEN p.rec<>d.rec THEN 'recovered' END,CASE WHEN p.net<>d.gross-d.off+d.rec OR p.net<>d.net THEN 'net' END,
    CASE WHEN a.gross<>d.gross OR a.net<>p.net OR a.returned<>p.returned OR p.returned<>d.returned THEN 'daily activity' END,CASE WHEN e.gross<>d.gross OR e.off<>d.off OR e.rec<>d.rec OR e.net_off<>d.off-d.rec THEN 'events' END) INTO bad
  FROM (SELECT sum(interest_received) gross,sum(principal_written_off) off,sum(principal_recovered) rec,sum(net_profit) net,sum(principal_returned) returned FROM public.reporting_borrower_period_v1(span.s,span.e)) p,
   (SELECT sum(interest_received) gross,sum(net_profit) net,sum(principal_returned) returned FROM public.reporting_borrower_activity_daily_v1 WHERE activity_date BETWEEN span.s AND span.e) a,
   (SELECT sum("Operating Income") gross,sum("Principal Write-offs Gross") off,sum("Principal Recoveries") rec,sum("Net Profit"+"Expenses") net,
     (SELECT coalesce(sum(r."Principal Paid"::numeric),0) FROM public."Repayments" r WHERE NOT starts_with(r."Row ID",'df10:') AND r."Payment Date" BETWEEN span.s AND span.e) returned
    FROM public.reporting_income_daily WHERE "Date" BETWEEN span.s AND span.e) d,
   (SELECT sum("Income") gross,sum("Principal Write-offs Gross") off,sum("Principal Recoveries") rec,sum("Principal Write-offs") net_off FROM public.reporting_income_events WHERE "Date" BETWEEN span.s AND span.e) e;
  IF bad<>'' THEN RAISE EXCEPTION 'Measure alignment %: borrower rows and the portfolio differ from % to %: %',label,span.s,span.e,bad; END IF;
 END LOOP;
 PERFORM pg_temp.ma_assert((SELECT sum(b."Interest Received Gross")=min(p."Total Profit") AND sum(b."Principal Written Off")=min(p."Principal Write-offs Gross") AND sum(b."Principal Recovered")=min(p."Principal Recoveries")
   AND sum(b."Net Profit")=min(p."Total Profit"-p."Principal Write-offs") AND sum(b."Projected Monthly Profit Contribution")=min(p."Projected Monthly Profit") AND sum(b."Net Profit")=sum(b."Total Interest Earned")
   AND min(p."Total Profit"-p."Total Business Expenses"-p."Principal Write-offs Gross"+p."Principal Recoveries")=min(p."Net Profit") AND min(p."Principal Write-offs Gross MTD"-p."Principal Recoveries MTD")=min(p."Principal Write-offs MTD")
  FROM public.olap_borrowers_analytics b CROSS JOIN (SELECT * FROM public.olap_portfolio_summary LIMIT 1) p),label||': borrowers add up to the portfolio (gross, written off, recovered, net, projected month)');
 PERFORM pg_temp.ma_assert((SELECT sum(l."Default Loss Written Off")=min(p."Principal Write-offs Gross") AND sum(l."Default Loss Recovered")=min(p."Principal Recoveries") AND min(p."Total Principal Loss")=min(p."Principal Write-offs")
  FROM public.olap_loans_analytics l CROSS JOIN (SELECT * FROM public.olap_portfolio_summary LIMIT 1) p),label||': loans add up to the portfolio');
 PERFORM pg_temp.ma_assert((SELECT (SELECT sum(interest) FROM public.reporting_forecast_actuals_v1)=p."Realized Profit MTD" AND (SELECT sum(actual_interest) FROM public.reporting_forecast_loans_v1)=p."Realized Profit MTD"
   AND p."Realized Profit MTD"=c."Operating Income MTD" AND c."Principal Write-offs Gross MTD"=p."Principal Write-offs Gross MTD" AND c."Principal Recoveries MTD"=p."Principal Recoveries MTD"
   AND (SELECT "Principal Recoveries" FROM public.reporting_income_monthly WHERE "Is Current Month")=p."Principal Recoveries MTD" AND (SELECT "Principal Write-offs Gross" FROM public.reporting_income_monthly WHERE "Is Current Month")=p."Principal Write-offs Gross MTD"
  FROM (SELECT * FROM public.olap_portfolio_summary LIMIT 1) p CROSS JOIN public."Cash Dashboard" c),label||': the month to date is gross profit in the forecast, the portfolio and the cash dashboard');
 PERFORM pg_temp.ma_assert((SELECT bool_and(round("Partner A Net Profit"+"Partner B Net Profit",6)=round("Net Profit",6)) FROM public.reporting_income_daily),label||': partner shares add up to net profit every day');
END $$;
SELECT pg_temp.ma_totals('after the migrations');

-- 6. Cash: a day with a pending rebate, an unpaid expense or an expense paid later is reconciled; earlier days keep 0; a
--    real gap still shows (below).
SELECT pg_temp.ma_assert((SELECT bool_and("Cash Reconciliation Difference"=0 AND "Cash Status"='Reconciled') AND count(*)>=12 FROM public.reporting_cash_daily WHERE "Date">=current_date-12),'every day since the opening is reconciled');
SELECT pg_temp.ma_assert((SELECT jsonb_object_agg(current_date-"Date",jsonb_build_array("Pending Rebates","Unpaid Expenses")) FROM public.reporting_cash_daily WHERE "Date">=current_date-7)
 ='{"0":[200,800],"1":[0,800],"2":[0,800],"3":[0,800],"4":[0,1300],"5":[0,500],"6":[0,500],"7":[0,0]}'::jsonb,'rebate 300 less 100 settled; 500 owed until it was paid; 800 still unpaid');
SELECT pg_temp.ma_assert((SELECT free_cash=current_cash-owed_to_cash_holders-pending_rebates-unpaid_expenses AND pending_rebates=200 AND unpaid_expenses=800 AND current_cash>0 AND cash_status='Reconciled'
 AND free_cash=(SELECT "Business Cash Held"-"Advance Due"-1000 FROM public.reporting_cash_daily WHERE "Date"=current_date) FROM public.reporting_forecast_context_v1),'free cash');
BEGIN;
SET LOCAL r005.allow_cash_adjustment='on';
INSERT INTO "Cash Ledger"("Row ID","Movement Date","Movement Type","Amount","Ref From Cash Holder","Ref From Cash Account","Notes") VALUES('MA-GAP',current_date-1,'Manual Correction',70,'ch:lisa','CI-LISA','Synthetic real gap');
SELECT pg_temp.ma_assert((SELECT jsonb_agg("Cash Reconciliation Difference" ORDER BY "Date")='[0,-70,-70]'::jsonb AND bool_or("Cash Status"='Includes a cash reconciliation difference') FROM public.reporting_cash_daily WHERE "Date">=current_date-2),'a real gap is still reported');
ROLLBACK;

-- 7. The recovery of the legacy payment: every total moves by exactly 1,000 on its payment day.
CREATE TEMP TABLE ma_figures AS SELECT p."Total Profit" gross,p."Principal Write-offs" off,p."Principal Write-offs Gross" off_gross,p."Net Profit" net,p."Total Outstanding Principal" owed,c."Cash Pool Remaining" pool,c."Business Cash Held" held,
 p."Projected Monthly Profit" projected FROM (SELECT * FROM public.olap_portfolio_summary LIMIT 1) p CROSS JOIN public."Cash Dashboard" c;
SELECT pg_temp.ma_assert(public.default_recovery_sync('MA-L1',NULL,'synthetic@example.invalid','Synthetic correction')=1,'one payment recovered');
SELECT pg_temp.ma_assert(public.default_recovery_sync('MA-L1',NULL,'synthetic@example.invalid','Synthetic correction')=0 AND NOT EXISTS(SELECT 1 FROM public.default_recovery_drift_v1()),'a second run changes nothing');
SELECT pg_temp.ma_assert((SELECT "Outstanding Principal"=0 AND "Default Loss Amount"=5000::money FROM public."Loans" WHERE "Row ID"='MA-L1')
 AND (SELECT "Default Loss Recovered"=1000 AND "Default Loss Written Off"=6000 FROM public.olap_loans_analytics WHERE "Row ID"='MA-L1'),'outstanding 0, remaining loss 5,000 of 6,000');
SELECT pg_temp.ma_assert((SELECT p."Total Profit"=f.gross AND p."Principal Write-offs"=f.off-1000 AND p."Principal Write-offs Gross"=f.off_gross AND p."Principal Recoveries"=1000 AND p."Net Profit"=f.net+1000
  AND p."Total Outstanding Principal"=f.owed+1000 AND c."Cash Pool Remaining"=f.pool-1000 AND c."Business Cash Held"=f.held AND p."Projected Monthly Profit"=f.projected
 FROM ma_figures f,(SELECT * FROM public.olap_portfolio_summary LIMIT 1) p,public."Cash Dashboard" c),'write-offs -1,000, net +1,000, outstanding +1,000, pool -1,000, gross and cash unchanged');
SELECT pg_temp.ma_assert((SELECT "Operating Income"=100+3000 AND "Principal Write-offs"=-1000 AND "Principal Write-offs Gross"=0 AND "Principal Recoveries"=1000 AND "Net Profit"=3100+1000-500 FROM public.reporting_income_daily WHERE "Date"=current_date-6),
 'the payment day: 3,100 gross, 1,000 recovered, 500 expense');
SELECT pg_temp.ma_assert((SELECT interest_received=100 AND principal_returned=1000 AND principal_recovered=1000 AND principal_written_off=0 AND net_profit=1100 FROM public.reporting_borrower_activity_daily_v1 WHERE borrower_id='MA-L' AND activity_date=current_date-6),
 'the borrower that day: gross 100, principal 1,000, net 1,100');
SELECT pg_temp.ma_totals('after the recovery');
SELECT pg_temp.ma_assert((SELECT bool_and("Cash Reconciliation Difference"=0) FROM public.reporting_cash_daily WHERE "Date">=current_date-12),'the cash check stays reconciled');
SELECT pg_temp.ma_assert((SELECT NOT incomplete FROM public.reporting_forecast_loans_v1 WHERE loan_id='MA-L1'),'the recovered loan is forecast');
-- The recovery row is no charge, income or due date: nothing else about the borrower moves.
TRUNCATE ma_after; INSERT INTO ma_after SELECT * FROM pg_temp.ma_rows();
DO $$ DECLARE bad text; BEGIN
 SELECT string_agg(format('%s %s: %s -> %s',b.view,b.key,x.key,a.j->x.key),'; ') INTO bad FROM ma_before.rows b LEFT JOIN ma_after a USING(view,key)
  CROSS JOIN LATERAL jsonb_each(b.j) x
  WHERE (b.view='olap_borrowers_analytics' AND (x.key LIKE 'Matrix %' OR x.key IN ('Profit Last 30 Days','Profit Last 10 Days','Historical Charge Count','On Time Charge Count','Recent 30D Charge Count','Lifetime Late Payment Count','Maximum Days Late','Last Late Payment Date','Default Count'))
    OR b.view='olap_loans_analytics' AND x.key IN ('Accrued Interest','Accrued Interest Days','Last Interest Charge Date','Expected Interest This Month','Maximum Days Late','Total Interest Received Gross','Principal Days MTD')
    OR b.view='reporting_borrower_matrix_v3' AND x.key IN ('quadrant','payment_only_quadrant','contribution_30d','relative_contribution'))
   AND x.value IS DISTINCT FROM a.j->x.key;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'Measure alignment: the recovery moved %',bad; END IF;
END $$;
-- The rest of the loss is paid back: the loss is 0, the default history and the category stay.
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('MA-L1-rest','MA-L1',current_date-1,5000::money,0::money);
INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status") VALUES('CI-DAD','pay:MA-L1-rest','MA-L','MA-L1-rest',5000::money,current_date,'Single Full','Processing');
SELECT pg_temp.ma_assert((SELECT "Outstanding Principal"=0 AND "Default Loss Amount" IS NULL FROM public."Loans" WHERE "Row ID"='MA-L1')
 AND (SELECT default_count=1 AND data_quality_status='Default history requires review' FROM public.reporting_borrower_payment_health_v1 WHERE borrower_id='MA-L')
 AND (SELECT quadrant='Unclassified' FROM public.reporting_borrower_matrix_v3 WHERE borrower_id='MA-L'),'a fully recovered loss leaves the default history and the category as they were');
SELECT pg_temp.ma_totals('after the full recovery');
SELECT 'Measure alignment passed' AS result;
