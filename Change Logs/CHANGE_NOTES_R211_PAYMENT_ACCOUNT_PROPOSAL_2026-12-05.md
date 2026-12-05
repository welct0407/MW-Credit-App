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
- Rule order: rule 2 is hard (the same bank on the two days before gives the other); then overdue to SCB; then a 60/40 SCB/TTB expected-amount target (owner confirmed on 5 December 2026: "keep 60% SCB target, go ahead"); `single_account` fallback when only one bank has an active account.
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
| CI round 1: PR #443 on `0c14da5`, run 47511880922 plus the database run | Three failures, all addressed in `2c1e4274`. phase8: the trigger count in `ledger-owner-operator-independent.test.mjs` went from 22 to 23 (passes locally). iPad portrait p1: the R211 e2e Thai step raced the harness language flip-back, so the step was removed (the R211 cases pass 3/3 locally on four device profiles). check: `offline-dataset-coordinator` R195 UX-R195-01 timing failure, not R211 code, passes 75/75 locally and reruns with the push |
| CI round 2 on the pull request (#443): `Development checks` 47513241616 and `Database migrations` 47513237265 (head `2c1e4274`) | All success; merged as `abfebc26` (tree equal to the tested `2c1e4274` plus the records commit `dcee43cf`) |
| DEV deployment and read-only verification | Done; see the DEV deployment record below |
| PROD promotion and read-only verification | Done; see the PROD promotion record below |

## Not run
- Echo did not cover an Unavailable screenshot or Thai on iPhone and iPad.
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- No authenticated PROD read, payment, notification or job; the proposal was not run in PROD or on the DEV jobs path (a DEV probe as postgres in a rolled-back transaction inserted 43 rows). The first real proposals come from the 00:05 Bangkok run on 6 December (17:05Z, 5 December).

## Recovery
Git baseline `dbe9cfe` (R211 opened on `bf941a4`). Forward-only SQL: the PWA hides the line when the field is absent; a later migration may restore the V120 body of `generate_due_charges` and drop the function and table. Pre-promotion verified backup per the release workflow.

## Open questions
- None open. Owner decision (5 December 2026): "keep 60% SCB target, go ahead" closes the 60/40 SCB/TTB target.

## Remaining work
Known limitations:
- R211-C-1: rule 1 compares expected money (due x likelihood), not raw amount due. When rule 2 forces SCB-heavy overdue borrowers to TTB, the raw amount due on SCB can be below TTB.
- R211-C-2: with very few borrowers, rule 2 can make SCB < TTB.
- R211-C-5: no hourly top-up, so charges created after 00:05 show "No proposal today".

- R211-UX-1: Thai is not checked on screen in e2e (the step raced the harness language flip-back and was removed, as R208-UX-11); Echo checked it on desktop.

Fixed (Byte): R211-C-3 the proposal function's search_path is now `pg_catalog, public, pg_temp`, pinned by the V162 self-check and a test assertion; R211-C-4 the proposal block in `generate_due_charges` also catches `query_canceled` with a WARNING (the jobs pool has a 100 s statement timeout; no SET LOCAL added), so a cancelled or timed-out proposal keeps the charges and the journal. `database/current/public-functions.sql` regenerated.

- Acceptance: R211, R206, R207 and R210 are owner-accepted in PROD on 6 December 2026 ("Accept all") (with R195 to R205 and R212).
- Observe the first real proposals after the 00:05 Bangkok run on 6 December (17:05Z, 5 December).
- Refresh the data dictionary records of V162 (the `pwa_payment_account_proposals` relation, `pwa_propose_payment_accounts_v1`, `generate_due_charges`, marked not yet captured) from a PROD capture; Forge did not run one in this closure.

## Closure prune (Dewey, 5 December 2026)
Deleted in the R211 closure pull request; Git keeps them, and every inbound link now points at commit `abfebc26`:
- `Change Logs/CHANGE_NOTES_R208_COLLECTION_PAYOFF_TOTAL_2026-12-04.md` (outside the retention window: R211, R210 and R209 are the three most recent Released). It cited no `project/outputs` evidence, so nothing else is deleted.
- The R208 follow-up row of `project/Documents/Development_Changes.md` (the R211 Open row became the R212 Open row and an R211 follow-up row).

## DEV deployment record (Forge, 5 December 2026 UTC)
Commit `2c1e4274` (PR #443 head; CI 47513241616, 47513237265). Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_dev`, site `mw-credit-app-dev-737787224638`.
- Backup `dev-refresh-5945d979ad934e2192a1e49c6e3f2b8e` at V161 (sha256 `04604b7a…5f25`, 44 tables, isolated restore passed, fingerprints matched, observed 11:27:27Z).
- `mw_changes_owner_dev` window opened 11:30:35Z. V162 was installed by `Invoke-Flyway.ps1 -Environment development migrate` at 11:30:47Z (7.9 s, checksum 828346023).
- Deviation: the post-migrate application-role reconcile then failed with 42501 on `pwa_notification_deliveries` (owned by the notify owner). The reconcile needs the standard DEV owner set, as R209 and R210 used. The other five owners (notify, jobs, ledger, journal, chat) were opened at 11:34:17Z and the no-op migrate was rerun: reconcile applied, 0 violations. Both windows were restored at 11:42:10Z. `validate` passed.
- Read-back:
  - History 162 rows, all successful.
  - `pwa_payment_account_proposals` is owned by postgres, with SELECT for `mw_app_dev` only.
  - `pwa_propose_payment_accounts_v1(date)` is owned by postgres, SECURITY DEFINER, `search_path=pg_catalog, public, pg_temp`, with EXECUTE for `mw_jobs_owner_dev` only (`mw_app_dev` has none).
  - `generate_due_charges` calls the proposal; its owner and access list are unchanged.
  - Both `zzzzzzz_` triggers are ENABLE ALWAYS.
  - The six owners' `postgres` memberships are back to inherit, set and admin false. The table has 0 rows.
- Proposal probe: as postgres (the function's definer) inside BEGIN ... ROLLBACK for 5 December, not on the jobs owner's path (that would need another SET window).
  - 43 rows inserted, all SCB, reason overdue (every DEV candidate has an older unpaid charge).
  - Expected amount 86,924.50 (100% SCB); every bank is SCB or TTB; the account matches the bank's row.
  - A rerun inserted 0. After the rollback the table has 0 rows. The job was not run.
- Image `mw-credit-app/api@sha256:b11a8aa745ceb9d0ff4f297f3cf24f440629b3f53f24578fa149757068275724` (build `5420f045`, `cloudbuild-command.yaml`, `_MW_RELEASE=R211`, from a `git archive` of `2c1e4274`). The Terraform image-only plan (0/3/0, read, command, chat) was applied 11:45:28 to 11:46:04Z and the re-plan is clean. The activation was published.
- Revisions: read `00122-mvl`, command `00139-swx`, chat `00091-nm9`. Notify `00037-995` and jobs `00037-26m` are unchanged (`2f10e437`).
- Hosting `9ad7acad5a2e43b2` to `3d528f2fbc191ea9` (release `1796471263468000`) at 11:47:43Z. `.env.live-dev` was written from the live R210 bundle (Firebase fields hash-matched to Secret Manager) and deleted after the build; the bundle settings are identical to live R210 DEV.
- Smoke:
  - `/health` reports R211 `2c1e4274` on read, command and chat.
  - build-version is R211 on web.app and dev-lm; `sw.js` is no-store.
  - The command identity can SELECT the table and there are no rows for today, so the borrower record's `details.proposedPaymentAccount` is null today. This was checked through the service query, not an authenticated call.
  - Cloud Run since 11:30Z: 0 ERROR, 5xx, 42501, 57014 and 25P02.
- Rollback: `dev.activation.before-r211` (`11149498…`, R210) and Hosting `9ad7acad5a2e43b2`. V162 stays (an older image never reads the table); restore from the V161 backup only if needed. Evidence: `promotion-packages/r211/` (private, mirrored to `gs://mw-credit-operator-private-737787224638/promotion-packages/r211/`).

## PROD promotion record (Forge, 5 December 2026 UTC)
Owner instruction: "Push all the way to prod". Package `abfebc26` (main merge of PR #443; tree equal to the tested `2c1e4274` plus the records commit `dcee43cf`), baseline R210 `80988120`. Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_prod`, site `mw-credit-prod-737787224638`.
- Backup `prod-promotion-9c338906781b4d4faf955699ce7c0e16` at V161 (sha256 `fb0a2037…8f48`, 44 tables, restore passed, fingerprints matched), observed 11:54:12Z.
- CONNECT preflight 11:57:13Z (`4876c34c…58ee`, 18 retained roles, 0 DEV sessions). `check`: only [162] pending, 0 writes.
- `mw_changes_owner_prod` window 11:58:12 to 11:59:42Z, restored. PROD has no application-role reconcile step, so no other owner was opened.
- `apply` 11:58:12 to 11:59:29Z: V162 installed at 11:58:50Z (7.0 s, checksum 828346023). The release file was on `abfebc26` from the start.
- Read-back:
  - History 162 rows, all successful.
  - The table and `pwa_propose_payment_accounts_v1` are owned by postgres. Table SELECT goes to `mw_app_prod` only (no `mw_integration_agent`). The function is SECURITY DEFINER, `search_path=pg_catalog, public, pg_temp`, EXECUTE for `mw_jobs_owner_prod` only.
  - `generate_due_charges` calls the proposal; its owner and access list are unchanged.
  - Both `zzzzzzz_` triggers are ENABLE ALWAYS. Both routine bodies match DEV (md5). The six owners' `postgres` memberships are inherit, set and admin false. The table has 0 rows.
  - The proposal was not run (it would need an extra window); the first real run is 00:05 Bangkok (17:05Z).
- Image `mw-credit-app-prod/api@sha256:639b6748528f0f55359ea119e1e99bb5e530bdaa820223ad0ae4f189479f289a` (build `e276aa28`, `cloudbuild-business.yaml`, `_MW_RELEASE=R211`, `git archive` of `abfebc26`).
- Runner `--check` (generic kind, owner windows `mw_changes_owner_prod`) passed before and after. Terraform 0/3/0 (read, command, chat image only; plan sha256 `2e27c1ce…`) applied 12:02:13 to 12:02:48Z; re-plan clean; activation published. Revisions: read `00087-tnl`, command `00093-k5j`, chat `00071-26c`. Notify `00035-4kk` and jobs `00035-6m7` are unchanged (`dcb12e71`).
- Hosting `ade306ac830d2d66` to `8e539a0094ab378b` (release `1796472279676000`), receipt `R211-prod-receipt.json` (sha256 `9ca2dca8…`).
- Verification (read-only):
  - `/health` reports R211 `abfebc26` on read, command and chat.
  - build-version is R211 on lm.mw-credit.com and web.app; `sw.js` is no-store; an unauthenticated borrowers request gets 401.
  - 0 ERROR, 5xx, 42501, 57014, 25P02 and P5B* since 11:58Z.
  - No payment, notification or job.
- Tag: `R211` (annotated tag object `df67f28a6608133d7eeacd2d98512cae43a60714` on `abfebc26c839e3a56bef2cfc2b775d1ab4a29944`), Release tag workflow run 47517823945, success. A `check_only` run, 47517804445, preceded it.
- Component versions: PWA, read, command, chat and schema (V162) R211; notify and jobs R202; agent R205; Grafana R204. `drift --env all`: 0 drift, 11 unverified (credentialed or unobserved facts, as R210).
- Rollback: `production.activation.before-r211` (`6c766be5…`, R210) and Hosting `ade306ac830d2d66`. V162 stays (an older image never reads the table; `generate_due_charges` keeps generating charges if the proposal fails); restore from the backup only if needed.
- Evidence: `promotion-packages/r211/` and `promotion-receipts/R211-prod-receipt.json`. Private material outside Git: `/root/.mw-private/MW-Credit-App/promotion-packages/r211/`, mirrored to `gs://mw-credit-operator-private-737787224638/promotion-packages/r211/`.
