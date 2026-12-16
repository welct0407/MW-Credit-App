# Loan Reports redesign — design, plan and build, 26 October 2026

Owner-requested design package for the proposed Loan Reports pages, to be built as a parallel Metabase dashboard for review and comparison. The design files below changed nothing in Metabase or the database; the parallel dashboard built from them is described in the [Build record](#build-record).

| File | What it is |
| --- | --- |
| [REVIEW.md](REVIEW.md) | The page-by-page review of the live dashboard and the enhancement plan that led to the design |
| [DESIGN.md](DESIGN.md) | Detailed design: principles, filter semantics, reuse policy, and the generated per-tab card tables and new-question definitions |
| [layout.json](layout.json) | Machine-readable specification the installer reads: dashboard, 22 filters with the dashboard-3 ids they replace, 25 new questions, 12 tabs with 227 placements |
| [build_design.py](build_design.py) | The single source of the specification; regenerates `layout.json` and the generated section of `DESIGN.md` |
| [PLAN.md](PLAN.md) | Execution plan for the build session: installer, verification, data dictionary updates, records, review and cutover boundary |

Prototype boards (illustrative figures, not live data): [Loan Reports Redesign canvas](https://claude.ai/artifact/Tc1u8rq11FLfhiAb2rbvut).

Inputs: the live definition of dashboard 3 read through the Metabase API on 26 October 2026 (12 tabs, 28 filters, 272 placements, 196 cards), the model field lists of the 25 governed models, the dashboard dictionary record [loan-reports.yaml](../../Documents/Data%20Dictionary/systems/metabase/dashboards/loan-reports.yaml) and the release evidence folders under `project/outputs/`. Live definitions and screenshots stay outside Git.

## Build record

Built on 26 October 2026 as a parallel dashboard; the live Loan Reports (dashboard 3) is canonical and was not changed. Installer: [ProposedLoanReports.mjs](../../scripts/metabase/ProposedLoanReports.mjs). Record: [change note](../../../Change%20Logs/CHANGE_NOTES_LOAN_REPORTS_PROPOSED_DASHBOARD_2026-10-26.md), dictionary [loan-reports-proposed.yaml](../../Documents/Data%20Dictionary/systems/metabase/dashboards/loan-reports-proposed.yaml). Metabase: sub-collection 10, dashboard 32, new questions 379 to 414 (25; the second revision of 26 October 2026 added 389 to 401, updated 379, 380, 382 and 384 to 388, and never edits a dashboard 3 question).

| File | What it is |
| --- | --- |
| [state.json](state.json) | Ids of the published collection, dashboard, tabs and new questions |
| [saved.json](saved.json) | Sanitized saved definitions: tabs, parameters, new questions and all placements (239 since 16 December 2026; the matrix iframe key is redacted) |
| [verification.json](verification.json) | Result of `--verify`: 27 of 27 checks passed on 26 October 2026; on 16 December 2026 7 of 7 run checks passed and the 3 dashboard 3 comparisons were skipped (no baseline); no financial values published |

16 December 2026 (owner pending item #3, approved for publishing once tested): **Compare** tab published after Performance on dashboard 32 (tab 387; 10 placements: seven new questions 425 to 431 `compare.range`, `.collections`, `.interest`, `.disbursed`, `.overdue`, `.table`, `.pace`, and three footnotes; new filters `compare-to` and `compare-range`). Dashboard 32 went from 12 tabs, 229 dashcards and 22 filters to 13, 239 and 24. The installer creates a new tab, appends new filters, builds declared template tags (`tags`) and runs `dry_run_cases`. The pre-decommission `dashboard-3-before.json` no longer exists, so `--refine` without it writes only self-contained questions and tabs (no copied dashboard-3 mappings, no reused card, no dashcard 1501), checks that dashboard 3 is archived and that every dashcard outside the refined tabs survives the PUT; `--verify` without it lists the dashboard 3 comparisons as skipped.

Same day (owner approval): questions 387 (Performance) and 384 (Income) compare with the same days last month, through the Compare tab's range resolver (`ranges_sql()` in `build_design.py`); their rows, columns, signs and presentation are unchanged, and a side before 2026-08-01 or in the future is blank. Before, 387 compared 1–16 Dec with 31 Oct–30 Nov (the whole month's length) and 384 with 15–30 Nov (the open days' length).

Same day (owner approval, Archie's design): model 71 Repayment Ledger no longer counts principal write-offs as interest −X and principal +X. Rows flagged by `public.is_principal_writeoff` (V130; 19 rows, 48,000 since August) keep their row with Interest Paid and Principal Paid 0 and the amount in the new last column "Principal Write-off"; the other columns keep their names and types. Definition: [model-71-repayment-ledger.sql](model-71-repayment-ledger.sql); the earlier one, for recovery (PUT card/71 with it and its columns): [model-71-repayment-ledger-before-2026-12-16.sql](model-71-repayment-ledger-before-2026-12-16.sql). `--verify` checks the live model equals the file and that its daily interest plus late charges equals the snapshot's Interest Received (138 of 138 days). The installer source [repayments.sql](../../scripts/metabase/models/repayments.sql) (`Install-ReportingModels.ps1`) holds the same query with its `{{model:loans}}` placeholder, so a reinstall builds the same model; "Principal Write-off" needs no field-id `map` entry (it is computed, and the installer marks Decimal columns as currency).

Recovery for the Compare tab (independent of the private `proposed-before-refine.json`, which lived in an ephemeral session): with the administrator API, `GET dashboard/32`, then one `PUT dashboard/32` with `tabs` without tab 387, `dashcards` without those whose `dashboard_tab_id` is 387 and `parameters` without `compare-to` and `compare-range` (everything else as read); then `PUT card/<id>` with `{"archived": true}` for questions 425 to 431; then remove the `compare.*` keys and the `compare` tab from [state.json](state.json) and revert the Compare part of `build_design.py` before the next `--refine`. Check afterwards: 12 tabs, 229 dashcards, 22 filters.

Deviations from the design (one row per measure on the vs-previous tables, 29 periods ago on principal, no TOTAL row on the cash movement bars, Capital share % plotted, native date routing for the selected-date cash cards, placement settings not applied) are listed in the change note. The second revision (227 placements, 23 new questions, `--dry-run`, placement options) is described in the change note. Browser renders from the cloud session (headless Chromium, private, outside Git) are possible; the owner reviews in their browser.
