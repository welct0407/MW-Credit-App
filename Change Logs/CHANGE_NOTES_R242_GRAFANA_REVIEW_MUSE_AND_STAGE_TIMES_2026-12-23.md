# Change notes — R242 Grafana review, Muse visibility and receipt stage times, 23 December 2026

## Purpose
Owner requests of 23 December 2026: explain and correct what the Grafana review showed (failed notifications, group chat delays, the Codex check, rising network traffic), show the owner's messaging tool Muse on Grafana, and show receipt processing time by stage ("confirm both designs, keep them in R242"; "build R242, push to prod"). Batch state: Released to PROD on 23 December 2026 (PR #512, tag `R242`).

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
| Agent suite `python3 -m unittest discover -s tests` | 1,449 run, 86 skipped; `test_receipt_qr` could not be imported here (no `zxingcpp`), covered by agent tests run 51379667604 |
| Agent PostgreSQL suites on disposable clusters, V1 to V17 | 97 pass |
| `ruff check --no-cache integration-agent`; `test_debian_health.py` | Pass; 103 pass |
| Grafana builder `--check`, `test_build_dashboards.cjs`, `test_dashboard_queries.py`, `test_receipt_queries.py` | Pass; 109 and 8 tests in the two query files |
| Terraform fmt and validate (Grafana, production); production tests | Pass; 30 pass |
| Independent review of both parts, with alert experiments on the exact report body and read-only PROD timings | No blocking finding; the stage function takes 45 ms for 108 slips |
| Visual review of the new panels in a local Grafana 13.4.1 with invented data, desktop and phone width | Label corrections made |
| `npm run check:docs` | Pass |
| Pull request runs on `ce864de3`: `Development checks` 51379667673, agent tests 51379667604, Database migrations 51379488375 | Pass; e2e by evidence from run 51357277296 (identical inputs) |

## Not run
- A real write to Cloud Monitoring from the new route: Muse sends its first report after the promotion.
- DEV deployment: DEV has no agent and its Muse routes are off.

## Recovery
- PWA services and Hosting: the R241 image and Hosting version (pins in the [Environment inventory](../project/Documents/Environment_Inventory.md)).
- Agent: `deploy-runtime.py rollback` to the R240 package. V17 only adds a function that the former package does not use, so it stays. The verified `mw_agent` backup taken before it is the last resort.
- Collector: the kept copy of the former `debian-health.py`. Grafana: apply the files of tag `R241`.

## Open questions
None.

## Remaining work
- The owner gives Muse the set-up prompt; until then the Muse panels read "No report" and the four Muse alerts stay silent.
- Slips read before the promotion are matched to readings by time, so the "7 days" bar is approximate until 31 December 2026.
- A Muse job left in draft or dry-run mode counts as done for the alerts; the jobs timeline shows it as Skipped.
- Owner acceptance.

## PROD promotion record (main session, 23 December 2026 UTC)
Owner instruction: "build R242, push to prod". No business SQL, financial write, forced notification or job run.
- Freeze: `main` `7e936e6acff539f6017f7a28f0268996c3760b45` (PR #512, tested head `ce864de3`, identical tree), 16:24:40Z; baseline R241 `beea073f` (services, Hosting), R240 `47fd47fa` (agent), R233 (Grafana), R204 (collector). Schema 173 read back at 16:25:33Z.
- Agent database: `mw_agent` backup with restore proof (28 tables, 429,194 rows), stored privately; V17 applied 16:28:10Z (sha256 `72d4fa47…`); owner `mw_agent_owner`, `EXECUTE` for `mw_agent_dashboard` only.
- Agent: freeze 16:28:55Z (rollback runtime `runtime-20261223T162855178905Z`), installed 16:29:22Z, activated by 16:29:31Z; no unit change. The first `install` refused because the operator file held the read-only login, which cannot act as `mw_agent_owner`; nothing was installed and it passed with the operator account. Workers were paused for 36 s. The operator file was removed.
- Monitoring metric: the empty definition of `custom.googleapis.com/mw_resource_monitoring/muse` was created by hand at 16:30Z. Without it Monitoring answers 404 and the Muse panels show an error instead of "No report"; the first report would have created the same definition.
- Grafana: saved plan 0 add, 6 change, 0 destroy (sha256 `bbceb95e…`), applied 16:30:52Z to 16:31:22Z, re-plan clean. The collector was replaced by hand at 16:31:26Z, after Grafana, so the removed Codex check could not raise an alert.
- Services: Cloud Build `4b897836`; saved plan 1 add (metric write permission), 3 change (read, command, chat image), 0 destroy, applied 16:31:47Z to 16:32:21Z; re-plan clean.
- Hosting: R242 runner kind, `--check` passed before and after the services, applied by 16:33:54Z; the runner read the permission back live.
- Verification: `/health` R242 on the three services; both origins serve R242 with `sw.js` no-store; the reports route answers 401 without a token; no ERROR log; no failed unit; receipt cycle, conversation poll and collector ran clean. Failed notifications went from 10 to 0 and the VM's received traffic from about 1,070 KB/s to 96 KB/s (first five-minute reading). The queries of all new panels answer in live Grafana: stage panels with real slips (today 2m 38s, 7 days 6m 38s), Muse panels empty; the four Muse alerts and the Debian alert are inactive and healthy.
- Not verified: a real Muse report, and the pages in a signed-in browser.
- Evidence (private): `promotion-packages/r242p/` in the operator bucket; receipt `promotion-receipts/R242-prod-receipt.json`.

## Tag record
Tag `R242` on `7e936e6acff539f6017f7a28f0268996c3760b45`, created by the Release tag workflow ([run 51383520544](https://github.com/welct0407/MW-Credit-App/actions/runs/51383520544)).

## Closure records
R242 Released, R243 Open, next unused R244. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `7e936e6a`: `integration-agent/Change Logs/CHANGE_NOTES_R239_SLIP_TO_ACK_SPEED_2026-12-23.md`.
