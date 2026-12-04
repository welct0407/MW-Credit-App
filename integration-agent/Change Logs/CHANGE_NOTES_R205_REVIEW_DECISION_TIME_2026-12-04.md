# Change notes — integration agent Review decision time (R205), 4 December 2026

## Purpose
The agent sends the true decision time as `closedAt` for closed Review items instead of the push time. The main note is the [R205 change note](../../Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md).

## Changes
- `review_app.py`: `closed_time(run, review, now)` picks the time per outcome (expired, Instagram reply, run time, supersession, result notice, `created_at`), clamped between `created_at` and now; holds and open items unchanged; no digest change.
- Catalogue revision 50 to 51, services unchanged; `deploy-runtime.py` accepts live 50 to candidate 51; no unit, timer, setting or migration change.
- Docs: `README.md`, `SERVICE_CATALOGUE.md`, `docs/PARTNER_REVIEW.md` (decision time rules), `docs/OPERATIONS.md` (install order and the data correction).

## Checks
| Command | Result |
| --- | --- |
| Agent suite and `ruff check` (Byte, `1a05f778`; merged as `6f6bea99`) | `test_review_app.py` 58 OK, `test_deploy_runtime.py` 52 OK, ruff clean; full suite 1258 run, 84 skipped, errors only `zxingcpp` (environment) and the chat relay test race (passed on re-run) |

## Not run
A device look at the corrected Done list. Deployed to PROD on 4 December 2026 (catalogue 51); see the [PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md#prod-promotion-record-forge-4-december-2026-utc).

## Recovery
`deploy-runtime.py rollback` to the previous commit; stored corrected times stay.

## PROD promotion record
Agent activated 06:36:49Z to 06:37:06Z from `6f6bea99` (freeze `runtime-20261204T063628110587Z`; `/ready` R205; catalogue 50 to 51, services and switches unchanged). Full record: the [main note](../../Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md#prod-promotion-record-forge-4-december-2026-utc). Rollback: `deploy-runtime.py rollback --commit fc548bbf0ae9f95e02678a4469c9145ee6ef02c9`.

## Data correction record
22 `pwa_review_items.closed_at` values corrected in one guarded transaction at 06:37:58Z after a verified backup; see the [main note](../../Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md#data-correction-record-forge-4-december-2026-utc).

## Open questions
None.

## Remaining work
Owner acceptance.
