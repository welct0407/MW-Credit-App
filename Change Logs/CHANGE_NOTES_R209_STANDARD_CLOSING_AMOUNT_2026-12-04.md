# Change notes — R209 one closing amount for the Close loan button and the Collection number, 4 December 2026

## Purpose
Owner question (4 December 2026, Asia/Bangkok): "What's the gap between the logic we built just now with the close button? Should we standardize them?" The gaps found: coverage (Close loan accepts only automatic daily-interest loans, the R208 number covers every open loan), interest since the last charge, future-dated charges and instalment loans, and a rounding difference of 1 baht.

Owner decision (4 December 2026, Asia/Bangkok): "1. Only interest already billed 2. Collect full remaining schedule 3. Not closable — Push all the way to prod". Reading: 1 applies to loans with automatic charges off, 2 to instalment loans, 3 to defaulted loans. This is the promotion authority: DEV first, then PROD, including the tested migration, the backup and the required records.

Scope to be confirmed by Archie: one shared SQL closing-amount calculation (likely migration V159) used by both the Close loan button and the R208 Collection number; Close loan can close automatic-charges-off and instalment loans; defaulted loans are not closable.

Team: Archie (design), Byte (code), Chase (verification), Dewey (records), Echo (tests), Forge (infrastructure and deployment).

## Changes
Byte, on baseline `c2868b2` (uncommitted when this note was written).
- New: `database/migrations/V159__standard_closing_quote.sql`, `scripts/database/Test-ClosingQuote.sql`, `apps/pwa/src/close-quote-text.ts`, `tests/unit/close-quote-text.test.mjs`.
- Changed: `services/payment-command/store.mjs` (`readClosingQuote`, refusal reasons, the preview and the Instagram quote route), `services/business/closing-amount.mjs`, `apps/pwa/src/LoanClose.tsx`, `apps/pwa/src/LoanRecord.tsx`, `apps/pwa/src/live-style.css`, `scripts/chat/build-schema-digest.mjs`, `services/chat/assets/schema-digest.json`, `scripts/database/Test-AccessMatrix.sql`, `scripts/database/Test-StatementBatch.sql`, `database/current/public-functions.sql` (regenerated), and tests (`closing-amount-lab`, `default-loss-independent`, `phase5-borrower-independent` e2e, `agent-receipt-command`, `closing-amount`, `offline-dataset-delta`).
- Database (V159, functions only): `loan_closing_quote_v1(text,date)` and an in-place patch of `pwa_apply_loan_close_v2` for rules B and C. `loan_close_calculation_v83` and `apply_loan_close_calculation_v83` are unchanged (body hash self-check).
- Behaviour: Close loan can close an auto-charges-off daily-interest loan (interest already billed) and an instalment loan (full remaining schedule); a defaulted loan is not closable. The Close loan page hides Close on a loan with a posted loss and on a known 0 principal, shows a Late charges row and a basis line (English and Thai, Echo R209-UX-3 as amended by Archie). The Collection number sums the quote and leaves defaulted loans out; a borrower with only defaulted loans shows 0; no offline shape change (still v18).
- Behaviour changes found by Byte: a partial-loss loan is now refused (owner rule 3; R109 T3c and the e2e case updated); an auto daily loan with a Processing payment now shows the normal Loan Close amount (v83 ignores payments) where R208 showed principal only; the preview and quote fall back to v83 when V159 is absent (older databases, Phase 5 at V96).
- Fix after Chase (Byte): V159 was edited in place (it had never been committed, so never applied to DEV or PROD): rule C counts the remaining days from schedule charges only (`fd6:`, `cg8:` and legacy ids without a colon that are not UUIDs); a manual charge still adds its unpaid interest and late charge. `database/current/public-functions.sql` and the dictionary records were regenerated from the fixed V159.
- Instagram quote route: reads the function but accepts rule A only (B and C refused with reason `type`, D with `defaulted`); chat settle and pay forward stay on v83.
- Records: [data dictionary](../project/Documents/Data%20Dictionary/systems/pwa/human-api.yaml) (`loan_closing_quote`, `closing_amount_today_r209`; the new routine record `public-loan-closing-quote-v1-...-cea26bde.yaml` and the updated `pwa_apply_loan_close_v2` record, index and validate run), [database/README.md](../database/README.md) (V159), [Development_Read_Service.md](../docs/Development_Read_Service.md), [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md) (Loan Close eligibility), the R209 row in [Development_Changes](../project/Documents/Development_Changes.md). `database/current/public-functions.sql` was regenerated with `MW_WRITE_PUBLIC_FUNCTIONS=1 Update-PublicFunctions.ps1` (PostgreSQL 18.6 rebuild; +124 and -3 lines). The release tracker and Environment Inventory change at closure.

