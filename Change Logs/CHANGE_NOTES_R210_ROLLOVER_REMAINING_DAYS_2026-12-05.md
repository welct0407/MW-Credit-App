# Change notes — R210 rollover remaining days and borrower AI Messages flag with AI settings page, 5 December 2026

## Purpose
Owner instruction (5 December 2026, Asia/Bangkok), after the explanation of the rollover undercharge: "Fix it in R210, but don't create PR yet. I have other work to be included too."

Defect: the released V138 `loan_rollover_calculation_v1` counts the remaining days of an instalment loan from the latest charge of any kind. A manual charge dated after today therefore shortens the instalment loan's rollover settlement (Chase's lab example in R209: 13,600 expected against 12,200). Found during R209, which fixed the same rule for the closing quote in V159. PROD currently has 0 instalment loans, so no live exposure is known; daily-interest loans are unaffected.

Scope: migration V160, functions only, so that the remaining days count from schedule charges only (`fd6:`, `cg8:` and legacy ids without a colon that are not UUIDs), as in V159. Byte implements it. The release carries more owner work; this note adds one item per piece of work under Changes and Design.

Item 2, borrower AI Messages flag and AI settings page. Owner instruction (5 December 2026, this session): "I want to create a new sub page under the borrowers page. Add a button next to "new borrowe", to open this page. This page will list down all the borrowers, grouped by active and inactive in the same way like borrower main page, in a list tabular format, showing borrowers name, then toggle switches for AI Collection and AI Messages. AI Messages is a new column to be added to borrower table as a Boolean flag. I'll use it to control whom should be sent with automated ig messages. Add this flag into borrower details page and edit page too, put it next to the AI Collection flag. Change both flags in edit borrower page as toggle (left/right) instead of checkbox. Engage the team on this and ask echo to make the UX UI look good and user friendly. Put it into R210, and coordinate with the other change taking place in "Collection borrower closing balance" session. You should handle all the PR, merge, and promotion of R210. You have my approval to push this release all the way to prod".

Authority: the 5 December 2026 owner instruction above ("You should handle all the PR, merge, and promotion of R210. You have my approval to push this release all the way to prod") approves the pull request, merge and PROD promotion of R210 for both items, V160 and V161 including the new column. This session (session_01BhyyczN8ARG6GRG3ZVWvNF) took over R210's pull request, merge and promotion from the sibling session, which confirmed it will not push. The earlier "no pull request for now" no longer applies. The approval does not extend to forced notifications or any automated Instagram sending.

Team: Archie (item 2 design D1 to D7), Byte (code), Chase (verification), Dewey (records), Echo (item 2 UX, codes R210-AIM-01 to R210-AIM-17), Forge (promotion). Item 1 needed only Byte, Chase and Dewey (Archie not needed, established by R209 V159).

