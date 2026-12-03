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
| Agent suite and `ruff check` (Byte, `ee11c31a`; merged as `fc548bbf`) | 1247 run, 84 skipped, one known `zxingcpp` import error (environment, not this change); ruff clean; agent review tests 257 pass after the fix round |

## Not run
The watch file and a real app answer in PROD (no item was open at the promotion). Deployed to PROD on 3 December 2026 (catalogue 50); see the [PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md#prod-promotion-record-forge-3-december-2026-utc).

## Recovery
`deploy-runtime.py rollback` to the previous commit; the status files are harmless and can stay.

## PROD promotion record
Agent activated 21:04:47Z to 21:05:02Z from `fc548bbf` (freeze `runtime-20261203T210351255685Z`; `/ready` R204; catalogue 49 to 50, 19 services, switches kept; `state/review-app-status.json` written 21:05:58Z). Full record: the [main note](../../Change%20Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md#prod-promotion-record-forge-3-december-2026-utc). Rollback: `deploy-runtime.py rollback --commit 2a76db66f023a811b40c5535e279a59eec15d743`.

## Open questions
None.

## Remaining work
The first real app answer and watch file observed in PROD.
