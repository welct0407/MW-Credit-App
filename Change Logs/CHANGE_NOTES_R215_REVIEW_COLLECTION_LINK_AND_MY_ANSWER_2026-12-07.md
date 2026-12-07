# Change notes — Review link to Collection details and a clear "answered by you" state (R215), 7 December 2026

## Purpose
Owner request of 7 December 2026 (verbatim): "1. Add a button in the review details page to link to the collection details of that borrower. Swiping back take me back to review request 2. In the review request and also review request list, once I took action, the status should clearly indicate it's done from my side, with green color or something. Engage the team to work on these two requests and push all the way to prod". The scope is PWA Hosting only: no service, SQL, agent, Terraform or migration change.

Team: Archie (design), Byte (implementation), Chase and Echo (reviewing), Forge (promotion), Dewey (records).

## Changes
Status: implemented on the branch (code commit `88799635`, on `main` `89916fbb`), not deployed.

- Link (Byte): a "Collection details" text action under the borrower on the review detail opens the borrower in Collection as a "review visit". It is hidden without a known borrower, on the confirm step and while an answer is being sent. The top-left control reads "Back to review"; Back or the app's own swipe returns to the same item with its scroll and chosen option kept; no history entry; any other navigation ends the visit. Files: `apps/pwa/src/ReviewWorkspace.tsx`, `CollectionRecords.tsx`, `live-main.tsx`.
- My answer (Byte): `mineState(item)` in `apps/pwa/src/review-items.ts` (mine-waiting, mine-applied, mine-unused, other-waiting, none). A solid green "You approved / rejected / chose / asked for a recheck / named the borrower" pill and a green waiting banner; a waiting answer of mine moves to a last To do group "Answered by you · being applied" and leaves the To do and bottom-bar counts; applied: a Done row with a green bar and "Yours", and "You answered: ..." once on the detail; not used: "Your answer was not used." without green; another reviewer's waiting answer: grey "<name> answered". The list is read every 5 s only while a mine-waiting row is under two minutes old. Style: `live-style.css`.
- Tests (Byte): `tests/unit/review-pwa.test.mjs`, `tests/e2e/review-independent.spec.ts`.
- Records (Dewey): [UX design](../project/Documents/Design/Review_Page/UX_Design.md), [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md), the design [README](../project/Documents/Design/Review_Page/README.md) status line, [Development changes](../project/Documents/Development_Changes.md) and the [Release tracker](../project/Documents/Release_Tracker.md).
- Known limits: a shell overlay opened during a visit remounts Review (the chosen option is lost); a search during a visit shows the Collection board. Instagram answers are not marked "Yours" (the projected item does not say who answered there; it would need a service change, a possible follow-up).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Typecheck; lint; `npm test`; review e2e (desktop-chromium and mobile-webkit) | Typecheck pass; lint no errors; `npm test` 1571 (1570 pass, 1 skipped); review e2e 10 passed, 2 skipped | `88799635` |
| Chase | Independent verification | Reviewing | |
| Echo | Device-size review of the Review page (360 px, iPhone, iPad, desktop) | Reviewing | |
| CI | `Development checks` on the pull request | To be filled | |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings | working tree on `88799635` |

## Not run
- Any DEV or PROD action until Forge's promotion.
- The local wide browser suite: the pull request's `Development checks` are the broad run.
- A device check of the swipe back from the visit on iOS.

## Recovery
Git baseline R214 closure `89916fbb`. PWA Hosting back to its previous version (see the Environment inventory); no service, SQL or agent rollback.

## Promotion record
To be filled by Forge at promotion (DEV and PROD Hosting; evidence, times, run ids and the read-only checks).

## Open questions
Whether to mark answers given on Instagram "Yours" (needs a service change).

## Remaining work
Chase and Echo reviews, CI, Forge's promotion, the tag and closure records.
