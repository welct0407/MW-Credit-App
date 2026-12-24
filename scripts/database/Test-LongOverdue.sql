\set ON_ERROR_STOP on
-- V114 (R102), V140 (R137), V156 (R190): "Long Overdue" in olap_borrowers_analytics."Daily Collection Status" and the appended
-- olap_portfolio_summary."Borrowers with Long Overdue Payment". Synthetic borrowers with one unpaid charge at
-- d-1, d-7, d-8 and d-30 (d = olap_reporting_date()) give Overdue, Overdue, Long Overdue, Long Overdue; the
-- five status counts partition the Collection borrowers; column lists stay compatible. The R137 and R190 blocks below prove the
-- last-payment rule and, from V156, the charge-age half (oldest unpaid charge at least 7 days past its date). The view carries only
-- the status: days late and days since the last payment are the API's (collection-read-contract.mjs, Run-Collection.ps1). Rolled back.
BEGIN;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.check_long(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Long overdue assertion: %',msg; END IF; END $$;
-- Counts before the fixture (other suites may leave committed rows; every assertion is a delta). The summary
-- has one row per Statistics row; an empty rebuild has none.
INSERT INTO public."Statistics"("Row ID") SELECT 'LO-ST' WHERE NOT EXISTS (SELECT 1 FROM public."Statistics");
CREATE TEMP TABLE lo_before AS SELECT "Borrowers Not Paid Today" n,"Borrowers Partially Paid Today" p,"Borrowers with Overdue Payment" o,
 "Borrowers with Long Overdue Payment" l,"Borrowers Fully Paid Today" f FROM public.olap_portfolio_summary LIMIT 1;
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES
 ('LO-1','SYNTHETIC LO 1'),('LO-7','SYNTHETIC LO 7'),('LO-8','SYNTHETIC LO 8'),('LO-30','SYNTHETIC LO 30'),
 ('LO-MIX','SYNTHETIC LO MIX'),('LO-TODAY','SYNTHETIC LO TODAY');
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES ('LO-PARTNER','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount")
VALUES('LO-CAPITAL','LO-PARTNER',public.olap_reporting_date()-41,'Contribution',100000::money);
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled")
SELECT 'CI-LISA','LO-L-'||id,id,public.olap_reporting_date()-40,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false
FROM unnest(ARRAY['LO-1','LO-7','LO-8','LO-30','LO-MIX','LO-TODAY']) id;
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('LO-C1','LO-L-LO-1',public.olap_reporting_date()-1,0::money,100::money),
 ('LO-C7','LO-L-LO-7',public.olap_reporting_date()-7,0::money,100::money),
 ('LO-C8','LO-L-LO-8',public.olap_reporting_date()-8,0::money,100::money),
 ('LO-C30','LO-L-LO-30',public.olap_reporting_date()-30,0::money,100::money),
 ('LO-CMIX-OLD','LO-L-LO-MIX',public.olap_reporting_date()-9,0::money,100::money),
 ('LO-CMIX-NEW','LO-L-LO-MIX',public.olap_reporting_date()-2,0::money,100::money),
 ('LO-CMIX-TODAY','LO-L-LO-MIX',public.olap_reporting_date(),0::money,100::money),
 ('LO-CTODAY','LO-L-LO-TODAY',public.olap_reporting_date(),0::money,100::money);
SELECT pg_temp.check_long((SELECT array_agg("Daily Collection Status" ORDER BY "Row ID")=ARRAY['Overdue','Long Overdue','Overdue','Long Overdue','Long Overdue','Not Paid']
 FROM public.olap_borrowers_analytics WHERE "Row ID" IN ('LO-1','LO-30','LO-7','LO-8','LO-MIX','LO-TODAY')),
 'd-1 and d-7 are Overdue, d-8, d-30 and a borrower with a d-9 charge are Long Overdue, today only is Not Paid');
SELECT pg_temp.check_long((SELECT "Overdue Charge Count"=2 AND "Overdue Amount"=200 FROM public.olap_borrowers_analytics WHERE "Row ID"='LO-MIX'),
 'existing overdue metrics are unchanged (both overdue charges counted)');
SELECT pg_temp.check_long((SELECT s."Borrowers Not Paid Today"-b.n=1 AND s."Borrowers with Overdue Payment"-b.o=2 AND s."Borrowers with Long Overdue Payment"-b.l=3
 AND s."Borrowers Partially Paid Today"=b.p AND s."Borrowers Fully Paid Today"=b.f FROM public.olap_portfolio_summary s CROSS JOIN lo_before b),
 'portfolio counts: 1-7 days in Overdue, 8+ days in Long Overdue, one Not Paid');
SELECT pg_temp.check_long((SELECT s."Borrowers Not Paid Today"+s."Borrowers Partially Paid Today"+s."Borrowers with Overdue Payment"
 +s."Borrowers with Long Overdue Payment"+s."Borrowers Fully Paid Today"
 =(SELECT count(*) FROM public.olap_borrowers_analytics WHERE "Daily Collection Status" IS NOT NULL) FROM public.olap_portfolio_summary s),
 'the five status counts partition the Collection borrowers');
-- Column contract: the borrower view keeps its 71 columns in place, then the four V175 (R243) loss columns; V114 appended the long overdue count at the end of the
-- summary (position 43), V120 (R109) appended "Total Principal Loss" after it (44) and V128 (R116) "Principal Write-offs MTD"
-- after that (Test-WriteOffSegregation.sql checks the last column).
SELECT pg_temp.check_long((SELECT count(*)=75 AND max(attnum)=75 AND max(attname) FILTER(WHERE attnum=71)='Payment Request Token' AND string_agg(attname,',' ORDER BY attnum) FILTER(WHERE attnum>71)='Interest Received Gross,Principal Written Off,Principal Recovered,Net Profit' FROM pg_attribute WHERE attrelid='public.olap_borrowers_analytics'::regclass AND attnum>0 AND NOT attisdropped),
 'olap_borrowers_analytics columns');
SELECT pg_temp.check_long((SELECT attname='Borrowers with Long Overdue Payment' AND format_type(atttypid,atttypmod)='bigint'
 FROM pg_attribute WHERE attrelid='public.olap_portfolio_summary'::regclass AND attnum=43),
 'olap_portfolio_summary keeps the long overdue count after the V114 columns');
SELECT pg_temp.check_long((SELECT attname='Total Principal Loss' AND format_type(atttypid,atttypmod)='numeric'
 FROM pg_attribute WHERE attrelid='public.olap_portfolio_summary'::regclass AND attnum=44),
 'olap_portfolio_summary keeps the principal loss after the long overdue count (V120)');
SELECT pg_temp.check_long((SELECT attnum=29 FROM pg_attribute WHERE attrelid='public.olap_portfolio_summary'::regclass AND attname='Borrowers with Overdue Payment'),
 'existing summary columns keep their position');
SELECT pg_temp.check_long((SELECT "Ref Preferred Receiving Cash Account" IS NULL AND "Payment Request Token" IS NULL FROM public.olap_borrowers_analytics WHERE "Row ID"='LO-8'),
 'V23 appended Borrowers dimensions are kept');
-- Dependent reporting views (V34, V44) still read the replaced view.
SELECT count(*) FROM public.reporting_borrower_directory_v1;
SELECT count(*) FROM public.reporting_income_daily;
-- V140 (R137, owner decision of 9 November 2026): Long Overdue = an unpaid past-due charge and 8 or more days since the
-- borrower's last payment (never paid: since the first charge, df10: rows ignored). The never-paid cases above still hold:
-- first charge d-7 is Overdue (LO-7), d-8, d-9 and d-30 are Long Overdue (LO-8, LO-MIX, LO-30). Each borrower below has an
-- unpaid charge at d-20 unless noted; payments are posted receipts (Status Processing posts Repayments with "Ref Payment").
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES
 ('LP-3','SYNTHETIC LP PAID D-3'),('LP-10','SYNTHETIC LP PAID D-10'),('LP-CLEAR','SYNTHETIC LP NOTHING UNPAID'),
 ('LP-TOKEN','SYNTHETIC LP TOKEN D-1'),('LP-TWO','SYNTHETIC LP OTHER LOAN D-2'),('LP-REBATE','SYNTHETIC LP REBATE OFFSET'),
 ('LP-NETOFF','SYNTHETIC LP NET-OFF'),('LP-DF10','SYNTHETIC LP DF10 FIRST');
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled")
SELECT 'CI-LISA','LP-L-'||id,regexp_replace(id,'-B$',''),public.olap_reporting_date()-40,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false
FROM unnest(ARRAY['LP-3','LP-10','LP-CLEAR','LP-TOKEN','LP-TWO','LP-REBATE','LP-NETOFF','LP-DF10','LP-TWO-B']) id;
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('LP-3-20','LP-L-LP-3',public.olap_reporting_date()-20,0::money,100::money),('LP-3-3','LP-L-LP-3',public.olap_reporting_date()-3,0::money,100::money),
 ('LP-10-20','LP-L-LP-10',public.olap_reporting_date()-20,0::money,100::money),('LP-10-10','LP-L-LP-10',public.olap_reporting_date()-10,0::money,100::money),
 ('LP-CLEAR-10','LP-L-LP-CLEAR',public.olap_reporting_date()-10,0::money,100::money),
 ('LP-TOKEN-20','LP-L-LP-TOKEN',public.olap_reporting_date()-20,0::money,100::money),
 ('LP-TWO-20','LP-L-LP-TWO',public.olap_reporting_date()-20,0::money,100::money),('LP-TWO-B-2','LP-L-LP-TWO-B',public.olap_reporting_date()-2,0::money,100::money),
 ('LP-REBATE-20','LP-L-LP-REBATE',public.olap_reporting_date()-20,0::money,100::money),('LP-REBATE-2','LP-L-LP-REBATE',public.olap_reporting_date()-2,0::money,100::money),
 ('LP-NETOFF-20','LP-L-LP-NETOFF',public.olap_reporting_date()-20,0::money,100::money),('LP-NETOFF-2','LP-L-LP-NETOFF',public.olap_reporting_date()-2,0::money,100::money),
 ('df10:LP-DF10','LP-L-LP-DF10',public.olap_reporting_date()-30,0::money,100::money),('LP-DF10-5','LP-L-LP-DF10',public.olap_reporting_date()-5,0::money,100::money);
-- One receipt per statement (a second Processing receipt of the same borrower in one statement needs reconciliation).
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-P3','LP-3','LP-3-3',100::money,public.olap_reporting_date()-3,'Single Full','Processing','Bank Transfer');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-P10','LP-10','LP-10-10',100::money,public.olap_reporting_date()-10,'Single Full','Processing','Cash');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-PCLEAR','LP-CLEAR','LP-CLEAR-10',100::money,public.olap_reporting_date()-10,'Single Full','Processing','Cash');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-PTOKEN','LP-TOKEN','LP-TOKEN-20',1::money,public.olap_reporting_date()-1,'Single Partial','Processing','Cash');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-PTWO','LP-TWO','LP-TWO-B-2',100::money,public.olap_reporting_date()-2,'Single Full','Processing','Bank Transfer');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-PREBATE','LP-REBATE','LP-REBATE-2',100::money,public.olap_reporting_date()-2,'Single Full','Processing','Referral Rebate Offset');
INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
 VALUES('CI-DAD','LP-PNETOFF','LP-NETOFF','LP-NETOFF-2',100::money,public.olap_reporting_date()-2,'Single Full','Processing','Net-off at Disbursement');
