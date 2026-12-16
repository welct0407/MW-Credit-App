\ir Test-DefaultLoan.sql
SET timezone='Asia/Bangkok';
BEGIN;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.check_ok(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%',msg; END IF; END $$;
INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ('DA11-B','Synthetic Analytics');
INSERT INTO "Partners"("Row ID","Partner Role") VALUES ('DA11-A','A'),('DA11-B','B'),('DA11-C','C');
INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES
 ('DA11-CA','DA11-A',current_date-2,'Contribution',600::money),
 ('DA11-CB','DA11-B',current_date-2,'Contribution',300::money),
 ('DA11-CC','DA11-C',current_date-2,'Contribution',100::money),
 ('DA11-W','DA11-A',current_date,'Withdrawal',100::money);
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Fixed Interest") VALUES ('CI-LISA','DA11-L','DA11-B',current_date-2,100::money,'กำหนดวันชำระ','ยังไม่ปิดยอด',false,20::money);
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('DA11-C','DA11-L',current_date-1,100::money,20::money);
INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES
 ('DA11-R','DA11-L','DA11-C',current_date,10::money,20::money);
INSERT INTO "Settlements"("Ref Paid From Cash Account","Row ID","Ref Partner","Status","Transfer Date","Amount") VALUES ('CI-LISA','DA11-S','DA11-A','Completed',current_date,5::money);
INSERT INTO "Daily Analytics"("Row ID","Snapshot Date") VALUES ('preserve-this-key',current_date-1);
SELECT pg_temp.check_ok(refresh_daily_analytics(current_date-2,current_date)=3,'Three daily rows expected');
SELECT pg_temp.check_ok("Principal Issued"=100::money AND "Loans Issued"=1
 AND "Outstanding Principal EOD"=100::money AND "Active Loans EOD"=1
 AND "Active Borrowers EOD"=1 AND "Total Cash Pool EOD"=1000::money
 AND "Available Cash EOD"=900::money AND "Pending Charges EOD"=0::money,
 'Issuance day reconciliation') FROM "Daily Analytics" WHERE "Snapshot Date"=current_date-2;
SELECT pg_temp.check_ok("Row ID"='preserve-this-key' AND "Pending Charges EOD"=120::money,
 'Preserve key and pre-payment pending balance') FROM "Daily Analytics" WHERE "Snapshot Date"=current_date-1;
SELECT pg_temp.check_ok("Principal Returned"=10::money AND "Interest Received"=20::money
 AND "Repayments Count"=1 AND "Outstanding Principal EOD"=90::money
 AND "Pending Charges EOD"=90::money AND "Total Cash Pool EOD"=900::money
 AND "Available Cash EOD"=810::money AND "Unsettled Profit EOD"=12.78::money,
 'Payment day, remaining partial balance, withdrawal, A/B split and settlement')
 FROM "Daily Analytics" WHERE "Snapshot Date"=current_date;
INSERT INTO "Statistics"("Row ID","Analytics Refresh Request")
 VALUES ('DA11-ST',current_date::text||'|Recent|one');
SELECT pg_temp.check_ok((SELECT count(*)=3 FROM "Daily Analytics"),'No duplicate snapshots on request');
CREATE TEMP TABLE original_snapshots AS SELECT * FROM "Daily Analytics";
UPDATE "Statistics" SET "Analytics Refresh Request"="Analytics Refresh Request" WHERE "Row ID"='DA11-ST';
SELECT pg_temp.check_ok(NOT EXISTS((SELECT * FROM "Daily Analytics" EXCEPT SELECT * FROM original_snapshots)
 UNION ALL (SELECT * FROM original_snapshots EXCEPT SELECT * FROM "Daily Analytics")),'Same command is a no-op');
DO $$ BEGIN
 BEGIN
  UPDATE "Statistics" SET "Analytics Refresh Request"='bad-command' WHERE "Row ID"='DA11-ST';
  RAISE EXCEPTION 'Expected malformed request rejection';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'Analytics refresh requires%' THEN RAISE; END IF;
 END;
END $$;
SELECT pg_temp.check_ok((SELECT "Analytics Refresh Request"=current_date::text||'|Recent|one' FROM "Statistics" WHERE "Row ID"='DA11-ST'),'Rejected token rolled back');
-- A failure on a later date must also roll back earlier upserts and the request.
CREATE FUNCTION pg_temp.reject_today() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW."Snapshot Date"=current_date THEN RAISE EXCEPTION 'synthetic later-day failure'; END IF; RETURN NEW; END $$;
CREATE TRIGGER test_late_failure BEFORE UPDATE ON "Daily Analytics" FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_today();
DO $$ BEGIN
 BEGIN
  UPDATE "Statistics" SET "Analytics Refresh Request"=current_date::text||'|Full|two' WHERE "Row ID"='DA11-ST';
  RAISE EXCEPTION 'Expected later-day rejection';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'synthetic later-day failure' THEN RAISE; END IF;
 END;
END $$;
SELECT pg_temp.check_ok(NOT EXISTS((SELECT * FROM "Daily Analytics" EXCEPT SELECT * FROM original_snapshots)
 UNION ALL (SELECT * FROM original_snapshots EXCEPT SELECT * FROM "Daily Analytics")),'Whole refresh rolled back');
DROP TRIGGER test_late_failure ON "Daily Analytics";
UPDATE "Settlements" SET "Status"='Cancelled',"Notes"=' | Synthetic reversal' WHERE "Row ID"='DA11-S';
SELECT pg_temp.check_ok("Partner Settlements"=0 AND "Partner A Settlements"=0
 AND "Cash Money Out"=0 AND "Unsettled Profit EOD"=17.78::money,
 'Completed settlement reversal automatically refreshes both cash and entitlement history')
 FROM "Daily Analytics" WHERE "Snapshot Date"=current_date;
SELECT pg_temp.check_ok("Money Out"=0,'Settlement reversal updates account snapshot through existing trigger')
 FROM "Cash Account Daily Analytics" WHERE "Snapshot Date"=current_date AND "Ref Cash Account"='CI-LISA';
-- R216 (V165): "Interest Received" is gross interest plus late charge, without principal write-offs; every other column
-- is what the V164 body gives. pg_temp.da_v164 is the current body with only that expression put back (raw interest).
-- Today gains a df10: default of 40, a legacy random-id loss pair of 30 (no Ref Payment, charge 30/-30, one repayment)
-- and two shapes that stay income: a loan-close (lc7:) row 15/-15 and a lump-sum (ls2:) row 12/-12.
DO $$
DECLARE definition text:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
BEGIN
 IF (length(definition)-length(replace(definition,'coalesce(gross,0)::money','')))/length('coalesce(gross,0)::money')<>1 THEN
  RAISE EXCEPTION 'R216: the refresh does not write the gross interest once'; END IF;
 definition:=replace(replace(definition,'coalesce(gross,0)::money','interest::money'),
  'FUNCTION public.refresh_daily_analytics_scoped(','FUNCTION pg_temp.da_v164(');
 EXECUTE definition;
END $$;
INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest")
 VALUES ('CI-LISA','DA11-DF','DA11-B',current_date-2,40::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money),
        ('CI-LISA','DA11-LG','DA11-B',current_date-2,100::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money);
UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='DA11-DF';
UPDATE "Loans" SET "Defaulted"=true,"Close Date"=current_date,"Closed By"='synthetic@example.invalid' WHERE "Row ID"='DA11-DF';
INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES
 ('Da11LegacyPairChargeAb','DA11-LG',current_date,30::money,(-30)::money),
 ('lc7:5:DA11-LG:'||current_date::text,'DA11-LG',current_date,15::money,(-15)::money),
 ('ls2:DA11-P:DA11-LG','DA11-LG',current_date,12::money,(-12)::money);
INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES
 ('Da11LegacyPairRepayAbC',current_date,30::money,(-30)::money,'Loan default - outstanding principal recorded as loss; zero cash','DA11-LG','Da11LegacyPairChargeAb','synthetic'),
 ('DA11-R-lc7',current_date,15::money,(-15)::money,'loan close shape','DA11-LG','lc7:5:DA11-LG:'||current_date::text,'synthetic'),
 ('DA11-R-ls2',current_date,12::money,(-12)::money,'lump-sum shape','DA11-LG','ls2:DA11-P:DA11-LG','synthetic');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.check_ok((SELECT count(*)=1 AND sum("Principal Paid"::numeric)=40 AND sum("Interest Paid"::numeric)=-40 FROM "Repayments"
 WHERE "Ref Loans"='DA11-DF' AND starts_with("Row ID",'df10:') AND "Payment Date"=current_date),'R216 fixture: one df10: pair of 40 today');
SELECT pg_temp.check_ok(refresh_daily_analytics(current_date-2,current_date)=3,'R216: three rows refreshed');
CREATE TEMP TABLE r216_gross ON COMMIT DROP AS SELECT * FROM "Daily Analytics";
SELECT pg_temp.check_ok(pg_temp.da_v164(current_date-2,current_date,NULL)=3,'R216: three rows with the V164 expression');
CREATE TEMP TABLE r216_raw ON COMMIT DROP AS SELECT * FROM "Daily Analytics";
-- Today: gross 20-15-12=-7; write-offs 40+30=70; raw -77. Net Profit, Outstanding Principal EOD, Unsettled Profit EOD and
-- the partner columns keep the raw (V164) values; Principal Returned is 10+15+12=37 without the write-offs (R221, V168).
SELECT pg_temp.check_ok(g."Interest Received"=(-7)::money AND r."Interest Received"=(-77)::money
 AND g."Net Profit"=(-77)::money AND g."Net Profit"=g."Interest Received"-g."Business Expenses"-70::money
 AND g."Principal Returned"=37::money AND g."Repayments Count"=5,
 'R216: today gross -7 (lc7:/ls2: shapes stay income, df10: and the legacy pair do not); Net Profit still subtracts 70')
 FROM r216_gross g JOIN r216_raw r USING("Snapshot Date") WHERE "Snapshot Date"=current_date;
SELECT pg_temp.check_ok(NOT EXISTS(
  SELECT 1 FROM r216_gross g JOIN r216_raw r USING("Snapshot Date")
  WHERE (to_jsonb(g)-'Interest Received'-'Generated At') IS DISTINCT FROM (to_jsonb(r)-'Interest Received'-'Generated At')
   OR g."Interest Received"-r."Interest Received" IS DISTINCT FROM CASE WHEN "Snapshot Date"=current_date THEN 70::money ELSE 0::money END)
 AND (SELECT count(*)=3 FROM r216_gross),
 'R216: only Interest Received differs from the V164 expression, by the write-offs of the date (Net Profit, Unsettled Profit EOD, partner columns, Principal Returned, Outstanding Principal EOD unchanged)');
-- R221 (V168): "Principal Returned" is principal without principal write-offs (the same loss_pair flag); every other
-- column is what the V167 body gives. pg_temp.da_v167 is the current body with only that expression put back (raw).
-- Today: 10+40+30+15+12=107 raw, 37 without the df10: default (40) and the legacy pair (30); Outstanding Principal EOD and
-- Available Cash EOD still fall by the write-offs (returned_eod stays raw).
DO $$
DECLARE definition text:=pg_get_functiondef('public.refresh_daily_analytics_scoped(date,date,text[])'::regprocedure);
BEGIN
 IF (length(definition)-length(replace(definition,'coalesce(returned,0)::money','')))/length('coalesce(returned,0)::money')<>1 THEN
  RAISE EXCEPTION 'R221: the refresh does not write the principal without write-offs once'; END IF;
 definition:=replace(replace(definition,'coalesce(returned,0)::money','principal::money'),
  'FUNCTION public.refresh_daily_analytics_scoped(','FUNCTION pg_temp.da_v167(');
 EXECUTE definition;
END $$;
SELECT pg_temp.check_ok(pg_temp.da_v167(current_date-2,current_date,NULL)=3,'R221: three rows with the V167 expression');
CREATE TEMP TABLE r221_raw ON COMMIT DROP AS SELECT * FROM "Daily Analytics";
SELECT pg_temp.check_ok(g."Principal Returned"=37::money AND r."Principal Returned"=107::money
 AND g."Outstanding Principal EOD"=r."Outstanding Principal EOD" AND g."Available Cash EOD"=r."Available Cash EOD"
 AND g."Outstanding Principal EOD"=(SELECT sum("Principal Amount") FROM "Loans" WHERE "Loan Date"<=current_date)-(SELECT sum("Principal Paid") FROM "Repayments" WHERE "Payment Date"<=current_date),
 'R221: today 37 without write-offs (raw 107); Outstanding Principal EOD and Available Cash EOD still net the raw principal')
 FROM r216_gross g JOIN r221_raw r USING("Snapshot Date") WHERE "Snapshot Date"=current_date;
SELECT pg_temp.check_ok(NOT EXISTS(
  SELECT 1 FROM r216_gross g JOIN r221_raw r USING("Snapshot Date")
  WHERE (to_jsonb(g)-'Principal Returned'-'Generated At') IS DISTINCT FROM (to_jsonb(r)-'Principal Returned'-'Generated At')
   OR r."Principal Returned"-g."Principal Returned" IS DISTINCT FROM CASE WHEN "Snapshot Date"=current_date THEN 70::money ELSE 0::money END)
 AND (SELECT count(*)=3 FROM r221_raw),
 'R221: only Principal Returned differs from the V167 expression, by the write-offs of the date');
SELECT 'Analytics refresh regressions passed';
ROLLBACK;
