# Change notes — Review link to Collection details and a clear "answered by you" state (R215), 7 December 2026

## Purpose
Owner request of 7 December 2026 (verbatim): "1. Add a button in the review details page to link to the collection details of that borrower. Swiping back take me back to review request 2. In the review request and also review request list, once I took action, the status should clearly indicate it's done from my side, with green color or something. Engage the team to work on these two requests and push all the way to prod". The scope is PWA Hosting only: no service, SQL, agent, Terraform or migration change.

Team: Archie (design), Byte (implementation), Chase and Echo (reviewing), Forge (promotion), Dewey (records).

## Changes
Status: deployed to DEV and PROD on 7 December 2026 (PWA Hosting only; package `main` `3648eb9d`, squash of PR #452; code commits `88799635` to `801ea146` on `main` `89916fbb`); see the release records.

- Link (Byte): a "Collection details" text action under the borrower on the review detail opens the borrower in Collection as a "review visit". It is hidden without a known borrower, on the confirm step and while an answer is being sent. The top-left control reads "Back to review"; Back or the app's own swipe returns to the same item with its scroll and chosen option kept; no history entry; any other navigation ends the visit. Files: `apps/pwa/src/ReviewWorkspace.tsx`, `CollectionRecords.tsx`, `live-main.tsx`.
- My answer (Byte): `mineState(item)` in `apps/pwa/src/review-items.ts` (mine-waiting, mine-applied, mine-unused, other-waiting, none). A solid green "You approved / rejected / chose / cleared / named the borrower / asked for a recheck" pill (Thai ending แล้ว) and a green waiting banner; the waiting row says only "Answered 14:00" with no time left, and the count and group change with the answer itself; a waiting answer of mine moves to a last To do group "Answered by you · being applied" and leaves the To do and bottom-bar counts; applied: a Done row with a green bar and "Yours" (only when the agent names the app and the same reviewer and the result is POSTED, APPROVED, POSTING, REJECTED, CLEARED, DESIGNATED or RESOLVED; SUPERSEDED, an empty result and any other or future status get no green), and "You answered: ..." once on the detail; not used: "Your answer was not used." without green; another reviewer's waiting answer: grey "<name> answered". The list is read every 5 s only while a mine-waiting row is under two minutes old. Style: `live-style.css`.
- Tests (Byte): `tests/unit/review-pwa.test.mjs`, `tests/e2e/review-independent.spec.ts`.
- Records (Dewey): [UX design](../project/Documents/Design/Review_Page/UX_Design.md), [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md), the design [README](../project/Documents/Design/Review_Page/README.md) status line, [Development changes](../project/Documents/Development_Changes.md) and the [Release tracker](../project/Documents/Release_Tracker.md).
- Known limits: a shell overlay opened during a visit remounts Review (the chosen option is lost); a search during a visit shows the Collection board. Instagram answers are not marked "Yours" (the projected item does not say who answered there; it would need a service change, a possible follow-up).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Typecheck; lint; `npm test`; review e2e (desktop-chromium and mobile-webkit) | After the fixes: typecheck pass; lint no errors; `npm test` 1571 (1570 pass, 1 skipped); review spec 10 passed, 2 skipped; after the allow-list: unit tests 12 pass, typecheck pass, lint no errors, `review-independent.spec.ts` desktop-chromium and mobile-webkit 10 passed, 2 skipped | `9f07fa5d` |
| Chase | Independent verification of `88799635`; neighbouring specs (header-back, back-consumers, collection-read, collection-loading-shift, list-return, refresh-hold; desktop-chromium and mobile-webkit) | No blocking finding; neighbouring specs 245 passed, 9 skipped, 0 failed; two medium and one low finding fixed in `9f07fa5d` with tests (recheck pending) | `88799635`, `9f07fa5d` |
| Echo | Review on mobile-webkit 440 px and the 360 and 1440 screens | No Must; five Should applied (IMPL-01 to 05); IMPL-06 pre-existing; IMPL-07 recorded as a known limit; the owner should do one real edge swipe | `9f07fa5d` |
| CI | `Development checks` on PR #452 (head `3ce48ad9`); the promotion runner cited that run's evidence artifacts because the squash commit `3648eb9d` is not a descendant of the PR head though the trees are identical (as R213) | Green; merged as `3648eb9d` | |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings | working tree on `88799635` |

## Not run
- An authenticated PROD read or a real answer on the new states (the promotion checked the six origins, not a signed-in Review page).
- The local wide browser suite: the pull request's `Development checks` are the broad run.
- A real edge swipe back from the visit on a device (the owner should do one); Echo's IMPL-06 is pre-existing and IMPL-07 is a known limit.

## Recovery
Git baseline R214 closure `89916fbb` (tag `R214`). PWA Hosting: PROD back to `9b1c44e112e9cc35`, DEV to `1aa0ad1e027460c9` (both kept FINALIZED); no service, SQL or agent rollback.

## Promotion record
To be filled by Forge at promotion (DEV and PROD Hosting; evidence, times, run ids and the read-only checks).

## DEV deployment record (Forge, 7 December 2026 UTC)
PWA Hosting only. Site `mw-credit-app-dev-737787224638`: R213 version `1aa0ad1e027460c9` to R215 version `85f7f679854493b1` (release `1796648419909000`), 13:00:20Z.

## PROD promotion record (Forge, 7 December 2026 UTC)
Authority: the owner's request of 7 December 2026, "push all the way to prod". Package `main` `3648eb9d6ac55da87272f6a178f7ec56a76fe8c7` (squash merge of PR #452). Site `mw-credit-prod-737787224638`: R213 version `9b1c44e112e9cc35` (release `1796542331698000`) to R215 version `a3b3415cccca1d88` (release `1796648689059000`), apply 13:04:15Z to 13:04:56Z. The promotion runner cited the pull request run's evidence artifacts (the squash commit is not a descendant of PR head `3ce48ad9`; the trees are identical). All six origins serve R215 (the Collection details link and the `review-pill-mine` CSS are present, `sw.js` no-store, PROD `/health` 200). No Cloud Run, SQL, agent or Terraform change; PROD schema stays 164; no notification. Rollback: PROD `9b1c44e112e9cc35`, DEV `1aa0ad1e027460c9`, both kept FINALIZED. Evidence is outside Git.

## Tag record (Dewey, 7 December 2026)
Annotated tag `R215` on `main` `3648eb9d6ac55da87272f6a178f7ec56a76fe8c7` (squash of PR #452), tag object `2045144042e75c8f66ddc9224229f88215deff14`, created by the Release tag workflow, [run 47826797986](https://github.com/welct0407/MW-Credit-App/actions/runs/47826797986).

## Closure records (Dewey)
- Component versions (`derive --release R215 --commit 3648eb9d`; `render --write`, `render --check` ok): see the table in the [Environment inventory](../project/Documents/Environment_Inventory.md#component-versions); changed in R215 is the PWA frontend; the services, database schema, integration agent and Grafana are unchanged.
- Environment inventory: the R215 Hosting rows (DEV and PROD) are added and the component block regenerated.
- Released wording: the Release tracker carries the R215 row, R216 is Open and the next unused number is R217; Development changes carries the R215 follow-up row and the R216 row.
- Pruned at closure (the three newest Released are R215, R214 and R213): `Change Logs/CHANGE_NOTES_R212_MESSAGING_TOOL_READS_2026-12-05.md` and `integration-agent/Change Logs/CHANGE_NOTES_R212_DASHBOARD_RECEIPT_ORIGIN_READS_2026-12-05.md`, with their inbound links (the Release tracker R212 row, the Environment inventory Hosting, Cloud Run, Flyway and monitoring rows) repointed to permalinks at `3648eb9d`; the R212 follow-up row of Development changes is removed and its open items (Muse rechecks its three queries; whether to narrow Muse's Secret Manager access, an owner decision) are carried in the R215 follow-up row.

## Open questions
Whether to mark answers given on Instagram "Yours" (needs a service change).

## Remaining work
The owner does one real iPhone edge swipe back from Collection details to the review item (Echo's recommendation); owner acceptance.
