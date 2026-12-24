# Change notes — R244 Muse send calls in the last 24 hours, 25 December 2026

## Purpose
Instagram accepts 30 send calls per account in any 24 hours through Muse's connector; the next one is refused. Owner request (Will, 25 December 2026): two more visuals showing how many each account has used, with Muse as the authority so that ad hoc messages are counted too. Batch state: built and tested, not deployed.

## Changes
- **Muse reports** (`services/muse/report.mjs`, command service): the optional field `sendCalls24h: {ack, daily}`, whole numbers or null, on a report of any job. It is written as the metric fields `send_calls_24h:ack` and `send_calls_24h:daily`; an unknown count is not written, never zero. No table, database access or permission change.
- **Grafana** `mw-agent` panels 53 and 54, at the end of the Muse row: one bar per sending account out of 30, orange from 24, red from 30, from the newest report of any job, "No report" after 30 minutes. The rows Agent workers and Connectivity move down by 4. `DASHBOARD_RELEASE` is `R244`.
- Tests, the dashboard guide, the operating reference and the release records.

A first version worked the count out from the day totals of the two jobs. It agreed with Muse (8 and 12 on 24 December 2026) but could not see messages sent outside those jobs, so it was replaced before any deployment.

## Checks
| Command | Result |
| --- | --- |
| `node --test tests/unit/muse-report.test.mjs` | Pass |
| `npm run test:monitoring`, `npm run typecheck`, `npx biome lint` on the changed JavaScript | Pass |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- A real report with the new field, and the panels in Grafana: both follow the deployment.

## Recovery
Command service: the previous image. Grafana: the files of the previous commit. Muse must stop sending the field before the command service goes back, because an unknown field refuses the whole report.

## Open questions
None.

## Remaining work
1. Muse logs each call of its one send command (staged and reviewed first).
2. Owner go-ahead, then the command service, then Grafana, then Muse adds the field to its reports.
