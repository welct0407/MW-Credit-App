# Change notes — R232 new app logo and theme-coloured banner, 21 December 2026

## Purpose
Give the app a new logo and let the desktop title bar follow the account's theme colour. Owner authority: Will, 21 December 2026, who asked for two items and said to push it all the way to PROD. B1: a liquid-glass "M&W สินเชื่อ" icon, orange in DEV and raspberry in PROD, inside the app and for the installed app on Windows and iOS. B2: the desktop title bar (the `theme-color` meta) follows the theme colour chosen in About instead of always being orange or raspberry, so only the logo tells the environments apart. Batch state: Released to DEV and PROD on 21 December 2026 (PR #491), PWA Hosting only.

## Changes
Built to Archie's R232 spec from `main` `3c28a1a9`. PWA only: no service, SQL or Terraform change.

B1, logo:
- `scripts/generate-app-icons.mjs` (new) regenerates the eight files in place under their existing names, from the two 1254 px sources (`logo-dev-orange-source.png`, `logo-prod-raspberry-source.png`, about 1.8 MB each; on Drive, not in Git). Recipe:
  - Clean-up: keep the largest 8-connected region of alpha 24 or more, grown by a 3 px disc so the soft rim stays; every other pixel fully transparent (3,259 px removed from the DEV source, 5,425 from PROD, all faint strays out to the canvas edge); crop to the body (1203 x 1202 at 23,30 and 1202 x 1204 at 24,30); pad to a square; centre.
  - `icons/` and `icons-prod/` `icon-192.png` and `icon-512.png`: transparent, the body at 96 % of the canvas, centred (sharp, Lanczos 3).
  - `apple-touch-icon.png`: 180 px, opaque, the body at 107 % and centre-cropped (Echo, UX-R232-LOGO-01), so the iOS corner mask (about a 22 % squircle) cuts inside the glass instead of past the body's own corners (about 28 % radius), which at 100 % left a crescent at each corner. What remains of the corners is filled with the body's base colour, the median of 17 x 17 px patches 8 % inside the edge at the middle of each side: `#da5003` DEV, `#b9023f` PROD (Echo estimated about `#e95f03` and `#ca094b`; the sampled median includes the darker lower and right sides). The M&W lettering keeps about 8 to 10 px (4.5 to 5.6 %) from the sides and the Thai line about 12 %, outside the corner zone.
  - In-app logo `src/assets/loan-manager-logo-dev-orange.png` and `loan-manager-logo-prod-pink.png` (name kept although raspberry): 192 px, transparent, body at 96 %, 256-colour palette PNG, about 20 KB; its palette transparency entries at alpha 240 or more are set to 255 after quantising (limit 100 KB; the 144 px fallback was not needed).
  - Command: `node scripts/generate-app-icons.mjs --dev <orange source> --prod <raspberry source>`. Two runs gave identical bytes, before and after Echo's two changes.
  - Alpha (Echo, UX-R232-LOGO-02): the sources' glass body is drawn at alpha 240 to 254 (252 at the centre); alpha 240 and above becomes 255 in the body and again in every output, so the icons are solid. The soft edge below 240 is kept.
- No maskable icon (decision 3.6). Manifest, favicon link, `apple-touch-icon` link and the file lists pinned in `sw.js`, `deploy-hosting.mjs` and `ui-hosting-plan.mjs` are unchanged.
- `apps/pwa/pwa/sw.js`: `showNotification` passes `icon:'/icons/icon-192.png'` (precached), so a Windows toast shows the new logo; no `badge` image.

B2, title bar:
- `apps/pwa/src/theme-colour.ts`: `ENVIRONMENT_BAR_COLOURS` (DEV and the synthetic preview `#e8710a`, PROD `#d81b60`), `environmentBarColour`, `barColour(hex, environment)` (the chosen colour as stored, else the environment colour) and `BAR_ENVIRONMENT_ATTRIBUTE`. `applyThemeColour` also sets an existing `meta[name=theme-color]`: the chosen colour, or for null or an invalid value the environment colour that meta carries in `data-environment-colour`. The module still has no relative imports.
- `apps/pwa/src/usePwa.ts`: the meta it creates on the canonical origin carries `data-environment-colour` and starts at `barColour(<html data-theme-colour>, environment)`, since the pre-render mirror applies the colour before the meta exists. Sign-out and account switch already call `applyThemeColour(null)` or the next account's colour, so the meta follows.
- `apps/pwa/src/live-style.css`: `.review-tab-count` uses `--tint-button` and `--tint-on-button` (the environment values when no colour is chosen). The in-app bars stay neutral glass.
- Left as the environment colour: the manifest `theme_color` and `offline.html` (static files); the title bar can show the environment colour briefly at launch and on the offline page.
- `docs/Branding.md`: the title bar, the Review count, the new logo, the generator and the installed-icon refresh.

