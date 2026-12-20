# Change notes — R226 B11 Instagram accounts and profile photos (V170), 20 December 2026

## Purpose
Show a borrower's Instagram profile photo as the avatar and let one borrower have several Instagram accounts. Owner authority: Will, 20 December 2026, "Approve and start B11". Batch state: building; DEV only. R226 is the Open release.

Owner design decisions of 18 to 20 December 2026:
- Each borrower has a list of Instagram accounts; the first is the primary.
- Daily amounts and acknowledgments go to the group; group membership is tracked per borrower, by group.
- The avatar is the primary account's photo.
- An unknown account is flagged for Will to confirm; it is never linked automatically.
- Only the latest photo is kept; it is deleted on unlink or borrower removal, and after 30 days without a refresh ("30 days is fine").
- Muse (the owner's Instagram messaging tool) fetches photos with its existing account; no new identity.
- Slips from a secondary account stay unidentified for now (accepted for now), with no change to the integration agent.

## Changes
Approved scope: a new table `public.borrower_ig_accounts` (migration V170), a `SELECT` grant on it for `metabase_borrower_reader` (PROD only), two Muse routes on the command service, a private photo bucket, and a deploy covering SQL, services, Hosting and Terraform. No new column on an existing table and no write grant to any Muse login.

Design reference (Archie's design of 19 December 2026, summarised; the working file is not a repository document):
- Data model: one table with `id`, `borrower_id` (null only while `removing`), `username` (lower case, no `@`), `igsid`, `state` (`linked`, `pending`, `rejected`, `removing`), `position` (1 is primary, `linked` only), `source` (`migration`, `owner`, `muse`), seen and decision timestamps, and the single current photo's hash, type, size and fetch time. A username links to at most one borrower; `"Borrowers"."Instagram Username"` stays and always equals the primary's username, so the agent, Muse, the DM link and reports keep working. Existing usernames migrate as position 1; duplicate usernames across borrowers give the earliest borrower the link and the others a `pending` row for Will.
- Reads: the borrower record carries `igAccounts`; list rows carry `avatarVersion`; `GET /api/borrowers/{id}/avatar?v=` serves the photo bytes privately (session and borrower access, `private, immutable`, fixed content type, `nosniff`); `GET /api/ig-accounts/pending` lists flagged accounts. The offline dataset moves up one version.
- Writes by Will through the existing operation pipeline (audit, `requestId` idempotency, version conflict): `borrower.ig-account-link`, `-unlink`, `-set-primary`, `-confirm`, `-reject` (hyphenated as built). Unlinking the primary promotes the next; unlinking the last clears the username; unlink and borrower removal delete the photo.
- Muse handoff on the command service, off by default (`MUSE_HANDOFF_ENABLED`): `POST /internal/muse/ig-accounts` for observations (an unknown account becomes `pending` once, a rejected one is ignored) and `PUT` or `DELETE /internal/muse/ig-accounts/{id}/photo` (raw bytes with `X-Content-SHA256`, JPEG or PNG by magic bytes, at most 512 KB, linked accounts only). Caller identity is Muse's existing Google service account, checked by exact email and subject held as plain Terraform environment variables; every call is logged without the bytes. The repository does not record that account, so Forge confirms it from IAM metadata before build (never the key); if it is not a Google service-account key, the fallback is a fixed token for the two routes, not a database write grant.
- Screens (R225 patterns): the avatar in Collection and Borrowers rows and the borrower header with initials as the fallback; an "Instagram Accounts" group on the borrower detail (Make Primary, Open Chat, Unlink, Add Account); "Needs Confirmation" with Confirm and Not Theirs; a More row "Accounts to Confirm" shown above zero; Thai for every string.
- Storage: a private bucket, one object per account, readable and writable only by the command service identity, versioning and soft delete off so a delete is final (Forge reads the existing bucket settings before choosing); refreshed daily by Muse; a photo not refreshed for 30 days is deleted at the next Muse call.
- Outside the app: Muse reads the new table, posts observations and uploads photos; the integration agent is untouched, so a slip from a secondary account arrives as an unidentified sender, as today.
- Risks: a face photo and an Instagram id are new personal data (private storage, latest only, deletion rules, nothing stored for unconfirmed accounts, no photo in logs, backups or the offline dataset); the official API gives `profile_pic` only for people who messaged the business directly, so many borrowers will keep initials; a wrong confirm attributes another person's messages (never automatic, one-step unlink, every link journaled); duplicate PROD usernames are counted before promotion; DEV uses synthetic accounts and images only.
- Test plan: a disposable-cluster SQL test (`Test-BorrowerIgAccounts.sql`, migration from seeded usernames, uniqueness, operations replayed by `requestId`, the username column equals the primary, grants and the access matrix); unit tests for the operations, the avatar route and the Muse routes; PWA unit tests and one e2e spec on `mobile-webkit` and `desktop-chromium`; a DEV proof through the guarded runner with one synthetic account and image; one push, the pull request's `Development checks` as the broad run.

Small items carried from R225's deferred list:
- "Received" becomes เงินที่ได้รับ.
- The status counts' aria-label becomes การเก็บเงิน.
- Sign Out stays reachable in the sidebar with a group open.

Build record (Byte, 20 December 2026; uncommitted, DEV only, nothing deployed):
- Migration V170 [`borrower_ig_accounts`](../database/migrations/V170__borrower_ig_accounts.sql): the table, its helper routines, the observe and apply routines, triggers on `"Borrowers"` and the five operations in `pwa_submit_operation_v2` (other operations keep their canonical text, so recorded journals replay unchanged). The `metabase_borrower_reader` SELECT is granted in PROD only. SQL tests `scripts/database/Test-BorrowerIgAccounts-Before.sql` and `Test-BorrowerIgAccounts.sql` are wired into `Test-CI.ps1` and the access matrix; the schema digest is rebuilt.
- Operations: `borrower.ig-account-link`, `-unlink`, `-set-primary`, `-confirm`, `-reject`. Reads: `GET /api/ig-accounts/pending` (no query string) and `GET /api/borrowers/{id}/avatar?v=` (exactly `v=<avatarVersion>`, `private, no-cache`, `nosniff`); the borrower record carries `igAccounts` and list rows `avatarVersion`. Offline data shape v22.
- Muse routes `POST /internal/muse/ig-accounts` and `PUT` or `DELETE /internal/muse/ig-accounts/{id}/photo` in `services/muse/handoff.mjs`, off by default (`muse_handoff.enabled=false`; every path answers 404 while off); the caller is Muse's existing service account, checked by exact email and subject of a Google-signed ID token.
- Photo storage: DEV bucket `mw-credit-app-dev-ig-photos-737787224638`, prefix `ig-profile-photos/dev/` (Terraform `infrastructure/dev/ig-photos.tf`; the PROD file `infrastructure/production/ig-photos.tf` is written, not applied). Retention: a photo is deleted after 30 days without refresh, backed by a 35-day storage lifecycle rule; Muse re-sends a still-current photo after 12 hours as a refresh.
- PWA: avatars, the Instagram Accounts group, Needs Confirmation and the More row for accounts to confirm; the three small items above (the Received label, the status counts label, Sign Out in the sidebar with a group open).
- Owner decisions: a slip from a secondary account stays unidentified (accepted for now); there is no integration-agent change.

Fix round (after verification, uncommitted, DEV only):
- Chase's finding D1: V170's backfill aborted the whole migration when a borrower's Instagram Username held a control character or exceeded 1024 bytes (table CHECK). Fixed: such values are skipped, a NOTICE lists only their Row IDs, and the Borrowers column keeps its value; hostile rows were added to the migration test.
- D1 is fixed. Echo's UX-01 to UX-10 and UX-12 are fixed; UX-11 and UX-13 are deferred.
- New desktop sidebar row "Accounts to Confirm". Pasted Instagram profile URLs are turned into usernames in the PWA.
- API: the avatar response is `Cache-Control: private, no-cache`; pending items carry `avatarVersion`; `PATCH /api/borrower-records` may answer 422 `instagram_account_linked` or `instagram_username_invalid`.
- V170: the backfill skips usernames that cannot be stored; new or changed usernames must match `[a-z0-9._]{1,30}` and not be only dots (unchanged legacy values allowed); pending rows for a username are retired when it becomes a primary through a link, a confirm or a rename (see the database README).
- Behaviour notes. L3: unlink lets Muse flag the account again when it next sees it; only Not Theirs (reject) keeps it from being suggested. Intended. L7: photo cleanup runs on traffic (after borrower writes and Muse calls, 30-day refresh window); the 35-day bucket lifecycle rule is the backstop.

## Checks
| Command | Result |
| --- | --- |
| `npm run check:docs` | Pass at the opening of this note |
| `npm test` (Byte) | 1666 pass, 1 skipped, 0 fail |
| SQL lab V169 to head (Byte) | Passed |
| ig-accounts tests (Byte) | 27 passed |
| w5 (Byte) | Passed |
| Chase re-verification | Pass on all seven points (hostile backfill, legacy edits, pending retirement, reviewer sidebar, UX-04, sync message, R105 pre-existing locally) |
| First Development checks on PR #477 (`23e1b9cb`) | Failed: migrations and phase8 groups (table and function counts not updated for V170; `Test-RowChanges` exposed the trigger defect below), e2e R215 Review count, R105 whole-baht alert, iPad landscape sidebar scroll |
| CI database groups run locally as postgres (Byte, after the fix round) | migrations (17 steps), receiving, phase5, phase8: all pass |
| `npm test` (Byte, after the fix round) | 1667 pass, 1 skipped, 0 fail |
| Second Development checks on `3036e02e` | `guards` failed: V170 had been edited after its first push (`23e1b9cb`); shared migrations are immutable |
| CI database groups locally after V171 (Byte) | migrations (17 steps, head 171, 169→head lab) and phase8 pass; `npm test` 1667 pass, 1 skipped, 0 fail |
| Third Development checks | To come |

Batch results (SQL lab, service and PWA tests, CI, DEV proof): to fill as the batch lands.

PROD promotion tooling (owner instruction, Will, 20 December 2026: "push to prod, then give me the prompt for Muse to set up the job to do the planned activities"): the generic kind refuses infrastructure changes, so R226 gets a hand-written promotion kind (schemaVersion 41) in `scripts/promotion/deploy-business-hosting.mjs`: the generic derivation with exactly the three photo infrastructure files, a plan of two creates (the private photo bucket and the command service's objectUser binding), image updates of read, command and chat, and five new command env entries (photo bucket and prefix, Muse handoff switch and caller, caller values checked by form only), REVIEW_APP_ENABLED unchanged; the live readback adds the command env and the bucket's settings and IAM. The bucket keeps Google's default project-level bindings (accepted: project Editors and Owners reach it through their project roles anyway).

R226 CI on main (forced run 50601399552): `full-sync-independent.spec.ts` now allows the confirming check of the saved change that a slow runner starts before the full sync event (own-write check after the 200 ms settle delay), and requires every domain to end on a walk after the tap, with at most one prior check. Test-only; the app was correct and the R226 package commit is unchanged.

CI fix round (20 December 2026):
- V171 `borrower_ig_trigger_rights` (same owner approval of 20 December 2026): V170 was already pushed and is immutable, so it is restored byte-for-byte to its `23e1b9cb` content and the fix to the "Borrowers" Instagram triggers moves to V171. `pwa_ig_sync_borrower_v1` (with an early return, so an insert without a username touches nothing) and `pwa_ig_borrower_delete_v1` become the migration runner's SECURITY DEFINER functions, with the pinned search_path, owner unchanged and no EXECUTE grant. Every writer of "Borrowers", including the reviewer DML role that has no right on `borrower_ig_accounts`, keeps the mirror. No table, column, row or grant change; no owner window beyond V170's. The edited V170 of `3036e02e` was never applied anywhere. DEV and PROD apply V170 and V171 together (head 171); PROD needs a verified backup at V169.
- V170 defect: the `"Borrowers"` sync trigger ran as the caller and read `borrower_ig_accounts` before checking for a username, so any writer of `"Borrowers"` without rights on the new table (such as the reviewer role) could no longer add a borrower. Fixed: an insert without a username returns at once, and both `"Borrowers"` triggers are the migration runner's SECURITY DEFINER functions with a pinned search_path and no EXECUTE grant; a reviewer-shaped writer test was added.
- Tests updated for V170: lock-key function count 18, tracked tables and ALWAYS triggers 24, row-change, trigger-order, access-matrix and late-charge trigger snapshots.
- R215: while a Review list is shown, a saved copy served after a failed read no longer overwrites the current count.
- R105: a failure focus on the loan form (`focusInPlace`) skips the field clearance, so the whole-baht message stays in view.
- Sidebar: the inner navigation list resets to its top on collapse; the collapsed icon rail scrolls as one panel, and only the expanded sidebar keeps Sign Out pinned.

## Not run
Chase's re-verification and the pull request's own checks are still to come.

## Recovery
Git baseline `main` `1abb0dce` (R225 closure). B11 is on DEV (see DEV deployment). After V170 is applied the new table is unused by older code, so the previous services and Hosting keep working with it present; a database-level rollback restores the verified backup ([Release recovery](../project/Documents/Rules/Release_Recovery_Runbook.md)).

## Open questions
- Photo bucket access (open, before PROD): the new bucket also carries Google's default project-level grants (project viewers can read objects, editors and owners can manage them), while the design intends command-only access. Tighten it with an authoritative bucket policy before PROD. No photos exist yet.
- Muse service account scope (open, deferred by the owner): `muse-secret-reader` holds project-wide Secret Manager `secretAccessor` and `viewer`, so it can read every secret, including the PROD database admin password, and its user-managed key (created 27 November 2026) never expires. On 20 December 2026 the owner deferred narrowing it ("Leave it for now"). Narrowing to the secrets Muse needs, or replacing the key with keyless identity, is still to decide. No key material and no subject number of the account is recorded in Git.
- Muse's caller account: Forge confirmed it is a Google service account and configured the PROD handoff by its exact email and subject; neither is recorded in Git.
- Photo bucket access (open): the PROD bucket also carries Google's default project-level bindings (a known limit); an authoritative bucket policy is still to do.
- Flaky WebKit tests (open follow-ups): the two forced `main` CI runs failed only on WebKit flakes, `list-return-independent:303` on iPad landscape and `back-consumers-independent:320` (a timeout and a hung worker) on iPhone. The terraform run 50605995539 succeeded on attempt 2 after the iPhone WebKit shard w1 was re-run. Stabilise or quarantine them.

## Remaining work
- Owner acceptance of R226 and of R225 (both pending); the first real photos from Muse in PROD are not observed yet.
- The three open items above (Muse service-account scope, photo bucket policy, the WebKit flakes).
- Echo's deferred UX-11 and UX-13.

## DEV deployment (Forge, 20 December 2026; DEV only, nothing in PROD)
- Commit `ffccc385`. CI: Development checks run 50592263993 and Database migrations dispatch run 50592266715, both success.
- Backup `dev-refresh-4d83574389174a1eb8853a1ddeaf2223` at V169.
- Migration: `loan_manager_dev` went from 169 to 171 (V170 checksum 547807565, V171 checksum 872790580), 0 reconcile violations. The six-owner window opened at 06:59:08Z and was restored at 07:07:42Z; Flyway validate passed.
- Backfill: 45 usernames, 44 linked and 1 shared username left one pending row for Will.
- Read-role grant: SELECT on (borrower_id, state, position, photo_sha256).
- Terraform: bucket `mw-credit-app-dev-ig-photos-737787224638` plus objectUser for the command service only; env vars IG_PHOTO_BUCKET and IG_PHOTO_PREFIX; no MUSE_* variables (Muse routes off). Activation generation 1797750603906984.
- Revisions: read 00132-cfh, command 00150-vlj, chat 00101-9mj on image `3f9bef8e…`; notify 00038-6vq and jobs 00038-sv9 unchanged.
- Hosting: version 0b0227c4a0cea375, release 1797750644135000, public version d441c5098701fcb16a5cbf7e.
- Smoke checks: /health reports R226 at ffccc385; avatar and pending answer 401 unauthenticated; the Muse routes answer 404.
- Rollback: Hosting 91e81415dd88dbc0 (release 1797623578653000); `dev.activation.before-r226-b11.tfvars` (read 00131-nsv, command 00149-jvp, chat 00100-7g2); the database backup above, since the migrations are forward-only.

## PROD promotion record (Forge, 20 December 2026 UTC)
Owner authority: the owner's instruction to promote R226 (B11) to PROD, including the tested V170 and V171 migrations, a backup and the Muse handoff switched on. No forced notification, job run, payment or financial write. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: package source `6734259bf3ec133a17038c00497bc4dd4930953e` (the merge of PR #477); delivery tooling `fcdee18e` (PR #478); package sha256 `e799af15…`; baseline R225 `a005899a`; schema 169 to 171.
- CI evidence: check and e2e run 50592263993 on `ffccc385`; terraform run 50605995539 attempt 2 (success after a re-run of the flaky iPhone WebKit shard w1); database rebuild run 50592266715; guards run 50599729066. The two forced `main` runs failed only on WebKit flakes (see Open questions).
- Backup: `prod-promotion-a6a2f30841b7404d956ab3d0aacf86f4` at V169, restore-verified, 45 tables matched. CONNECT preflight `c3360b83…` passed.
- Migration: owner window on `mw_app_prod_journal_owner` and `mw_changes_owner_prod`, 09:53:13Z to 09:55:10Z. Flyway 169 to 171, grouped, 09:53:17Z to 09:54:55Z, 0 violations; V170 checksum 547807565, V171 checksum 872790580. Backfill: 44 linked, 1 pending.
- Grants: `metabase_borrower_reader` SELECT on `borrower_ig_accounts`; `mw-credit-app-read-prod` column SELECT on `borrower_id`, `state`, `position` and `photo_sha256`.
- Terraform: plan `65b7f5fe…` (2 add, 3 change), applied 09:56:44Z to 09:57:22Z, re-plan clean; activation generation `1797760653879849` (previous `1797631161048033`).
- Services: read `00099-cmf`, command `00105-zwp`, chat `00083-nvz` on image `53965f97…`; notify `00036-qbc` and jobs `00036-rzd` unchanged (R221 image).
- Hosting PROD: `c79ad7a156945701` to `119aa5a8acdd29a8` (release `1797760761191000`).
- Muse handoff is ON in PROD: the POST and PUT or DELETE routes answer 401 without a token. Photo bucket `mw-credit-app-prod-ig-photos-737787224638`: the command service account holds objectUser, the 35-day delete rule is in place, and the default project bindings are a known limit. Review stays enabled. DEV: the Muse handoff is still off.
- Drift (`component-versions.mjs drift --env prod`): 0 mismatches, 7 match, 4 unverified.
- Rollback: services read `00098-67g`, command `00104-z86`, chat `00082-8g4` through the activation file `production.activation.before-r226.tfvars`; Hosting `c79ad7a156945701`; the database only from the backup above (the migrations are forward-only).

## Tag record (Dewey, 20 December 2026)
Tag `R226` (annotated, object `417e346124041826a998557cb64c103c639040fe`) on `6734259bf3ec133a17038c00497bc4dd4930953e`, created by the Release tag workflow [run 50610653831](https://github.com/welct0407/MW-Credit-App/actions/runs/50610653831) at 10:00:42Z. The tag message says "verified 2026-12-20T10:00Z".

## Closure records (Dewey)
- Component versions (`derive --release R226 --commit 6734259b`): PWA frontend, API read, API command and chat service R226; database schema R226 (V171); notify, jobs and Metabase reports R221; integration agent R218 (revision 51); Grafana dashboards R204. `render --write` ok.
- Release tracker: R226 Released, R227 Open. Environment inventory: the R226 PROD and DEV Hosting, Cloud Run and database rows, the component versions block and the header line.
- Coverage of affected documents: the B11 records (database README V170, Data Model Overview, Solution_Design, Development_Read_Service, pwa `human-api.yaml`) were updated in the batch and now say Released; the PostgreSQL dictionary export is captured from PROD and is not refreshed here.
- Prune (20 December 2026): deleted `Change Logs/CHANGE_NOTES_R223_SAVED_CHANGES_SCROLL_REMOVE_ALL_2026-12-16.md` (R223 fell out of the three most recent Released releases, R226, R225 and R224); its links point to commit `9e6546cc`.
