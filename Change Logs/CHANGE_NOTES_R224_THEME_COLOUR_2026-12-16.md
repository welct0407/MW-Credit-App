# Change notes — R224 theme colour per account (V169), 16 December 2026

## Purpose
Owner request (Will): let each user choose the app's theme colour on the About page. Source: the pending task "Theme colour selection in About page", added 13 December 2026. R224 product work. The work started as R223 and moved to R224 because R223 was frozen for the Hosting-only Saved changes scroll fix (owner-authorized PROD scope). It was held until the R222 release (tag R222 on `49bcd56c`, closure PR #469, `main` `a17a718`; `main` merged into the branch at `360f9a2`) and then until the R223 release (tag R223 on `2e107baa`, PR #470; closure PR #472, `main` `e60c613a`), at the owner's instruction. PR #471 merged `main` at the R224 merge commit (the merge commit that carries these records). Status: applied to DEV (incl. follow-up); PR #473 awaiting merge; PROD awaiting owner instruction. PR #471 was merged into `main` as `6f8c4495` at the owner's instruction ("merge, and test it in Dev using test account and let Echo review the app in Dev", 16 December 2026); V169 was applied to DEV on 16 December 2026 (installed 14:10:46Z after a verified backup at V168).

## Changes
Owner decisions of 16 December 2026 (Will):
- Offer an Appearance section on About with "Environment colour" (the default, today's look), 8 presets and a custom `#rrggbb`. Presets: Blue `#0b57d0`, Navy `#1f3a70`, Indigo `#3f51b5`, Teal `#0b6e78`, Violet `#5b3cc4`, Plum `#7a3b7d`, Slate `#3c4a5c`, Charcoal `#303030`.
- Save the choice per user account, not per device. Echo's per-device recommendations were superseded by this choice. The owner's choice of per-account persistence authorizes the new column.
- Scope "accent plus header": the colour fills the header and bottom navigation, tints the section and group heading fills, and drives the accent family.
- Custom colours are not restricted ("don't block, leave custom colours open"). The environment stays identifiable through the status-bar `theme-color`, the 4px environment strip at the top of the header and the DEV tag.
- The environment stays visible: the status-bar `theme-color` stays orange (DEV) or pink (PROD), as do the 4px environment strip at the top of the header and the DEV tag.

Design (Archie, Byte, Echo):
- Database: `database/migrations/V169__partner_theme_colour.sql` adds the nullable column `theme_colour` to `public."Partners"` with CHECK `^#[0-9a-f]{6}$` (null means Environment colour). V169 patches four routines. It replaces `pwa_submit_operation_v2` (the canonical gate, which accepted exactly three preference fields; it now accepts the optional `themeColour`, placed last, and a command without it produces the same text as before, so journaled commands replay unchanged), `pwa_apply_preference_v2` (the key is optional and backward compatible: absent keeps the stored value, JSON null clears it to the environment colour) `pwa_preference_version_v2` (the hash includes the colour only when non-null, so existing versions do not change) and `pwa_apply_management_v2` (the partner version excludes the theme colour).
- Services: `services/contracts/preference-command.mjs` gains an optional `themeColour`; the read in `services/business/preferences.mjs` returns `themeColour` through `to_jsonb(p)->>'theme_colour'`, so integration tests pinned to older migrations read null. The chat planner never sends `themeColour`; `services/chat/assets/schema-digest.json` was regenerated.
- PWA: `apps/pwa/src/theme-colour.ts` computes the derived colours (header text, accent text, tints) so contrast is at least 4.5:1; a light custom colour is therefore never rejected. Header text on a custom colour is white if it reaches 4.5:1, otherwise `#202124` if it reaches 4.5:1, otherwise whichever of white or black gives more contrast; a full RGB grid at step 15 reaches 4.5:1 for both the on-fill text and the accent on its soft tint. An unsaved theme choice belongs to one account and is ignored for any other. A per-account localStorage mirror is applied before React renders, so there is no flash at start-up. Saving uses the offline-capable `preference.update`. Read-only users have no picker, because preference saving needs command access; the picker shows only when signed in with command access.
- Header border: the live app header has no border today (`.live-shell .topbar{border:0}`), so the 4px environment-colour strip is drawn only while a theme colour is set, as an inset shadow, so the header height is identical with and without a theme. The default look is unchanged.
- Partner version: the theme colour is excluded from the partner management version in both places (`services/business/management.mjs` hashes `to_jsonb(p)-'theme_colour'`, and SQL does the same in `pwa_apply_management_v2`). The upgrade therefore changes no partner version, and a theme change never conflicts with a partner edit.
- Tests: new SQL test files `scripts/database/Test-ThemeColour-Before.sql` and `scripts/database/Test-ThemeColour.sql`, wired into `scripts/database/Test-CI.ps1` on both CI routes; the `Test-DevTestPartner.sql` expectation is updated; new unit test `tests/unit/partner-version-theme.test.mjs`.
- UX: Echo's codes THEME-UX-1 to THEME-UX-8. Echo's visual check at `bb0713f` found THEME-UX-9 (must-fix: the picker layout was overridden by `.borrower-record` rules) and THEME-UX-10, 11 and 12; all are fixed in `9ff384a`, together with the new `--theme-strip-separator` variable and the compact-row e2e assertion. Echo's re-check on `360f9a2` is pending.
- Forge: not applicable (no infrastructure change).

Code commits: `bb0713f` (Byte), review fixes `1040b00` and `9ff384a`, DEV follow-up `e0c0d46e` (its speed-up reverted in `875956ea`); PR #471 merged as `6f8c4495`. Documents updated: this note, `project/Documents/PWA_Data_Model_Overview.md`, `database/README.md`, `docs/Development_Read_Service.md`, `project/Documents/Development_Changes.md`. Also updated: `project/Documents/Release_Tracker.md`. `project/Documents/Environment_Inventory.md` changes after promotion; the Data Dictionary follows a PROD capture (see Not run).

## Checks
| Command | Result |
| --- | --- |
| `npm run lint` | The same two pre-existing findings (`1040b00`, Byte) |
| `npm run typecheck` | Pass (`1040b00`, Byte) |
| Focused unit tests | 32 pass, 0 fail, 1 skip (`1040b00`, Byte) |
| `npm test` (full) | 1593 pass, 0 fail, 1 skip (`1040b00`, Byte) |
| Theme SQL test (`Test-ThemeColour.sql`, disposable) | Pass (`1040b00`, Byte) |
| Full `Test-StatementBatch` on disposable | Pass; 169 migrations, schema matches `public-functions.sql` (`1040b00`, Byte) |
| e2e V169, desktop and mobile Chromium | 2 passed (`1040b00`, Byte) |
| `npm run check:docs` | Pass (records commit after `1040b00`) |
| Visual check (Echo) at `bb0713f` | THEME-UX-9 to 12 found, fixed in `9ff384a` |
| Visual re-check (Echo) at `360f9a2` (iPhone WebKit; desktop Chromium while HEAD was `6a63fc2`, records only) | THEME-UX-9 to 12 pass; Thai at 430px passes; no new findings |
| Final review (Chase), `bb0713f..9ff384a` and the merged tree `360f9a2` | Pass, no findings; the R2 hash text is consistent between `management.mjs` and `pwa_apply_management_v2` |
| `npm run typecheck` at `360f9a2` (Chase) | Pass |
| `npm test` at `360f9a2` (Chase) | 1599 tests, 1598 pass, 0 fail, 1 skip |
| e2e V169 at `360f9a2`, mobile and desktop Chromium (Chase) | Pass |
| Reused by Chase | lint, focused unit tests, theme SQL and full `Test-StatementBatch` from Byte at `1040b00` and `9ff384a` |
| PR #471 `Development checks` on `d591dfb` | Pass: all shards including the iPhone and iPad WebKit shards, database rebuilds, lint, test; mergeable clean |
| PR #471 required check on the records head `ec690ead` (run 49819807929) | Pass (evidence reused); merged as `6f8c4495` |
| DEV functional test (Chase, test account `claude-dev-test`, write guard allowing only `preference.update` of `themeColour`, 14:25Z to 14:34Z) | Steps 1 to 9 pass: presets, custom, invalid input, Environment colour; API negatives (400 `invalid_request` for uppercase, short, number and empty; 422 `source_conflict` for a stale version); partner version unchanged across theme changes; sign-out and sign-in; no ERROR or 5xx; final `themeColour` null. Found: "Preferences saved." never shows, and the save takes 6.5 to 8.4 s on the client |
| DEV UX review (Echo; real WebKit iPhone 17 Pro Max and desktop Chromium; Teal, Charcoal, `#ffd54f`; Dashboard, Collection, a borrower, Cash, Saved changes) | Pages coherent, money and status colours untouched; THEME-UX-13 to 15 found (below); final `themeColour` null |
| Follow-up `e0c0d46e` (Byte): `npm run lint` | Pre-existing findings only |
| Follow-up `e0c0d46e`: `npm run typecheck` | Pass |
| Follow-up `e0c0d46e`: focused unit tests | 32 pass, 0 fail, 1 skip |
| Follow-up `e0c0d46e`: V169 e2e, Chromium | 2 passed |
| Follow-up `e0c0d46e`: R062, R063, R102 and R122 e2e, desktop Chromium | 9 passed |
| Follow-up `e0c0d46e`: review (Chase) | Pass, no defects (see Review); typecheck, `npm test` 1599/0/1 and R062, R063, R102, R122 and V169 on mobile-chromium 10 passed at `e0c0d46e` |
| PR #473 `Development checks`, run 49827464754 on `bb13e443` | Fail: 11 e2e tests (7 `phase5-borrower-independent`, 3 `collection-read`, 2 `pay-forward`) across Chromium, iPhone WebKit and iPad WebKit; cause and decision in the follow-up section |
| Revert `875956ea` (Byte): the 11 failing tests, mobile and desktop Chromium | Pass |
| `875956ea`: `:237` and `:333` repeated 4x on two projects | 16/16 pass (16/16 failed before) |
| `875956ea`: the three spec files in full, mobile-chromium | 116 pass, 1 skip |
| `875956ea`: V169, R062, R063, R102 and R122 e2e | 20 pass |
| `875956ea`: `npm run lint`, `npm run typecheck`, `npm test` | Lint pre-existing findings only; typecheck pass; `npm test` 1599 pass, 0 fail, 1 skip |
| PR #473 `Development checks`, run 49833654872 on `21185574` (`875956ea` plus records) | Pass. Attempt 1: the iPad portrait p3 shard was cancelled while hung in `playwright install-deps webkit`, with no test run (one comment posted on the PR). Attempt 2: re-run once, all green |
| DEV follow-up deploy (Forge) | Hosting only: `6fbfbc3561dae048` to `8a2bb9b5de2b87bb` (`21185574`), 16:18:12Z to 16:18:21Z; rollback `6fbfbc3561dae048` (record: DEV deployment record, follow-up) |
| DEV re-check (Chase, test account, guard `themeColour` only) | Steps 1 to 7 pass: the served commit is `2118557`; "Preferences saved." appears and stays at +2 s and +10 s; a second colour cycles the messages; the hint is present; invalid input is not saved; `#FFD54F` becomes `#ffd54f`; failure with nothing pending (`GET /api/preferences` blocked in-page) shows the connection wording and the radio reverts; click to saved 6.5, 5.8 and 5.8 s (before 6.5 to 8.4 s); no ERROR or 5xx; final `themeColour` null |
| DEV re-check (Echo, iPhone WebKit and desktop Chromium) | THEME-UX-13, 14 and 15 pass; Thai hint checked on desktop; final `themeColour` null; new nice-to-haves below |

## Review
Chase's review of `bb0713f`: D1, R1, R2, R3 and N2 are fixed in `1040b00`. N1 (the Dashboard `#1a73e8` and the `#2563eb` focus outlines) is left unchanged by intent.

Chase's review of the follow-up `e0c0d46e`: pass, no defects. A `preference.update` cannot be double-sent or retried without reconciliation; the status-read skip applied only to never-dispatched rows; the server journal is idempotent by `requestId`; a stale cached version gives `source_conflict`. Checks at `e0c0d46e`: typecheck passed; `npm test` 1599 pass, 0 fail, 1 skip; R062, R063, R102, R122 and V169 on mobile-chromium 10 passed. The send-path part of `e0c0d46e` was later reverted in `875956ea`.

## DEV findings and follow-up (16 December 2026)
- THEME-UX-13 (must-fix): the saved message is wiped. Cause confirmed. Fixed in `e0c0d46e`, kept by `875956ea` (row messages are kept apart from final outcomes).
- THEME-UX-14 (must-fix copy): the failure message points to an empty Waiting to sync. Fixed in `e0c0d46e` (connection wording when nothing is pending, EN and TH, colour or generic). Cause inferred from the code.
- THEME-UX-15 (nice-to-have): the light-colour hint. Fixed in `e0c0d46e`.
- THEME-UX-16: the grey Closed loans heading is intentional muting from R202 (`3a743b08`); no change. THEME-UX-17: the sidebar highlight on Saved changes is not from this feature; no change.
- Slow save (6.5 to 8.4 s on the client): not addressed in R224. `e0c0d46e` also carried a speed-up (the online version read straight from the server, and no status read before posting a just-saved, never-sent request); PR #473's first CI run (49827464754 on `bb13e443`) failed 11 e2e tests (7 in `phase5-borrower-independent`, 3 in `collection-read`, 2 in `pay-forward`; Chromium, iPhone WebKit and iPad WebKit shards). Cause: in those harnesses the preference mock returns no version, so a language save is refused and the app restores the previous language; the faster path made that refusal arrive before the tests' Thai checks. The real service returns a version, so production is unaffected. Decision (orchestrator): the speed-up is reverted in `875956ea`; THEME-UX-13, 14 and 15 remain. The save time can return later as its own measured change, after the harnesses get a stateful preference mock. The causes of the 7 s (a version read re-running during offline-data commits, a slow IndexedDB bundle read on WebKit, the extra status round trip) remain inferred from the code, not measured.
- Not reviewed by Echo: Review, Thai on phone in DEV, Home Screen, iPad.

## Follow-up DEV re-check (16 December 2026)
- Hosting only on DEV (`8a2bb9b5de2b87bb`, `21185574`); no SQL, service or other change. Chase's and Echo's results are in the Checks table.
- The save is about 6 s after the revert (6.5, 5.8 and 5.8 s, against 6.5 to 8.4 s before; the small gain is not from a code change in this release). Echo judges about 6 s acceptable with interim copy (THEME-UX-21).
- New nice-to-haves from Echo, not fixed, awaiting the owner:
  - THEME-UX-18: an intermittent blank status after resetting to Environment colour on the phone, possibly an artefact of the guard blocking the offline-dataset POST; to reproduce without the guard.
  - THEME-UX-19: show the failure message in the error colour, with `role=alert`.
  - THEME-UX-20: clear "Preferences saved." when Custom is selected.
  - THEME-UX-21: interim copy for colour saves, "Colour applied. Saving to your account…" and the Thai equivalent.

## Not run
- Data Dictionary (`public."Partners"`, the two preference functions): by convention it is updated from a PROD capture after promotion (as for R220), not from source; pending.
- iPhone WebKit for the new e2e: `phase5-final-ui-independent.spec.ts` skips WebKit ("Launches Chromium directly") and only Chromium is installed in this session.
- The phase6-management integration test and the en_US collation SQL run: not run locally; the PR's CI covers both.
- Echo did not check the R222 Saved changes screen under a theme (no fixture with a saved change).
- WebKit for the V169 e2e (the phase5 spec skips WebKit by design) and real devices: unverified.
- Not reviewed on DEV: Thai on the phone, Home Screen, iPad; THEME-UX-18 is not reproduced without the guard.
- The en_US collation SQL run is covered by CI (PR #471 passed).

## Recovery
Before promotion, revert the Git commits (`bb0713f`, `1040b00`, `9ff384a`, `e0c0d46e`, `875956ea` and the records). After V169 is applied, the column is nullable and unused by older code, so the previous services and Hosting keep working with it present; restore the verified pre-V169 backup only for a database-level rollback ([Release recovery](../project/Documents/Rules/Release_Recovery_Runbook.md)).

## Open questions
- THEME-UX-18 to 21 (nice-to-haves, above): fix now or later. Owner call.
- Deploy order at promotion (confirmed by Byte): database first (V169, verified backup required, before any service that sends `themeColour`), then the read and command services, then Hosting.

## Remaining work
- Merge PR #473; the owner's decision on THEME-UX-18 to 21; PROD promotion on the owner's instruction.
- Dewey, after promotion: the Environment Inventory pins, the PROD-capture Data Dictionary update and the promotion record.

## DEV deployment record (Forge, 16 December 2026 UTC)
Package `63e36986` (PR #471 head, the merge of `main` `e60c613a`; not merged to `main`). Owner authority: "ok, deploy R224 to DEV once CI passes" (Will, 16 December 2026, relayed by the orchestrator), DEV only; no PROD read or write, forced notification, job run or financial write. CI: PR #471 `Development checks` run 49810580981 on `63e36986`, green (check, lint and every e2e shard including the iPhone and iPad WebKit shards; test, lab and database stages by evidence reuse). Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_dev`, services `mw-credit-app-{read,command,chat,notify,jobs}-dev`, site `mw-credit-app-dev-737787224638`, Terraform state `mw-credit-app-tfstate-737787224638/development`. There is no DEV agent.
- Pre-check (read-only, 13:5xZ): DEV Flyway head 168 (168 rows, 0 failed; V168 checksum 1974048087), no `Partners.theme_colour`; services on R221 `47ffed16…` (read `00129-ttl`, command `00146-vt8`, chat `00098-knj`, notify `00038-6vq`, jobs `00038-sv9`); Hosting `bb9ed518079b10ce` (R223); no DEV Cloud Run ERROR since 09:35Z. V169 routine owners in DEV: `pwa_submit_operation_v2` is owned by `mw_app_dev_journal_owner`; the other three routines and `"Partners"` are owned by `postgres`.
- Backup `dev-refresh-7ab53585a0ab41a6b3c93c7f4eb9d272` at V168 (observed 13:58:15Z, dump sha256 `68211e58…23fb`, 45 tables, archive listing and isolated restore passed, all full-content fingerprints matched).
- The six DEV owner windows (notify, jobs, ledger, changes, journal, chat) opened 14:10:30Z and were restored 14:19:15Z (standing `postgres` memberships back to INHERIT FALSE, SET FALSE; no owner keeps CREATE on `public`). V169 installed at 14:10:46Z (4,635 ms, checksum -1359145441) by `Invoke-Flyway.ps1 -Environment development migrate` from the clean checkout at `63e36986`; migrate 14:10:34Z to 14:18:34Z; post-migrate reconcile applied, 0 violations; `validate` passed (170 entries). Release manifest written from DEV (`Invoke-CloudFlyway.py prepare`, 169 migrations, commit `63e36986`, validation reference "PR #471 Development checks run 49810580981 on 63e36986", sha256 `70bfdd91…f5c5`); `verify --target dev` then passed (schema 169, nothing pending, 0 writes). Readback: `theme_colour` text, nullable, CHECK `^#[0-9a-f]{6}$`, no partner holds a value. V169 sha256 `e64525ee…2e51`.
- Image `mw-credit-app/api@sha256:ca982c028b5cc6a2c95df68df23cc4cc1de7cf6cd6a6dc01894234fdf336590a` (Cloud Build `82cd2bdc`, `cloudbuild-command.yaml` as `mw-credit-app-build`, `_MW_RELEASE=R224`, `git archive` of `63e36986`, container smoke passed). The generic derivation (`genericRoleClosures`/`genericChangedRoles`, R221 `7a7950d6` to `63e36986`) gives read, command and chat: the only image inputs changed are `services/business/management.mjs`, `services/business/preferences.mjs`, `services/contracts/preference-command.mjs` and `services/chat/assets/schema-digest.json`, each reached by those three entry points; notify and jobs stay on R221. Terraform image-only plan 0/3/0 (read, command, chat `image` only; plan sha256 `8a29e4e7…8615`) applied 14:20:58Z to 14:21:26Z; activation published (generation `1797430896531606`); re-plan clean. Revisions: read `00130-9wf`, command `00147-z6c`, chat `00099-ln7` (100%); notify `00038-6vq` and jobs `00038-sv9` unchanged on `47ffed16…`.
- Hosting `bb9ed518079b10ce` to `6fbfbc3561dae048` (release `1797430975093000`, public version `8b98f6440843202659cf46a8`, entry `/assets/index-CEsO_vCS.js`, label R224) 14:22:46Z to 14:22:55Z, built in a clean Git clone at `63e36986` with `MW_RELEASE_NUMBER=R224` (`.env.live-dev` written from Secret Manager and the live bundle, all nine settings equal to the live R223 bundle, shredded after the build); `--check` 18 files.
- Verification (read-only): `/health` R224 `63e36986` on read, command and chat; dev-lm, web.app and firebaseapp.com serve R224 (index 200, entry carries commit `63e3698`, `sw.js` no-store); unauthenticated `/api/session` (read and command), `/api/preferences` and `/api/chat/models` 401 `sign_in_required`; no DEV Cloud Run ERROR or 5xx since 14:10Z (read 14:24Z). Not checked here: a signed-in theme save and read (the owner's hands-on check).
- Rollback: `dev.activation.before-r224` (read, command and chat on R221 `47ffed16…`; notify and jobs unchanged) and Hosting `bb9ed518079b10ce`. V169 stays (nullable, unused by older code; forward only); the restore point is the backup above. Evidence: `promotion-packages/r224/` (private).

## DEV deployment record, follow-up (Forge, 16 December 2026 UTC)
Package `21185574` (PR #473 head; the follow-up `e0c0d46e` with the save speed-up reverted in `875956ea`, plus records). Owner authority: "yes, ship the fixes to DEV once CI passes" (Will, 16 December 2026, relayed by the orchestrator), DEV only. CI: PR #473 `Development checks` run 49833654872, attempt 2, on `21185574`, all jobs green (attempt 1's iPad portrait p3 shard was cancelled while hung in `playwright install-deps webkit`, before any test ran). Target verified: site `mw-credit-app-dev-737787224638`; no SQL, service or Terraform change.
- Scope: the generic image-input derivation (`genericRoleClosures`/`genericChangedRoles`) from the deployed DEV services' source `63e36986` to `21185574` gives no service; the diff is `apps/pwa/src/About.tsx`, `live-style.css`, `preference-save.ts`, the e2e spec and records (no file under `services/`, `database/migrations/`, `infrastructure/` or another image input). Flyway stays 169 (169 rows, 0 failed, read before and after); read, command and chat stay on R224 `63e36986` (`ca982c02…`).
- Hosting `6fbfbc3561dae048` to `8a2bb9b5de2b87bb` (release `1797437900991000`, public version `a70e4281b929e163784eba07`, entry `/assets/index-DhZGU-pE.js`, label R224) 16:18:12Z to 16:18:21Z, built in a clean Git clone at `21185574` with `MW_RELEASE_NUMBER=R224` (`.env.live-dev` from Secret Manager and the live bundle, all nine settings equal to it, shredded after the build); `--check` 18 files.
- Verification (read-only): dev-lm, web.app and firebaseapp.com serve the new entry (index 200, entry carries commit `2118557`, `sw.js` no-store); `/health` on read, command and chat unchanged (R224 `63e36986`); no DEV Cloud Run ERROR or 5xx since 14:10Z (read 16:19Z).
- Rollback: redeploy Hosting `6fbfbc3561dae048`. Evidence: `promotion-packages/r224/dev-hosting-followup.out` (private).