Tests:
- `tests/unit/app-icons.test.mjs` (new): for DEV and PROD, the sizes (192, 512, 180, 192); `icon-*` and the logo transparent across the outer 1 % border with a centre at alpha 255 and no pixel at alpha 240 to 254; every `apple-touch-icon` pixel at alpha 255; logos under 100 KB; DEV and PROD differ, mean hue orange (15 to 40 degrees) and raspberry (320 to 350); no file equals an R231 file (hash list).
- `tests/unit/theme-colour.test.mjs`: `barColour` for a chosen colour, null, invalid values and each environment; `applyThemeColour` sets the meta, restores its environment colour on null and on an invalid value, falls back to DEV orange without the attribute, and does not throw without a meta or root.
- `tests/unit/sw-push-render.test.mjs`: the notification options carry the icon.

## Checks
| Command | Result |
| --- | --- |
| `npm run lint` | 1 warning and 1 info, the existing baseline |
| `npm run typecheck` | Pass |
| `npm test` | 1716 tests: 1715 pass, 0 fail, 1 skipped |
| `node --test tests/unit/app-icons.test.mjs tests/unit/theme-colour.test.mjs tests/unit/sw-push-render.test.mjs tests/unit/hosting-headers.test.mjs tests/unit/production-build-environment.test.mjs tests/unit/colour-tokens.test.mjs` | Pass. Negative check: the R231 `icons/icon-192.png` put back fails 2 tests (opaque corner, R231 hash); restored |
| Echo's changes: `node scripts/generate-app-icons.mjs` twice into scratch folders, `diff -r`, then into the tree; `node --test tests/unit/app-icons.test.mjs` | Identical bytes; 4 pass (the first run found a quantised edge alpha of 253 in the palette logo, fixed by clamping its transparency entries) |
| Scratch render: the touch icon before and after under an approximate iOS mask (22 % corner radius; superellipse n = 5 corners, fuller than a circle, so a worst case) | Unfilled pixels inside the mask: 2,478 and 2,510 before, 568 and 580 after (thin dark slivers at the extreme corners); with a circular 22 % mask, 0 after. A device check remains the judge |
| `npx vite build --mode live-dev` | Built; `dist-live-dev` carries the new `icon-192.png` (same SHA-256 as the source) and the worker's notification icon |
| `PLAYWRIGHT_WEBKIT=1 npx playwright test tests/e2e/about-independent.spec.ts tests/e2e/pwa-canonical.spec.ts tests/e2e/foundation.spec.ts tests/e2e/review-independent.spec.ts tests/e2e/pwa-worker.spec.ts --project=desktop-chromium --project=mobile-webkit --project=tablet-webkit-landscape --workers 2` | 46 passed, 5 skipped (run-once specs off desktop-chromium) |
| Same `pwa-canonical`, `pwa-worker` and `foundation` on desktop-chromium after the fresh `live-dev` build | 10 passed, 2 skipped. Signed out, the canonical build's meta is `#e8710a`; the manifest icons decode at 192 and 512 |
| `node scripts/check-binary-evidence.mjs` | Pass (52 tracked PNG/XLSX files) |
| `npm run check:docs` | 0 failures, 1 warning (an older integration-agent change note, unrelated) |
| Scratch screenshot run (not committed): the live-dev shell on desktop-chromium and tablet-webkit-landscape, light and dark, DEV logo and PROD logo file; and a title-bar sequence with a stand-in meta as `usePwa` creates it | DEV header logo, PROD logo, 192 px decoded, transparent corners on the glass bars in light and dark; meta `#e8710a`, Teal `#0b6e78`, still `#0b6e78` after reload, Environment colour `#e8710a`, signed out `#e8710a` |

