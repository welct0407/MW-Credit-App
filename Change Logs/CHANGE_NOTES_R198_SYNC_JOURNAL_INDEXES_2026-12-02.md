# Change notes — R198 sync payment versions and journal indexes ("release 4, step 1"), 2 December 2026

## Purpose
The owner asked on 2 December 2026 to minimize the sync time and accepted a larger database change. Evidence (DEV `pg_stat_statements` over the R197 walks): payment details were 47% of the command role's statement time, per payment about 6.4 ms for the provenance (`pwa_effective_payment_plan_v2`), 4.0 ms for the version (`pwa_payment_version_v2`) and 3.1 ms for the original outcome (the journal statement of `readPaymentRecord`). Diagnosis (Archie, confirmed by Forge with `EXPLAIN` on DEV and PROD, plans only): the journal's receipt index `pwa_operation_receipt_v2` lists four operations where the readers ask for five or six, so each lookup fell back to `pwa_operation_target_v2` and fetched every `loan.create`, `charge.create` and `loan.close` row (DEV: 287 fetched, 243 discarded, 11.7 ms; PROD: 202 fetched, 174 discarded, 2.9 ms; provenance 8.4 ms on DEV and 6.3 ms on PROD); no index covered the rebate-offset arm; and the version re-aggregated the borrower's loans, charges and repayments once per payment. The walk's borrower forecast also ran its preamble of about 9 KB twice per request (about 820 ms each on DEV).

Owner instructions of 2 December 2026 (verbatim): "I'm ok with larger db change. The goal is to minimize the sync time. Give me your proposal", then "Go ahead with step 1, push all the way to prod". The release includes a PROD database migration (V157) with a verified restorable backup. Under these the orchestrator merged pull request #414 (merge commit `49f05acfa901125bac7faea84bce04c2591b2969`, head `c31d0d30`).

Team: Archie (design), Byte (implementation), Chase (verification), Forge (deployment plan), Dewey (records). Echo is not applicable: no user-visible change.

