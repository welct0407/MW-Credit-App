# Change notes — R238 a slip that matches several loan payoffs, 23 December 2026

## Purpose
Owner question and instruction of 23 December 2026: why a held slip gave no option to close the loan, then "Build the tie fix". The slip equalled the payoff of two open loans of the same size with today's interest paid, and the agent held it as `LOAN_CLOSE_AMBIGUOUS` before the close choices of R181 were built. It was the first such hold.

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
The server's own plan for the held slip was not read from PROD: the read-only identity may not execute `pwa_pay_forward_plan_v1`. The plan and quotes are mocked in the tests; if the server does not quote a tied loan, the slip stays held as today.

## Recovery
`deploy-runtime.py rollback` returns the agent to the R235 package. No data or configuration changes.

## Open questions
None.

## Remaining work
- PROD deployment of the agent and `receipt-reconsider` of the held slip, on the slip's day.
- Not covered: tied loans with unpaid charges that take part of the slip first stay held.
