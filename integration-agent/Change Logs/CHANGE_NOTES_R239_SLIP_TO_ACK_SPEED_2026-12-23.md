# Change notes — R239 faster slip to acknowledgment (agent part), 23 December 2026

## Purpose
Owner instruction of 23 December 2026: review and optimize the time from a slip landing on Instagram (group or direct message) to its acknowledgment. This note covers the integration agent, up to the posted payment. The acknowledgment is sent by the owner's messaging tool (Meta Muse), outside this repository. Batch state: Released to PROD on 23 December 2026 (PR #506, tag `R239`).

Baseline, read-only in PROD on 23 December 2026 (seconds; automatic payments):

| Step | Group slips, 30 days (263) | Group slips, 7 days (61) | Direct messages, 7 days (24) |
| --- | --- | --- | --- |
| Sent to captured, median / p90 | 39 / 64 | 39 / 65 | 15 / 50 |
| Captured to planned, median / p90 | 40 / 122 | 53 / 86 | 60 / 335 |
| Planned to posted, median / p90 | 2 / 4 | 2 / 5 | 3 / 3 |
| Sent to posted, median / p90 | 84 / 182 | 94 / 147 | 100 / 367 |

- An idle receipt run took a median 34 s (p90 54 s, 1,461 runs in 24 hours) and runs filled 65% of the day, so a new slip usually waited for one. One idle run made 2,645 journal calls: 1,818 were one lookup per closed review, twice (909 reviews), and 559 one or two lookups per Reviewer reply (314). The number grows with every payment.
- The group poll started about every 71 s.

## Changes
- `review_cycle.py`: `notify` reads the reserved results once; `decide_replies` reads the answered messages, the requests and the acknowledged hold replies once. What is posted, asked, sent or skipped is unchanged.
- `systemd/mw-conversation-poll.timer`: 15 s after the previous run (was 1 min), `AccuracySec=1s`. This file is installed by hand (Operations).
- No SQL, switch, catalogue, configuration or permission change.
- Tests: `test_review_cycle` (an idle run makes the same number of journal statements with 3 or 43 more closed reviews; it fails on the former code, 142 against 22), `test_postgres_state` (the stream filter and the OR), `test_systemd_units`.
- Documents: Receipts, Conversation poll, Operations, README, Development changes, Release tracker.

## Checks
| Command | Result |
| --- | --- |
| All agent test modules (`python3 -m unittest`, in parallel) | Pass; the modules that need pinned packages were run in a virtual environment from `requirements.lock` |
| `tests.test_postgres_state`, `tests.test_notice_acknowledgement`, `tests.test_receipt_audit_postgres` on a disposable PostgreSQL 18 cluster | Pass, 64 tests |
| The new reads against PROD, read-only | Each returns in one round trip; request message ids are unique; 245 of the 247 replies to a request are recognised as handled |
| `ruff check --no-cache integration-agent` | Pass |

## Not run
- Real slips on the new version: none had arrived when this record was written; the same measurement follows.

## Recovery
`deploy-runtime.py rollback --commit 65b19a9a6c3afad3c9a00aff332afbe8d0190359` returns the agent to the R238 package. For the direct-message wait alone, `config-only-change.py restore --tag dm-wait-off-20261223` (only while no later configuration change has been made; otherwise set the key back to 180). For the timer, install `/root/mw-conversation-poll.timer.pre-r239` back to `/etc/systemd/system/mw-conversation-poll.timer`, then `systemctl daemon-reload` and restart it. No data changes.

## Open questions
- Direct-message slips get no automatic acknowledgment (owner decision of 16 December 2026). Whether that stays is the owner's choice.

## Remaining work
- The same measurements on real slips, and owner acceptance of R239.
- The next forwarded direct-message slips, measured without the group-copy wait (below).
- The owner's messaging tool: its five-minute schedule and run time.

## PROD promotion record (main session, 23 December 2026 UTC)
Owner instruction: "Release R239 to PROD". Integration agent and one timer file only. Schema V173, read, command, chat, notify, jobs, PWA Hosting, catalogue revision 51, agent schema V16 and configuration switches unchanged; no DEV step (DEV has no agent).
- Freeze: `main` `65b19a9a6c3afad3c9a00aff332afbe8d0190359` (PR #506, tested head `7d0d8a35`, identical tree); baseline R238 `67385b7e`.
- CI evidence on `7d0d8a35`: `Development checks result` success (run 51250989783; lint, check, e2e and terraform skipped, not affected); agent `test` and `lab` success (run 51250989842).
- Agent on `vm-mw-credit-agent`: freeze 04:57:30Z (rollback runtime `runtime-20261223T045730890578Z`), installed 04:57:52Z, activated 04:58:05Z; no unit changed by the helper. The new `mw-conversation-poll.timer` was installed by hand in the same window. The workers were paused for 35 s. The temporary operator file (one-hour token) was removed.
- Verification to 04:59:37Z: receiver ready on R239, no failed unit, receipt cycle, conversation poll, audit relay and group chat summary completed, host monitor healthy for receipts, polling, token and receiver.
- First timings (few runs): idle receipt run about 4 s (median 34 s before; the first run after the restart took 20 s), started about every 24 s; group poll about 8 s, started about every 23 s (71 s before).
- Cost, from one day of Cloud Monitoring: about 2,000 more short app-service requests a day on about 46,000; well under one US dollar a month. The VM and database prices are fixed.

## Direct-message wait switched off (configuration only, 23 December 2026 UTC)
Owner instruction: "Remove DM wait". `receipt_forwarder_dm_twin_wait_seconds` 180 to 0 in PROD, nothing else.
- Why: the wait (R227 B3) only keeps the group origin of a slip that the forwarder sends twice, so its acknowledgment needs no manual approval. It is not the duplicate-payment protection; that is the image and bank-reference check, unchanged. Of 347 forwarded direct messages in 90 days, 328 had no group copy. Since it was switched on, 12 forwarded slips were posted (automatic ones a median 222 s from sent to planned, 51 s before) and 2 yielded to a group copy. Before it, 8 slips since 1 November were sent by direct message and then in the group; each was posted once.
- Effect: a slip sent both ways is normally posted from the direct message, and its group copy becomes `DUPLICATE`; the owner approves that acknowledgment.
- Applied 12:52:39Z to 12:52:44Z by `config-only-change.py apply --tag dm-wait-off-20261223` on the R239 package (configuration sha `31d09a78...` to `51c344b5...`): `check` true, receiver, recognizer and chat relay R239, all triggers resumed; receipt cycle, group chat summary and audit relay completed afterwards.

## Tag record
Tag `R239` on `65b19a9a6c3afad3c9a00aff332afbe8d0190359`, created by the Release tag workflow ([run 51251869668](https://github.com/welct0407/MW-Credit-App/actions/runs/51251869668)).

## Closure records
R239 Released, R240 Open, next unused R241. No change note left the retention window. Component versions rendered from the tag.