## Changes
Baseline `05dfb0b` (`main`, R197 closed, services R197 package `b6f8bffa`); package `main` `49f05acfa901125bac7faea84bce04c2591b2969` (merge of PR #414); implementation commit `813d6852` and the fix `b208689d` (after Chase's verdict "fix first") on `claude/sync-errors-performance-hyxrsi`. A migration, the read and command service code and database tests; no PWA, Terraform source, IAM, secret, dependency or lockfile change. Pages, cursors, shape (`business-offline-v15`) and bytes are unchanged: no re-download, and no Hosting deployment is expected.
- Migration `database/migrations/V157__payment_versions_batch_and_journal_indexes.sql`, additive only (no table, column, trigger or existing function touched):
  - A preflight (V156 present, the application role exists, `pwa_payment_version_v2(text)` exists, none of the three new objects exists).
  - `public.pwa_payment_versions_v1(text[])`: the versions of many payments in one statement, with the same expressions as `pwa_payment_version_v2` and the borrower's loans, charges and repayments aggregated once per borrower; STABLE, invoker rights, pinned `search_path`; EXECUTE for `mw_app_<env>` only, with PUBLIC and `mw_integration_agent` revoked. A self-check proves, inside the migration, that it returns for every payment the version `pwa_payment_version_v2` returns; any difference rolls the migration back. The commands keep checking `pwa_payment_version_v2`.
  - Indexes `pwa_operation_payment_v1` (the applied contract 2 journal rows that name a payment in `result_json->>'paymentId'`, whatever the operation) and `pwa_operation_rebate_offset_receipt_v1` (applied `loan.close` rows by `result_json#>>'{rebate,offsetPaymentId}'`) on `pwa_payment_commands`: plain, non-unique, created last without `CONCURRENTLY` (the journal is small, the SHARE lock is short, the migration stays one transaction), then `ANALYZE` of the journal.
  - Rollback: a later migration drops the three objects; the service falls back by itself.
- Server (`services/business/offline-dataset-chunks.mjs`, `services/business/payments.mjs`): the offline records read takes payment versions from one batch call per request (`PAYMENT_VERSIONS_AHEAD` 512; the targeted delta one call), kept in the request memo. It falls back to the single function on a database without the function or without EXECUTE. One sampled id of every batch is checked against the single function; a mismatch logs `offline_payment_version_mismatch` (WARNING, field `id` only) and the rest of the request reads singly. The online payment record is unchanged. The borrower forecast metadata and events come from one statement when the walk reads every borrower (the targeted read keeps its two statements).
- Fix `b208689d` (`services/business/offline-dataset-chunks.mjs`, tests): the batch call and its guard run inside `SAVEPOINT offline_payment_versions`; on any error (a statement timeout included) the transaction rolls back to it, one line is logged (`offline_payment_version_batch_failed`, WARNING, one field `sqlState`: five characters or null) and the request reads every version with the single function. After a failure the batch is not tried again for five minutes on that instance (`PAYMENT_VERSIONS_PAUSE_MS`). The guard samples a rotating position of the batch (one id per batch). On the timeout path the 8 s is spent once and the chunk answers with the page it has, inside the client's 25 s.
- Other files: `database/current/public-functions.sql` regenerated; `scripts/database/Test-PaymentVersions.sql` (included from `Test-StatementBatch.sql`); a `Test-AccessMatrix.sql` row for `mw_app_dev`; `services/chat/assets/schema-digest.json` regenerated (migration head only); `tests/integration/offline-payment-journal-independent.test.mjs`; drift lab and unit additions; the drift lab fixture now uses the Bangkok business day (it failed after 17:00 UTC with `current_date`).
- Records (Dewey): [Database README](../database/README.md) (the V157 entry), [Read service](../docs/Development_Read_Service.md) (the new Payment versions and journal indexes bullet), [Solution design](../project/Documents/Solution_Design.md), [PWA data model](../project/Documents/PWA_Data_Model_Overview.md), the PWA application dictionary (`offline_datasets/preparation`, through the helper), the R198 line in the [Release tracker](../project/Documents/Release_Tracker.md) and the R198 row in [Development changes](../project/Documents/Development_Changes.md). The PostgreSQL dictionary records (the routine and the two indexes) and the Environment inventory Flyway row follow the PROD apply, not before.
- Lab evidence (Byte; a 41-payment journal lab, so ratios not absolutes): provenance 8.5 to 0.3 ms, original outcome 3.2 to 0.4 ms and version 1.2 to 0.35 ms per payment; records walk 875 to 239 ms and 1,088 to 279 statements with the same bytes; the migration's equality check passed for all 219 payments on a populated V156 lab; old code on V157 and new code on V156 give the same bytes.
- Left out: `readStandaloneUpcoming` injectable sources, the one-statement list and daily totals, `upcomingDetail` read whole; the draft per-loan lookups; anything in the PWA. Not in scope: step 2 (a dedicated-core database, awaiting an owner decision) and step 3 (a server-side prepared copy, deferred until the cause of the reconciliation mismatches is found).
- Note for operations: the rebate-offset index is chosen by the planner only with current statistics; the migration analyzes the journal and autovacuum keeps it current.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test`; the database CI driver over 157 migrations; the labs | Lint, typecheck and database CI pass; `npm test` 1507 pass, 1 skipped; labs as in the lab evidence above | `813d6852` |
| Byte | Journal lab on fresh databases (twice); drift lab; the unit file; `npm test`; lint; typecheck | Journal lab 6/6 twice (a raise `22012` and a timeout `57014` both recover with the same patches as the normal walk); drift lab 4/4; unit file 10/10; `npm test` 1509 pass, 1 skipped; lint and typecheck clean | `b208689d` |
| Chase | Lab: disposable PostgreSQL 18.6, JIT on, built at V156 through real operations: 155 borrowers, 381 loans, 3,629 charges, 1,199 payments; journal 1,504 rows (850 contract-1 receipts, 400 `charge.create`, 150 `loan.create`, 60 `payment.correct` in chains of 1 to 3, 24 `loan.close` of which 8 with a rebate offset, 15 `payment.delete`, 5 rollovers); 320 payments with no journal row, one with a NULL borrower, one whose borrower id has no row. Bytes: `05dfb0b` against `813d6852` in one snapshot at V157 (four domains, day-change plans, five packings including the reconciliation walk, records and collection targeted deltas) | 37 of 37 identical; new code on V156 37 of 37 | `813d6852` |
| Chase | Versions, provenance and original outcome | Batch equals single for all 1,200 ids; provenance and original outcome identical with and without the indexes, under custom and generic plans | `813d6852` |
| Chase | Plans and timings (PROD-scale lab) | Indexes used after the migration's `ANALYZE`, also under generic plans; with statistics taken on an empty journal the planner ignores them and runs at the former speed (not a regression; identical results). Payment phase per payment 15.26 ms (V156, old code), 2.61 ms (V157, old code), 2.28 ms (V157, new code); records walk 20,133, 5,204 and 4,757 ms; provenance 10.43 to 0.15 ms and original outcome 4.30 to 0.23 ms; versions single 2.25 ms each, batch 426 ms for all 1,200; a batch of 512 ids 307 ms over 138 borrowers and 1,407 ms for one large borrower; combined forecast statement 602 ms; longest statement in any new walk 615 ms | `813d6852` |
| Chase | Migration | Applies with Flyway from V156 (3.81 s total; the equality self-check 2.9 s for 1,199 payments; the index builds, check, `ANALYZE` and commit, which is the SHARE-lock window on the journal, about 30 ms); a re-run is refused by the preflight; a forced equality failure rolls everything back; with PROD-like default privileges the ACL is exactly owner and `mw_app_<env>`; an analyst role is refused; invoker rights hold; `mw-db-ci -Group migrations` passes | `813d6852` |
| Chase | Fallback | Without EXECUTE the bytes are the same; forced wrong versions are detected and logged with the id only | `813d6852` |
| Chase | Verdict and findings | "Fix first": a failing batch statement failed the whole request; fixed in `b208689d`. Chase did not re-run the fix; it was checked by Byte's lab and Chase's review. Accepted limitation: the guard samples one id per batch, so a single wrong version elsewhere in a batch would be served until a later request samples it; the effect would be a stale-version refusal of an online command (which re-reads `pwa_payment_version_v2`), not a wrong figure | `813d6852`, `b208689d` |
| CI | Pull request #414 `Development checks`, [run 46940189541](https://github.com/welct0407/MW-Credit-App/actions/runs/46940189541) (pull_request) and [run 46939876609](https://github.com/welct0407/MW-Credit-App/actions/runs/46939876609) (workflow_dispatch, dispatched because GitHub had not started the pull request run at that point) on `c31d0d30` | Both successful | `c31d0d30` |
| CI | Database migrations [run 46937497809](https://github.com/welct0407/MW-Credit-App/actions/runs/46937497809); Agent tests [run 46940189769](https://github.com/welct0407/MW-Credit-App/actions/runs/46940189769) | Both successful | `c31d0d30` |
| Orchestrator | DEV acceptance: two full walks as an inline-values client, every content hash verified, reconciliation `match` in all four domains both times; see the DEV acceptance section | Total 26.0 s and 24.6 s (R197: 33.8 to 38.2 s); 0 need requests. Accepted | `49f05acf` (DEV) |
| Forge | DEV `EXPLAIN` and `pg_stat_statements` gate; DEV and PROD migration, deployment and read-only verification | Payment phase 1.70 ms per payment against a gate of 3 ms (R197 about 13.5 ms); see the DEV deployment and PROD promotion records | `49f05acf` |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check`; dictionary `validate` | 0 failures and 0 warnings; render --check ok (R198); dictionary validate without errors | closure working tree on `49f05acf` |

## Not run
By Chase: concurrent writes between chunk requests (by reading only: each request is one REPEATABLE READ snapshot with its memo per request); WebKit; DEV and PROD. The fix `b208689d` was not re-run by Chase. Not done in DEV: a device or UI check. Not verified in PROD: the full-sync figure (no phone sync had occurred by 19:38:47Z; R197: 32.7 s) and whether PROD provenance gets the full gain (the PROD `EXPLAIN` sampled a different payment, so 6.3 to 5.8 ms is not like for like); no authenticated application read. A skipped check is not a pass.

## Recovery
Git baseline `05dfb0b` (R197 closed, tag `R197`); reverting `813d6852` restores the single version read and the unchanged journal. The migration is additive; a later migration drops `pwa_payment_versions_v1` and the two indexes, and the service falls back to `pwa_payment_version_v2` by itself, so a service rollback does not need the database rolled back.  The PROD backup is `prod-promotion-b4f94bc547c34afdb89371a463b8af05` (V156, under `prod-backups/`); V157 is forward-only and stays on a service rollback. Services roll back by re-applying `dev.activation.before-r198` and `production.activation.before-r198` (image-only, back to `f4ca792b…` on DEV and `36591528…` on PROD). No Hosting change was made.

## Open questions
- Step 2 (a dedicated-core database) awaits an owner decision.
- Whether to accept the one-id-per-batch guard sample (Chase's accepted limitation) or sample more ids; accepted for now.
- Owner acceptance of R195 to R198 in PROD, written into the next closure or product pull request.

## Remaining work
The PROD full-sync figure on R198 when the owner runs a sync, and whether PROD provenance gets the full gain. Carried over, still open: the three forecast changes not attempted (now the largest remaining statement cost) and the draft per-loan lookups; the cause of the reconciliation mismatches (the heal-diff recorder is live since R197), the R195 to R197 known limitations, and owner acceptance of R195 to R197. Step 3 (a server-side prepared copy) waits for the mismatch cause.

## DEV deployment record (Forge, 2 December 2026 UTC)
Authority: the owner's "Go ahead with step 1, push all the way to prod" of 2 December 2026 (DEV first). Package: `main` `49f05acfa901125bac7faea84bce04c2591b2969` (merge of PR #414, head `c31d0d30`); baseline R197 `b6f8bffa`. Services and the database; no Hosting change.

| Step | Result |
| --- | --- |
| Backup | `dev-refresh-8ddda30691b04268836131e8f9f72a64` at V156 (43 tables, test restore passed, fingerprints matched), 19:09:48Z to 19:12:42Z |
| Migration | Owner window of the six DEV owners 19:13:14Z to 19:22:21Z; V157 applied 19:13:32Z in 8.86 s, `validate` passed, checksum `-2139962125`; release file pinned to `49f05acf`, sha256 `8e906ede…1019`. The function is owned by `postgres`, STABLE, invoker rights, EXECUTE only for `mw_app_dev`; both indexes valid |
| Image | `mw-credit-app/api@sha256:5c176960e819f544287c51977d2b967e6754fb11a9ad23b906378a25aadd3e06` (build `2509a82e`) |
| Terraform | Plan 0 add, 3 change, 0 destroy, image only; applied 19:24:59Z to 19:25:25Z; activation generation `1796239556707347` |
| Revisions | read `00114-sgq`, command `00131-g24`, chat `00083-8l7`; notify and jobs unchanged on R196 |
| Verified | `/health` R198; 0 ERROR, 5xx, `42501`, `57014` or `25P02` |
| `EXPLAIN` (plan only) | The original outcome now goes through `pwa_operation_payment_v1`: 1.6 ms and 8 buffers (before 11.7 ms and 148); provenance 8.4 to 2.8 ms |
| Not done | A device or UI check |

Rollback: re-apply `dev.activation.before-r198` (image `f4ca792b…`); V157 stays (forward-only; restore from the V156 backup if needed).

## DEV acceptance (orchestrator and Forge, 2 December 2026 UTC)
Method: two full walks as an inline-values client, every content hash verified, then a reconciliation of the downloaded bundle (test account).

| Item | Result |
| --- | --- |
| Walks | Total 26.0 s and 24.6 s (R197: 33.8 to 38.2 s); records 16.1 s and 15.8 s in 6 chunks (R197: 23 to 26 s); collection 7.2 s and 6.5 s; cash 1.3 s and 0.9 s; management 1.5 s and 1.4 s; slowest request 4.7 s; 0 need requests; reconciliation `match` in all four domains both times |
| Gate (`pg_stat_statements`, 19:26:38Z to 19:28:57Z, 30 dataset requests, all 200) | Provenance 60 calls and 1,893 rows, 0.11 ms per payment; original outcome 0.02 ms per payment; `pwa_payment_versions_v1` 10 calls and 2,899 rows, 455 ms per call and 1.57 ms per payment; total 1.70 ms per payment (gate 3 ms; R197 about 13.5 ms); the guard `pwa_payment_version_v2` 10 calls, one per batch; borrower forecast 3 calls, 799 ms mean; no `offline_payment_version_*` line |
| Command role total | 29.2 s against 53.3 s for the comparable R197 walks; top by total: batch versions 4.55 s, forecast events 4.16 s, upcoming list 2.50 s, forecast 2.40 s, daily totals 2.34 s |

Accepted: faster than R197, the gate met, reconciliation `match`.

## PROD promotion record (Forge, 2 December 2026 UTC)
Authority: the owner, 2 December 2026: "Go ahead with step 1, push all the way to prod". Scope: the V157 migration with a verified backup, then the read, command and chat services on the R198 image (image only); no Hosting deployment, financial write, forced notification, job run or authenticated application read.

Freeze (pinned here): package `main` `49f05acfa901125bac7faea84bce04c2591b2969` (merge of PR #414, head `c31d0d30`); baseline tag R197 `b00d7911` on `b6f8bffa`. PROD window 19:29:50Z to 19:38:47Z; first live write 19:33:45Z (the migration apply). CI evidence: [`Development checks` run 46940189541](https://github.com/welct0407/MW-Credit-App/actions/runs/46940189541), Database migrations [run 46937497809](https://github.com/welct0407/MW-Credit-App/actions/runs/46937497809) (see the Checks table). The package evidence is under `promotion-packages/r198/` in the operator-private bucket.

| Step | Result |
| --- | --- |
| Before | Targets verified (project, instance, `loan_manager_prod`, services, state prefix); Flyway 156 |
| Backup | `prod-promotion-b4f94bc547c34afdb89371a463b8af05` under `prod-backups/` (43 tables, test restore passed, fingerprints matched), 19:29:50Z to 19:32:34Z |
| Migration | Connection preflight 0 DEV sessions; check pending [157], 0 writes; apply 19:33:45Z to 19:35:12Z, V157 12.6 s, applied 19:34:26Z, `validate` passed, checksum `-2139962125`. The function is owned by `postgres`, STABLE, invoker rights, EXECUTE only for `mw_app_prod`; both indexes valid and non-unique; the journal analysed at 19:34:40Z |
| `EXPLAIN` (plan only) | The original outcome through `pwa_operation_payment_v1`: 0.52 ms and 10 buffers (before 2.9 ms and 204); provenance 5.8 ms (before 6.3 ms; a different sampled payment, so not like for like) |
| Image | `mw-credit-app-prod/api@sha256:81fe270ddb4a7ac2452f69b8156e3148018d5cc308679f24db02c815929e1fb6` (build `4c290de9`) |
| Terraform | Plan 0 add, 3 change, 0 destroy, image only (plan sha256 `0b4b862d…3708`, JSON `3e5567b6…37c7`); applied 19:37:24Z to 19:37:59Z; re-plan clean; activation generation `1796228952213377` to `1796240302781593` |
| Revisions | read `00079-np8` to `00080-kp6`; command `00084-npf` to `00085-r5c`; chat `00063-fdb` to `00064-x5w`; notify `00034-vnr`, jobs `00034-cvs` and Hosting unchanged |
| Verified, read-only | `/health` R198 `49f05acf`; since 19:33:45Z 0 ERROR, 5xx, `42501`, `57014` or `25P02`, and no `offline_payment_version_*` line. No Hosting deployment, financial write, forced notification, job run or authenticated application read |
| Not verified | No PROD phone sync had occurred by 19:38:47Z, so the PROD full-sync figure is not measured (R197: 32.7 s) and PROD provenance's full gain is not shown; no device or UI check |

Rollback: re-apply `production.activation.before-r198` (image-only, back to `36591528…`); V157 stays (forward-only; restore from the V156 backup if needed).

## Applied (Dewey, 2 December 2026)
Applied and verified in DEV (V157 at 19:13:32Z; services 19:24:59Z to 19:25:25Z) and PROD (V157 at 19:34:26Z; services 19:37:24Z to 19:37:59Z): the migration V157, schema head 157, and the read, command and chat services on the R198 image; notify, jobs and Hosting unchanged. No Terraform source, IAM, secret, dependency, agent or Grafana change; no PROD financial write, forced notification, job run or authenticated application read.

## Tag record (Dewey, 2 December 2026)
Annotated tag `R198` (object `7c058680…`) on `main` `49f05acfa901125bac7faea84bce04c2591b2969`, created by the Release tag workflow, [run 46954431474](https://github.com/welct0407/MW-Credit-App/actions/runs/46954431474) (success). Evidence under `promotion-packages/r198/` in the operator-private bucket.

## Closure records (Dewey)
- Component versions: changed in R198 are the database schema (V157), the read, command and chat services; unchanged: PWA frontend (R197), notify and jobs (R196), integration agent (R192), Grafana dashboards (R180), Metabase reports (R190). `render --write` (Forge) and `render --check` pass (R198).
- Dictionary (Forge, from a read-only PROD capture, catalog metadata only): the new routine record `public-pwa-payment-versions-v1-ids-text-c6d2330c.yaml`, the updated `public.pwa_payment_commands` relation record (the two new indexes), the rebuilt index and the sanitized observations in `project/outputs/dictionary-r198-20261202/`; `dictionary.py validate` passes. The routine record is a required technical record of the owner-authorized migration.
- Environment inventory: the R198 DEV and PROD Cloud Run rows (the R197 rows are now previous), the V157 Flyway rows for DEV and PROD and the Updated line; Hosting rows unchanged.
- Database README: the V157 entry now states the DEV and PROD apply.
- Released wording: the Release tracker carries the R198 row, R199 is Open and the next unused number is R200; Development changes carries the R198 follow-up row and the R199 row; the R198 sentences in the Solution design and PWA data model now say Released.
- Pruned at closure (the three newest Released are R198, R197 and R196; Open R199 has no note yet): `Change Logs/CHANGE_NOTES_R195_SYNC_WARNINGS_DIAGNOSTICS_2026-12-02.md`, with its inbound links (the Release tracker row, Development changes, and the Environment inventory Updated line and the R195 Hosting and Cloud Run rows) repointed to permalinks at `49f05acf`, and the R195 follow-up row removed from Development changes. It cited no `project/outputs` path, so no evidence directory was removed.
