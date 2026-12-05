-- R211 (owner decision, 5 December 2026: "Follow Muse's suggestion to grant a bigger scope of access on these two
-- accounts"). The owner's Instagram messaging tool (Meta Muse) reads, with the existing Grafana credential
-- mw-grafana-agent-reader-password (login mw_grafana_reader, a member of mw_agent_dashboard), where each booked slip came
-- from: the review that posted it (partner_reviews: id, job_id, state; the payment note carries 'igr:' and the review id),
-- the slip (receipt_jobs: message_id, sender_id, source with the conversation and sender) and the poll's sender class
-- (conversation_poll_messages: outcome BORROWER, SENDER, FORWARDED, CANDIDATES or UNIDENTIFIED). The owner chose whole
-- tables over the named columns.
-- Grants: mw_agent_dashboard (as V15) gets USAGE on schema runtime and SELECT on those three tables only. Its read-only and
-- 10 s settings in mw_agent are bootstrap.sql's; nothing here can write. No table, column, trigger or data change.
-- Immutable after application. Undo: REVOKE SELECT ON the three tables and USAGE ON SCHEMA runtime FROM mw_agent_dashboard.
SET LOCAL ROLE mw_agent_owner;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='mw_agent_dashboard') THEN
  RAISE EXCEPTION 'V16 requires role mw_agent_dashboard: create it as postgres first (database/setup/bootstrap.sql)';
 END IF;
END $$;

GRANT USAGE ON SCHEMA runtime TO mw_agent_dashboard;
GRANT SELECT ON runtime.partner_reviews, runtime.receipt_jobs, runtime.conversation_poll_messages TO mw_agent_dashboard;