## Changes
Item 1, rollover remaining days (Byte, commit `314168fba`, not pushed; baseline `1a792f1`):
- New: `database/migrations/V160__rollover_schedule_charges.sql`, functions only. It replaces `loan_rollover_calculation_v1` in place by a counted text patch with V159's schedule-charge rule (`fd6:`, `cg8:`, legacy AppSheet ids without `:` that are not UUIDs; V159 has no helper). A manual charge still adds its unpaid interest and late charge. Owner, ACL and comment are kept.
- Changed: `scripts/database/Test-Rollover.sql` (Chase's case added), `services/chat/assets/schema-digest.json` (rebuilt at 160), `database/current/public-functions.sql` (regenerated, Dewey).
- Behaviour: daily-interest and normal instalment quotes are byte-identical, including `planHash` and `sourceVersion`; only a loan with a non-schedule charge dated after its latest schedule charge changes (lab: 12,200 to 13,600, 14 days). A rollover previewed on such a loan before V160 is refused as stale (P5B01); review again and resubmit.
- Records: [database/README.md](../database/README.md) (V160), the `loan_rollover_calculation_v1` routine record in the [data dictionary](../project/Documents/Data%20Dictionary/README.md) (index and validate run), and the Rollover row of the [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md). The release tracker, Development Changes and Environment Inventory change at closure.

- Behaviour change (Chase): a loan with only manual charges now returns `reconcile`, where V138 quoted it from the manual charge's date; this matches V159 and is a safe refusal.
- Limitation (Chase): a manual charge with a non-UUID id and no `:` would count as a schedule charge; no code path creates one, and PROD data was not checked.

Item 2, borrower AI Messages flag and AI settings page (Archie design D1 to D7, Byte commit `100542eb`, Echo UX, Dewey records; not pushed):
- New: `database/migrations/V161__borrower_ai_messages_enabled.sql`: column `"Borrowers"."AI Messages Enabled"` boolean NOT NULL DEFAULT false with an `R210:` comment (no backfill, index, check or grant). Two routines are replaced in place by counted text patches (its header holds the method and the self-check): `pwa_submit_operation_v2` takes the optional input `aiMessagesEnabled` (last in canonical order, boolean only, null refused; create writes it or false, update keeps the stored value when absent) and `pwa_borrower_version_v2` appends `aiMessagesEnabled` to the hash (every borrower version changes once; an older expected version gets `source_conflict` and re-reads).
- Changed (read and command mirror): `services/business/borrowers.mjs` (optional field; the version and record read work with or without the column), `services/business/offline-dataset-delta.mjs`; offline dataset shape v19 (`business-offline-v19`, hash `5a9e0013`).
- Changed (PWA): new page `apps/pwa/src/BorrowerAiSettings.tsx` (Borrowers > AI settings, navigation key `borrower-ai-settings`, local read path `/local/borrower-ai-settings`, helper `borrower-ai-settings.ts`), opened by an owner-only button next to Add borrower; borrowers grouped Active and Inactive as on the Borrowers page, one switch per flag per borrower. Each toggle is a `borrower.update` with only that flag, through the saved-request queue (online read first; offline queued with the row locked; a conflict reverts the switch and re-reads). New shared `Switch.tsx`; `BorrowerRecord.tsx` shows both flags as switches in edit mode (not checkboxes) and AI Messages as Yes or No next to AI Collection in details; `live-main.tsx`, `live-style.css`, `offline-dataset.ts`.
- Regenerated: `database/current/public-functions.sql` and `services/chat/assets/schema-digest.json` at 161. `services/agent-conversations/native-manifest.json` is intentionally unchanged (generated from the old AppSheet schema; the V135, V148 and V149 columns are not in it either).
- Tests added or changed (Byte): `Test-RebateOffset.sql` section 8, unit tests (`borrower-ai-settings`, `operation-command`, `offline-dataset-delta`, `collection-read`), the borrower integration test, e2e `borrower-ai-settings-independent.spec.ts` and the existing borrower and back-consumers specs.
- Records (Dewey): [database/README.md](../database/README.md) (V161), the `Borrowers` relation record (column and NOT NULL constraint), the `pwa_submit_operation_v2` and `pwa_borrower_version_v2` routine records, `pwa/human-api.yaml` and `pwa/application.yaml` in the [data dictionary](../project/Documents/Data%20Dictionary/README.md) (index and validate run), the [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md) and [docs/Development_Read_Service.md](../docs/Development_Read_Service.md). The dictionary records are taken from the migration source and are marked not yet captured; a PROD capture refreshes them after promotion. The solution design page does not describe borrower flags and is unchanged. The release tracker, Development Changes and Environment Inventory change at closure.
- Behaviour: new borrowers default to AI Messages off; existing borrowers read false. No bulk toggle, by design. No automated Instagram sender exists, so the flag is stored only and nothing reads it yet.

## Design
Item 1: the V159 rule applied to `loan_rollover_calculation_v1`; no table, column, trigger or grant change. Self-check: both `loan_close_calculation_v83` forms, `apply_loan_close_calculation_v83`, `loan_closing_quote_v1` and the rollover apply are byte-identical. Preflight: V159 applied. Rollback: a later migration restores the V138 body; rollovers already recorded stay ordinary charges and payments.

Item 2, Archie's design (D1 to D7): no automated per-borrower Instagram sender exists. V161 adds the column NOT NULL DEFAULT false. `pwa_submit_operation_v2` takes an optional boolean (null refused), canonically last; the version routine appends the key. No grants or reader changes: the read service stays off the column. The offline shape v19 is forced (borrower versions change; the xmin fingerprints do not). The sub-page reads the offline bundle (`borrowerList` and borrowers joined locally), with no new server route. A toggle is a `borrower.update` with the core fields, one optional key and `expectedVersion`, one queued change per borrower. Risks: deploy order V161, services, then PWA; in-flight borrower edits conflict once; ADD COLUMN takes a brief lock. Echo's codes R210-AIM-01 to R210-AIM-21 are in Checks. The flag is separate from `AI Collection Enabled`, which keeps its meaning. Rollback: a later migration restores the V149 bodies of the two routines; the column stays (false reads as not chosen).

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
| Byte: lint; typecheck | Pass |
| Byte: focused unit tests | 67/67 pass |
| Byte: chat schema digest test | 4/4 pass; digest and `public-functions.sql` `--check` match |
| Byte: `npm test` | 1559 pass, 1 skipped |
| Byte: `Test-MigrationsCloud.py` (161 migrations, SQL batch including `Test-RebateOffset`) | Pass |
| Byte: borrower integration test on a V96 throwaway cluster | 14/14 pass |
| Byte: new e2e spec, desktop-chromium | 4/4 pass |
| Byte: e2e mobile-webkit | 142 pass, 1 skipped, 1 failure (the R209 loan flake, outside this batch); re-run 4/4 pass |
| Chase independent review of `100542eb` (disposable lab port 55461, rolled-back transactions) | No defects. SQL `versionSql` equals `pwa_borrower_version_v2` hashes at V161 and on lab_v160 (key absent, guard works). `Test-RebateOffset.sql` including the R210 section passed: null, string, number, object and array refused; `aiMessagesEnabled` last; a single-flag write keeps the other flag and the IG links; an absent key keeps the value; a stale version gives `source_conflict`; a requestId replay applies once; create defaults false. Read-only review of the V161 patch, toggle command, row lock, save order, conflict handling, grouping (shared `borrowerListOrder`, hidden excluded at source), access gate and v19 pins: no defects. Observations: a same-tick double tap was not blocked by the state check alone (fixed in `447abf85`); a null AI Collection shows off. Not verified by Chase: device behaviour (covered by Byte's spec) |
| Echo UI check of `100542eb` (iPhone 17 Pro Max mobile-webkit and tablet-webkit-portrait, synthetic fixtures) | AIM-01 to AIM-17 match. Must-fix R210-AIM-18: switch columns misaligned with the headers (thead-driven fixed layout). Nice-to-have AIM-19 (both status lines), AIM-20 (label on "—"), AIM-21 (conflict notice colour). Not reviewed: Thai main page, outcome-unknown Check state, iPad landscape and desktop |
| Byte corrections `447abf85` (AIM-18 to AIM-21 and a per-borrower ref guard against same-tick double taps) | Lint and typecheck pass on a clean tree; new spec 8/8 on mobile-webkit and desktop-chromium (asserts alignment within 3px; a double tap posts once); alignment test 2/2 on both iPad projects |
| Echo re-look after `447abf85` (iPhone 17 Pro Max mobile-webkit, tablet-webkit-portrait, synthetic fixtures) | Pass: AIM-18 switches centred under their headers, names keep their line; AIM-19 both status lines; AIM-20 label present; AIM-21 conflict notice distinct; AIM-10 helper text renders under the AI Messages switch |
| CI on the pull request (#441): `Development checks` 47499311193 (head `b5d6ee61`), `Database migrations` 47498750107 (head `100542eb`) | All success; merged as `80988120` (tree equal to the tested `b5d6ee61`) |
| DEV and PROD deployment and read-only verification, both items | Done; see the DEV deployment record and PROD promotion record below |

## Not run
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.
- Echo did not review the Thai main page, the outcome-unknown Check state, iPad landscape or desktop for item 2.
- No authenticated PROD read, payment, notification or job; the AI Messages flag has no reader and the PROD instalment loan count is 0, so no PROD behaviour was exercised.

## Recovery
Git baseline `1a792f1` (R209 released). Item 1 is forward-only SQL (functions): a later migration restores the V138 `loan_rollover_calculation_v1` body. Item 2 is forward-only SQL (a column and two routines): a later migration restores the V149 bodies of the two routines and the column stays. Deployment rollback references are in the DEV and PROD records below.

## Open questions
- None open. Owner authority is given (see Authority).

## Remaining work
- Acceptance: R210, R206 and R207 are owner-accepted in PROD on 6 December 2026 ("Accept all") (with R195 to R205, R211 and R212); R208 and R209 were accepted on 5 December 2026.
- Refresh the data dictionary records of V160 and V161 (`borrowers.yaml`, the rollover, submit and version routine records, marked not yet captured) from a PROD capture; the capture needs the Cloud SQL tunnel and was not run in this closure.
- A device look at the AI settings page; a sender that reads the flag is a later owner decision.
- Known limitations: a manual charge with a non-UUID id and no colon would count as a schedule charge (no code path creates one); a null AI Collection shows off on the AI settings page.

## Closure prune (Dewey, 5 December 2026)
Deleted in the R210 closure pull request; Git keeps them, and every inbound link now points at commit `80988120`:
- `Change Logs/CHANGE_NOTES_R207_BCG_BADGE_ICONS_2026-12-04.md` (outside the retention window: R210, R209 and R208 are the three most recent Released).
- `project/outputs/dictionary-r198-20261202/` (three evidence files that only the R207 note cited; nothing current cites them now).
- The R207 follow-up row of `project/Documents/Development_Changes.md` (the R210 Open row became the R211 Open row and an R210 follow-up row).

## DEV deployment record (Forge, 5 December 2026 UTC)
Commit `80988120` (merge of PR #441, tree equal to the tested `b5d6ee61`; CI 47499311193, 47498750107). Backup `dev-refresh-e2f0613e4bf94caca8a2f8bf1dddcb04` at V159 (sha256 `193107e0…543f`, 44 tables, isolated restore passed, fingerprints matched, observed 08:46:26Z). Six-owner window 08:49:26 to 08:58:11Z. V160 and V161 by `Invoke-Flyway.ps1 -Environment development migrate`, installed 08:49:51Z and 08:49:57Z (3.1 s and 3.6 s). Post-migrate reconcile 0 violations; validate passed. Release file written with `Invoke-CloudFlyway.py prepare` on `80988120`.
- Read-back: history 161 rows, all successful. `"Borrowers"."AI Messages Enabled"` boolean NOT NULL DEFAULT false with the R210 comment; 88 rows, 0 true. Owners and access lists of `loan_rollover_calculation_v1`, `pwa_submit_operation_v2` and `pwa_borrower_version_v2` unchanged. Owners' `postgres` memberships back to inherit, set and admin false.
- Image `mw-credit-app/api@sha256:111494982cce804f27d4ad28ae89006fd9d3f09793bb3e81a516aa9e07abf48a` (build `64be2adf`, `_MW_RELEASE=R210`). Terraform image-only plan 0/3/0 applied 09:00:39 to 09:01:15Z; re-plan clean. Revisions read `00121-w85`, command `00138-qfv`, chat `00090-gc5`. Hosting `847a0638fe14f151` to `9ad7acad5a2e43b2` (release `1796461381991000`), 09:02:54 to 09:03:02Z; `.env.live-dev` written from Secret Manager and deleted after the build, bundle settings identical to live R209 DEV.
- Smoke: `/health` R210 `80988120` on read, command and chat; build-version R210 on web.app and dev-lm; `sw.js` no-store; 0 ERROR, 5xx, 57014, 25P02, 42501 and P5B* since 09:00:39Z.
- Rollback: `dev.activation.before-r210` (`ac96dae0…`) and Hosting `847a0638fe14f151`; V160 and V161 stay (an older image never calls them); restore from the V159 backup only if needed. Evidence: `promotion-packages/r210/`.

## PROD promotion record (Forge, 5 December 2026 UTC)
Owner instruction: "You have my approval to push this release all the way to prod". Package `80988120`, baseline R209 `14cc43b4`. Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_prod`, site `mw-credit-prod-737787224638`.
- Backup `prod-promotion-9d4fa09a8d784c6bb4bcf9e2fb68ba30` at V159 (sha256 `a72d028e…2b59`, 44 tables, restore passed, fingerprints matched), 09:04:03 to 09:06:51Z. CONNECT preflight 09:07:04Z (`e6a8969a…9568`, 18 retained roles, 0 DEV sessions). `check`: only [160, 161] pending, 0 writes. `mw_app_prod_journal_owner` window 09:07:50 to 09:09:35Z, restored. `apply` 09:07:58 to 09:09:21Z, V160 and V161 installed 09:08:39Z (3.3 s and 4.0 s). Release file on `80988120` from the start (no deviation).
- Read-back: history 161 rows, all successful; column present, 56 rows, 0 true; routine owners, access lists and `"Borrowers"` access list unchanged; routine bodies match DEV.
- Image `mw-credit-app-prod/api@sha256:6c766be574a3a06d26737173d997b6fe0e9b75874f490f1bbabeaf43b9cc17a1` (build `eac47595`). Runner `--check` passed before and after. Terraform 0/3/0 applied 09:11:27 to 09:12:04Z; re-plan clean. Revisions read `00086-7s4`, command `00092-sj2`, chat `00070-4p8`. Hosting `ed2a7c7f501e4f13` to `ade306ac830d2d66` (release `1796462009169000`), 09:12:51 to 09:13:36Z.
- Verification (read-only): `/health` R210 `80988120` on all three; build-version R210 on lm.mw-credit.com and web.app; `sw.js` no-store; unauthenticated requests refused; 0 ERROR, 5xx, 57014, 25P02, 42501 and P5B* since 09:07:58Z; no payment, notification or job.
- Tag: `R210` (annotated tag object `a2b1448622511f8c08907c5a01d5075f69f7aaa9` on `80988120b8c3d1f6bbe068c120f716e359169d1a`), Release tag workflow run 47503411402, success.
- Component versions: PWA, read, command, chat and schema (V161) R210; notify and jobs R202; agent R205; Grafana R204 (`render --check` ok). `drift --env all`: 0 drift, 11 unverified (DEV and PROD PWA, read, command and chat match R210 at `80988120`; the unverified are credentialed or unobserved facts: notify, jobs, schema, agent, Grafana dashboards, Metabase reports and the PostgreSQL vendor version). Info: closure pending until this pull request merges.
- Rollback: `production.activation.before-r210` (`c69fed8b…`) and Hosting `ed2a7c7f501e4f13`; V160 and V161 stay; restore from the backup only if needed. Evidence: `promotion-packages/r210/` and `promotion-receipts/R210-prod-receipt.json`. Private material outside Git: `/root/.mw-private/MW-Credit-App/promotion-packages/r210/`, mirrored to `gs://mw-credit-operator-private-737787224638/promotion-packages/r210/`.
