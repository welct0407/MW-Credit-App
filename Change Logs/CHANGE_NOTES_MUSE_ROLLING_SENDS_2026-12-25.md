# Change notes — Muse sends in the last 24 hours, 25 December 2026

## Purpose
Instagram accepts 30 send calls per account in any 24 hours through Muse's connector; the next one is refused. Owner request (Will, 25 December 2026): two more visuals showing how many each account has used. Dashboard only: no runtime, migration, image, Hosting, alert or Muse change.

## Changes
- `mw-agent` panels 53 and 54, at the end of the Muse row: one bar per sending account (acknowledgments, daily amounts) out of 30, orange from 24, red from 30. The rows Agent workers and Connectivity move down by 4.
- `project/scripts/monitoring/muse-rolling-sends.jq` (new): the rolling count from the day totals Muse already reports, `sent` plus `unconfirmed`.
- Tests in `test_dashboard_queries.py` and `test_build_dashboards.cjs`; the dashboard guide and the operating reference.

## Checks
| Command | Result |
| --- | --- |
| `npm run test:monitoring` | Pass |
| `npm run check:docs` | Pass, 0 failures |
| Both new queries through the live Grafana, read-only, 24 December 2026 about 17:00Z | 8 (acknowledgments) and 12 (daily amounts), equal to a separate count from the raw report points |

## Not run
- The panels have not been seen in Grafana yet; the layout is checked by the model in `layout-model.cjs`.

## Limits
- Messages sent through Muse outside the two jobs are not counted. One acknowledgment for two payments counts as two. A send Instagram refused does not count.

## Recovery
Revert the commit and apply the reviewed plan again.

## Open questions
None.

## Remaining work
Owner go-ahead, then merge, apply the reviewed plan to the live Grafana (expected 0 add, 1 change, 0 destroy) and record it in the Environment Inventory.
