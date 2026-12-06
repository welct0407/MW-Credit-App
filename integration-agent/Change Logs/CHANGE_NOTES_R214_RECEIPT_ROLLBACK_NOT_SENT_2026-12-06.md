# Change notes — R214 agent: receipt 503 rollback is "not sent" and UNKNOWN reconciliation, 6 December 2026

## Purpose
Agent fix for the 6 December 2026 receipt incident. Owner decision of 6 December 2026: "Fix the agent and push all the way to prod", then "After that, clear the queue".

Incident: at 10:12:17Z an automatic Lump Sum post (`POST /internal/agent/receipt-payments`) got HTTP 503 `{"error":"receipt_unavailable"}`. Cloud SQL showed `Analytics refresh is busy; sync and retry` raised inside `pwa_submit_agent_receipt_v1` (through `flush_business_history` and `refresh_daily_analytics_scoped`) before COMMIT, so nothing was recorded. The agent treated every non-401/403 503 as `RECEIPT_API_OUTCOME_UNCERTAIN` and the review went UNKNOWN; the status route answered `unresolved` every cycle (222 polls by 13:40Z), so `unconfirmed_postings` stayed 1, receipts showed Degraded and the Grafana rule "MW | Debian component unhealthy" (receipts) fired from 10:18Z. The owner recorded the payment by hand. It was the first "Analytics refresh is busy" in 30 days.

## Changes
- `integration-agent/src/mw_integration_agent/receipt_api.py`, `review_cycle.py`: `receipt_api.call` raises not-sent `RECEIPT_API_NOT_SENT_503` only for a POST (no request id) to `receipt-payments` or `loan-closes` answering 503, `application/json`, body exactly `{"error":"receipt_unavailable"}` or `{"error":"close_unavailable"}` (at most 1 KiB), through the new helper `unavailable(error, method, request, route)`; the media type is compared without parameters (`application/json; charset=...` also counts), duplicate JSON keys are refused and a body read failure stays uncertain; the command service emits these only before COMMIT (`runtime.mjs`). Everything else stays uncertain: `outcome_unknown`, non-JSON or Google front-end 503, GET 503, other 5xx, 409, 429, timeouts. The review returns to APPROVED with the same deterministic request id and full re-validation, including the `payment_match` duplicate guard; retry after 60 seconds on the first `RECEIPT_API_NOT_SENT_503`, 900 seconds on a repeat and for any other not-sent code.
- UNKNOWN reconciliation (`pwa:` key, non-close review): status exactly `{kind:'unresolved'}` and `payment_match` finds exactly one Posted payment with the slip's reference, borrower, amount, date and account (`PAYMENT_ALREADY_RECORDED`) moves the review to STALE, `detail` `PAYMENT_ALREADY_RECORDED`, `payment_id` kept, nothing sent. A database read fault in the duplicate lookup leaves the review UNKNOWN and records an execution failure, so the run fails visibly. The existing STALE result notice and wording apply; the first-time-right count treats it as manual in-app. This is the one exception to "unresolved stays UNKNOWN" and it also clears the review stuck since 10:12Z once deployed. Close reviews, `igr:` keys and status outages are unchanged.
- Files (Byte): `integration-agent/src/mw_integration_agent/receipt_api.py`, `integration-agent/src/mw_integration_agent/review_cycle.py`; tests `integration-agent/tests/test_receipt_api.py`, `integration-agent/tests/test_review_cycle.py`, `tests/unit/agent-receipt-command.test.mjs`.
- No command-service change, no migration, no catalogue revision bump (stays 51), no message text change.
- Records: [Shared receipt payment API](../docs/SHARED_RECEIPT_PAYMENT_API.md), [Partner review](../docs/PARTNER_REVIEW.md), [Monitoring handover](../docs/MONITORING_IMPLEMENTATION_HANDOVER.md), [Development changes](../../project/Documents/Development_Changes.md).

## Checks
| Command | Result |
| --- | --- |
| `ruff check --no-cache integration-agent` (ruff 0.16.9; CI pins 0.16.8) | All checks passed |
| `python -m unittest discover -s tests` in a venv built from `requirements.lock` like CI | 1273 run, OK, 85 skipped (PostgreSQL lab suites) |
| `node --test tests/unit/agent-receipt-command.test.mjs` | 11 of 11 passed |
| `biome lint` on that file | Clean |
| `npm run check:docs` | 0 failures, 0 warnings |
| Chase: adversarial review of the diff against Archie's plan; the new tests run against the base source | No blocker or should-fix. the new 503 retry, other-not-sent 15-minute and UNKNOWN to STALE tests in `test_review_cycle` fail on the base source and pass with the fix (the `test_receipt_api` base run stopped at an import error, so its exact-503 cases were not shown failing on base); `*_unavailable` is emitted only before COMMIT (`services/agent-receipts/runtime.mjs`); docs match the code |
| Pull request CI (`Development checks`, `Agent tests`) | See the pull request |

Chase's notes, accepted: (1) the agent abandons a request after 20 s and the server's own budget is about 19 s, and the STALE settle comes at least one 20 s cycle later; the Cloud Run timeout (55 s) is looser, so a request stuck in a cold start could in theory commit after the settle's reads. That is still one payment: the settle only labels it, it never sends. (2) `test_r214_payment_recorded_by_hand_between_attempts` passes on the base source too; it guards the existing duplicate check. STALE counts as `manual_in_app` in `monitoring.receipt_ftr_daily_v1` (V15).

## Not run
The PostgreSQL lab suites (85 skipped locally); the pull request's agent CI runs them.

## Recovery
Roll the agent package back with `deploy-runtime.py rollback` to the previous package (installed commit `6f6bea99`, R205). No database, catalogue or command-service state changes, so nothing else needs reverting. A review moved to STALE `PAYMENT_ALREADY_RECORDED` stays STALE; its payment is the one already in Payments.

## Open questions
None.

## Remaining work
Agent deploy to PROD (Forge), then clearing the stuck UNKNOWN review through the new reconciliation (owner: "After that, clear the queue"); confirm `unconfirmed_postings` returns to 0 and the Grafana rule resolves. Owner acceptance goes into the next closure or product pull request.

## PROD promotion record (Forge)
TBD (Forge): authority, target verification, package commit, deploy and read-back, clearing the queue, Grafana alert state.
