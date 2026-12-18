\set ON_ERROR_STOP on
-- R225 B10 Dashboard card "Today", Received rows (disposable cluster only; synthetic rows; everything rolls back). The read in
-- services/business/dashboard.mjs (TODAY_COLLECTED_SQL, copied verbatim into pg_temp.tc_inline below; tests/unit/
-- dashboard-read.test.mjs checks the copy): Total, Principal and gross Profit (interest plus late charge; R225 B10 D1) of the
-- repayments dated olap_reporting_date(), and gross Profit of the day before, write-off pairs excluded. The reporting clock is
-- pinned by replacing olap_reporting_date() for this transaction with the same body over a fixed instant (pg_temp.tc_clock),
-- so the view and the inline read move together. Every figure is a delta from the same clock before the fixture.
-- Rows on one loan (Chase's five): 2026-09-15 principal 1000 + interest 115 + late 30 (late charge today); a df10: loss pair
-- on 2026-09-15 (13/-13, excluded); 2026-09-14 interest 40 + late 5 (yesterday); 2026-09-16 principal 500 + interest 70
-- (tomorrow); 2026-09-15 interest 20 (interest only).
-- Proves: at 2026-09-15 (Bangkok) Total 1165 = gross Profit 165 + Principal 1000, yesterday's gross Profit 45; the pair and
-- tomorrow never count; on this schema the view's Today's and Yesterday's Profit equal the inline gross figures; at 00:30 on
-- 16 September in Bangkok (17:30 UTC on the 15th) the 16th is today (Total 570) and the 15th yesterday (165); at 23:59 on
-- 14 September in Bangkok the 14th is today (45, principal 0) and nothing is yesterday.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
END $$;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.tc_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
CREATE TEMP TABLE tc_clock(t timestamptz NOT NULL) ON COMMIT DROP;
INSERT INTO tc_clock VALUES('2026-09-15 05:00:00+00');
CREATE OR REPLACE FUNCTION public.olap_reporting_date() RETURNS date LANGUAGE sql STABLE AS $$
 SELECT (t AT TIME ZONE 'Asia/Bangkok')::date FROM pg_temp.tc_clock $$;
-- The Dashboard read, verbatim.
CREATE FUNCTION pg_temp.tc_inline(OUT total numeric,OUT principal numeric,OUT gross numeric,OUT gross_yesterday numeric) LANGUAGE sql STABLE AS $q$
SELECT "todayTotal"::numeric,"todayPrincipal"::numeric,"todayProfitGross"::numeric,"yesterdayProfitGross"::numeric FROM (
WITH ctx AS (SELECT public.olap_reporting_date() d)
SELECT coalesce(sum(r."Interest Paid"::numeric+r."Late Charge Paid"::numeric+r."Principal Paid"::numeric) FILTER(WHERE NOT r.loss_pair AND r.day=r.d),0)::text AS "todayTotal",
 coalesce(sum(r."Principal Paid"::numeric) FILTER(WHERE NOT r.loss_pair AND r.day=r.d),0)::text AS "todayPrincipal",
 coalesce(sum(r."Interest Paid"::numeric+r."Late Charge Paid"::numeric) FILTER(WHERE NOT r.loss_pair AND r.day=r.d),0)::text AS "todayProfitGross",
 coalesce(sum(r."Interest Paid"::numeric+r."Late Charge Paid"::numeric) FILTER(WHERE NOT r.loss_pair AND r.day=r.d-1),0)::text AS "yesterdayProfitGross"
FROM (SELECT wx."Payment Date" AS day,ctx.d,wx."Interest Paid",wx."Late Charge Paid",wx."Principal Paid",public.is_principal_writeoff(wx."Row ID",wx."Ref Payment",wx."Principal Paid"::numeric,wx."Interest Paid"::numeric,wx."Ref Charges",wc.principal,wc.interest,wc.repayments) AS loss_pair
 FROM public."Repayments" wx CROSS JOIN ctx LEFT JOIN LATERAL (SELECT c."Principal Due"::numeric AS principal,c."Interest Due"::numeric AS interest,(SELECT count(*) FROM public."Repayments" n WHERE n."Ref Charges"=c."Row ID") AS repayments FROM public."Charges" c WHERE c."Row ID"=wx."Ref Charges" AND wx."Ref Payment" IS NULL AND wx."Principal Paid"::numeric>0 AND wx."Interest Paid"::numeric=-wx."Principal Paid"::numeric) wc ON true
 WHERE wx."Payment Date" IN (ctx.d,ctx.d-1)) r
) q $q$;
-- One reading at a pinned instant: the inline figures and the view's Today's and Yesterday's Profit.
CREATE FUNCTION pg_temp.tc_at(at timestamptz,OUT d date,OUT total numeric,OUT principal numeric,OUT gross numeric,OUT gross_yesterday numeric,OUT view_today numeric,OUT view_yesterday numeric) LANGUAGE plpgsql AS $$
BEGIN
 UPDATE pg_temp.tc_clock SET t=at;
 SELECT public.olap_reporting_date() INTO d;
 SELECT i.total,i.principal,i.gross,i.gross_yesterday INTO total,principal,gross,gross_yesterday FROM pg_temp.tc_inline() i;
 SELECT "Today's Profit"::numeric,"Yesterday's Profit"::numeric INTO view_today,view_yesterday FROM public.olap_portfolio_summary;
END $$;
INSERT INTO public."Statistics"("Row ID") SELECT 'TC-ST' WHERE NOT EXISTS (SELECT 1 FROM public."Statistics");
CREATE TEMP TABLE tc_points(name text PRIMARY KEY,at timestamptz NOT NULL) ON COMMIT DROP;
INSERT INTO tc_points VALUES
 ('sep15','2026-09-15 05:00:00+00'),('bkk_sep16_0030','2026-09-15 17:30:00+00'),('bkk_sep14_2359','2026-09-14 16:59:00+00');
CREATE TEMP TABLE tc_before ON COMMIT DROP AS SELECT p.name,r.* FROM tc_points p CROSS JOIN LATERAL pg_temp.tc_at(p.at) r;

INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('TC-FUND','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount")
 VALUES('TC-CAP','TC-FUND','2025-01-01','Contribution',1000000::money);
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES('TC-B','SYNTHETIC TODAY COLLECTED');
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest")
 VALUES('CI-LISA','TC-L','TC-B','2025-06-01',10000::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money);
-- The two late-charge rows' charges.
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('TC-C-TODAY','TC-L','2026-09-15',1000::money,115::money),('TC-C-YESTERDAY','TC-L','2026-09-14',0::money,40::money);
UPDATE public."Charges" SET "Late Charge Due"=30::money WHERE "Row ID"='TC-C-TODAY';
UPDATE public."Charges" SET "Late Charge Due"=5::money WHERE "Row ID"='TC-C-YESTERDAY';
INSERT INTO public."Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Ref Loans","Ref Charges") VALUES
 ('TC-R-TODAY-LATE','2026-09-15',1000::money,115::money,'TC-L','TC-C-TODAY'),
 ('df10:4:TC-L','2026-09-15',13::money,(-13)::money,'TC-L',NULL),
 ('TC-R-YESTERDAY','2026-09-14',0::money,40::money,'TC-L','TC-C-YESTERDAY'),
 ('TC-R-TOMORROW','2026-09-16',500::money,70::money,'TC-L',NULL),
 ('TC-R-TODAY-INTEREST','2026-09-15',0::money,20::money,'TC-L',NULL);
UPDATE public."Repayments" SET "Late Charge Paid"=30::money WHERE "Row ID"='TC-R-TODAY-LATE';
UPDATE public."Repayments" SET "Late Charge Paid"=5::money WHERE "Row ID"='TC-R-YESTERDAY';
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.tc_assert((SELECT "Late Charge Paid"::numeric=30 FROM public."Repayments" WHERE "Row ID"='TC-R-TODAY-LATE'),'the late charge row carries 30');

CREATE TEMP TABLE tc_after ON COMMIT DROP AS SELECT p.name,r.* FROM tc_points p CROSS JOIN LATERAL pg_temp.tc_at(p.at) r;
CREATE TEMP VIEW tc_delta AS SELECT a.name,a.d,a.total-b.total AS total,a.principal-b.principal AS principal,a.gross-b.gross AS gross,
 a.gross_yesterday-b.gross_yesterday AS gross_yesterday,a.view_today-b.view_today AS view_today,a.view_yesterday-b.view_yesterday AS view_yesterday
 FROM tc_after a JOIN tc_before b USING(name);
\echo R225 B10 today collected (delta per pinned instant):
SELECT name,d,total,principal,gross,gross_yesterday,view_today,view_yesterday FROM tc_delta ORDER BY name;

SELECT pg_temp.tc_assert((SELECT d='2026-09-15' AND total=1165 AND principal=1000 AND gross=165 FROM tc_delta WHERE name='sep15'),
 'at 2026-09-15: Total 1165 (1000 + 115 + late 30 + 20), Principal 1000, gross Profit 165; the df10: pair and tomorrow do not count');
SELECT pg_temp.tc_assert((SELECT total=gross+principal FROM tc_delta WHERE name='sep15'),'Total = gross Profit + Principal');
SELECT pg_temp.tc_assert((SELECT b.total=0 AND b.principal=0 AND b.gross=0 AND a.total=a.gross+a.principal FROM tc_before b JOIN tc_after a USING(name) WHERE name='sep15'),
 'absolute: an empty day reads 0, and with the fixture Total = gross Profit + Principal');
SELECT pg_temp.tc_assert((SELECT gross_yesterday=45 FROM tc_delta WHERE name='sep15'),'yesterday''s gross Profit is 40 + late 5');
SELECT pg_temp.tc_assert((SELECT d='2026-09-16' AND total=570 AND principal=500 AND gross=70 AND gross_yesterday=165 FROM tc_delta WHERE name='bkk_sep16_0030'),
 '00:30 on 16 September in Bangkok: the 16th is today (570 = 70 + 500) and the 15th is yesterday (165)');
SELECT pg_temp.tc_assert((SELECT d='2026-09-14' AND total=45 AND principal=0 AND gross=45 AND gross_yesterday=0 FROM tc_delta WHERE name='bkk_sep14_2359'),
 '23:59 on 14 September in Bangkok: the 14th is today (45) and nothing is yesterday');
SELECT pg_temp.tc_assert((SELECT bool_and(gross=view_today AND gross_yesterday=view_yesterday) FROM tc_delta),
 'at every instant the inline gross Profit equals the view''s Today''s and Yesterday''s Profit (whole baht here)');
\echo R225 B10 today collected: all assertions passed
ROLLBACK;
