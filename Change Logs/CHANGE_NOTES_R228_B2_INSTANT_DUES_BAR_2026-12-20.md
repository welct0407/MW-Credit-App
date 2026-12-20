# Change notes — R228 B2 Today's Dues bar shows at once, 20 December 2026

## Purpose
The rest of the Dashboard paints its saved copy at once, but the Today's Dues bar showed "Loading…" until every /api/collection page had come back from the network. Owner authority: "start R228. push all the way to prod" (20 December 2026). Batch state: built; uncommitted on `a24c348f`, nothing deployed.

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

## Remaining work
- Commit, push and deploy with R228 (orchestrator and Forge).
- Chase's verification.
