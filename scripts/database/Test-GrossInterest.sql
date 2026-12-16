\set ON_ERROR_STOP on
-- R216 V165 upgrade route at the head (after Test-GrossInterest-Before.sql at V164): V165 restated "Interest Received" to
-- gross on the write-off dates only. Every other column of every snapshot row (Generated At included) is as the V164
-- refresh stored it; current_date-3 rises by the legacy pair (40 -> 70) and current_date by the df10: default (-40 -> 0);
-- the lc7: date and the other dates keep their value; "Interest Received" - "Business Expenses" - write-offs = "Net Profit";
-- a fresh refresh reproduces the restated rows; the column comment is set. Rolled back; the fixture schema is dropped.
-- R221 (V168, later in the chain to the head) also restated "Principal Returned" on the same write-off dates (30 -> 0 and
-- 40 -> 0): it is exempt from the unchanged-columns check and asserted to equal the non-write-off principal of each date.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Bangkok';
CREATE FUNCTION pg_temp.gi_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
SELECT pg_temp.gi_assert((SELECT max(version::int) FROM public.flyway_schema_history WHERE success)>=165
 AND (SELECT count(*) FROM r216_fixture.before)=(SELECT count(*) FROM "Daily Analytics") AND (SELECT count(*) FROM "Daily Analytics")=6,'fixture: six snapshot dates, V165 applied');
SELECT pg_temp.gi_assert(NOT EXISTS(SELECT 1 FROM r216_fixture.before b FULL JOIN "Daily Analytics" a USING("Snapshot Date")
  WHERE (to_jsonb(a)-'Interest Received'-'Principal Returned') IS DISTINCT FROM (to_jsonb(b)-'Interest Received'-'Principal Returned')),
 'every column but Interest Received (and V168''s Principal Returned) unchanged on every row, Generated At included');
SELECT pg_temp.gi_assert((SELECT array_agg(a."Principal Returned"::numeric-b."Principal Returned"::numeric ORDER BY "Snapshot Date")
  FROM "Daily Analytics" a JOIN r216_fixture.before b USING("Snapshot Date"))=ARRAY[0,0,-30,0,0,-40]::numeric[]
 AND (SELECT array_agg("Principal Returned"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)=ARRAY[0,15,0,0]::numeric[]
 AND NOT EXISTS(SELECT 1 FROM "Daily Analytics" a WHERE a."Principal Returned"::numeric IS DISTINCT FROM
  (SELECT coalesce(sum(r."Principal Paid"::numeric),0) FROM "Repayments" r LEFT JOIN "Charges" c ON c."Row ID"=r."Ref Charges"
   WHERE r."Payment Date"=a."Snapshot Date" AND NOT public.is_principal_writeoff(r."Row ID",r."Ref Payment",r."Principal Paid"::numeric,r."Interest Paid"::numeric,
    r."Ref Charges",c."Principal Due"::numeric,c."Interest Due"::numeric,(SELECT count(*) FROM "Repayments" n WHERE n."Ref Charges"=c."Row ID")))),
 'V168: Principal Returned is the non-write-off principal of each date (legacy pair 30 and df10: 40 removed, lc7: 15 kept)');
SELECT pg_temp.gi_assert((SELECT array_agg(a."Interest Received"::numeric-b."Interest Received"::numeric ORDER BY "Snapshot Date")
  FROM "Daily Analytics" a JOIN r216_fixture.before b USING("Snapshot Date"))=ARRAY[0,0,30,0,0,40]::numeric[],
 'restated by the write-off of the date only: +30 (legacy pair) and +40 (df10:); lc7: and other dates unchanged');
SELECT pg_temp.gi_assert((SELECT array_agg("Interest Received"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)
  =ARRAY[70,-15,0,0]::numeric[],'gross values: 70, the lc7: row stays income (-15), 0, 0');
SELECT pg_temp.gi_assert(NOT EXISTS(SELECT 1 FROM "Daily Analytics" a WHERE a."Interest Received"-a."Business Expenses"
  -CASE a."Snapshot Date" WHEN current_date-3 THEN 30::money WHEN current_date THEN 40::money ELSE 0::money END<>a."Net Profit"),
 'Interest Received - Business Expenses - write-offs = Net Profit on every date');
CREATE TEMP TABLE gi_restated ON COMMIT DROP AS SELECT * FROM "Daily Analytics";
SELECT refresh_daily_analytics(current_date-5,current_date);
SELECT pg_temp.gi_assert(NOT EXISTS(SELECT 1 FROM gi_restated r FULL JOIN "Daily Analytics" a USING("Snapshot Date")
  WHERE (to_jsonb(a)-'Generated At') IS DISTINCT FROM (to_jsonb(r)-'Generated At')),'a fresh refresh reproduces the restated rows');
SELECT pg_temp.gi_assert(col_description('public."Daily Analytics"'::regclass,(SELECT attnum FROM pg_attribute WHERE attrelid='public."Daily Analytics"'::regclass AND attname='Interest Received'))
  LIKE 'Gross interest plus late charges paid on the date, excluding principal write-offs%R216 (V165).','the column comment');
SELECT 'Gross interest upgrade route passed' AS result;
ROLLBACK;
DROP SCHEMA r216_fixture CASCADE;
