\set ON_ERROR_STOP on
-- R221 V168 upgrade route at the head (after Test-PrincipalReturned-Before.sql at V167): V168 restated "Principal Returned"
-- to principal without write-offs on the write-off dates only. Every other column of every snapshot row (Generated At,
-- Interest Received, Outstanding Principal EOD and Available Cash EOD included) is as the V167 refresh stored it;
-- current_date-3 falls by the legacy pair (50 -> 20) and current_date by the df10: default (40 -> 0); the lc7: date and
-- the other dates keep their value; a fresh refresh reproduces the restated rows, also through the jobs owner's
-- pwa_job_run_v1; the column comment is set. Rolled back; the fixture schema is dropped.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Bangkok';
CREATE FUNCTION pg_temp.pr_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; END $$;
SELECT pg_temp.pr_assert((SELECT max(version::int) FROM public.flyway_schema_history WHERE success)>=168
 AND (SELECT count(*) FROM r221_fixture.before)=(SELECT count(*) FROM "Daily Analytics") AND (SELECT count(*) FROM "Daily Analytics")=6,'fixture: six snapshot dates, V168 applied');
SELECT pg_temp.pr_assert(NOT EXISTS(SELECT 1 FROM r221_fixture.before b FULL JOIN "Daily Analytics" a USING("Snapshot Date")
  WHERE (to_jsonb(a)-'Principal Returned') IS DISTINCT FROM (to_jsonb(b)-'Principal Returned')),
 'every column but Principal Returned unchanged on every row, Generated At included');
SELECT pg_temp.pr_assert((SELECT array_agg(a."Principal Returned"::numeric-b."Principal Returned"::numeric ORDER BY "Snapshot Date")
  FROM "Daily Analytics" a JOIN r221_fixture.before b USING("Snapshot Date"))=ARRAY[0,0,-30,0,0,-40]::numeric[],
 'restated by the write-off of the date only: -30 (legacy pair) and -40 (df10:); lc7: and other dates unchanged');
SELECT pg_temp.pr_assert((SELECT array_agg("Principal Returned"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)
  =ARRAY[20,15,0,0]::numeric[],'principal without write-offs: 20, the lc7: row stays returned (15), 0, 0');
SELECT pg_temp.pr_assert((SELECT array_agg("Outstanding Principal EOD"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics")=ARRAY[1040,1040,990,975,975,935]::numeric[]
  AND NOT EXISTS(SELECT 1 FROM "Daily Analytics" WHERE "Available Cash EOD"::numeric<>10000-"Outstanding Principal EOD"::numeric)
  AND (SELECT array_agg("Interest Received"::numeric ORDER BY "Snapshot Date") FROM "Daily Analytics" WHERE "Snapshot Date">=current_date-3)=ARRAY[70,-15,0,0]::numeric[],
 'Outstanding Principal EOD and Available Cash EOD still fall by the write-offs; Interest Received is V165''s gross');
CREATE TEMP TABLE pr_restated ON COMMIT DROP AS SELECT * FROM "Daily Analytics";
SELECT refresh_daily_analytics(current_date-5,current_date);
SELECT pg_temp.pr_assert(NOT EXISTS(SELECT 1 FROM pr_restated r FULL JOIN "Daily Analytics" a USING("Snapshot Date")
  WHERE (to_jsonb(a)-'Generated At') IS DISTINCT FROM (to_jsonb(r)-'Generated At')),'a fresh refresh reproduces the restated rows');
-- The scheduled path: pwa_job_run_v1 ('recent-analytics', yesterday and today) as the jobs owner, through a synthetic
-- jobs login, with the reviewed R053 dependencies (V165's Test-AccessMatrix probe set: table SELECT on the refresh's other
-- sources, column SELECT on "Repayments" from V133 and V165, INSERT and UPDATE on the snapshot tables) and the job journal.
UPDATE "Daily Analytics" SET "Principal Returned"=999::money WHERE "Snapshot Date">=current_date-1;
CREATE ROLE ci_r221_jobs_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mw_jobs_dev TO ci_r221_jobs_login WITH INHERIT TRUE, SET FALSE;
GRANT SELECT ("Ref Loans","Ref Charges","Principal Paid","Interest Paid","Payment Date") ON public."Repayments" TO mw_jobs_owner_dev;
GRANT SELECT ON public."Borrowers",public."Loans",public."Charges",public."Cash Pool Contributions",public."Partners",public."Business Expenses",
 public."Settlements",public."Cash Ledger",public."Cash Accounts",public.r008_cash_account_cutover,public.olap_repayments_analytics,
 public."Daily Analytics",public."Cash Account Daily Analytics" TO mw_jobs_owner_dev;
GRANT INSERT,UPDATE ON public."Daily Analytics",public."Cash Account Daily Analytics" TO mw_jobs_owner_dev;
GRANT SELECT,INSERT,UPDATE ON public.pwa_job_runs TO mw_jobs_owner_dev;
SELECT pg_temp.pr_assert(NOT has_table_privilege('mw_jobs_owner_dev','public."Repayments"','SELECT'),'the jobs owner reads "Repayments" by column only');
SET SESSION AUTHORIZATION ci_r221_jobs_login;
CREATE TEMP TABLE pr_job ON COMMIT DROP AS SELECT public.pwa_job_run_v1('recent-analytics',(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date,
 'hour:'||to_char(clock_timestamp() AT TIME ZONE 'Asia/Bangkok','HH24')) AS result;
RESET SESSION AUTHORIZATION;
SELECT pg_temp.pr_assert((SELECT result->>'state'='completed' AND (result->>'replayed')::boolean=false AND (result->>'resultCount')::int=2 FROM pr_job),
 'the jobs owner run completes and refreshes yesterday and today');
SELECT pg_temp.pr_assert(NOT EXISTS(SELECT 1 FROM pr_restated r FULL JOIN "Daily Analytics" a USING("Snapshot Date")
  WHERE (to_jsonb(a)-'Generated At') IS DISTINCT FROM (to_jsonb(r)-'Generated At')),'the jobs owner refresh writes the restated rows (today 0, not 40)');
SELECT pg_temp.pr_assert(col_description('public."Daily Analytics"'::regclass,(SELECT attnum FROM pg_attribute WHERE attrelid='public."Daily Analytics"'::regclass AND attname='Principal Returned'))
  LIKE 'Principal repaid on the date, excluding principal write-offs%R221 (V168).','the column comment');
SELECT 'Principal returned upgrade route passed' AS result;
ROLLBACK;
DROP SCHEMA r221_fixture CASCADE;
