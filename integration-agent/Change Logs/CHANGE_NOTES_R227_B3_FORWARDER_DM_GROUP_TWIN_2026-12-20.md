# Change notes — R227 B3: forwarder DM slips yield to their group copy, 20 December 2026

## Purpose
This fixes a missing acknowledgment. Some booked payments could not get an automatic acknowledgment, because their review had no group origin: the receipt job came from the webhook with no conversation or sender outcome. Will raised it on 17 December 2026, and the owner added it to R227 on 20 December 2026 ("complete all 3 together in one batch and push all the way to prod"). The fix is upstream. The acknowledgment rule is unchanged.

## Diagnosis (read-only PROD read, 20 December 2026)
- **Sender:** Thip's slips of 10, 12, 15 and 17 December did not come from Thip. They came from the configured forwarder partner account. In each case it sent the same slip twice within seconds:
  - **By direct message to the business account.** The webhook delivers only direct messages, so this copy became a C5 forwarder-DM job, with no group.
  - **Into the borrower's three-person group.** The poll recorded this copy as FORWARDED and gave its receipt job the group's `conversation_id`.
- **Why the review lost its origin:** the webhook job was processed first and got the review and the payment. The poll copy, which carries the group linkage, then became `DUPLICATE RECEIPT_ALREADY_PROCESSED`. The review therefore pointed at a job with no `conversation_id`, so the origin check could not find a poll row.
- **Over 40 days:** 8 webhook reviews had such a group copy, all from the forwarder. When the group copy was processed first, as on 26 and 30 November, the slip passed the origin check.

## Changes
- **`src/mw_integration_agent/receipt_identity.py`:** new `twin_wait` and `group_twin`.
  - When `receipt_forwarder_dm_twin_wait_seconds` is above 0, a forwarder-DM webhook job:
    - **Waits** (`RECEIPT_GROUP_TWIN_WAIT`, rechecked every 20 s) while no poll job from the same sender has been sent within 120 s of it and the job is younger than the wait.
    - **Keeps waiting** while such a poll job is still PENDING, up to four times the wait.
    - **Yields** (`DUPLICATE RECEIPT_GROUP_TWIN`) once a poll job from the same sender, sent within 120 s, holds the same image hash. It yields whatever the other job's state is, including held, so one slip makes one item.
  - Waiting spends no attempt.
  - Matching by sender and time only decides whether to wait. The job yields only on an identical image hash.
- **`src/mw_integration_agent/receipt_run.py`:** calls `group_twin` for the `forwarder_dm` context after the image is read and before the duplicate check.
- **Unchanged:**
  - No other context waits: a borrower's own direct message, every group context and designated jobs.
  - The key's absence or 0 (the default) keeps today's behaviour.
  - The acknowledgment rule.
  - CANDIDATES slips, which now win as the group copy and still get no borrower acknowledgment.
- **Chase's independent check (20 December 2026):**
  - **D1, fixed:** on the PostgreSQL journal, `group_twin` unpacked rows by iteration. The `state.Row` dict yields column names that way, so the DM never yielded. Rows are now read by position.
  - **L1, fixed:** a group copy that is itself `IGNORED` or `DUPLICATE` no longer drops the DM.
  - **L2, fixed:** the wait is capped at 600 s, and a boolean, non-finite or non-positive value means off.
  - **L3, fixed:** a send time more than 60 s in the future never waits.
- **`tests/test_payer_resolution.py`:** new `GroupTwinTests`, covering:
  - waiting without spending an attempt;
  - yielding to a VALIDATED, REVIEW or REVIEW_REQUESTED group copy with the same image;
  - waiting for a PENDING copy up to the limit;
  - running as before after the wait with no copy;
  - no match for a different image, another sender or a copy more than 120 s apart;
  - off by default;
  - never for a borrower DM;
  - bad values meaning off, and the cap;
  - an ignored or duplicate group copy not yielding;
  - a future send time;
  - a PostgreSQL-shaped `Row` read by position.

## Configuration
- PROD sets `receipt_forwarder_dm_twin_wait_seconds` to 180. The poll runs about every minute, and the group copies seen were captured about 47 s after the slip.
- **Effect:** a forwarder direct message with no group copy now posts about three minutes later than before.

## Checks
| Command | Result |
| --- | --- |
| `PYTHONPATH=src python -m unittest tests.test_payer_resolution` (Python 3.13, locked requirements) | 41 tests, OK |
| `PYTHONPATH=src python -m unittest discover -s tests` (whole agent suite, with the uncommitted B2 work in the tree) | 1303 tests, OK, 85 skipped (lab suites) |
| `ruff check` on the changed files | All checks passed |

## Not run
- A live PostgreSQL run of `receipt_run.process`. The PostgreSQL row shape is covered by a `state.Row` test, and by Chase's probe.

## Not covered
- **Thip, 10 December:** the group copy came 2.8 hours after the direct message, far beyond any wait.
- **Pigpong, 15 December:** the forwarder's group post made no receipt job, probably because it had no usable image attachment, so there was no copy to yield to.
- **Direct messages with no group copy:** these stay without a group origin. That is correct, because they are partner submissions.

## Recovery
- Set `receipt_forwarder_dm_twin_wait_seconds` to 0 or remove it, by the config-only route; this restores today's behaviour without a deploy.
- Code: `deploy-runtime.py rollback` to the previous runtime commit.

## Open questions
None.

## Remaining work
Done: deployed with R227 on 20 December 2026; the promotion record, pins and rollback are in the [R227 PROD promotion record](../../Change%20Logs/CHANGE_NOTES_R227_B1_COLLECTION_CARD_2026-12-20.md#prod-promotion-record-forge-20-december-2026-utc). Still open: owner acceptance of R227.
