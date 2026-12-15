# Change notes — consecutive slips of one borrower are planned from posted balances, 15 December 2026

## Purpose
Two validated slips of one borrower (Fay, two 50 baht slips, 13 December 2026) were planned in one cycle against the same balances as Lump Sum and auto-approved; the second then failed. R218 plans the second slip after the first has settled. Part of [R218](../../Change%20Logs/CHANGE_NOTES_R218_CONSECUTIVE_RECEIPTS_AND_LUMP_SUM_REBATE_2026-12-15.md).

## Changes
- `src/mw_integration_agent/review_cycle.py`: `IN_FLIGHT` (APPROVED, POSTING, UNKNOWN); `in_flight()` keeps a job VALIDATED while the same borrower has such a review; `drain()` runs up to `DRAIN_PASSES` (3) extra plan-and-post passes for deferred or re-planned slips; a `PROPOSAL_FACTS_CHANGED` on an approved review calls `ReviewStore.replan` instead of ending STALE; jobs are read in `created_at, id` order.
- `src/mw_integration_agent/partner_review.py`: `ReviewStore.replan` supersedes an approved, never-submitted review (`payment_id` null) and re-queues the job once; details `AUTOMATIC_PAYMENT_REPLANNED` and `APPROVED_PAYMENT_REPLANNED`; `CORRECTED_DETAILS`; `_requeue` shared with the recheck.
- `src/mw_integration_agent/review_app.py`: the "Updated request" flag uses `CORRECTED_DETAILS`.
- `src/mw_integration_agent/review_proposal.py`: an Overpayment is proposed as Lump Sum only when not above the amount due (else an options request); the close proposal's rebate default is pending (R218 owner decision).
- Duplicates and replays are unchanged. A held job stays VALIDATED, so `receipt_health` may count it after 600 s; an UNKNOWN review holds later slips of that borrower.
- No new service, unit, secret or configuration; the service catalogue and manifest need no entry. `docs/PARTNER_REVIEW.md` describes the behavior.
- Tests: `test_review_arrears`, `test_review_cycle`, `test_partner_review`, `test_payment_match`, `test_review_proposal_options`, `test_review_close`, `test_review_settle`, `test_receipt_transport_retirement_independent`.

## Checks
| Command | Result |
| --- | --- |
| focused integration-agent pytest | Pass, 284, Byte, uncommitted tree on `59f0f1e` |
| full integration-agent unittest | At its baseline; errors are environment-only, Byte |
| `ruff` | Pass, Byte |
| Chase review and reproduction | Pass, no defects: agent pytest 226 pass on 8 files, ruff clean; two 50 baht slips with one due charge give the second a PENDING Overpayment review, never STALE; two and four slips with matching due charges all POST with distinct request ids. Residual: nothing times out an UNKNOWN hold automatically (`receipt_health` alerts it) |

## Not run
Not deployed to `vm-mw-credit-agent`; no real slip or PROD journal was read (no GCP sign-in in the build session).

## Recovery
Revert the R218 code commit; the agent package deploy then follows the existing agent rollback in [Operations](../docs/OPERATIONS.md).

## Open questions
None.

## Remaining work
A check of the next real consecutive slips (the agent is deployed; see below).

## PROD deployment (Forge, 15 December 2026 UTC)
Deployed to `vm-mw-credit-agent` at `d83530b8` (main merge of PR #458) from `2478b3b0` (R214): freeze `--release R218` 14:34:12Z, install 14:34:47Z (no unit change), activate 14:35:11Z to 14:35:23Z; `/ready` release R218 on `d83530b8`; catalogue revision 51 and agent schema V16 unchanged. The second 50 baht slip of 13 December 2026 ended STALE with `PROPOSAL_FACTS_CHANGED` and no payment, as diagnosed. Rollback: `deploy-runtime.py rollback --commit d83530b80209f06640654ef237ed98d0a7c697e9`. Details: [R218 PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R218_CONSECUTIVE_RECEIPTS_AND_LUMP_SUM_REBATE_2026-12-15.md#prod-promotion-record-forge-15-december-2026-utc).
