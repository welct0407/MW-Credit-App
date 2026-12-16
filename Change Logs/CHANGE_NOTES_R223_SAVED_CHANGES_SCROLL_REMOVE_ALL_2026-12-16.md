# Change notes — R223 Saved changes scroll fix and Remove all drafts, 16 December 2026

## Purpose
Two owner reports of 16 December 2026 on the released R222 Saved drafts list. First, on a wide desktop window in PROD the Saved changes screen could not be scrolled, so the Saved drafts list was cut off. Second, the owner asked: "add one button to clear all the saved drafts in the same page". PWA Hosting only: no SQL, API, infrastructure or notification change.

## Changes
- Scroll fix (Byte, `apps/pwa/src/live-style.css`): at 1051 px and wider, `.live-shell main` has `height:100%; overflow:hidden`, so each view inside it must scroll itself (Management, Cash and Notifications already did from 1200 px). The Saved changes section had no such rule. The `saved-changes-view` class is added to that rule.
- Remove all drafts (Byte, `apps/pwa/src/OfflinePayments.tsx`): a "Remove all drafts" button in the Saved drafts section, behind a confirm dialog. Drafts tied to a saved change that is waiting to sync are kept. A status line gives the count removed. The button is hidden on the offline-only read-only mount.
- Review follow-ups (Byte): Remove all ignores a second Confirm while it runs and re-reads drafts and saved changes at confirm time, so a draft tied meanwhile is kept ("No drafts to remove." when none is left). A label equal to the type text in either language, after trimming, shows once (Echo UX-DRAFTS-02). At 5 of 5 the note reads "Remove one or all below" (UX-DRAFTS-09).
- E2E (Chase's spec, edited by Byte): `tests/e2e/saved-drafts-list.spec.ts`.
- Records: `project/Documents/Release_Tracker.md` and `project/Documents/Development_Changes.md` (R223 row), `project/Documents/PWA_Data_Model_Overview.md` (Saved drafts sentence). No dictionary change (UI only).

## Checks
| Command | Result |
| --- | --- |
| Byte: lint and typecheck | Exit 0 |
| `saved-drafts-list.spec.ts` and `saved-change-discard-independent.spec.ts`, desktop-chromium and mobile-webkit | 51 passed, 1 skipped (the scroll test needs a wheel; chromium covers 1440x900, 1280x720, 1180x820, 820x1180 and 390x844) |
| Chase: adversarial review | No blocking defects; the double Confirm and the confirm-time tie were fixed. The 1051–1199 px band is covered by the 768–1199 px rule (window scrolls) and test 6 at 1180x820 |
| Echo: 1440x900 English and iPhone Thai | No blockers; UX-DRAFTS-02 and UX-DRAFTS-09 fixed |
| Byte after the follow-ups: lint, typecheck, `draft-state` unit tests, `saved-drafts-list.spec.ts` desktop-chromium | Exit 0, exit 0, 6 of 6, 9 of 9 |
| Pull request `Development checks` | TBD |
| `npm run check:docs` | 0 failures, 0 warnings |

## Not run
- A signed-in check of the scroll or the Remove all drafts button in DEV or PROD: the promotion verified the served build only (see the records below).
- The scroll test is skipped in WebKit (it needs a wheel).

## Recovery
Revert the branch before Hosting release. After release, redeploy the previous Hosting version (DEV `f82d8b83e7e55a25`, PROD `1116b59d059b5248`, both R222). Drafts are stored per device and no data is migrated.

## Open questions
None. Deployment is DEV then PROD under the owner's earlier "push it all the way to prod" (16 December 2026), as a fix to the released R222 list.

## Remaining work
A signed-in check on DEV (desktop and phone); owner acceptance of R223.

## DEV deployment record (Forge, 16 December 2026 UTC)
Package `2e107baa` (main merge of PR #470; head `abea25c0`, identical tree; `main` was `a17a718f` before, nothing else landed; the unmerged PR #471 and its V169 are not in the package). Targets verified: project `clever-oasis-508610-n7`, site `mw-credit-app-dev-737787224638`; no service, database or agent change.
- Scope (generic derivation, baseline R222 `49bcd56c`): `component-versions.mjs derive --release R223` gives the PWA frontend only; the five services stay R221, schema V168. No file outside `apps/pwa/`, `tests/`, `project/` and `Change Logs/` changed since R222. `check-source` ok.
- Flyway read-only (13:30Z): DEV and PROD both at 168, 168 rows, all successful.
- Hosting `f82d8b83e7e55a25` to `bb9ed518079b10ce` (release `1797427864857000`, public version `2da7d8fee5c290fa0684ba48`, label R223) 13:30:53Z to 13:31:06Z, built in a clean Git clone at `2e107baa` with `MW_RELEASE_NUMBER=R223` (`.env.live-dev` written from Secret Manager and the live bundle, all nine settings equal to it, shredded after the build); `--check` 18 files with headers equal to R222's.
- Verification (read-only): dev-lm, web.app and firebaseapp.com serve R223 (index 200, entry `/assets/index-BUMrt7xH.js` carries commit `2e107ba`, `sw.js` no-store); `/health` on read, command and chat still R221 `7a7950d6`.
- Rollback: redeploy Hosting `f82d8b83e7e55a25`. Evidence: `promotion-packages/r223/` (private).

## PROD promotion record (Forge, 16 December 2026 UTC)
Owner authority: "push it all the way to prod" (16 December 2026 Asia/Bangkok, relayed by the orchestrator, R223 as the fix that makes the R222 list usable, Hosting only). No forced notification, job run, financial write, SQL or service change was made.
- Freeze: package pinned at `main` `2e107baa14f73f98eca55f7c25972cf07bd851cd`; baseline R222 `49bcd56c`; scope `frontend-only` (generic kind). CI, no manual dispatch: `Development checks` 49802465815 on head `abea25c0`, attempt 2 all green (check, e2e Chromium shards and the WebKit iPhone and iPad shards). Attempt 1 failed only on a runner apt 403 in the iPad portrait shard p3 and on a Review test on mobile-chromium that this diff does not touch and that passed locally on both trees; attempt 2 re-ran the same commit. Terraform by evidence from 47200544373 and `Database migrations` by evidence from 49778647901 (guards and the four rebuild groups), input-equivalent.
- Targets verified: project `clever-oasis-508610-n7`, site `mw-credit-prod-737787224638`, `loan_manager_prod` read only (Flyway 168); services `mw-credit-app-{read,command,chat,notify,jobs}-prod` pinned on R221 image `a0171d05…7d282` (read `00094-nk9`, command `00100-2s9`, chat `00078-wh8`, notify `00036-qbc`, jobs `00036-rzd`), unchanged.
- Build: live-prod candidate from the clean clone with `MW_RELEASE_NUMBER=R223` and the pinned public configuration (all nine values equal to the live R222 bundle), 19 files, entry `/assets/index-BA95IVw2.js`. Runner `--check` passed (dry run, 19 files).
- Hosting through the guarded runner (generic kind) 13:32:11Z to 13:32:51Z as `mw-credit-unattended-admin`: `1116b59d059b5248` to `116571f8955e14af` (release `1797427964490000`, public version `389e9b04c06a3f8d2bda6218`, label R223), package sha256 `e02c7952…09cb6`, receipt `R223-prod-receipt.json` (sha256 `42fc3513…b0f`).
- Verification (read-only): lm.mw-credit.com and the web.app host serve R223 (index 200, entry carries commit `2e107ba`, `sw.js` no-store); `/health` R221 `7a7950d6` on read, command and chat; unauthenticated session 401; the five services on their pins; no PROD Cloud Run ERROR or 5xx since 13:29Z.
- Rollback: redeploy Hosting `1116b59d059b5248` (release `1797425174717000`, R222).
- Evidence: `promotion-packages/r223/` and `promotion-receipts/R223-prod-receipt.json` in the operator private bucket; private material outside Git.

## Tag record (Forge, 16 December 2026)
Tag `R223` (annotated, object `8954e2b0`) on `2e107baa14f73f98eca55f7c25972cf07bd851cd`, created by the Release tag workflow [run 49808877114](https://github.com/welct0407/MW-Credit-App/actions/runs/49808877114) (dispatched 13:33Z, success), with its GitHub Release.

## Closure records (Forge)
- Component versions (`derive --release R223 --commit 2e107baa`): PWA frontend R223; read, command, notify, jobs, chat, schema (V168) and Metabase reports R221; integration agent R218 (revision 51); Grafana dashboards R204. `render --write` and `render --check` ok (R223).
- Environment inventory: the R223 Hosting rows (DEV and PROD), the header line and the component block. Release tracker: R223 Released, R224 Open, next unused R225.
- Closure prune (16 December 2026): deleted `Change Logs/CHANGE_NOTES_R220_PAYMENT_ACCOUNT_PROPOSALS_V2_2026-12-15.md` (R220 fell out of the three most recent Released releases); its links in the tracker, Development changes, Environment inventory, PWA Data Model, database README and `docs/Development_Read_Service.md` point to commit `2e107baa`, and the R220 follow-up row in Development changes is removed. No evidence file was pruned.
