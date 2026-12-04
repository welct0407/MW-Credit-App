# Change notes — R207 BCG badge icons, 4 December 2026

## Purpose
Owner request (4 December 2026, Asia/Bangkok): "The icon is too small. Ask echo to design a set of icons suitable for the app. You can use SVG to design. Show me the design for my approval", then "Everything else looks fine. Just the dog looks like pig..", then "Approved, go with A and push to prod". The R206 BCG badge shows emoji; replace them with Echo's direction A inline SVG icons (outline glyph on a tinted circle, tints lighter from Star to Unclassified; Dog redrawn as a spaniel) and enlarge the badge. PWA Hosting only.

Sizes: phone name line 36 px badge, 24 px icon, 15 px label; iPad and desktop 40 px, 28 px, 16 px; Collection pane at 480 px and below icon-only, 32 px.

Owner instruction: "Approved, go with A and push to prod". This is the promotion authority: DEV first, then PROD. Scope: PWA Hosting only; no SQL, service image, Terraform or IAM change.

Design canvas (the owner's private artifact): https://claude.ai/artifact/EWPBQXQk1g8LVAF8b768wM

Team: Byte (code), Chase (verification), Dewey (records), Echo (icon design and UX review), Forge (Hosting deployment). Archie not applicable: the design is settled by Echo and the owner's approval.

## Changes
Byte, on baseline `ee62081`; released as package `259fc7e` (PR #435; tree identical to the tested `504c22d`).
- `apps/pwa/src/BcgIcon.tsx` (new): inline SVG direction A icons, `aria-hidden`.
- `apps/pwa/src/BcgBadge.tsx`: uses the icons. `apps/pwa/src/bcg-category.ts`: labels are text only, no emoji.
- `live-style.css`: phone 36 px badge, 24 px icon, 15 px label; 768 px and wider 40 px, 28 px, 16 px; Collection pane at 480 px and below icon-only, 32 px; pill `#f1f3f4`, label `#202124`. The badge rule now wins over the heading's grey 14 px span rule.
- `tests/unit/bcg-category.test.mjs` and `tests/e2e/collection-read.spec.ts` (case "R206 R207 ...": icon render and size and colour bounds).
- Records: [Release tracker](../project/Documents/Release_Tracker.md#current-development-release) and [Development_Changes](../project/Documents/Development_Changes.md). The data dictionary and read service documents are unchanged (no API, field or shape change).

## Checks
| Command | Result |
| --- | --- |
| `npm run lint` (Byte) | 0 errors |
| `npm run typecheck` (Byte) | Pass |
| Focused unit tests (Byte) | 27/27 |
| e2e `-g R206` (Byte) | 5/5 projects |
| CI `Development checks`, PR #435, run 47326200269 on `4f4e68d` | All jobs green except e2e iPad landscape l1: `collection-chat-seen-sync.spec.ts:139` (`errors==[]`) failed both attempts. Chase: a pre-existing race, also failing on main `ee62081` under repeats (3/12 on this tree): `reopen()` reloads while the Collection pane's `/upcoming` and receipts fetches (or the offline-dataset management fetch) are in flight, and WebKit reports the aborted fetch as a "due to access control checks" pageerror. Fix (Byte, tests only, no error filtering): a helper in `tests/e2e/fixtures/test.ts` waits until the page has no fetch or XHR in flight before a reload; used by `reopen()` in `collection-chat-seen-sync.spec.ts` and for the same race in `collection-chat-summary.spec.ts`. Results: seen-sync 10/10 on tablet-webkit-landscape and 4/4 on the other projects; the chat-summary case 5/5; lint and e2e typecheck clean |
| Chase static review | No defects: the icons are identical to the approved SVGs; no emoji is left in the app or tests except the Metabase SQL copy in `bcg-category-lab` |
| Echo UX check on iPhone 17 Pro Max, iPad portrait and iPad landscape WebKit | Matches the canvas. BCG-UX-8 improved (a long Thai name takes 2 lines instead of 4). Finding BCG-A-1 (minor: a lone Unclassified dashed ring in the Collection pane may read as an empty control) accepted as owner-approved design |

## Not run
- Thai labels on screen: Echo's language switch failed again.
- Borrower detail via Borrowers on iPhone and iPad portrait: not separately viewed (same component).
- Full `npm run check` and the wide browser suite: the pull request's Development checks is the broad run.

## Recovery
Git baseline `ee62081`; the release baseline is R206 `92a2208`. Hosting only, so no SQL or service rollback. PROD Hosting `ed76abb83bc9e676`; DEV `9bf7beb92bcdc3a5`. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r207/` and `promotion-receipts/R207-prod-receipt.json`.

## Open questions
None.

## Remaining work
- Owner acceptance of R207 (pending), and still pending for R206.
- Known: finding BCG-A-1 was accepted as owner-approved design; the Thai labels were not visually checked on screen.

## Closure prune (Dewey, 4 December 2026)
Deleted in the R207 closure pull request; Git keeps them, and every inbound link now points at commit `259fc7e`:
- `Change Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md` and `integration-agent/Change Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md` (outside the retention window: R207, R206 and R205 are the three most recent Released).
- The R207 rows of `project/Documents/Development_Changes.md` (replaced by the R207 follow-up row) and the R207 scope row of the release tracker.

Kept: `project/outputs/dictionary-r198-20261202/` (`coverage.json`, `plan.json`, `production-postgresql-observations.json`). The R204 note was its last change-note citation, but the dictionary records `public-pwa-payment-commands-93248f5b.yaml` and `public-pwa-payment-versions-v1-ids-text-c6d2330c.yaml` name its observations file as their `source`, so it stays until those records are re-sourced.

## DEV deployment record (Forge, 4 December 2026 UTC)
Hosting only. DEV `9bf7beb92bcdc3a5` to `339af55bf65a9cf0` (release `1796386641642000`, build R207 `9b9096cc…`), 12:17:15 to 12:17:22Z. Smoke: build-version R207, 0 ERROR and 5xx.

## PROD promotion record (Forge, 4 December 2026 UTC)
Owner instruction: "Approved, go with A and push to prod". Hosting only, package `259fc7e` (PR #435; tree equal to the tested `504c22d`), baseline R206 `92a2208`.
- CI cited: `Development checks` 47328700002 on `504c22d` (success on attempt 2: iPhone w2 was re-run once after an unreproducible F6 timeout under runner load; Chase ran 10/10 on the tree and on main), `terraform` 47200544373, `Database migrations` 47313974759.
- Hosting `ed76abb83bc9e676` to `61840da16911bf4c` (release `1796386723695000`, public version `18fd6983…`, 19 files), 12:18:15 to 12:18:50Z; the runner `--check` passed on the frontend-only manifest.
- Verification (read-only): PROD build-version R207, `sw.js` no-store; read, command and chat unchanged on R206 `92a2208` (`00083-vd5`, `00089-qld`, `00067-qfr`); since 12:18Z 0 ERROR, 5xx, 57014, 25P02 and 42501; Flyway 158.
- Tag: `R207` (tag object `74b32227` on `259fc7e`), Release tag workflow run 47333159969.
- Component versions: only the PWA moves to R207. `drift --env all`: 0 drift, 11 unverified (credentialed facts).
- Rollback: PROD Hosting `ed76abb83bc9e676`, DEV `9bf7beb92bcdc3a5`. Evidence: `gs://mw-credit-operator-private-737787224638/promotion-packages/r207/` and `promotion-receipts/R207-prod-receipt.json`.
