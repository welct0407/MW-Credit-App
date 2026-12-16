# Change notes — Loan Reports period comparison (Compare tab), 16 December 2026

## Purpose
Item 3 from the owner: a page that compares one period of MW Credit with another. It is a Metabase-only change on dashboard 32 "Loan Reports", published outside R221 (R221 is Open with no product work). Owner decisions (Will, 16 December 2026): default comparison is the same days last month, clamped at month end, with equal-length previous period and Custom also offered; the headline basis is posting, with cash in, cash out and net cash movement as separate rows; publish once tested.

## Changes
- Dashboard 32: new tab 387 "Compare" (position 6 of 13) with 10 dashcards (229 to 239 placements): questions 425 `compare.range`, 426 `compare.collections`, 427 `compare.interest`, 428 `compare.disbursed`, 429 `compare.overdue`, 430 `compare.table`, 431 `compare.pace` and three footnote text cards. Filters `compare-to` and `compare-range` added (22 to 24); tabs 12 to 13. Tab 387 is a tab id; question 387 (`perf.vs-previous`) is a different object.
- Table rows: 10 flow, 3 cash (gross cash in, cash out, net cash movement) and 4 end of period. Outstanding principal, active loans and active borrowers come from `reporting_daily_snapshot` (live for today); overdue is rebuilt by the charge-health rule and labelled "as now recorded".
- `project/scripts/metabase/ProposedLoanReports.mjs` (Byte; commits c1a6c91, 616f040 and 63133bb, the last with the published `state.json`, `saved.json` and `verification.json`) creates new tabs and filters; `--refine` writes without the missing private `dashboard-3-before.json` only for self-contained tabs and refuses otherwise; a survival guard protects the other tabs; `--verify` is baseline-optional.
- Records: dictionary question records `proposed-compare-*.yaml` (7) and `loan-reports-proposed.yaml` updated, `index.json` rebuilt; `project/scripts/metabase/README.md`; Development Changes. The redesign package under `project/outputs/loan-reports-redesign-20261026/` is Byte's.
- Known limits: model 71 includes rebate offsets and net-offs, and the reader cannot read Payments, so they cannot be separated; cash in and out are gross; past overdue differs from the snapshot Pending Charges EOD (30 November 2026: 155,480 against 164,250).
- Follow-up, 16 December 2026 (owner: "align them"): questions 387 (`perf.vs-previous`, Performance) and 384 (`income.vs-previous`, Income) now compare with the same days last month through the shared `ranges_sql()`, as the Compare tab does; Byte published them to dashboard 32 after his checks and before Chase's review. Before, for 1 to 16 December, 387 compared 31 October to 30 November and 384 compared 15 to 30 November (Byte confirmed both ranges by running the old queries); now both compare 1 to 16 November. A previous period before 1 August 2026, in the future or non-continuous shows blank instead of 0. Rows, signs and the Change % convention are unchanged. The two dictionary records are regenerated from `saved.json`.

