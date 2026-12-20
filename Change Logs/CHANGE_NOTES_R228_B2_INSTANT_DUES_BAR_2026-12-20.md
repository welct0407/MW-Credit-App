# Change notes — R228 B2 Today's Dues bar shows at once, 20 December 2026

## Purpose
The rest of the Dashboard paints its saved copy at once, but the Today's Dues bar showed "Loading…" until every /api/collection page had come back from the network. Owner authority: "start R228. push all the way to prod" (20 December 2026). Batch state: Released to DEV and PROD on 20 December 2026.

## Changes
- [`apps/pwa/src/read-cache.ts`](../apps/pwa/src/read-cache.ts): new read policy `'cache-only'`.
  - It returns the saved copy alone, with the same checks the cache-first paint uses: scope, read and cache revisions, not cancelled.
  - The saved copy is the cached response, else the offline dataset, whose cursor pages come from the local bundle.
  - No network request, no save, no header activity and no failure mark. It rejects ("No saved copy") when nothing valid is saved.
- [`apps/pwa/src/collection-progress.ts`](../apps/pwa/src/collection-progress.ts), still free of imports:
  - `readProgressTwice` runs a saved pass and the network pass together.
    - The saved figure shows only while nothing is shown yet and the network has not answered. That is checked right before it shows, as read-cache's settled guard does.
    - The network figure replaces it.
    - A network failure keeps any figure on screen. The figure is unavailable only when nothing is shown and nothing is saved.
  - `bangkokDay` gives the Bangkok business day.
  - A session memory holds one entry: the last figure, keyed by scope and day (`rememberCollectionProgress`, `rememberedCollectionProgress`, `forgetCollectionProgress`).
- [`apps/pwa/src/Dashboard.tsx`](../apps/pwa/src/Dashboard.tsx):
  - `loadProgress` uses `readProgressTwice`: the saved pass reads with `'cache-only'`, and the network pass keeps the quiet read as before.
  - The first render takes the remembered figure for the scope (the offline owner namespace and the read origin) and today's Bangkok business day, so a revisit never shows "Loading…".
  - A new business day reads nothing from memory.
  - I chose a policy over an `onCached`-driven reader because every page, not only the first, must come from saved data before the network answers. A comment in the code says so.
- [`apps/pwa/src/live-main.tsx`](../apps/pwa/src/live-main.tsx): sign-out forgets the remembered figure, next to the avatar photos. Another user's scope never matches it either.
- Tests:
  - [`tests/unit/collection-progress.test.mjs`](../tests/unit/collection-progress.test.mjs), new cases for:
    - the saved figure first, then the network figure;
    - saved data never painting over a network answer;
    - a remembered figure not replaced by saved data;
    - failure rules: kept after saved or memory, unavailable only with nothing at all;
    - a replaced or cancelled load;
    - whole reads per source;
    - the memory's scope, day, replacement and forgetting;
    - the Bangkok day boundary.
  - [`tests/unit/read-cache-http-failure.test.mjs`](../tests/unit/read-cache-http-failure.test.mjs): `'cache-only'` returns the valid saved copy without a fetch. It rejects with nothing saved, with an obsolete revision, with no repository, and when cancelled.
  - [`tests/e2e/payment-sheet-independent.spec.ts`](../tests/e2e/payment-sheet-independent.spec.ts), three new tests:
    - the bar shows from the saved Collection page while every /api/collection read is held (after a reload, so the memory is empty), as F11 does for /api/dashboard;
    - a revisit never shows "Loading…" (a MutationObserver watches the card while the reads are held);
    - a failed network read after a refresh keeps the figure.

## Checks
All results come from the uncommitted working tree on `a24c348f` (Byte).

