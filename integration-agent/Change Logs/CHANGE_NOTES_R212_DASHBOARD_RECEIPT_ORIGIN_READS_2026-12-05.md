# Change notes — R212 agent V16 slip origin reads for the dashboard role, 5 December 2026

## Purpose
Agent part of R212: the owner's Instagram messaging tool reads where each booked slip came from through the existing Grafana login. Owner decision of 5 December 2026, "Follow Muse's suggestion to grant a bigger scope of access on these two accounts", then "Push all the way to prod". The full record is the [R212 change note](../../Change%20Logs/CHANGE_NOTES_R212_MESSAGING_TOOL_READS_2026-12-05.md).

## Changes
- New: `database/migrations/V16__dashboard_receipt_origin_reads.sql`. `mw_agent_dashboard` gets `USAGE` on schema `runtime` and `SELECT` on `runtime.partner_reviews`, `runtime.receipt_jobs` and `runtime.conversation_poll_messages`. No table, column, trigger, data, service, unit, switch or catalogue change; the runtime code is unchanged.
- Tests: `tests/test_state_migration_postgres.py` (V16 check; the V15 check's closed-table list) and `tests/test_audit_retention_postgres.py` (pinned lists end at V16).
- Owner decision of 6 December 2026 (records only, no agent change): the owner's external messaging tool (Meta Muse), outside this runtime, sends group messages to borrowers (payment acknowledgments after an agent booking from a group slip, and a daily amount message), only to borrowers whose `"Borrowers"."AI Messages Enabled"` is true and who have an `"IG Group URL"` or `"IG Group Invite Link"`. Owner's words: "Use AI Messages switch as eligible borrowers" and "Send to group where borrower flag is on as per question 1". [AGENTS.md](../AGENTS.md#safety-and-authority) is reworded: the agent's own group sends stay untested and unauthorized, and the browser-automation prohibition is unchanged.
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
None for the agent part. Muse rechecks its queries (business record). Owner-accepted in PROD on 6 December 2026 ("Accept all", R195 to R207, R210, R211 and R212; recorded in the R212 closure pull request).

## PROD application record (Forge, 5 December 2026 UTC)
Authority: owner, 5 December 2026, "Push all the way to prod" (relayed by the orchestrator). Target verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, database `mw_agent`. There is no DEV agent database, so there is no DEV step.
- Before: `deployment.schema_history` at V15; `mw_agent_dashboard` read no runtime table.
- Backup: `scripts/backup-agent-database.py` through the IAP tunnel (snapshot-consistent dump, writers not paused), `mw_agent-before-r212-v16.dump` sha256 `5704244fdce6d17c847472e786bb3f2b47cee1cc0f9eb6cbb1bfba84ecfe4fd4`, restored into a disposable PG18 lab with 28 table fingerprints equal (339,709 rows); kept at `gs://mw-credit-operator-private-737787224638/promotion-packages/r212/` with its `.sha256` and `mw_agent-before-r212.json`, read back by hash.
- V16: `agent-state-admin.py migrate` from the package commit `6e21adaf` 17:13:16Z to 17:13:42Z, installed 17:13:41Z (sha256 `6d7a2593…`), only V16 applied, as postgres with a temporary operator file removed at once (the R177 V15 route). No package deploy: the runtime code is unchanged, the deployed package does not ship V16, and `install`/`activate` accept a database ahead of the package.
- Read-back: history at V16; `mw_agent_dashboard` has `USAGE` on `runtime` and `SELECT` on the three tables only (3 of 23 runtime tables), no write privilege and no `CREATE`; its only member is `mw_grafana_reader`. As `mw_grafana_reader` (read-only session): `partner_reviews` 698, `receipt_jobs` 1,614, `conversation_poll_messages` 5,659 rows; `runtime.receipt_reconsiderations` still refused. No new Cloud SQL errors on `mw_agent` after the apply other than this check's deliberate refusal.
- Note only: `mw_agent_dashboard` also holds CONNECT on `loan_manager_prod` (pre-existing, unchanged by R212).
- Full release record: the [R212 PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R212_MESSAGING_TOOL_READS_2026-12-05.md#prod-promotion-record-forge-5-december-2026-utc).
