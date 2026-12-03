# Change notes — integration agent Review page answer pickup (R203), 3 December 2026

## Purpose
The agent starts the receipt cycle as soon as an app answer is waiting, instead of at the next timer run. The main note is the [R203 change note](../../Change%20Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md).

## Changes
- `review-app-watch` command (`cli.py`, `review_app.py`) and `systemd/mw-review-app-watch.service` and `.timer` (every 5 s): reads `GET /internal/agent/review-decisions` and touches the receipt wake file when an answer is waiting; only while `state/review-app-open` (written after each projection, 15-minute expiry) shows an answerable open item; skips for 6 s after the last wake.
- Fix round (Byte, after Chase's low finding: a stuck answer woke the cycle every 6 to 11 s; fixed and tested): the watcher wakes only for a waiting `requestId` not woken in the last 60 s, state file `state/review-app-woken`; the 20 s timer stays the fallback. Chase: no blocking defect; info: the watcher's "woken" line is below the unit's notice log level, as for the group chat refresh watch.
- Config key `review_app_watch_enabled` (default false; needs `review_app_answers_enabled`), `config.example.json`.
- Catalogue revision 49, services unchanged; `deploy-runtime.py` 48 to 49; `deploy-shared-receipt-api.py` UNITS lists the new unit.
- Docs: `README.md`, `SERVICE_CATALOGUE.md`, `docs/OPERATIONS.md`, `docs/PARTNER_REVIEW.md`.

## Checks
| Command | Result |
| --- | --- |
| `python -m unittest discover` (Byte) | 1236 run, 84 skipped, 1 error: `test_receipt_qr`, `zxingcpp` not installed locally; CI Agent tests cover it |
| `ruff check` (Byte) | Clean |
| Fix round: agent suite, `ruff check`, three new tests (Byte, on `700f9ef` plus the fix) | 1239 run, 84 skipped, 1 error (`test_receipt_qr`, `zxingcpp`); ruff clean |

## Not run
A real watcher wake in PROD (no answerable item was open at the deploy). DEV has no integration agent. Deployed to PROD on 3 December 2026 (catalogue 49, watcher on); see the [PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md#prod-promotion-record-forge-3-december-2026-utc).

## Recovery
`config-only-change.py restore` of the watcher switch, stop and disable the timer; `deploy-runtime.py rollback` for the code.

## Open questions
None.

## Remaining work
The first real wake observed in PROD.
