\set ON_ERROR_STOP on
-- R221 V168 upgrade route, state at V167 (disposable cluster only; committed on purpose, like Test-GrossInterest-Before.sql).
-- Daily Analytics snapshots written by the V167 refresh, whose "Principal Returned" is raw (a loss pair adds to it):
--  current_date-3: a repayment of 20 principal and 70 interest, and a legacy random-id loss pair of 30 (no Ref Payment,
--                  charge 30/-30, one repayment);
--  current_date-2: a loan-close (lc7:) row 15/-15, which is not a write-off (its principal stays returned);
--  current_date-1: a 5 expense only;
--  current_date:   a df10: default of 40 (the Default transition).
-- The rows are copied to r221_fixture.before for Test-PrincipalReturned.sql, which runs at the head after V168.
SET TIME ZONE 'Asia/Bangkok';
INSERT INTO "Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name") VALUES ('CI-LISA','ch:lisa','Synthetic CI Lisa','Synthetic')
 ON CONFLICT ("Row ID") DO NOTHING;
INSERT INTO "Partners"("Row ID","Partner Role") VALUES('PR-A','A'),('PR-B','B');
INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES
 ('PR-FUND-A','PR-A',current_date-6,'Contribution',6000::money),('PR-FUND-B','PR-B',current_date-6,'Contribution',4000::money);
INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES('PR-B','SYNTHETIC PRINCIPAL RETURNED');
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest") VALUES
 ('CI-LISA','PR-L','PR-B',current_date-5,1000::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money),
 ('CI-LISA','PR-DF','PR-B',current_date-5,40::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money);
SELECT refresh_daily_analytics(current_date-5,current_date);
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('PR-CHARGE','PR-L',current_date-3,20::money,70::money),
 ('Pr7LegacyPairChargeXyz','PR-L',current_date-3,30::money,(-30)::money),
 ('lc7:5:PR-L:'||(current_date-2)::text,'PR-L',current_date-2,15::money,(-15)::money);
INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES
 ('PR-R',current_date-3,20::money,70::money,'synthetic repayment','PR-L','PR-CHARGE','synthetic'),
 ('Pr7LegacyPairRepayXyzA',current_date-3,30::money,(-30)::money,'Loan default - outstanding principal recorded as loss; zero cash','PR-L','Pr7LegacyPairChargeXyz','synthetic'),
 ('PR-R-lc7',current_date-2,15::money,(-15)::money,'loan close shape','PR-L','lc7:5:PR-L:'||(current_date-2)::text,'synthetic');
INSERT INTO "Business Expenses"("Row ID","Expense Date","Expense Category","Amount","Ref Paid By Cash Account","Ref Paid By Cash Holder")
 VALUES('PR-EXPENSE',current_date-1,'Other',5::money,'CI-LISA','ch:lisa');
UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='PR-DF';
UPDATE "Loans" SET "Defaulted"=true,"Close Date"=current_date,"Closed By"='synthetic@example.invalid' WHERE "Row ID"='PR-DF';
SELECT refresh_daily_analytics(current_date-5,current_date);
DO $$ BEGIN
 IF (SELECT count(*) FROM "Repayments" WHERE "Ref Loans"='PR-DF' AND starts_with("Row ID",'df10:') AND "Payment Date"=current_date
     AND "Principal Paid"=40::money AND "Interest Paid"=(-40)::money)<>1 THEN
  RAISE EXCEPTION 'FAILED: the fixture needs one df10: pair of 40 today'; END IF;
 IF (SELECT array_agg("Principal Returned"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)
    IS DISTINCT FROM ARRAY[50,15,0,40]::numeric[] THEN
  RAISE EXCEPTION 'FAILED: the V167 snapshots are not raw (%)',(SELECT array_agg("Principal Returned"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics");
 END IF;
END $$;
CREATE SCHEMA r221_fixture;
CREATE TABLE r221_fixture.before AS SELECT * FROM "Daily Analytics";
SELECT 'Principal returned pre-fixture loaded' AS result;
