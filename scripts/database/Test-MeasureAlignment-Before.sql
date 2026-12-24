\set ON_ERROR_STOP on
-- R243 V174-V176 upgrade route, state at V173 (disposable cluster only; synthetic rows, committed on purpose like
-- Test-GrossInterest-Before.sql). Day d is the Bangkok date. Every open loan also
-- has a charge today. Borrowers:
--  MA-N  no write-off: 9 matured charges, 7 paid on their day (on-time rate 7 of 9), 4,000 principal repaid on an open loan;
--  MA-C  no write-off: referred by MA-R: a closed loan of 5,000 with 3,000 interest (rebate 300), and an open loan of 8,000 with 3,000 repaid;
--  MA-K  10,000 with 4,000 repaid, the remaining 6,000 written off with its unpaid charge (1,000 + 100) kept, still unpaid;
--  MA-L  as MA-K, then the kept charge was paid under V173: outstanding -1,000 and no recovery (the live finding); 50 is still due today;
--  MA-P  partly written off (2,000 of 5,000), every charge paid: Overdue at V173 because of the loss row alone.
-- Cash: two opened accounts, a pending rebate of 300 with 100 of it settled, an unpaid expense of 800 and one of 500 paid
-- three days after its Expense Date. The rows and every changed view are copied to ma_before for Test-MeasureAlignment.sql.
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
 IF to_regprocedure('public.default_recovery_sync(text,text[],text,text)') IS NOT NULL THEN RAISE EXCEPTION 'The upgrade fixture belongs to a database before V174'; END IF;
END $$;
SET TIME ZONE 'Asia/Bangkok';
SET jit=off;
\ir Test-CashAccountFixtures.sql
CREATE SCHEMA ma_before;
CREATE TABLE ma_before.day AS SELECT public.olap_reporting_date() AS d;
INSERT INTO "Statistics"("Row ID") SELECT 'MA-ST' WHERE NOT EXISTS (SELECT 1 FROM "Statistics");
INSERT INTO "Partners"("Row ID","Partner Role") VALUES('MA-A','A'),('MA-B','B');
INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES
 ('MA-FUND-A','MA-A',current_date-40,'Contribution',60000::money),('MA-FUND-B','MA-B',current_date-40,'Contribution',40000::money);
INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES('MA-N','SYNTHETIC ALIGN N','N'),('MA-C','SYNTHETIC ALIGN C','C'),
 ('MA-K','SYNTHETIC ALIGN K','K'),('MA-L','SYNTHETIC ALIGN L','L'),('MA-P','SYNTHETIC ALIGN P','P'),('MA-R','SYNTHETIC ALIGN R','R');
UPDATE "Borrowers" SET "Ref Referrer"='MA-R' WHERE "Row ID"='MA-C';
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval","Original Daily Interest Rate")
SELECT 'CI-LISA',v.id,v.b,current_date-30,v.p::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,100::money,1,1 FROM (VALUES
 ('MA-N1','MA-N',10000),('MA-C1','MA-C',5000),('MA-C2','MA-C',8000),('MA-K1','MA-K',10000),('MA-L1','MA-L',10000),('MA-P1','MA-P',5000)) v(id,b,p);
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due")
 SELECT 'MA-N1-'||n,'MA-N1',current_date-n,(CASE WHEN n=9 THEN 4000 ELSE 0 END)::money,3000::money FROM generate_series(1,9) n
UNION ALL SELECT v.id,v.l,current_date-v.n,v.p::money,v.i::money FROM (VALUES
 ('MA-C1-c','MA-C1',10,5000,3000),('MA-C2-c','MA-C2',9,3000,80),
 ('MA-K1-a','MA-K1',20,4000,400),('MA-K1-kept','MA-K1',7,1000,100),
 ('MA-L1-a','MA-L1',20,4000,400),('MA-L1-kept','MA-L1',7,1000,100),('MA-L1-b','MA-L1',0,0,50),
 ('MA-P1-a','MA-P1',15,1000,50),('MA-P1-b','MA-P1',0,0,50),('MA-N1-0','MA-N1',0,0,100),('MA-C2-0','MA-C2',0,0,100),('MA-K1-0','MA-K1',0,0,50)) v(id,l,n,p,i);
UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID" LIKE 'MA-%';
CREATE FUNCTION pg_temp.ma_pay(charge text,paid date) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status")
 SELECT 'CI-DAD','pay:'||charge,l."Ref Borrowers",charge,(c."Principal Due"::numeric+c."Interest Due"::numeric)::money,paid,'Single Full','Processing'
 FROM public."Charges" c JOIN public."Loans" l ON l."Row ID"=c."Ref Loans" WHERE c."Row ID"=charge $$;
-- The capital of 100,000 is the opening balance; every movement below is in the reconciliation.
BEGIN;
SET LOCAL r008.initializing='on';
INSERT INTO r008_cash_account_cutover("Ref Cash Account","Cutover At","Opening Balance","Baseline Cash In","Baseline Cash Out","Created By","Notes")
 SELECT a."Row ID",(current_date-12)::timestamp AT TIME ZONE 'Asia/Bangkok',
  b.cash,0,0,'synthetic','Synthetic opening'
 FROM "Cash Accounts" a JOIN (VALUES ('CI-DAD',0::numeric),('CI-LISA',100000)) b(id,cash) ON b.id=a."Row ID";
