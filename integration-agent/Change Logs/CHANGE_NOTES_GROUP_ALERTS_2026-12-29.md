# Change notes — R249 group alerts (agent V18), 29 December 2026

**R249, not released yet.** Built and tested on branch `claude/group-alerts`. Nothing is applied to DEV or PROD, and the switch is off. Release instruction: "Release R249 to PROD" (owner, 29 December 2026 UTC).

## Purpose
Two AIs read the same Instagram groups: the agent's group chat summary and Muse's group monitor, which reads every group again every 15 minutes only to decide whether the owner needs to know something. The agent now decides this in the Claude call it already makes and stores a short alert; Muse only delivers it. Owner approval of 29 December 2026: design, code, tests, one small new table, documents, and push to this branch.

## Changes
- `integration-agent/src/mw_integration_agent/group_alerts.py` (new): settings, which messages are new, the alert rules for Claude, checks, storing, 14-day clean-up and token counts.
- Wording (owner's style, given later the same day): `**Name** — HH:MM Bangkok: one to three sentences. Awareness only.` (or `Decision needed: …`, `Action needed: …`). The code writes the name, the time and the ending; the model writes the sentences, links them to earlier context and says what is missing. The app's summary card is unchanged.
- After review (same day): with alerts on, a failed group is retried after 1, 2 and 5 minutes before the old back-off, except after a rate-limit reply, and new messages do not restart that; the per-group minute is stored before the call; the partner's name from the master replaces "the partner"; each message is judged once (`group-alert-checks.json` in the state directory, digests only).
- `scripts/try-group-alerts.py` (new): six invented chats through the real request code, for judging the wording with or without a real call.
- `group_chat_summary.py`: with the switch on, a group is due at once and at most once per 60 seconds; the call also answers the alert question; the alert is stored before the summary is posted; groups without a summary are read for alerts only. With the switch off every path is the old one.
- `conversation_poll.py`: marks the groups without a summary, and wakes the summary when a group is due through the existing `group-chat-refresh-wake` file. Receipt handling is unchanged.
- `database/migrations/V18__group_chat_alerts.sql` (new): table `runtime.group_chat_alerts`, its grants and the purge function. Changed once on this branch before any use (one complete `alert` text of at most 1,000 characters, no `need_text` column); it was never applied to a shared database. `state.py` and `state_migration.py` know the table.
- `config.example.json`, `cli.py`: `group_chat_alerts_enabled` false, `group_chat_alerts_cutoff` null, `group_chat_alerts_interval_seconds` 60; `check` shows the switch. No service, unit or catalogue revision change.
- `services/muse/report.mjs`: accepts the report job `group_alerts`.
- `project/scripts/monitoring/muse-job-alert.jq` and its copy in `infrastructure/grafana/owned-services.tf.json`: watch `group_alerts` (15 minutes) instead of Muse's `group_monitor`; the Agent & Receipts jobs lane changes the same way (`DASHBOARD_RELEASE` R249, all five dashboards regenerated).
- Tests: `test_group_alerts.py` (new), additions in `test_postgres_state.py`, `test_state_migration_postgres.py`, `test_audit_retention_postgres.py`, `test_dashboard_queries.py`, `muse-report.test.mjs`.
- Documents: conversation poll (rules and reader contract), operations, PostgreSQL operations, service catalogue, agent README, resource monitoring, alert troubleshooting, monitoring scripts, development changes.

## Checks
| Command | Result |
| --- | --- |
| Agent unit suites, all 65 modules without a database, in four parallel parts (from `integration-agent/`) | 1,428 OK, 2 skipped (`test_group_alerts`: 62) |
| Lab suites on a fresh `tests/lab/setup.sh` cluster with V18 (`test_postgres_state`, notice, operator, receipt audit, statement snapshot) | 69 OK, including poll to stored alert to reader on PostgreSQL |
| `test_state_migration_postgres` and `test_audit_retention_postgres` on two empty PostgreSQL 18 clusters | 20 OK and 10 OK: V1 to V18, grants, checks, purge and the documented reader query |
| `npm test`, `npm run test:monitoring` at `778e838f` (their inputs have not changed since) | 1,758 of 1,759 pass, 1 skipped; pass |
| Wording check: separate Claude agents answered the real prompt for invented Thai chats, formatted by the real code | Ten chats: 7 alerts in the owner's style, 3 correctly silent. The six of `try-group-alerts.py`: 5 alerts, the repeat silent. Not the configured model call, effort or real chats |
| Real model calls (owner go-ahead; PROD model and effort, on the VM from a temporary folder, invented chats only, no live state) at `01332cb8` | 28 calls on 15 chats: 24 of 24 judged steps as expected; median 3.6 s, longest 6.0 s; 122,520 input and 11,223 output tokens (US$0.72) |
| `ruff check --no-cache integration-agent`; `npm run check:docs`; `terraform fmt -check` on `infrastructure/grafana` | Clean |

## Not run
- Real chats: the side-by-side days are that test.
- Muse's reader and worker: they are not in this repository.
- `terraform plan` for the Grafana rule, and CI: no pull request was opened.
- The path unit on a real host: the wake file is tested, systemd starting the service is not (it is the unit that already serves refresh taps).
- Known, not from this batch: `test_group_chat_summary_first_page_guess_runs_on_postgres` can fail on a second run against the same lab cluster (rows of the first run stay). It passes on a fresh cluster, as CI uses.

## Recovery
Before release: drop the branch. After release: `config-only-change.py restore` turns the switch off and the old behaviour returns at the next run. V18 can stay unused, or be removed as its header says. Baseline: `14d1910`.

## Open questions
- None. The owner chose no side-by-side days (29 December 2026): once the alerts are on, Muse's group monitor is switched off.

## Remaining work
1. Merge the branch after review.
2. Verified `mw_agent` backup, then apply agent V18.
3. Deploy the command service (accepts the job `group_alerts`).
4. Deploy the agent package with the switch off.
5. Set up Muse's reader; check that its first report arrives.
6. Turn the switch on with the cutoff set to that moment; check the first alert from message to the owner's chat.
7. Apply the Grafana change (rule and jobs lane), then the owner stops Muse's group monitor.
8. Watch the first days: missed, extra and repeated alerts, and tokens per day from `effect.usage`.
