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
| Upgrade route as `postgres`: `Test-MigrationsCloud.py --pre-target 163 ... --sql-only` | Pass: 1 migration, SQL passed, checksum tampering rejected (6 December 2026) |
| `tests/unit/chat-schema-digest.test.mjs` | 3 pass |
| CI on the package: `Database migrations` 47620474499 on `e29b1749` (guards and the four rebuild groups success) and 47621089644 on `main` `66f052a1` (guards success, the rebuild reused that evidence); `Development checks` 47620564192 on `e1866eed`; `Agent tests` 47620564191 | Success; e2e by evidence from 47513241616 and terraform by evidence from 47200544373 (input-equivalent stage hashes); no manual dispatch |
| DEV and PROD promotion, read-only verification | Done; see the DEV deployment and PROD promotion records below |
| `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check` | 0 failures, 0 warnings; render ok (R213) (closure batch) |

## Not run
The local wide browser suite and a repeat of the full business database CI: the pull request's `Development checks` and `Database migrations` were the broad run. No authenticated PROD read, payment, notification or job was executed.

## Recovery
Git baseline `63f3aaec` (R212 closure). Applied in DEV and PROD: `REVOKE SELECT ON public.pwa_payment_account_proposals FROM metabase_borrower_reader` (forward-only otherwise; the grant is idempotent and does not change data).

## Open questions
None.

## Remaining work
- Owner acceptance of R213 is pending.
- The owner's tool, outside this repository: its daily message becomes two messages per eligible borrower group (the amount line, then the payment instruction picture of the day's bank); the first real send is not yet observed.
- The proposals dictionary record now lists the grant in its `acl` from the promotion read-back; a PROD capture refreshes the rest of it.

## Closure prune (Forge, 6 December 2026)
Deleted in the R213 closure pull request; Git keeps them, and every inbound link now points at commit `66f052a1`:
- `Change Logs/CHANGE_NOTES_R210_ROLLOVER_REMAINING_DAYS_2026-12-05.md` (outside the retention window: R213, R212 and R211 are the three most recent Released). It cited no `project/outputs` evidence; links from the release tracker, `database/README.md` and the Environment Inventory were repointed.
- The R210 follow-up row of `project/Documents/Development_Changes.md` (the R213 Open row became the R214 Open row and an R213 follow-up row).

