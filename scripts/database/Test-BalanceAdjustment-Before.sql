\set ON_ERROR_STOP on
-- R252 V177 upgrade route, state at V176 (run by Test-CI's pre-target route; disposable cluster only; synthetic rows, committed).
-- Test-BalanceAdjustment.sql asserts after V177 which of these moved to the new category and that nothing else changed.
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
 IF position('R252 V177' IN pg_get_functiondef('public.pwa_apply_expense_v2(text)'::regprocedure))>0 THEN RAISE EXCEPTION 'The upgrade fixture belongs to a database before V177'; END IF;
END $$;
\ir Test-CashAccountFixtures.sql
CREATE SCHEMA ba_before;
CREATE TABLE ba_before.day AS SELECT (transaction_timestamp() AT TIME ZONE 'Asia/Bangkok')::date AS d;
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('BA-A','A'),('BA-B','B');
INSERT INTO public."Partners"("Row ID","Partner Name","Partner Role","Login Email","Language Preference") VALUES('BA-ACT','Synthetic adjustment actor','A','ba-actor@example.invalid','English');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES
 ('BA-CA','BA-A',(SELECT d FROM ba_before.day)-30,'Contribution',60000::money),('BA-CB','BA-B',(SELECT d FROM ba_before.day)-30,'Contribution',40000::money);
INSERT INTO public."Business Expenses"("Row ID","Expense Date","Expense Category","Amount","Notes","Ref Paid By Cash Account","Ref Paid By Cash Holder")
 SELECT v.id,(SELECT d FROM ba_before.day)-3,v.category,v.amount::money,v.notes,v.account,CASE WHEN v.account IS NOT NULL THEN 'ch:lisa' END FROM (VALUES
  -- moved
  ('BA-M1','Other / อื่น ๆ',-100,'Balance adjustment','CI-LISA'),('BA-M2','Other / อื่น ๆ',371,'Balance adjustment ','CI-LISA'),
  ('BA-M3','Other / อื่น ๆ',-150,'Balance adjustement','CI-LISA'),('BA-M4','Other / อื่น ๆ',50,E' BALANCE  Adjustments\n',NULL),
  -- kept: another note, a longer note, no note, another category
  ('BA-K1','Other / อื่น ๆ',-2000,'Sold a phone','CI-LISA'),('BA-K2','Other / อื่น ๆ',400,'Balance adjustment for the loan closed at 4400','CI-LISA'),
  ('BA-K3','Other / อื่น ๆ',100,NULL,'CI-LISA'),('BA-K4','Transportation / ค่าเดินทาง',70,'Balance adjustment','CI-LISA')) v(id,category,amount,notes,account);
CREATE TABLE ba_before.expenses AS SELECT e."Row ID" AS id,to_jsonb(e) AS j FROM public."Business Expenses" e;
CREATE TABLE ba_before.ledger AS SELECT c."Row ID" AS id,to_jsonb(c) AS j FROM public."Cash Ledger" c;
