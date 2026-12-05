# Change notes — R211 daily charge payment account proposal (SCB or TTB), 5 December 2026

## Purpose
Owner request (5 December 2026, Asia/Bangkok), verbatim: "I want to enhance the daily charge generation process. Based on the amount due, and also likelihood of the payment, propose the account to transfer money into. The guideline of allocation is: 1. put more money into SCB than TTB 2. Don't assign same account to the same borrower for consecutive 3 days 3. Give preference of overdue payment to SCB 4. Payment account only limit to SCB and TTB in the proposal. Add the proposed account name into collection details dashboard, after the 5 numbers. Engage the team to work on it. Push all the way to prod"

Scope: the daily charge generation job proposes, per borrower, the account (SCB or TTB only) to which the borrower should transfer, based on the amount due and the likelihood of payment, under the four allocation rules above; the proposed account name is shown on the collection details dashboard after the five numbers. Baseline `main` bf941a4, branch `claude/trusting-cerf-ocuqt4`. The migration is expected to be V162 (a new proposals table).

## Authority
The 5 December 2026 owner instruction above ("Engage the team to work on it. Push all the way to prod") is the promotion authority: DEV first, then PROD, including the in-scope tested migration (expected V162, a new proposals table), backups, standard temporary maintenance permissions and required technical records. It does not extend to forced notifications, unrelated financial corrections or automated sending of the proposal to borrowers.

## Team
Archie (design), Byte (code), Chase (verification), Dewey (records), Echo (UX), Forge (infrastructure and deploy).

## Changes
Byte's uncommitted diff on `dbe9cfe` (not pushed), Dewey records:
- New migration: `database/migrations/V162__payment_account_proposals.sql` (table, function, `generate_due_charges` replaced in place, change-log triggers, grants, self-check).
- New code: `services/business/proposed-account.mjs` (read, fence, label), `apps/pwa/src/proposed-account.ts` (sixth item helper).
- Changed (read and offline): `services/business/borrowers.mjs` (`details.proposedPaymentAccount`), `services/business/offline-dataset-chunks.mjs`, `services/business/offline-dataset-delta.mjs` (shape v20, `business-offline-v20`, proposals table fingerprint and change-log key).
- Changed (PWA): `apps/pwa/src/CollectionRecords.tsx`, `apps/pwa/src/PaymentLights.tsx`, `apps/pwa/src/live-style.css`.
- Changed (database tooling): `database/current/public-functions.sql` (regenerated), `scripts/database/app-role-policy.mjs` (table read-only), `scripts/database/Test-AccessMatrix.sql`, `Test-RowChanges.sql`, `Test-StatementBatch.sql`, `Test-TriggerOrder.sql`; `scripts/chat/build-schema-digest.mjs` and `services/chat/assets/schema-digest.json` (table excluded: no chat grant).
- New tests: `scripts/database/Test-PaymentAccountProposals.sql`, `tests/integration/payment-account-proposal-lab.test.mjs`, `tests/unit/proposed-account.test.mjs`. Changed tests: `tests/e2e/collection-read.spec.ts`, `tests/unit/collection-read.test.mjs`, `tests/unit/offline-dataset-delta.test.mjs`.
- Records (Dewey): [database/README.md](../database/README.md) (V162), [docs/Development_Read_Service.md](../docs/Development_Read_Service.md) (field, shape v20), the [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md), and in the [data dictionary](../project/Documents/Data%20Dictionary/README.md) the new relation `public.pwa_payment_account_proposals`, the new routine `public.pwa_propose_payment_accounts_v1`, the replaced `public.generate_due_charges` and `pwa/human-api.yaml` (index and validate run). The new dictionary records follow the new table and function this release owns; they are taken from the migration source and are marked not yet captured, so a PROD capture refreshes them after promotion. The release tracker, Development Changes and Environment Inventory change at closure.

## Design
Archie's design, orchestrator-accepted.
- V162 table `pwa_payment_account_proposals`: primary key `(borrower_id, business_date)`, insert-only; a display hint that nothing financial reads.
- `pwa_propose_payment_accounts_v1(date)`: SECURITY DEFINER, owned by postgres, EXECUTE only for `mw_jobs_owner_<env>`. It is called from `generate_due_charges` after a bulk run (`p_loans` null) inside an exception block; `pwa_job_run_v1` is untouched.
- Candidates: the Collection amount due.
- Likelihood: the R199 lights, `(sum + 1) / (n + 2)`; expected amount = due x likelihood.
- Accounts: active "Cash Accounts" with Bank Name SCB or TTB.
- Rule order: rule 2 is hard (the same bank on the two days before gives the other); then overdue to SCB; then a 60/40 SCB/TTB expected-amount target (orchestrator default, the owner may change it); `single_account` fallback when only one bank has an active account.
- Read field `details.proposedPaymentAccount`; offline dataset shape v20.
- UI: sixth item "Proposed account / บัญชีที่แนะนำ" after the five numbers, command access only; "No proposal today" in grey when null.