COMMIT;
SELECT pg_temp.ma_pay('MA-N1-'||n,current_date-n+CASE WHEN n IN (2,3) THEN 1 ELSE 0 END) FROM generate_series(1,9) n;
SELECT pg_temp.ma_pay('MA-C1-c',current_date-10),pg_temp.ma_pay('MA-C2-c',current_date-9),pg_temp.ma_pay('MA-K1-a',current_date-20),
 pg_temp.ma_pay('MA-L1-a',current_date-20),pg_temp.ma_pay('MA-P1-a',current_date-15),pg_temp.ma_pay('MA-P1-b',current_date);
-- Write-offs of an earlier day that kept the charges: Default Loan posts on today only, so the pair and the ledger amount it
-- would have written are entered as rows (no trigger is disabled; the loan transition checks the amount against the pairs).
CREATE FUNCTION pg_temp.ma_default(loan text,day date,amount numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE id text:='df10:'||length(loan)||':'||loan||':'||day;
BEGIN
 INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Notes") VALUES(id,loan,day,amount::money,(-amount)::money,'Synthetic loss');
 INSERT INTO public."Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES(id,day,amount::money,(-amount)::money,'Synthetic loss',loan,id,'synthetic');
 UPDATE public."Loans" SET "Default Loss Amount"=amount::money WHERE "Row ID"=loan;
END $$;
SELECT pg_temp.ma_default('MA-K1',current_date-14,6000);
SELECT pg_temp.ma_default('MA-L1',current_date-14,6000);
SELECT pg_temp.ma_default('MA-P1',current_date-14,2000);
SELECT pg_temp.ma_pay('MA-L1-kept',current_date-6);
-- The two expenses, and the part settlement of the rebate that the close of MA-C1 booked today (REFERRAL_REBATE_V3: no
-- cash until it is settled). One transaction, as the settlement command.
BEGIN;
INSERT INTO "Business Expenses"("Row ID","Expense Date","Expense Category","Amount") VALUES('MA-UNPAID',current_date-4,'Other',800::money);
INSERT INTO "Business Expenses"("Row ID","Expense Date","Expense Category","Amount","Ref Paid By Cash Account","Ref Paid By Cash Holder","Paid Date") VALUES('MA-LATE',current_date-6,'Other',500::money,'CI-LISA','ch:lisa',current_date-3);
INSERT INTO pwa_rebate_settlements(id,payee_borrower_id,settlement_date,amount,paid_by_cash_holder,paid_by_cash_account,payment_method,created_by)
 VALUES('d1730000-0000-4000-8000-000000000001','MA-R',current_date,100,'ch:lisa','CI-LISA','Cash','synthetic');
INSERT INTO pwa_rebate_settlement_allocations(settlement_id,expense_id,amount) VALUES('d1730000-0000-4000-8000-000000000001','rr1:MA-C1',100);
COMMIT;
DO $$ BEGIN
 IF (SELECT jsonb_object_agg("Row ID",jsonb_build_array("Outstanding Principal","Default Loss Amount"::numeric,"Loan Status")) FROM "Loans" WHERE "Row ID" LIKE 'MA-%') IS DISTINCT FROM
  '{"MA-N1":[6000,null,"ยังไม่ปิดยอด"],"MA-C1":[0,null,"ปิดยอดแล้ว"],"MA-C2":[5000,null,"ยังไม่ปิดยอด"],"MA-K1":[0,6000.00,"ยังไม่ปิดยอด"],"MA-L1":[-1000,6000.00,"ยังไม่ปิดยอด"],"MA-P1":[2000,2000.00,"ยังไม่ปิดยอด"]}'::jsonb THEN
  RAISE EXCEPTION 'Measure alignment fixture differs: %',(SELECT jsonb_object_agg("Row ID",jsonb_build_array("Outstanding Principal","Default Loss Amount"::numeric,"Loan Status")) FROM "Loans" WHERE "Row ID" LIKE 'MA-%'); END IF;
END $$;
-- The state the migrations must keep.
CREATE TABLE ma_before.checksums AS
 SELECT 'Charges' AS name,count(*) AS n,md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) AS digest FROM "Charges" x
 UNION ALL SELECT 'Repayments',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM "Repayments" x
 UNION ALL SELECT 'Loans',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM "Loans" x
 UNION ALL SELECT 'Payments',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM "Payments" x
 UNION ALL SELECT 'Business Expenses',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM "Business Expenses" x
 UNION ALL SELECT 'Cash Ledger',count(*),md5(string_agg(to_jsonb(x)::text,'|' ORDER BY "Row ID" COLLATE "C")) FROM "Cash Ledger" x;
CREATE TABLE ma_before.rows(view text,key text,borrower text,j jsonb,PRIMARY KEY(view,key));
\ir Test-MeasureAlignment-Views.sql
INSERT INTO ma_before.rows SELECT * FROM pg_temp.ma_rows();
SELECT 'Measure alignment pre-fixture loaded' AS result;
