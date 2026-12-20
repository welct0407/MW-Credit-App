# Change notes — R227 B1 Today's Dues card, 20 December 2026

## Purpose
The Dashboard's collection card now shows progress against today's dues only, and money recovered from overdue appears on its own row. It no longer takes the line past 100%. Owner authority: the owner approved Archie's design on 20 December 2026. Batch state: Released to PROD on 20 December 2026 with B2 and B3.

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
Done: committed with R227 and Released to PROD on 20 December 2026 (see the PROD promotion record below). Still open: owner acceptance of R227 and the first look at the card on real PROD data.

## PROD promotion record (Forge, 20 December 2026 UTC)
Owner authority: "complete all 3 together in one batch and push all the way to prod" (R227, 20 December 2026). R227 is B1 (this note), B2 ([several loans](../integration-agent/Change%20Logs/CHANGE_NOTES_R227_B2_SEVERAL_LOAN_CLOSE_2026-12-20.md)) and B3 ([forwarder group twin](../integration-agent/Change%20Logs/CHANGE_NOTES_R227_B3_FORWARDER_DM_GROUP_TWIN_2026-12-20.md)). No SQL, service image, Terraform, payment, forced notification or job run. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: `main` `5872079424e5a068984a2ad799ecdbd4dbd51446` (PR #481, head `3ad00eb4`); baseline R226 `6734259b`. Schema V171 and catalogue revision 51 unchanged.
- CI evidence: Development checks 50626358468 and Agent tests 50626358481 on `3ad00eb4`, both success; an earlier run 50624950318 on `b69f7b9e` failed because the F11 Dashboard e2e still expected the old "Collection" title, fixed in `3ad00eb4`. Terraform 50605995539, database rebuild 50592266715 and guards 50599729066 are cited from R226 (no input changed).
- DEV Hosting: `088b257311f83e8d` (release `1797772441692000`); rollback `0b0227c4a0cea375` (release `1797750644135000`).
- PROD Hosting (generic-v1, frontend-only): `119aa5a8acdd29a8` to `a9ae0f67fe5f6a46` (release `1797772655169000`; public version `1b04cee027a17f2ce35d25ed`; 19 files; package sha256 `9a1ed475…`); rollback `119aa5a8acdd29a8` (release `1797760761191000`). Services unchanged: read `00099-cmf`, command `00105-zwp`, chat `00083-nvz` on `53965f97`; notify `00036-qbc` and jobs `00036-rzd` on R221 `a0171d05`.
- Agent: R218 `d83530b8` to R227 `5872079`; freeze 13:19:25Z, install 13:19:57Z, activate 13:20:16Z to 13:20:28Z; probe `ab1bc8d3-60e5-4c62-b973-318ffe8b657f`; changed modules `partner_review`, `receipt_identity`, `receipt_run`, `review_cycle`, `review_proposal`; rollback `deploy-runtime.py rollback --commit d83530b80209f06640654ef237ed98d0a7c697e9` (freeze backup `runtime-20261220T131926492996Z`).
- Config: `receipt_forwarder_dm_twin_wait_seconds` = 180 by `config-only-change.py apply --tag r227-twin-wait`; rollback `restore --tag r227-twin-wait`.
- Verification (read-only): heartbeats on `58720794` exit 0; no `job_runs` failures since activation; drift showed only the R227 tag pending.
- Side finding: `conversation-poll` failed intermittently before the deploy (3 to 11 a day on 15 to 18 December, 46 on 19 December, 3 on 20 December, the last at 13:05Z) and none since; recorded as an open item in the R227 follow-up row of the Development changes, cause not found.
- Evidence (private, by path only): `gs://mw-credit-operator-private-737787224638/promotion-packages/r227p/`.

## Tag record (Dewey, 20 December 2026)
Tag `R227` (annotated, object `225de56c422e2fecb11e914b7c3bcff0a8396154`) on `5872079424e5a068984a2ad799ecdbd4dbd51446`, created by the Release tag workflow [run 50630771873](https://github.com/welct0407/MW-Credit-App/actions/runs/50630771873) at 13:23:50Z. The tag message says "verified 2026-12-20T13:25Z".

## Closure records (Dewey)
- Component versions (`derive --release R227 --commit 5872079`): PWA frontend and the integration agent R227 (revision 51); API read, command and chat service and the database schema R226 (V171); notify, jobs and Metabase reports R221; Grafana dashboards R204. `render --write` ok.
- Release tracker: R227 Released, R228 Open, next unused R229. Environment inventory: the R227 DEV and PROD Hosting rows, the agent source and deployed commit rows, the catalogue note, the component versions block and the header line.
- Coverage: `Solution_Design.md` and the pwa dictionary `application.yaml` (the card) were updated in the batch; the agent docs `PARTNER_REVIEW.md`, `RECEIPTS.md` and `CONVERSATION_POLL.md` were updated in the batch and describe R227.
- Prune (20 December 2026): deleted `Change Logs/CHANGE_NOTES_R224_THEME_COLOUR_2026-12-16.md` (R224 fell out of the three most recent Released releases R227, R226 and R225) with its links moved to commit `5872079`.
