# Change notes — integration agent Review app monitoring (R204), 3 December 2026

## Purpose
The agent records the numbers the Grafana Review app row needs. The main note is the [R204 change note](../../Change%20Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md).

## Changes
- `review_app.py`, `review_cycle.py`, `cli.py`: a `review_app` effect block (`accepted`, `refused`, `pickups`) in the receipt cycle's job record, counted once after a successful report; `state/review-app-status.json` after every projection pass that runs to its end (only a failed pull or push transport skips it); `state/review-app-watch.json` after each watcher pull (checks and wakes per hour, 25 buckets). A failure writing them never fails the cycle or the watcher.
- Catalogue revision 49 to 50, services unchanged; `deploy-runtime.py` accepts live 49 to candidate 50; no unit, timer, setting or migration change.
- Docs: `README.md`, `SERVICE_CATALOGUE.md`, `docs/OPERATIONS.md` (state files, job record, alerts and what to check first), `docs/PARTNER_REVIEW.md`.

## Checks
| Command | Result |
| --- | --- |
| Agent suite and `ruff check` (Byte, `ee11c31a`) | 1247 run, 84 skipped, one known `zxingcpp` import error (environment, not this change); ruff clean; agent review tests 257 pass after the fix round |

## Not run
Any deployment or live run: not yet.

## Recovery
`deploy-runtime.py rollback` to the previous commit; the status files are harmless and can stay.

## Promotion record
To be filled by Forge at promotion; see the main note.

## Open questions
None.

## Remaining work
Promotion by Forge.
