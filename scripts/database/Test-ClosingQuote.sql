-- R209 V159 the one closing quote (disposable cluster only; synthetic rows; everything rolls back). loan_closing_quote_v1:
-- rule A equals loan_close_calculation_v83 byte for byte (the fixtures below and every open auto daily-interest loan the
-- database holds); rule B (auto charges off: unpaid charges of any date, a future-dated manual charge included, plus the
-- principal not yet on a charge, no interest); rule C (instalment: the rollover formula with no penalty, an overdue and a
-- mid-schedule loan, auto on and off); rule D (defaulted) refused with its plain amount; v83 and its apply unchanged after
-- V159; the quote's ACL. loan.close through pwa_submit_operation_v2 as the DEV command IAM user on B and C loans: the loan
-- closes with its Selected Charges payment, the repayments reconcile to the charges, the referral rebate (offset and
-- expense paths), replay, a stale plan (plan_changed), a defaulted loan refused, and a failure after the closing charge
-- rolls the whole close back. Setup and checks run as postgres.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database()<>'loan_manager_dev' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Disposable loopback database required'; END IF;
END $$;
\ir Test-CashAccountFixtures.sql
CREATE FUNCTION pg_temp.cq_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
CREATE TEMP TABLE cq_day ON COMMIT DROP AS SELECT (transaction_timestamp() AT TIME ZONE 'Asia/Bangkok')::date AS d;
GRANT SELECT ON cq_day TO PUBLIC;
CREATE FUNCTION pg_temp.cq_t(o int) RETURNS date LANGUAGE sql AS $f$ SELECT d+o FROM cq_day $f$;
CREATE FUNCTION pg_temp.cq_q(loan text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.loan_closing_quote_v1(loan,pg_temp.cq_t(0)) $f$;
-- The keys the quote adds to the Loan Close calculation of rule A.
CREATE FUNCTION pg_temp.cq_bare(q jsonb) RETURNS jsonb LANGUAGE sql AS $f$ SELECT q-'eligible'-'reason'-'rule'-'loanId'-'type'-'closingCharge'-'basis' $f$;
UPDATE public."Cash Accounts" SET "Default Account"=true WHERE "Row ID"='CI-LISA' AND NOT EXISTS(SELECT 1 FROM public."Cash Accounts" WHERE "Ref Cash Holder"='ch:lisa' AND "Default Account" AND "Row ID"<>'CI-LISA');
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('CQ-FUND','A');
INSERT INTO public."Partners"("Row ID","Partner Name","Partner Role","Login Email","Language Preference") VALUES('CQ-ACT','Synthetic closing actor','A','cq-actor@example.invalid','English');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('CQ-CAP','CQ-FUND',pg_temp.cq_t(-400),'Contribution',5000000::money);
INSERT INTO public."Borrowers"("Row ID","Borrower Name","Description") VALUES('CQ-REF','SYNTHETIC CLOSING REFERRER','Ref');
INSERT INTO public."Borrowers"("Row ID","Borrower Name","Description","Ref Referrer") SELECT 'CQ-B'||n,'SYNTHETIC CLOSING '||n,'Closing '||n,CASE WHEN n IN (3,6) THEN 'CQ-REF' END FROM generate_series(1,10) n;

-- Instalment: 10,000 at 500 a day for 25 days (day 1 = fd6: 400/1,100, then 400/100), charged and repaid by day.
CREATE FUNCTION pg_temp.cq_inst(id text,borrower text,start int,charged int,paid int,auto boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE k int; c text; day date; i numeric;
BEGIN
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Transfer Fee","Loan Type","Due Date","Daily Payment Amount","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted","Created By")
  VALUES('CI-LISA',id,borrower,pg_temp.cq_t(start),10000::money,1000::money,'ผ่อนชำระรายวัน',pg_temp.cq_t(start+24),500::money,'ยังไม่ปิดยอด',false,1,false,'cq-actor@example.invalid');
 FOR k IN 1..charged LOOP
  day:=pg_temp.cq_t(start+k-1); c:=CASE WHEN k=1 THEN 'fd6:'||id ELSE 'cg8:'||length(id)||':'||id||':'||day END; i:=CASE WHEN k=1 THEN 1100 ELSE 100 END;
  INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,id,day,400::money,i::money);
  IF k<=paid THEN INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:'||c,id,c,day,400::money,i::money); END IF;
 END LOOP;
 IF auto THEN UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=id; END IF;
END $f$;
-- Daily interest: 10,000 at 300 a day (day 1 0/1,300), daily charges through T+through, repaid through T+paid.
CREATE FUNCTION pg_temp.cq_daily(id text,borrower text,start int,through int,paid int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE day date; c text;
BEGIN
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Transfer Fee","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted","Created By")
  VALUES('CI-LISA',id,borrower,pg_temp.cq_t(start),10000::money,1000::money,'ดอกเบี้ยรายวัน',300::money,'ยังไม่ปิดยอด',false,1,false,'cq-actor@example.invalid');
 FOR day IN SELECT generate_series(pg_temp.cq_t(start),pg_temp.cq_t(through),interval '1 day')::date LOOP
  c:=CASE WHEN day=pg_temp.cq_t(start) THEN 'fd6:'||id ELSE 'cg8:'||length(id)||':'||id||':'||day END;
  INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES(c,id,day,0::money,(CASE WHEN day=pg_temp.cq_t(start) THEN 1300 ELSE 300 END)::money);
  IF day<=pg_temp.cq_t(paid) THEN INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES('rp:'||c,id,c,day,0::money,(CASE WHEN day=pg_temp.cq_t(start) THEN 1300 ELSE 300 END)::money); END IF;
 END LOOP;
 UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=id;
END $f$;
-- Auto charges off, daily interest: a charge 3 days back partly repaid (principal 1,000 of which 400, interest 300 of which
-- 100, late 50 of which 20) and a manual charge 3 days ahead (interest 300, unpaid).
CREATE FUNCTION pg_temp.cq_manual(id text,borrower text,loss boolean) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted","Created By")
  VALUES('CI-LISA',id,borrower,pg_temp.cq_t(-5),10000::money,'ดอกเบี้ยรายวัน',300::money,'ยังไม่ปิดยอด',false,1,false,'cq-actor@example.invalid');
 INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Late Charge Due") VALUES(id||'-C1',id,pg_temp.cq_t(-3),1000::money,300::money,50::money),(id||'-C2',id,pg_temp.cq_t(3),0::money,300::money,0::money);
 INSERT INTO public."Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid","Late Charge Paid") VALUES(id||'-R1',id,id||'-C1',pg_temp.cq_t(-3),400::money,100::money,20::money);
 IF loss THEN INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('df10:'||id,id,pg_temp.cq_t(-1),0::money,999::money); END IF;
END $f$;

SELECT pg_temp.cq_daily('CQ-A1','CQ-B1',-12,-2,-2);    -- A: paid through T-2 (2 days of gap interest)
SELECT pg_temp.cq_daily('CQ-A2','CQ-B2',-12,0,-1);     -- A: today's charge unpaid
SELECT pg_temp.cq_manual('CQ-M3','CQ-B3',false);       -- B: referred by CQ-REF (offset path)
SELECT pg_temp.cq_inst('CQ-I4','CQ-B4',-26,25,23);     -- C: past due, days 24 and 25 unpaid
SELECT pg_temp.cq_inst('CQ-I5','CQ-B5',-17,18,18);     -- C: day 18 of 25 is today, all paid (7 instalments not charged)
SELECT pg_temp.cq_inst('CQ-I6','CQ-B6',-17,18,16,false); -- C: auto charges off, referred by CQ-REF (expense path)
SELECT pg_temp.cq_manual('CQ-M7','CQ-B7',true);        -- D: a loss posted (df10:)
SELECT pg_temp.cq_inst('CQ-I8','CQ-B8',-10,11,11);     -- C: closed by a forced failure, then for real
SELECT pg_temp.cq_manual('CQ-M9','CQ-B9',false);       -- B: a second one (stale plan, replay)
SELECT pg_temp.cq_inst('CQ-I10','CQ-B10',-10,11,0);   -- C: due T+14, charged through today, none paid; then a manual charge at T+3
-- The referrer's open loan, which takes the offset (Test-Rollover.sql RL-REFL).
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Current Daily Interest","Loan Status","Auto Charge Enabled","Interest Payment Interval","Defaulted")
 VALUES('CI-LISA','CQ-REFL','CQ-REF',pg_temp.cq_t(-3),1000::money,'ดอกเบี้ยรายวัน',10::money,'ยังไม่ปิดยอด',false,1,false);
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES('CQ-REFL-today','CQ-REFL',pg_temp.cq_t(0),0::money,10::money);
UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='CQ-REFL';
SET CONSTRAINTS ALL IMMEDIATE;

-- 1. Rule A: the Loan Close calculation byte for byte, for the fixtures and for every open auto daily-interest loan here.
DO $$
DECLARE r record; q jsonb; v jsonb; n integer:=0; refused integer:=0;
BEGIN
 FOR r IN SELECT "Row ID" id FROM public."Loans" WHERE "Loan Status"='ยังไม่ปิดยอด' AND "Loan Type"='ดอกเบี้ยรายวัน' AND coalesce("Auto Charge Enabled",false)
   AND NOT coalesce("Defaulted",false) AND coalesce("Default Loss Amount"::numeric,0)=0 AND "Loan Date"<=pg_temp.cq_t(0)
   AND NOT EXISTS(SELECT 1 FROM public."Charges" c WHERE c."Ref Loans"="Loans"."Row ID" AND starts_with(c."Row ID",'df10:')) ORDER BY 1 LOOP
  q:=pg_temp.cq_q(r.id);
  BEGIN v:=public.loan_close_calculation_v83(r.id,pg_temp.cq_t(0));
  EXCEPTION WHEN OTHERS THEN v:=NULL;
  END;
  IF v IS NULL THEN
   PERFORM pg_temp.cq_assert(q->>'rule'='A' AND (q->>'eligible')::boolean IS FALSE AND q->>'reason' IN ('nothing','reconcile'),'1: a refused Loan Close is an ineligible rule A quote: '||r.id);refused:=refused+1;
  ELSE
   PERFORM pg_temp.cq_assert(pg_temp.cq_bare(q)::text=v::text AND q->>'rule'='A' AND (q->>'eligible')::boolean AND q#>>'{basis,kind}'='accrued' AND q->>'reason' IS NULL,'1: rule A equals v83: '||r.id);n:=n+1;
  END IF;
 END LOOP;
 PERFORM pg_temp.cq_assert(n>=3,'1: rule A compared on '||n||' loans');
END $$;
SELECT pg_temp.cq_assert((pg_temp.cq_q('CQ-A1')->>'amount')='10600','1: A1 principal and two days of gap interest');
SELECT pg_temp.cq_assert(pg_temp.cq_q('CQ-A2')#>>'{closingCharge}' IS NULL AND pg_temp.cq_q('CQ-A2')#>>'{mutation,kind}'='increase','1: A2 raises today''s charge (no closing charge)');

-- 2. Rule B: unpaid charges of any date (the future-dated manual charge included) plus the principal not yet on a charge.
SELECT pg_temp.cq_assert(q->>'rule'='B' AND (q->>'eligible')::boolean AND q->>'amount'='10130' AND q#>>'{basis,kind}'='billed'
 AND q->'closingCharge'=jsonb_build_object('chargeId','lc7:5:CQ-M3:'||pg_temp.cq_t(0),'principal','9000','interest','0')
 AND jsonb_array_length(q->'allocations')=3 AND q->'mutation'='null'::jsonb AND length(q->>'planHash')=64 AND q->>'sourceVersion'=public.pwa_loan_version_v2('CQ-M3')
 AND (SELECT bool_and(x->>'chargeDate' IS NOT NULL) FROM jsonb_array_elements(q->'allocations') x)
 AND (SELECT x->>'interest'='300' FROM jsonb_array_elements(q->'allocations') x WHERE x->>'chargeId'='CQ-M3-C2'),'2: B = 830 + 300 (future dated) + 9,000; no interest on the closing charge')
 FROM (SELECT pg_temp.cq_q('CQ-M3') q) s;
-- The plan hash covers the context without basis and reason; a quote is stable.
SELECT pg_temp.cq_assert(q->>'planHash'=encode(sha256(convert_to((q-'planHash'-'basis'-'reason')::text,'UTF8')),'hex') AND q=pg_temp.cq_q('CQ-M3'),'2: the plan hash')
 FROM (SELECT pg_temp.cq_q('CQ-M3') q) s;

-- 3. Rule C: the rollover formula with no penalty, auto on (equal to the rollover settlement) and off.
SELECT pg_temp.cq_assert(q->>'rule'='C' AND (q->>'eligible')::boolean AND q->>'amount'='1000' AND q->'closingCharge'='null'::jsonb AND q->'basis'='{"kind":"schedule","remaining":0}'::jsonb
 AND q->>'amount'=public.loan_rollover_calculation_v1('CQ-I4',pg_temp.cq_t(0),0)->>'settlement','3: overdue instalment: days 24 and 25 (no schedule left)')
 FROM (SELECT pg_temp.cq_q('CQ-I4') q) s;
SELECT pg_temp.cq_assert(q->>'amount'='3500' AND q->'closingCharge'=jsonb_build_object('chargeId','lc7:5:CQ-I5:'||pg_temp.cq_t(0),'principal','2800','interest','700')
 AND q->'basis'='{"kind":"schedule","remaining":7}'::jsonb AND q->>'amount'=public.loan_rollover_calculation_v1('CQ-I5',pg_temp.cq_t(0),0)->>'settlement','3: mid schedule: 7 x 500 (2,800 principal, 700 interest)')
 FROM (SELECT pg_temp.cq_q('CQ-I5') q) s;
SELECT pg_temp.cq_assert(q->>'rule'='C' AND (q->>'eligible')::boolean AND q->>'amount'='4500' AND q#>>'{basis,remaining}'='7'
 AND public.loan_rollover_calculation_v1('CQ-I6',pg_temp.cq_t(0),0)->>'reason'='auto','3: auto charges off: two unpaid days (1,000) and 7 x 500')
 FROM (SELECT pg_temp.cq_q('CQ-I6') q) s;
-- Chase (R209): a manual charge dated after today (charge.create, a UUID) never moves the schedule: 11 unpaid charges
-- (4,400 principal, 2,100 interest), 5,600 principal not charged, 14 x 500 less it (1,400); then its 100 interest is added.
SELECT pg_temp.cq_assert(q->>'amount'='13500' AND q->'basis'='{"kind":"schedule","remaining":14}'::jsonb
 AND q->'closingCharge'=jsonb_build_object('chargeId','lc7:6:CQ-I10:'||pg_temp.cq_t(0),'principal','5600','interest','1400'),'3: due in 14 days, nothing paid')
 FROM (SELECT pg_temp.cq_q('CQ-I10') q) s;
INSERT INTO public."Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due","Notes") VALUES('0b5c3f0e-2d1a-4c7e-9f3b-6a1d2e4f5a10','CQ-I10',pg_temp.cq_t(3),0::money,100::money,'synthetic manual extra charge');
SELECT pg_temp.cq_assert(q->>'amount'='13600' AND q->'basis'='{"kind":"schedule","remaining":14}'::jsonb
 AND q->'closingCharge'=jsonb_build_object('chargeId','lc7:6:CQ-I10:'||pg_temp.cq_t(0),'principal','5600','interest','1400')
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(q->'allocations') a WHERE a->>'chargeId'='0b5c3f0e-2d1a-4c7e-9f3b-6a1d2e4f5a10' AND a->>'interest'='100' AND a->>'principal'='0'),
 '3: a future-dated manual charge adds its 100 and leaves the 14 remaining instalments')
 FROM (SELECT pg_temp.cq_q('CQ-I10') q) s;

-- 4. Rule D and the other refusals: defaulted (its plain amount, df10: left out), closed, unknown.
SELECT pg_temp.cq_assert(q->>'rule'='D' AND q->>'reason'='defaulted' AND (q->>'eligible')::boolean IS FALSE AND q->>'amount'='10130' AND q->>'planHash' IS NULL,'4: defaulted is not closable')
 FROM (SELECT pg_temp.cq_q('CQ-M7') q) s;
SELECT pg_temp.cq_assert(public.loan_closing_quote_v1('CQ-NONE',pg_temp.cq_t(0)) IS NULL AND public.loan_closing_quote_v1('CQ-A1',pg_temp.cq_t(-20))->>'reason'='date','4: unknown loan, a day before the loan');

-- 5. v83 and its apply after V159 (the V158 bodies), and the quote's access.
SELECT pg_temp.cq_assert((SELECT string_agg(p.oid::regprocedure::text||'='||md5(pg_get_functiondef(p.oid)),',' ORDER BY p.oid::regprocedure::text) FROM pg_proc p WHERE p.oid IN
  ('public.loan_close_calculation_v83(text,date,text)'::regprocedure,'public.loan_close_calculation_v83(text,date)'::regprocedure,'public.apply_loan_close_calculation_v83(text,date,text)'::regprocedure))
 ='apply_loan_close_calculation_v83(text,date,text)=257b8d1c9bae38a0f02aca7d8ae00f91,loan_close_calculation_v83(text,date)=53061552d845710ae5023b86473b105b,loan_close_calculation_v83(text,date,text)=5330373ba805edb32a82f3e75d1fd6a9','5: the Loan Close functions are the V158 bodies');
SELECT pg_temp.cq_assert((SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid='public.loan_closing_quote_v1(text,date)'::regprocedure AND a.grantee<>p.proowner)=ARRAY['mw_app_dev:EXECUTE']
 AND (SELECT NOT prosecdef AND provolatile='s' FROM pg_proc WHERE oid='public.loan_closing_quote_v1(text,date)'::regprocedure),'5: one non-owner grantee, invoker rights, STABLE');

-- 6. loan.close on rules B, C and D as the DEV command IAM user.
CREATE FUNCTION pg_temp.cq_actor() RETURNS text LANGUAGE sql AS $f$ SELECT '{"issuer":"https://cq.invalid","subject":"cq-owner","partnerId":"CQ-ACT","loginEmail":"cq-actor@example.invalid"}' $f$;
CREATE FUNCTION pg_temp.cq_close(request text,loan text,path text,hash text DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
 SELECT '{"contractVersion":2,"requestId":'||to_json(request)::text||',"actor":'||pg_temp.cq_actor()||',"command":{"schemaVersion":1,"operation":"loan.close","targetType":"loan","targetId":'
  ||to_json(loan)::text||',"expectedVersion":'||to_json(public.pwa_loan_version_v2(loan))::text||',"predecessorRequestId":null,"inputs":{"paymentDate":'||to_json(to_char(pg_temp.cq_t(0),'YYYY-MM-DD'))::text
  ||',"cashAccountId":"CI-DAD","paymentMethod":"Cash","notes":null,"expectedAmount":'||coalesce(to_json(pg_temp.cq_q(loan)->>'amount')::text,'null')
  ||',"expectedPlanHash":'||coalesce(to_json(coalesce(hash,pg_temp.cq_q(loan)->>'planHash'))::text,'null')
  ||CASE WHEN path IS NULL THEN '' ELSE ',"rebatePath":'||to_json(path)::text END||'}},"receipt":null}' $f$;
CREATE FUNCTION pg_temp.cq_status(name text) RETURNS text LANGUAGE sql AS $f$ SELECT current_setting('cq.out_'||name)::jsonb#>>'{originalOutcome,status}' $f$;
CREATE FUNCTION pg_temp.cq_code(name text) RETURNS text LANGUAGE sql AS $f$ SELECT current_setting('cq.out_'||name)::jsonb#>>'{originalOutcome,code}' $f$;
-- Closed by its own payment; every charge of the loan paid in full; the repayments carry the whole principal.
CREATE FUNCTION pg_temp.cq_closed(loan text,payment text) RETURNS boolean LANGUAGE sql AS $f$
 SELECT EXISTS(SELECT 1 FROM public."Loans" WHERE "Row ID"=loan AND "Loan Status"='ปิดยอดแล้ว' AND "Ref Closing Payment"=payment)
  AND EXISTS(SELECT 1 FROM public."Payments" WHERE "Row ID"=payment AND "Status"='Posted' AND "Allocation Method"='Selected Charges' AND "Ref Target Loan" IS NULL AND "Ref Target Charge" IS NULL)
  AND NOT EXISTS(SELECT 1 FROM public."Charges" c LEFT JOIN LATERAL(SELECT coalesce(sum(r."Principal Paid"::numeric),0) p,coalesce(sum(r."Interest Paid"::numeric),0) i,coalesce(sum(r."Late Charge Paid"::numeric),0) lt FROM public."Repayments" r WHERE r."Ref Charges"=c."Row ID") paid ON true
   WHERE c."Ref Loans"=loan AND (paid.p<>c."Principal Due"::numeric OR paid.i<>c."Interest Due"::numeric OR paid.lt<>coalesce(c."Late Charge Due"::numeric,0)))
  AND (SELECT sum("Principal Paid"::numeric) FROM public."Repayments" WHERE "Ref Loans"=loan)=(SELECT "Principal Amount"::numeric FROM public."Loans" WHERE "Row ID"=loan) $f$;
GRANT USAGE ON SCHEMA public TO mw_app_dev; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO mw_app_dev; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO mw_app_dev;
REVOKE INSERT,UPDATE,DELETE ON "Cash Ledger",pwa_payment_commands,r005_cash_cutover_sources,r008_cash_account_cutover,pwa_row_changes,pwa_rebate_settlements,pwa_rebate_settlement_allocations FROM mw_app_dev;
REVOKE USAGE,UPDATE ON SEQUENCE pwa_row_changes_seq_seq FROM mw_app_dev;
GRANT EXECUTE ON FUNCTION public.pwa_submit_operation_v2(text) TO mw_app_dev;
-- A failure after the closing charge (a test trigger on this transaction's lc7: charge of CQ-I8 only) must undo the close.
CREATE FUNCTION pg_temp.cq_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'cq synthetic failure after the closing charge'; END$$;
CREATE TRIGGER cq_fail AFTER INSERT ON public."Charges" FOR EACH ROW WHEN (NEW."Ref Loans"='CQ-I8' AND starts_with(NEW."Row ID",'lc7:')) EXECUTE FUNCTION pg_temp.cq_fail();
SELECT set_config('cq.close_m3',pg_temp.cq_close('c0000000-0000-4000-8000-000000000003','CQ-M3','offset'),true),
 set_config('cq.close_i6',pg_temp.cq_close('c0000000-0000-4000-8000-000000000006','CQ-I6','expense'),true),
 set_config('cq.close_i5',pg_temp.cq_close('c0000000-0000-4000-8000-000000000005','CQ-I5',NULL),true),
 set_config('cq.close_i4',pg_temp.cq_close('c0000000-0000-4000-8000-000000000004','CQ-I4',NULL),true),
 set_config('cq.close_m7',pg_temp.cq_close('c0000000-0000-4000-8000-000000000007','CQ-M7',NULL,repeat('0',64)),true),
 set_config('cq.close_m9_stale',pg_temp.cq_close('c0000000-0000-4000-8000-000000000091','CQ-M9',NULL,repeat('a',64)),true),
 set_config('cq.close_i8_fail',pg_temp.cq_close('c0000000-0000-4000-8000-000000000081','CQ-I8',NULL),true),
 set_config('cq.quote_i5',pg_temp.cq_q('CQ-I5')::text,true),set_config('cq.quote_m3',pg_temp.cq_q('CQ-M3')::text,true);
SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$ BEGIN
 PERFORM set_config('cq.out_m3',public.pwa_submit_operation_v2(current_setting('cq.close_m3'))::text,false);
 PERFORM set_config('cq.out_m3_replay',public.pwa_submit_operation_v2(current_setting('cq.close_m3'))::text,false);
 PERFORM set_config('cq.out_i6',public.pwa_submit_operation_v2(current_setting('cq.close_i6'))::text,false);
 PERFORM set_config('cq.out_i5',public.pwa_submit_operation_v2(current_setting('cq.close_i5'))::text,false);
 PERFORM set_config('cq.out_i4',public.pwa_submit_operation_v2(current_setting('cq.close_i4'))::text,false);
 PERFORM set_config('cq.out_m7',public.pwa_submit_operation_v2(current_setting('cq.close_m7'))::text,false);
 PERFORM set_config('cq.out_m9_stale',public.pwa_submit_operation_v2(current_setting('cq.close_m9_stale'))::text,false);
 BEGIN PERFORM set_config('cq.i8_failed','returned '||public.pwa_submit_operation_v2(current_setting('cq.close_i8_fail'))::text,false);
 EXCEPTION WHEN OTHERS THEN PERFORM set_config('cq.i8_failed',SQLERRM,false);
 END;
END $$;
RESET SESSION AUTHORIZATION;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.cq_assert(pg_temp.cq_status(x)='applied',x||' applied: '||current_setting('cq.out_'||x)) FROM unnest(ARRAY['m3','i6','i5','i4']) x;
SELECT pg_temp.cq_assert(pg_temp.cq_closed(l,'pwa:'||r),'6: '||l||' closed by its Selected Charges payment, every charge reconciled') FROM (VALUES
 ('CQ-M3','c0000000-0000-4000-8000-000000000003'),('CQ-I6','c0000000-0000-4000-8000-000000000006'),('CQ-I5','c0000000-0000-4000-8000-000000000005'),('CQ-I4','c0000000-0000-4000-8000-000000000004')) v(l,r);
-- The payment is the quote: amount, ids, the closing charge with C's remaining interest.
SELECT pg_temp.cq_assert((SELECT "Amount Received"::numeric FROM public."Payments" WHERE "Row ID"='pwa:c0000000-0000-4000-8000-000000000005')=3500
 AND (SELECT "Principal Due"::numeric=2800 AND "Interest Due"::numeric=700 AND "Charge Date"=pg_temp.cq_t(0) FROM public."Charges" WHERE "Row ID"=current_setting('cq.quote_i5')::jsonb#>>'{closingCharge,chargeId}')
 AND (SELECT "Selected Charge IDs" FROM public."Payments" WHERE "Row ID"='pwa:c0000000-0000-4000-8000-000000000005')=(SELECT string_agg(x->>'chargeId',' , ' ORDER BY (x->>'chargeId') COLLATE "C") FROM jsonb_array_elements(current_setting('cq.quote_i5')::jsonb->'allocations') x),'6: I5 payment and closing charge');
SELECT pg_temp.cq_assert((SELECT "Amount Received"::numeric FROM public."Payments" WHERE "Row ID"='pwa:c0000000-0000-4000-8000-000000000003')=10130
 AND (SELECT "Principal Due"::numeric=9000 AND "Interest Due"::numeric=0 FROM public."Charges" WHERE "Row ID"='lc7:5:CQ-M3:'||pg_temp.cq_t(0))
 AND (SELECT "Interest Paid"::numeric FROM public."Repayments" WHERE "Ref Charges"='CQ-M3-C2' AND "Ref Payment"='pwa:c0000000-0000-4000-8000-000000000003')=300,'6: M3 pays the future-dated manual charge and the principal');
-- Replay: the stored outcome, one payment.
SELECT pg_temp.cq_assert(pg_temp.cq_status('m3_replay')='applied' AND (SELECT count(*) FROM public.pwa_payment_commands WHERE request_id='c0000000-0000-4000-8000-000000000003')=1
 AND (SELECT count(*) FROM public."Payments" WHERE "Ref Borrower"='CQ-B3')=1,'6: replay');
-- The referral rebate: M3 offset against the referrer's open loan, I6 an expense.
SELECT pg_temp.cq_assert(current_setting('cq.out_m3')::jsonb#>>'{originalOutcome,result,rebate,path}'='offset' OR (SELECT result_json#>>'{rebate,path}' FROM public.pwa_payment_commands WHERE request_id='c0000000-0000-4000-8000-000000000003')='offset','6: M3 rebate path offset');
SELECT pg_temp.cq_assert(e."Ref Offset Payment" IS NOT NULL AND EXISTS(SELECT 1 FROM public."Payments" p WHERE p."Row ID"=e."Ref Offset Payment" AND p."Status"='Posted' AND p."Ref Borrower"='CQ-REF'),'6: M3 rebate offset posted on the referrer')
 FROM public."Business Expenses" e WHERE e."Source Key"='REFERRAL_REBATE:CQ-M3';
SELECT pg_temp.cq_assert(e."Ref Offset Payment" IS NULL AND e."Amount"::numeric>0 AND e."Ref Payee Borrower"='CQ-REF','6: I6 rebate booked as an expense')
 FROM public."Business Expenses" e WHERE e."Source Key"='REFERRAL_REBATE:CQ-I6';
SELECT pg_temp.cq_assert((SELECT count(*) FROM public."Business Expenses" WHERE "Source Key" IN ('REFERRAL_REBATE:CQ-M3','REFERRAL_REBATE:CQ-I6'))=2,'6: both rebates exist');
-- Refusals: a defaulted loan; a stale plan; nothing written.
SELECT pg_temp.cq_assert(pg_temp.cq_status('m7')='rejected' AND pg_temp.cq_code('m7')='record_requires_reconciliation','6: a defaulted loan is refused: '||current_setting('cq.out_m7'));
SELECT pg_temp.cq_assert(pg_temp.cq_status('m9_stale')='rejected' AND pg_temp.cq_code('m9_stale')='plan_changed','6: a stale plan is refused: '||current_setting('cq.out_m9_stale'));
SELECT pg_temp.cq_assert(NOT EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans" IN ('CQ-M7','CQ-M9') AND starts_with("Row ID",'lc7:')) AND NOT EXISTS(SELECT 1 FROM public."Payments" WHERE "Ref Borrower" IN ('CQ-B7','CQ-B9'))
 AND (SELECT bool_and("Loan Status"='ยังไม่ปิดยอด') FROM public."Loans" WHERE "Row ID" IN ('CQ-M7','CQ-M9')),'6: nothing written for the refusals');
-- The forced failure after the closing charge: nothing of the close stays.
SELECT pg_temp.cq_assert(current_setting('cq.i8_failed') LIKE '%cq synthetic failure%' AND NOT EXISTS(SELECT 1 FROM public."Charges" WHERE "Ref Loans"='CQ-I8' AND starts_with("Row ID",'lc7:'))
 AND NOT EXISTS(SELECT 1 FROM public."Payments" WHERE "Ref Borrower"='CQ-B8') AND NOT EXISTS(SELECT 1 FROM public.pwa_payment_commands WHERE request_id='c0000000-0000-4000-8000-000000000081')
 AND (SELECT "Loan Status" FROM public."Loans" WHERE "Row ID"='CQ-I8')='ยังไม่ปิดยอด','6: a failure after the closing charge rolls the close back: '||current_setting('cq.i8_failed'));
DROP TRIGGER cq_fail ON public."Charges";
SELECT set_config('cq.close_i8',pg_temp.cq_close('c0000000-0000-4000-8000-000000000008','CQ-I8',NULL),true);
SET SESSION AUTHORIZATION "mw-credit-app-command-dev@clever-oasis-508610-n7.iam";
DO $$ BEGIN PERFORM set_config('cq.out_i8',public.pwa_submit_operation_v2(current_setting('cq.close_i8'))::text,false); END $$;
RESET SESSION AUTHORIZATION;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.cq_assert(pg_temp.cq_status('i8')='applied' AND pg_temp.cq_closed('CQ-I8','pwa:c0000000-0000-4000-8000-000000000008'),'6: I8 closes once the failure is gone');
-- A closed loan's quote: 'closed'.
SELECT pg_temp.cq_assert(pg_temp.cq_q('CQ-I5')->>'reason'='closed' AND (pg_temp.cq_q('CQ-I5')->>'eligible')::boolean IS FALSE,'6: a closed loan');
ROLLBACK;
