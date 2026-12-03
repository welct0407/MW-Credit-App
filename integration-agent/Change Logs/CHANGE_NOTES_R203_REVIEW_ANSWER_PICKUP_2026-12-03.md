# Change notes — integration agent Review page answer pickup (R203), 3 December 2026

## Purpose
The agent starts the receipt cycle as soon as an app answer is waiting, instead of at the next timer run. The main note is the [R203 change note](../../Change%20Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md).

## Changes
- `review-app-watch` command (`cli.py`, `review_app.py`) and `systemd/mw-review-app-watch.service` and `.timer` (every 5 s): reads `GET /internal/agent/review-decisions` and touches the receipt wake file when an answer is waiting; only while `state/review-app-open` (written after each projection, 15-minute expiry) shows an answerable open item; skips for 6 s after the last wake.
- Config key `review_app_watch_enabled` (default false; needs `review_app_answers_enabled`), `config.example.json`.
- Catalogue revision 49, services unchanged; `deploy-runtime.py` 48 to 49; `deploy-shared-receipt-api.py` UNITS lists the new unit.
- Docs: `README.md`, `SERVICE_CATALOGUE.md`, `docs/OPERATIONS.md`, `docs/PARTNER_REVIEW.md`.

## Checks
| Command | Result |
| --- | --- |
| `python -m unittest discover` (Byte) | 1236 run, 84 skipped, 1 error: `test_receipt_qr`, `zxingcpp` not installed locally; CI Agent tests cover it |
| `ruff check` (Byte) | Clean |

## Not run
Any deployment or live run: not yet. DEV has no integration agent.

## Recovery
`config-only-change.py restore` of the watcher switch, stop and disable the timer; `deploy-runtime.py rollback` for the code.

## Open questions
None.

## Remaining work
Promotion by Forge; the first real wake observed in PROD.
