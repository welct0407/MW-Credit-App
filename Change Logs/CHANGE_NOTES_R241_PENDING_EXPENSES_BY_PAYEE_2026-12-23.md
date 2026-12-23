# Change notes — R241 expenses pending payment by payee, 23 December 2026

## Purpose
Owner request of 23 December 2026: "in R241, i want to add a sub-page or filter button in Expenses page to only show expenses pending payment, group by payee." The R141 pending filter was reachable only from Cash Movement and a borrower, and left out referral rebates, which are all that is pending in PROD today (a read-only count found no pending manual expense). Batch state: in development; the owner authorized DEV ("push to dev and let me check in dev"); PROD is not authorized.

## Changes
- `services/business/expenses.mjs` (used by the command service): the expense list takes `payment=unpaid`: manual expenses pending payment plus referral rebates with an amount still pending. Its total adds the pending amounts. `payment=pending` is unchanged, because it must equal the Cash Position and borrower totals. The comment in `services/payment-command/handler.mjs` names the new value.
- `apps/pwa/src/ExpenseRecords.tsx`, `expense-groups.ts` (new), `live-style.css`: a Pending payment button under the Expenses heading opens the filtered list, grouped by payee with the amount still owed to each, largest first and rows without a payee last. A part-settled rebate shows what is left. The list opened from Cash Movement is grouped the same way. It asks for 100 rows; group totals show only when the whole list is on one page.
- `apps/pwa/src/offline-dataset.ts`: the saved copy answers `payment=unpaid` the same way.
- The filter bar's Clear button stays at the bar's right edge without browser default styling; the Referrers "Owed rebates" bar shares the style. An empty filtered list prints one sentence instead of two.
- Unit, integration and browser tests for the above.
- No SQL, configuration or dependency change.

## Checks
| Command | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npx biome lint` | Exit 0; one warning and one info in files not changed here |
| `npm test` | 1,723 pass, 0 fail, 1 skipped |
| `npx vite build --mode synthetic` | Pass |
| `rebate-settlement-independent` and `pending-expense-independent` on PostgreSQL 18.6 at the migration head | 13 of 13 and 5 of 5 pass |
| Six related browser specs, expense, rebate and owed tests, `desktop-chromium` | 72 pass, 1 fail (inconsistent amounts in the new test's fixture) |
| `dataset-replay-independent.spec.ts -g R141` after the fixture fix | 3 of 3 pass |

## Not run
- WebKit (iPhone and iPad): not installed in the cloud container; the pull request's `Development checks` is the first run.
- The fallback for a database before V137 is unit-tested only.

## Recovery
DEV: the previous image of the command service and the previous Hosting version. No data is changed.

## Open questions
None.

## Remaining work
- DEV deployment and the owner's check in DEV.
- Pull request with `Development checks`, then PROD on the owner's instruction.