-- The charges' paid state is settled by deferred triggers; settle it now, inside the rolled-back transaction.
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.check_long((SELECT count(*)=7 FROM public."Repayments" WHERE "Ref Payment" LIKE 'LP-P%'),'each fixture receipt posted one repayment');
SELECT pg_temp.check_long((SELECT array_agg("Row ID"||'='||coalesce("Daily Collection Status",'-') ORDER BY "Row ID")
 =ARRAY['LP-10=Long Overdue','LP-3=Overdue','LP-CLEAR=-','LP-DF10=Overdue','LP-NETOFF=Long Overdue','LP-REBATE=Long Overdue','LP-TOKEN=Overdue','LP-TWO=Overdue']
 FROM public.olap_borrowers_analytics WHERE "Row ID" LIKE 'LP-%'),
 'paid d-3 Overdue; paid d-10 Long Overdue; nothing unpaid is neither; a 1-baht payment d-1 and a payment on another loan d-2 '
 'keep Overdue; rebate-offset and net-off receipts are not payments; a df10: row is not the first charge');
SELECT pg_temp.check_long((SELECT s."Borrowers Not Paid Today"+s."Borrowers Partially Paid Today"+s."Borrowers with Overdue Payment"
 +s."Borrowers with Long Overdue Payment"+s."Borrowers Fully Paid Today"
 =(SELECT count(*) FROM public.olap_borrowers_analytics WHERE "Daily Collection Status" IS NOT NULL) FROM public.olap_portfolio_summary s),
 'the five status counts still partition the Collection borrowers');
