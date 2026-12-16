-- Metabase question 233 "Weekly loan-cohort return · live" (database 2, collection 5): definition before the
-- payment-count fix of 16 December 2026 (principal write-off rows of model 71 are not payments), read from reports.mw-credit.com
-- (SQL only, no data). Recovery: PUT card/233 with this text as the native query (template tags below unchanged; the date
-- dimension is field 82), then restore the columns below as its result_metadata if they changed.
-- Template tags: [{"widget-type":"date/all-options","id":"r019-cohort-period","name":"performance_period","display-name":"Performance period","type":"dimension","alias":"d.\"Date\"","dimension":["field",82]},{"type":"card","id":"r019-model-70","name":"#70","display-name":"Model 70","card-id":70},{"type":"card","id":"r019-model-71","name":"#71","display-name":"Model 71","card-id":71}]
-- Columns: [["Week starting","type/Date","type/CreationDate","Week starting"],["Loan Return","type/Decimal",null,"Loan Return"],["Loans in cohort","type/BigInteger",null,"Loans in cohort"],["Cohort principal","type/Decimal",null,"Cohort principal"],["Interest in selected period","type/Decimal",null,"Interest in selected period"]]
-- Updated at: 2026-09-24T10:02:45.513114Z
WITH clock AS (SELECT public.olap_reporting_date() today),
 available AS (SELECT min("Date") starts FROM public.reporting_statement_calendar),
 selected AS (
 SELECT d."Date" FROM (SELECT generate_series(DATE '1900-01-01',DATE '2199-12-31',INTERVAL '1 day')::date AS "Date") d
 WHERE [[{{performance_period}} --]] d."Date" BETWEEN (SELECT starts FROM available) AND (SELECT today FROM clock)
 ), bounds AS (SELECT min("Date") starts,max("Date") ends,count(*) days,
 count(*)>0 AND count(*)=max("Date")-min("Date")+1 continuous FROM selected),
 live_days AS (SELECT d."Date" FROM selected d CROSS JOIN bounds b CROSS JOIN clock c WHERE b.continuous AND d."Date"<=c.today),
 history_days AS (SELECT d."Date" FROM selected d CROSS JOIN bounds b CROSS JOIN clock c WHERE b.continuous AND d."Date"<c.today)
, issued AS (
 SELECT l."Loan ID",l."Loan Date",l."Principal Amount"
 FROM {{#70}} l JOIN live_days d ON l."Loan Date"=d."Date"
), received AS (
 SELECT p."Loan ID",count(*) payments,count(p."Interest Paid") known_interest,sum(p."Interest Paid") interest
 FROM {{#71}} p JOIN issued l ON l."Loan ID"=p."Loan ID"
 JOIN live_days d ON p."Payment Date"=d."Date"
 GROUP BY p."Loan ID"
), per_loan AS (
 SELECT l.*,CASE WHEN p.payments IS NULL THEN 0 WHEN p.payments=p.known_interest THEN p.interest END interest
 FROM issued l LEFT JOIN received p ON p."Loan ID"=l."Loan ID"
)
SELECT date_trunc('week',"Loan Date")::date AS "Week starting",
 CASE WHEN count(interest)=count(*) AND count("Principal Amount")=count(*)
 THEN sum(interest)/nullif(sum("Principal Amount"),0) END AS "Loan Return",
 count(*) AS "Loans in cohort",sum("Principal Amount") AS "Cohort principal",
 CASE WHEN count(interest)=count(*) THEN sum(interest) END AS "Interest in selected period"
FROM per_loan GROUP BY 1 ORDER BY 1
