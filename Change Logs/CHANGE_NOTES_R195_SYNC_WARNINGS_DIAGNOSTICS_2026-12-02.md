# Change notes — R195 sync warnings and diagnostics ("release 1"), 2 December 2026

## Purpose
The owner reported from PROD R194 on 2 December 2026 that the header kept showing "Borrowers not updated" and that syncs ran 104 to 297 s. Evidence: the owner's PROD troubleshooting file of 2 December 2026 14:17 (Asia/Bangkok, R194, iPhone) and the PROD request logs for 14:03 to 14:17 show 7 of 13 client events `manifest_changed`, two 158 s timeouts after the app was in the background, check cycles of 104 to 297 s, 205 dataset requests and 758 s of server time, and walk-lane waits up to 16 s; PROD also answered 24 reconciliation requests `stale` that were counted as checked between 18 November and 2 December 2026.

Owner instructions of 2 December 2026 (verbatim): "Yes, start release 1", then "Push all the way to prod". Under the [Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion) the second covers DEV first, then PROD promotion, with the required backups and records. Owner decision of the same day inside the scope: Management follows an own write only while a Management screen is open (a narrowing of R140).

Team: Byte (implementation), Chase (verification), Forge (deployment plan), Dewey (records); roles of Archie and Echo to be added if used.

