# Change notes — R196 sync speed ("release 2"), 2 December 2026

## Purpose
After R195 removed the false "Borrowers not updated" warnings, the owner asked for the sync itself to be faster. Evidence (the orchestrator's DEV measurement of 2 December 2026, test account, quiet database): one full walk of the four domains took about 118 s, of which 51 s preparing contents, 47 s for the outline pass that computed every chunk a second time and 20 s transferring 11.4 MB uncompressed; a 640 KB chunk gzips to 133 KB. In PROD a 13 s changes-only answer was discarded at the 5 s limit and became a full re-download, and the records reconciliation took a median 24.5 s against a 40 s budget and ran out 7 times between 18 November and 2 December 2026.

Owner instruction of 2 December 2026 (verbatim): "Start release 2, push all the way to prod and notify me when it's done". Scope agreed the same day: keep saves on "changes only" (raise the limits), compute each chunk once (contents with the outline), compress the data responses, larger chunks by a time limit, reconciliation headroom. Release 3 items stay later work.

Team: Archie (design and test plan), Byte (implementation), Chase (verification), Forge (deployment plan), Dewey (records). Echo is not applicable: no user-visible change.

## Changes
Baseline `eb61081` (`main`, R195 closed); implementation commit `8a3fb5e1` (local, branch restarted from `main`). Read, command and notify handlers, shared service libraries and the PWA coordinator; no SQL, Terraform source, IAM, secret, dependency or lockfile change.
- Walk chunks carry their values (`services/business/offline-dataset-chunks.mjs`, `services/business/offline-dataset-delta.mjs`, `services/api/offline-dataset-delta.mjs`): for a client that declares `inlineValues` (R194 and R195 already do) and sends an empty `need`, each chunk is computed once and packed by `WALK_PACK`: 3000 ms, 1.5 MB, 4096 values and 64 pages, with hard limits of 8192 values and 3 MB; a day change's targeted rows count against the budget; a single page over the inline caps is answered with the page-count chunk instead. A request with a non-empty `need`, and any client that does not declare `inlineValues`, keeps the manifest-and-need path with the page counts (records 32, collection 2, cash 16, management 8). No client change was needed.
- Larger delta limits (`offline-dataset-delta.mjs`): `INLINE_VALUE_COUNT` 2048 to 8192; `INLINE_VALUE_BYTES` 512 KB to 4 MB; `TARGETED_LIMITS.milliseconds` 5000 to 15000 (`targeted_time` now means 15 s); `DELTA_REQUEST_DEADLINE_MS` 18000: after a refused delta the fallback chunk in the same request packs only until the deadline (at least one page).
- Compression (`services/lib/http-boundary.mjs`, and the three senders `services/payment-command/handler.mjs`, `services/api/read-handler.mjs`, `services/notifications/handler.mjs`): gzip (Node zlib, default level) for an answer of at least `COMPRESS_MIN_BYTES` (1024) when `Accept-Encoding` lists gzip with a non-zero q; `Content-Encoding: gzip`, the compressed `Content-Length` and `Vary: Origin, Accept-Encoding` on compressed answers only (others keep `Vary: Origin`); not applied to receipts, images or the chat stream.
- Reconciliation headroom (`offline-dataset-delta.mjs`): `RECONCILE_BUDGET_MS` 40000 to 35000 per request; a pass that reaches the budget keeps its place in instance memory (`RECONCILE_RESUME_MS` 5 minutes, `RECONCILE_RESUME_MAX` 2) and answers the existing `result:'unavailable'` with `resumable:true`; at least one chunk is read per request; the `offline_reconcile` log line gains `resumable` and `resumed` where they apply. The client (`apps/pwa/src/offline-dataset.ts`) asks again at once, `RECONCILE_CONTINUE_MAX` 2; a third resumable answer fails the pass as before. No new request field.
- PWA timer (`apps/pwa/src/offline-dataset.ts`): the 25 s request timer ends once the answer is parsed and is armed again only around a need request. Protocol 2 (first download) only gains compression.
- Tests (Byte): unit `inline-values-caps`, `offline-dataset-delta`, `offline-dataset-protocol`, `http-boundary`, `contract-surface`, `cors-wake-deadline`, `offline-dataset-coordinator`; labs `tests/integration/offline-delta-v4-equality-lab.test.mjs` and `offline-reconcile-lab.test.mjs`; `tests/integration/payment-command-api-independent.test.mjs` (its `Vary` assertion accepts either value by `Content-Encoding`); new e2e `tests/e2e/dataset-gzip-independent.spec.ts` with `tests/e2e/fixtures/dataset-gzip.html`.
- Records (Dewey): [Solution design](../project/Documents/Solution_Design.md) (offline sync paragraph), [PWA data model](../project/Documents/PWA_Data_Model_Overview.md), [Read service](../docs/Development_Read_Service.md) (page caps, targeted limit, inline caps, new Inline walk chunks and Compression bullets, Reconcile, delta refusals), the PWA application dictionary (`offline_datasets/preparation` and `offline_datasets/incremental`, through the helper) and the R196 row in [Development changes](../project/Documents/Development_Changes.md).
- Acceptance planned on DEV after deployment (orchestrator): the same full-walk timing, target about 60 s, accept at 75 s or less with zero need requests, gzip on every data answer over 1 KB and a reconciliation match on all four domains. Stop on any mismatch, `manifest_changed` or timeout event, a chunk request over 20 s, an instance restart, or a walk over 100 s.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint` | 0 errors; 1 warning and 1 info, the same as `main` | `8a3fb5e1` |
| Byte | `npm run typecheck` | Pass | `8a3fb5e1` |
| Byte | `npm test` | 1489 pass, 1 skipped | the identical tree before the commit |
| Byte | Six server test files, each repeated | 10 of 10 each | the identical tree before the commit |
| Byte | New coordinator tests repeated; the whole coordinator file repeated | 50 of 50; 3 of 3 | the identical tree before the commit |
| Byte | Playwright `desktop-chromium`, 16 specs | 183 passed | the identical tree before the commit |
| Byte | Playwright `mobile-chromium`: `dataset-gzip-independent` | 1 passed | the identical tree before the commit |
| Byte | Labs on a disposable PostgreSQL 18 (V156), `--test-concurrency=1` | 13 pass, 2 skipped (clock lab). Packing equality for all four domains (chunk counts need / one page / default / huge: records 2/55/1/1, collection 5/10/1/1, cash 10/153/3/1, management 3/22/1/1); delta inline equals need (524 values); split reconciliation equals one request (records 4, collection 6, cash 10, management 3 requests); a write between the parts gives `stale` | the identical tree before the commit |
| Chase | To be added | | |
| CI | To be added: pull request `Development checks` run | | |
| Deployment | To be added: DEV and PROD records and the DEV acceptance timing | | |
| Dewey | `npm run check:docs`; dictionary `update --apply`, `index` and `validate` | 0 failures and 0 warnings; dictionary update, index and validate without errors | working tree on `8a3fb5e1` |

## Not run
By Byte: the WebKit projects; the wide Playwright suite; `npm run build`; `payment-command-api-independent`; the clock lab (2 skipped). A skipped check is not a pass. Chase's entries to be added.

## Recovery
Git baseline `eb61081` (R195 closed, tag `R195`); reverting `8a3fb5e1` restores the earlier limits, walk path and uncompressed answers. No SQL and no backup. DEV and PROD each re-apply their `before-r196` activation file (an image-only plan) and the previous Hosting version, as named in the DEV and PROD records once written. Compression adds a `Vary` value but no stored state.

## Open questions
- Owner acceptance of R196 in PROD (the first real use), written into the next closure or product pull request.

## Remaining work
Verification (Chase), the pull request and CI, DEV deployment and acceptance timing, PROD promotion, the closure records and the owner notification. Release 3, owner-agreed and not part of this batch: the cause of the reconciliation mismatches, payment drafts, the forecast, payment details and batching. The R195 known limitations stay open: the screen-level wall-clock timers can still show a warning on return from the background, and two checks without a source version can still overlap in the server's walk lane.
