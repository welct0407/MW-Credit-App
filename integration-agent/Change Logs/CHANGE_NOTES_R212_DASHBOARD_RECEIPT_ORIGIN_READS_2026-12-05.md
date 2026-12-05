# Change notes — R212 agent V16 slip origin reads for the dashboard role, 5 December 2026

## Purpose
Agent part of R212: the owner's Instagram messaging tool reads where each booked slip came from through the existing Grafana login. Owner decision of 5 December 2026, "Follow Muse's suggestion to grant a bigger scope of access on these two accounts", then "Push all the way to prod". The full record is the [R212 change note](../../Change%20Logs/CHANGE_NOTES_R212_MESSAGING_TOOL_READS_2026-12-05.md).

## Changes
- New: `database/migrations/V16__dashboard_receipt_origin_reads.sql`. `mw_agent_dashboard` gets `USAGE` on schema `runtime` and `SELECT` on `runtime.partner_reviews`, `runtime.receipt_jobs` and `runtime.conversation_poll_messages`. No table, column, trigger, data, service, unit, switch or catalogue change; the runtime code is unchanged.
- Tests: `tests/test_state_migration_postgres.py` (V16 check; the V15 check's closed-table list) and `tests/test_audit_retention_postgres.py` (pinned lists end at V16).
- Records: [PostgreSQL operations](../docs/POSTGRESQL_OPERATIONS.md#slip-origin-reads-for-the-dashboard-role-agent-v16-r212).

## Checks
| Command | Result |
| --- | --- |
| `tests.test_state_migration_postgres`, `tests.test_audit_retention_postgres` on a disposable PostgreSQL 18.6 | 28 run, OK, 2 skipped |
| Agent unit tests | 1259 run; 1 error (`test_receipt_qr`, `zxingcpp` not installed in this session; unrelated) |

## Not run
The lab-manifest suites; the pull request's agent CI runs them.

## Recovery
`REVOKE SELECT ON runtime.partner_reviews, runtime.receipt_jobs, runtime.conversation_poll_messages FROM mw_agent_dashboard; REVOKE USAGE ON SCHEMA runtime FROM mw_agent_dashboard` as `mw_agent_owner`. Applying V16 takes the usual verified `mw_agent` backup first.

## Open questions
None.

## Remaining work
PROD application through `agent-state-admin.py migrate` and its record.
