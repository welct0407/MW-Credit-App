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
Merge, then DEV and PROD Hosting deployment when the owner approves.
