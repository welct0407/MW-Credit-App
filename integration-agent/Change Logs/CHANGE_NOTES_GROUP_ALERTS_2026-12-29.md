# Change notes — R249 group alerts (agent V18), 29 December 2026

**R249, Released to PROD on 29 December 2026 (UTC)** (PR #532, tag `R249`); the alerts are on. Release instruction: "Release R249 to PROD" (owner, 29 December 2026 UTC).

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
- Real chats before the release: the first days in PROD are that test (no side-by-side days, owner decision).
- Muse's reader and worker: they are not in this repository.
- The path unit on a real host: the wake file is tested, systemd starting the service is not (it is the unit that already serves refresh taps).
- Known, not from this batch: `test_group_chat_summary_first_page_guess_runs_on_postgres` can fail on a second run against the same lab cluster (rows of the first run stay). It passes on a fresh cluster, as CI uses.

## Recovery
`config-only-change.py restore --tag r249-group-alerts` turns the switch off and the old behaviour returns at the next run. V18 can stay unused, or be removed as its header says. Baseline: `14d1910`.

## Open questions
- None. The owner chose no side-by-side days (29 December 2026): once the alerts are on, Muse's group monitor is switched off.

## Remaining work
- Watch the first days: missed, extra and repeated alerts, and the model tokens per day from `effect.usage`.
- Delivery cost in Muse: the first alert used about 440,000 input tokens (200,000 to post, 239,000 to confirm), because each wake carries the whole chat. A separate short chat and a script check are to be proposed to the owner.
- Owner acceptance.

## PROD promotion record (main session, 29 and 30 December 2026 UTC)
Owner instruction: "Release R249 to PROD", then no side-by-side days: once the alerts work, the old monitor goes off. No business SQL, financial write, forced notification or job run.
- Freeze: `main` `4482c4edb35be0d01a7ea1f4ac45fdd581369381` (PR #532, tested head `4806e8f6`, identical tree); baseline R248 `14d6cee0`. CI: Development checks 52568971262, Agent tests 52568971221; e2e by evidence from run 51968129144 and Database migrations from run 52565662563 (identical inputs). Business schema V176 read back at 17:01:17Z.
- Services: Cloud Build `1a1a683b`; saved plan 0 add, 3 change (read, command and chat image), 0 destroy, applied 17:03:08Z to 17:03:44Z; re-plan clean; notify and jobs unchanged.
- Hosting: generic-v1 kind, applied 17:06:38Z to 17:07:25Z. The app itself is unchanged.
- Agent database: backup of `mw_agent` (49,407,591 bytes, sha256 `7c3ad46392eda99ff5d469d0aa580b1aa89c069fbf62434011be8e07fda5b085`), restored and compared in a disposable PostgreSQL 18 cluster (28 tables, 588,848 rows equal); V18 applied 17:10:12Z.
- Agent: freeze 17:09:40Z, install 17:10:16Z, activate 17:10:21Z to 17:10:26Z; catalogue revision 51; ten timers and paths active, no failed unit. Rights read back: the worker may insert but not update or delete, the reader login sees every column but `alert_key` and may not insert.
- Wording: six invented chats with the real model call on the VM, six as expected (27,525 input and 2,974 output tokens, about US$0.17). One small flaw: a word for partner was rendered as "their spouse or Paula".
- Alerts on: 17:23:08Z, after Muse's first good `group_alerts` report. Grafana: saved plan 0 add, 6 change, 0 destroy, applied 17:23:40Z to 17:24:01Z; re-plan clean.
- Muse: its group monitor was switched off at 18:11Z (last report 18:11:35Z), before the first alert, on the owner's word. Its count of messages sent by hand was dropped the same night, because a timer that reads Instagram asked the owner for approval at every read; its own send count now comes only from its records.
- First real alert, 30 December 2026: borrower message 06:18:26Z, seen 06:18:31Z, alert stored 06:18:49Z, posted once and word for word in the owner's chat 48 seconds later (71 seconds in all). The facts in it agree with the chat summary and the loan records. The three borrower messages between the switch-on and this one (three groups) rightly gave no alert: two payment slips and one "yes" to a payment reminder.
- Evidence (private): `promotion-packages/r249p/` in the operator bucket; receipt `promotion-receipts/R249-prod-receipt.json`.

## Tag record
Tag `R249` on `4482c4edb35be0d01a7ea1f4ac45fdd581369381`, created by the Release tag workflow ([run 52574519802](https://github.com/welct0407/MW-Credit-App/actions/runs/52574519802)).

## Closure records
R249 Released, R250 Open, next unused R251. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `4482c4ed`: `Change Logs/CHANGE_NOTES_R246_CHAT_SUMMARY_LATEST_AND_RAPID_TAPS_2026-12-25.md`.
