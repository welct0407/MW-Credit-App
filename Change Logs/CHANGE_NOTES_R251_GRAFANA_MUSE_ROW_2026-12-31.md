# Change notes — R251 Grafana Muse alert and row, 31 December 2026

## Purpose
Muse's hourly amount check was retired on 30 December 2026, but the alert "MW | Muse job missed" still expected it and paged falsely from 16:12Z that day. Other parts of the Muse row were out of date too. Owner instruction (Will, 31 December 2026): "Update Grafana now". Grafana only: no app, agent, collector, SQL or image change.

## Changes
- `project/scripts/monitoring/muse-job-alert.jq` and its copy in `infrastructure/grafana/owned-services.tf.json` (rule `mw-muse-job-missed`): the amount check (`pin_mismatch`) is no longer watched. The other jobs and rules are unchanged.
- Agent & Receipts (`mw-agent`), from `dashboards/agent.cjs`: panel 46 loses the Amount check lane; panel 55 (other messages) is removed, because Muse no longer counts them; panels 53 and 54 are 12 columns wide; panel 49 says "Left to backup" instead of "Left to 5-min job"; panel 50 names the first run from 12:00.
- Panel 51 (`muse-connection.jq`): Connected shows the last known result with its age, such as "Yes · 3 h", for up to 13 hours. It read No report after one hour, and only the daily amounts, profile sync and window ping still report it.
- `DASHBOARD_RELEASE` is `R251` (tag on all five dashboards). The command service still accepts `pin_mismatch` reports and the count of other messages.
- Tests and the monitoring references follow the change.

## Checks
| Command | Result |
| --- | --- |
| `python3 project/scripts/monitoring/test_dashboard_queries.py` | Pass, 111 tests, at `91fb88e4` |
| `node project/scripts/monitoring/test_build_dashboards.cjs` and `build-dashboards.cjs --check` | Pass, five dashboards |
| `node scripts/promotion/component-versions.mjs check-source` | Pass, Open R251 |
| PR #538: `Development checks` 52798258639 | Pass |
| `npm run check:docs` | Pass, 0 failures |
| Saved plan from `91fb88e4` | 0 add, 6 change, 0 destroy (sha256 `b200b0c3…`): five dashboards and one rule. Outside the release tag only panels 46, 49, 50, 51, 53 and 54 change and 55 goes |
| Live apply, 30 December 2026 16:45:21Z to 16:45:40Z | 6 changed; re-plan clean |
| Read-back | `mw-agent` version 31; panels 49, 51, 53 and 54 return data without errors; the four Muse rules are inactive at 16:46:32Z, so the false page cleared |

## Not run
- The panels were not looked at in a browser; the layout test covers their sizes.
- No alert was made to fire.

## Recovery
Apply a plan from `ee0dee9b` through the same runner. The alert would then page for the amount check again until its last report is 7 days old (6 January 2027).

## Open questions
None.

## Remaining work
- Owner acceptance.
- If the owner stops Muse's evening close, take it out of the rule and panel 46 first.

## PROD promotion record (main session, 30 December 2026 UTC)
Owner instructions: "Update Grafana now", then "Merge and close R251". Grafana only: no SQL, service, Hosting, agent, setting, financial write, forced notification or job run.
- Applied before the merge from `91fb88e4`, 16:45:21Z to 16:45:40Z, to stop the false page; merged as `main` `3b2cb69f79c368f3bd05b362121a8a721fb9ab34` (PR #538). `infrastructure/grafana` is identical in both commits.
- Verification: see Checks above.

## Tag record
Tag `R251` on `3b2cb69f79c368f3bd05b362121a8a721fb9ab34`, created by the Release tag workflow ([run 52799184107](https://github.com/welct0407/MW-Credit-App/actions/runs/52799184107)).

## Closure records
R251 Released, R252 Open, next unused R253. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `3b2cb69f`: `Change Logs/CHANGE_NOTES_R248_CLAUDE_API_LIMIT_2026-12-29.md`.