## Design
Archie, with the owner decision of 4 December 2026 ("1. Only interest already billed 2. Collect full remaining schedule 3. Not closable"), orchestrator-accepted. V159 functions only; no table, column, trigger, grant to a new role or data change.
- `loan_closing_quote_v1(text,date)`: STABLE, non-throwing. Rules in order: D defaulted (Defaulted, Default Loss Amount other than 0, or any `df10:` charge) refused; A auto daily interest is v83 verbatim (amount, allocations, mutation, planHash), basis accrued; B auto-charges-off daily interest is the unpaid principal, interest and late charge on all existing charges plus an `lc7:` closing charge for the principal not yet charged, basis billed; C instalment is the unpaid charges plus one closing charge of the missing principal plus max(0, daily payment x (Due Date - latest charge) - missing), basis schedule with the remaining count. An ineligible loan carries principal plus unpaid interest and late charge.
- `pwa_apply_loan_close_v2` patched by counted text (V137 and V138 method): rule A runs the old body; B and C insert the closing charge and a Selected Charges payment, with assertions.
- Grants: PUBLIC and other roles revoked; EXECUTE for `mw_app_<env>` only. The chat schema digest excludes the new function.
- Window: the journal owner only, a verified backup at V158 first, the guarded runner on the exact tested commit and manifest.

## Checks
| Command | Result |
| --- | --- |
| `npm run lint` (Byte, uncommitted tree on `c2868b2`) | Pass; the old warning and info only |
| `npm run typecheck` (Byte) | Pass |
| `npm test` (Byte) | 1555 pass, 1 skipped, 0 fail |
| SQL suites on a V159 lab (Byte): ClosingQuote, AtomicLoanClose, AgentLoanClose, RebateOffset, Rollover, PayForwardSettle, LateCharges, AgentReceiptSettle, LumpSum, NotifyContent, RebateSettlement, TriggerOrder, WriteOffSegregation, SelectedCharges, DefaultRepayment | All pass |
| `Test-AccessMatrix.sql` (Byte) | Passed after revoking two leftover PROD default grants that the lab keeps; full `Test-StatementBatch.sql` could not run on that lab, CI covers it |
| `closing-amount-lab` (Byte) | Pass |
| `Run-UnifiedReceiving` (Byte) | 12 files, no failures |
| `Run-Phase5 -JournalOnly` (Byte, after the V159-absent fallback) | 85 pass |
| e2e R209 case (Byte) | Pass on all projects (one tablet-WebKit load flake before the R209 steps, 3 clean reruns); 12 loan-record specs, 267 passed on desktop |
| `Update-PublicFunctions.ps1` with `MW_WRITE_PUBLIC_FUNCTIONS=1` (Dewey; PostgreSQL 18.6 rebuild of the full chain through V159) | Wrote `database/current/public-functions.sql`: the new function with its comment, the patched `pwa_apply_loan_close_v2`; 124 added and 3 removed lines |
| `npm run check:docs`, dictionary `index` and `validate` (Dewey) | 0 failures, 0 warnings; validate passes |
| Chase adversarial review | One medium defect, fixed by Byte: in rule C a manual charge dated after today pushed `latest` forward and dropped uncharged schedule days (lab repro: 10,000 loan, 500 a day, Due +14, manual charge interest 100 at today+3 gave 12,200 with 11 remaining days instead of 13,600 with 14). Otherwise pass: v83 forms and `apply_loan_close_calculation_v83` md5 identical to V158; the patched apply keeps owner and ACL, with per-boundary count checks and an already-patched guard; V159 revoked the default `mw_integration_agent` grant on a lab with that default ACL, leaving `postgres` and `mw_app_dev`; borrower, loan and charge locks come before the quote read; P5B09 and P5B06 checks; the agent path is rule A only; the v83 fallback is safe; the number excludes rule D. Chase did not verify: a failed-assert rollback, reconciliation and rebate after B and C (Byte's Test-ClosingQuote covers them), the PWA, the PROD-scale 6 s walk |
| Byte after Chase | Chase's case added to `Test-ClosingQuote.sql`; ClosingQuote, AtomicLoanClose, Rollover and `closing-amount-lab` pass on a freshly migrated lab |
| Echo UX review | Pending |
| CI, DEV and PROD verification | Pending |

## Not run
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- The full `Test-StatementBatch.sql` on the lab: CI covers it.
- CI does not run the node lab tests, so the lab evidence is local only.

- Known pre-existing issue, not fixed in R209 (owner to decide): the released V138 rollover quote counts remaining instalment days the same way, so a future-dated manual charge would also shorten an instalment rollover settlement.

## Recovery
Git baseline `c2868b2` (R208 released, release tag `R208`). Deployment, backup and migration rollback references to be added from Forge's records.

## Open questions
- Whether to apply the same schedule-charge rule to the V138 instalment rollover quote (see Not run).

## Remaining work
- Design, code, tests, DEV deploy and PROD promotion for R209.
- Owner acceptance of R206, R207 and R208 (pending).
