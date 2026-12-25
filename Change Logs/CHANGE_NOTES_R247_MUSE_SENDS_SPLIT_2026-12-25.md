# Change notes — R247 Muse sends and other messages, 25 December 2026

## Purpose
The R244 bars show how many of Instagram's 30 send calls each account used in 24 hours. Muse's count also held messages typed by hand in the Instagram app, which do not use that limit: on 25 December 2026 the daily account read 21, of which 13 were Muse's and 8 were sent by hand (confirmed by the owner). Instagram does not say how a message was sent, so the two kinds are now shown apart. Batch state: Released to PROD on 25 December 2026 (PR #523, tag `R247`).

## Changes
- **Muse reports** (`services/muse/report.mjs`, command service): the optional field `otherMessages24h: {ack, daily}`, whole numbers or null, on a report of any job, written as `other_messages_24h:ack` and `other_messages_24h:daily`. `sendCalls24h` is read as before and is meant to hold only the sends in Muse's job records. No table, database access or permission change.
- **Grafana** `mw-agent`: panels 53 and 54 (the bars) are narrower and say what they count; new panel 55 "Muse · other messages 24 h" beside them, without a colour. The rows Agent workers and Connectivity move down by 1. `DASHBOARD_RELEASE` is `R247`.
- Tests, the dashboard guide, the operating reference and the release records.

## Checks
| Command | Result |
| --- | --- |
| `node --test tests/unit/muse-report.test.mjs` | Pass |
| The scripts of `npm run test:monitoring`, `npm run typecheck`, `npx biome lint` on the changed JavaScript | Pass |
| `npm run check:docs` | Pass, 0 failures |
| PR #523: `Development checks` 51738537101 and Database migrations 51737746980 | Pass; e2e by evidence from run 51673396987 (identical inputs) |

## Not run
- A real report with the new field: Muse does not send it yet.
- A look at the three tiles in a signed-in browser.
- DEV deployment: DEV has no Muse routes.

## Recovery
Command service: the previous image. Grafana: the files of the previous commit. Muse must stop sending `otherMessages24h` before the command service goes back, because an unknown field refuses the whole report.

## Open questions
None.

## Remaining work
- Muse sends its own sends in `sendCalls24h` and the rest in `otherMessages24h`. Until then the bars keep the combined count and the new tile reads "No report".
- Owner acceptance.

## PROD promotion record (main session, 25 December 2026 UTC)
Owner instruction: "Release R247 to PROD". No SQL, financial write, forced notification or job run.
- Freeze: `main` `899d2e4f664124403c8faf09f995020829e349a5` (PR #523, tested head `9fe4d0f0`, identical tree), 25 December 2026 about 06:26Z; baseline R246 `cc596e84`. Schema V176 read back at 06:27:05Z.
- Services: Cloud Build `0e8b81ee`; saved plan 0 add, 3 change (read, command and chat image), 0 destroy, applied 06:28:25Z to 06:28:59Z; re-plan clean; notify and jobs unchanged.
- Grafana: saved plan 0 add, 5 change, 0 destroy, applied 06:29:44Z to 06:29:57Z; re-plan clean.
- Hosting: generic-v1 kind, `--check` passed before and after the services, applied 06:30:25Z to 06:31:12Z. The app itself is unchanged.
- Verification: `/health` R247 on the three services; both origins serve R247; the reports route answers 401 without a token and answered 200 to Muse's next three reports; no ERROR log; the three queries answer in the live Grafana (ack 6, daily 22, both still the combined count; no value yet on the new tile).
- Evidence (private): `promotion-packages/r247p/` in the operator bucket; receipt `promotion-receipts/R247-prod-receipt.json`.

## Tag record
Tag `R247` on `899d2e4f664124403c8faf09f995020829e349a5`, created by the Release tag workflow ([run 51740129372](https://github.com/welct0407/MW-Credit-App/actions/runs/51740129372)).

## Closure records
R247 Released, R248 Open, next unused R249. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `899d2e4f`: `Change Logs/CHANGE_NOTES_R244_MUSE_SEND_CALLS_2026-12-25.md`.
