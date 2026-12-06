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
| CI on PR #450 head `4b11b64`: `Development checks` run 47667153667 and agent run 47667153760 (`lint`, `test`, `lab`, the PostgreSQL lab suites skipped locally) | All success, `Development checks result` success; `main` `2478b3b0` is the merge of that head |
| `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check` (closure batch) | 0 failures, 0 warnings; render ok (R214) |

Chase's notes, accepted: (1) the agent abandons a request after 20 s and the server's own budget is about 19 s, and the STALE settle comes at least one 20 s cycle later; the Cloud Run timeout (55 s) is looser, so a request stuck in a cold start could in theory commit after the settle's reads. That is still one payment: the settle only labels it, it never sends. (2) `test_r214_payment_recorded_by_hand_between_attempts` passes on the base source too; it guards the existing duplicate check. STALE counts as `manual_in_app` in `monitoring.receipt_ftr_daily_v1` (V15).

## Not run
The PostgreSQL lab suites (85 skipped locally); the pull request's agent CI ran them. No DEV step (no DEV agent), no backup or migration, no authenticated PROD financial write.

## Recovery
Roll the agent package back with `deploy-runtime.py rollback` to the previous package (installed commit `6f6bea99`, R205). No database, catalogue or command-service state changes, so nothing else needs reverting. A review moved to STALE `PAYMENT_ALREADY_RECORDED` stays STALE; its payment is the one already in Payments.

## Open questions
None.

## Remaining work
- Owner acceptance of R214 is pending; it goes into the next closure or product pull request.

## PROD promotion record (Forge, 6 December 2026 UTC)
Authority: owner, 6 December 2026, "Fix the agent and push all the way to prod", then "After that, clear the queue" (relayed by the orchestrator). Target verified: project `clever-oasis-508610-n7`, VM `vm-mw-credit-agent` (zone `asia-southeast1-a`, service account `mw-integration-agent@…`), the 5432 proxy on `mw-credit-pg-20261017`, database `mw_agent`. Reached from a cloud session through `mw-debian-ssh` (IAP, `codex-cloud`). There is no DEV agent, so there is no DEV step.
- Package: `main` `2478b3b07370df0f4469267fd98ccda64c55a36a` (merge of PR #450, head `4b11b64`; CI runs 47667153667 and 47667153760). Before: `6f6bea99` (R205), catalogue revision 51, agent schema V16.
- Pre-check (read-only, before the deploy): for review `f9b1c919…` the installed `payment_match.check` raised `PAYMENT_ALREADY_RECORDED`; one payment matched the slip's reference, and its status, borrower, amount, date and account all matched.
- No backup: no migration, no catalogue, unit or command-service change.
- Checkout: `update-from-github.sh` to `2478b3b0`. Dry run with the schema check: changed modules `receipt_api.py` and `review_cycle.py` only; units unchanged; ancestry ancestor; catalogue 51 live and in the repository; agent schema applied through V16, nothing missing or drifted. The schema check used a temporary root-only operator file (`postgres` on `mw_agent` through the 5432 proxy; the password was piped from Secret Manager `mw-credit-ops-cloudsql-postgres-admin` and never printed). It was created at 15:37:21Z and shredded at 15:39:03Z.
- Deploy: freeze `--release R214` 15:37:43Z (rollback dir `runtime-20261206T153744929669Z`, metadata sha256 `c970d671…7692`); install 15:38:15Z (no unit changed or removed); activate 15:38:40Z to 15:38:54Z (probe `11a2afd4-…`), with all ten paused triggers resumed. `--release` was given to freeze but not to activate, so activate wrote `code_release` as absent. Setting the label then took a config-only change, `config-only-change.py apply --tag r214-release` 15:39:48Z to 15:40:08Z, which changed only `code_release` = `R214` (backup `/root/config.json.pre-r214-release`, `check` ok). The receiver, recognizer and chat relay then reported release R214 on commit `2478b3b0`. Lesson: pass `--release` to `activate`.
- Read-back: `/ready` ready, `code_version` `2478b3b0`; 0 failed units; receipt cycles since 15:38:50Z ran with `"failures": []`; the `receipt-cycle` heartbeat is on `2478b3b0`.
- Queue: no manual write. In the first R214 cycle, review `f9b1c919…` went from UNKNOWN to STALE with `detail` `PAYMENT_ALREADY_RECORDED`, keeping its `payment_id`. The STALE result notices to both Reviewers were accepted on Instagram at 15:39:34Z and 15:39:36Z. No review is left in UNKNOWN or POSTING. Command service `mw-credit-app-command-prod` received no `POST /internal/agent/receipt-payments` from 15:38Z, and no request or log line carried that review's request id.
- Monitoring: `receipt_pipeline` `unconfirmed_postings` reads 0 at 15:40:50Z (1 from 10:12Z). Component `receipts` health reads 1 at 15:40:50Z; it was 2 (Degraded) before and 0 during the freeze sample at 15:38:32Z. The Grafana rule "MW | Debian component unhealthy" had `receipts` Alerting since 10:18:30Z. At the 15:40:30Z evaluation `audit_relay`, `daily_jobs` and `polling` were also Pending, from the freeze sample. From the 15:42:30Z evaluation the rule has been inactive with no instance outside Normal, so `receipts` is resolved.
- Rollback: `deploy-runtime.py rollback --commit 2478b3b07370df0f4469267fd98ccda64c55a36a` restores `6f6bea99` from the rollback dir above, which is the config from before the `code_release` edit. A review moved to STALE stays STALE.
- Tag: `R214` (annotated tag object `2b6432a70d3a72dc5ab85a0558072cc0d85abea9` on `2478b3b07370df0f4469267fd98ccda64c55a36a`, tagged 15:58:15Z), Release tag workflow run 47670098250 (success; GitHub Release R214 published).
- Component versions: integration agent R214 (changed; catalogue revision 51); read, command, chat and schema (V164) R213; PWA R211; notify and jobs R202; Grafana dashboards R204; Metabase reports R190. `render --write` and `render --check` ok (R214). `drift --env prod` (public facts only): drift 1, unverified 7. The drift is the PWA (build-version says R213 while the frontend last changed in R211, the generic kind's release label, as in R212 and R213); the agent is unverified by the tool because `/ready` is credentialed, and Forge's read-back above shows `/ready` on `2478b3b0` with release R214.

## Closure prune (Dewey, 6 December 2026)
Deleted in the R214 closure pull request; Git keeps them, and every inbound link now points at commit `2478b3b0`:
- `Change Logs/CHANGE_NOTES_R211_PAYMENT_ACCOUNT_PROPOSAL_2026-12-05.md` (outside the retention window: R214, R213 and R212 are the three most recent Released). It cited no `project/outputs` evidence; links from the release tracker, `database/README.md`, `docs/Development_Read_Service.md`, the PWA data model overview, the Development changes and the Environment Inventory were repointed.
- The R211 follow-up row of `project/Documents/Development_Changes.md` (the R214 Open row became the R215 Open row and an R214 follow-up row). Its open items (the dictionary records of V162 not yet captured; known limitations R211-C-1, R211-C-2, R211-C-5, R211-UX-1) remain only in the pruned note and the R211 tracker row.
