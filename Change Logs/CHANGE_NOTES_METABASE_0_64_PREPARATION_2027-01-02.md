# Change notes — Metabase 0.64.15 preparation, 2027-01-02

## Purpose
Move Metabase to its long-term support version, 0.64.15, which Metabase supports until 1 December 2027. The owner approved the preparation without a change to the live Metabase.

## Changes
- `project/scripts/metabase/Dockerfile`: Metabase v0.63.18.1 to v0.64.15. The Cloud SQL proxy (2.25.4) and `start.sh` are unchanged.
- `project/scripts/metabase/README.md`: version, live upgrade steps, and the rule that a code-only rollback does not work.
- `project/Documents/Development_Changes.md`: the open deployment.

Railway still builds from the archived repository, so merging this change does not deploy it.

Visible differences in 0.64: number cards show a smaller figure with the title underneath (the release notes mention no setting to keep the old look), and trend cards shorten the compared amount. Error, alert and job pages move to a new Monitor area for administrators. A Claude connection made with the older Metabase connector may need to be removed and added again.

## Checks
In a cloud session, on a disposable copy: the image from this Dockerfile with the live runtime settings (3 GB, 2 CPUs, `-Xmx768m`) and a stand-in for the Cloud SQL proxy, PostgreSQL 16.15, a business database built from migrations V1 to V177 with synthetic loans, and the current definitions of 247 questions and models and of dashboard 32. The definitions were read with GET requests; no loan data and no stored password was copied.

| Check | Result |
| --- | --- |
| Upgrade from 0.63.18.1, encrypted application database | Pass, healthy after 33 seconds |
| 247 questions and models, before and after | All succeed with identical results, except question 257, which shows a time-based value and also changes between two runs of the old version |
| 191 dashboard cards with their default filters, as administrator and as a view-only partner | All succeed with identical results, with the same exception |
| All 13 tabs in a browser as the partner | No card with an error, no new browser error |
| Titles of the 85 number cards, desktop and phone width | All shown |
| API calls of the maintenance scripts (questions, dashboard, snippets, collections, permissions) | Pass; the dashboard is unchanged after a save |
| View access through the chain of models (stricter since 0.63.14) | Partners and the monitoring account can open everything their reports depend on |
| Old version on the upgraded database | Refuses to start, so the backup is needed to go back |
| Backup restored, old version started | Pass, healthy after 26 seconds |
| PostgreSQL 16.16 with 0.64.15 | Pass |
| Proxy stopped while Metabase runs | The container exits, as intended |
| Memory after start and a full run | 1.4 to 1.5 GB of 3 GB |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- The real Cloud SQL proxy connection, Google sign-in, and the matrix page with its real key: they need the live service and are in the live verification steps.
- The maintenance scripts themselves: they only address the live site.
- A Railway build. No Railway setting was changed.

## Recovery
Revert this commit. Nothing was deployed. Recovery for the live upgrade is in the [README](../project/scripts/metabase/README.md#metabase-version-upgrade).

## Open questions
None.

## Remaining work
The live upgrade, on the owner's go-ahead.
