\set ON_ERROR_STOP on
-- R216 V165 upgrade route, state at V164 (disposable cluster only; committed on purpose, like Test-LateCharges-Before.sql).
-- Daily Analytics snapshots written by the V164 refresh, whose "Interest Received" is raw (a loss pair lowers it):
--  current_date-3: 70 interest paid and a legacy random-id loss pair of 30 (no Ref Payment, charge 30/-30, one repayment);
--  current_date-2: a loan-close (lc7:) row 15/-15, which is not a write-off (stays income);
--  current_date-1: a 5 expense only;
--  current_date:   a df10: default of 40 (the Default transition).
-- The rows are copied to r216_fixture.before for Test-GrossInterest.sql, which runs at the head after V165.
SET TIME ZONE 'Asia/Bangkok';
INSERT INTO "Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name") VALUES ('CI-LISA','ch:lisa','Synthetic CI Lisa','Synthetic')
 ON CONFLICT ("Row ID") DO NOTHING;
INSERT INTO "Partners"("Row ID","Partner Role") VALUES('GI-A','A'),('GI-B','B');
INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES
 ('GI-FUND-A','GI-A',current_date-6,'Contribution',6000::money),('GI-FUND-B','GI-B',current_date-6,'Contribution',4000::money);
INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES('GI-B','SYNTHETIC GROSS INTEREST');
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest") VALUES
 ('CI-LISA','GI-L','GI-B',current_date-5,1000::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money),
 ('CI-LISA','GI-DF','GI-B',current_date-5,40::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money);
SELECT refresh_daily_analytics(current_date-5,current_date);
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('GI-INTEREST','GI-L',current_date-3,0::money,70::money),
 ('Gi7LegacyPairChargeXyz','GI-L',current_date-3,30::money,(-30)::money),
 ('lc7:5:GI-L:'||(current_date-2)::text,'GI-L',current_date-2,15::money,(-15)::money);
INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Ref Borrower","Ref Target Charge","Amount Received","Payment Date","Allocation Method","Status")
 VALUES ('CI-LISA','GI-PAY','GI-B','GI-INTEREST',70::money,current_date-3,'Single Full','Processing');
INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES
 ('Gi7LegacyPairRepayXyzA',current_date-3,30::money,(-30)::money,'Loan default - outstanding principal recorded as loss; zero cash','GI-L','Gi7LegacyPairChargeXyz','synthetic'),
 ('GI-R-lc7',current_date-2,15::money,(-15)::money,'loan close shape','GI-L','lc7:5:GI-L:'||(current_date-2)::text,'synthetic');
INSERT INTO "Business Expenses"("Row ID","Expense Date","Expense Category","Amount","Ref Paid By Cash Account","Ref Paid By Cash Holder")
 VALUES('GI-EXPENSE',current_date-1,'Other',5::money,'CI-LISA','ch:lisa');
UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='GI-DF';
UPDATE "Loans" SET "Defaulted"=true,"Close Date"=current_date,"Closed By"='synthetic@example.invalid' WHERE "Row ID"='GI-DF';
SELECT refresh_daily_analytics(current_date-5,current_date);
DO $$ BEGIN
 IF (SELECT array_agg("Interest Received"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)
    IS DISTINCT FROM ARRAY[40,-15,0,-40]::numeric[] THEN
  RAISE EXCEPTION 'FAILED: the V164 snapshots are not raw (%)',(SELECT array_agg("Interest Received"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics");
 END IF;
END $$;
CREATE SCHEMA r216_fixture;
CREATE TABLE r216_fixture.before AS SELECT * FROM "Daily Analytics";
SELECT 'Gross interest pre-fixture loaded' AS result;
