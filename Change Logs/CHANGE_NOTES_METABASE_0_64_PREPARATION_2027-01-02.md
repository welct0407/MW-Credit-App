# Change notes — Metabase 0.64.15 preparation and live upgrade, 2027-01-02

## Purpose
Move Metabase to its long-term support version, 0.64.15, which Metabase supports until 1 December 2027. The owner first approved the preparation, then the live upgrade.

## Changes
- `project/scripts/metabase/Dockerfile`: Metabase v0.63.18.1 to v0.64.15. The Cloud SQL proxy (2.25.4) and `start.sh` are unchanged.
- `project/scripts/metabase/README.md`: version, live upgrade steps, and the rule that a code-only rollback does not work.
- `project/Documents/Development_Changes.md`: the open deployment.

At the time of the preparation, Railway still built from the archived repository, so merging did not deploy it.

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
In the rehearsal; the live results are below.
- The real Cloud SQL proxy connection, Google sign-in, and the matrix page with its real key: they need the live service and are in the live verification steps.
- The maintenance scripts themselves: they only address the live site.
- A Railway build. No Railway setting was changed.

## Live upgrade, 2 January 2027 (UTC)
Approved by the owner and done from a cloud session. PR #543 merged as `55513370`.

- Backup: Railway refused the manual backup, because the scheduled backups already exceed half the volume size. With the owner's approval, point-in-time recovery was used instead: base backup completed 09:04:43Z, change log archived to 15:50:35Z, recovery point 15:50:39Z. The daily and weekly backups were kept.
- Railway source of the `Metabase` service: from `welct0407/AppSheet-Loan-Project` (`master`, `/scripts/metabase`) to `welct0407/MW-Credit-App` (`main`, `/project/scripts/metabase`), with the three watched paths. These four settings were the only staged changes.
- Deployment `eaa9f5ca-0d70-4295-9717-60e6d37c63cf` started 15:54:56Z and succeeded 15:57:14Z. The previous deployment is `a3fbb31e-1769-4e0c-bbe8-a3fa3a646d97`.

| Live check | Result |
| --- | --- |
| Version | 0.64.15 |
| Site during the change | Answered 200 at every poll, about every 4 seconds |
| Cloud SQL proxy and source identity (`assertSource`) | Pass |
| 191 cards of dashboard 32 and monitoring question 276, before and after | All succeed with identical results, except question 257, which also changes between two runs of the old version |
| Dashboard layout, number of questions, groups and collection permissions | Unchanged |
| Matrix page and its data with the real key | Pass |
| Monitoring probes for the platform, application database and charts | Pass |
| Errors in the log after the start | None; one message during the start says that no AI provider is configured |
| Memory just after running every card | 2.0 GB of 3 GB |
| `check:docs` and component version tests | Pass |

Not run live: `AlignMeasures.mjs --verify` (its private baseline is not in the cloud session), a Google sign-in and a look at the live pages in a browser (both need the owner's account), and a restore from point-in-time recovery.

## Recovery
See [To go back](../project/scripts/metabase/README.md#metabase-version-upgrade), with the recovery point above. Reverting the version on `main` alone does not work, because the old version refuses to start on the upgraded database.

## Open questions
None.

## Remaining work
Owner check of Google sign-in and the new look of the number cards.
