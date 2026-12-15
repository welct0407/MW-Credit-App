# Change notes — R218 consecutive receipts and lump-sum closure rebate, 15 December 2026

## Purpose
R218 merges two items. (A) Two consecutive receipts for the same borrower: the second one failed (Fay, two 50 baht slips, 13 December 2026). (B) A referral rebate on a lump-sum loan closure offset the referrer's coming charges automatically (Ton's loan closed 13 December 2026; a 350 baht offset to Ying for 13 to 19 December was reversed manually by Will); every close now books the rebate as a pending payment.

Authority: owner instruction of 15 December 2026 (Asia/Bangkok) opening R218 with these two items; item B design decisions answered in chat the same day. Production promotion is not yet authorized. Team: Archie (design and root cause), Byte (implementation), Chase (adversarial review and checks-table audit), Dewey (records), Echo (visual check), Forge (infrastructure, deployment). Status: in development on branch `claude/practical-shannon-ibipux`, baseline `59f0f1e`; not released.

## Changes
- Item A root cause (confirmed in code, not against PROD, because the build session has no GCP sign-in): the Instagram agent planned every validated slip in one cycle against the same balances. Fay's two 50 baht slips were both planned as Lump Sum and auto-approved; the first posted and the second hit `PROPOSAL_FACTS_CHANGED`, went STALE and produced no request. In the separate-cycle variant, an approved Lump Sum above the amount due ended `selection_unavailable` and then MANUAL_REQUIRED.
- Item A fix, `integration-agent/src/mw_integration_agent/review_cycle.py`, `partner_review.py`, `review_app.py`, `review_proposal.py`: a job stays VALIDATED while the same borrower has an APPROVED, POSTING or UNKNOWN review (`in_flight`); a bounded `drain` of 3 extra passes plans the deferred slips after the earlier one settles; an approved, never-submitted review that hits `PROPOSAL_FACTS_CHANGED` is superseded and planned again once (`ReviewStore.replan`), with the new details `AUTOMATIC_PAYMENT_REPLANNED` and `APPROVED_PAYMENT_REPLANNED` (the latter shows "Updated request"). Within the amount due the slip posts again; beyond it the slip becomes an options request, and an Overpayment is proposed as Lump Sum only when it is not above the amount due. Duplicates and replays are unchanged. Byte's notes: a held job stays VALIDATED, so `receipt_health` may count it after 600 s; an UNKNOWN review holds later slips of that borrower. See the [integration-agent note](../integration-agent/Change%20Logs/CHANGE_NOTES_R218_CONSECUTIVE_SLIPS_REPLAN_2026-12-15.md).
- Item B decisions (owner, 15 December 2026): (1) every close books the rebate as a pending payment; (2) allocation uses the R129 pending rebate plus new shortcuts "Offset to their loan" (referrer page) and "Allocate" (close result), which open Pay rebates preset to the amount due, capped at the pending amount; (3) a referrer with no loan or no charges keeps the rebate pending; (4) forward only, no backfill (Ton's 350 baht was reversed manually by Will).
- Item B database: `database/migrations/V166__rebate_close_pending.sql` (`rebate_close_pending`, functions only): `create_referral_rebate` loses the V124/V131 automatic offset for a close through the manual or agent receipt command; owner, security, volatility, configuration and ACL are proved unchanged; no table, column, trigger or data change. The explicit Loan Close offset (`pwa.rebate_offset`, R111) still works. `database/current/public-functions.sql` regenerated; the offsets V124/V131 already posted stay as they are.
- Item B PWA and command: `apps/pwa/src/LoanClose.tsx` (pending preselected, "Allocate" after a close), `ReferrerRecords.tsx` ("Offset to their loan" per unpaid rebate, `initialPay`), `RebateSettlementForm.tsx` (opens preset through `settleStart`), `referrer-text.ts` (`closeRebatePath`, `settleStart`), `SelectedCharges.tsx`, `live-style.css`; `services/payment-command/store.mjs`; `services/chat/assets/conversation-business-rules.md` and `schema-digest.json`. Agent close proposals now say "pending to <referrer>" (`review_proposal.py`).
- Echo findings, codes as given by Echo: RBT-UX-1 to RBT-UX-4 done; RBT-UX-5 deferred as an owner decision; RBT-UX-6 to RBT-UX-8 (scroll to top, one wording, amount help) found later and done by Byte; RCPT-UX-1 to RCPT-UX-5 not applicable, because the PWA has no same-day block and the fix is agent-side.
- Forge limitation: no GCP sign-in in this session, so no DEV or PROD read, deployment or dictionary capture was done; the root cause of item A is from code reading and the tests, not from PROD journals.
- Records: this note, the integration-agent note above, `project/Documents/Release_Tracker.md` and `Development_Changes.md` (R218 rows), `Solution_Design.md`, `PWA_Data_Model_Overview.md`, `database/README.md` (V166), `integration-agent/docs/PARTNER_REVIEW.md`.

## Checks
| Command | Result |
| --- | --- |
| biome lint and typecheck | Pass, Byte, uncommitted tree on `59f0f1e` |
| `npm test` | Pass, 1577, Byte, uncommitted tree on `59f0f1e` |
| rebate unit test (`tests/unit/rebate-settlement.test.mjs`) | Pass, 20/20, Byte |
| `ruff` (integration agent) | Pass, Byte |
| focused integration-agent pytest (review cycle, arrears, close, settle, partner review, payment match, proposal options) | Pass, 284, Byte |
| full integration-agent unittest | At its baseline; the errors are environment-only, Byte |
| `Test-MigrationsCloud --sql-only` | Pass, 166 migrations, Byte |
| integration rebate-offset | Pass, 16/16, Byte |
| integration pay-forward | Pass, 7/7, Byte |
| integration settlement | Pass, 12/12, Byte |
| integration rollover | Pass, 3/3, Byte |
| touched Playwright specs (`pay-forward`, `rebate-offset`, `referrers`) on desktop-chromium | Pass, Byte |
| Chase adversarial review | Pass, no defects. `Test-MigrationsCloud --sql-only` 166 ok with `database/current` matching; the 7 SQL test files pass on a disposable PostgreSQL 18; integration settlement 12/12 and rollover 3/3 (rebate-offset and pay-forward passed, counts not read); agent pytest 226 pass on 8 files, ruff clean; rebate unit 20/20; tsc clean |
| Chase agent reproduction | Pass: two 50 baht slips with one due charge give the second a PENDING Overpayment review, never STALE; two and four slips with matching due charges all POST with distinct request ids |
| Chase Ton scenario (disposable database) | Pass: rebate pending in full, no `ro122` payment or `system.rebate-offset` journal row, a 50 baht offset pays one day, Cash Ledger reconciles |
| Chase iPhone WebKit | Pass: 3 specs, 47 pass, 1 already skipped |
| Echo visual check | Pass: RBT-UX-1 to RBT-UX-4 on iPhone WebKit, preview and footer fit; new RBT-UX-6 (should, scroll to top), RBT-UX-7 (could, one wording) and RBT-UX-8 (could, amount help), all done by Byte |
| Byte follow-up (RBT-UX-6 to 8) | Pass: lint, typecheck, unit 20/20; `rebate-offset-independent` and `referrers-independent` 76/76 on desktop-chromium and mobile-webkit, Allocate click covered |
| `npm run check:docs` | Pass, 0 failures, 0 warnings, Dewey |
| PR `Development checks` | Pending |

## Not run
No DEV or PROD check, deployment, migration apply, backup or read (no GCP sign-in). The wide browser suite is left to the pull request's `Development checks`. Not verified: item A against the real PROD journals, and V166 against a populated DEV or PROD copy. The Data Dictionary routine entry for `create_referral_rebate` is not changed, because the dictionary records `loan_manager_prod` only and V166 is not applied there. Residual risk (Chase): nothing times out an UNKNOWN hold automatically; `receipt_health` alerts it.

## Recovery
Revert the R218 code commits (baseline `59f0f1e`). Before V166 is applied nothing in a database changed. After it, a later migration restores the V124/V131 branch from the V165 body of `database/current/public-functions.sql`; do not edit V166.

## Open questions
- RBT-UX-5, deferred by Echo as an owner decision.
- Authorization to promote R218 to DEV and PROD, including V166.

## Remaining work
- Forge DEV deployment and evidence; PROD promotion on owner instruction.
- After V166 reaches PROD: refresh the `create_referral_rebate` dictionary entry through the targeted capture.
- Owner acceptance of R218.
