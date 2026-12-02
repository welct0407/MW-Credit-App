# Change notes — R198 sync payment versions and journal indexes ("release 4, step 1"), 2 December 2026

## Purpose
The owner asked on 2 December 2026 to minimize the sync time and accepted a larger database change. Evidence (DEV `pg_stat_statements` over the R197 walks): payment details were 47% of the command role's statement time, per payment about 6.4 ms for the provenance (`pwa_effective_payment_plan_v2`), 4.0 ms for the version (`pwa_payment_version_v2`) and 3.1 ms for the original outcome (the journal statement of `readPaymentRecord`). Diagnosis (Archie, confirmed by Forge with `EXPLAIN` on DEV and PROD, plans only): the journal's receipt index `pwa_operation_receipt_v2` lists four operations where the readers ask for five or six, so each lookup fell back to `pwa_operation_target_v2` and fetched every `loan.create`, `charge.create` and `loan.close` row (DEV: 287 fetched, 243 discarded, 11.7 ms; PROD: 202 fetched, 174 discarded, 2.9 ms; provenance 8.4 ms on DEV and 6.3 ms on PROD); no index covered the rebate-offset arm; and the version re-aggregated the borrower's loans, charges and repayments once per payment. The walk's borrower forecast also ran its preamble of about 9 KB twice per request (about 820 ms each on DEV).

Owner instructions of 2 December 2026 (verbatim): "I'm ok with larger db change. The goal is to minimize the sync time. Give me your proposal", then "Go ahead with step 1, push all the way to prod". The release includes a PROD database migration (V157) with a verified restorable backup.

Team: Archie (design), Byte (implementation), Chase (verification), Forge (deployment plan), Dewey (records). Echo is not applicable: no user-visible change.

## Changes
Baseline `05dfb0b` (`main`, R197 closed); implementation commit `813d6852` on `claude/sync-errors-performance-hyxrsi`. A migration, the read and command service code and database tests; no PWA, Terraform source, IAM, secret, dependency or lockfile change. Pages, cursors, shape (`business-offline-v15`) and bytes are unchanged: no re-download, and no Hosting deployment is expected.
- Migration `database/migrations/V157__payment_versions_batch_and_journal_indexes.sql`, additive only (no table, column, trigger or existing function touched):
  - A preflight (V156 present, the application role exists, `pwa_payment_version_v2(text)` exists, none of the three new objects exists).
  - `public.pwa_payment_versions_v1(text[])`: the versions of many payments in one statement, with the same expressions as `pwa_payment_version_v2` and the borrower's loans, charges and repayments aggregated once per borrower; STABLE, invoker rights, pinned `search_path`; EXECUTE for `mw_app_<env>` only, with PUBLIC and `mw_integration_agent` revoked. A self-check proves, inside the migration, that it returns for every payment the version `pwa_payment_version_v2` returns; any difference rolls the migration back. The commands keep checking `pwa_payment_version_v2`.
  - Indexes `pwa_operation_payment_v1` (the applied contract 2 journal rows that name a payment in `result_json->>'paymentId'`, whatever the operation) and `pwa_operation_rebate_offset_receipt_v1` (applied `loan.close` rows by `result_json#>>'{rebate,offsetPaymentId}'`) on `pwa_payment_commands`: plain, non-unique, created last without `CONCURRENTLY` (the journal is small, the SHARE lock is short, the migration stays one transaction), then `ANALYZE` of the journal.
  - Rollback: a later migration drops the three objects; the service falls back by itself.
