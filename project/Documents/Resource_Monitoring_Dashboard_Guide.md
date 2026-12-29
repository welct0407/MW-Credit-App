# Resource monitoring dashboard — visual guide

Covers the five dashboards Now, PWA & APIs, Agent & Receipts, Infrastructure and Cost (R089), and the retired three (Performance, Cost, PWA Platform, retired 22 October 2026). [Resource Monitoring](Resource_Monitoring.md) owns setup, access, collection, alert rules and recovery; the [alert troubleshooting runbook](Rules/Grafana_Alert_Troubleshooting_Runbook.md) owns incident response. Definitions live in [`infrastructure/grafana/dashboards/`](../../infrastructure/grafana/dashboards/) and are built by [`project/scripts/monitoring/`](../scripts/monitoring/README.md) (deploy and rebuild steps: see the operating reference). Panel IDs are unique within each dashboard; use dashboard, group and ID together.

- [Now](https://monitor.mw-credit.com/d/mw-now) · [PWA & APIs](https://monitor.mw-credit.com/d/mw-pwa) · [Agent & Receipts](https://monitor.mw-credit.com/d/mw-agent) · [Infrastructure](https://monitor.mw-credit.com/d/mw-infra) · [Cost](https://monitor.mw-credit.com/d/mw-cost)

## Reading the dashboards

- Times are Asia/Bangkok (UTC+7) on the five dashboards; the previous Performance and Cost dashboards still show Singapore (UTC+8). Refresh requests new data; it does not make provider data arrive sooner. Defaults are in the operating reference.
- Large CPU/RAM numbers show the last available sample in the selected range, not an average. Charts show gaps, never invented zeroes.
- Availability lights show health at refresh time, not uptime percentages or history. Most use Debian telemetry (reports older than six minutes are Unknown); the webhook and OpenAI lights do not. Use a range ending now; a historical range can turn a light Unknown. OpenAI always reads current status.
- Percent, count and throughput labels use whole numbers; cores, GB and money keep precision. A red reference line marks a documented capacity or configuration limit, not a warning threshold. Alerts add no chart lines.
- Cost data is delayed and provisional; **no data is not zero spending**.

| Light | State | Meaning |
| --- | --- | --- |
| Green | Healthy | The specific checks pass, limited to what each check tests |
| Orange | Degraded | Partial failure, provider impairment, overdue completion or excessive runtime |
| Red (dark red on the five current dashboards) | Down | A checked path failed or a required timer stopped |
| Blue | Paused | The component's activation flag is disabled (intentional) |
| White | Unknown | Missing or stale telemetry, unavailable check or query error |

If many Debian-backed lights go Unknown together, investigate Debian and its monitoring timer before assuming each service failed.

## Dashboard set (R089)

Five dashboards in folder MW Resource Monitoring, all tagged `mw-credit`, all with a link bar of five explicit links to the others (the time range is not carried between dashboards) and time zone Asia/Bangkok. Now is the home dashboard for the work account (Terraform `grafana_organization_preferences`, `home_dashboard_uid` `mw-now`). Panel IDs restart at 1 in each dashboard; the rows below name dashboard, panel ID and what the panel reads. Group rows are plain headers, not collapsible, except where stated. Every panel has a title.

| Dashboard | UID | Default view | Reads |
| --- | --- | --- | --- |
| [Now](https://monitor.mw-credit.com/d/mw-now) (home) | `mw-now` | Last 3 hours ending now, 1-minute refresh | PROD only: whether everything works, what is firing, headroom |
| [PWA & APIs](https://monitor.mw-credit.com/d/mw-pwa) | `mw-pwa` | Last 24 hours ending 2 minutes ago, 2-minute refresh | Hosting, reader, command, notify, jobs and chat Cloud Run services per environment, the in-app chat's turns, schedulers, push, recognition route |
| [Agent & Receipts](https://monitor.mw-credit.com/d/mw-agent) | `mw-agent` | Last 6 hours ending now, 1-minute refresh | Receipt pipeline, recognizer, group chat summary (R166), workers and timers, connectivity |
| [Infrastructure](https://monitor.mw-credit.com/d/mw-infra) | `mw-infra` | Last 24 hours ending now, 5-minute refresh | Cloud SQL, Cloud Run table (full width), Debian VM, Metabase on Railway (Azure VM-01 row removed 8 November 2026) |
| [Cost](https://monitor.mw-credit.com/d/mw-cost) | `mw-cost` | Month to date, 1-hour refresh | GCP and Railway cost in SGD (Azure removed 8 November 2026); Claude API month against its US$100 limit in USD, outside the total |

Conventions on all five (owner review, `8d77284`; fit pass `9ea0209`): a tile field shows its newest sample from the last 6 minutes (each field is read on its own, so one missing collector run does not blank the tile; a job age still needs its state from the same run); table columns have fixed widths on Infrastructure (Cloud Run scrolls sideways on a phone); timelines get a fixed label width from the longest lane name (PWA 20 lanes 'Notify · 1 min', 'Charges · 00:05', 'Analytics · hourly'), and `layout-model.cjs` checks every panel title (14 px, one line) and lane label at 1440 px (grid about 1024 px) and 390 px, which is why titles are short; the Scan last-run tile (Now 4, Agent 1) carries the newest completion within its 3 h window (`scan-completion.jq`); Now 19 reads the Metabase daily and weekly ages from the newest DAILY and WEEKLY snapshot; text is larger: stat names 16 px, values 32 px, multi-value tiles as name/value rows, gauges 16/22 px, tables medium, text tiles 20 px (Grafana cannot size timeline labels, legends and axes, table font or the alert list; `project/scripts/monitoring/layout-model.cjs` checks the layout at 1440 and 390 px). One-value tiles show the value only (Agent 13, Infrastructure 18, Cost 1, PWA 1). State timelines (Now 1 and 16, PWA 20, Agent 9 and 10) read from the hidden variable `lookback_from` (range start minus 20 minutes, refreshed when the time range changes), so every row starts at the left edge with the last state at or before the range start and nothing is drawn before the start or after now. There is no word for missing data: a row with no point shows an empty gap, and Unknown appears only when the collector itself reports state 4. A state older than the row's freshness limit (360 s collector, 720 s Cloud SQL and webhook, 300 s scheduler) ends at its last point plus the limit and leaves a gap up to now. Scheduled-job rows hold their last state for 2 min (every-minute jobs), 65 min (hourly) and 25 h (daily), through the hidden variables `lookback_hour` (80 min) and `lookback_day` (26 h) on PWA & APIs; for example the daily-charges row is empty until its 17:05Z run. Timeseries are unchanged because Grafana clips them. State timelines show one row per component and print the state word in the bar; Down is dark red (colour-blind safe, with the state word as the second cue); bar gauges are LCD style with the maximum at the documented limit and a red mark only at an alert value; a red or dashed line appears only for a documented limit or an alert value, so request-rate charts have none; panels are at least 6 grid units wide so a phone shows one panel per screen. Grid positions are x/y/w/h.

### Now (`mw-now`)

| ID | Panel | Shows | Notes |
| --- | --- | --- | --- |
| 1 (rows 1-A to 1-J) | PROD services · last 3 h | State timeline, one row each: 1-A Hosting `lm.mw-credit.com`; 1-B Reader API `/health`; 1-C Command API (`/health`; the authenticated `oltp` and `olap` probes were removed in R091); 1-D Notify worker (scheduler attempts from `mw_scheduler_attempts_prod`); 1-E Jobs worker; 1-F Cloud SQL `database/up`; 1-G Receipt recognizer; 1-H Agent receipt cycle; 1-I Metabase; 1-J Chat API `/health` (R093, drawn directly below Command API; the Partner conversation lane was removed in R091) | 0/0/16/11. Collector rows use the six-minute freshness rule; Paused (blue) is intentional |
| 2 | Firing alerts | Grafana alert list, folder MW Resource Monitoring Alerts: firing, pending, error and no data | Shows "No alerts" when quiet; no resolved history |
| 3 | Telemetry freshness | Age of the newest point of `database`, `pwa_hosting_prod`, `metabase_platform` and Cloud SQL CPU | Green under 360 s, grey "stale" otherwise; explains a wave of grey rows |
| 4 | Payments pipeline (each stage coloured by health: Scan by the IG polling state, with the time shown and a grey '—' when stale; Extraction waiting green, orange when the oldest waiting image is over 600 s; holds, unconfirmed postings and notification failures green at 0 and red above 0; reviews waiting or overdue orange when any review is overdue) | Six values: last scan (Bangkok time; the Scan tile reads only the completion-time row, which fixes an intermittent "—"), pending images, unnotified holds, pending reviews, unconfirmed postings, failed notifications | Same rules as the previous Performance panels 101 to 107 |
| 5 | Chat (R093) | In-app chat in PROD over 24 h whatever the picker: turns, failed turns (orange above 0), median turn time (green below 30 s, orange from 30 s, red from 120 s) and Last turn (time since the newest turn, neutral) | Log-based metrics `mw_chat_turns_prod`, `mw_chat_turn_latency_prod`; None = no turn; no alert |
| 6 | Push | Pending, oldest pending, failed and Sent · 24 h (delivered in 24 h) | PROD only (8 columns wide since R093); alert: push delivery backlog |
| 7 | Scheduled jobs | Age of the newest completed run of Notify job · last run, daily charges and recent analytics (jobs have no failed state, V94) | Alert: scheduled job overdue |
| 8 | Cloud SQL capacity | Four LCD bar gauges: CPU (red 85 %), RAM used (85 %), connections (max 200, red 160), disk (red 80 %) | Alerts: Cloud SQL connections, CPU, memory and disk |
| 9 | Hosts and services | Four LCD bar gauges: Debian VM RAM (red 85 %), Metabase RAM (90 %), command instances (max 2, no red), reader p95 over 5 min (max 15 000 ms, no red) | Shows "idle" without requests |
| 18 | Muse (R242; 0, 29, 8, 8) | State of the three jobs that write to borrowers (acknowledgments, new payment check, daily amounts), Acknowledged today, Failed or unconfirmed (both jobs), Waiting for approval | Reads the last 24 h whatever the picker; counts are of the Bangkok day; Failed or unconfirmed orange above 0; "No report" (grey) until Muse reports. Cloud SQL capacity (8) and Hosts and services (9) are 8 columns wide beside it. Alerts: the four Muse rules |
| 16 | Edge · last 3 h | State timeline: webhook (Singapore checker only), tunnel, Tailscale, ingress, database, audit relay | The uptime check keeps three regions; only the Singapore series is read |
| 17 | Provider status | Railway and Google Cloud status; one stat, current status only (OpenAI is no longer on the new dashboards): Railway from the Instatus feed `https://railway.instatus.com/summary.json` (0 Outage for a major outage; 2 Incident open for an active incident or HASISSUES; 3 Maintenance for maintenance in progress or UNDERMAINTENANCE; 1 No incident for UP; otherwise 4 Feed unreadable), and open Google Cloud incidents touching Cloud Run, Cloud SQL, Vertex AI, Cloud Scheduler, Cloud Monitoring or Firebase Hosting in asia-southeast1 or global | Google Cloud: 1 none, 2 open incident, 4 feed unreadable |
| 19 | Backups and recovery points | Six rows: Cloud SQL backup, Debian snapshot, PITR archive, Audit retention, Metabase daily, Metabase weekly: age and state | Alerts: Cloud SQL backup overdue, Debian snapshot overdue |

Not on Now by design: DEV, the bridge, request charts and raw-data tables.

### PWA & APIs (`mw-pwa`)

Variable: `env` (prod or dev, default prod) is hidden; the PROD and DEV links after Cost switch it. The hidden `lookback_from`, `lookback_hour` and `lookback_day` feed the timeline rows. There is no service dropdown. The previous PWA Platform copies are replaced by `env`, and the four Cloud Run services (read, command, notify, jobs) are static rows. The business-database panels (21, 22) read PROD only and show "PROD only" for DEV.

| ID | Panel | Shows | Notes |
| --- | --- | --- | --- |
| 1 | Hosting · ${env} | Canonical Hosting health, version marker and entry reference | One vantage (Debian), not login or multi-region |
| 2 | API health | Unauthenticated `/health` of the reader, command and chat services (R093 added chat; R091: the two authenticated PROD probes of the conversation API were removed) | Both environments have only the unauthenticated checks |
| 3 | Sign-in and request errors · 24 h | Counts of `session_invalid`, `session_check_unavailable`, `body_timeout` and Cloud Run 5xx | Counts only, no user identity; read from the existing request records, no services change |
| 10 to 13 and 14 (static rows, with 101 to 103, 111 to 113, 121 to 123, 131 to 133 and the chat row's three panels; the third panel of each row is titled '<service> · instances, CPU, RAM') | Service rows: reader, command, notify, jobs and, since R093, chat (row 14, its latency chart is the turn time per 5 min, red line at the 300 s request timeout) | The three panels of each row: requests per 5 min (all blue solid, 4xx orange dashed, 5xx red dotted); p95 latency with a red dashed request-timeout line (reader 15 s, command 55 s, workers 120 s); instances, CPU % and memory % with a grey dashed maximum-instances line, each drawn with that service's own value | Request charts have no threshold; idle is neither Down nor Healthy |
| 19 (row), 20 | Cloud Scheduler attempts · 24 h | State timeline for the notifications, daily-charges and recent-analytics jobs, from the log-based metric `mw_scheduler_attempts_<env>` (Cloud Monitoring has no `attempt_count` metric in this project) | DEV jobs are paused and show grey |
| 21 | Push delivery | Pending (pending plus retry), failed (dead plus uncertain) and Sent · 24 h (delivered in 24 h) | PROD only; failed above 0 colours the value orange but does not page (expired subscriptions are normal churn) |
| 22 | Job freshness | Age of the newest completed run per job (no failed state), plus the row 'Last notification sent' (age of the last push dispatch) | PROD only |
| 40 to 43 | In-app chat · turns (row 40; R093), Chat turns · outcomes (41), Chat turn time (42), Chat turns · ${env} (43) | 41: one bar per result over the range, in words (Answered, or the error the asker saw), counts only. 42: median turn time per point on a logarithmic axis, grey dashed 20 s (the R092 aim), red dashed 240 s (turn timeout). 43: turns, failed turns (orange above 0), median model rounds (green below 4, orange from 4) and median turn time (green below 30 s, orange from 30 s, red from 120 s) | Both environments (the DEV variable switches `env`). Log-based metrics `mw_chat_turns_<env>`, `mw_chat_turn_latency_<env>`, `mw_chat_turn_rounds_<env>`; None = no turn in the range; no alert of its own |
| 29 (row), 30 | Recognitions · 24 h (one bar gauge per outcome; 'Clean' for none) | Count per outcome by the `warning` field: none, `amount_unreadable`, `amount_fractional`, `account_unmatched`, `account_ambiguous`, `slip_not_confirmed`, other | Log-based counter `mw_recognition_outcome_<env>`; no slip content |
| 31 | Recognition route p95 · 24 h | Latency of the receipt recognition route | Red dashed at 45 s (route budget); the PWA deadline is 60 s |
| 32 | Recognizer service | Service state only (health) | Links to Agent & Receipts |
| 33 | Recognizer model | Provider with model of the PROD caller's recognizer route, for example 'Claude · claude-opus-5-6' (collector field `model:<id>`; R142 per-caller routing) | |

HTTP metrics do not prove job-boundary completion, push provider acceptance or device delivery; use 20, 21 and 22 for those.

### Agent & Receipts (`mw-agent`)

Everything is Debian-backed except the webhook check and the two public status feeds. The Muse row reads Muse's own counts-only reports. The nine Debian alert components keep their metric labels (Codex readiness was removed in R242).

| ID | Panel | Shows | Notes |
| --- | --- | --- | --- |
| 1 | Receipt pipeline · stages | The pipeline stage stats of Now 4, with the same health colours (scan reads only the completion-time row; pending images, unnotified holds, pending reviews, unconfirmed postings, failed notifications) | Stalled, unnotified holds, overdue reviews, unconfirmed postings and failed notifications above 0 are red; Paused does not page |
| 2 | Receipts · queue over time | Receipt queue trend | Lines break at gaps over 6 minutes |
| 14 | Receipts · ingress reviews | `ingress_review_open`; above 0 is orange | Closes the former known gap for the card |
| 6 | Recognizer · service | Health and restart age | Paused (blue) when recognition is disabled. R167: the state words (0 Down to 4 Unknown) apply to the Service field only (a by-name override); the panel defaults keep only "No report" for a missing value, so the restart age is never read as a state |
| 12 | Recognizer · model | Provider with model of the PROD caller's recognizer route, for example 'Claude · claude-opus-5-6' | From the collector field `model:<id>` |
| 7 | Recognizer · extractions 24 h | Extractions, valid, timeouts and unreadable | Counts from the agent audit schema, no content |
| 8 | Recognizer · extraction time | Duration of the newest extraction per run | Red dashed at 25 s (per-attempt bound) |
| 9 | Agent workers and timers | State timeline: receipts, polling, daily jobs, audit relay, audit retention | Holds last state 2 min, 65 min or 25 h by job cadence |
| 10 | Connectivity · edge and data | State timeline: webhook (Singapore), tunnel, Tailscale, ingress, database | R242 removed the Codex lane |
| 11 | Providers · status | Railway, Google Cloud and (R143) Anthropic status; 12 rows on Agent (Now 17 keeps its nine). The Anthropic row reads the public status page through the `mw-public-status` datasource and watches only the "Claude API (api.anthropic.com)" component: Outage, Incident open, Maintenance, No incident, or Feed unreadable (also on a fetch failure, and until the host is allowed on the datasource) | Feeds have no history, so a stat |
| 13 | Connectivity · code version | 1 when the receiver's code version matches the deployed commit prefix | Closes the former known gap for `webhook_code_version` |

R177 adds two panels to the Receipt pipeline row of Agent & Receipts, reading `mw_agent` through the datasource `mw-agent-receipts`:

| # | Panel | Shows |
| --- | --- | --- |
| 34 | Receipts · daily first-time right | Stacked bars per Bangkok day (auto-posted, after review, manual in the PWA, rejected or held) and the first-time-right % line, from the last 30 days by default (a 30-day time-range override on the panel, since R178; before, 180 days); the history from 21 September 2026 stays in `monitoring.receipt_ftr_daily_v1()`. Non-receipts, duplicates and known outgoing slips are excluded; outgoing slips from 20 November until the agent's outgoing switch is live count as rejected or held. |
| 35 | Receipts · yesterday | (R180; before, the last 30 days) Horizontal LCD bars for the previous Bangkok day, from the same function: First-time right, After review, By hand in the app and Rejected or held, each as a % of genuine slips with its count in the label and in panel 34's order and colours, plus a neutral 100 % bar "Genuine slips, <date>" with the total and the date. An empty day shows "No genuine slips yesterday". |

R242 adds the time each posted slip spends per stage, three horizontal stacked bar charts below 34 and 35. They read only `monitoring.receipt_stage_times_v1()` (posted slips of the last 8 Bangkok days, no borrower data) through `mw-agent-receipts`; the bars are minutes.

| ID | Panel (grid x, y, w, h) | Shows | Notes |
| --- | --- | --- | --- |
| 42 | Receipts · average time by stage (0, 25, 24, 7) | Average today and over the previous 7 days, automatic group slips only: Noticed, Waiting its turn, Reading, Checking and posting, Acknowledged in chat | Labels: `Today (8) · 2m 34s`, `7 days (57) · 6m 37s`; in brackets the number of slips; 7 days excludes today |
| 43 | Receipts · today, automatic slips (0, 32, 24, 13) | One bar per automatic slip of today, in time order: time sent, group or direct, total | A stage that is not known draws no segment and the total reads "—"; a direct message has no acknowledgment stage. `+` after the total = no acknowledgment seen yet |
| 44 | Receipts · today, needed a person (0, 45, 24, 7) | One bar per slip a person decided: Sent to posted (includes the wait for the person), Acknowledged in chat | Its own scale: these take minutes to hours. `+` as in 43 |

An empty day reads "No automatic slip yet today" or "No slip needed a person today".

Rows by component: Receipt pipeline (20: panels 1, 2, 14, 34, 35, 42, 43, 44), Receipt recognizer (21: 6, 12, 7, 8), Agent workers and timers (23: 9), Connectivity and providers (24: 10, 11, 13).

**Group chat summary (R166, row 25 "Group chat summary · mw-group-chat-summary on Debian")** shows how the integration agent's `group_chat_summary` service performs: when it last ran, what is waiting, what failed, outcomes, how long groups wait, the model and its call time, and the refresh button's taps (R165). It reads the collector's `worker_timing{component="group_chat_summary"}`, `health{group_chat_summary}` and `worker_timing{group_chat_summary_call}` series (Debian-backed; counts and timings only, no chat text, no borrower data). The collector sends a count as 0 and a duration as -1 when there is nothing to report, so a quiet day reads None and never a healthy-looking zero; a missing or stale value reads No report. Requested by the owner on 17 November 2026 (all seven candidate tiles accepted). There is no DEV Grafana, so it is checked in CI until PROD.

| ID | Panel (grid x, y, w, h) | Shows | Notes |
| --- | --- | --- | --- |
| 25 | Group chat summary · mw-group-chat-summary on Debian (row) | Plain header | Rows below it |
| 26 | Group chat · last run (0, 29, 8, 7) | State, time since the newest run finished, and how long it took | State: OK, Degraded (oldest waiting group over 20 minutes), Down (no run finished for 10 minutes; the timer has run every minute since R168; panel 26's text says every minute since R172, it said every 2), Paused (blue; `group_chat_summary_enabled` off; does not page), Unknown (agent database unreadable); since R167 these words apply to the State field only (a by-name override), because the panel-level state map showed 0 to 4 s run times as "Down" to "Unknown" on 17 November 2026. Last run orange from 6 minutes; Run took orange from 120 s and red from 150 s (the run budget); None until a run is recorded (shown transparent, not grey) |
| 27 | Group chat · waiting (8, 29, 8, 7) | Groups waiting for a summary and how long the oldest has waited | Oldest wait orange from 15 minutes (R242; 10 before); the backlog alert pages after 20 minutes; None (green) when nothing waits or the service is Paused (the collector sends -1; the alert does not page on -1) |
| 28 | Group chat · failures (16, 29, 8, 7) | Groups in back-off (last run failed; retry after 10 minutes doubling to 6 hours), and the last error as the most frequent code in words, plus the number of other codes, with its age, for example "Model timeout +1 · 2 h" (text-tile size, 20 px values, including In back-off) | In back-off orange above 0; last error from the newest run with a failure in 7 days (up to three codes ranked, most frequent first; the tile shows the first and "+N" for the others), None when there was none; the words are at most 15 characters (for example "Bad model reply") and an unknown code reads "Other error"; the previous summary always stays |
| 29 | Group chat · outcomes 24 h (0, 36, 8, 10) | New summary, Unchanged (including superseded), Cleared, Postponed (by the run budget), Failed in the last 24 hours | Failed orange above 0; the others neutral; None when nothing of that kind |
| 30 | Group chat · delay 24 h (8, 36, 8, 5) | Median and longest wait from a group's first new message to its summary, 24 hours | Orange from 15 minutes (R242; 10 before); None · 24 h (transparent) when no waiting group was summarised |
| 31 | Group chat · model (8, 41, 8, 5) | Provider and model (Claude, `group_chat_summary_model`) | From the `provider` and `model:<id>` fields; neutral |
| 32 | Group chat · refresh 24 h (16, 36, 8, 10) | Refresh taps served, median and longest wait from tap to the start of the run that served it (not to the answer; the report follows after the run's own time), Timed out (over the PWA's 6-minute wait) and Failed (failed or no group) | Waits orange from 4 minutes; Timed out and Failed orange above 0; None · 24 h (transparent) when no tap |
| 33 | Group chat · model time (0, 46, 24, 6) | The slowest summary model call since the collector's previous run, at that call's end time (each call once) | Points; red dashed line at 36 s, the model timeout; empty range reads "No summaries in selected range" |
| 9 | Agent workers and timers (lane "Group chat", added) | The service's state, with the other lanes | Same state mapping as panel 26; the lane has no alert component of its own (the Debian alert is unchanged) |

Error codes are shown in words from the dashboard's `GROUP_CHAT_ERRORS` list (for example `MODEL_TIMEOUT` "Model timeout", `GROUP_NOT_FOUND` "Group not found"; at most 15 characters; an unknown code reads "Other error"; since R172 `INSTAGRAM_HTTP_…` reads "IG error", `INSTAGRAM_TIMEOUT` "IG timeout", `INSTAGRAM_UNREACHABLE` "IG offline" and `POLL_…` "Chat read error"); grey is kept for a missing value ("No report"); quiet-day None and None · 24 h are transparent. The build's `group-chat-error.jq` turns the collector's `last_error:<CODE>` fields into text. Layout after R166: row 25 at y 28, the workers row at y 52 with panel 9 at y 53 (height 10), the connectivity row at y 63. `DASHBOARD_RELEASE` R166 changes the `release:R166` tag on all five dashboard JSON files; only `mw-agent` gains panels. R172 (released 18 November 2026): `DASHBOARD_RELEASE` R172 moves the tag to `release:R172` on all five, and the error words and panel 26 text above change.

Backlog: the oldest unserved group (`oldest_wait_seconds`, tile 27), in seconds, is the number the new alert rule watches (fresh and above 1,200 s for 5 minutes; Paused, stale or missing evaluate as 0 and do not page). A group that fails permanently keeps the backlog above its limit until the owner clears it by hand (owner decision, 17 November 2026); the alert is meant to stay on for it. The operator's step is in the [agent operations note](../../integration-agent/docs/OPERATIONS.md#clearing-a-permanently-failing-group-summary-r166).

Rows by component (R166 adds): Group chat summary (25: panels 26 to 33).

**Review app (R204, row 36 "Review app · answers from the Review page")** shows how the PWA Review page's answers are picked up by the integration agent. It reads the collector's `worker_timing{component="review_app"}` and `health{review_app}` series (Debian-backed; counts and durations only, no ids). Exact values and thresholds: the [operating reference](Resource_Monitoring.md#review-app-r204).

| ID | Panel | Shows | Notes |
| --- | --- | --- | --- |
| 36 | Review app · answers from the Review page (row) | Plain header | Rows below it |
| 37 | Review app · last update | State, Last update, Items open | State as `health{review_app}`; Last update red from 10 minutes, -1 reads "Paused" in blue; Unknown never pages |
| 38 | Review app · not applied yet | Not applied and Oldest wait | Oldest wait orange above 1 minute, red above 2; the alert pages after 3; None (green) when nothing waits or Paused; No report without a fresh snapshot |
| 39 | Review app · answers 24 h | Accepted in app, Refused in app, On Instagram | all three neutral; None · 24 h when none |
| 40 | Review app · pickup time 24 h | Median and Longest wait from the tap to the agent's decision | Orange from 60 s; None · 24 h when no app answer |
| 41 | Review app · watcher 24 h | Checks and Wakes of the 5-second watcher | Neutral; None · 24 h when none |
| 9 | Agent workers and timers (lane "Review watch", added) | The watcher's timer and service state | Description: "Review watch: Paused unless all three Review switches are on; this lane does not page."; no alert component of its own |

Rows by component (R204 adds): Review app (36: panels 37 to 41). Agent & Receipts moves the Workers and Connectivity rows down. `DASHBOARD_RELEASE` is `R204` and all five dashboards carry the tag `release:R204`; Now and Cost change in nothing else.

**Muse (R242, row 45 "Muse · Instagram messages to borrowers", y 101)** shows the jobs that write to borrowers on Instagram. Muse posts a counts-only report after each run; the command service writes it to `custom.googleapis.com/mw_resource_monitoring/muse` (no names, no message text). Tiles read at least 24 hours whatever the picker, counts are of the Bangkok day, and everything reads "No report" until the first report. Fields, limits and alerts: the [operating reference](Resource_Monitoring.md#muse-r242).

| ID | Panel (grid x, y, w, h) | Shows | Notes |
| --- | --- | --- | --- |
| 46 | Muse · jobs (0, 102, 16, 14) | One lane per job: Acknowledgments, New payment check, Daily amounts, Amount check, Group monitor, Unverified list, Evening close, Profile sync, Window ping | Own words: OK, Partly done, Failed, Skipped (also a draft or dry run), Running, No report |
| 48 | Muse · acknowledgment time (16, 102, 8, 5) | Median and longest time from the posted payment to the acknowledgment, today | |
| 51 | Muse · Instagram connection (16, 107, 8, 6) | Connected (reports of the last hour) and the last send error in words with its age | None = no error in the last 24 h |
| 52 | Muse · last profile sync (16, 113, 8, 3) | Time since the last successful profile sync | Reads 7 days |
| 47 | Muse · acknowledgments today (0, 116, 8, 8) | Acknowledged, Failed, Unconfirmed, Waiting for approval | Failed and Unconfirmed orange above 0 |
| 49 | Muse · quick replies (8, 116, 8, 8) | Payments waiting, Oldest waiting, Answered at once, Left to 5-min job | The two waits need a fresh report |
| 50 | Muse · daily amounts today (16, 116, 8, 8) | Sent, Held, Not reached, Failed or unconfirmed | "None today" before the day's first run |
| 53 | Muse · 24 h sends · ack (R244, R247; 0, 124, 8, 5) | Send calls in Muse's job records from the acknowledgment account in the last 24 hours, of Instagram's 30 | Rolling, not the calendar day; orange from 24, red from 30; No report after 30 minutes without a count |
| 54 | Muse · 24 h sends · daily (R244, R247; 8, 124, 8, 5) | The same for the account that sends the daily amounts | |
| 55 | Muse · other messages 24 h (R247; 16, 124, 8, 5) | Messages from each account in the last 24 hours that are not in Muse's job records, mostly typed by hand in the app | No colour; not part of the bars; if nobody sent them by hand, Muse did, and they use the limit too |

R242 moves the rows below the receipt pipeline: recognizer 52, group chat 64, Review app 88, Muse 101, workers 129, connectivity 140 (R244 moved the last two down by 4 for panels 53 and 54, R247 by 1 more for the taller tiles 53 to 55). `DASHBOARD_RELEASE` is `R247`.

The bridge tiles of the previous row 5 (121 to 127) are not carried over; the Grafana-to-Dots bridge is being decommissioned and has no panel.

### Infrastructure (`mw-infra`)

Four expanded rows and one collapsed row. Every chart draws a documented limit or an alert value as a dashed line.

| ID | Panel | Shows | Limit / threshold |
| --- | --- | --- | --- |
| 1 | Cloud SQL CPU | Instance-wide CPU | Red dashed 85 % |
| 2 | Cloud SQL memory | Usage, cache, free | Red dashed 85 % on Used |
| 3 | Cloud SQL disk | Disk utilisation (replaces the previous storage panel 33) | Red dashed 80 %; auto-resize noted |
| 4 | SQL connections | Backend count against the limit of 200 | 200 line, red dashed 160 |
| 5 | Backups and restore points | Last automated backup age and status, log retention, Debian snapshot age; table headers 'Age, Last run, Type, PITR' | Second row of the layout (y 7) with 6 to 8: Backups, Instance facts, Top statement, Connections by DB |
| 6 | Instance facts | Tier, storage type and `max_connections` (dated snapshots), uptime | The only static text |
| 7 | Connections by DB | Backends per database | No threshold |
| 8 | Top statement | Share of total execution time and calls per minute of the top statement | Statement text stays on the VM; shows "not granted" until the grant exists |
| 9 | Cloud Run · ten services (R093: chat added; width 16 beside Connections by DB, y 12, height 10; names such as 'command · prod', coloured text cells) | Instances, p95 CPU and memory over 15 minutes, billable instance time, maximum instances | Over 80 % orange |
| 10 to 12 | Debian VM CPU, memory, network | CPU, used memory (red dashed 85 %), network | |
| 13, 18 | Debian VM disk (height 7); Debian VM uptime | 13 disk throughput; 18 uptime (VM start) | Infrastructure legends are lists below each chart with full series names |
| 14 to 16 | Metabase CPU, Metabase RAM, Postgres volume | CPU cores against live `CPU_LIMIT`; memory GB against live limit (red dashed 90 %); Postgres volume (5 GB line) | CPU and RAM each send one Railway call for both services (R090), so Railway's API rate limit no longer fails one of the former four calls |
| 17 | Metabase probes (full width) | One row each: platform, app DB, reporting DB, charts, PITR, daily and weekly backup | Same selectors as the previous panels 80 to 86 |
| 20 to 24 | Removed | The Azure VM-01 row and its four charts were removed when VM-01 was deleted on 8 November 2026 ([change note](../../Change%20Logs/CHANGE_NOTES_VM01_RETIREMENT_2026-11-08.md)) | None |

### Cost (`mw-cost`)

Time zone Asia/Bangkok for display; provider day rules: GCP Singapore date, Railway current billing cycle, Claude API UTC calendar month (Azure was removed from the page on 8 November 2026 on the owner's instruction). No forecast. Cost data is delayed and provisional.

| ID | Panel | Shows | Notes |
| --- | --- | --- | --- |
| 1 | Total · this month | Sum of GCP and Railway in SGD (Railway USD at the ECB USD/SGD rate); it hosts the shared queries behind the provider tiles. No Azure and no Anthropic input. Top row: TOTAL, GCP (3), Railway (4) (y 0, height 4, width 8 each) | "Available costs only"; Railway prior month is "cycle only" |
| 9 | Last month, same day · GCP | Prior month to the same day of the month, GCP only (y 4, x 0, width 8) | Reference, not a forecast |
| 8 | GCP budget | Live from the Cloud Billing Budget API: `Budget-GCP`, 20 SGD monthly, account-wide (covers every project on the billing account, including `cs-project-xwidnnhn`); needs `roles/billing.viewer` for the Grafana service account (y 4, x 8, width 8) | Cell text 'S$20.00 / month · Budget-GCP · whole billing account' |
| 65 | Claude API · US$100 limit | Anthropic Admin API cost report (`bucket_width=1d`, `limit=31`) on its own datasource `mw-anthropic-cost`, in USD (y 4, x 16, width 8). Rolling `now-31d` window with a hidden time override; selector `anthropic-cost-month.jq` keeps only the current UTC calendar month. Fields: 'To yesterday (UTC)' (US$, 2 decimals, neutral) and 'Limit used' (whole %; green below 80, orange from 80, red from 100). Limit constant 100 (`ANTHROPIC_LIMIT_USD` in `cost.cjs`) | Owner instruction 29 December 2026: limit US$100 (US$200 from 8 November 2026), kept in USD and out of the SGD total. The report has complete UTC days only, so today appears after 07:00 Bangkok and the tile shows 0 on the 1st. Verified 8 November: US$6.908 / 3.454 % (October's US$7.43 excluded) |
| 6 | Daily cost · this month | One SGD chart of GCP net that follows the date picker (month to date; daily bars are placed at Singapore noon), from BigQuery filtered to `clever-oasis-508610-n7`. Railway is left out because its estimate starts mid-month | The line 'GCP budget (billing account) / day' is the live budget ÷ days in the month. Not like-for-like: GCP cost is project-only, the budget covers the whole billing account |
| 7 | GCP by service · net | Billing export grouped by service, net of credits (month to date); columns reordered, 'Monitoring and Logging' is one service name | 100 MB billed-query cap |
| 20, 30, 60 (collapsed rows, y 51 to 53) | GCP, Railway, Anthropic | 20 and 30: the previous Cost detail panels with their old child IDs (Railway amounts 301, 302, 304 and 305 show 'US$' like the Anthropic panels, not a bare '$'; rates checked 25 September 2026 stay in the description). The Azure row 10 (101 to 104) was removed on 8 November 2026. 60 'Anthropic · Claude API · billed cost (USD)': table 62, billed cost by model and cost type (input, cached, output tokens; web search; code execution) for the picker range, largest first, footer sum, with 61 (its sum) and 64 (how to read it) | Row 60 is live from `/v1/organizations/cost_report` (`group_by[]=description`, `limit=31`) through `mw-anthropic-cost`; USD, UTC days, every API key and workspace; it returns an Anthropic error when the range holds no complete UTC day (for example month to date on the 1st) and a range over 31 days errors instead of undercounting. Prepaid credit balance, invoice credits and taxes are not shown |
| 40 | Unchanged rules of reading | Short reading text (y 23, height 4) | References, not forecasts |
| 49 to 52 | In-app chat · usage and cost (row) · last 10 questions (50) · this month (51) · by model (52) (R093 on V108; R090 and R091 made the row and panel 50) | 50: the 10 latest chat questions, newest first: time asked, question, model, outcome (Answered, the error the asker saw in orange, No reply, Pending), rounds, turn time, uncached input, cached input, output and thinking tokens of every round, and Cost (SGD); the footer sums the listed questions. 51 (stat): over the selected range (month to date) answered and failed turns (failed orange above 0) and the estimated cost in total and per question. 52 (table): per model turns, failed, input, cached, output plus thinking tokens, median turn time and rounds, and estimated cost | Read live from `loan_manager_prod` through Grafana PDC (datasource uid `mw-agent-questions`, "MW · Chat questions"; functions `monitoring.pwa_chat_recent_turns_v1` and `monitoring.pwa_chat_usage_v1`, V108), not stored in Cloud Monitoring. Prices from `project/scripts/monitoring/model-prices.json` (Gemini at Vertex prices: Gemini 4 Argon S$5.11 input, S$0.26 cached, S$25.56 output and thinking per million tokens, plus `gemini-3.5-flash`; Claude at Anthropic's published API prices converted at 1.2816 SGD/USD, ECB 6 November 2026, for claude-opus-5-6 (R233), claude-opus-5-5, claude-sonnet-5-5 and claude-haiku-5-5; cache writes bill 1.25 times input but count as input, so the Claude estimate runs slightly low; before 8 November 2026 the Claude turns showed No price). The billed truth for Claude is the 'Claude API · US$100 limit' tile (65) and the collapsed Anthropic row (60), not these estimates; a model without a price shows No price, never an understated total. The collapsed provider rows follow at y 51 to 53 |

### Colour policy for stat fields (all 78, commit `88e5f43`)

| Kind of field | Colour rule | Examples |
| --- | --- | --- |
| State | The state colours (Healthy green, Degraded orange, Down dark red, Paused blue, Unknown grey) | Timelines, service and provider state |
| Problem now | Red above 0 | Failed jobs, unnotified holds, unconfirmed postings, notification failures |
| Attention over a period | Orange above 0 | Review overdue, push oldest pending over 900 s, job ages past their limit (Failed stays red), Agent poll age over 600 s, Cloud SQL backup age over 30 h, PWA 3 503 session check, body timeout and 5xx, Agent 7 timed out |
| Normal work or volume | Neutral | Counts of requests, turns, extractions, recognitions (PWA 30 bars) |
| Normal work with an owner-set limit (R090) | Green below, orange from the limit | Push pending 5 (Now 6, PWA 21), 401 session invalid 10 in the range (PWA 3) |
| Age with a documented limit | Green, orange past the limit, grey when stale | Scan time, Extraction waiting (600 s); owner-set limits (R090): Last turn age and Last send 7 days (Now 5, Agent 5), Last notification 48 h (PWA 22) |
| Money | Neutral | Cost tiles |
| Money against an owner-set limit | Green below 80 %, orange from 80 %, red from 100 % (an early-warning variant of the limit colour class) | Cost 65 'Limit used' against US$100 (29 December 2026; US$200 before) |
| Information | Neutral | Versions, models, providers |

Fixed state fills (commit `447eb1e`), readable with white text in both themes: OK `#2E7D32` (4.8:1), Degraded `#A65200` (5.2:1), Down dark red (5.7:1 light, 7.1:1 dark), Paused dark blue (5.6:1 light, 7.1:1 dark), Unknown `#6E7079` (4.6:1). They apply to stat backgrounds, coloured table cells (the Cloud Run CPU and Memory cells now have coloured backgrounds) and timeline lanes, and lifted tiles map to the same shades; the build test enforces at least 4.5:1 in both themes. Cost 8 GCP budget and the provider and model text tiles (PWA 33, Agent 12, Agent 15) have no fill. Agent 7 Unreadable and Agent 3 Grounding rejections are attention counts (green 0, orange above 0); PWA 3 'None' is green (the 401 count stays neutral). Now 19 keeps a fixed list of six backup rows, and a failed Railway read shows Metabase daily and weekly as '—' (Unknown). Cloud Run billable time shows one decimal.

The R090 limits (owner decision, 22 October 2026, team recommendation) colour fields that have no alert value: Partner chat averages about one turn a day, so a week without a turn or a reply is the signal; a push goes out on most days, so two days without one is unusual; a sign-out (401) is normal, ten in the selected range (24 h by default) is not; a push is normally delivered within the minute, so five waiting is a backlog (Oldest pending keeps the 900 s alert value). The Cost total stays neutral: the budget covers GCP only (owner decision, 22 October 2026). The Claude API tile (Cost 65) colours its percentage of the owner's US$100 limit at 80 % and 100 % (owner decisions, 8 November and 29 December 2026).

### Alerts linked to the new dashboards

The nine remaining Performance 2m rules keep their names, labels and conditions (the OpenAI product status rule `efz3obf98zksga` was removed on 22 October 2026 on the owner's decision, commit `11be21c`, apply pending); the webhook rule now reads the Singapore checker series only. The group PWA 2m (twelve rules, applied paused, then unpaused after 24 hours without a false firing) is in the [operating alert reference](Resource_Monitoring.md#pwa-2m-alert-group-r089); each rule's query is the selector of its Now panel reduced to a 0/1 value, so panel and rule cannot disagree.

| Rule | Now panel | Depth dashboard |
| --- | --- | --- |
| PWA Hosting PROD unreachable | 1-A | PWA & APIs 1 |
| PWA API health failed | 1-B, 1-C, 1-J (chat) | PWA & APIs 2 |
| Cloud Run 5xx | 1-B, 1-C, 1-J (chat) | PWA & APIs 3, 10 to 14 |
| Notification scheduler failing | 1-D | PWA & APIs 20 |
| Scheduled job overdue | 1-E, 7 | PWA & APIs 22 |
| Push delivery backlog (oldest pending over 15 min only) | 6 | PWA & APIs 21 |
| Receipt recognizer unhealthy | 1-G | Agent & Receipts 6 |
| Cloud SQL down | 1-F | Infrastructure 1 to 4 |
| Cloud SQL disk high | 8 | Infrastructure 3 |
| Cloud SQL backup overdue | 19 | Infrastructure 5 |
| Debian snapshot overdue | 19 | Infrastructure 5 |
| Review app answer waiting (R204; oldest app answer above 180 s, pending 2 minutes) | none | Agent & Receipts 38, 40, 41 |
| Review app projection stale (R204; no completed projection pass for above 600 s, pending 4 minutes) | none | Agent & Receipts 37 |
| Group chat summary backlog (R166; oldest unserved group over 1,200 s, pending 5 minutes; a permanently failing group is cleared by hand, see the [operations note](../../integration-agent/docs/OPERATIONS.md#clearing-a-permanently-failing-group-summary-r166)) | none | Agent & Receipts 27 (waiting), 28 (failures), 26 |
| Muse message failed or unconfirmed (R242) | 18 | Agent & Receipts 47, 50, 51 |
| Muse acknowledgments stopped (R242) | 18 | Agent & Receipts 46, 49, 51 |
| Muse daily amounts incomplete (R242; a final report is expected every day, also when nothing was due) | 18 | Agent & Receipts 46, 50 |
| Muse job missed (R242) | none | Agent & Receipts 46, 52 |

## Retired dashboards

Performance (`mw-resource-performance`, last version 41), Cost (`mw-resource-cost`, 15) and PWA Platform (`mw-pwa-platform`, 2) were retired on the owner's instruction of 22 October 2026 (R090) and deleted from Grafana by the guarded Terraform destroy. Their last deployed JSON stays in [`project/scripts/monitoring/dashboards/retired/`](../scripts/monitoring/dashboards/retired/), the source the builder copies proven panels from; their panel inventories are in Git history before that batch. The alert rules and their runbook links already pointed to Now.

## Maintaining this guide

Update this guide in the same batch as any dashboard change: add, remove or rename the row and ID in the matching table, and update source, units, freshness, state mapping and limits. Compare against the current saved definitions in `infrastructure/grafana/dashboards/`, not an earlier builder baseline. Keep fixed limits (dated) separate from live-limit series, and static text separate from live status.
