-- R252 V177 upgrade from V176 (run by Test-CI's pre-target route after Test-BalanceAdjustment-Before.sql; disposable cluster only;
-- synthetic rows; everything here rolls back): past "Balance adjustment" expenses moved, only their category changed, and the
-- governed command accepts the new category for a create and an edit and still refuses an unknown one.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
 IF to_regclass('ba_before.expenses') IS NULL THEN RAISE EXCEPTION 'Run Test-BalanceAdjustment-Before.sql at V176 first (the pre-target route)'; END IF;
END $$;
CREATE FUNCTION pg_temp.ba_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
SELECT pg_temp.ba_assert((SELECT string_agg("Row ID",',' ORDER BY "Row ID" COLLATE "C") FROM public."Business Expenses" WHERE "Expense Category"='Balance Adjustment / ปรับยอดคงเหลือ')='BA-M1,BA-M2,BA-M3,BA-M4','exactly the four adjustment notes moved');
SELECT pg_temp.ba_assert(NOT EXISTS(SELECT 1 FROM ba_before.expenses b FULL JOIN public."Business Expenses" e ON e."Row ID"=b.id
  WHERE b.id IS NULL OR e."Row ID" IS NULL OR to_jsonb(e)-'Expense Category' IS DISTINCT FROM b.j-'Expense Category' OR (b.id LIKE 'BA-K%' AND to_jsonb(e) IS DISTINCT FROM b.j)),'no other column and no other expense changed');
SELECT pg_temp.ba_assert((SELECT count(*)>0 FROM ba_before.ledger) AND NOT EXISTS(SELECT 1 FROM ba_before.ledger b FULL JOIN public."Cash Ledger" c ON c."Row ID"=b.id WHERE to_jsonb(c) IS DISTINCT FROM b.j),'the Cash Ledger is unchanged');

-- The command, as the command user (grants emulated as in Test-BusinessExpenses.sql, rolled back).
GRANT USAGE ON SCHEMA public TO mw_app_dev; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO mw_app_dev; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO mw_app_dev;
REVOKE INSERT,UPDATE,DELETE ON "Cash Ledger",pwa_payment_commands,r005_cash_cutover_sources,r008_cash_account_cutover,pwa_row_changes,pwa_rebate_settlements,pwa_rebate_settlement_allocations FROM mw_app_dev;
REVOKE USAGE,UPDATE ON SEQUENCE pwa_row_changes_seq_seq FROM mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_submit_operation_v2(text) TO mw_app_dev;
CREATE FUNCTION pg_temp.ba_cmd(request text,op text,target text,category text,amount text) RETURNS text LANGUAGE sql AS $f$
 SELECT '{"contractVersion":2,"requestId":'||to_json(request)::text||',"actor":{"issuer":"https://ba.invalid","subject":"ba-owner","partnerId":"BA-ACT","loginEmail":"ba-actor@example.invalid"},'
  ||'"command":{"schemaVersion":1,"operation":'||to_json(op)::text||',"targetType":"expense","targetId":'||to_json(target)::text
  ||',"expectedVersion":'||CASE WHEN op='expense.create' THEN 'null' ELSE to_json(public.pwa_expense_version_v2(target))::text END
  ||',"predecessorRequestId":null,"inputs":{"expenseDate":'||to_json(to_char((SELECT d FROM ba_before.day)-1,'YYYY-MM-DD'))::text||',"category":'||to_json(category)::text||',"amount":'||to_json(amount)::text
  ||',"payeeName":null,"relatedBorrowerId":null,"relatedLoanId":null,"notes":"Synthetic","paidByAccountId":"CI-LISA"}},"receipt":null}' $f$;
CREATE TEMP TABLE ba_in(name text PRIMARY KEY,canonical text) ON COMMIT DROP; CREATE TEMP TABLE ba_out(name text PRIMARY KEY,outcome jsonb) ON COMMIT DROP; GRANT SELECT ON ba_in TO PUBLIC; GRANT INSERT,SELECT ON ba_out TO PUBLIC;
INSERT INTO ba_in VALUES
 ('1_create',pg_temp.ba_cmd('b1770000-0000-4000-8000-000000000001','expense.create','c1770000-0000-4000-8000-000000000001','Balance Adjustment / ปรับยอดคงเหลือ','-25')),
 ('2_edit',pg_temp.ba_cmd('b1770000-0000-4000-8000-000000000002','expense.update','BA-K1','Balance Adjustment / ปรับยอดคงเหลือ','-2000')),
 ('3_unknown',pg_temp.ba_cmd('b1770000-0000-4000-8000-000000000003','expense.create','c1770000-0000-4000-8000-000000000003','Balance Adjustment','-25'));
SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$ DECLARE k record; BEGIN FOR k IN SELECT * FROM ba_in ORDER BY name LOOP INSERT INTO ba_out VALUES(k.name,public.pwa_submit_operation_v2(k.canonical)); END LOOP; END $$;
RESET SESSION AUTHORIZATION;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.ba_assert((SELECT string_agg(outcome#>>'{originalOutcome,status}',',' ORDER BY name) FROM ba_out)='applied,applied,rejected','create and edit applied, an unknown category refused: '||(SELECT jsonb_agg(to_jsonb(o) ORDER BY o.name)::text FROM ba_out o));
SELECT pg_temp.ba_assert((SELECT count(*)=2 FROM public."Business Expenses" WHERE "Row ID" IN ('c1770000-0000-4000-8000-000000000001','BA-K1') AND "Expense Category"='Balance Adjustment / ปรับยอดคงเหลือ'),'both commands stored the category');
ROLLBACK;