## Changes
Baseline `45947b1` (`main`, R194 closed); implementation commit `3404772` on `claude/sync-errors-performance-hyxrsi`. PWA and read, command and chat services; no SQL, Terraform source, IAM, secret, notify or jobs change; no backup needed.
- Need round trip (`apps/pwa/src/offline-dataset.ts`): a newer server answer is adopted (`NEED_ADOPT_MAX` = 3 per check) instead of failing with `manifest_changed`; a need request that completes a walk chunk sends no change cursor.
- Quiet re-queue (`offline-dataset.ts`): a request cut off by the app going to the background (timer 5000 ms late on the 25 s request timer, 50 s for a reconciliation, or a phone page really hidden) is queued again with its partial and no failed state, warning, back-off or R163 quiet retry; `DATASET_SUSPEND_MAX` = 3 in a row per section; recorded as a `dataset-retry` event `0 suspended <ms>ms`. On a hidden phone a cut-off section is not asked again until the page is shown; a reconciliation treats the case as skipped.
- One walking section at a time (`offline-dataset.ts`): light checks still two at a time; the section a screen waits for takes the next turn; on a first download the four data domains walk one after another with notifications beside them.
- Management confirm (`offline-dataset.ts`, `read-cache.ts`, `dataset-refresh.ts`): `noteDatasetDomainUsed(domain)` returns a release function; an own write confirms Management only while a Management view is subscribed or mounted; a view opened later runs the owed check; the 30 s poll is unchanged.
- Reconciliation (`offline-dataset.ts`, `client-events.ts`): `stale` or `changed` is not counted as checked; asked again after `RECONCILE_STALE_RETRY_MS` (5 minutes), at most `RECONCILE_STALE_MAX` (6) per 06:00 or 18:00 slot; one new client event `reconcile-unchecked` (code is the domain) at the cap; the pass returns early when every open domain waits on its retry.
- Client diagnostics (`offline-dataset.ts`, `troubleshooting-collect.ts`, `troubleshooting-report.ts`): `dataset-failed` and `dataset-retry` carry `<status> client <ErrorName> <stage> <ms>ms` (stage `local`, `token`, `request`, `body`, `need`, `apply` or `save`; the name is `Error` unless it is 1 to 40 letters; no message text); troubleshooting schema 3, additive, adds per domain `interruptions`, `lastErrorName`, `lastErrorStage`, `lastTimings` and `slowest` (both timing objects: `waitMs`, `bodyMs`, `needMs`, `applyMs`, `saveMs`, `needRounds`, `adopted`; `slowest` adds `at` and `kind` of `unchanged`, `delta`, `day`, `walk`, `failed` or `other`).
- Decrypt CLI (`scripts/troubleshooting/decrypt.mjs`): prints a second, four-space-indented line per domain only when `lastTimings` exists; output for schema 1 and 2 files is byte-identical.
- Server log (`services/business/offline-dataset-delta.mjs`, `offline-dataset-chunks.mjs`): INFO `offline_delta_refused {domain, kind, reason, ms, table?, sqlState?}` when a changes-only answer is refused and the request walks; `kind` is `records`, `row` or `day`; `reason` is one of 22 fixed codes; `table` is only a fixed source-table name, never a row key; written only when a delta was applicable (management on the same day, or collection and cash without `rowDeltas`, log nothing); when a row delta and then a day change were both tried, the last attempt is logged. The 5 s targeted limit now throws `targeted_time`; `targeted_limit` stays for counts.
- Tests (Byte): `tests/unit/offline-dataset-coordinator.test.mjs`, `offline-dataset-delta.test.mjs`, `troubleshooting.test.mjs`, `read-cache-dataset-replay.test.mjs`, and one new test in `tests/e2e/dataset-replay-independent.spec.ts`.
- Records (Dewey): [Solution design](../project/Documents/Solution_Design.md) (troubleshooting paragraph, offline sync paragraph, UX-HSYNC-05), [PWA data model](../project/Documents/PWA_Data_Model_Overview.md), [Read service](../docs/Development_Read_Service.md) (reconcile line and the new "Delta refusals" bullet), [Development](../docs/Development.md) (decrypt CLI), [PWA delivery](../docs/Development_PWA_Delivery.md) (client events), the PWA application dictionary (`hybrid_read_cache/behavior`, `offline_datasets/preparation`, `offline_datasets/incremental`, through the dictionary helper; the helper rewraps the long strings of that file) and the R195 row in [Development changes](../project/Documents/Development_Changes.md).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint` | 0 errors; 1 warning and 1 info, the same as `45947b1` | `3404772`, clean tree |
| Byte | `npm run typecheck` | Pass | `3404772`, clean tree |
| Byte | `node --test` on the six focused unit files | 136 pass | `3404772`, clean tree |
| Byte | `npm test` | 1466 pass, 1 skipped | working tree before the commit |
| Byte | `npm run check:docs` | 0 failures | working tree before the commit |
| Byte | Playwright `desktop-chromium` only: `dataset-replay-independent` 17/17, `payment-command` 17/17, `reconcile`, `data-check`, `full-sync`, `offline-delta`, `offline-hidden-sync`, `refresh-hold` 40/40 | Pass | working tree before the commit |
| Chase | To be added from Chase's verification report | | |
| CI | To be added: pull request `Development checks` run | | |
| Dewey | `npm run check:docs`; dictionary `index` and `validate` | To be added | working tree on `3404772` |

## Not run
By Byte: the wide Playwright suite; the WebKit and Pixel projects; `npm run build`; the `tests/integration/` labs. A skipped check is not a pass; the CI run is the one broad run. Further entries to be added with Chase's report.

## Recovery
Git baseline `45947b1` (R194 closed); reverting `3404772` restores the earlier sync behaviour and troubleshooting schema 2. No SQL and no backup. Hosting rollback and the previous service images are named in the DEV and PROD records below once written.

## Open questions
- Owner acceptance of R195, written into the next closure or product pull request.

## Remaining work
DEV and PROD deployment and verification, the closure records, and owner acceptance. Known limitation: the cause of delta refusals in PROD is unknown until the new `offline_delta_refused` log line has run there. Later releases, owner-agreed and not part of this batch: release 2 raises the delta limits, computes each chunk once, adds response compression, larger Collection chunks with a time limit and reconciliation headroom; release 3 covers the cause of the reconciliation mismatches, payment drafts, forecast, payment details and batching.