-- V156 (R190, owner decision of 28 November 2026): Long Overdue = the oldest unpaid past-due charge is at least 7 days past its
-- date (charge date <= d-7) AND 8 or more days since the last cash payment (never paid: since the first charge, df10: ignored).
-- Overdue is any other unpaid past-due charge. The LO and LP expectations above hold unchanged. Cadence is represented by the
-- charge dates alone (the view reads no loan type); every paid charge is paid on its own date by one receipt, each receipt in its
-- own statement. Net-off receipts are not cash. "Paid ahead" (case 7) is represented by the covered charges d-7..d-5 being absent:
-- the view reads only the last payment date and the unpaid charges (the pay-forward booking itself is Test-PayForward.sql).
-- Case: borrower: last cash payment, oldest unpaid charge -> status (late = d minus that charge, since = d minus the payment)
--  1  LD-1:    daily, paid d-8, unpaid from d-7 -> Long (late 7, since 8)       1b LD-1B:  daily, paid d-7, unpaid from d-6 -> Overdue (6, 7)
--  3  LD-3:    cash d-12 on a closed loan, loan d-8 netted at disbursement, weekly d-1 unpaid -> Overdue (1, 12; was Long under V140)
--  4  LD-4:    weekly paid d-14, charge d-7 unpaid -> Long (7, 14)              4b LD-4B:  weekly paid d-13, charge d-6 unpaid -> Overdue (6, 13)
--  5  LD-5:    3-day paid d-9, unpaid d-6 -> Overdue (6, 9)                      5b LD-5B:  3-day paid d-10, unpaid d-7 -> Long (7, 10)
--  5c LD-5C:   5-day paid d-10, unpaid d-5 -> Overdue (5, 10)                    5d LD-5D:  5-day paid d-12, unpaid d-7 -> Long (7, 12)
--  6  LD-6:    never paid, loan d-8 netted on day one, weekly d-1 unpaid -> Overdue (1, 8 from the first charge, never paid)
--  6b LD-6B:   never paid, loan d-14 netted, weekly d-7 unpaid -> Long (7, 14, never paid)
--  7  LD-7:    paid ahead d-8, unpaid from d-4 -> Overdue (4, 8; was Long under V140)
--  8  LD-DF10: only a df10: row d-30 unpaid -> no status: since V175 (R243) default accounting is no charge to collect
CREATE TEMP TABLE ld_before AS SELECT "Borrowers with Overdue Payment" o,"Borrowers with Long Overdue Payment" l,"Borrowers Not Paid Today" n,
 "Borrowers Partially Paid Today" p,"Borrowers Fully Paid Today" f FROM public.olap_portfolio_summary LIMIT 1;
