# Change notes — R246 group chat summary shows where the chat stands now, and lost taps on quick page switches, 25 December 2026

## Purpose
Owner, 25 December 2026 (Bangkok): the dialogue summary "is not updated or fully relevant"; for one group the owner still saw none of the partner's follow-up messages. The owner asked to review the whole summary process and make it do its original job: summarise the latest Instagram group dialogue and update the app. Second, "when I switch quickly among pages in the app, the app doesn't capture all my taps, and I had to tap again". PROD instruction: "push all the way to prod once both are tested". Batch state: Released to PROD on 24 December 2026 (UTC; PR #521, tag `R246`); owner acceptance open.

## Diagnosis (item 1, read-only PROD counts)
- For one group the poll had recorded four partner messages sent within about a minute after the borrower's last message, and the summary run had read them, yet the text left them out and said nobody had answered.
- Cause: the rule that decides what is new (R146) ignored every message with fewer than 9 letters, every ping, tick and picture, and the prompt let the model weigh the partner's typed follow-ups as background. Of 16 groups active in the last three days, 6 had a newest message the summary did not cover.

## Diagnosis (item 2, confirmed with real touch input in Chromium)
Taps were lost for these causes: taps cancelled while a back swipe settles; a tap on a bar while the page coasts (the browser makes no click from a tap that stops a coasting page); a 400 ms block after pull to refresh; a slight finger drift on a tab taken as a swipe or pull; two overlapping thumbs; controls that looked live but were not (rows during a refresh, the Collection tab while a borrower loads, the Borrowers tab with a borrower open); and the synced notice covering a row.

## Changes

### Item 1, integration agent, code only
- `integration-agent/src/mw_integration_agent/group_chat_summary.py`: `counted()` replaces `substantive()`. Every message counts (text of any length, ping, tick, picture, slip, video, file) except one with neither text nor attachment, a partner's message starting with a routine prefix (the daily reminder), and a partner's attachment-only message within 60 seconds of that partner's own reminder. `group_chat_summary_min_letters` is no longer applied but still accepted. `split_latest()` picks the newest run of one speaker in code; `model_input()` sends `<now>` (Bangkok), `<transcript>`, `<latest speaker=...>` and, when any, `<after>`; `<` and `>` in chat text become look-alikes. Prompt version 5: the model returns `points` (at most three earlier, oldest first), `latest` and `headline`; the agent appends `latest` as the card's last point with the newest counted message's sender as speaker. More than three points are trimmed to the latest three (no longer a failure); `POINT_COUNT` is gone and `LATEST_*` is new: 20 fixed `MODEL_OUTPUT_INVALID_*` codes (15 before). `mark_text()` also restarts a failed group's back-off (a new message makes it due within 10 minutes); `finish()` compares `last_text_at` with the newest message the run read, so a message recorded by the poll after the run's read keeps the marker (one removed from the chat clears it after one more run).
- `integration-agent/src/mw_integration_agent/conversation_poll.py`: the poll marks with `poll_counted()` and a reminder-time map; a known group it does not scan (a borrower Instagram no longer lists) is marked by `mark_unscanned()` when its first page holds a newer counted message while a remembered borrower is still a subject.
- `integration-agent/config.example.json`: `group_chat_summary_min_letters` removed.
- Tests: `integration-agent/tests/test_group_chat_summary.py`, `test_postgres_state.py`.
- No SQL (agent schema and shared schema unchanged), no catalogue revision change, no Hosting, service or PWA change for this item.
- Documents: Conversation poll, Operations and Service catalogue (integration agent), Solution Design, PWA Data Model Overview, Development Read Service, Development Changes, Release Tracker. The Data Dictionary column comments of `pwa_group_chat_summaries` ("newest substantive message") are database comments written by shared migration V146 and stay as they are (migrations are immutable); the code now means "newest counted message".

