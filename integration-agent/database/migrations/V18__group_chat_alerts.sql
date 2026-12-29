-- Group alerts (owner approval of the design, code and this one small table, 29 December 2026). The group-chat-summary
-- service decides in its existing model call whether an Instagram group holds something new the owner should know, and
-- writes one short alert here. The owner's messaging tool (Meta Muse) only reads the rows and delivers them.
--  id                 increasing; the reader keeps "delivered up to id". One writer at a time (the service's lock), so ids
--                     become visible in order; a number can be missing (a refused duplicate uses one)
--  alert_key          digest of the group and the newest message the alert covers: a retried run cannot store it twice
--  conversation_key   the hashed group key the summary already uses, never the Instagram id
--  created_at         when the alert was stored; last_message_at: the time of the newest message it covers
--  borrowers          JSON array of display names (an Instagram username when the group has no known borrower)
--  category, alert, need, need_text   what happened in one line of our own words and what is needed from the owner
-- No chat text. Times are epoch seconds (double precision), as in the neighbouring tables (V2, V12).
-- Retention: 14 days, by runtime.purge_group_chat_alerts(), which the service calls after a run that did work. The worker
-- has no DELETE: the function's cutoff is fixed here, so nothing newer can be removed through it.
-- Grants: the worker reads and inserts (never updates); the auditor reads; mw_agent_dashboard (the login mw_grafana_reader
-- that Muse already uses since V16) reads every column but alert_key. No other table, grant or data changes.
-- Immutable after application. Undo: DROP FUNCTION runtime.purge_group_chat_alerts(); DROP TABLE runtime.group_chat_alerts.
SET LOCAL ROLE mw_agent_owner;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='mw_agent_dashboard') THEN
  RAISE EXCEPTION 'V18 requires role mw_agent_dashboard: create it as postgres first (database/setup/bootstrap.sql)';
 END IF;
END $$;

CREATE TABLE runtime.group_chat_alerts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 alert_key text NOT NULL UNIQUE CHECK (alert_key ~ '^[0-9a-f]{64}$'),
 conversation_key text NOT NULL CHECK (conversation_key ~ '^[0-9a-f]{32}$'),
 created_at double precision NOT NULL,
 last_message_at double precision NOT NULL,
 borrowers text NOT NULL CHECK (octet_length(borrowers) <= 4096 AND left(borrowers, 1) = '[' AND jsonb_typeof(borrowers::jsonb) = 'array'),
 category text NOT NULL CHECK (category IN ('question', 'borrower_request', 'dispute', 'urgent', 'promise', 'arrangement', 'chase')),
 alert text NOT NULL CHECK (btrim(alert) <> '' AND char_length(alert) <= 400 AND alert !~ '[\r\n]'),
 need text NOT NULL CHECK (need IN ('decision', 'action', 'awareness')),
 need_text text NOT NULL CHECK (btrim(need_text) <> '' AND char_length(need_text) <= 250 AND need_text !~ '[\r\n]')
);

GRANT SELECT,INSERT ON runtime.group_chat_alerts TO mw_agent_worker;
GRANT SELECT ON runtime.group_chat_alerts TO mw_agent_auditor;
GRANT SELECT (id, conversation_key, created_at, last_message_at, borrowers, category, alert, need, need_text)
 ON runtime.group_chat_alerts TO mw_agent_dashboard;

CREATE FUNCTION runtime.purge_group_chat_alerts() RETURNS bigint
 LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 WITH gone AS (
  DELETE FROM runtime.group_chat_alerts WHERE created_at < extract(epoch FROM now() - interval '14 days') RETURNING 1)
 SELECT count(*) FROM gone
$$;
REVOKE ALL ON FUNCTION runtime.purge_group_chat_alerts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION runtime.purge_group_chat_alerts() TO mw_agent_worker;
