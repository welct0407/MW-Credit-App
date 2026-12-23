# Change notes — R242 Grafana review, Muse visibility and receipt stage times, 23 December 2026

## Purpose
Owner requests of 23 December 2026: explain and correct what the Grafana review showed (failed notifications, group chat delays, the Codex check, rising network traffic), show the owner's messaging tool Muse on Grafana, and show receipt processing time by stage ("confirm both designs, keep them in R242"; "build R242, push to prod"). Batch state: built and checked; PROD promotion follows from the merged commit.

## Changes
- **Failed notifications:** `receipt_health.assess` no longer counts a held slip answered in the app (`app:` reply), which by design gets no Instagram message. A real undelivered reply still counts.
- **Network traffic:** `review_cycle.notify` lists closed reviews by id and state and reads a full row only for a review it handles. Before, 916 closed reviews (about 12 MB) were read twice per receipt run. What is sent or skipped is unchanged.
- **Codex readiness check removed** from the collector (`debian-health.py`), the Agent page and the Debian component alert. The group chat delay warning is 15 minutes (was 10, the designed longest wait).
- **Muse reports:** `POST /internal/muse/reports` on the command service, with the caller check of the other Muse routes. It accepts one counts-only report per job run and writes numeric gauges to Cloud Monitoring (`custom.googleapis.com/mw_resource_monitoring/muse`). No table, no database access, no borrower data. A refused write is logged with a fixed reason.
- **Permission:** `roles/monitoring.metricWriter` for the PROD command identity (`infrastructure/production/muse-monitoring.tf`). DEV is unchanged.
- **Receipt stage times:** agent migration `V17__receipt_stage_times.sql` adds the read-only function `monitoring.receipt_stage_times_v1()` for the Grafana login. The reading's audit plan now carries the slip's `jobId`, so readings can be matched exactly. No table, column or data change.
- **Grafana:** a Muse tile on Now; on Agent & Receipts three stage panels and a Muse row with seven panels; four Muse alerts (message failed or unconfirmed, acknowledgments stopped, daily amounts incomplete, job missed). Each alert stays silent until Muse has reported that job.
- **Promotion:** kind `R242` (schema 43) accepts exactly this permission and the read, command and chat images, and reads the permission back live.
- **Documents:** the monitoring guide, contract and alert runbook, the agent's operations, receipts and PostgreSQL pages, the read service page, Development changes and the Release tracker.

## Checks
| Command | Result |
| --- | --- |
| `npm run typecheck`; `npx biome lint` on the changed JavaScript | Pass |
| `node --test` on the Muse, Instagram account, promotion and component version tests | 198 pass; the Muse and Instagram account files again after the log reason, 20 pass |
| Agent suite `python3 -m unittest discover -s tests` | 1,449 run, 86 skipped; `test_receipt_qr` could not be imported here (no `zxingcpp`), covered by the pull request run |
| Agent PostgreSQL suites on disposable clusters, V1 to V17 | 97 pass |
| `ruff check --no-cache integration-agent`; `test_debian_health.py` | Pass; 103 pass |
| Grafana builder `--check`, `test_build_dashboards.cjs`, `test_dashboard_queries.py`, `test_receipt_queries.py` | Pass; 109 and 8 tests in the two query files |
| Terraform fmt and validate (Grafana, production); production tests | Pass; 30 pass |
| Independent review of both parts, with alert experiments on the exact report body and read-only PROD timings | No blocking finding; the stage function takes 45 ms for 108 slips |
| Visual review of the new panels in a local Grafana 13.4.1 with invented data, desktop and phone width | Label corrections made |
| `npm run check:docs` | Pass |

## Not run
- A real write to Cloud Monitoring from the new route: Muse sends its first report after the promotion.
- The wide browser suite locally: the pull request's `Development checks` decides.

## Recovery
- PWA services and Hosting: the R241 image and Hosting version (pins in the [Environment inventory](../project/Documents/Environment_Inventory.md)).
- Agent: `deploy-runtime.py rollback` to the R240 package. V17 only adds a function that the former package does not use, so it stays. The verified `mw_agent` backup taken before it is the last resort.
- Collector: the kept copy of the former `debian-health.py`. Grafana: apply the files of tag `R241`.

## Open questions
None.

## Remaining work
- PROD promotion, tag and closure.
- The owner gives Muse the set-up prompt; until then the Muse panels read "No report".
- Slips read before the promotion are matched to readings by time, so the "previous 7 days" bar is approximate until eight days after it.
- A Muse job left in draft or dry-run mode counts as done for the alerts; the jobs timeline shows it as Skipped.
