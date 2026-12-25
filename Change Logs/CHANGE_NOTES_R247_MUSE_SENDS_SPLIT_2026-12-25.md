# Change notes — R247 Muse sends and other messages, 25 December 2026

## Purpose
The R244 bars show how many of Instagram's 30 send calls each account used in 24 hours. Muse's count also held messages typed by hand in the Instagram app, which do not use that limit: on 25 December 2026 the daily account read 21, of which 13 were Muse's and 8 were sent by hand (confirmed by the owner). Instagram does not say how a message was sent, so the two kinds are now shown apart. Batch state: built and tested, not deployed.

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

## Not run
- A real report with the new field: Muse does not send it yet.
- A look at the three tiles in a signed-in browser.
- DEV deployment: DEV has no Muse routes.

## Recovery
Command service: the previous image. Grafana: the files of the previous commit. Muse must stop sending `otherMessages24h` before the command service goes back, because an unknown field refuses the whole report.

## Open questions
None.

## Remaining work
- Deployment on the owner's instruction: command service, then Grafana.
- Then Muse sends its own sends in `sendCalls24h` and the rest in `otherMessages24h`. Until then the bars keep the combined count and the new tile reads "No report".
