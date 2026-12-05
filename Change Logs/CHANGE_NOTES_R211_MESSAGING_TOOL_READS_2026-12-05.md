# Change notes — R211 read access for the owner's Instagram messaging tool, 5 December 2026

## Purpose
The owner is setting up an external messaging tool (Meta Muse) to send payment acknowledgments to borrowers' Instagram group chats, triggered by a payment the integration agent booked from a group slip. The tool must read each borrower's group link and where each booked slip came from. Its check (5 December 2026) connected with the existing reporting and Grafana credentials but was refused: `permission denied for table Borrowers` and `permission denied for schema runtime`.

Authority: owner decisions of 5 December 2026, "Follow Muse's suggestion to grant a bigger scope of access on these two accounts" (whole tables, not the narrower columns proposed in this session), then "Push all the way to prod". This approves the two grants, the pull request, merge and PROD promotion of this item. No new table, column, credential or identity.

## Changes
- New: `database/migrations/V162__reporting_reader_borrowers.sql`. Table-level `SELECT` on `public."Borrowers"` for `metabase_borrower_reader` (secret `mw-metabase-reporting-password`), only where that PROD-only login exists (as V133). Self-check: read granted, no write.
- New: `integration-agent/database/migrations/V16__dashboard_receipt_origin_reads.sql`. `USAGE` on schema `runtime` and `SELECT` on `runtime.partner_reviews`, `runtime.receipt_jobs` and `runtime.conversation_poll_messages` for `mw_agent_dashboard`, the role through which the Grafana login `mw_grafana_reader` (secret `mw-grafana-agent-reader-password`) reads `mw_agent`, as V15 did.
- New tests: `scripts/database/Test-ReportingReaderBorrowers-Before.sql` and `Test-ReportingReaderBorrowers.sql` (V162 upgrade route, registered in `scripts/database/Test-CI.ps1` for Linux and Windows); `check_dashboard_receipt_origin_reads` and `test_v16_dashboard_receipt_origin_reads` in `integration-agent/tests/test_state_migration_postgres.py`.
- Changed tests: the V15 check now expects the dashboard to read `receipt_jobs` and `partner_reviews` and still be refused `receipt_reconsiderations`, `partner_notices` and `ingress_messages`; the pinned migration lists in `test_state_migration_postgres.py` and `test_audit_retention_postgres.py` end at V16.
- Regenerated: `services/chat/assets/schema-digest.json` at 162 (a grant changes no relation, column or function in the digest).
- Records: [database/README.md](../database/README.md) (V162), [PostgreSQL operations](../integration-agent/docs/POSTGRESQL_OPERATIONS.md#slip-origin-reads-for-the-dashboard-role-agent-v16-r211) (V16, with the join from a payment to its slip origin), [Development Changes](../project/Documents/Development_Changes.md) (R211 row), the [agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R211_DASHBOARD_RECEIPT_ORIGIN_READS_2026-12-05.md). The Environment Inventory and release tracker change at closure.
- Effect beyond the tool: Metabase (database 2) can now query `"Borrowers"`, and the Grafana agent datasource `mw-agent-receipts` can query the three runtime tables. No dashboard or question changes.

## Checks
| Command | Result |
| --- | --- |
| `Test-MigrationsCloud.py --pre-target 161 --pre-sql Test-ReportingReaderBorrowers-Before.sql --sql Test-ReportingReaderBorrowers.sql --sql-only` (as `postgres`, disposable cluster) | Pass: V162 applied once, second run 0, checksum tampering rejected; the login reads the group link in a read-only transaction and is refused an update |
| `node --test tests/unit/chat-schema-digest.test.mjs` | 3 pass, 1 skipped (the rebuild comparison runs in CI with `MW_CHAT_DIGEST_PORT`) |
| Agent `tests.test_state_migration_postgres` and `tests.test_audit_retention_postgres` (disposable PostgreSQL 18.6, `MW_AGENT_FRESH_PG_DSN`) | 28 run, OK, 2 skipped (lab-manifest tests, as in CI) |
| Agent `tests.test_postgres_state`, `test_notice_acknowledgement`, `test_operator_audit_postgres`, `test_operator_execution_postgres`, `test_receipt_audit_postgres`, `test_statement_snapshot` | 67 run, OK, 55 skipped (need the lab manifest) |
| Agent unit tests `python -m unittest discover -s tests` | 1259 run; 1 error, `test_receipt_qr` cannot import `zxingcpp` (not installed in this session; unrelated) |
| `ruff check` on the two changed agent test files | Pass |

## Not run
- The agent lab-manifest suites and `test_receipt_qr`: they need the lab cluster and `zxingcpp`; the pull request's agent CI runs them.
- Full business database CI and `npm test`: the pull request's `Development checks` and `Database migrations` are the broad run.

## Recovery
Git baseline `bf941a4` (R210 closure). Undo V162 with a later migration or, in an incident, `REVOKE SELECT ON public."Borrowers" FROM metabase_borrower_reader` as `postgres`. Undo V16 with `REVOKE SELECT ON runtime.partner_reviews, runtime.receipt_jobs, runtime.conversation_poll_messages FROM mw_agent_dashboard; REVOKE USAGE ON SCHEMA runtime FROM mw_agent_dashboard` as `mw_agent_owner`. Neither migration changes data, so no data restore is needed; the promotion takes the usual verified backups first.

## Open questions
- Muse's access to Secret Manager also covers the database admin secret `mw-credit-ops-cloudsql-postgres-admin`. Narrowing it to the secrets the tool needs is the owner's decision.

## Remaining work
- PROD promotion and its record, then Muse rechecks the three queries.
- The acknowledgment task prompt for Muse, once its reads work.
