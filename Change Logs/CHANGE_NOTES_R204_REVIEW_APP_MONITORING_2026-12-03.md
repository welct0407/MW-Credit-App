# Change notes — Review app monitoring in Grafana (R204), 3 December 2026

## Purpose
The owner approved on 3 December 2026 ("go ahead and push to prod") parts A and B of the proposal to monitor the Review app: how fast app answers are picked up, whether the projection is current, and how the 5 s watcher behaves. Part C changes nothing in Now and Cost; part D was skipped. Design: Archie, contract section 9 (summarized below).

Team: Archie (design), Byte (implementation), Chase and Echo (reviewing), Forge (promotion: collector file and Grafana apply), Dewey (records). Models and effort: as R202 and R203 (Archie Fable 5.2 high, Byte Fable 5.2 medium, others default).

## Changes
Status: deployed to PROD on 3 December 2026 (agent, collector file and Grafana; code commit `ee11c31a`, diff against `8d4c2ca8`, package `main` `fc548bbf`); see the promotion record. No migration, no PWA change, no Cloud Run change.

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
| Chase | Independent verification | Reviewed; three low or medium-low alert-safety findings, all fixed with tests; recheck on `ee11c31a` done, all three fixes confirmed (a push transport failing every cycle still pages `mw-review-app-projection-stale`, reproduced: health Down, push age 700 s); not checked before promotion, now checked at promotion: the collector SQL against the real agent database (the run at 21:08:22Z exited 0 including both new queries), the rules against live data (both Normal, evaluating 0) and the Terraform plan (0 add, 6 change, 0 destroy, re-plan clean); still not verified: the rendering of the Review watch lane in a browser | |
| Echo | Review of row 36 against the layout model | Reviewed; no Must, six Should and four Could, all applied | |
| CI | `Development checks` on PR #427 (Agent tests and the monitoring tests included in the pull request run) | Green on head `cf5ee33d`; merged as `fc548bbf` | `cf5ee33d` |
| Dewey | `npm run check:docs`, dictionary `validate`; `node scripts/promotion/component-versions.mjs render --write` then `--check` | 0 failures, 0 warnings; validate clean; render --check ok (R204) | closure working tree on `fc548bbf` |

## Not run
- A real app answer in PROD moving Answers 24 h and Pickup time (no item was open at the promotion), the watch file `state/review-app-watch.json` (it appears after the first watcher pull with an open item), and the Review watch lane in a browser.
- DEV: the integration agent has no DEV instance; the dashboards and rules are PROD-only (one Grafana stack).

## Recovery
Git baseline R203 `2a76db66` (tag `R203`). Exact steps are in the promotion record below. Agent: `deploy-runtime.py rollback` to the previous commit; collector: the previous `/opt/mw-resource-monitoring/debian-health.py`; Grafana: pause the two rules and re-apply the previous dashboards. No SQL, service or Hosting rollback.

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Yes go ahead and push to prod" (R204: the integration agent, the host collector and Grafana). Not covered and not done: a forced notification, an answer to an item, any SQL, image, Hosting or Terraform change beyond the two Grafana rules.

