# Change notes — R238 a slip that matches several loan payoffs, 23 December 2026

## Purpose
Owner question and instruction of 23 December 2026: why a held slip gave no option to close the loan, then "Build the tie fix". The slip equalled the payoff of two open loans of the same size with today's interest paid, and the agent held it as `LOAN_CLOSE_AMBIGUOUS` before the close choices of R181 were built. It was the first such hold. Batch state: Released to PROD on 23 December 2026 (PR #504, tag `R238`).

## Changes
- `review_proposal.py`: with `loan_settle_options_enabled` on, a slip dated today that equals the payoff of several loans becomes the options request when each of those loans has its own close choice for the whole remainder (`closes_each`). Otherwise it is held as before. One match, a Lump Sum, arrears and the automatic-payment rule are unchanged; a tie never posts without the Reviewer's choice.
- No change to the request wording, reply codes, posting command, SQL, switches, catalogue (revision 51) or PWA: the choices use codes `4 1`, `4 2` as since R181.
- Tests: `tests/test_review_settle.py` (`TiedPayoffTests`).
- Documents: Partner review, Development changes, Release tracker.

## Checks
| Command | Result |
| --- | --- |
| `python3 -m unittest tests.test_review_settle` | Pass: 36 tests, 9 of them new (each tied loan offered, wording in English and Thai, the Review page choices, held as before without the switch or with one loan not offered, one match unchanged) |
| All 73 agent test modules (`python3 -m unittest`, in parallel) | Pass, 85 tests skipped (they need PostgreSQL and run in CI); `test_receipt_qr` was run with the pinned `zxing-cpp` from a scratch folder because this container lacks it |
| `npm run check:docs` | Pass |

## Not run
The approval and posting of a tied close were not exercised in PROD before release: they wait for the Reviewer's choice. The plan and quotes are mocked in the tests; the server's own plan was first seen on the live slip (record below).

## Recovery
`deploy-runtime.py rollback --commit 67385b7e49e6d5ec2824f22b0eb336de1241b3bd` returns the agent to the R235 package. No data or configuration changes.

## Open questions
None.

## Remaining work
- The Reviewer's choice on the re-planned slip (it can close a loan only on 23 December 2026) and owner acceptance of R238.
- Not covered: tied loans with unpaid charges that take part of the slip first stay held.

## PROD promotion record (main session, 23 December 2026 UTC)
Owner instruction: "Release and re-trigger". Integration agent only. Schema V173, read, command, chat, notify, jobs, PWA Hosting, catalogue revision 51, agent schema V16 and configuration switches unchanged; no DEV step (DEV has no agent).
- Freeze: `main` `67385b7e49e6d5ec2824f22b0eb336de1241b3bd` (PR #504, tested head `72ab6383`, identical tree); baseline R235 `d6c236fb` (R236 and R237 changed the PWA only).
- CI evidence on `72ab6383`: `Development checks result` success (run 51232386234; lint, check, e2e and terraform skipped, not affected); agent `test` and `lab` success (run 51232386108).
- Agent on `vm-mw-credit-agent`: freeze 02:58:18Z (rollback runtime `runtime-20261223T025819682656Z`), install 02:58:57Z, activate 03:00:05Z to 03:00:09Z; no unit changed. The temporary operator file was removed after each step.
- Incident: the first activation (02:59:16Z) stopped at its read-only probe, before any configuration change. The operator's wrapper script had set `umask 077`, so the installed package was readable by root only. The package permissions were restored to the normal mode, the agent user loaded the package, and activation passed. The workers were paused from 02:58:18Z to 03:00:09Z; no slip was lost or posted twice.
- Held slip: `receipt-reconsider` queued it at 03:00:47Z. The new request (03:01:29Z) offers pay forward, `4 1` and `4 2` (one tied loan each, each with its own referral rebate), recheck and reject; the Instagram request was accepted, the Review page shows the same choices and the old hold is closed. Nothing was posted by the release.
- Verification: receipt, conversation-poll, audit-relay, Review app watcher and resource-health services succeeded after activation; no failed unit and no error-level host log.

## Tag record
Tag `R238` on `67385b7e49e6d5ec2824f22b0eb336de1241b3bd`, created by the Release tag workflow ([run 51233771353](https://github.com/welct0407/MW-Credit-App/actions/runs/51233771353)).

## Closure records
R238 Released, R239 Open, next unused R240. Deleted under the retention rule: `integration-agent/Change Logs/CHANGE_NOTES_R235_SLIP_TWO_ACCOUNTS_2026-12-22.md` (links now point to commit `67385b7e`). Component versions rendered from the tag.