- Follow-up 2, 16 December 2026 (owner: "fix the gross interest and principal returned"): model 71 "Repayment Ledger" counted principal write-offs (defaults) as interest -X and principal +X. Rows flagged by `public.is_principal_writeoff` (V130) now carry 0 interest and 0 principal; the amount moves to a new last column "Principal Write-off" (19 rows, 48,000 since 26 August, the same set as the write-offs in model 186). Byte published it live after his checks and before Chase's review; `project/scripts/metabase/models/repayments.sql` is in step. New and previous definitions: `project/outputs/loan-reports-redesign-20261026/model-71-repayment-ledger.sql` and `-before-2026-12-16.sql` (Byte, commits f469772 and 8d3ef2d). Census: 14 direct consumers (models 72, 73, 77; questions 94, 105, 217, 220, 233, 235, 387, 426, 427, 430, 431), 64 in total; none relied on the netting and all run with 0 errors; 426, 431 and model 77 are unchanged because they net interest and principal. Gross interest / principal returned, before to after: 1 to 16 December 107,627 / 69,425 to 131,127 / 45,925; 1 to 16 November 89,796 / 52,654 to 98,796 / 43,654; November 185,072 / 92,666 to 195,572 / 82,166; October 162,880 / 87,450 to 170,880 / 79,450. No dictionary record exists for model 71, and no saved question definition changed, so no dictionary record is regenerated.
- Known limits of follow-up 2: write-off rows counted as payments in model 72 "Payments 30D" and questions 233 and 235 (fixed by follow-up 3). The same netting remained in snapshot "Principal Returned" (cards 223 and 227; V168, [R221 note](https://github.com/welct0407/MW-Credit-App/blob/65fdcad7/Change%20Logs/CHANGE_NOTES_R221_SNAPSHOT_PRINCIPAL_RETURNED_2026-12-16.md)), `reporting_borrower_period_v1` and the `olap_loans_analytics` totals. The 16/12/2026 label under the Compare number cards cannot be hidden in Metabase.

- Follow-up 3, 16 December 2026 (owner approved): model 72 "Payments 30D" and the `payments` and `known_interest` counts of questions 233 and 235 now exclude write-off rows (`coalesce("Principal Write-off",0)=0`). Byte published it in 8224136 and Chase reviewed it with no defect. Payments 30D 1,136 to 1,125 and borrowers with payments 39 to 37; questions 233 and 235 138 to 138, 204 to 203 and 443 to 443 (their cohort basis explains why). Backups: `*-before-2026-12-16.sql` in the redesign package. Commit 1d1ecd6 (orchestrator) synced the repo source `borrower-performance.sql` and the installer grain text to the live top-10 grouping; the repo had held top 4, so a manual reinstall would have reverted live. Known limit: the live model 72 description in Metabase still says "top four".

## Checks
| Command | Result |
| --- | --- |
| Byte's fast checks and dry runs of `ProposedLoanReports.mjs` | Pass (Byte) |
| `ProposedLoanReports.mjs --verify` | 7 pass, 3 skipped (dashboard-3 checks, no baseline file); after the first follow-up 8 pass, 3 skipped (new check: cards 384 and 387 equal the Compare table for the same range); after follow-up 2 9 pass, 3 skipped (the live model 71 equals the file; snapshot equality holds); after follow-up 3 10 pass, 3 skipped |
| Chase's read-only PROD review of the follow-up (after publication) | Compare SQL byte-identical to 63133bb; 1 to 16 December against 1 to 16 November matches the base tables (interest 107,227 against 89,796; net profit 108,430 against 88,696); November against October matches the earlier figures |
| Chase's PROD read-only reconciliation, 1 to 30 November against 1 to 31 October 2026 | All rows pass. Interest 185,072 against 162,880; net cash 24,528 against -44,565; position at 30 November 126,386 / 72 / 32; overdue 155,480 against 94,700 |
| Clamp cases on scratch PostgreSQL (Chase) | Pass |
| Chase's guard review of the installer | OK |
| Echo's review of tab 387 | Definitions only: the Metabase UI refused this session without a sign-in (HTTP 401), so no rendered check at 1440 px or on iPhone. Saved SQL of 425 to 431 matches the agreed layout; PC-10 (dropdown values against the SQL) checked by the orchestrator: identical. Optional PC-12 to PC-14 not applied |
| `python3 project/scripts/dictionary/dictionary.py validate` | Pass, no errors |
| `npm run check:docs` | Pass, 0 failures, 0 warnings (Dewey) |
| Chase's review of follow-up 2 (after publication) | Pass, no defect: row count 3,239 before and after, no duplicates; all four periods reconcile against the base tables; interest plus late charges equals snapshot "Interest Received" on 138 of 138 days |

## Not run
- Follow-up 3: Chase's census of consumers grepped the repository only; the live Metabase cards were not searched.
- Live questions 387 and 430 through `execute_question` (parameterised) were not run; their SQL was checked by reading.
- Saved card text of 384 and 387 against `layout.json` was not compared.
- The three dashboard-3 verify checks were skipped because the private baseline is missing; a skip is not a pass.
- No rendered view of tab 387 at all (no Metabase sign-in in the cloud session): the number-card trend against the Compare column, the overdue colour swap, the footnotes and the iPhone stacking are unchecked (PC-09). No partner-role view.

## Recovery
Remove tab 387 from dashboard 32, archive questions 425 to 431 and drop the filters `compare-to` and `compare-range`. For the follow-up, revert the 384 and 387 definitions from commit 7a3d5e2's `layout.json` with `--refine --only=perf.vs-previous,income.vs-previous`. For model 71, PUT card/71 with the `-before-2026-12-16.sql` text and its columns, and restore `repayments.sql` from 7a3d5e2. Other tabs are unchanged; the installer's survival guard covers them.

## Open questions
None.

## Remaining work
Owner to open tab 387 once signed in (PC-09): the four number cards show a trend, not N/A, and a rise in overdue on card 429 is red. Optional presentation follow-ups: PC-12 (footnote for rows with no Effect direction), PC-13 (unequal day counts at month end), PC-14 (shorter Overdue label on iPhone).
