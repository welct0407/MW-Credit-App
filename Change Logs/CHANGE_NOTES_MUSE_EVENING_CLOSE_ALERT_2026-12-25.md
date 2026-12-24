# Change notes — Muse evening close alert time, 25 December 2026

## Purpose
Muse now runs its evening close at 23:30 Bangkok. The alert "MW | Muse job missed" still expected it by 22:30, so it would page falsely every evening until the job ran. Owner instruction (Will, 25 December 2026): move the limit to 23:45 Bangkok and put it live in Grafana. It is not release product work: no runtime, migration, image, Hosting or dashboard change.

## Changes
- `project/scripts/monitoring/muse-job-alert.jq` and its copy in `infrastructure/grafana/owned-services.tf.json` (rule `mw-muse-job-missed`): the evening close is checked from 23:45 Bangkok instead of 22:30. The unverified list stays at 22:30. All other jobs and rules are unchanged.
- The rule description and `project/Documents/Resource_Monitoring.md` name the new time.
- `project/scripts/monitoring/test_dashboard_queries.py`: the evening close case tests 23:44 (silent) and 23:46 (fires).

## Checks
| Command | Result |
| --- | --- |
| `python3 project/scripts/monitoring/test_dashboard_queries.py` | Pass, 109 tests |
| `npm run check:docs` | Pass, 0 failures |
| PR #516, `Development checks` | Pass; merged as `2096ea17` |
| Live Grafana apply, 24 December 2026 16:46:07Z to 16:46:25Z | Saved plan 0 add, 1 change, 0 destroy (sha256 `090532be…`); re-plan clean; the live selector equals the file; all rows Normal |

## Not run
- The alert was not made to fire on the live Grafana.

## Recovery
Revert the commit and apply the reviewed plan again; the limit returns to 22:30.

## Open questions
None.

## Remaining work
None.