### Item 2, lost taps when switching pages quickly (PWA, no SQL, no service change)
Re-checked against the frozen tree (Byte, `ce47da8`).
- `apps/pwa/src/bar-taps.ts` (new): the bottom tabs and the header Back act when the finger lifts (touchend, then `button.click()`), not on the browser's click, so a tap that stops a coasting page or overlaps another thumb still counts; drift up to 20 px and lifting over the same control; any leftover click of a touch tap within 700 ms of its lift is dropped (a new pointer press ends that, and a keyboard, VoiceOver or mouse click is never taken for it); mouse, pen, keyboard and VoiceOver keep their click. A touch that starts on the tab bar or a header button starts no back swipe or pull (`onBarControl`, used by `swipe-back.ts` and `workspace-gestures.ts`). UX-R246-02: the control under the finger carries `data-pressed` while lifting there would press it (`glass.css`: a tab shows its press at once; `:active` only with hover).
- `swipe-back.ts`: a new touch, click or swipe ends a settling back swipe at once (layers removed, pending frames stopped) instead of being cancelled. `workspace-gestures.ts`: only the pull's own leftover click is blocked; a new press ends the block, so a tap right after a pull counts (was 400 ms).
- Controls that looked live but were not: Collection rows stay live while the list refreshes, and a refresh of the rows on screen keeps the scroll position; the Collection tab works while a borrower loads (its late answer is dropped); the charge loan link, Expense rows (disabled only while an opened expense loads) and Standalone Loans and Payments rows stay live, and their refresh keeps the position unless the page or query changed; `live-style.css`: the synced notice no longer takes taps (`pointer-events: none`). A list read cut short by opening a row (Collection board, Borrowers list, Expenses, Standalone Loans and Payments, the upcoming-charge summary) is read again quietly and in place when the row is closed or the read ends, with the list position kept; `BorrowerIgAccounts.tsx` holds an app update, and the active tab, while an account is being typed or a change is unsettled.
- UX-R246-01 (Echo): the active bottom tab goes back one level from a read-only child page, by pressing its own header Back, from an explicit allow list (`tabBackPages` in `live-main.tsx`: borrower record, detail and payments, loan record, legacy loan detail, payment record and history detail, charge record, upcoming date, Collection charge detail), on the stacked layout only (1050 px and below). A page that must stay says so with `holdsTab` on its header Back (a form, a save in flight, an unsettled result), and an unsafe app-update state also keeps it. **This narrows the rule accepted in R182 (COL-TOP-01)**, under which the active Collection tab, tapped again, returned to page 1 and the top of the board, also from an open borrower on the stacked layout: that now happens only when no such page is open, and an open borrower goes back one level a tap. UX-R246-03: a form (a new borrower, an edit), Receive Payment, a result and a save not settled stay open. UX-R246-02: tabs and header Back show a pressed state (`data-pressed`, set by the touch helper `bar-taps.ts`, only while lifting there would press it).
- Tests: `tests/unit/bar-taps.test.mjs`, `tests/e2e/rapid-taps.spec.ts`, `tests/e2e/active-tab-independent.spec.ts`, `tests/e2e/payment-history.spec.ts` (one level a tap).

