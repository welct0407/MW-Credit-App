\set ON_ERROR_STOP on
-- V157 (R198): pwa_payment_versions_v1(text[]) returns, for every payment, the version pwa_payment_version_v2 returns (the
-- batch read of the offline dataset), and the two journal indexes exist as the readers need them. Synthetic borrowers,
-- loans, charges and lump-sum payments posted by the trigger; a payment whose borrower has several loans and repayments,
-- and payments of two borrowers in one call. Unknown, NULL and repeated ids. Rolled back.
BEGIN;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.check_versions(ok boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Payment versions assertion: %',msg; END IF; END $$;
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES ('PV-P','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES ('PV-C','PV-P',current_date,'Contribution',1000000::money);
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES ('PV-B1','Versions one'),('PV-B2','Versions two'),('PV-B3','Versions none');
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled")
 VALUES ('CI-LISA','PV-L1','PV-B1',current_date-30,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false),('CI-LISA','PV-L1B','PV-B1',current_date-20,500::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false),
        ('CI-LISA','PV-L2','PV-B2',current_date-30,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false);
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due")
 SELECT 'PV-CH-'||l||'-'||lpad(n::text,2,'0'),'PV-'||l,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date-n,3::money,1::money FROM generate_series(1,6) n,(VALUES('L1'),('L1B'),('L2')) x(l);
-- Lump-sum payments, each posted by the trigger against the borrower's oldest charges (4 a charge).
-- One statement a payment: a borrower may have only one receipt in processing at a time.
DO $$ DECLARE b text; n integer; BEGIN
 FOREACH b IN ARRAY ARRAY['B1','B2'] LOOP FOR n IN 1..4 LOOP
  INSERT INTO public."Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method")
   VALUES ('CI-DAD','PV-PAY-'||b||'-'||n,'Processing','PV-'||b,4::money,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date,'Lump Sum');
 END LOOP; END LOOP;
END $$;
SELECT pg_temp.check_versions((SELECT count(*) FROM public."Payments" WHERE "Row ID" LIKE 'PV-PAY-%' AND "Status"='Posted')=8,'the eight fixture payments are posted');
-- Equality for every payment of the database (other suites may have left committed payments: they count too).
SELECT pg_temp.check_versions((SELECT count(*) FROM public.pwa_payment_versions_v1(ARRAY(SELECT "Row ID" FROM public."Payments")))=(SELECT count(*) FROM public."Payments"),'one row per payment');
SELECT pg_temp.check_versions(NOT EXISTS(SELECT 1 FROM public.pwa_payment_versions_v1(ARRAY(SELECT "Row ID" FROM public."Payments")) v
 WHERE v.version IS NULL OR v.version !~ '^[a-f0-9]{64}$' OR v.version IS DISTINCT FROM public.pwa_payment_version_v2(v.id)),'every batch version equals pwa_payment_version_v2');
SELECT pg_temp.check_versions((SELECT count(DISTINCT version) FROM public.pwa_payment_versions_v1(ARRAY(SELECT "Row ID" FROM public."Payments" WHERE "Row ID" LIKE 'PV-PAY-%')))=8,'eight different versions');
-- One payment alone, and the same payment in a batch with another borrower's: the same version either way.
SELECT pg_temp.check_versions((SELECT version FROM public.pwa_payment_versions_v1(ARRAY['PV-PAY-B1-1']))=public.pwa_payment_version_v2('PV-PAY-B1-1')
 AND (SELECT version FROM public.pwa_payment_versions_v1(ARRAY['PV-PAY-B2-3','PV-PAY-B1-1']) WHERE id='PV-PAY-B1-1')=public.pwa_payment_version_v2('PV-PAY-B1-1'),'alone and in a batch');
-- Unknown, NULL and repeated ids; an empty and a NULL array.
SELECT pg_temp.check_versions((SELECT array_agg(id ORDER BY id) FROM public.pwa_payment_versions_v1(ARRAY['PV-PAY-B1-2','PV-PAY-B1-2',NULL,'PV-NO-SUCH-PAYMENT','PV-PAY-B1-2']))=ARRAY['PV-PAY-B1-2'],'a repeated id gives one row; NULL and unknown ids give none');
SELECT pg_temp.check_versions((SELECT count(*) FROM public.pwa_payment_versions_v1('{}'::text[]))=0 AND (SELECT count(*) FROM public.pwa_payment_versions_v1(NULL))=0,'an empty or NULL array gives no row');
-- A change to the borrower's rows changes the version in both functions alike (the aggregates are read, not cached).
UPDATE public."Charges" SET "Notes"='versions' WHERE "Row ID"='PV-CH-L1B-06';
SELECT pg_temp.check_versions(NOT EXISTS(SELECT 1 FROM public.pwa_payment_versions_v1(ARRAY(SELECT "Row ID" FROM public."Payments" WHERE "Row ID" LIKE 'PV-PAY-%')) v WHERE v.version IS DISTINCT FROM public.pwa_payment_version_v2(v.id)),'equal again after a charge of the borrower changed');
-- Catalog: a stable invoker-rights SQL function with a pinned search_path; the two journal indexes, valid and not unique.
SELECT pg_temp.check_versions((SELECT NOT p.prosecdef AND p.provolatile='s' AND p.proretset AND p.proconfig=ARRAY['search_path=pg_catalog, public'] FROM pg_proc p WHERE p.oid='public.pwa_payment_versions_v1(text[])'::regprocedure),'function properties');
SELECT pg_temp.check_versions((SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE i.indrelid='public.pwa_payment_commands'::regclass
 AND c.relname IN ('pwa_operation_payment_v1','pwa_operation_rebate_offset_receipt_v1') AND i.indisvalid AND NOT i.indisunique)=2,'the two V157 indexes');
ROLLBACK;
\echo Payment versions batch checks passed
