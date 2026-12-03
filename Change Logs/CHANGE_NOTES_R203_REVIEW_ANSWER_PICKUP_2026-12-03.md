# Change notes — Review page answer pickup (R203), 3 December 2026

## Purpose
The owner instructed on 3 December 2026 to implement faster pickup of app answers on the Review page and promote it to PROD. An answer waited for the next receipt cycle (5 to 40 s); a watcher now starts the cycle when an answer is waiting, for an expected 3 to 8 s. Design: Archie (contract section 8, summarized below).

Team: Archie (design), Byte (implementation), Chase (verified), Echo (not applicable, no visual change), Forge (promotion only), Dewey (records). Models and effort: as R202 (Archie Fable 5.2 high, Byte Fable 5.2 medium, others default).

## Changes
Status: implemented on the branch, not deployed. Promotion is the integration agent plus PWA Hosting; no service or SQL change (schema head stays 158).

- Watcher (Byte): `review-app-watch` in `integration-agent/src/mw_integration_agent/cli.py` and `review_app.py`, units `integration-agent/systemd/mw-review-app-watch.service` and `.timer` (every 5 s). A read probe with no job row, audit row, database or Instagram call. It touches the existing receipt wake file when `GET /internal/agent/review-decisions` shows a waiting answer, only while the cycle's marker `state/review-app-open` shows an answerable open item (written after each projection, expires after 15 minutes), and skips for 6 s after the last wake so one answer wakes the cycle once. Any error is silent; the 20 s receipt timer stays the fallback.
- Fix round (Byte, after Chase's low finding): the watcher wakes the cycle only for a waiting `requestId` not already woken within 60 s, using the new state file `state/review-app-woken` next to the marker; the 20 s timer stays the fallback.
- Config: new key `review_app_watch_enabled` (default off; requires `review_app_answers_enabled`) in `config.py` and `config.example.json`.
- Catalogue revision 48 to 49 with the services unchanged (`service-catalogue.json`, `SERVICE_CATALOGUE.md`, `tests/test_config.py`); `deploy-runtime.py` accepts live 48 to candidate 49; `deploy-shared-receipt-api.py` UNITS gains the new unit.
- PWA: the waiting poll goes from 5 s to 2 s (`apps/pwa/src/review-items.ts`, `ReviewWorkspace.tsx`).
- Expected latency 3 to 8 s (5 to 40 s before). Cost: at most 17,280 short GETs a day while an item is open, about US$1.50 a month before the free tier, none when nothing is open.
- Records (Dewey): [Service catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md), [Operations](../integration-agent/docs/OPERATIONS.md#review-page-answer-pickup-r203-revision-49), [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-page-answer-pickup--revision-49-r203), [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md), [Development changes](../project/Documents/Development_Changes.md) and the [Release tracker](../project/Documents/Release_Tracker.md). The [integration agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md) covers the agent part.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Agent suite `python -m unittest discover` in `integration-agent/` | 1236 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; CI Agent tests cover it | working tree on `64178917` |
| Byte | `ruff check` | Clean | working tree |
| Byte | `node --test tests/unit/review-pwa.test.mjs` | 9 pass | working tree |
| Byte | `npm run check` | Exit 0 | working tree |
| Byte | `npm run lint` | One pre-existing warning | working tree |
| Byte | `tests/e2e/review-independent.spec.ts` on mobile-chromium | 3 pass, 1 skipped | working tree |
| Chase | Independent verification | No blocking defect. Low finding: a stuck answer woke the cycle every 6 to 11 s; fixed (the watcher wakes only for a waiting `requestId` not woken in the last 60 s, state file `state/review-app-woken`) and tested. Info: the watcher's "woken" line is below the unit's notice log level, as for the group chat refresh watch | |
| Byte | Fix round: agent suite, `ruff check`; new tests (Instagram notices identical with the watch on; a wake during a running cycle replays the recorded outcome only; a stuck answer wakes once a minute) | 1239 run, 84 skipped, 1 error (`test_receipt_qr`, `zxingcpp` not installed locally; CI Agent tests cover it); ruff clean | working tree on `700f9ef` |
| Dewey | `npm run check:docs` | 0 failures and 0 warnings | |
| CI | Development checks, Agent tests | Pending the pull request run | |

## Not run
- A DEV check: DEV has no integration agent and no receipt policy.
- Any PROD action until Forge's promotion; the first real watcher wake is not yet observed.
- A device check of the 2 s poll.

## Recovery
Git baseline R202 `345c6412` (tag `R202`) or `main` `64178917`. Turn the watcher off with `config-only-change.py restore` of the `review_app_watch_enabled` change, then stop and disable `mw-review-app-watch.timer`; behaviour returns to R202. Agent code rollback by `deploy-runtime.py rollback`; PWA Hosting back to its previous version (see the Environment inventory). No SQL or service rollback.

## Open questions
None. Owner acceptance of R195 to R203 stays open.

## Remaining work
Chase's verification, CI, Forge's promotion (the install order is in [Operations](../integration-agent/docs/OPERATIONS.md#review-page-answer-pickup-r203-revision-49)), the promotion and tag records, and observing the first real watcher wake in PROD.