## Not run
- The wide e2e suite: the pull request's `Development checks` run is the broad run.
- New e2e assertions for the meta and the Review pill (Archie's plan, Chase's specs). The meta exists only on the canonical build origin, so `about-independent` (dev server) needs one inserted the way `usePwa` creates it, or the canonical fixture.
- A real installed-app title bar, Home Screen icon and toast: device checks below.

## Recovery
Revert the batch commit and redeploy the previous build: the eight files, `sw.js`, `theme-colour.ts`, `usePwa.ts` and `live-style.css` return to R231 together (no data, SQL, service or setting is involved; the theme colour column is unchanged). The old images remain in Git history at `3c28a1a9`. Installed apps already showing the new icon keep it until refreshed the same way as below. To regenerate the icons, run `scripts/generate-app-icons.mjs` with the two sources from Drive.

## Open questions
None recorded yet.

## Remaining work
Done: merged and Released on 21 December 2026 (records below). Still open: the real-device icon refresh, the installed app taking up the new service worker and how the notification icon looks are not verified. Owner device steps after the PROD deploy:
- iPhone and iPad: sync first (Saved changes shows none), then remove the app, Add to Home Screen again, sign in and turn notifications on again.
- Windows (Chrome and Edge): the icon refreshes within about a day, or on reinstall.

## DEV deployment (Forge, 21 December 2026 UTC)
- Hosting only: version `5a030698ae25fa10`, release `1797866514627000`. The served `icon-192.png` and `apple-touch-icon.png` equal the repository files (`icons`). Rollback: `8d8475a8c3029a99` (release `1797849716488000`, R231).

## PROD promotion record (Forge, 21 December 2026 UTC)
Hosting only; no service, SQL or schema change (schema stays V172); read, command and chat stay at R231, notify, jobs and the schema at R228, the integration agent at R227. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: `main` `305d19642009c76c8997c14c4f35df2fa12ab6ee` (PR #491, head `2ebefe88`); baseline R231.
- CI evidence: Development checks run 50829926851 passed on attempt 1; Database migrations run 50829878506 passed.
- Hosting PROD: `4908a71871cda4e2` to `6c4ede0ffabeee0b` (release `1797866669188000`; public version `3df29c305d36769fa12b2045`; package sha256 `395fe0f0…`). Rollback: `4908a71871cda4e2` (release `1797850053680000`, R231).
- Verification (read-only): the served `icon-192.png` and `apple-touch-icon.png` equal the repository files (`icons-prod`); the manifests are unchanged; smoke pass; Cloud Run revisions unchanged. Drift: DEV 0; PROD 1 (PWA against the R231 tag), which clears with the R232 tag.
- `validateR074Ci` accepted the R230 iPhone job names (`w1` to `w4` of 4), which closes the R230 follow-up (the R231 closure records the same acceptance in the R231 promotion; Forge reported it again for R232).
- Not verified: a real-device icon refresh, the installed app taking up the new service worker, how the notification icon looks.
- Evidence (private, by path only): `gs://mw-credit-operator-private-737787224638/promotion-packages/r232p/`.

## Tag record (Dewey, 21 December 2026)
Tag `R232` (annotated, object `bba60bb073be521a1fa28c4c87903de404054961`) on `305d19642009c76c8997c14c4f35df2fa12ab6ee`, created by the Release tag workflow [run 50833751693](https://github.com/welct0407/MW-Credit-App/actions/runs/50833751693).

## Closure records (Dewey)
- Component versions (`derive --release R232`): PWA frontend R232; API read, command and chat service R231; notification worker, jobs worker and the database schema R228 (V172); the integration agent R227 (revision 51). `render --write` ok.
- Release tracker: R232 Released, R233 Open with no items, next unused R234. Environment inventory: the R232 DEV and PROD Hosting rows, the component versions block and the header line.
- Prune (21 December 2026): deleted `Change Logs/CHANGE_NOTES_R229_CI_STABILITY_2026-12-20.md` (R229 fell out of the three most recent Released releases R232, R231 and R230); its links point to commit `305d1964`.
