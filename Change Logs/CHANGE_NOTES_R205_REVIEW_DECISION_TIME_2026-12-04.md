# Change notes — true decision time on Review items (R205), 4 December 2026

## Purpose
Owner report of 4 December 2026: every Done item on the PROD Review page read "Yesterday, 3 Dec · 23:51" (the push time, Bangkok). The agent sent the compose time as `closedAt` for every closed review and the put keeps the first stored value (V158), so the value is wrong whenever the service first sees an item already closed: the backfill at switch-on (reviews of the six days before) and any closure during an outage. Owner decision of 4 December 2026: "Go ahead with both fixes, including the data", then "push it to prod when ready". Holds are not affected. Design: Archie, contract section 10.

Team: Archie (design), Byte (implementation), Chase (rehearsal and review), Forge (promotion and the data correction), Dewey (records). Echo has nothing to review (no PWA change).

## Changes
Status: deployed to PROD on 4 December 2026 (agent and the data correction; package `main` `6f6bea99`); see the promotion and data correction records. No migration, no PWA, SQL or Cloud Run change.

- Source fix (Byte): `integration-agent/src/mw_integration_agent/review_app.py` gains `closed_time(run, review, now)`; first match wins: `EXPIRED` the review's `expires_at`; answered on Instagram the reply's `event_timestamp` (ingress messages); pending at the start of the run and closed now the run's time; `SUPERSEDED` the reconsideration or next review that superseded it; otherwise the earliest accepted result notice; else `created_at`; clamped between `created_at` and now, an unreadable source falls through. An open item sends none; holds unchanged; `closedAt` is outside the digest, so no extra pushes. Rules in [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-decision-time-r205-revision-51).
- Catalogue revision 50 to 51, services unchanged ([Service catalogue](../integration-agent/SERVICE_CATALOGUE.md)); `deploy-runtime.py` accepts live 50 to candidate 51. No unit, timer or setting change.
- Data correction (Forge, once in PROD): one guarded UPDATE of `pwa_review_items.closed_at` on the 22 rows (all closed, none a hold, all stored as `2026-12-03 16:51:33Z`, all answered on Instagram: 12 approved, 5 rejected, 5 recheck) to the reply's `event_timestamp` (floored, as the agent's `stamp()`), after target verification and a fresh verified restorable backup (the latest automated backup predates V158). The guard: closed, not a hold, the new time not before `created_at` and more than 2 minutes earlier than the stored one. Only `closed_at` changes; no trigger, decision, post or notification results; a second run changes nothing; the 22-row undo export (id, previous, corrected) stays outside Git. Procedure: [Operations](../integration-agent/docs/OPERATIONS.md#review-decision-time-r205-revision-51).
- Effect: Done re-orders and re-groups by the true day; the 28 November items leave the 7-day Done list from about 5 December and the 30-day delete counts from the true time. R204 monitoring does not read `closed_at`; Resource monitoring is unchanged.
- Records (Dewey): [Service catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md), [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-decision-time-r205-revision-51), [agent Operations](../integration-agent/docs/OPERATIONS.md#review-decision-time-r205-revision-51), [Development changes](../project/Documents/Development_Changes.md), [Release tracker](../project/Documents/Release_Tracker.md) and the [integration agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R205_REVIEW_DECISION_TIME_2026-12-04.md). The Review page design documents do not state that `closedAt` is the push time and are unchanged.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `cd integration-agent && python -m unittest discover -s tests -v`; `ruff check --no-cache integration-agent` | `test_review_app.py` 58 OK, `test_deploy_runtime.py` 52 OK, ruff clean; full agent suite 1258 run, 84 skipped, errors only `zxingcpp` (environment) and the chat relay test race | `1a05f778` |
| Chase | Correction rehearsal on a disposable cluster at the migration head with synthetic items; agent check that `partner_notices` are identical with and without the change | No blocking finding; two low findings fixed with tests (a superseded next review is found and capped; the reply lookup is tried once per run); the correction was rehearsed on a disposable cluster | `1a05f778` |
| Echo | Review of the PWA | Not applicable (no PWA change) | |
| CI | `Agent tests` and the pull request checks on PR #429 | Green on head `1a05f778`; the one Agent tests error was the known chat relay test race and passed on its single re-run (a separate fix is proposed outside R205); merged as `6f6bea99` | `1a05f778` |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --write` then `--check` | 0 failures, 0 warnings; render --check ok (R205) | closure working tree on `6f6bea99` |

## Not run
- A device look at the corrected Done list in PROD (the reviewer read returned the corrected `closedAt`, 28 Nov 04:21:05Z to 3 Dec 14:40:24Z; no device check).
- DEV: the integration agent has no DEV instance, and DEV holds no such rows to correct.

## Recovery
Git baseline R204 `fc548bbf` (tag `R204`), `main` `0217836d`. Exact steps are in the records below. Agent: `deploy-runtime.py rollback` to the previous commit (stored corrected values stay; they are the true times). Data: the same statement with the saved previous values from the undo export, after the backup. No SQL migration, service or Hosting rollback.

## PROD promotion record (Forge, 4 December 2026 UTC)
Authority: the owner, 4 December 2026: "Go ahead with both fixes, including the data" and "push it to prod when ready". Package `main` `6f6bea99` (merge of PR #429). Targets: project `clever-oasis-508610-n7`, VM `vm-mw-credit-agent`, `mw_agent` schema 15.

| Step | Result |
| --- | --- |
| Agent | Dry run: `review_app.py` changed, units unchanged; catalogue 50 to 51, services and switches unchanged. Freeze `--release R205` 06:36:27Z (`runtime-20261204T063628110587Z`, metadata `baf0d5ca…`); activate 06:36:49Z to 06:37:06Z (probe `06a40bb6-…`); `/ready` R205; receipt cycles and the watcher clean, 0 failed units and warnings |

Rollback: `deploy-runtime.py rollback --commit fc548bbf0ae9f95e02678a4469c9145ee6ef02c9`. Evidence in the operator-private bucket under `promotion-packages/r205/`.

## Data correction record (Forge, 4 December 2026 UTC)
Target `loan_manager_prod` on `mw-credit-pg-20261017` (schema 158). Not covered and not done: any other column, a decision, a post or a notification.

| Step | Result |
| --- | --- |
| Backup | `prod-promotion-25e1db59fff7492496b6bbb9d5e78ece` at V158 (06:28:20Z to 06:31:02Z, dump `f9c01d40…3e90`, 44 tables, test restore and fingerprints passed); no write to the table after it |
| List | 22 ids, each Instagram reply's `event_timestamp` floored to the second (read-only from `mw_agent`), all inside [`created_at`, 2026-12-03 16:51:33Z) |
| Statement | Read-only dry run 22. Chase's statement plus a listed-count guard (sha256 `5f218281…5bce`) as `postgres`, one transaction, 06:37:54Z to 06:37:58Z: listed 22, dry run 22, updated 22, committed |
| Checks | 0 mismatches; all other columns unchanged; no new `pwa_notification_events`; the reviewer read returns the corrected `closedAt` (28 Nov 04:21:05Z to 3 Dec 14:40:24Z); the next two R205 cycles left all 22 unchanged; all 22 inside the 7-day Done window on 4 December (the 28 November items leave from about 04:21Z on 5 December) |

Undo: the private CSV (`promotion-packages/r205/r205-undo.csv`); restore `previous` in one transaction as `postgres`.

## Applied (Dewey, 4 December 2026)
Applied and verified in PROD: the integration agent at catalogue revision 51 (`/ready` R205) and the one-off correction of `pwa_review_items.closed_at` on 22 rows. No DEV deployment (DEV has no integration agent). Services stay on R202, PWA Hosting on R203, Grafana on R204, schema head 158; no SQL migration, image, Terraform, IAM or secret change, no forced notification, no decision.

## Tag record (Dewey, 4 December 2026)
Annotated tag `R205` (object `d6f31c3f`) on `main` `6f6bea99174ae98c542a00fc22380a39c7a991a7` (merge of PR #429), created by the Release tag workflow, [run 47283730169](https://github.com/welct0407/MW-Credit-App/actions/runs/47283730169).

## Closure records (Dewey)
- Component versions (`derive --release R205 --commit 6f6bea99`; `render --write`, `render --check` ok): see the table in the [Environment inventory](../project/Documents/Environment_Inventory.md#component-versions); changed in R205 is the integration agent (revision 51); the PWA frontend stays at R203, Grafana dashboards at R204, the services and database schema at R202.
- Environment inventory: the R205 Updated line, source checkout, deployed commit, catalogue revision 51 and a PROD data row are added; the component block is regenerated.
- Dictionary: no change (no API, schema or access change).
- Released wording: the Release tracker carries the R205 row, R206 is Open and the next unused number is R207; Development changes carries the R205 follow-up row and the R206 row.
- Pruned at closure (the three newest Released are R205, R204 and R203): `Change Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md` and `integration-agent/Change Logs/CHANGE_NOTES_R202_REVIEW_APP_2026-12-03.md`, with their inbound links (the Release tracker R202 row, the Environment inventory, the R202 follow-up row of Development changes, the Review page design pages, `database/README.md` and the agent README) repointed to permalinks at `6f6bea99`; the R202 follow-up row is kept because its open items are still carried.

## Open questions
Owner acceptance of the corrected Done list. The chat relay test race (one Agent tests error, passed on re-run) is proposed as a separate fix outside R205.

## Remaining work
Owner acceptance; a device look at the corrected Done list.
