# Change notes — R222 Saved drafts list, 16 December 2026

## Purpose
Owner request of 16 December 2026 (Will): forms kept telling the owner to "Remove one from Saved drafts", but no such list existed (seen on desktop and phone). Drafts autosave per device and the repository allows at most 5 across all form types, so abandoned edited forms filled the limit. UI-only change for PWA Hosting only: no SQL, API, infrastructure or notification change.

## Changes
- `apps/` Saved changes screen (`OfflinePayments.tsx`, Byte): a new "Saved drafts (n of 5)" section lists each draft with label, type and saved time, newest first. Remove sits behind a confirm dialog. A draft tied to a saved change waiting to sync is listed without Remove. At 5 of 5 a limit note shows; with none, an empty state shows. Remove is hidden on the offline-only read-only mount. There is no "Open" action: forms need context that drafts do not carry.
- Later fixes (Byte): payment drafts store domain `payment` and the borrower label and tie to their payment through `savedChangeDraftKey`, which Discard, Discard all and offline sync also use, so a tied payment draft is kept. BorrowerRecord and LoanRollover now show draft errors. Expense drafts are labelled payee and category. The type line is hidden when it equals the label.
- Draft-limit error in all ten forms: one shared `draftLimitMessage` points to Saved changes > Saved drafts. Nine forms had shown a wrong "storage full" text.
- Design: Archie. UX review: Echo (codes UX-DRAFTS-01 to UX-DRAFTS-08). Unit tests: Byte. New e2e `tests/e2e/saved-drafts-list.spec.ts`: Chase. Forge: not applicable (no infrastructure).
- Records: `project/Documents/Release_Tracker.md` and `project/Documents/Development_Changes.md` (R222 row), `project/Documents/PWA_Data_Model_Overview.md` (saved-change list sentence). No dictionary change (UI only).

## Checks
| Command | Result |
| --- | --- |
| Byte: lint | Exit 0 |
| Byte: typecheck | Exit 0 |
| Byte: focused unit tests | 359 of 359 pass (20 files) |
| Chase: `tests/e2e/saved-drafts-list.spec.ts` plus `saved-change-discard-independent.spec.ts`, desktop-chromium, commit 7529b2ea | 23 of 23 pass (5 new) |
| Chase: `saved-drafts-list.spec.ts`, mobile-webkit, commit 7529b2ea | 5 of 5 pass |
| Chase: `phase5-borrower-independent.spec.ts` five-draft limit and exact-alert tests, desktop-chromium, commit 7529b2ea | 11 of 11 pass |
| Echo: visual review, iPhone WebKit (TH) and desktop (EN) | No blockers |
| PR #468 first run, `e2e (shard 2 of 3)` | Failed: `phase5-offline-sdk-independent.spec.ts:8` asserted that no draft label appears anywhere in the Saved changes region, which the Saved drafts list now does on purpose. The assertion is now scoped to the saved-change card and the test checks the five drafts under Saved drafts; a legacy payment draft (`borrowerId` + `allocationMethod`) is now typed Payment. Re-run locally: that spec plus `saved-drafts-list.spec.ts`, desktop-chromium, 6 of 6 pass; `draft-state` unit tests 5 of 5; typecheck exit 0 |
| Pull request `Development checks` | TBD (second run) |
| `npm run check:docs` | 0 failures, 0 warnings |

## Not run
- A signed-in check of the Saved drafts list in DEV or PROD (desktop and phone): the promotion verified the served build only (see the records below).

## Recovery
Revert the branch before Hosting release. After release, roll forward or roll Hosting back to the previous version (DEV `6ed30cdf829734f0`, PROD `8f2bdcfbf5344df8`, both R221; redeploy to roll back). Drafts are stored per device and no data is migrated.

## Open questions
None. Promotion follows the owner's instruction above.

## Remaining work
A signed-in check on DEV (desktop and phone); owner acceptance of R222.

