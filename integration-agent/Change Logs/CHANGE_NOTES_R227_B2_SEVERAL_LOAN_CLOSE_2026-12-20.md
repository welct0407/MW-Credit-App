# Change notes — R227 B2 close all loans from the options request, 20 December 2026

## Purpose
Bell2's slip of ฿12,500 equalled "Closing amount today" for her six open loans, but the Instagram options request offered no choice that closed them all. Two of the loans were left on "record in the app". Owner authority: "complete all 3 together in one batch and push all the way to prod" (R227, 20 December 2026). Batch state: built; uncommitted, nothing deployed.

Cause (Forge's PROD read; Archie's revised spec):
- The close choices considered only the first five loan options in loan-id order (`[:MAX_PRINCIPAL_OPTIONS]`), so the 12 Oct loan was dropped.
- The five loans considered added up to ฿11,000 against a remainder of ฿12,000, so no exact set existed.
- The cap of three choices pushed two more loans into "record in the app".

The server plan, `pwa_pay_forward_plan_v1`, returns an option for every open loan that is eligible or has a Loan Close quote; it does not limit them. It accepts at most 20 `principal` entries per request.

## Changes
- [`review_proposal.py`](../src/mw_integration_agent/review_proposal.py) `close_choices`:
  - Every loan option of the plan is read; the five-loan cut is gone.
  - **Close all.** One choice that closes every loan, with no rest, is built when all three hold:
    - every loan option of the plan is quoted;
    - every open loan in the facts is among them;
    - their payoff remainders add up to the remainder exactly.
  - Close all is verified like any other choice: the same plan read and the same quote checks.
  - It takes a reserved place that the cap never trims, and it sorts last, so the Instagram squeeze keeps it.
  - The exact-set search covers every settle-able loan when there are at most 8 (`MAX_EXACT_SEARCH`).
  - `MAX_CLOSE_CHOICES` goes from 3 to 6: up to five singles plus close all. Choices are trimmed from the end; close all never is.
  - **12-code guard.** The command service and `review_app.check` accept at most 12 codes per Review item (`REVIEW_CODE_LIMIT`). The close choices get only the places left after 1 (when offered), one per "2 n" principal option, 3 and reject. Singles go first; close all keeps its place while at least one is left, and is dropped rather than going over. Before B2 the most was 11 codes; without the guard a borrower with ten loans could reach 14, and the Review page would have dropped the item.
  - `pay_forward_options` passes the facts' open loan ids and that cap. The choice shape has no new keys, so stored proposals stay valid.
- [`partner_review.py`](../src/mw_integration_agent/partner_review.py) `close_line`:
  - New `settleable_loans`: every loan a close choice names plus the blocked "settles" loans.
  - An exact set of more than 2 loans that leaves one of those out reads "close N loans: A + B + C" (Thai "ปิด N สัญญา: …").
  - "close both loans" and "close all N loans" are unchanged. Callers that don't pass the set keep the old wording.
- [`review_cycle.py`](../src/mw_integration_agent/review_cycle.py): the manual-required result passes `settleable_loans` to `close_line`, so the request and the result word the same choice the same way.
- Tests:
  - [`tests/test_review_settle.py`](../tests/test_review_settle.py): test 4 now expects the cap of 6. New `CloseAllTests` cover:
    - Bell2: five singles and "4 6 = close all 6 loans" with no rest, no "record in the app" line, and codes 4 1 to 4 6;
    - not offered: one loan without a quote basis, a quote that can't be read, payoffs off by ฿1, the remainder off by ฿1, a plan that leaves money uncovered, an open loan the plan has no option for;
    - the cap: five singles plus close all; with nine loans the subset search is off and close all still comes;
    - exact sets before singles;
    - `chosen_plan` refuses a changed hash for one of the six;
    - the v11 payload carries all six settles;
    - the squeeze keeps close all, in English and Thai, and the longest Thai case fits the limit;
    - the 12-code guard: a ten-loan borrower (five "2 n" options and five ฿1,000 loans) gets four close choices and exactly 12 codes, in English and Thai, where an unguarded limit gives six; with caps of 6, 2, 1, 0 and -3, close all stays until nothing is left;
    - with the switch off, the output is unchanged.
  - [`tests/test_partner_messages.py`](../tests/test_partner_messages.py): "4 6" is accepted and "4 7" or "4" alone asks again; the "close N loans" wording; `settleable_loans`.
- No SQL, service, PWA, configuration, unit or catalogue change. The switch is still `loan_settle_options_enabled`.

## Checks
All results come from the uncommitted working tree on `55a0ab85` (Byte), Python 3.13.18 in a scratchpad venv installed from `requirements.lock` with hashes.

| Command | Result |
| --- | --- |
| `PYTHONPATH=src:tests python -m unittest tests.test_partner_messages tests.test_review_settle` (with the guard) | 65 tests OK |
| Switch-off output, HEAD against the working tree, re-run after the guard (Bell2 with the switch absent or false, and Kathy's case: proposal JSON plus English and Thai request text) | Identical, 11,149 bytes |
| `PYTHONPATH=src python -m unittest discover -s tests` (with the guard; the tree also held B3 in progress) | 1307 tests OK, 85 skipped (the PostgreSQL lab and renderer skips), 91 s |
| `ruff check --no-cache integration-agent` (ruff 0.16.8) | All checks passed |

## Not run
- The PostgreSQL lab suites, which CI's `lab` job runs. The server plan is mocked here, as in R181.
- A browser render of the Review page with six close choices. The page lists `item.choices` without a count limit, and the guard keeps every item within the command service's 12 codes. Bell2's item has 9 codes.

## Recovery
- Git baseline is `55a0ab85`. Revert the batch commit to undo it.
- No data, state or configuration change. Turning `loan_settle_options_enabled` off removes every close choice from new requests.

## Open questions
None.

## Remaining work
- Commit, push and deploy with the R227 batch (orchestrator and Forge).
- Dewey: [PARTNER_REVIEW.md](../docs/PARTNER_REVIEW.md#closing-loans-from-the-options-request-r181-21-november-2026) still says "up to three close choices", and [RECEIPTS.md](../docs/RECEIPTS.md) describes the close choices.
