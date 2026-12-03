# Change notes — Review app monitoring in Grafana (R204), 3 December 2026

## Purpose
The owner approved on 3 December 2026 ("go ahead and push to prod") parts A and B of the proposal to monitor the Review app: how fast app answers are picked up, whether the projection is current, and how the 5 s watcher behaves. Part C changes nothing in Now and Cost; part D was skipped. Design: Archie, contract section 9 (summarized below).

Team: Archie (design), Byte (implementation), Chase and Echo (reviewing), Forge (promotion: collector file and Grafana apply), Dewey (records). Models and effort: as R202 and R203 (Archie Fable 5.2 high, Byte Fable 5.2 medium, others default).

## Changes
Status: implemented on the branch (code commit `ee11c31a`, diff against `8d4c2ca8`), not deployed. No migration, no PWA change, no Cloud Run change.

- Agent (Byte): `integration-agent/src/mw_integration_agent/review_app.py`, `review_cycle.py`, `cli.py`: a `review_app` effect block (`accepted`, `refused`, `pickups`) in the receipt cycle's job record; `state/review-app-status.json` (after every projection pass that runs to its end) and `state/review-app-watch.json` (after each watcher pull, checks and wakes per hour, 25 buckets). Counts and seconds only; a write failure never fails the cycle or the watcher. Catalogue revision 49 to 50, services unchanged (`service-catalogue.json`, `SERVICE_CATALOGUE.md`); `deploy-runtime.py` accepts live 49 to candidate 50.
- Collector (Byte): `project/scripts/monitoring/debian-health.py` exports `worker_timing{component=review_app}` (eleven fields) and health states `review_app` and `review_app_watch`; a missing file reads Unknown and never pages. Neither health component is in `debian-alert.jq`.
- Dashboards (Byte): `project/scripts/monitoring/dashboards/agent.cjs` and `lib.cjs`: `mw-agent` row 36 "Review app · answers from the Review page" (tiles 37 to 41) and a "Review watch" lane in the workers timeline; `DASHBOARD_RELEASE` `R204`; all five dashboards under `infrastructure/grafana/dashboards/` regenerated.
- Review deltas (Byte, after review): with answers off, `waiting` and `oldest_wait_seconds` export Paused (-1), so the answer-waiting alert cannot page for an answer stranded by switching answers off; both are exported only when the status file is readable (Unknown never pages); the status file is skipped only when the pull or push transport failed, so one bad item no longer pages projection stale. Display names: row "Review app · answers from the Review page", tile 37 "Review app · last update", tile 38 "Review app · not applied yet" (shorter so it fits at 1440 px), tile 39 order Accepted in app, Refused in app, On Instagram (all neutral), tile 40 orange from 60 s. With answers off the collector exports `oldest_wait_seconds` -1 and `waiting` 0; the status file is written after every projection pass that runs to its end, and only a failed pull or push transport skips it. Final code commit `ee11c31a`. Wire metric names and the two rules are unchanged.
- Alerts (Byte): `infrastructure/grafana/owned-services.tf.json`: `mw-review-app-answer-waiting` (oldest wait above 180 s for 2 minutes) and `mw-review-app-projection-stale` (last push age above 600 s for 4 minutes), severity page, contact point MW Performance IRM. Exact thresholds and field meanings live in one place, the [operating reference](../project/Documents/Resource_Monitoring.md#review-app-r204); Chase's or Echo's changes to names or thresholds are recorded there.
- Records (Dewey): [Service catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md), [agent Operations](../integration-agent/docs/OPERATIONS.md#review-app-monitoring-r204-revision-50) (including what each alert means and what to check first), [Partner review](../integration-agent/docs/PARTNER_REVIEW.md), [Resource monitoring](../project/Documents/Resource_Monitoring.md#review-app-r204), the [Dashboard guide](../project/Documents/Resource_Monitoring_Dashboard_Guide.md), the [monitoring README](../project/scripts/monitoring/README.md), [Development changes](../project/Documents/Development_Changes.md) and the [Release tracker](../project/Documents/Release_Tracker.md). The [integration agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R204_REVIEW_APP_MONITORING_2026-12-03.md) covers the agent part.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Agent suite, `python3 -B project/scripts/monitoring/test_debian_health.py`, `npm run test:monitoring`, `ruff check`, `npm run check:docs` | Agent suite 1247 run, 84 skipped, one known `zxingcpp` import error (environment, not this change), ruff clean; after the fix round `test_debian_health.py` 103 pass, agent review tests 257 pass, `npm run test:monitoring` exit 0, `npm run check` and lint exit 0 | `ee11c31a` |
| Chase | Independent verification | Reviewed; three low or medium-low alert-safety findings, all fixed with tests; recheck on `ee11c31a` done, all three fixes confirmed (a push transport failing every cycle still pages `mw-review-app-projection-stale`, reproduced: health Down, push age 700 s); not checked (covered at promotion): the collector SQL against a real agent database, the rules against live GCP responses, the rendering in Grafana, the Terraform plan | |
| Echo | Review of row 36 against the layout model | Reviewed; no Must, six Should and four Could, all applied | |
| CI | `Development checks`, `Agent tests` | Pending the pull request run | |
| Dewey | `npm run check:docs`, dictionary `validate` | 0 failures, 0 warnings; validate clean | working tree on `ee11c31a` |

## Not run
- Any DEV or PROD action until Forge's promotion.
- After the apply, one real app answer in PROD should move Answers 24 h and Pickup within about 4 minutes (not automated).

## Recovery
Git baseline R203 `2a76db66` (tag `R203`). Agent: `deploy-runtime.py rollback` to the previous commit; collector: the previous `/opt/mw-resource-monitoring/debian-health.py`; Grafana: pause the two rules and re-apply the previous dashboards. No SQL, service or Hosting rollback.

## Promotion record
To be filled by Forge at promotion (agent package, collector file, Grafana apply, in that order; evidence, times, run ids and the read-only checks).

## Open questions
None.

Known limitation and follow-up (not in R204): if the command service refuses every item, or no item can be composed, the status file keeps updating, so the Review app row reads OK while nothing reaches the PWA. By Chase's reading of the code each such cycle exits with code 2, which the existing receipt-cycle health alert pages on; that alert path was not run. Possible later improvement: write pushed and refused counts into the status file and show the row Degraded when everything was refused.

## Remaining work
Chase and Echo reviews, CI, Forge's promotion, the tag and closure records.
