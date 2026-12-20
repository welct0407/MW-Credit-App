# Change notes — R227 B1 Today's Dues card, 20 December 2026

## Purpose
The Dashboard's collection card now shows progress against today's dues only, and money recovered from overdue appears on its own row. It no longer takes the line past 100%. Owner authority: the owner approved Archie's design on 20 December 2026. Batch state: built; DEV only, uncommitted, nothing deployed. R227 is the Open release.

Owner design decisions (Archie's spec):
- The bar shows dues progress only. It has no recovery segment and never passes 100%.
- The all-status "Collected" figure leaves the card. Received › Total stays the only total-cash figure.
- The part title "Collection" becomes "Today's Dues".

## Changes
- [`apps/pwa/src/collection-progress.ts`](../apps/pwa/src/collection-progress.ts):
  - `CollectionProgress` is now `{remaining, dueCollected, dues, fraction, recovered, statuses}`. `collected` and `recoveryOnly` are gone.
  - `dueCollected` is the collected amount of Not Paid, Partially Paid and Fully Paid.
  - `dues` = `remaining` + `dueCollected`.
  - `fraction` = `dueCollected` ÷ `dues`, clamped to 0..1, and null when there are no dues (`fractionOf` clamps).
  - `recovered` is the collected amount of Overdue and Long overdue, and never changes the fraction.
  - A null total makes only the figures that use it unavailable. A null Overdue total leaves the dues figures intact.
- [`apps/pwa/src/Dashboard.tsx`](../apps/pwa/src/Dashboard.tsx), top to bottom:
  - the part title "Today's Dues" (ยอดครบกำหนดวันนี้);
  - Collected (`dueCollected`) and Left to collect;
  - a single aria-hidden bar;
  - the line "y% of ฿dues due today" (Thai: "y% ของยอดวันนี้ ฿dues"), or "Nothing due today" (วันนี้ไม่มียอดครบกำหนด) with no bar when there are no dues;
  - a `.dashboard-lead-recovered` row, "Recovered from overdue" (ได้คืนจากยอดค้าง) with the amount, shown only when the recovered amount is above ฿0.
  - Collected is green above ฿0 and in the label colour at ฿0, as the Dashboard's other zeros (Echo UX-R227-B1-02; class `dashboard-lead-zero`). Echo accepted UX-R227-B1-01: the English recovered label wraps only at 320 px.
  - The "Includes … recovered" note and the over-100% bar are removed. Echo supplied the Thai strings; the percent line and the recovered label are short enough to fit on one line at 320 px.
- [`apps/pwa/src/live-style.css`](../apps/pwa/src/live-style.css):
  - New `.dashboard-lead-recovered`: hairline above, label in subhead/secondary, amount in title3 with tabular figures.
  - Deleted `.dashboard-progress-over`, `.dashboard-progress-recovery`, the unused base `.dashboard-lead-note` and the card's `.dashboard-lead-note` rules.
  - The header comment names Today's Dues.
- [`apps/pwa/src/tokens.css`](../apps/pwa/src/tokens.css): removed the `--positive-recovery` token, light and dark, because nothing reads it any more.
- Tests:
  - [`tests/unit/collection-progress.test.mjs`](../tests/unit/collection-progress.test.mjs) is rewritten for the new shape. It covers:
    - the owner's example: remaining ฿800, due collected ฿3,200 and ฿3,000 recovered give 80% of ฿4,000;
    - recovery never changes the fraction;
    - no dues;
    - nothing collected gives 0;
    - clamping;
    - a null due total versus a null overdue total;
    - paging.
  - [`tests/unit/colour-tokens.test.mjs`](../tests/unit/colour-tokens.test.mjs): the `--positive-recovery` contrast test is removed together with the token.
  - [`tests/e2e/payment-sheet-independent.spec.ts`](../tests/e2e/payment-sheet-independent.spec.ts): the three Dashboard tests now cover the new definition (42% of ฿1,420), "recovery is separate" (Collected ฿700 in green, 77% of ฿900, bar width 77%, recovery row ฿600) and no dues ("Nothing due today", Collected ฿0 in the label colour, no bar, recovery row ฿250).
  - [`tests/e2e/phase5-final-ui-independent.spec.ts`](../tests/e2e/phase5-final-ui-independent.spec.ts): the card's region name is now "Today's Dues".
  - [`tests/e2e/phase5-borrower-independent.spec.ts`](../tests/e2e/phase5-borrower-independent.spec.ts): the F11 Dashboard heading list now expects "Today's Dues" in place of "Collection".

## Checks
All results come from the working tree on `55a0ab85`, uncommitted (Byte).

| Command | Result |
| --- | --- |
| `npm run lint` | Pass; 1 warning and 1 info, both existing and outside this batch |
| `npx tsc --noEmit -p .` | Pass |
| `npx tsc --noEmit -p tsconfig.e2e.json` | Pass |
| `npx tsc --noEmit -p tsconfig.services.json` | Pass |
| `node --test tests/unit/collection-progress.test.mjs tests/unit/colour-tokens.test.mjs` | 22 pass, 0 fail |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts --project=desktop-chromium -g "<the three Dashboard tests>"` | 3 passed |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts --project=mobile-webkit -g "<the three Dashboard tests>"` | 3 passed |
| After the UX-R227-B1-02 fix: `npm run lint`, `npx tsc --noEmit -p .`, `-p tsconfig.e2e.json` | Pass (lint: the same existing warning and info) |
| After the fix: the three Dashboard tests on `desktop-chromium` and `mobile-webkit` | 3 passed on each |
| PR #481 CI on `b69f7b9e`: `phase5-borrower-independent.spec.ts` F11 Dashboard test still expected the old card title `Collection` (e2e shard 1 and iPad landscape shard l2). Expectation changed to `Today's Dues`; `npx playwright test tests/e2e/phase5-borrower-independent.spec.ts -g "F11 UI Dashboard" --project=desktop-chromium` | 1 passed |

## Not run
- The wide Playwright suite. It is left to the pull request's `Development checks` run, under the lean check routine.
- The edited test in `phase5-final-ui-independent.spec.ts` (only its region name changed). It runs in CI.
- The full `npm test`.

## Recovery
- Git baseline is `55a0ab85`. Revert the batch commit to undo it.
- There is no schema, API, infrastructure or data change.

## Open questions
None.

## Remaining work
- Commit and push the batch, then let CI run `Development checks` (orchestrator).
- Chase's verification.
- Dewey updates any document that describes the card, including the "Collected" definition and the over-100% wording from R225 B5.
