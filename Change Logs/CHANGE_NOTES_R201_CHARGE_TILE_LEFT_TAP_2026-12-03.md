# Change notes — Collection borrower detail charge tile opens from its left side, 3 December 2026

## Purpose
The owner reported on 3 December 2026: "When tapping the left side of charges in collection borrower details page, the charges don't open. Only tapping right side will only the charge. Engage the team to fix it and push all the way to prod". That covers DEV, then PROD (expected Hosting only) and the R201 closure.

Team: Archie (test plan), Byte (implementation), Chase (verification), Echo (UX check), Forge (DEV then PROD Hosting), Dewey (records).

## Changes
Status: In development (not yet pushed, not deployed); fix in commits `7cfceea` and `6902253`.

- Root cause (Byte), two parts. (1) `.collection-charge-row>.charge-late-line` spanned the whole tile above the overlay `button.charge-tile-action` (z-index 2, pointer-events auto) with its buttons right-aligned, so its blank left part swallowed taps: a strip about 230 px wide on iPhone and about 570 px on iPad, whenever the late-charge shortcut shows. (2) With a real-length loan name, the wrapped `.charge-loan-link` button covered the whole left column, so blank space beside the name opened the loan.
- `apps/pwa/src/live-style.css` (commits `7cfceea` and `6902253`): the late line is pointer-events none and its buttons and alert are auto, including disabled or saving buttons. The loan link is a grid box of at least 44 px whose block `.charge-loan-text` (flex centred) is the only loan hit area, not overhanging. A pressed state covers the tile (`:active`), and the row hover is scoped to `@media (hover:hover)` (no sticky grey on iPhone).
- `apps/pwa/src/CollectionRecords.tsx`: the loan name is wrapped in `span.charge-loan-text`; the accessible name, keyboard stop and focus are unchanged.
- `tests/e2e/collection-read.spec.ts`: the R201 tap-point test with a wrapping name, probing 2 px above and below the link.
- `tests/e2e/late-charge-independent.spec.ts`: late-line blank and gap taps; disabled and saving taps open nothing.
- Design decision (Archie): no design change; the blank gaps in the late line open the detail.
- Hosting only: no API, offline shape, SQL, image or Terraform change.
- Records (Dewey): [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md). The [Solution design](../project/Documents/Solution_Design.md) does not describe the charge tile tap behaviour, so it is unchanged.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test` | Biome lint exit 0 (1 warning and 1 info, pre-existing and unrelated); typecheck ok; `npm test` 1515 pass | `7cfceea` |
| Byte | R201 tests on mobile-webkit, tablet-webkit-portrait, tablet-webkit-landscape, desktop-chromium and mobile-chromium; `list-return-independent`; `late-charge-independent` | R201 tests 10/10 on each; `list-return-independent` 174 pass, 16 skip; `late-charge-independent` 34 pass on mobile-webkit and desktop-chromium; the new tests fail on the old CSS | `7cfceea` |
| Byte | Lint, typecheck and the same R201 tests; `list-return-independent` | Lint and typecheck ok; `npm test` not rerun (no TS change); R201 tests 10/10 on the 5 projects; `list-return-independent` 172 pass, 2 fail, 16 skip (the 2 pass 6/6 alone; see Chase's re-check) | `6902253` |
| Archie | Test plan | No design change; the blank gaps in the late line open the detail | |
| Echo | Local UX check, CT-TAP-1 to 8 | Before the fix the dead strip reproduced; on `7cfceea` CT-TAP-1 to 5 pass, no must-fix; CT-TAP-6 (44 px target), CT-TAP-7 (wrapped-name overhang) and CT-TAP-8 (sticky hover) fixed in `6902253` | `7cfceea`, `6902253` |
| Chase | Review against Archie's plan (tap points with the shortcut on and off, negatives, keyboard order and Enter/Space, focus return, read-only, scoped selectors) | Plan passes; one defect (wrapped-name overhang), fixed in `6902253` | `7cfceea` |
| Chase | Re-check of `6902253` | Pass. Overhang fixed: on mobile-webkit, for short, 3-line and 4-line names, the points 2 px above and below the link hit the overlay, the name hits the loan and the text stays inside the link box; keyboard order, Enter/Space and focus return hold. The iPad landscape "board returns to the opened tile" failure is a pre-existing flake (1/3 on base `73c1f94` in the full file, 1/1 on `6902253`). The iPhone "row after the 2 s cap" timeout did not reproduce: 2 full-file runs, 68 pass, 8 skip, 0 fail | `6902253` |
| CI | Pull request `Development checks` | Pending | |
| Forge | DEV Hosting deployment and read-only verification | Pending | |
| Forge | PROD Hosting promotion and read-only verification | Pending | |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check`; dictionary `validate` | Pending until closure | |

## Not run
- A device check on real iPhone hardware, and on an iOS version older than 17.4 (the CSS now avoids `align-content` on a block).
- A device or UI check in DEV and PROD (pending Forge).
- An authenticated PROD read, forced notification, job run or PROD financial write: none, not authorized.

## Recovery
Git baseline R200 `d2cb306` (tag `R200`); revert the R201 commit and redeploy Hosting to the previous version recorded in the Environment inventory. No SQL, image or configuration change expected.

## Open questions
- Owner acceptance of R195 to R201 in PROD, written into the next closure or product pull request.
- The first PROD use of the charge tile tap: no device check on real iPhone hardware, none on iOS older than 17.4.

## Remaining work
CI, DEV and PROD. Known pre-existing flake, not caused by R201: the iPad landscape "board returns to the opened tile" test in `list-return-independent` (failed 1/3 on base `73c1f94`). Carried over from R200, still open: the three forecast changes not attempted and the draft per-loan lookups; step 2 (a dedicated-core database) and step 3 (a server-side prepared copy); the reconciliation mismatch cause; nice-to-have R200-UX-01 (noted only).