Deviations (Byte): primary key order `(borrower_id, business_date)` for Test-TriggerOrder; no hourly top-up (a manual charge later in the day gets no proposal until the next 00:05 run); grey #565656; table read-only in app-role-policy; excluded from the chat schema digest (no chat grant); no advisory lock.

Facts (Forge): DEV and PROD each have exactly one active SCB account ("Dad SCB") and one active TTB account ("Dad TTB"). PROD 30-day receipts: SCB 192,400, TTB 70,773. Promotion needs the `mw_changes_owner` window for the change-log triggers.

## Checks
| Command | Result |
| --- | --- |
| Byte: lint | Pass (1 warning, 1 info, same as base) |
| Byte: typecheck | Pass |
| Byte: `npm test` | 1560 pass, 6 cancelled in receipt-recognition-route (that file passes alone, and on base too) |
| Byte: `Test-MigrationsCloud.py` V1 to V162 | Full pass |
| Byte: labs with `--test-concurrency=1` | 2/2 pass |
| Byte: e2e `-g "R199\|R208\|R211"`, mobile-webkit and desktop-chromium | 12/12 pass; WebKit installed locally, the first cold run failed twice, later runs passed |
| Byte, after C-3 and C-4: `Test-PaymentAccountProposals.sql` on a fresh V162 lab | Pass; a new case (30 s sleep under a 3 s timeout) logs "proposal cancelled (57014)" and the job completes with the charge and journal kept |
| Byte, after C-3 and C-4: `Test-MigrationsCloud.py` V1 to V162 | Pass, with the SQL tests and all 9 concurrency checks. No JavaScript changed, so lint and typecheck were not rerun |
| Chase adversarial review | No blocking defects. Six-day simulation (14 borrowers): rules 2, 3 and 4 held every day; rule 1 held on expected amounts |
| Echo UI check (iPhone 17 Pro Max WebKit, iPad landscape WebKit, desktop Chromium) | R211-PAY-UX-1 grid pass; R211-PAY-UX-2 long labels wrap and push the row's values down, acceptable for real labels like "Dad SCB"; R211-PAY-UX-3 the grey "No proposal today" is distinct from Unavailable |
| `npm run check:docs`, dictionary `index` and `validate` (Dewey) | 0 failures, 0 warnings; dictionary validate passes |
| Development checks (CI) | Pending |
| DEV deploy and read-back (Forge) | Pending |
| PROD promotion and read-back (Forge) | Pending |

## Not run
- Echo did not cover an Unavailable screenshot or Thai on iPhone and iPad.
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- No PROD run yet; the proposal has not run against live data.

## Recovery
Git baseline `dbe9cfe` (R211 opened on `bf941a4`). Forward-only SQL: the PWA hides the line when the field is absent; a later migration may restore the V120 body of `generate_due_charges` and drop the function and table. Pre-promotion verified backup per the release workflow.

## Open questions
- The 60/40 SCB/TTB target is the orchestrator's default; the owner may change it.

## Remaining work
Known limitations:
- R211-C-1: rule 1 compares expected money (due x likelihood), not raw amount due. When rule 2 forces SCB-heavy overdue borrowers to TTB, the raw amount due on SCB can be below TTB.
- R211-C-2: with very few borrowers, rule 2 can make SCB < TTB.
- R211-C-5: no hourly top-up, so charges created after 00:05 show "No proposal today".

Fixed (Byte): R211-C-3 the proposal function's search_path is now `pg_catalog, public, pg_temp`, pinned by the V162 self-check and a test assertion; R211-C-4 the proposal block in `generate_due_charges` also catches `query_canceled` with a WARNING (the jobs pool has a 100 s statement timeout; no SET LOCAL added), so a cancelled or timed-out proposal keeps the charges and the journal. `database/current/public-functions.sql` regenerated.

Still to do: owner acceptance, DEV and PROD deploy records (Forge), PROD capture to refresh the V162 dictionary records, closure records.
