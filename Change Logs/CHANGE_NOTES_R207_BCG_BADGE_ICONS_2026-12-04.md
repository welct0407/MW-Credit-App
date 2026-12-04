# Change notes — R207 BCG badge icons, 4 December 2026

## Purpose
Owner request (4 December 2026, Asia/Bangkok): "The icon is too small. Ask echo to design a set of icons suitable for the app. You can use SVG to design. Show me the design for my approval", then "Everything else looks fine. Just the dog looks like pig..", then "Approved, go with A and push to prod". The R206 BCG badge shows emoji; replace them with Echo's direction A inline SVG icons (outline glyph on a tinted circle, tints lighter from Star to Unclassified; Dog redrawn as a spaniel) and enlarge the badge. PWA Hosting only.

Sizes: phone name line 36 px badge, 24 px icon, 15 px label; iPad and desktop 40 px, 28 px, 16 px; Collection pane at 480 px and below icon-only, 32 px.

Owner instruction: "Approved, go with A and push to prod". This is the promotion authority: DEV first, then PROD. Scope: PWA Hosting only; no SQL, service image, Terraform or IAM change.

Design canvas (the owner's private artifact): https://claude.ai/artifact/EWPBQXQk1g8LVAF8b768wM

Team: Byte (code), Chase (verification), Dewey (records), Echo (icon design and UX review), Forge (Hosting deployment). Archie not applicable: the design is settled by Echo and the owner's approval.

## Changes
Byte, on baseline `ee62081`.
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
Git baseline `ee62081`. Hosting rollback is recorded in the promotion record.

## Open questions
None.

## Remaining work
Implementation, verification and release closure.

## PROD promotion record (Forge)
To be filled by Forge after DEV and PROD are applied and verified.
