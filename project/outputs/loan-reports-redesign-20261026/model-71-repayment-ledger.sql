-- Metabase model 71 "Repayment Ledger" as applied on 16 December 2026 (owner-approved principal write-off fix; Archie's design).
-- Template tag #70 (card 70, id r016-model-70) unchanged. Old columns keep their names and types; "Principal Write-off" (Decimal,
-- currency) is added last. Before: model-71-repayment-ledger-before-2026-12-16.sql. ProposedLoanReports.mjs --verify checks that
-- the live model equals this file below this header.
WITH context AS (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS today),
-- 16 Dec 2026 (owner): principal write-offs are posted as interest -X and principal +X with no money received. They are
-- flagged with the governed predicate public.is_principal_writeoff (V130, as model 186) and shown in "Principal Write-off";
-- Interest Paid and Principal Paid are 0 on those rows (rows kept, so the windowed columns follow). Charge amounts come from
-- olap_charges_analytics and the repayment count per charge from olap_repayments_analytics, only for the candidate rows.
candidates AS (
 SELECT DISTINCT r."Ref Charges" AS id FROM public.olap_repayments_analytics r
 WHERE r."Ref Payment" IS NULL AND r."Principal Paid"::numeric>0 AND r."Interest Paid"::numeric=-r."Principal Paid"::numeric
), charges AS (
 SELECT ch."Row ID" AS id,ch."Principal Due"::numeric AS principal,ch."Interest Due"::numeric AS interest,
  (SELECT count(*) FROM public.olap_repayments_analytics n WHERE n."Ref Charges"=ch."Row ID") AS repayments
 FROM public.olap_charges_analytics ch JOIN candidates k ON k.id=ch."Row ID"
), ledger AS (
 SELECT r.*,public.is_principal_writeoff(r."Row ID",r."Ref Payment",r."Principal Paid"::numeric,r."Interest Paid"::numeric,
  r."Ref Charges",w.principal,w.interest,w.repayments) AS writeoff
 FROM public.olap_repayments_analytics r LEFT JOIN charges w ON w.id=r."Ref Charges"
)
SELECT r."Row ID" AS "Repayment ID", r."Ref Loans" AS "Loan ID",
       l."Borrower ID", l."Borrower", l."Hidden", l."Loan Type",
       r."Payment Date", CASE WHEN r.writeoff THEN 0 ELSE r."Interest Paid"::numeric END AS "Interest Paid",
       CASE WHEN r.writeoff THEN 0 ELSE r."Principal Paid"::numeric END AS "Principal Paid",
       CASE WHEN r."Payment Date" BETWEEN c.today-29 AND c.today AND NOT r.writeoff THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest 30D",
       CASE WHEN r."Payment Date" BETWEEN c.today-7 AND c.today-1 AND NOT r.writeoff THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest Recent 7D",
       CASE WHEN r."Payment Date" BETWEEN c.today-14 AND c.today-8 AND NOT r.writeoff THEN r."Interest Paid"::numeric ELSE 0 END AS "Interest Prior 7D",
       (r."Payment Date" BETWEEN c.today-29 AND c.today) AS "In Last 30 Days",
       CASE WHEN r.writeoff THEN r."Principal Paid"::numeric ELSE 0 END AS "Principal Write-off"
FROM ledger r
LEFT JOIN {{#70}} l ON l."Loan ID"=r."Ref Loans"
CROSS JOIN context c
