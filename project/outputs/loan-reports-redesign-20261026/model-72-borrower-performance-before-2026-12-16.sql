-- Metabase model 72 "Borrower Performance" (database 2, collection 8): definition before the
-- payment-count fix of 16 December 2026 (principal write-off rows of model 71 are not payments), read from reports.mw-credit.com
-- (SQL only, no data). Recovery: PUT card/72 with this text as the native query (template tags below unchanged; the date
-- dimension is field -), then restore the columns below as its result_metadata if they changed.
-- Template tags: [{"display-name":"Repayment Ledger","id":"r016-model-71","type":"card","name":"#71-repayment-ledger","card-id":71},{"display-name":"Borrowers","id":"r016-model-69","type":"card","name":"#69-borrowers","card-id":69},{"display-name":"Loan Book","id":"r016-model-70","type":"card","name":"#70-loan-book","card-id":70}]
-- Columns: [["Borrower","type/Text","type/Category","Borrower"],["Outstanding Principal","type/Decimal","type/Currency","Outstanding Principal"],["Profit 30D","type/Decimal","type/Currency","Profit 30D"],["Payments 30D","type/Decimal",null,"Payments 30D"],["Principal Rank","type/BigInteger",null,"Principal Rank"],["Profit Rank","type/BigInteger",null,"Profit Rank"],["Principal Group","type/Text","type/Category","Principal Group"],["Profit Group","type/Text","type/Category","Profit Group"],["Principal Group Order","type/BigInteger",null,"Principal Group Order"],["Profit Group Order","type/BigInteger",null,"Profit Group Order"]]
-- Updated at: 2026-09-23T05:39:06.605502Z
WITH loan_totals AS (
 SELECT "Borrower ID",sum("Outstanding Principal") principal FROM {{#70-loan-book}} l GROUP BY 1
), repayment_totals AS (
 SELECT "Borrower ID",sum("Interest 30D") interest_30d,
        count(*) FILTER (WHERE "In Last 30 Days") payments_30d
 FROM {{#71-repayment-ledger}} r GROUP BY 1
), grouped AS (
 SELECT b."Borrower",coalesce(sum(l.principal),0) principal,
        coalesce(sum(r.interest_30d),0) interest_30d,coalesce(sum(r.payments_30d),0) payments_30d
 FROM {{#69-borrowers}} b
 LEFT JOIN loan_totals l ON l."Borrower ID"=b."Borrower ID"
 LEFT JOIN repayment_totals r ON r."Borrower ID"=b."Borrower ID"
 WHERE b."Hidden" IS NOT TRUE GROUP BY b."Borrower"
), ranked AS (
 SELECT *,row_number() OVER(ORDER BY principal DESC NULLS LAST,"Borrower") principal_rank,
          row_number() OVER(ORDER BY CASE WHEN payments_30d>0 THEN interest_30d END DESC NULLS LAST,"Borrower") profit_rank
 FROM grouped
)
SELECT "Borrower",principal AS "Outstanding Principal",interest_30d AS "Profit 30D",
       payments_30d AS "Payments 30D",principal_rank AS "Principal Rank",profit_rank AS "Profit Rank",
       CASE WHEN principal_rank<=10 THEN "Borrower" ELSE 'Others' END AS "Principal Group",
       CASE WHEN profit_rank<=10 THEN "Borrower" ELSE 'Others' END AS "Profit Group",
       least(principal_rank,11) AS "Principal Group Order",least(profit_rank,11) AS "Profit Group Order"
FROM ranked
