# Change notes — R208 total closing balance on the Collection borrower detail, 4 December 2026

## Purpose
Owner request (4 December 2026, Asia/Bangkok): "Add one more number in collection borrower details page: account closing balance (you can choose a better name) it's basically the total amount of closing all active loans as of this moment. Add it after outstanding principal. Engage the team to work on it and push all the way to prod." Show, after Outstanding principal on the Collection borrower detail, the total amount needed to close all of the borrower's active loans today.

Authority: the same owner request is the promotion authority, DEV first, then PROD. Scope expected: the business image carrying `services/business` and PWA Hosting; no SQL, migration, grant or Terraform change unless the team finds otherwise.

Team: Archie (design), Byte (code), Chase (verification), Dewey (records), Echo (tests), Forge (infrastructure, only if deployment needs it).

## Changes
Byte, on baseline `6839e58` (uncommitted when this note was written).
- New: `services/business/closing-amount.mjs`, `apps/pwa/src/closing-amount.ts`, `tests/unit/closing-amount.test.mjs`, `tests/integration/closing-amount-lab.test.mjs`.
- Changed: `services/business/borrowers.mjs`, `services/business/offline-dataset-chunks.mjs`, `services/business/offline-dataset-delta.mjs` (shape v18), `apps/pwa/src/CollectionRecords.tsx`, `apps/pwa/src/PaymentLights.tsx`, `apps/pwa/src/live-style.css`, `tests/e2e/collection-read.spec.ts` (R208 case; the R199 case renamed for five numbers), `tests/integration/phase5-borrower-independent.test.mjs`, `tests/unit/collection-read.test.mjs`, `tests/unit/offline-dataset-delta.test.mjs`.
- Read: `details.closingAmountToday`, a whole-baht string (rounded), `"0"` with no open loans, omitted when the read fails. It runs inside the R206 savepoint fence: 2 s timeout for the single read, 6 s statement budget for the offline walk and delta (below the command pool's 8 s statement limit and 9 s client query timeout). Writes omit it and the PWA keeps the last known value when a record arrives without it.
- Display: Collection detail pane only, after Outstanding principal, command access only. Label "Closing amount today" / "ยอดปิดวันนี้" (Echo R208-UX-1; matches the Loan Close wording). The number grid has 3 columns above 600px; at 600px and below the last odd item spans the row (R208-UX-3, R208-UX-4).
- Fixes after Chase (Byte): the borrower sum is never null (`"0"` with no open loans, with a comment); the walk and delta budget is 6 s; the unit test checks both budgets and their order.
- Deviations (Byte): kept Archie's SQL, because the "Outstanding Principal" column matched on every lab loan; the total is rounded to whole baht.
- Known gap: the Close loan page still cannot price auto-off and instalment loans (422 "cannot be reviewed for closing"); the fallback below is used only by this number.
- Records: [data dictionary](../project/Documents/Data%20Dictionary/systems/pwa/human-api.yaml) `closing_amount_today` (dictionary `index` and `validate` run), [Development_Read_Service.md](../docs/Development_Read_Service.md), the R208 row in [Development_Changes](../project/Documents/Development_Changes.md). The [release tracker](../project/Documents/Release_Tracker.md#current-development-release) changes only at closure. No change needed in the PWA data model overview, which lists no borrower details fields.

## Design
Archie, with the owner decision of 4 December 2026. After Forge estimated that about a third of borrowers would be Unavailable under an all-or-nothing rule, the owner answered: "Now the close loan button already trigger the calculation. It's just the principal plus all the outstanding charges. What's the doubt?" Every open loan therefore gets an amount.
- Daily-interest loan that `loan_rollover_calculation_v1(id, today, 0)` accepts: its `settlement`, equal to the Loan Close `loan_close_calculation_v83` amount (lab-proven).
- Every other open loan: (Principal Amount - Principal Paid) + unpaid interest + unpaid late charge across all charges; `df10:` charges excluded; a charge's principal is never added.
- Total over open loans, rounded to whole baht; offline dataset shape v18.
- No migration, table, column, grant, Terraform or IAM change.

## Checks
| Command | Result |
| --- | --- |
| Forge pre-checks, DEV and PROD | Both at V158; `mw_app_*` has EXECUTE on v83 and `loan_rollover_calculation_v1`; v83 about 50 to 90 ms per loan. PROD estimate: 71 open loans (43 daily-interest rule, 28 fallback); all-or-nothing would have left 10 of 29 borrowers Unavailable. `codex-cloud-read` cannot execute `loan_rollover_calculation_v1`; no grant was changed |
| `npm run lint` (Byte, uncommitted tree on `6839e58`) | 0 errors; 1 warning and 1 info in untouched tests |
| `npm run typecheck` (Byte) | Pass |
| `npm test` unit (Byte) | 1551 pass, 1 skipped, 0 fail |
| Labs `closing-amount`, `bcg-category`, `payment-lights`, `offline-walk-batch` with `--test-concurrency=1` (Byte, lab V158) | 7/7 |
| `Run-Phase5.ps1` (Byte) | 14/14 |
| e2e `-g "R208\|R199\|R206"` (Byte) | 30/30 on five projects |
| Chase adversarial review | Pass, no blocking defects. Checked: rule 1 and rule 2 are exclusive; no charge principal added; `df10:` excluded; rounding half away from zero matches the `Intl` display (a multi-loan borrower may differ by 1 baht from the sum of per-loan Loan Close displays); fence matches R206; walk and delta use the request client before batches, memoized; the probe covers a missing function and grant; writes pass `closingAmount:null`; the keep rule is same-borrower only; a day change re-walks `borrowers`. Low finding: a comment claimed null for a NULL-principal loan though the SQL gives 0 (unreachable, a trigger refuses NULL principal); fixed by Byte |
| Byte after Chase | `npm run lint` 0 errors, `npm run typecheck` pass, focused unit 71/71, `closing-amount` lab 1/1 |
| Echo final UX check (Byte's uncommitted build, synthetic data; iPhone 17 Pro Max WebKit, iPad portrait and landscape WebKit, desktop Chromium; loading, 7-digit amounts, ฿0, Unavailable, EN and TH) | R208-UX-8 pass (iPhone 2+2+full row; iPad and desktop 3+2; no truncation or horizontal scroll). R208-UX-9 pass (loading blank keeps height; ฿0 grey; Unavailable only after a failed read). R208-UX-10 no action (without command access three numbers, the last spans on iPhone). R208-UX-11 limitation (below). R208-UX-7 dropped by the owner decision |
| `npm run check:docs` (Dewey) | 0 failures, 0 warnings |
| CI, DEV and PROD verification | Pending |

## Not run
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- CI does not run the node lab tests (`closing-amount-lab` and the others are skipped unless `MW_V4_LAB_URL` is set), so the lab evidence is local only.
- No authenticated PROD read was made before promotion; `codex-cloud-read` cannot execute `loan_rollover_calculation_v1`.

- Echo, R208-UX-11: the harness flips Thai back to English, so the Thai labels were injected by script for layout only and not checked on screen; the e2e case checks ยอดปิดวันนี้.
- Chase did not verify a charge-change delta end to end, or the PROD-scale walk timing.

## Recovery
Git baseline `6839e58` (R207 released). Deployment rollback references to be added from Forge's records. No SQL expected, so no database rollback.

## Open questions
None yet.

## Remaining work
- Design, code, tests, DEV deploy and PROD promotion for R208.
- Owner acceptance of R207 and R208 (pending).
