# Change notes — R239 faster slip to acknowledgment (agent part), 23 December 2026

## Purpose
Owner instruction of 23 December 2026: review and optimize the time from a slip landing on Instagram (group or direct message) to its acknowledgment. This note covers the integration agent, up to the posted payment. The acknowledgment is sent by the owner's messaging tool (Meta Muse), outside this repository. Batch state: built and tested, not deployed.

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
- Timing of the changed cycle in PROD: needs the deployment. Expected idle run: a few seconds.
- The poll at its new pace against Meta.

## Recovery
`deploy-runtime.py rollback --commit <package before R239>` and reinstall the saved copy of the former timer, then `systemctl daemon-reload` and restart the timer. No data changes.

## Open questions
- Direct-message slips get no automatic acknowledgment (owner decision of 16 December 2026). Whether that stays is the owner's choice.

## Remaining work
- Owner authorization for PROD, then the same measurements after it.
- A forwarder's direct message waits up to 180 s for its group copy (`receipt_forwarder_dm_twin_wait_seconds`); shorten it only after the faster poll is measured.
- The owner's messaging tool: its five-minute schedule and run time.
