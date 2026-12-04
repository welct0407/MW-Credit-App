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
| Agent suite and `ruff check` (Byte) | To be filled |

## Not run
Any deployment or live run: not yet.

## Recovery
`deploy-runtime.py rollback` to the previous commit; stored corrected times stay.

## Promotion record
To be filled by Forge at promotion; see the main note.

## Data correction record
To be filled by Forge; see the main note.

## Open questions
None.

## Remaining work
Promotion and the data correction by Forge.
