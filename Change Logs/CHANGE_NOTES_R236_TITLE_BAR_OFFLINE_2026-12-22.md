# Change notes — R236 title bar colour on an offline start, 22 December 2026

## Purpose
The owner reported that the desktop Chrome app's colour went back to raspberry after a version upgrade although another colour was chosen. The installed window loses the chosen title bar colour when the app starts offline.

## Changes
- Cause: `usePwa.ts` created the `theme-color` meta inside the startup check, after its early returns (device offline, or a form open). Without the meta Chrome paints the title bar in the manifest colour (raspberry in PROD, orange in DEV) until the check runs again. The saved colour itself is not lost.
- `apps/pwa/src/usePwa.ts`: the meta has its own effect, once per page load, before and apart from the startup check, and a retry of the check no longer removes it. The manifest and touch icon links are unchanged.
- `tests/e2e/startup-session-independent.spec.ts`: new test on the built app with a signed-in account and Teal saved: one meta, still Teal, after an upgrade, on an offline launch and after reconnecting.
- `docs/Branding.md`: the title bar sentence.

## Checks
| Command | Result |
| --- | --- |
| Scratch run (not committed): the unfixed build installed as a standalone Chromium window on Linux, title bar pixels sampled | Teal kept after a reload, a startup upgrade and an in-app upgrade while online; environment colour on an offline start until the app reconnected |
| `npx playwright test tests/e2e/startup-session-independent.spec.ts --project=desktop-chromium` | 5 passed; with the old `usePwa.ts` the new test fails at the offline step (no meta) |
| `npx playwright test` on `pwa-canonical`, `pwa-worker`, `about-independent` and `startup-generations-independent`, `--project=desktop-chromium`, after a fresh `live-dev` build | 13 passed |
| `npm run lint` | Pass: 1 warning and 1 info |
| `npm run typecheck` | Pass |
| `npm test` | 1719 tests: 1718 pass, 0 fail, 1 skipped |

## Not run
- The installed-window pixel run was not repeated on the fixed build; the committed test checks the meta that Chrome paints from.
- The owner's own computer (Windows or macOS Chrome), WebKit projects and the wide browser suite.
- The six workers were not started: a small one-file fix, done directly.

## Recovery
Revert this commit. No data, SQL, service or setting is involved.

## Open questions
Whether the owner's report was an offline start. An online upgrade kept the colour in every run here. If About shows "Environment colour" selected on the affected computer, the account has no saved colour and the cause is different.

## Remaining work
Owner acceptance on the desktop app.

## DEV deployment, 22 December 2026 (UTC)
Hosting only, from a clean clone at `main` `3523fff7` (merge of PR #500; tree identical to the tested head `f4039647`). Every setting in the build equals the live DEV bundle; the env file was deleted after the build. dev-lm and web.app serve R236, `sw.js` is no-store. In a signed-out Chromium profile the `theme-color` meta is present online and after an offline reload.

## PROD promotion record, 22 December 2026 (UTC)
PWA Hosting only, approved by the owner in chat ("Release to PROD"). Schema, services, jobs, infrastructure and the integration agent unchanged.
- Freeze: `main` `3523fff7e72ace743482d7831b68d5bc2fd05944`; baseline R235 `d6c236fb`. The only runtime file that differs is `apps/pwa/src/usePwa.ts`.
- CI evidence: Development checks run 51109158038 on `f4039647` (check and e2e 1 to 3), terraform from run 50989816822 and Database migrations run 51064932256, all with input hashes equal to the package commit.
- Database: read-only readback of `loan_manager_prod`, head V173, 173 rows, all successful. No backup needed.
- Runner: `deploy-business-hosting.mjs` (generic-v1, frontend-only), `--check` then `--apply`, both exit 0; 19 files. Pins and rollback are in the [Environment inventory](../project/Documents/Environment_Inventory.md#firebase-hosting).
- Verification: lm.mw-credit.com and web.app serve R236; `sw.js` no-store; manifest colour unchanged; five service revisions unchanged; no service ERROR logs. The same signed-out offline reload had no `theme-color` meta on R233 minutes before and has it on R236.
- Not done: a signed-in PROD session, or an installed window on the owner's computer.

## Tag record
Tag `R236` on `3523fff7e72ace743482d7831b68d5bc2fd05944`, created by the Release tag workflow ([run 51112762188](https://github.com/welct0407/MW-Credit-App/actions/runs/51112762188)).

## Closure records
R236 Released, R237 Open, next unused R238. Deleted under the retention rule: `Change Logs/CHANGE_NOTES_R233_CLAUDE_OPUS_5_6_2026-12-22.md` (links now point to commit `3523fff7`). Component versions rendered from the tag.