## DEV deployment record (Forge, 16 December 2026 UTC)
Package `49bcd56c` (main merge of PR #468; head `5877a2fc`, identical tree; `main` had no other commit since `2175986d`). Targets verified: project `clever-oasis-508610-n7`, site `mw-credit-app-dev-737787224638`; no service, database or agent change.
- Scope (generic derivation, baseline R221 `7a7950d6`): `component-versions.mjs derive --release R222` gives the PWA frontend only; the five services, schema (V168), agent, Grafana and Metabase keep their earlier releases. The non-frontend files since R221 (`scripts/database/Verify-AnalyticsSnapshots.sql` and records, from PR #467) are no image or migration input. `check-source` ok.
- Flyway read-only (12:41Z): DEV and PROD both at 168, 168 rows, all successful.
- Hosting `6ed30cdf829734f0` to `f82d8b83e7e55a25` (release `1797425032892000`, public version `4f57a26c232012e2a0fa3d6d`, label R222) 12:43:43Z to 12:43:53Z, built in a clean Git clone at `49bcd56c` with `MW_RELEASE_NUMBER=R222` (`.env.live-dev` written from Secret Manager and the live R221 bundle, all nine settings equal to it, shredded after the build); `--check` 18 files with headers equal to R221's.
- Verification (read-only): dev-lm, web.app and firebaseapp.com serve R222 (index 200, entry `/assets/index-CzaHbflh.js` carries commit `49bcd56`, `sw.js` no-store); `/health` on read, command and chat still R221 `7a7950d6`.
- Rollback: redeploy Hosting `6ed30cdf829734f0`. Evidence: `promotion-packages/r222/` (private).

## PROD promotion record (Forge, 16 December 2026 UTC)
Owner authority: "push it all the way to prod" (16 December 2026 Asia/Bangkok, relayed by the orchestrator, scope confirmed as R222 Hosting only). It covers the Hosting deploy and the records; no forced notification, job run, financial write, SQL or service change was made.
- Freeze: package pinned at `main` `49bcd56c094aab08893c498163c80768339077c7`; baseline R221 `7a7950d6`; scope `frontend-only` (generic kind). CI, no manual dispatch: `Development checks` 49795378678 on head `5877a2fc` (check, e2e Chromium shards and the WebKit iPhone and iPad shards); terraform by evidence from 47200544373 and `Database migrations` by evidence from 49778647901 (PR #467, guards and the four rebuild groups), input-equivalent.
- Targets verified: project `clever-oasis-508610-n7`, site `mw-credit-prod-737787224638`, `loan_manager_prod` read only (Flyway 168); services `mw-credit-app-{read,command,chat,notify,jobs}-prod` pinned on R221 image `a0171d05…7d282` (read `00094-nk9`, command `00100-2s9`, chat `00078-wh8`, notify `00036-qbc`, jobs `00036-rzd`), unchanged.
- Build: live-prod candidate from the clean clone with `MW_RELEASE_NUMBER=R222` and the pinned public configuration (every value equal to the live R221 bundle), 19 files, entry `/assets/index-Snyp97xP.js`. Runner `--check` passed (dry run, 19 files).
- Hosting through the guarded runner (generic kind) 12:45:44Z to 12:46:21Z as `mw-credit-unattended-admin`: `8f2bdcfbf5344df8` to `1116b59d059b5248` (release `1797425174717000`, public version `31125d785e82311bdcb04b0d`, label R222), package sha256 `0ae68244…607c`, receipt `R222-prod-receipt.json` (sha256 `cd8240ed…a044`).
- Verification (read-only): lm.mw-credit.com and the web.app host serve R222 (index 200, entry carries commit `49bcd56`, `sw.js` no-store); `/health` R221 `7a7950d6` on read, command and chat; unauthenticated session 401; the five services on their pins; no PROD Cloud Run ERROR or 5xx since 12:40Z.
- Rollback: redeploy Hosting `8f2bdcfbf5344df8` (release `1797416158231000`, R221).
- Evidence: `promotion-packages/r222/` and `promotion-receipts/R222-prod-receipt.json` in the operator private bucket; private material outside Git.

## Tag record (Forge, 16 December 2026)
Tag `R222` (annotated, object `79caece6`) on `49bcd56c094aab08893c498163c80768339077c7`, created by the Release tag workflow [run 49800081961](https://github.com/welct0407/MW-Credit-App/actions/runs/49800081961) (dispatched 12:47Z, success), with its GitHub Release.

## Closure records (Forge)
- Component versions (`derive --release R222 --commit 49bcd56c`): PWA frontend R222; read, command, notify, jobs, chat, schema (V168) and Metabase reports R221; integration agent R218 (revision 51); Grafana dashboards R204. `render --write` and `render --check` ok (R222).
- Environment inventory: the R222 Hosting rows (DEV and PROD), the header line and the component block. Release tracker: R222 Released, R223 Open, next unused R224.
- Closure prune (16 December 2026): deleted `Change Logs/CHANGE_NOTES_R219_SPLIT_REBATE_OFFSET_PAYMENT_LIST_2026-12-15.md` (R219 fell out of the three most recent Released releases); its links in the tracker, Development changes and Environment inventory point to commit `49bcd56c`, and the R219 follow-up row in Development changes is removed. No evidence file was pruned.