Package `main` `fc548bbf` (merge of PR #427). Targets: project `clever-oasis-508610-n7`, VM `vm-mw-credit-agent` (`8223265527494214160`), `mw_agent` schema 15, Grafana stack 1839781 folder `f9w88d`; Grafana baseline plan from `8d4c2ca8`: no changes.

| Step | Result |
| --- | --- |
| Agent | Checkout `fc548bbf`; dry run changed `cli`, `review_app`, `review_cycle`, units unchanged; catalogue 49 to 50, 19 services, switches kept; freeze `--release R204` 21:03:49Z (`runtime-20261203T210351255685Z`, metadata `92933e91…`); activate 21:04:47Z to 21:05:02Z; `/ready` R204; `state/review-app-status.json` written 21:05:58Z (counts only); `review-app-watch.json` appears after the first watcher pull (no open item yet). One Instagram HTTP 500 on the first conversation poll after activation (21:05:40Z); every later poll succeeded; the same error occurred three times earlier that evening, before R204, and nothing was retried |
| Collector | Backup `debian-health.before-R204-20261203.py` (`4ec7368a…`); new `0b00135fc6c55adcb500adbc845be0e35ffbc953edc09c3f291428fe06692df7` 21:07:08Z; run 21:08:22Z exit 0 including the first run of both new SQL queries; 11 `worker_timing{review_app}` fields and health `review_app` 1, `review_app_watch` 1 published |
| Grafana | `manage.py --secret-version 1`, plan `9eed8a02ed64552dc4f4afca26b6d67c4ff45b3a3bba2c38fdba90bff87560be` (0 add / 6 change / 0 destroy: `mw-agent` panels 36 to 41 and the Review watch lane, four dashboards tag only, two rules added); applied 21:10:09Z to 21:10:25Z; re-plan clean; five dashboards `release:R204`; both rules live, not paused (as `mw-group-chat-backlog`), Normal, evaluating 0 on live data; tiles 37 to 41 return data. No test page fired |
| Not verified | The Review watch lane's rendering in a browser, a real app answer moving Answers 24 h and Pickup time, and the watch file (all need an open item or a browser) |

Rollback: `deploy-runtime.py rollback --commit 2a76db66f023a811b40c5535e279a59eec15d743`; copy the collector backup back; apply a plan from `8d4c2ca8` or pause the two rules. Evidence in the operator-private bucket under `promotion-packages/r204/`.

## Applied (Dewey, 3 December 2026)
Applied and verified in PROD: the integration agent at catalogue revision 50 (`/ready` R204), the host collector `debian-health.py` and Grafana (five dashboards at `release:R204`, two new Performance 2m rules). No DEV deployment (DEV has no integration agent; the Grafana stack is shared). Services stay on R202, PWA Hosting on R203, schema head 158; no SQL, image, IAM or secret change, no forced notification, no answer to an item. Manual promotion in the R166 shape (no runner kind).

## Tag record (Dewey, 3 December 2026)
Annotated tag `R204` (object `82872e31`) on `main` `fc548bbf0ae9f95e02678a4469c9145ee6ef02c9` (merge of PR #427), created by the Release tag workflow, [run 47204317936](https://github.com/welct0407/MW-Credit-App/actions/runs/47204317936).

## Closure records (Dewey)
- Component versions (`derive --release R204 --commit fc548bbf`; `render --write`, `render --check` ok): see the table in the [Environment inventory](../project/Documents/Environment_Inventory.md#component-versions); changed in R204 are the integration agent (revision 50) and the Grafana dashboards; the PWA frontend stays at R203, the services and database schema at R202.
- Environment inventory: the R204 Updated line, source checkout, deployed commit, catalogue revision 50, host monitor and Grafana rows added; the component block is regenerated.
- Dictionary: no change (no API, schema or access change).
- Released wording: the Release tracker carries the R204 row, R205 is Open and the next unused number is R206; Development changes carries the R204 follow-up row and the R205 row.
- Pruned at closure (the three newest Released are R204, R203 and R202): `Change Logs/CHANGE_NOTES_R201_CHARGE_TILE_LEFT_TAP_2026-12-03.md`, with its inbound links (the Release tracker R201 row, the Environment inventory Updated line and the DEV and PROD Hosting rows, the R201 follow-up row of Development changes, which is removed) repointed to permalinks at `fc548bbf`. The R201 note was the one current note that cited `project/outputs/dictionary-r198-20261202` (carried from the R198 note); the dictionary records still cite its observations file, so that directory is kept and cited here and no evidence directory was removed.

## Open questions
Owner acceptance of the Review app row (nothing else open).

Known limitation and follow-up (not in R204): if the command service refuses every item, or no item can be composed, the status file keeps updating, so the Review app row reads OK while nothing reaches the PWA. By Chase's reading of the code each such cycle exits with code 2, which the existing receipt-cycle health alert pages on; that alert path was not run. Possible later improvement: write pushed and refused counts into the status file and show the row Degraded when everything was refused.

## Remaining work
Owner acceptance; a real app answer to confirm the Answers 24 h and Pickup tiles and the watch file; a browser look at the Review watch lane; optionally the Degraded state for "every item refused".
