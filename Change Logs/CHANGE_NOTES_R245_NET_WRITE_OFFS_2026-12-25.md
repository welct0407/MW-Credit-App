# Change notes — R245 principal write-offs net of the losses paid back, 25 December 2026

## Purpose
The owner did not want a separate "Loss recovered this month" line for something that rarely happens, and chose "Release net write-offs" on 25 December 2026 (Bangkok): one write-offs line, net of what was paid back. Batch state: Released to PROD on 24 December 2026 (UTC; PR #519, tag `R245`).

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
| PR #519: `Development checks` 51634493054 | Pass, all Chromium, iPhone and iPad shards; terraform by evidence from run 51630101567 |

## Not run
- The three pages signed in on PROD: the owner sees them after the app updates.

## Recovery
Redeploy the previous Hosting version (R244). No data to undo.

## Open questions
None.

## Remaining work
Owner acceptance.

## PROD promotion record (main session, 24 December 2026 UTC)
Owner instruction: "Release net write-offs", answering the proposal to release it to PROD as R245. No SQL, service change, financial write, forced notification or job run.
- Freeze: `main` `a6c1ce95ad05fba8064a1031115f68b76e10c3c4` (PR #519, tested head `d6fe5dc2`, identical tree), 17:40:47Z; baseline R244 `69937fe5`. Services, Hosting and schema V176 read back unchanged since R244 (17:41:28Z).
- Hosting: generic-v1 frontend-only, `--check` passed, applied 17:41:51Z to 17:42:30Z.
- Verification: both origins serve R245 and the published entry file equals the built one; the removed label is in no built file; the live "Cash Dashboard" view's net write-offs and net profit agree with gross profit − expenses − write-offs.
- Evidence (private): `promotion-packages/r245p/` in the operator bucket; receipt `promotion-receipts/R245-prod-receipt.json`.

## Tag record
Tag `R245` on `a6c1ce95ad05fba8064a1031115f68b76e10c3c4`, created by the Release tag workflow ([run 51636804884](https://github.com/welct0407/MW-Credit-App/actions/runs/51636804884)).

## Closure records
R245 Released, R246 Open, next unused R247. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `a6c1ce95`: `Change Logs/CHANGE_NOTES_R242_GRAFANA_REVIEW_MUSE_AND_STAGE_TIMES_2026-12-23.md`.
