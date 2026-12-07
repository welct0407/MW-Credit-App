# Change notes — R216 Daily Analytics gross interest excludes principal write-offs, 7 December 2026

## Purpose
The Metabase "Today" page chart "Daily gross interest · 7-day average" showed -1,838 for 6 December 2026. The Daily Analytics snapshot (`refresh_daily_analytics_scoped`) summed `"Interest Paid" + "Late Charge Paid"` of every repayment, including the principal write-off loss pairs (`df10:`, negative interest): 3,162 real interest minus 5,000 of write-offs (two kept-charges defaults, 3,000 and 2,000). R116 separated write-offs in the Dashboard and income views but left Daily Analytics out of scope.

Authority: owner instruction of 7 December 2026, "Go with option 1 and push to prod". Option 1 is to fix the snapshot so gross interest excludes principal write-offs, regenerate past snapshots, and release DEV then PROD (tested schema migration, backups and records are in that scope).

## Changes
- New: `database/migrations/V165__daily_analytics_gross_interest.sql` (Archie's design, Byte's implementation). `"Interest Received"` becomes gross interest plus late charges excluding write-offs, using `public.is_principal_writeoff`. Net Profit, Unsettled Profit EOD, the partner columns, Principal Returned, Outstanding Principal EOD, Repayments Count and Model Version are unchanged. Column grant `SELECT ("Row ID", "Ref Payment")` on Repayments to the jobs owner. Targeted restatement of `"Interest Received"` on write-off dates only, with fail-closed self-checks.
- PROD read-only pre-check through Metabase, 7 December 2026: 10 write-off dates (2026-08-26, 08-28, 10-05, 10-31, 11-01, 11-13, 11-15, 11-19, 12-01, 12-06), 34,500 in total; on each the stored value equals gross minus write-off; no stale date.
- Consumers follow without edits: Metabase model 74 "Daily Performance" ("Profit", "Cumulative Profit", "Daily Capital Yield") and question 222 "Daily gross interest & 7-day average" read the column. After V165, Income minus Expenses in `daily-cash-snapshot` differs from Net Profit by the write-off on those days, as R116 already shows elsewhere.
- Records: [database/README.md](../database/README.md) (V165 entry), [Development Changes](../project/Documents/Development_Changes.md), the [release tracker](../project/Documents/Release_Tracker.md), the R116 paragraph of [Solution Design](../project/Documents/Solution_Design.md), [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md), the dictionary record `project/Documents/Data Dictionary/systems/postgresql/relations/daily-analytics.yaml` (column comment of `"Interest Received"`), the capital-yield formula note in the loan-reports dashboard dictionary record, and the source text of the model 74 grain in `project/scripts/metabase/Install-ReportingModels.ps1`.
- Metabase text proposed, not applied live (apply at PROD promotion, owner-approved report edit; text only):
  - Model 74 "Daily Performance" grain: "One stored snapshot per Date. Central signed principal-flow amounts and overdue exclusion flag. Daily profit means gross interest and late charges received, excluding principal write-offs (from R216; earlier dates restated). Net Profit in the snapshot still includes write-offs."
  - Question 222 "Daily gross interest & 7-day average" description: "Gross interest and late charges received per day, excluding principal write-offs (R216). A day's value no longer drops when a defaulted loan is written off; the write-off is shown in the income statement and in Net Profit."

## Checks
| Command | Result |
| --- | --- |
| `python3 scripts/database/Test-MigrationsCloud.py` (all test SQL, concurrency suites, public-functions check, checksum tamper) | Pass on `c17b70a`, 7 December 2026 |
| Upgrade routes `--pre-target 164` (`Test-GrossInterest-Before` and `Test-GrossInterest-After`), `--pre-target 131` and `--pre-target 9` | Pass on `88c9280`, whose V165 is identical to that of `c17b70a` |
| `tests/integration/Run-R053OperatorIndependent.ps1 -LedgerOwner` | Pass |
| `node --test tests/unit/chat-schema-digest.test.mjs tests/unit/business-hosting-delivery.test.mjs` | 142 of 142 pass |
| Verify-AnalyticsSnapshots and Verify-DailyCashSnapshots on a restated fixture | 6 of 6 dates match; the Net Profit check passes |
| Chase adversarial review | PASS, no defect |
| CI on the package | Pending |
| `npm run check:docs` | 0 failures, 0 warnings on this batch; repeated in the closure batch |

Echo was not applicable (no UI change). The app's management analytics profit charts read the same column, so they now show gross interest with no code change.

## Not run
- `Run-Phase8 -R053`: it pins V87 and V89 and never reaches V165.
- The lab clusters used C collation; CI uses en_US.
- The wide Playwright suite was left to CI (the pull request's `Development checks`).

## Recovery
Git baseline `75c77b4` (R215 closure). V165 is forward-only: the restated values are derivable again from the Repayments ledger, and the previous values (gross including write-offs) are recoverable by the refresh before the fix. Restore from the pre-promotion backup only if needed (reference to be filled).

## Open questions
None.

## Remaining work
- Owner acceptance of R216 is pending.
- Metabase description text above is applied only after the owner approves report edits.
- Forge, at promotion: read the PROD owner of `refresh_daily_analytics_scoped` read-only and open an owner window if the runner cannot use that role; apply away from the 00:05 Bangkok job.

## DEV deployment record
Pending (Forge).

## PROD promotion record
Pending (Forge).
