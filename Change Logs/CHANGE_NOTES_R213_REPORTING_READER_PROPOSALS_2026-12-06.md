# Change notes — R213 reporting login read access to the payment account proposals, 6 December 2026

## Purpose
The owner's external messaging tool (Meta Muse) will send two messages per eligible borrower group each day: the amount line, then the payment instruction picture of the bank proposed for the borrower that day (the Collection pane's "Proposed account", R211). It reads today's bank per borrower with the existing reporting credential (secret `mw-metabase-reporting-password`), and that login has no `SELECT` on the proposals table.

Authority: owner request of 6 December 2026, and the owner's answer "Grant and promote to PROD (Recommended)" to the question whether to grant the read-only access: a read-only grant on the proposals table for Muse's login, tested, promoted to DEV and PROD as R213. Read in PROD through Metabase before the change: `metabase_borrower_reader` had no `SELECT` on `public.pwa_payment_account_proposals`.

## Changes
- New: `database/migrations/V164__reporting_reader_payment_account_proposals.sql`. Table-level `SELECT` on `public.pwa_payment_account_proposals` (the V162 table) for `metabase_borrower_reader`, only where that login exists. Self-check: read granted, no write. Grants only: no table, column, trigger, function or data change; the login stays read-only (`default_transaction_read_only=on`). Roles are instance-wide, so the grant also lands in `loan_manager_dev`, where the login has no CONNECT and it has no effect (as for V163); a disposable rebuild has no such role and skips it. V162's migration file and its comment are unchanged (migrations are immutable).
- New tests: `scripts/database/Test-ReportingReaderProposals-Before.sql` and `Test-ReportingReaderProposals.sql` (V164 upgrade route from `--pre-target 163`, registered in `scripts/database/Test-CI.ps1` for Linux and Windows; failure text `V164 reporting reader proposals checks failed`).
- Changed: `services/chat/assets/schema-digest.json` (`"migration":164`).
- Records: [database/README.md](../database/README.md) (V164 entry), the data dictionary record of `pwa_payment_account_proposals`, [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md), [read service](../docs/Development_Read_Service.md), [Development Changes](../project/Documents/Development_Changes.md) and the [release tracker](../project/Documents/Release_Tracker.md). The app, the agent and the read service are unchanged: the app role still reads the table, and nothing financial reads it.

## Checks
| Command | Result |
| --- | --- |
| Upgrade route as `postgres`: `Test-MigrationsCloud.py --pre-target 163 ... --sql-only` | Pass: 1 migration, SQL passed, checksum tampering rejected (coordinator, 6 December 2026) |
| `tests/unit/chat-schema-digest.test.mjs` | 3 pass |
| `npm run check:docs` | See the batch result in the closing report |

## Not run
The full business database CI and the PROD promotion: the pull request's `Development checks` and `Database migrations` are the broad run, and promotion records are written at closure. Nothing is applied in DEV or PROD yet.

## Recovery
Git baseline `63f3aaec` (R212 closure). After promotion: `REVOKE SELECT ON public.pwa_payment_account_proposals FROM metabase_borrower_reader` (forward-only otherwise; the grant is idempotent and does not change data).

## Open questions
None.

## Remaining work
- Verified backups at V163, then DEV and PROD promotion through the guarded runner and read-only verification, as R213 once authorized to start (the owner's answer covers the scope); the DEV deployment and PROD promotion records and the inventory pins ride the R213 closure pull request.
- Refresh the proposals dictionary record (`acl`) from a PROD capture after promotion.
- Muse's daily message and its second-message task prompt are the owner's tool, outside this repository.
