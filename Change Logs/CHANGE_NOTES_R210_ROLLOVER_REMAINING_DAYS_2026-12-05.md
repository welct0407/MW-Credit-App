# Change notes — R210 rollover remaining days and other owner work, 5 December 2026

## Purpose
Owner instruction (5 December 2026, Asia/Bangkok), after the explanation of the rollover undercharge: "Fix it in R210, but don't create PR yet. I have other work to be included too."

Defect: the released V138 `loan_rollover_calculation_v1` counts the remaining days of an instalment loan from the latest charge of any kind. A manual charge dated after today therefore shortens the instalment loan's rollover settlement (Chase's lab example in R209: 13,600 expected against 12,200). Found during R209, which fixed the same rule for the closing quote in V159. PROD currently has 0 instalment loans, so no live exposure is known; daily-interest loans are unaffected.

Scope: migration V160, functions only, so that the remaining days count from schedule charges only (`fd6:`, `cg8:` and legacy ids without a colon that are not UUIDs), as in V159. Byte implements it. The release will carry more owner work later; this note adds one item per piece of work under Changes and Design.

Authority: no PROD or DEV promotion authority is stated for R210 yet. The owner asked for no pull request for now. Do not deploy or open a pull request until the owner says so.

Team: Byte (code), Chase (verification), Dewey (records). Archie is not needed for the rollover fix (established by R209 V159). Echo and Forge are not involved until deployment or UX work is added.

## Changes
Item 1, rollover remaining days (Byte, commit `314168fba`, not pushed; baseline `1a792f1`):
- New: `database/migrations/V160__rollover_schedule_charges.sql`, functions only. It replaces `loan_rollover_calculation_v1` in place by a counted text patch with V159's schedule-charge rule (`fd6:`, `cg8:`, legacy AppSheet ids without `:` that are not UUIDs; V159 has no helper). A manual charge still adds its unpaid interest and late charge. Owner, ACL and comment are kept.
- Changed: `scripts/database/Test-Rollover.sql` (Chase's case added), `services/chat/assets/schema-digest.json` (rebuilt at 160), `database/current/public-functions.sql` (regenerated, Dewey).
- Behaviour: daily-interest and normal instalment quotes are byte-identical, including `planHash` and `sourceVersion`; only a loan with a non-schedule charge dated after its latest schedule charge changes (lab: 12,200 to 13,600, 14 days). A rollover previewed on such a loan before V160 is refused as stale (P5B01); review again and resubmit.
- Records: [database/README.md](../database/README.md) (V160), the `loan_rollover_calculation_v1` routine record in the [data dictionary](../project/Documents/Data%20Dictionary/README.md) (index and validate run), and the Rollover row of the [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md). The release tracker, Development Changes and Environment Inventory change at closure.

- Behaviour change (Chase): a loan with only manual charges now returns `reconcile`, where V138 quoted it from the manual charge's date; this matches V159 and is a safe refusal.
- Limitation (Chase): a manual charge with a non-UUID id and no `:` would count as a schedule charge; no code path creates one, and PROD data was not checked.

Further owner items: to be added.

## Design
Item 1: the V159 rule applied to `loan_rollover_calculation_v1`; no table, column, trigger or grant change. Self-check: both `loan_close_calculation_v83` forms, `apply_loan_close_calculation_v83`, `loan_closing_quote_v1` and the rollover apply are byte-identical. Preflight: V159 applied. Rollback: a later migration restores the V138 body; rollovers already recorded stay ordinary charges and payments.

## Checks
| Command | Result |
| --- | --- |
| Byte, V159 lab before and after V160 | Daily-interest and normal instalment quotes byte-identical (planHash and sourceVersion included); only the later-dated-manual-charge loan changed, 12,200 to 13,600 (14 days) |
| `Test-Rollover.sql`, `Test-ClosingQuote.sql`, `Test-AtomicLoanClose.sql` (Byte) | Pass |
| `closing-amount-lab` (Byte) | Pass |
| Receiving group, 12 files (Byte) | Pass |
| Chat schema digest test (Byte) | Pass; digest rebuilt at 160 |
| `Test-AccessMatrix.sql` (Byte) | Pass after the usual lab grant revoke |
| Rehearsal of V160 by Flyway on the disposable lab (Byte) | Applied; the guarded runner targets Cloud SQL only |
| `Update-PublicFunctions.ps1` with `MW_WRITE_PUBLIC_FUNCTIONS=1` (Dewey; PostgreSQL 18.6 rebuild) | Wrote `database/current/public-functions.sql`; 4 added and 2 removed lines, only the rollover quote |
| `npm run check:docs`, dictionary `index` and `validate` (Dewey) | 0 failures, 0 warnings; validate passes |
| Chase review (probe on the V160-patched lab, in a rolled-back transaction) | Pass, no defects. `pwa_apply_loan_rollover_v1` calls `loan_rollover_calculation_v1` itself and compares planHash and settlement (P5B01 on mismatch), so preview and apply agree. Overdue instalment (Due -2, schedule through today-6): unchargedDays 4, settlement 15,500, V138 behaviour unchanged. Schedule charges beyond today (legacy-id charge at today+5): unchargedDays 15, rollover settlement 10,100 equals `loan_closing_quote_v1`. Patch safety: two boundaries counted once, the R210 marker blocks a re-run, the self-check covers owner, ACL, comment, five byte-identical routines and the shared rule literal. Chase did not run the full Rollover suite (Byte's pass reused) |
| CI, DEV and PROD verification | Not started (no deployment authority) |

## Not run
- Full `npm run check`, CI and the wide browser suite: nothing is pushed.
- The guarded runner and any Cloud SQL step: no deployment authority.
- PWA e2e: no PWA file changed in item 1.

## Recovery
Git baseline `1a792f1` (R209 released). Item 1 is forward-only SQL (functions): a later migration restores the V138 `loan_rollover_calculation_v1` body. Deployment rollback references will be added if and when the owner authorizes deployment.

## Open questions
- Owner authority to deploy R210 (DEV first, then PROD) and to open the pull request; not stated yet.
- The other owner work to include.

## Remaining work
- Item 1: Chase's review, then push and promotion after the owner's go-ahead.
- The other owner items, then the owner's go-ahead for the pull request and promotion.
- Owner acceptance of R206 to R209 (pending).