| Command | Result |
| --- | --- |
| `npm run lint` | Pass; 1 warning and 1 info, both existing and outside this batch |
| `npx tsc --noEmit -p .`, `-p tsconfig.e2e.json`, `-p tsconfig.services.json` | All pass |
| `node --test tests/unit/collection-progress.test.mjs tests/unit/read-cache-http-failure.test.mjs tests/unit/read-cache-dataset-replay.test.mjs` | 38 pass, 0 fail |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts -g "Dashboard" --project=desktop-chromium` | 6 passed (the three B1 tests and the three new ones) |
| The same on `--project=mobile-webkit` | 6 passed |
| The three new tests against HEAD's `Dashboard.tsx` (desktop-chromium), to confirm they detect the old behaviour | 3 failed as expected; the working-tree file was restored |

## Not run
- The wide Playwright suite; the pull request's `Development checks` run is the broad run.
- Other projects (tablet, iPad), and the F11 test in `phase5-borrower-independent.spec.ts`. That test asserts only that no "Loading" remains after its held dashboard read is released, which this change cannot make worse.

## Recovery
- Git baseline is `a24c348f`. Revert the batch commit to undo it.
- PWA only: no SQL, service or data change. The memory lives only in the page; a reload clears it.

## Open questions
None.

## Review findings (Echo)
- UX-R228-B2-01, the Recovered row appears or disappears when the network answer arrives: accepted as it is (orchestrator). The saved pass normally already knows the amount, so the row seldom changes.
- UX-R228-B2-02: deferred (orchestrator); no change in R228.

## CI failure on `ceac7439` (Byte)
- **Failure.** PR #483's e2e shard 2/3 (run 50649031423) failed `header-activity-independent.spec.ts` "tapping refresh shows the percentage and bar and no activity label…" on mobile-chromium. Line 111 read `["Loading…"]` on both attempts.
- **Cause, from timed page logs of 5 failures in the loop below:**
  - Every "Loading…" appeared 290–420 ms after the test's own `page.reload()`, before the tap. Three came about 4.5 s before the tap. In the other two, the tap waited for the button, which stays disabled while the header spins.
  - The label comes from the reload's startup spin: session restore, then the Dashboard and preference reads.
  - Under six parallel Chromium workers that spin passes 200 ms. R133 then correctly shows "Loading…".
  - The recorder counts from the reload. The test's precondition (the time shows) can pass inside the spin's 200 ms delay.
  - After the tap, the product behaved as specified in every failure:
    - all five data domains stayed queued behind the held `/api/dashboard` read, so `domainsPending` stayed true;
    - `seenPending` latched;
    - the bar held, and no label showed.
  - No `'cache-only'` or network progress read ended the tap sync early. Those reads are quiet: no header activity and no dataset event.
  - R228's saved progress pass adds IndexedDB work beside the startup reads, which can lengthen the startup spin on a loaded runner. That explains the higher failure rate, but it is no product defect.
- **Fix (test wait only).** Before the tap, the test now waits for the refresh button to stop spinning (`aria-busy` not `true`) and for no activity label. It then clears the recorder, so the assertions cover the tap only. The assertions themselves are unchanged.
- **Negative check.** With `SyncStatus.tsx` temporarily ending the tap bar 300 ms after its domains were seen pending, the fixed test failed at the same assertion, 2 of 2. The file was then restored.
- **Checks**, on the working tree on `ceac7439`:

| Command | Result |
| --- | --- |
| `npx playwright test tests/e2e/header-activity-independent.spec.ts -g "tapping refresh" --project=mobile-chromium --repeat-each 12 --workers 6 --retries 0`, before the fix | 2 of 12 failed (5 of 12 in an instrumented rerun) |
| The same after the fix | 12 passed, 0 failed |
| The same on `--project=desktop-chromium`, before and after | 12 skipped: the spec runs on phone projects only (its `beforeEach`) |
| `npx playwright test tests/e2e/header-activity-independent.spec.ts --project=mobile-chromium --project=desktop-chromium` | 5 passed, 5 skipped |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts -g Dashboard`, on desktop-chromium, mobile-chromium and mobile-webkit | 18 passed |
| `npm test` | 1696 tests: 1695 pass, 0 fail, 1 skipped |
| `npm run lint`; `npx tsc --noEmit -p .`, `-p tsconfig.e2e.json`, `-p tsconfig.services.json` | Pass (the existing 1 warning and 1 info) |

- **The 50 ms test, test part.** "a Dashboard read that answers in about 50 ms never shows a label" had the same exposure: it measured the reload's own startup spin. Under the same loop it failed 3 of 12 with `["Loading…"]`. On the orchestrator's decision it now waits for the startup spin to end, opens More, waits again, clears the recorder and measures the Dashboard re-read on the return (a remount). A route counter proves the re-read happened. The assertions are unchanged.
- **The 50 ms test, product defect.** The new test still failed, 1 of 12 (8 of 24 in an instrumented rerun). Timed logs showed a real R133 defect in the header label:
  1. The startup label (shown about 55 ms) was covered by the first-download progress bar.
  2. Its 600 ms hold stayed armed, hidden under the bar.
  3. Any spin starting inside that hidden hold showed "Loading…" at once, skipping the 200 ms delay. More's 36 ms spin flashed it, and so did the 50 ms Dashboard re-read.
- **Product fix.**
  - [`apps/pwa/src/header-activity.ts`](../apps/pwa/src/header-activity.ts): `settleActivity` takes `covered`. While the progress bar covers the cell, nothing is shown or held. A spin still running when the bar ends waits the delay.
  - [`apps/pwa/src/SyncStatus.tsx`](../apps/pwa/src/SyncStatus.tsx): `useSettledActivity` passes `covered` as `visible && syncing`, which is exactly when the bar renders. Before the session is ready, the label is unchanged.
  - [`tests/unit/header-activity.test.mjs`](../tests/unit/header-activity.test.mjs): one new case. It fails against HEAD's `header-activity.ts`, 9 pass and 1 fail.
- **Negative check (50 ms test).** With the 200 ms delay temporarily set to 0, the new test failed 2 of 2 at the label assertion. The file was then restored.
- **Checks after the product fix:**

| Command | Result |
| --- | --- |
| `-g "about 50 ms" --project=mobile-chromium --repeat-each 12 --workers 6 --retries 0` | 12 passed (24 of 24 in a second run with `--repeat-each 24`) |
| `-g "tapping refresh"`, the same loop | 12 passed |
| The full header-activity spec, mobile-chromium and desktop-chromium | 5 passed, 5 skipped |
| `payment-command.spec.ts` and `offline-hidden-sync-independent.spec.ts` (the other specs that read the sync cell), on desktop-chromium, mobile-chromium and mobile-webkit | 55 passed, 2 skipped |
| `npm test` | 1697 tests: 1696 pass, 0 fail, 1 skipped |
| `npm run lint`; `tsc` on `.`, e2e and services | Pass (the existing 1 warning and 1 info) |

## Remaining work
Done: Released with R228 on 20 December 2026; the promotion record, pins and rollback are in the [R228 PROD promotion record](CHANGE_NOTES_R228_B1_CLOSED_APP_BADGE_2026-12-20.md#prod-promotion-record-forge-20-december-2026-utc). Still open: owner acceptance of R228.
