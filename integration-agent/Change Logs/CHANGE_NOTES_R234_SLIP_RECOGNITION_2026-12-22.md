# Change notes — R234 Instagram slip recognition, 22 December 2026

## Purpose
Owner instruction of 22 December 2026: "start building, testing, push to dev then prod, then close the release". The slip agent decides a group slip by who the people are, not by member counts, reads a slip's payer name a second time when the first reading fails, and shows slips it cannot handle to the Reviewer. Built in the working tree; not deployed to DEV or PROD.

## Changes
- `integration-agent/src/mw_integration_agent/receipt_people.py` (new) and `conversation_poll.py`, `receipt_identity.py`, `receipt_master.py`, `receipt_rules.py`: with `receipt_people_rules_enabled`, our own accounts (`receipt_service_usernames` and the group account) are ignored, a borrower's linked second Instagram account counts as that borrower, both partners forward (`receipt_forwarder_partner_ids`), and a referrer's slip in a referred borrower's group is that borrower's payment. A direct slip in a referrer's name is held `PAYER_NAME_REFERRER` unless a nickname follows; a referrer's own direct message always needs a Reviewer. Names of account holders of ours and of related referrers are not learned. A group first read only because of these rules starts two days back. Poll outcome names are unchanged.
- `receipt_rules.py`, `receipt_run.py`: the R177 outgoing rule no longer looks at borrowers' saved names, and a transfer between two of our own accounts is ignored (this part is not behind a new switch; `receipt_outgoing_ignore_enabled` stays off by default).
- `receipt_image.py`, `receipt_provider_claude.py`, `receipt_run.py`, `receipt_hold.py`: `receipt_second_read_enabled` and `receipt_second_read_effort` (default `high`) read the slip once more, at a larger image size and without names, when the payer name is unreadable or matches nobody; the result is used only when date, amount, reference and receiving account agree and the name fully matches exactly one borrower. The hold alert shows both names.
- `conversation_poll.py`, `receipt_journal.py`, `webhook.py`, `receipt_hold.py`, `hold_reply.py`, `review_app.py`, `review_cycle.py`: `receipt_unhandled_review_enabled` sends unknown direct senders, unread groups and slips sent as files (`RECEIPT_SENT_AS_FILE`, never downloaded or read) to the Review page; `PAYER_NAME_REFERRER` joins the holds a Reviewer can answer with a borrower name (R179).
- `config.py`, `config.example.json`: the six new keys, all off or empty by default, with dependency checks. `cli.py`: `check` reports the three switches. The catalogue (`service-catalogue.json`) is unchanged and no catalogue revision is added.
- `database/migrations/V173__agent_ig_accounts_read.sql` (new): the agent role reads four columns of `public.borrower_ig_accounts`; no other change. `scripts/database/Test-AgentIgAccounts-Before.sql`, `Test-AgentIgAccounts.sql` and `Test-CI.ps1`: its SQL tests. `services/chat/assets/schema-digest.json`: migration 173.
- Tests: `tests/test_receipt_people.py` (new), `test_receipt_master.py`, `test_receipt_outgoing.py`, `test_receipt_short_mask.py`.
- Documents: [Conversation poll](../docs/CONVERSATION_POLL.md), [Receipts](../docs/RECEIPTS.md), [Partner review](../docs/PARTNER_REVIEW.md), [Operations](../docs/OPERATIONS.md), [PostgreSQL operations](../docs/POSTGRESQL_OPERATIONS.md), [Service catalogue](../SERVICE_CATALOGUE.md), [database README](../../database/README.md), [Solution Design](../../project/Documents/Solution_Design.md), [PWA Data Model](../../project/Documents/PWA_Data_Model_Overview.md), [Development Changes](../../project/Documents/Development_Changes.md) and [Release Tracker](../../project/Documents/Release_Tracker.md) (R234 stays Open).

## Checks
| Command | Result |
| --- | --- |
| All agent unit tests except the PostgreSQL ones (`python -m unittest`, six parallel parts) | Pass: 1,323 tests on the candidate tree |
| Independent scenario tests by Chase (`tests/test_receipt_people.py`, 99 tests, including 34 switches-off cases recorded on the previous code) | Pass, after eight defects Chase found were fixed: referral chain, referrer of a switched-off borrower, partner account saved on a borrower (group and direct), referrer name learned from the borrower's own name (automatic and designated), second reading of two copies, file from our own account |
| `ruff check --no-cache integration-agent` | Pass |
| V173 from V172 (`Test-MigrationsCloud.py --pre-target 172`, C collation) and a full disposable rebuild of 173 migrations with `build-schema-digest.mjs --check` | Pass |
| Node unit tests that read the schema digest, migration head or component registry | Pass: 160, 1 skipped |
| Replay of 46 days of saved PROD slip readings on the agent host (read only, in memory, planned configuration, group membership read live, payer names as saved today) | 551 posted slips keep an answer: 550 the same borrower, 1 changes to the group's borrower as the referrer rule intends. 34 posted partner direct messages would be asked: 22 in a name saved on a referrer, 12 in a name saved on two borrowers or misread. 9 transfers from our own account that had been proposed as payments are ignored. The replay could not see nicknames sent after every direct slip, so the asked count is an upper bound |
| Second reading of 4 saved slips with the production reader | 2 misread names corrected with equal facts, 1 unchanged, 1 still unreadable |
| `npm run check:docs` | Pass: 0 failures, 1 existing warning |

## Not run
The agent's PostgreSQL tests and the database CI group run in the pull request. No Playwright: no PWA file changes. Not deployed when this note was committed.

## Recovery
Before activation: Git baseline of the working tree (the switches default off, so the package changes no behaviour until a switch is turned on). After activation: set `receipt_people_rules_enabled` and the other new switches back to false (`config-only-change.py restore --tag <tag>`); the agent then no longer reads `borrower_ig_accounts`. V173 is additive and idempotent; a later migration may revoke the grant. The R177 outgoing change follows the package: roll back the package to restore the old rule. Slips already posted stay posted.

## Open questions
None recorded.

## Remaining work
Tests and CI, DEV then PROD deployment with V173 applied first (verified backup at V172 in PROD), turning the switches on, release closure.
