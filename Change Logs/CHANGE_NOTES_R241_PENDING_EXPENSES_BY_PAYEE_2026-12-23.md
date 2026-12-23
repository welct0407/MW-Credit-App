# Change notes — R241 expenses pending payment by payee, 23 December 2026

## Purpose
Owner request of 23 December 2026: "in R241, i want to add a sub-page or filter button in Expenses page to only show expenses pending payment, group by payee." The R141 pending filter was reachable only from Cash Movement and a borrower, and left out referral rebates, which are all that is pending in PROD today (a read-only count found no pending manual expense). Batch state: Released to DEV and PROD on 23 December 2026 (PR #510, tag `R241`), after "push to dev and let me check in dev" and "Deploy R241 to PROD".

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
| `Development checks` on PR #510, head `c4dd4fbe` (run 51357277296) | Pass, with the iPhone and iPad WebKit jobs run |
| `Database migrations` on `6db7049c` (run 51354224202) | Pass |
| Independent review by Chase on `6db7049c`: scratch browser and grouping runs (double taps, a filter change during a read, offline, an older command service, phone and desktop bars) | No blocking defect; two low display points, left as they are (below) |

Left as they are: a payee borrower without any name is headed by its id, as elsewhere in the app; and rows are shown in whole baht while headings add exact amounts, so they could differ by a baht only if an amount had satang, which the app's forms do not accept.

## Not run
- More than 100 pending rows in the browser: read in the code only.
- WebKit (iPhone and iPad) locally: not installed in the cloud container; it ran in the pull request (above).
- The fallback for a database before V137 is unit-tested only.

## Recovery
Roll back Hosting first, then the services with the previous activation file (pins in the [Environment inventory](../project/Documents/Environment_Inventory.md)): an R241 app on older services shows "Expenses unavailable" behind the new button. No data is changed.

## Open questions
None.

## Remaining work
None. The owner accepted R241 on 23 December 2026 ("Accept R241").

## DEV deployment (main session, 23 December 2026 UTC)
From the pushed branch commit `6db7049c`, before a pull request, because the owner asked to check it in DEV first. No SQL; notify and jobs unchanged.
- Read, command and chat services: one image from a clean export (the release tooling derives these three from the changed files; only the command service answers the expense list). Terraform 0 add, 3 change, 0 destroy, images only, 14:21:35Z to 14:21:59Z. `/health` on the three reports R241 and `6db7049c`.
- PWA Hosting at 14:22Z, after the services: dev-lm and web.app serve R241, `sw.js` is no-store.
- Signed-in read with the DEV test account: `payment=unpaid` returns 10 rebates (8 pending, 2 part-paid) for 2 payees, and the row amounts add up to the returned total; `payment=pending` returns none; an unknown value is refused with 400. No ERROR log on the DEV services.
- Not checked: the deployed screens in a signed-in browser, and a Terraform re-plan after the apply.

## PROD promotion record (main session, 23 December 2026 UTC)
Owner instruction: "Deploy R241 to PROD". PWA Hosting and the read, command and chat services. No SQL, backup, notify, jobs, agent or Terraform source change; no payment, forced notification, job run or signed-in PROD write.
- Freeze: `main` `beea073f8eeda36c20c16bc68afc5064c2dd2e4c` (PR #510, tested head `c4dd4fbe`, identical tree), 14:48:56Z; baseline R240 `47fd47fa`; schema 173 read back on `loan_manager_prod` at 14:50:59Z, nothing pending.
- CI evidence: Development checks run 51357277296 (every job green, iPhone and iPad WebKit included; terraform by evidence artifact from run 50989816822); Database migrations run 51354224202 on `6db7049c`.
- Services: Cloud Build `3c7e540f`; saved plan 0 add, 3 change, 0 destroy (`read.image`, `command.image`, `chat.image`), applied 14:51:20Z to 14:51:53Z; re-plan clean.
- Hosting: generic-v1 runner, `--check` passed before and after the services, applied by 14:53:05Z.
- Verification: `/health` R241 and `beea073f` on the three services; both origins serve R241 with `sw.js` no-store; the new filter answers 401 without a token; no ERROR log on the PROD services since 14:51Z.
- Not verified: the list in PROD with a signed-in account (the test account has no PROD access).
- Evidence (private): `promotion-packages/r241p/` in the operator bucket; receipt `promotion-receipts/R241-prod-receipt.json`.

## Tag record
Tag `R241` on `beea073f8eeda36c20c16bc68afc5064c2dd2e4c`, created by the Release tag workflow ([run 51361537468](https://github.com/welct0407/MW-Credit-App/actions/runs/51361537468)).

## Closure records
R241 Released, R242 Open, next unused R243. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `beea073f`: `integration-agent/Change Logs/CHANGE_NOTES_R238_TIED_LOAN_CLOSE_2026-12-23.md`.
