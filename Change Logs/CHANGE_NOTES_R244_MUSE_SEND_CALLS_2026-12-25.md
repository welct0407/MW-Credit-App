# Change notes — R244 Muse send calls in the last 24 hours, 25 December 2026

## Purpose
Instagram accepts 30 send calls per account in any 24 hours through Muse's connector; the next one is refused. Owner request (Will, 25 December 2026): two more visuals showing how many each account has used, with Muse as the authority so that ad hoc messages are counted too. Batch state: Released to PROD on 24 December 2026 (UTC; PR #517, tag `R244`).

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
| PR #517: `Development checks` 51630101567 and Database migrations 51629901078 | Pass; e2e by evidence from run 51583722997 (identical inputs) |

## Not run
- A real report with the new field: Muse does not send it yet.
- A look at the two bars in a signed-in browser.
- DEV deployment: DEV has no Muse routes.

## Recovery
Command service: the previous image. Grafana: the files of the previous commit. Muse must stop sending the field before the command service goes back, because an unknown field refuses the whole report.

## Open questions
None.

## Remaining work
- Muse sends the count; until then the two bars read "No report". The first idea, a logging wrapper in place of Muse's Instagram command, cannot be installed: the command's folder is not writable by Muse and is reset when its machine is replaced.
- Owner acceptance.

## PROD promotion record (main session, 24 December 2026 UTC)
Owner instruction: "Release R244 to PROD". No SQL, financial write, forced notification or job run.
- Freeze: `main` `69937fe5fc26d73529e1b6ea6024d22db0072f99` (PR #517, tested head `c53f7930`, identical tree), 24 December 2026 about 17:11Z; baseline R243 `b03612f2`. Schema V176 read back at 17:13:25Z.
- Services: Cloud Build `f99fae44`; saved plan 0 add, 3 change (read, command and chat image), 0 destroy, applied 17:13:46Z to 17:14:22Z; re-plan clean; notify and jobs unchanged.
- Hosting: generic-v1 kind, `--check` passed before and after the services, applied 17:15:24Z to 17:16:19Z. The app itself is unchanged.
- Grafana: saved plan 0 add, 5 change, 0 destroy, applied 17:17:04Z to 17:17:17Z; re-plan clean.
- Verification: `/health` R244 on the three services; both origins serve R244; the reports route answers 401 without a token and stored Muse's next reports (group monitor, acknowledgments, new payment check); no ERROR log; both new queries answer in the live Grafana with no value yet.
- Evidence (private): `promotion-packages/r244p/` in the operator bucket; receipt `promotion-receipts/R244-prod-receipt.json`.

## Tag record
Tag `R244` on `69937fe5fc26d73529e1b6ea6024d22db0072f99`, created by the Release tag workflow ([run 51632879183](https://github.com/welct0407/MW-Credit-App/actions/runs/51632879183)).

## Closure records
R244 Released, R245 Open, next unused R246. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `69937fe5`: `Change Logs/CHANGE_NOTES_R241_PENDING_EXPENSES_BY_PAYEE_2026-12-23.md`.
