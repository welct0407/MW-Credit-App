-- R242 (owner, 23 December 2026: receipt processing time by stage on the Grafana Agent & Receipts page).
-- monitoring.receipt_stage_times_v1(): SECURITY DEFINER, STABLE, read-only, in V15's pattern. One row per slip that is
-- POSTED and whose job was created in the last 8 Bangkok days (today and the 7 days before), oldest slip first:
--   day: Bangkok day the job was created (as V15); sent_at: when the slip was sent (the group message's event time, else
--     the direct message's), NULL when neither is known; source: 'group' (a group message read by the poll) or 'direct';
--   automatic: the review was posted under OWNER_AUTHORIZED_AUTO_PAYMENT; every other posting needed a person;
--   noticed_seconds: sent -> job created; waiting_seconds: job created -> first reading requested;
--   reading_seconds: first reading requested -> last reading finished (a retry, the Gemini fallback and the second reading
--     count as one stretch); posting_seconds: last reading finished -> payment finished (checks, the review and the
--     payment command; for a slip that needed a person this contains the person's time);
--   acknowledged_seconds: payment finished -> the next message of the same group that the poll recorded as IGNORED (our own
--     accounts write those), within 30 minutes; group slips only.
-- Readings are matched by the audited plan's jobId (written from R242). A slip with no such reading takes the readings without a
-- jobId between its job and its review, which can include another slip's reading when several waited together. Payments
-- are matched by the audited plan's reviewId; a payment confirmed later by a status check ends at that check.
-- Times are cut to whole seconds before subtracting, so the stages add up; a stage is NULL when either end is not known and
-- never negative. Times only: no borrower, amount, account, message or slip text.
-- audit.operations is read by service name only (the created_at limit stays outside that scan, or the planner adds a slow
-- index) and audit.events by operation; neither table is scanned. Grants: EXECUTE to mw_agent_dashboard, which has USAGE on the schema from V15.
-- No table, column, index, trigger or data change. Immutable after application.
SET LOCAL ROLE mw_agent_owner;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='mw_agent_dashboard') THEN
  RAISE EXCEPTION 'V17 requires role mw_agent_dashboard: create it as postgres first (database/setup/bootstrap.sql)';
 END IF;
END $$;

CREATE FUNCTION monitoring.receipt_stage_times_v1()
RETURNS TABLE (day date, sent_at timestamptz, source text, automatic boolean, noticed_seconds integer, waiting_seconds integer,
               reading_seconds integer, posting_seconds integer, acknowledged_seconds integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
 WITH since AS MATERIALIZED (
  SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') - interval '7 days') AT TIME ZONE 'Asia/Bangkok' AS at),
 slips AS MATERIALIZED (
  SELECT r.id AS review_id, j.id AS job_id, j.created_at AS created, r.created_at AS reviewed,
         coalesce(m.event_time, i.event_timestamp) AS sent, m.conversation_id,
         r.detail LIKE 'OWNER_AUTHORIZED_AUTO_PAYMENT%' AS automatic
  FROM since, runtime.receipt_jobs j JOIN runtime.partner_reviews r ON r.job_id = j.id AND r.state = 'POSTED'
  LEFT JOIN runtime.conversation_poll_messages m ON m.message_id = j.message_id
  LEFT JOIN runtime.ingress_messages i ON i.message_id = j.message_id
  WHERE j.created_at >= extract(epoch FROM since.at)),
 operations AS MATERIALIZED (
  SELECT o.operation_id, o.service_name, o.created_at, o.plan->>'jobId' AS job_id, o.plan->>'reviewId' AS review_id
  FROM audit.operations o WHERE o.service_name IN ('receipt_image_extraction', 'receipt_payment')),
 readings AS MATERIALIZED (
  SELECT o.job_id, t.started, t.finished
  FROM since JOIN operations o ON o.created_at >= since.at CROSS JOIN LATERAL (
   SELECT extract(epoch FROM min(e.occurred_at))::double precision AS started,
          extract(epoch FROM max(e.occurred_at) FILTER (WHERE e.event_kind <> 'requested'))::double precision AS finished
   FROM audit.events e WHERE e.operation_id = o.operation_id) t
  WHERE o.service_name = 'receipt_image_extraction'),
 payments AS MATERIALIZED (
  SELECT o.review_id, extract(epoch FROM coalesce(max(t.done), min(t.reconciled)))::double precision AS paid
  FROM since JOIN operations o ON o.created_at >= since.at CROSS JOIN LATERAL (
   SELECT max(e.occurred_at) FILTER (WHERE e.event_kind IN ('provider_accepted', 'result_observed')) AS done,
          min(e.occurred_at) FILTER (WHERE e.event_kind = 'dispatch_reconciled') AS reconciled
   FROM audit.events e WHERE e.operation_id = o.operation_id) t
  WHERE o.service_name = 'receipt_payment' GROUP BY o.review_id),
 replies AS MATERIALIZED (
  SELECT m.conversation_id, m.event_time FROM since, runtime.conversation_poll_messages m
  WHERE m.outcome = 'IGNORED' AND m.event_time >= extract(epoch FROM since.at)),
 times AS (
  SELECT s.*, p.paid, coalesce(own.started, near.started) AS read_from,
         CASE WHEN own.started IS NULL THEN near.finished ELSE own.finished END AS read_to
  FROM slips s LEFT JOIN payments p ON p.review_id = s.review_id
  CROSS JOIN LATERAL (SELECT min(x.started) AS started, max(x.finished) AS finished FROM readings x
                      WHERE x.job_id = s.job_id AND x.finished <= s.reviewed) own
  CROSS JOIN LATERAL (SELECT min(x.started) AS started, max(x.finished) AS finished FROM readings x
                      WHERE x.job_id IS NULL AND x.started >= s.created - 1 AND x.finished <= s.reviewed) near)
 SELECT (to_timestamp(t.created) AT TIME ZONE 'Asia/Bangkok')::date, to_timestamp(t.sent),
        CASE WHEN t.conversation_id IS NULL THEN 'direct' ELSE 'group' END, t.automatic,
        -- CASE, not greatest(): greatest() ignores NULL and would turn an unknown stage into 0.
        (CASE WHEN d.noticed < 0 THEN 0 ELSE d.noticed END)::integer, (CASE WHEN d.waiting < 0 THEN 0 ELSE d.waiting END)::integer,
        (CASE WHEN d.reading < 0 THEN 0 ELSE d.reading END)::integer, (CASE WHEN d.posting < 0 THEN 0 ELSE d.posting END)::integer,
        (SELECT floor(min(a.event_time)) - floor(t.paid) FROM replies a
         WHERE a.conversation_id = t.conversation_id AND a.event_time > t.paid AND a.event_time <= t.paid + 1800)::integer
 FROM times t CROSS JOIN LATERAL (SELECT floor(t.created) - floor(t.sent) AS noticed, floor(t.read_from) - floor(t.created) AS waiting,
                                         floor(t.read_to) - floor(t.read_from) AS reading, floor(t.paid) - floor(t.read_to) AS posting) d
 ORDER BY coalesce(t.sent, t.created), t.job_id
$$;

REVOKE ALL ON FUNCTION monitoring.receipt_stage_times_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION monitoring.receipt_stage_times_v1() TO mw_agent_dashboard;