- Server (`services/business/offline-dataset-chunks.mjs`, `services/business/payments.mjs`): the offline records read takes payment versions from one batch call per request (`PAYMENT_VERSIONS_AHEAD` 512; the targeted delta one call), kept in the request memo. It falls back to the single function on a database without the function or without EXECUTE. One sampled id of every batch is checked against the single function; a mismatch logs `offline_payment_version_mismatch` (WARNING, field `id` only) and the rest of the request reads singly. The online payment record is unchanged. The borrower forecast metadata and events come from one statement when the walk reads every borrower (the targeted read keeps its two statements).
- Other files: `database/current/public-functions.sql` regenerated; `scripts/database/Test-PaymentVersions.sql` (included from `Test-StatementBatch.sql`); a `Test-AccessMatrix.sql` row for `mw_app_dev`; `services/chat/assets/schema-digest.json` regenerated (migration head only); `tests/integration/offline-payment-journal-independent.test.mjs`; drift lab and unit additions; the drift lab fixture now uses the Bangkok business day (it failed after 17:00 UTC with `current_date`).
- Records (Dewey): [Database README](../database/README.md) (the V157 entry), [Read service](../docs/Development_Read_Service.md) (the new Payment versions and journal indexes bullet), [Solution design](../project/Documents/Solution_Design.md), [PWA data model](../project/Documents/PWA_Data_Model_Overview.md), the PWA application dictionary (`offline_datasets/preparation`, through the helper), the R198 line in the [Release tracker](../project/Documents/Release_Tracker.md) and the R198 row in [Development changes](../project/Documents/Development_Changes.md). The PostgreSQL dictionary records (the routine and the two indexes) and the Environment inventory Flyway row follow the PROD apply, not before.
- Lab evidence (Byte; a 41-payment journal lab, so ratios not absolutes): provenance 8.5 to 0.3 ms, original outcome 3.2 to 0.4 ms and version 1.2 to 0.35 ms per payment; records walk 875 to 239 ms and 1,088 to 279 statements with the same bytes; the migration's equality check passed for all 219 payments on a populated V156 lab; old code on V157 and new code on V156 give the same bytes.
- Left out: `readStandaloneUpcoming` injectable sources, the one-statement list and daily totals, `upcomingDetail` read whole; the draft per-loan lookups; anything in the PWA. Not in scope: step 2 (a dedicated-core database, awaiting an owner decision) and step 3 (a server-side prepared copy, deferred until the cause of the reconciliation mismatches is found).
- Note for operations: the rebate-offset index is chosen by the planner only with current statistics; the migration analyzes the journal and autovacuum keeps it current.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test`; the database CI driver over 157 migrations; the labs | Lint, typecheck and database CI pass; `npm test` 1507 pass, 1 skipped; labs as in the lab evidence above | `813d6852` |
| Chase | [TO BE ADDED: Chase's verification summary] | | |
| CI | [TO BE ADDED: pull request `Development checks` run] | | |
| Deployment | [TO BE ADDED: DEV figures (acceptance walk against R197's 33.8 to 38.2 s; per-payment figures), PROD backup reference, Flyway 157 evidence, PROD figures, image digests and revisions] | | |
| Dewey | `npm run check:docs`; dictionary `update --apply`, `index` and `validate` | 0 failures and 0 warnings; dictionary update, index and validate without errors | working tree on `813d6852` |

## Not run
[TO BE ADDED with Chase's verdict.] A skipped check is not a pass.

## Recovery
Git baseline `05dfb0b` (R197 closed, tag `R197`); reverting `813d6852` restores the single version read and the unchanged journal. The migration is additive; a later migration drops `pwa_payment_versions_v1` and the two indexes, and the service falls back to `pwa_payment_version_v2` by itself, so a service rollback does not need the database rolled back. PROD's migration needs a verified restorable backup first: [TO BE ADDED: backup reference]. DEV and PROD activation files and the previous Hosting version, if any, as named in the deployment records once written.

## Open questions
- Step 2 (a dedicated-core database) awaits an owner decision.
- Owner acceptance of R195 to R198 in PROD, written into the next closure or product pull request.

## Remaining work
Verification (Chase), the pull request and CI, DEV and PROD deployment with the PROD backup and Flyway 157 evidence, the PostgreSQL dictionary records after the PROD apply, and the closure records. Carried over, still open: the cause of the reconciliation mismatches (the heal-diff recorder is live since R197), the R195 to R197 known limitations, and owner acceptance of R195 to R197. Step 3 (a server-side prepared copy) waits for the mismatch cause.
