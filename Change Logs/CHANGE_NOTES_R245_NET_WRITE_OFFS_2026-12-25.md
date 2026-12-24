# Change notes — R245 principal write-offs net of the losses paid back, 25 December 2026

## Purpose
The owner did not want a separate "Loss recovered this month" line for something that rarely happens, and chose "Release net write-offs" on 25 December 2026 (Bangkok): one write-offs line, net of what was paid back. Batch state: built and tested, not deployed.

## Changes
- `apps/pwa/src/Dashboard.tsx`, `CashWorkspace.tsx`, `ManagementAnalytics.tsx`: the write-offs lines show the server's net figure and the "Loss recovered" lines are removed, so gross profit − expenses − write-offs = net profit on screen. When more came back than was written off, the line reads "+฿100" in green, like a net expense credit (R194).
- `apps/pwa/src/loss-figures.ts`: `withGrossWriteOffs` is removed; `recoveryHidden` serves the loan record only.
- Unchanged: the database, the services (they still send the gross and recovered figures), Metabase, and the loan, charge and offline records, which still name a loss paid back.
- Tests: `tests/unit/loss-figures.test.mjs`, `tests/e2e/phase5-final-ui-independent.spec.ts` (net figure, no recovered line, net recovery).
- Documents: Solution Design, PWA Data Model Overview, Development Read Service, Development Changes, Release Tracker.

## Checks
| Command | Result |
| --- | --- |
| `npm run typecheck`; `npx biome lint` | Pass; no error |
| `node --test tests/unit/*.test.mjs` | Pass, 1,739 tests, 0 failures (before a comment-only edit of `loss-figures.ts`; its own 4 tests and the type check repeated after it) |
| `npx playwright test tests/e2e/phase5-final-ui-independent.spec.ts -g "Page7 Dashboard source formats"` on desktop-chromium and mobile-chromium | Pass, 2 of 2; the phone page looked at |
| Independent review by Chase | No money defect: the server figure is net on the three pages, for the month and the lifetime; three wording findings fixed |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- The three pages signed in on PROD: the owner sees them after the app updates.

## Recovery
Redeploy the previous Hosting version (R244). No data to undo.

## Open questions
None.

## Remaining work
Release to PROD, then the closure records.
