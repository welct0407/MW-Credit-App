-- Metabase model 71 "Repayment Ledger" (type model, database 2, collection 8): definition before the
-- principal write-off fix of 16 December 2026, read from reports.mw-credit.com (SQL only, no data). Recovery: PUT card/71 with this
-- text as the native query (template tag below unchanged), then restore the columns below as its result_metadata.
-- Template tags: [{"name":"#70","type":"card","card-id":70,"id":"r016-model-70"}]
-- Columns: [["Repayment ID","type/Text","type/PK","Repayment ID"],["Loan ID","type/Text","type/FK","Loan ID"],["Borrower ID","type/Text","type/Category","Borrower ID"],["Borrower","type/Text","type/Category","Borrower"],["Hidden","type/Boolean","type/Category","Hidden"],["Loan Type","type/Text","type/Category","Loan Type"],["Payment Date","type/Date",null,"Payment Date"],["Interest Paid","type/Decimal","type/Currency","Interest Paid"],["Principal Paid","type/Decimal","type/Currency","Principal Paid"],["Interest 30D","type/Decimal","type/Currency","Interest 30D"],["Interest Recent 7D","type/Decimal","type/Currency","Interest Recent 7D"],["Interest Prior 7D","type/Decimal","type/Currency","Interest Prior 7D"],["In Last 30 Days","type/Boolean","type/Category","In Last 30 Days"]]
-- Updated at: 2026-09-23T04:58:38.001342Z
WITH context AS (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS today)
SELECT r."Row ID" AS "Repayment ID", r."Ref Loans" AS "Loan ID",
       l."Borrower ID", l."Borrower", l."Hidden", l."Loan Type",
       r."Payment Date", r."Interest Paid"::numeric AS "Interest Paid",
       r."Principal Paid"::numeric AS "Principal Paid",
       CASE WHEN r."Payment Date" BETWEEN c.today-29 AND c.today THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest 30D",
       CASE WHEN r."Payment Date" BETWEEN c.today-7 AND c.today-1 THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest Recent 7D",
       CASE WHEN r."Payment Date" BETWEEN c.today-14 AND c.today-8 THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest Prior 7D",
       (r."Payment Date" BETWEEN c.today-29 AND c.today) AS "In Last 30 Days"
FROM public.olap_repayments_analytics r
LEFT JOIN {{#70}} l ON l."Loan ID"=r."Ref Loans"
CROSS JOIN context c