## DEV deployment record (Forge, 6 December 2026 UTC)
Package `66f052a1` (main merge of PR #447; head `e1866eed`, code `e29b1749`). Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_dev`, site `mw-credit-app-dev-737787224638`. Owner authority: "Grant and promote to PROD (Recommended)", relayed by the orchestrator.
- Backup `dev-refresh-09d4089a84f04718a5fa4dc7412cdef3` at V163 (07:07:17Z to 07:09:59Z, dump sha256 `9e70859f…c28b`, 45 tables, isolated restore passed, fingerprints matched).
- The six DEV owner windows (notify, jobs, ledger, journal, chat, changes) opened 07:10:16Z and closed (restored) 07:18:14Z; the changes owner was opened up front, so the R212 reconcile deviation did not recur. V164 installed at 07:10:29Z (1,974 ms, checksum 1374635707); migrate 07:10:19Z to 07:17:55Z; reconcile 0 violations; `validate` passed (165 entries).
- Read-back: head 164, 164 rows all successful. `metabase_borrower_reader` holds `SELECT` and no write on `pwa_payment_account_proposals` (roles are instance-wide) and has no CONNECT on `loan_manager_dev`, so it has no effect; both row-change triggers enabled.
- Image `mw-credit-app/api@sha256:c4d309366291663e756d5b15c30253c8ebe7c22fc77ee935ad82e543ede4feea` (build `77347f1c`, `_MW_RELEASE=R213`). Terraform image-only plan 0/3/0 applied 07:20:35Z to 07:21:12Z; re-plan clean. Revisions: read `00124-pjc`, command `00141-p4m`, chat `00093-rcb`; notify `00037-995` and jobs `00037-26m` unchanged.
- Hosting `fd038373d501cf7f` to `1aa0ad1e027460c9` (release `1796541743722000`, public version `e25150dadcc766e0678c2d59`, label R213) 07:22:15Z to 07:22:24Z.
- Smoke: `/health` R213 `66f052a1` on read, command and chat; 0 Cloud Run errors since 07:10Z; no DEV database errors.
- Rollback: `dev.activation.before-r213` (read, command and chat on R212) and Hosting `fd038373d501cf7f`. V164 stays (a grant only). Evidence: `promotion-packages/r213/` (private).

## PROD promotion record (Forge, 6 December 2026 UTC)
Owner authority: "Grant and promote to PROD (Recommended)" (scope: the read-only grant on the proposals table for Muse's login, tested, promoted to DEV and PROD as R213). Package `66f052a1` (main merge of PR #447), baseline R212 `6e21adaf`. Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_prod`, site `mw-credit-prod-737787224638`. No payment, notification or job was executed.
- Backup `prod-promotion-b879ba707b784c9ab656a0831be4862c` at V163 (07:22:52Z to 07:25:32Z, dump sha256 `605ff575…96d6`, archive listing and restore passed, fingerprints matched, 45 tables).
- CONNECT preflight 07:26:13Z (sha256 `51aefe12…7b83`): 0 DEV sessions. Guarded `check`: 0 production writes, pending [164].
- Owner window: none (the table is owned by postgres). `apply` 07:26:50Z to 07:28:04Z: V164 installed at 07:27:29Z (2,057 ms, checksum 1374635707, as DEV).
- Read-back: history 164 rows, all successful. `metabase_borrower_reader` `SELECT` on `pwa_payment_account_proposals` true; `INSERT`, `UPDATE`, `DELETE` and `TRUNCATE` false; triggers enabled; no `postgres` owner membership left.
- Image `mw-credit-app-prod/api@sha256:c7691488849c04be772da63a4f5ebd9fea7e964bb1f1495baa6a430a7cbb2d48` (build `242cf82c`, PROD builder, `_MW_RELEASE=R213`). Terraform 0/3/0 (read, command, chat image only) applied 07:30:15Z to 07:30:52Z at 100% traffic; re-plan clean. Revisions: read `00089-9tl`, command `00095-9qv`, chat `00073-ttr`; previous `00088-jd6`, `00094-q9l`, `00072-7wt` on image `9cf174e8`. Notify `00035-4kk` and jobs `00035-6m7` unchanged.
- Hosting through the guarded runner 07:31:32Z to 07:32:18Z: `959fbd4d6fddf37e` to `9b1c44e112e9cc35` (release `1796542331698000`, public version `f7fb609d30c1a81f3da300cb`), package sha256 `5a039573…b189`, receipt `R213-prod-receipt.json` (sha256 `40799ded…`). The frontend source is unchanged since R211; the generic kind rebuilds it labelled R213.
- Verification (read-only): `/health` R213 `66f052a1` on read, command and chat; lm.mw-credit.com and the web.app host show R213 with `no-store`; an unauthenticated borrowers request gets 401. Since 07:26Z: no Cloud Run ERROR, 5xx or 42501, and no `loan_manager_prod` ERROR or FATAL.
- Orchestrator check after the grant, through Metabase as the reporting login (counts only): the messaging tool's query with the join on today's proposals runs; 26 proposals for the day (17 SCB, 9 TTB); 25 borrowers with an amount outstanding, none without a proposal.
- Tag: `R213` (annotated tag object `099ac7144c7715052ba8c692d47e2295e1ee9976` on `66f052a145bc59421ce7a4ccaaec00bb34044651`, tagged 07:33:04Z), Release tag workflow run 47623391309 (dispatched 07:32:44Z), success; GitHub Release published 07:33:09Z.
- Component versions: read, command, chat and schema (V164) R213; PWA R211; notify and jobs R202; integration agent R212 (revision 51); Grafana dashboards R204; Metabase reports R190. `render --write` and `render --check` ok. `drift --env all`: drift 2, unverified 11; the two drifts are the PWA on DEV and PROD (build-version says R213 while the frontend last changed in R211, the generic kind's release label, as in R212); "closure pending" shows until this closure pull request lands.
- Rollback: `production.activation.before-r213` (read, command and chat on R212) and Hosting `959fbd4d6fddf37e`. V164 stays (a grant only); undo with the REVOKE under Recovery, or restore from the backup above only if needed.
- Evidence: `promotion-packages/r213/` and `promotion-receipts/R213-prod-receipt.json`. Private material outside Git: `/root/.mw-private/MW-Credit-App/promotion-packages/r213/`, mirrored to the operator private bucket.
