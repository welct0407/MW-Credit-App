# Change notes — R237 title bar colour after an app update, 22 December 2026

## Purpose
On R236 the owner's installed app (Windows, Chrome 159) still went back to raspberry after an online update, with the chosen colour selected in About. R236 fixed the offline start only.

## Changes
- Cause: the app created the `theme-color` meta in a React effect, after `DOMContentLoaded`. Chrome repaints an installed window at `DOMContentLoaded`, with the manifest colour when there is no meta. It then ignores a meta added before the first frame when that colour equals the last one it was told about, the one of the page before the reload (`AppBrowserController::DOMContentLoaded` and `WebContentsImpl::OnFirstVisuallyNonEmptyPaint`, Chromium 159.0.8154.112). The bar stays in the manifest colour while the page's meta is right. It is a race, so it depends on how fast the computer draws the first screen.
- `apps/pwa/src/usePwa.ts`: `startTitleBar()` creates the meta; the R236 effect is removed.
- `apps/pwa/src/live-main.tsx`: calls it while the entry module runs, right after the saved colour is applied, so the meta exists before `DOMContentLoaded` on every load, online or offline.
- `apps/pwa/src/theme-colour.ts`: comments only.
- `tests/e2e/startup-session-independent.spec.ts`: the R236 title bar test also checks the colour at `DOMContentLoaded` on a reload, after an upgrade and on an offline launch.
- `docs/Branding.md`: the title bar sentence.

## Checks
| Command | Result |
| --- | --- |
| Scratch run (not committed): a minimal installed page, Chrome 159, title bar pixels sampled | Meta before `DOMContentLoaded`: never changes. Between it and the first frame: manifest colour, and it stays through later reloads. After the first frame: a flash of the manifest colour |
| Scratch run (not committed): the real app (`live-dev` fixture) in an installed window, signed in, Teal saved | R236: 3 of 5 reloads ended in the environment colour while the meta was Teal. R237: Teal through 10 reloads and 2 in-app updates, no flash. Runs where the synthetic account was signed out are not counted (that window shows the environment colour by design) |
| `npx playwright test tests/e2e/startup-session-independent.spec.ts --project=desktop-chromium` | 5 passed; on R236 the extended test fails (no meta at `DOMContentLoaded`) |
| `npx playwright test` on `pwa-canonical`, `pwa-worker`, `about-independent` and `startup-generations-independent`, `--project=desktop-chromium`, after a fresh `live-dev` build | 13 passed |
| `npm run lint` | Pass: 1 warning and 1 info |
| `npm run typecheck` | Pass |
| `npm test` | 1719 tests: 1718 pass, 0 fail, 1 skipped |

## Not run
- The owner's own computer: the window runs were on Linux with the same Chrome version.
- WebKit projects and the wide browser suite locally; the pull request's run passed them.
- The six workers were not started: a small fix, done directly.

## Recovery
Revert this commit. No data, SQL, service or setting is involved.

## Open questions
None.

## Remaining work
Owner acceptance on the Windows app.

## DEV deployment, 22 December 2026 (UTC)
Hosting only, from a clean clone at `main` `281c2ee3` (merge of PR #502; tree identical to the tested head `d22878f9`). Every setting in the build equals the live DEV bundle; the env file was deleted after the build. dev-lm and web.app serve R237, `sw.js` is no-store. In a signed-out Chromium profile the `theme-color` meta is present at `DOMContentLoaded`, online and on an offline reload.

## PROD promotion record, 22 December 2026 (UTC)
PWA Hosting only, approved by the owner in chat ("Release R237 to PROD"). Schema, services, jobs, infrastructure and the integration agent unchanged.
- Freeze: `main` `281c2ee31ba84b3b38061b7ab6fae0d555560239`; baseline R236 `3523fff7`. Runtime files that differ: `live-main.tsx`, `usePwa.ts` and comments in `theme-colour.ts`.
- CI evidence: Development checks run 51118202616 on `d22878f9` (check and e2e 1 to 3, all WebKit shards), terraform from run 50989816822 and Database migrations run 51064932256, all with input hashes equal to the package commit. Attempt 1 failed in one iPad job: the package download stalled twice before any test ran. Its one re-run passed.
- Database: read-only readback of `loan_manager_prod`, head V173, 173 rows, all successful. No backup needed.
- Runner: `deploy-business-hosting.mjs` (generic-v1, frontend-only), `--check` then `--apply`, both exit 0; 19 files. Pins and rollback are in the [Environment inventory](../project/Documents/Environment_Inventory.md#firebase-hosting).
- Verification: lm.mw-credit.com and web.app serve R237; `sw.js` no-store; manifest colour unchanged; five service revisions unchanged; no service ERROR logs. In a signed-out profile the meta was missing at `DOMContentLoaded` on R236 minutes before and is present on R237.
- Not done: a signed-in PROD session, or an installed window on the owner's computer.

## Tag record
Tag `R237` on `281c2ee31ba84b3b38061b7ab6fae0d555560239`, created by the Release tag workflow ([run 51124036713](https://github.com/welct0407/MW-Credit-App/actions/runs/51124036713)).

## Closure records
R237 Released, R238 Open, next unused R239. Deleted under the retention rule: `integration-agent/Change Logs/CHANGE_NOTES_R234_SLIP_RECOGNITION_2026-12-22.md` (links now point to commit `281c2ee3`). Component versions rendered from the tag.
