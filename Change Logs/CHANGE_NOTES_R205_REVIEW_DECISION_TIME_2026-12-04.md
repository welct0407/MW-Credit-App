# Change notes — true decision time on Review items (R205), 4 December 2026

## Purpose
Owner report of 4 December 2026: every Done item on the PROD Review page read "Yesterday, 3 Dec · 23:51" (the push time, Bangkok). The agent sent the compose time as `closedAt` for every closed review and the put keeps the first stored value (V158), so the value is wrong whenever the service first sees an item already closed: the backfill at switch-on (reviews of the six days before) and any closure during an outage. Owner decision of 4 December 2026: "Go ahead with both fixes, including the data", then "push it to prod when ready". Holds are not affected. Design: Archie, contract section 10.

Team: Archie (design), Byte (implementation), Chase (rehearsal and review), Forge (promotion and the data correction), Dewey (records). Echo has nothing to review (no PWA change).

## Changes
Status: implemented on the branch, not deployed. No migration, no PWA, SQL or Cloud Run change.

- Source fix (Byte): `integration-agent/src/mw_integration_agent/review_app.py` gains `closed_time(run, review, now)`; first match wins: `EXPIRED` the review's `expires_at`; answered on Instagram the reply's `event_timestamp` (ingress messages); pending at the start of the run and closed now the run's time; `SUPERSEDED` the reconsideration or next review that superseded it; otherwise the earliest accepted result notice; else `created_at`; clamped between `created_at` and now, an unreadable source falls through. An open item sends none; holds unchanged; `closedAt` is outside the digest, so no extra pushes. Rules in [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-decision-time-r205-revision-51).
- Catalogue revision 50 to 51, services unchanged ([Service catalogue](../integration-agent/SERVICE_CATALOGUE.md)); `deploy-runtime.py` accepts live 50 to candidate 51. No unit, timer or setting change.
- Data correction (Forge, once in PROD): one guarded UPDATE of `pwa_review_items.closed_at` on the 22 rows (all closed, none a hold, all stored as `2026-12-03 16:51:33Z`, all answered on Instagram: 12 approved, 5 rejected, 5 recheck) to the reply's `event_timestamp` (floored, as the agent's `stamp()`), after target verification and a fresh verified restorable backup (the latest automated backup predates V158). The guard: closed, not a hold, the new time not before `created_at` and more than 2 minutes earlier than the stored one. Only `closed_at` changes; no trigger, decision, post or notification results; a second run changes nothing; the 22-row undo export (id, previous, corrected) stays outside Git. Procedure: [Operations](../integration-agent/docs/OPERATIONS.md#review-decision-time-r205-revision-51).
- Effect: Done re-orders and re-groups by the true day; the 28 November items leave the 7-day Done list from about 5 December and the 30-day delete counts from the true time. R204 monitoring does not read `closed_at`; Resource monitoring is unchanged.
- Records (Dewey): [Service catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md), [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-decision-time-r205-revision-51), [agent Operations](../integration-agent/docs/OPERATIONS.md#review-decision-time-r205-revision-51), [Development changes](../project/Documents/Development_Changes.md), [Release tracker](../project/Documents/Release_Tracker.md) and the [integration agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md). The Review page design documents do not state that `closedAt` is the push time and are unchanged.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `cd integration-agent && python -m unittest discover -s tests -v`; `ruff check --no-cache integration-agent`; `npm run check:docs` | To be filled | |
| Chase | Correction rehearsal on a disposable cluster at the migration head with synthetic items (dry run equals update count; only listed, closed, non-hold rows later by more than 2 minutes change; second run 0; other columns unchanged; no `pwa_notification_events` row; `pwa_review_items_v1` returns the new `closedAt`; a later put leaves the corrected value; reversal restores) and agent check that `partner_notices` are identical with and without the change | To be filled | |
| CI | `Agent tests` (no shared SQL, service or PWA change) | To be filled | |
| Dewey | `npm run check:docs` | To be filled | |

## Not run
- Any PROD action until Forge's promotion; the data correction is a live financial-adjacent write only to a display time, with a backup first.
- A device look at the Done list after the correction.

## Recovery
Git baseline R204 `fc548bbf` (tag `R204`), `main` `0217836d`. Agent: `deploy-runtime.py rollback` to the previous commit (stored corrected values stay; they are the true times). Data: the same statement with the saved previous values from the undo export, after the backup. No SQL migration, service or Hosting rollback.

## Promotion record
To be filled by Forge at promotion (agent package, evidence, times, run ids and the read-only checks).

## Data correction record
To be filled by Forge: target verification, backup id and restore test, dry-run count, update count (expected 22), the commit time, a read-back of three rows, and the location of the private undo export (never in Git).

## Open questions
None.

## Remaining work
Chase's rehearsal and review, CI, Forge's promotion and data correction, then the tag and closure records.