INSERT INTO public."Borrowers"("Row ID","Borrower Name")
SELECT id,'SYNTHETIC LD '||id FROM unnest(ARRAY['LD-1','LD-1B','LD-3','LD-4','LD-4B','LD-5','LD-5B','LD-5C','LD-5D','LD-6','LD-6B','LD-7','LD-DF10']) id;
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled")
SELECT 'CI-LISA',v.loan,v.b,public.olap_reporting_date()-v.start,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false
FROM (VALUES ('LD-L-LD-1','LD-1',40),('LD-L-LD-1B','LD-1B',40),('LD-L-LD-3A','LD-3',40),('LD-L-LD-3B','LD-3',8),('LD-L-LD-4','LD-4',40),('LD-L-LD-4B','LD-4B',40),
 ('LD-L-LD-5','LD-5',40),('LD-L-LD-5B','LD-5B',40),('LD-L-LD-5C','LD-5C',40),('LD-L-LD-5D','LD-5D',40),('LD-L-LD-6','LD-6',8),('LD-L-LD-6B','LD-6B',14),
 ('LD-L-LD-7','LD-7',40),('LD-L-LD-DF10','LD-DF10',40)) v(loan,b,start);
-- Charges: (loan, days before d) per borrower; the charge id is the borrower id and the offset.
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due")
SELECT v.b||'-'||k.d,v.loan,public.olap_reporting_date()-k.d,0::money,100::money
FROM (VALUES
 ('LD-1','LD-L-LD-1',ARRAY[8,7,6,5,4,3,2,1]),('LD-1B','LD-L-LD-1B',ARRAY[7,6,5,4,3,2,1]),
 ('LD-3','LD-L-LD-3A',ARRAY[12]),('LD-3','LD-L-LD-3B',ARRAY[8,1]),
 ('LD-4','LD-L-LD-4',ARRAY[14,7]),('LD-4B','LD-L-LD-4B',ARRAY[13,6]),
 ('LD-5','LD-L-LD-5',ARRAY[9,6,3]),('LD-5B','LD-L-LD-5B',ARRAY[10,7,4,1]),('LD-5C','LD-L-LD-5C',ARRAY[10,5]),('LD-5D','LD-L-LD-5D',ARRAY[12,7,2]),
 ('LD-6','LD-L-LD-6',ARRAY[8,1]),('LD-6B','LD-L-LD-6B',ARRAY[14,7]),('LD-7','LD-L-LD-7',ARRAY[8,4,3,2,1])) v(b,loan,days)