### First CI run and the two fixes (PR #521, `Development checks` 51663021963 on `61c5c610`: failed)
- (a) `tests/e2e/collection-chat-summary.spec.ts` expected a Collection tile to be locked during a read, the old rule; the test is corrected (a row now stays live, Receive is still checked as disabled).
- (b) iPad landscape WebKit: text typed right after Edit Borrower was never kept as a draft. Older than R246 and not made more likely by it (measured by Byte). Fix: `apps/pwa/src/domain-draft.ts` takes the no-draft state when the removal starts (text typed while it runs is then different and is saved after it), runs the removal in the same queue as the saves, and gains `restart()` for "drop the stored draft, the form stays open" (`discard()` still ends the form); `BorrowerRecord.tsx` uses `restart()`. Test: `tests/unit/domain-draft-flush.test.mjs` (5) and 3 added to `active-tab-independent.spec.ts`.
- (c) iPhone and iPad portrait WebKit: the Loans list came back 41 px off after Back; introduced by R246's keep-the-position rule. Fix: `StandaloneRecords.tsx` (Loans and Payments) decides that the user has scrolled from real input, not from a pixel difference, like `list-return.ts`. Test: new `tests/e2e/list-place-independent.spec.ts`, which also runs on WebKit.
- Documents: Solution Design (R182 sentence corrected, R246 sentence), Release Tracker (R182 row), Development Changes, this note.
- Expected effect of item 1 on cost: pings, ticks and pictures now start model runs, so expect more runs and model cost than before (one extra run when the poll reads a reminder's picture before its reminder).

## Checks
Source tree first frozen on `ce47da8`; the first CI run was on `61c5c610`; the local results below are by Byte on `61c5c610` plus the two fixes, the package that shipped is the tested head `cfbcc5ba`.
| Command | Result |
| --- | --- |
| `npm run typecheck`; `npx biome lint` | Pass |
| `npm test` | 1757 run, 1756 pass, 1 skipped |
| Browser specs on the two Chromium projects | 531 pass, 65 skipped, 1 failed: `more-tab-independent.spec.ts:251`, which needs a build (`dist-live-dev`) that this checkout lacks; Chase passed it on a build |
| New browser tests (`active-tab-independent.spec.ts` additions, `list-place-independent.spec.ts`) | 35 of 35 over 5 repeats |
| Integration agent suite (item 1) | 1469 OK, 86 skipped (84 need PostgreSQL, 2 the Debian Thai renderer); `test_postgres_state` 50 OK on a disposable PostgreSQL 18; `ruff` pass (run on `ce47da8`; the agent is not touched by the two fixes) |
| `rapid-taps.spec.ts` and `active-tab-independent.spec.ts` (Chase, own servers) | 46 pass on the final tree (`rapid-taps` before the fix: 16 of 29 failed) |
| **Withdrawn** | Some local browser counts recorded earlier in this note's history, including the 311 related specs, ran against a leftover prototype dev server on port 4173, not the release tree. They are withdrawn; the 531 above replaces the 311. Chase's first review is affected in two specs, `header-back-independent` and `back-consumers-independent`; rerun on the final tree: 64 pass, 2 skipped. Chase's other runs used their own servers and stand |
| Independent review (Chase), earlier tree | 1,500 random chats: no difference between the poll and the summariser; 1,200 random chats: identical receipt rows, cursors and jobs between old and new code; two low defects, both fixed. |
| Independent review (Chase), tree of `ce47da8` | Release, no new defect from this batch: the stale-list reproduction fresh 48 of 48; 0 extra list reads and 0 px movement over 9 open-and-Back rounds; Close Loan, Rollover, New Charge, Edit Loan and an account change kept their text on an active-tab tap. By reading only: the re-reads in `StandaloneUpcoming`, `SharedBorrowerDetail` and the read-only loan list, and the holds for a late charge step, a payment being saved and the rollover and close results. Its servers were its own (not the leftover one) |
| Independent review (Chase), final tree with both fixes | Release once CI is green. Draft rule: 4,000 random form histories, nothing cancelled or submitted came back and no typed text lost (the old code lost it 1,235 times); 15 browser cases as expected. List position: 0 px off after Back, also after the page moved by itself; real scrolls kept. `list-place-independent`, `list-return-independent` 44 pass, 4 skipped; `draft-gate-independent` 3 pass; `domain-draft-flush` 17 pass |
| `npm run check:docs` | Pass, 0 failures (after this edit) |
| First CI run: PR #521, `Development checks` 51663021963 on `61c5c610` | **Failed**, three causes, all fixed locally (below) |
| Second CI run: PR #521, `Development checks` 51673396987 on tested head `cfbcc5ba` | Pass: all check and e2e jobs; database evidence from run 51629901078 and terraform from run 51630101567 (identical inputs) |
| Closure `npm run check:docs` | Pass, 0 failures, 0 warnings (closure batch, see Closure records) |

## Not run
- Item 1: the agent has no DEV, so the Instagram read, the model call and the live cards were seen only in PROD (see the PROD promotion record). Not verified: a real slip on the new agent (none arrived), and the text of the cards beyond the structure read back.
- Signed-in pages on DEV and PROD, and a real iPhone, were not checked.
- Item 2, unproven: iOS WebKit behaviour of coasting taps, `touchend` cancelling, two thumbs and VoiceOver (all seen only in Chromium with real touch input); WebKit was not run locally and no real iPhone was used.

## Recovery
Item 1: redeploy the previous agent revision (R242 code) and run `group-chat-summary --mark-all`; no data to undo, since the summary is an overwrite. With the old code a card made under the new rule may stay until the group's next message, because the old rule counts a ping, tick or picture as nothing. Item 2: redeploy the previous Hosting version (R245); no data to undo.

## Open questions
- Low, `StandaloneRecords.tsx`: a scroll without touch, wheel or key input while the list refreshes after Back (a status-bar tap, a VoiceOver scroll) is undone; the released version always did this.
- Found in review, older than R246, not fixed here: a new loan refused by the cash pool is lost when the form is left without typing again (`LoanForm.tsx`, `domain-draft.ts`). Suggested as its own task.
- Found in review, older than R246, not fixed here: cancelling the slip photo picker closes Receive Payment (`apps/pwa/src/Sheet.tsx`, the file input's `cancel` event bubbles to the sheet); an amount typed under about 0.4 seconds before is lost; nothing is posted. Suggested as its own task.
- Also older: with the offline dataset off, a failed Borrowers re-read can replace an open form with an error (`live-main.tsx`); the text comes back as a draft. PROD has the dataset on.
- Candidates, not authorized: the page copy taken on every scroll frame and click (opening a record from 100 rows blocks 131 ms, 752 ms at 4x slowdown); Receive Payment greyed while the board refreshes (UX-R246-05); UX-R246-04 (the Borrowers tab scrolls to the top), -06 (pressed state on loan rows) and -07 (a page cut on a second swipe).
- Candidate, not authorized (needs SQL): each borrower has one stored summary, so when a newer group of that borrower is later found not relevant, its prune can remove the card although another group of the same borrower had a valid summary.

## Remaining work
Owner acceptance.

## DEV deployment (main session, 24 December 2026 UTC)
PWA Hosting only (the agent has no DEV). Hosting version `e43817c2647d541a`, release `1798150185327000`, public version `6310ef8b8bbb3ccedf41050e`, applied 22:09:36Z to 22:09:46Z; before it `514347436f23e8ba` (R243). No SQL, service or configuration change.

## PROD promotion record (main session, 24 December 2026 UTC)
Owner instruction: "push all the way to prod once both are tested". No SQL (schema V176 and Flyway 176 unchanged), service, infrastructure, configuration, unit or catalogue change; no financial write, forced notification or job run.
- Freeze: `main` `cc596e84bf255b17a5079048b82faea80661f957` (PR #521, merge commit tree `b5749404` identical to the tested head `cfbcc5babd34a819b6e532ba1bfcd0c960d745dc`); baseline R245 `a6c1ce95`.
- PWA Hosting, PROD: version `b6e51c402350c027`, release `1798150257000000`, public version `44f82822a327fdb1cac3ec06`, applied 22:10:22Z to 22:11:03Z; before it `b4147850aa808205` (R245). Both origins serve R246, the published entry file equals the built one, `sw.js` is no-store; the services and Flyway 176 read back unchanged.
- Integration agent: code `cc596e84`, R246, catalogue revision 51, agent schema V17 (all unchanged); freeze 22:12:31Z, activated 22:12:45Z, workers paused about 14 s; before it `7e936e6a` (R242). Rollback copy `runtime-20261224T221231794851Z`; rollback: `deploy-runtime.py rollback --commit cc596e84bf255b17a5079048b82faea80661f957`, then `group-chat-summary --mark-all` once.
- `group-chat-summary --mark-all` 22:13:40Z to 22:13:44Z: 49 conversations, 7 small ones skipped, 42 marked. The queue was empty at 22:27:08Z after 9 runs: 42 groups summarised (14 stored, 28 cleared), 0 failed, 3 retries inside runs recovered, longest run 57.2 s. Cards: 24 before and after, 15 rewritten; on all 15 the last point's speaker equals the card's last speaker. Nine cards outside the 3-day window keep their old text.
- Poll from the activation to 22:27:46Z: 35 runs completed, 0 failed. The receipt cycle had no failed run; no slip arrived in that time.
- Card read-back (read-only, 22:29Z): the owner's example group's card was generated after the deploy from 73 messages with 4 points; its last point is the partner's follow-ups and the headline says who waits for whom. No chat text is recorded here.
- Not verified: signed-in pages on DEV and PROD, a real iPhone, a real slip on the new agent. Owner acceptance is open.
- Evidence (private): `promotion-packages/r246p/` in the operator bucket; receipt `promotion-receipts/R246-prod-receipt.json`.

## Tag record
Annotated tag `R246` (object `87c58331`) on `cc596e84bf255b17a5079048b82faea80661f957`, created by the Release tag workflow ([run 51678477019](https://github.com/welct0407/MW-Credit-App/actions/runs/51678477019), success; the GitHub Release is published).

## Closure records
R246 Released, R247 Open, next unused R248. Component versions rendered from the tag (`derive` and `render --write`: PWA frontend and Integration agent changed in R246, no other component). Deleted, outside the retention window, with links repointed to `cc596e84`: `https://github.com/welct0407/MW-Credit-App/blob/cc596e84/Change%20Logs/CHANGE_NOTES_R243_DEFAULT_RECOVERY_AND_MEASURE_ALIGNMENT_2026-12-24.md`.
