# Change notes — R206 borrower BCG category on the borrower detail page, 4 December 2026

## Purpose
Owner request (4 December 2026, Asia/Bangkok): "add the BCG category logo into the collection borrower details and borrowers - borrower detail page, somewhere in the empty space on the right top of the page. It's already available in Metabase dashboard. Engage the team to work on it." Show the borrower's BCG Matrix category (Cash Cow, Dog, Star, Question Mark, as in Metabase question 378 from `reporting_borrower_matrix_v3`) at the top right of the shared borrower detail page (`BorrowerRecord` via `SharedBorrowerDetail`), reached from Collection and from Borrowers.

Owner reply (4 December 2026, Asia/Bangkok): "Translation is fine. Push all the way to prod". This is the promotion authority: DEV first, then PROD. Scope: the business image carrying `services/business` and PWA Hosting; no SQL, migration, grant or Terraform change.

Team: Archie (design), Byte (code), Chase (verification), Dewey (records), Echo (tests), Forge (infrastructure, only if deployment needs it).

## Changes
Byte, on baseline `bfe306d`; released as package `92a22080` (PRs #432 and #433).
- New: `services/business/bcg-category.mjs`, `apps/pwa/src/BcgBadge.tsx`, `apps/pwa/src/bcg-category.ts` (label map), `tests/unit/bcg-category.test.mjs`, `tests/integration/bcg-category-lab.test.mjs`.
- Changed: `services/business/borrowers.mjs`, `services/business/offline-dataset-chunks.mjs`, `services/business/offline-dataset-delta.mjs`, `apps/pwa/src/BorrowerRecord.tsx`, `apps/pwa/src/CollectionRecords.tsx`, `live-style.css`, `tests/e2e/collection-read.spec.ts` (R206 case); shape-v16 assertions now v17.
- Read: the single read folds the privilege probe into its row query; the walk and delta read the view once per request on the real client before any batch; the mutation path never reads it.
- Fence deviation from Archie: the read rolls back to `SAVEPOINT bcg` on success as well, then releases it, because `RELEASE` keeps `SET LOCAL` and the 2 s timeout would otherwise leak to the rest of the transaction. It rethrows `offline_read_cancelled`.
- Correction after the first push (Byte): the PWA keeps the previously known category when a record arrives without the field (`null` or a new code replaces it; `bcg-category.ts`, `BorrowerRecord.tsx`, `PaymentLights.tsx`, unit test). Phase 5 `assertReadMatchesWrite` now asserts that no `bcgCategory` is on writes and compares without it. Reason: the write response omits `bcgCategory` while the read returns `null`.
- The borrower page action buttons now always sit on their own row.
- Limitation: the read-only borrower heading in `live-main.tsx` (sessions without command access) does not show the badge, because the read service does not carry the field.
- Records: [data dictionary](../project/Documents/Data%20Dictionary/systems/pwa/human-api.yaml) `bcg_category`, [Development_Read_Service.md](../docs/Development_Read_Service.md), the R206 rows in [Development_Changes](../project/Documents/Development_Changes.md) and the [release tracker](../project/Documents/Release_Tracker.md#current-development-release).

## Design
Archie, agreed.
- Read: `readBorrowerRecord` in `services/business/borrowers.mjs` returns `details.bcgCategory`, served by `services/payment-command` (`/api/borrower-records/{id}` and `/api/offline-dataset`), following the R199 payment-lights pattern.
- New `services/business/bcg-category.mjs`: a table-level privilege probe, and `readBcgCategories` evaluated once per request inside `SAVEPOINT bcg` with `SET LOCAL statement_timeout` of about 2 s. On error the request rolls back to the savepoint and the field is omitted.
- Codes: `star`, `cash_cow`, `question_mark`, `dog`, `unclassified`; `null` when the borrower is outside the active cohort.
- Labels live in the PWA: Star/ดาวรุ่ง (Echo BCG-UX-5; owner-confirmed 4 December 2026), Cash Cow/วัวเงินสด, Question Mark/เครื่องหมายคำถาม, Dog/สุนัข, Unclassified/ยังไม่จัดกลุ่ม (⭐ 🐄 ❓ 🐕). 
- Display: badge on the `BorrowerRecord` header (Collection and Borrowers) and on the Collection detail pane. Offline dataset shape v17.
- Placement (Echo, BCG-UX-1 to 7): the badge sits at the right end of the borrower name line as a neutral pill with emoji and label. It is hidden when the category is null, loading, editing or in error, and is not tappable. Reviewed with synthetic data on iPhone 17 Pro Max WebKit, iPad portrait WebKit and desktop Chromium. Not separately reviewed: iPad landscape and the Collection entry.
- No migration, table, column, grant, Terraform or IAM change. Not applicable roles: none, all six are active.

## Checks
| Command | Result |
| --- | --- |
| Forge DEV read-only check, 4 December 2026, project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, database `loan_manager_dev`, as `codex-cloud-read` | `has_table_privilege('mw_app_dev', ...)` SELECT true for `reporting_borrower_matrix_v3` and `reporting_charge_payment_health_v1`; the command identity inherits `mw_app_dev`; full-view SELECT 51 rows, 520 ms first and 294 ms repeat |
| `npm run lint` (Byte) | 0 errors; 1 warning and 1 info in untouched files |
| `npm run typecheck` (Byte) | Pass |
| `npm test` (Byte) | 1544 pass, 1 skipped, 0 fail |
| `bcg-category-lab` with `MW_V4_LAB_URL` on a disposable lab at V158 (Byte, after making the test data-independent) | Pass on a fresh lab. Each code is still compared with the question 378 SQL; the fixed checks are now per-borrower ranges (SH-A `star` or `cash_cow`, SH-B and SH-D `dog` or `question_mark`, the no-loan borrower `null`). After `offline-walk-batch-lab` (4/4) it passed 3/3 again on that contaminated lab. An earlier version failed 3/3 on a contaminated lab (Chase, cohort ranking shift) |
| CI `Development checks`, PR #432, run 47308113730 on `b0b43f5` | Lint and all e2e shards passed (Chromium 3, iPhone WebKit 3, iPad portrait 3, iPad landscape 3). `check` failed one unrelated unit test: `tests/unit/offline-dataset-coordinator.test.mjs` (R195 "a body cut off while it is read", exact `timers.includes(3000)`). Root cause (Byte): `apps/pwa/src/offline-dataset.ts:362` sets the hold to `Date.now()+3000` and `armHold` (:340) re-reads `Date.now()`, so a 1 ms tick on a slow runner records 2999. Fix: the test helper accepts 2901 to 3000 ms at that check, the three "no quiet retry" checks and the harness hold mapping. The file passes 75/75 locally and biome is clean |
| Forge PROD pre-check, 4 December 2026, `loan_manager_prod` on `mw-credit-pg-20261017` as `codex-cloud-read` | `mw_app_prod` has SELECT on `reporting_borrower_matrix_v3` and `reporting_charge_payment_health_v1`; the `command-prod` login inherits `mw_app_prod`; full-view count 30 rows, 574 ms then 296 ms |
| `Database migrations` run 47312400622 on `a40e561` (after PR #432 merged; main reset to `a40e561`) | Failed in rebuild (phase5): the write response omits `bcgCategory` while the read returns `null`. This workflow does not run on pull requests. No successful run with e2e evidence exists: run 47308113730 concluded failure because of the unit flake |
| `Run-Phase5.ps1` at V96 after the correction (Byte) | 3/14 failed before, 14/14 pass after; `npm run lint` 0 errors; `npm run typecheck` pass; focused unit tests 65/65 |
| Chase review of the correction | No defects: the category is carried over only for the same borrower id; an explicit `null` from a read replaces it; `PaymentLights.tsx` merges against the same key; the other `setRecord` calls are not server answers |
| `Test-CI.ps1 -Group phase5` on this tree (Chase; the same five suites as `database.yml`) | Default 14/14, JournalOnly 85/85, AnchorOnly 4/4, ManagementOnly 30/30, SettingsOnly 4/4, exit 0. The other main-only groups (receiving, phase8, migrations) passed on `a40e561` in run 47312400622 and the correction changes none of their inputs |
| CI `Development checks`, PR #433, run 47313998557 on `040f85a` | The R206 e2e case (`collection-read.spec.ts:304`) failed on iPad portrait, iPad landscape and iPhone: it expected a reopened record without the field to hide the badge, but under the keep rule the badge stays and an explicit `null` hides it. Byte updated the case (commit `4298385`); `-g R206` 5/5 locally. The other marks in those shards were pre-existing flaky specs that passed on retry (back-consumers-independent) |
| Echo final UX check (local build, synthetic data; borrower detail via Borrowers and Collection, Collection detail pane; iPhone 17 Pro Max WebKit, iPad landscape WebKit, desktop Chromium) | Placement, hidden states, offline-held display and the forced action-button row OK. Finding BCG-UX-8 (Collection pane on iPhone: a long Thai name squeezed to 4 lines by the full label badge) fixed by Byte: at 480px and below, in `.collection-context` only the emoji shows, with the label kept in the DOM, `aria-label` and `title` (Unclassified keeps its text) |
| Byte after the BCG-UX-8 fix | `npm run lint` 0 errors, `npm run typecheck` pass, focused unit tests 64 pass, R206 e2e case 5/5 projects pass with a new width check |
| `offline-walk-batch-lab` (Byte) | 4/4 |
| e2e `-g R206` (Byte) | 5/5 projects, including mobile-webkit |
| Chase adversarial review | Pass, no product defects. Fence correct (`store.mjs:167` READ ONLY transaction; the walk `borrower-read-store.mjs:51` and the delta use the request client, not a batch client; outside a transaction it fails safe and the field is omitted). The mutation path passes `bcgCategory: null`. Quadrant mapping matches question 378. Offline v17 is fed by the walk and the delta. PWA states and accessibility correct |
| `payment-lights-lab` on baseline `bfe306d` and on this tree (Chase) | Pass, 1/1 each |
| Package `92a22080` CI before PROD (Forge) | `Development checks` run 47315372997 (checks and all e2e); `terraform` run 47200544373 (`cf5ee33d`, no Terraform inputs changed); `Database migrations` run 47313974759; the promotion runner `--check` passed before and after |

## Not run
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- iPad landscape and the Collection entry were not separately reviewed for placement (Echo).
- CI does not run the node lab tests (`bcg-category-lab`, `offline-walk-batch-lab`, `payment-lights-lab` are skipped unless `MW_V4_LAB_URL` is set), so the lab evidence is local only.
- Echo did not check the Thai labels on screen (the language switch failed in Echo's scratch test) or iPad portrait in the final round; iPad portrait was reviewed earlier. In iPad landscape split view, Delete wraps alone onto a second row; this was not compared with baseline.
- No authenticated PROD read, payment, notification or job was made; the PROD verification is read-only and unauthenticated.

## Recovery
Git baseline `bfe306d`; the release baseline is R205 `6f6bea99`. DEV: `dev.activation.before-r206.tfvars` and Hosting `0b7680749ef43ac0`. PROD: `production.activation.before-r206.tfvars` (image `dcb12e71…`) and Hosting `aed4afce9c365b71`. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r206/` and `promotion-receipts/R206-prod-receipt.json`. No SQL, so no database rollback.

## Open questions
None. The owner confirmed the Thai labels on 4 December 2026.

## Remaining work
- Owner acceptance of R206 (pending).
- Known limitations: the read-only borrower heading (sessions without command access) shows no badge; the node lab tests are not run by CI; the Thai labels were not visually checked on screen.

## Closure prune (Dewey, 4 December 2026)
Deleted in the R206 closure pull request; Git keeps them, and every inbound link now points at commit `92a22080`:
- `Change Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md` and `integration-agent/Change Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md` (outside the retention window: R206, R205 and R204 are the three most recent Released).
- The R206 Open section of `project/Documents/Development_Changes.md` (replaced by the R206 follow-up row).

## DEV deployment record (Forge, 4 December 2026 UTC)
Services from `4f3ecac`. Image `mw-credit-app/api@sha256:9d7435fc339852a2073dc1d2f9ed4cc18a1fd068a0f295d5969012fb4c4dbbc6` (Cloud Build `433b1780`, `_MW_RELEASE=R206`). Terraform image-only plan 0/3/0 applied 10:00:11 to 10:00:48Z; re-plan clean. Activation `1796314851375829` to `1796378460374706`. Revisions: read `00117-qj7` to `00118-57z`, command `00134-jsg` to `00135-4gr`, chat `00086-6qd` to `00087-rl6`. Services were not rebuilt for the correction (`services/` unchanged since). Hosting `0b7680749ef43ac0` to `1fa8591aca97bb5f`, then `1fa8591aca97bb5f` to `9bf7beb92bcdc3a5` (release `1796380832117000`, build from `92a22080`).
- Smoke: `/health` reports R206 `4f3ecac` on read, command and chat; build-version R206; borrower record 200 in 0.55 s with `details.bcgCategory` present; 0 ERROR, 5xx, 57014, 25P02 and 42501.
- Rollback: `dev.activation.before-r206` and Hosting `0b7680749ef43ac0`. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r206/`.

## PROD promotion record (Forge, 4 December 2026 UTC)
Owner instruction: "Translation is fine. Push all the way to prod". Package `92a22080` (PRs #432 and #433), baseline R205 `6f6bea99`. An earlier prepared PROD image from `a40e561` (`91937cba…`) was never deployed.
- Image `asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app-prod/api@sha256:d0b59e5d3544ba1cdb38bf3ce73c2721ec52e4207d5e83b544586f18313dfc94` (build `1d5b63cb`, from the package commit).
- CI cited: `Development checks` 47315372997 (checks and all e2e), `terraform` 47200544373 (`cf5ee33d`, no Terraform inputs changed), `Database migrations` 47313974759. Runner `--check` passed before and after.
- Terraform 0/3/0 image-only, plan sha256 `cb563fbf…14b7`, applied 10:42:56 to 10:43:32Z; re-plan clean. Activation `1796316615088738` to `1796381016740025`. Revisions: read `00082-w94` to `00083-vd5`, command `00088-db9` to `00089-qld`, chat `00066-hpb` to `00067-qfr`; notify `00035-4kk` and jobs `00035-6m7` unchanged on `dcb12e71…`.
- Hosting `aed4afce9c365b71` to `ed76abb83bc9e676` (release `1796381099366000`, public version `d7e85581…`, 19 files), 10:44:23 to 10:45:06Z.
- Verification (read-only): `/health` R206 `92a22080` on read, command and chat; unauthenticated requests refused; build-version R206; `sw.js` no-store; since 10:42:56Z 0 ERROR, 5xx, 57014, 25P02 and 42501; Flyway 158, all successful. No authenticated PROD read, payment, notification or job.
- Tag: `R206` (tag object `cf6952c2` on `92a22080`), Release tag workflow run 47319001308.
- Component versions: PWA, read, command and chat R206; notify, jobs and schema V158 R202; agent R205; Grafana R204. `drift --env all`: 0 drift, 11 unverified (credentialed facts not supplied; notify, jobs and schema confirmed separately).
- Rollback: `production.activation.before-r206.tfvars` (`dcb12e71…`) and Hosting `aed4afce9c365b71`. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r206/` and `promotion-receipts/R206-prod-receipt.json`.
