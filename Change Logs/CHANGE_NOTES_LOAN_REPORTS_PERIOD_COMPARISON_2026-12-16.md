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

## Checks
| Command | Result |
| --- | --- |
| Byte's fast checks and dry runs of `ProposedLoanReports.mjs` | Pass (Byte) |
| `ProposedLoanReports.mjs --verify` | 7 pass, 3 skipped (dashboard-3 checks, no baseline file); after the follow-up 8 pass, 3 skipped (new check: cards 384 and 387 equal the Compare table for the same range) |
| Chase's read-only PROD review of the follow-up (after publication) | Compare SQL byte-identical to 63133bb; 1 to 16 December against 1 to 16 November matches the base tables (interest 107,227 against 89,796; net profit 108,430 against 88,696); November against October matches the earlier figures |
| Chase's PROD read-only reconciliation, 1 to 30 November against 1 to 31 October 2026 | All rows pass. Interest 185,072 against 162,880; net cash 24,528 against -44,565; position at 30 November 126,386 / 72 / 32; overdue 155,480 against 94,700 |
| Clamp cases on scratch PostgreSQL (Chase) | Pass |
| Chase's guard review of the installer | OK |
| Echo's review of tab 387 | Definitions only: the Metabase UI refused this session without a sign-in (HTTP 401), so no rendered check at 1440 px or on iPhone. Saved SQL of 425 to 431 matches the agreed layout; PC-10 (dropdown values against the SQL) checked by the orchestrator: identical. Optional PC-12 to PC-14 not applied |
| `python3 project/scripts/dictionary/dictionary.py validate` | Pass, no errors |
| `npm run check:docs` | Pass, 0 failures, 0 warnings (Dewey) |

## Not run
- Saved card text of 384 and 387 against `layout.json` was not compared.
- The three dashboard-3 verify checks were skipped because the private baseline is missing; a skip is not a pass.
- No rendered view of tab 387 at all (no Metabase sign-in in the cloud session): the number-card trend against the Compare column, the overdue colour swap, the footnotes and the iPhone stacking are unchecked (PC-09). No partner-role view.

## Recovery
Remove tab 387 from dashboard 32, archive questions 425 to 431 and drop the filters `compare-to` and `compare-range`. For the follow-up, revert the 384 and 387 definitions from commit 7a3d5e2's `layout.json` with `--refine --only=perf.vs-previous,income.vs-previous`. Other tabs are unchanged; the installer's survival guard covers them.

## Open questions
None.

## Remaining work
Owner to open tab 387 once signed in (PC-09): the four number cards show a trend, not N/A, and a rise in overdue on card 429 is red. Optional presentation follow-ups: PC-12 (footnote for rows with no Effect direction), PC-13 (unequal day counts at month end), PC-14 (shorter Overdue label on iPhone).
