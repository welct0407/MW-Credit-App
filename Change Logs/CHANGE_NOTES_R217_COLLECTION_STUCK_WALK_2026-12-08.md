# Change notes — R217 collection stuck after a torn walk, 8 December 2026

## Purpose
The owner's PROD troubleshooting file of 8 December 2026, 12:14 Bangkok, showed the header "Collection not updated" continuously on the owner's iPhone (R216 build) while every other domain was fine: the collection domain failed each cycle at the apply stage with a stored partial walk, after the source data changed during a multi-chunk walk. R217 stops a locally unapplicable walk chunk from being retried forever.

Authority: owner instruction of 8 December 2026 (Asia/Bangkok), "fix it and push to prod / engage the team to work on it", scoped PROD approval for this fix (expected PWA Hosting only, DEV first, then PROD).

## Changes
- `apps/pwa/src/offline-dataset.ts`: when a chunk after the first cannot be applied onto the saved partial, the partial is forgotten and the domain's walk restarts once from the start. The restart is quiet: one `dataset-retry` event, counted as a failure in diagnostics, and it does not use the R163 quiet retry; a second failure shows in the header with back-off. A first-chunk failure never restarts, and a Full sync stays forced across the restart. A phone already stuck heals on its first check after the deploy.
- Same file, second defect: a partial patched in memory is never saved or resumed after a failure, so the walk resumes from the durable cursor and no row is duplicated; the flag is cleared after a successful commit.
- `tests/unit/offline-dataset-coordinator.test.mjs`: cases A to D.
- Root cause: `borrowerUpcomingEvents` appends at `[key,'previews',<index>,'items']`; the index comes from the current chunk but `previews` came from an earlier chunk, so after source changes the append throws "Invalid dataset patch" (code `client`, stage `apply`) and every retry resumed the same cursor. Only collection has index paths.
- `apps/pwa/src/ReviewWorkspace.tsx` (Byte, `94982a64`): fixes a real R215 race, independent of R217, found when PR #456's first `Development checks` run failed on the iPad landscape WebKit shard l3 in `tests/e2e/review-independent.spec.ts:213`. The Review list and item reads paint the saved IndexedDB copy (`readCachedJson` `onCached`) while the network answer has not settled; a 503 never settles it and a local answer does not bump the revision, so after an item was answered a late saved copy could put back the old count ("Review, 5 to do") or the open detail. Now the saved list copy paints only while no list is shown, and the saved item copy only while that item's detail is not shown.
- No server, SQL, infrastructure or visible text change; scope is PWA Hosting only. Echo: not applicable.
- Records: this note, `project/Documents/Development_Changes.md`, `project/Documents/Release_Tracker.md`, the offline sync paragraph in `project/Documents/Solution_Design.md`.

## Checks
| Command | Result |
| --- | --- |
| biome lint | Pass (exit 0), `580fb49e` |
| typecheck | Pass (exit 0), `580fb49e` |
| coordinator unit test | Pass, 79/79 (adds cases A to D), `580fb49e` |
| other offline unit files | Pass, 196/196, `580fb49e` |
| `npm test` | 1574 of 1575 pass, `580fb49e`; the one not counted is `tests/unit/chat-schema-digest.test.mjs:47`, a pre-existing skip unless `MW_CHAT_DIGEST_PORT` is set, unrelated to R217 |
| `vite build --mode synthetic` | Pass (exit 0), `580fb49e` |
| Chase adversarial review of `13226720..580fb49e` against Archie's design | Pass, no defects: the R195 `cut` is still computed before any await; non-poisoned failures are unchanged (R163, R195, `changedRetries`, R064, media, `failedDomains`); the restart is bounded because `walkRestarts` is cleared only in `succeeded()`; `forceWalk` survives a restart |
| Chase extra scenarios (scratch copy of the harness, `node --test`) | Pass, 8/8, `580fb49e`. S1: after case B an explicit tap walks once and fails visibly with no silent restart, and a later success clears all state. S2: a Full sync stays forced through the restart and commits. S3: offline at the poisoned chunk makes no requests and no failure; back online it restarts and commits. S4: hidden makes no requests (code reading only) |
| Review race repro on `86125ba2`, before the fix: `npx playwright test tests/e2e/review-independent.spec.ts:213 --project=desktop-chromium --project=mobile-chromium --repeat-each=8 --retries=0` | Fail, 6 of 16 runs |
| Same command after the fix | Pass, 16 of 16, `94982a64` |
| biome lint, typecheck, Review unit tests, whole `review-independent.spec` on Chromium | Pass: exit 0, exit 0, 24/24, 10 passed and 2 skipped, `94982a64` |
| PR `Development checks`, first run 47996542582 on `86125ba2` | Fail on the iPad landscape WebKit shard l3 only (`review-independent.spec.ts:213`, the R215 Review race above); everything else passed |
| PR `Development checks`, next run on `94982a64` | Pending |

## Not run
The wide browser suite is left to the pull request's `Development checks` run (lean check routine). Echo's visual check is not applicable. WebKit for the Review fix is left to PR CI, because the browser is not installed in this session. No server, SQL or Terraform check, because none changed. Not verified: a fresh poisoning after a success getting its one restart again; this rests on reading `succeeded()`, not on a test.

## Recovery
Redeploy the previous (R216) PWA Hosting version recorded in the PROD Hosting entry of the [Environment Inventory](../project/Documents/Environment_Inventory.md), or revert the R217 code commit; nothing else changed, so no database or service recovery is needed.

## Open questions
None so far.

## Remaining work
Design (Archie), change and tests (Byte), verification (Chase), DEV deploy and PROD promotion with its record (Forge), owner acceptance.

## PROD promotion record
To be filled by Forge.