CROSS JOIN LATERAL unnest(v.days) AS k(d);
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due")
 VALUES('df10:LD-DF10','LD-L-LD-DF10',public.olap_reporting_date()-30,0::money,100::money);
-- One receipt per statement, in this order (LD-3 pays cash before the net-off).
DO $ld_payments$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  (1,'LD-P1','LD-1','LD-1-8',8,'Cash'),(2,'LD-P1B','LD-1B','LD-1B-7',7,'Cash'),(3,'LD-P3A','LD-3','LD-3-12',12,'Cash'),(4,'LD-P3B','LD-3','LD-3-8',8,'Net-off at Disbursement'),
  (5,'LD-P4','LD-4','LD-4-14',14,'Cash'),(6,'LD-P4B','LD-4B','LD-4B-13',13,'Cash'),(7,'LD-P5','LD-5','LD-5-9',9,'Cash'),(8,'LD-P5B','LD-5B','LD-5B-10',10,'Cash'),
  (9,'LD-P5C','LD-5C','LD-5C-10',10,'Cash'),(10,'LD-P5D','LD-5D','LD-5D-12',12,'Cash'),(11,'LD-P6','LD-6','LD-6-8',8,'Net-off at Disbursement'),
  (12,'LD-P6B','LD-6B','LD-6B-14',14,'Net-off at Disbursement'),(13,'LD-P7','LD-7','LD-7-8',8,'Cash')) v(n,pid,b,charge,k,method) ORDER BY n
 LOOP
  INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status","Payment Method")
  VALUES('CI-DAD',r.pid,r.b,r.charge,100::money,public.olap_reporting_date()-r.k,'Single Full','Processing',r.method);
 END LOOP;
END $ld_payments$;
-- The fixture is still inside the SET CONSTRAINTS ALL IMMEDIATE above; charges settle as each receipt posts.
-- The closed loan of case 3: its last cash payment still counts (the view filters no loan status).
UPDATE public."Loans" SET "Loan Status"='ปิดยอดแล้ว' WHERE "Row ID"='LD-L-LD-3A';
SELECT pg_temp.check_long((SELECT count(*)=13 FROM public."Repayments" WHERE "Ref Payment" LIKE 'LD-P%'),'each R190 fixture receipt posted one repayment');
SELECT pg_temp.check_long((SELECT array_agg("Row ID"||'='||coalesce("Daily Collection Status",'-') ORDER BY "Row ID" COLLATE "C")
 =ARRAY['LD-1=Long Overdue','LD-1B=Overdue','LD-3=Overdue','LD-4=Long Overdue','LD-4B=Overdue','LD-5=Overdue','LD-5B=Long Overdue','LD-5C=Overdue',
  'LD-5D=Long Overdue','LD-6=Overdue','LD-6B=Long Overdue','LD-7=Overdue','LD-DF10=-']
 FROM public.olap_borrowers_analytics WHERE "Row ID" LIKE 'LD-%'),
 'R190: Long Overdue needs the oldest unpaid charge 7 days past its date and 8 days since the last cash payment: 1, 4, 5b, 5d, 6b Long; '
 '1b, 3, 4b, 5, 5c, 6, 7 Overdue; a df10-only borrower has no status');
SELECT pg_temp.check_long((SELECT s."Borrowers with Overdue Payment"-b.o=7 AND s."Borrowers with Long Overdue Payment"-b.l=5
 AND s."Borrowers Not Paid Today"=b.n AND s."Borrowers Partially Paid Today"=b.p AND s."Borrowers Fully Paid Today"=b.f
 FROM public.olap_portfolio_summary s CROSS JOIN ld_before b),
 'R190 portfolio deltas: 7 more Overdue, 5 more Long Overdue, nothing else moved');
SELECT pg_temp.check_long((SELECT s."Borrowers Not Paid Today"+s."Borrowers Partially Paid Today"+s."Borrowers with Overdue Payment"
 +s."Borrowers with Long Overdue Payment"+s."Borrowers Fully Paid Today"
 =(SELECT count(*) FROM public.olap_borrowers_analytics WHERE "Daily Collection Status" IS NOT NULL) FROM public.olap_portfolio_summary s),
 'the five status counts still partition the Collection borrowers after the R190 cases');
ROLLBACK;
\echo Long overdue collection status checks passed
