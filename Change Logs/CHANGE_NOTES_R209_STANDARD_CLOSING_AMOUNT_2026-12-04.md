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
| Echo final UX check (Byte's build, synthetic data; iPhone WebKit and desktop Chromium, English and Thai; iPad skipped because the summary wraps the same) | R209-UX-6 pass (instalment summary basis line and Late charges row). R209-UX-7 pass (accrued and billed lines, hidden ฿0 late row and the N=0 line, checked through Byte's e2e). R209-UX-8 pass (a defaulted loan shows no Close) |
| CI on `088aa81` (PR #439): `Development checks` 47375278134, `Database migrations` 47375267471, `Agent tests` 47375278183 | All success; `terraform` run 47200544373 (`cf5ee33d`, no Terraform inputs changed) reused by the promotion |
| DEV and PROD verification | See the DEV deployment and PROD promotion records below |

## Not run
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- The full `Test-StatementBatch.sql` on the lab: CI covers it.
- CI does not run the node lab tests, so the lab evidence is local only.

- Known pre-existing issue, not fixed in R209 (owner to decide): the released V138 rollover quote counts remaining instalment days the same way, so a future-dated manual charge would also shorten an instalment rollover settlement.

## Recovery
Git baseline `c2868b2`; the release baseline is R208 `112b1a0c`. The service images roll back by activation file (DEV `dev.activation.before-r209`, PROD `production.activation.before-r209`, image `5b885f49…` (R208)) and Hosting (DEV `601af3187a92327b`, PROD `bc47269663a60bac`). V159 stays, because an older image never calls the new function; the database restore points are the V158 backups `dev-refresh-177806f481374f88865605176932140a` (DEV) and `prod-promotion-6c9dc5cd59ef4c7d9fa3f6ddb8322484` (PROD). A later migration would restore the V158 `pwa_apply_loan_close_v2` body and drop the quote; closes already recorded stay ordinary charges and payments. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r209/` and `promotion-receipts/R209-prod-receipt.json`.

## Open questions
- Whether to apply the same schedule-charge rule to the V138 instalment rollover quote (see Not run); offered as R210.

## Remaining work
- Owner acceptance of R208 and R209: done on 5 December 2026 ("R208 and R209 accepted in prod"). Owner acceptance of R206 and R207 is still pending.
- Known limitations: the Instagram quote route accepts rule A only; the PROD quote was not compared with v83 read-only (the read identity cannot execute it; DEV matched 50/50); no close, payment, notification or job was run in PROD; the node lab tests are not run by CI; the V138 rollover remaining-days issue is open.

## Closure prune (Dewey, 4 December 2026)
Deleted in the R209 closure pull request; Git keeps them, and every inbound link now points at commit `14cc43b`:
- `Change Logs/CHANGE_NOTES_R206_BORROWER_BCG_BADGE_2026-12-04.md` (outside the retention window: R209, R208 and R207 are the three most recent Released).
- The R206 follow-up row of `project/Documents/Development_Changes.md` (the R209 Open row became the R210 Open row and an R209 follow-up row).

## DEV deployment record (Forge, 4 December 2026 UTC)
Commit `088aa81` (PR #439; CI 47375278134, 47375267471, 47375278183). Backup `dev-refresh-177806f481374f88865605176932140a` at V158 (dump sha256 `642ff8ea…5b8f`, 44 tables, isolated restore passed, fingerprints matched), 16:39:11 to 16:41:52Z. Six-owner window (notify, jobs, ledger, changes, journal, chat) 16:42:19 to 16:50:53Z; V159 by `Invoke-Flyway.ps1 -Environment development migrate`, installed 16:42:44Z in 3.7 s; post-migrate reconcile 0 violations; `validate` passed; the PROD release file was written with `Invoke-CloudFlyway.py prepare`.
- Read-back: history 159 rows, all successful; `loan_closing_quote_v1` owner `postgres`, STABLE, invoker rights, ACL exactly `postgres` and `mw_app_dev`, `mw_integration_agent` no EXECUTE; `pwa_apply_loan_close_v2` owner and ACL unchanged, body patched; both v83 forms and their apply md5 unchanged; the owners' `postgres` memberships back to inherit, set and admin false.
- Image `mw-credit-app/api@sha256:ac96dae011b6167439d536045462b768d63bcaa436720623105323cba0bbbfd6` (build `b61d123c`, `_MW_RELEASE=R209`). Terraform image-only plan 0/3/0 applied 16:53:23 to 16:54:00Z; re-plan clean; revisions read `00120-ltv`, command `00137-mnn`, chat `00089-dmt`. Hosting `601af3187a92327b` to `847a0638fe14f151` (release `1796403279487000`), 16:54:31 to 16:54:40Z.
- Smoke: `/health` R209 on read, command and chat; build-version R209; `sw.js` no-store; Close preview over all 85 open loans: rule A 50/50 200 and equal to v83 50/50, rule B 30/30 200, rule C 3/3 200 each with its basis, defaulted 422 `defaulted`, one unsupported-type loan 422 `type`; `closingAmountToday` equals the rounded sum of quotes for 50/50 borrowers (2 with mixed rules), the one borrower with the unsupported-type loan not compared; preview median 0.04 s, borrower record 0.29 to 0.33 s, offline walk 27 pages, median 0.35 s, maximum 1.30 s; 0 ERROR, 5xx, 57014, 25P02, 42501 and P5B* since 16:53:23Z. The Instagram quote route is not testable in DEV (no machine receipt API in DEV, R202). No close was executed.
- Rollback: `dev.activation.before-r209` and Hosting `601af3187a92327b`; V159 stays (an older image never calls it); restore from the V158 backup only if needed. Evidence: `promotion-packages/r209/`.

## PROD promotion record (Forge, 4 December 2026 UTC)
Owner instruction: "Push all the way to prod". Package `14cc43b` (PR #439, tree equal to the tested `088aa81`), baseline R208 `112b1a0c`. Targets checked: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_prod` on all five services, site `mw-credit-prod-737787224638`.
- Backup `prod-promotion-6c9dc5cd59ef4c7d9fa3f6ddb8322484` at V158 (sha256 `727e9c6e…36f2`, 44 tables, restore passed, fingerprints matched), 17:01:11 to 17:04:02Z. CONNECT preflight 17:04:16Z (`9dc733c4…d5`, 18 retained roles, 0 DEV sessions). `check`: only [159] pending, 0 writes; `apply` 17:05:05 to 17:06:30Z; V159 installed 17:05:49Z in 4.3 s (checksum -1222419984); no owner window needed.
- Deviation: V159 was applied from `088aa81` (the tested head, same tree as `14cc43b`); the `14cc43b` release file was prepared afterwards for the promotion runner (which requires the release commit to follow the package commit) and carries the same pre-apply preflight pin. Orchestrator decision, R202 precedent.
- Read-back: history 159 rows, all successful; the quote's ACL exactly `postgres` and `mw_app_prod`, `mw_integration_agent` no EXECUTE; both v83 forms and their apply md5 unchanged; `pwa_apply_loan_close_v2` owner and ACL unchanged.
- Image `asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app-prod/api@sha256:c69fed8bbf139df5c3086d0f56ab656ce52617d8bbfaa4c4363481c67963322d` (build `91abb42b`); runner `--check` passed before and after. Terraform 0/3/0 applied 17:10:38 to 17:11:15Z; re-plan clean; revisions read `00085-d9d`, command `00091-jpx`, chat `00069-dr8`. Hosting `bc47269663a60bac` to `ed2a7c7f501e4f13` (release `1796404377929000`), 17:12:19 to 17:13:05Z.
- Verification (read-only): `/health` R209 `14cc43b`; unauthenticated requests refused; build-version R209; `sw.js` no-store; 0 ERROR, 5xx, 57014, 25P02, 42501 and P5B* since 17:05:05Z. Open loans by rule, from loan attributes (the read identity cannot execute the quote): A 43, B 25, C 0, D 3. A PROD quote-versus-v83 comparison was not possible read-only (DEV 50/50). No close, payment, notification or job.
- Tag: `R209` (annotated tag object `ee02bdbff2e467c756ce3a268793c93caf50bb42` on `14cc43b499cecc52b56b7ef77d02dad32e7f01b4`), Release tag workflow run 47384791852, success.
- Component versions: PWA, read, command, chat and schema (V159) R209; notify and jobs R202; agent R205; Grafana R204 (`render --check` ok). `drift --env all`: 0 drift, 11 unverified (PROD PWA, read, command and chat match R209 at `14cc43b4`; the unverified are credentialed facts not supplied, among them schema V159, confirmed separately by the read-only read-back: 159 rows, all successful).
- Rollback: `production.activation.before-r209` (`5b885f49…`) and Hosting `bc47269663a60bac`; V159 stays; restore from the backup only if needed. Evidence: `promotion-packages/r209/` and `promotion-receipts/R209-prod-receipt.json`.
