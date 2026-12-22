# Change notes — R234 Instagram slip recognition, 22 December 2026

## Purpose
Owner instruction of 22 December 2026: "start building, testing, push to dev then prod, then close the release". The slip agent decides a group slip by who the people are, not by member counts, reads a slip's payer name a second time when the first reading fails, and shows slips it cannot handle to the Reviewer. Batch state: Released to DEV and PROD on 22 December 2026 (PR #496, merged as `2add2949b7fbbec3ff0acc265a397d8eb01b6e88`): schema V173, the integration agent on the VM and its configuration. The read, command and chat services, PWA Hosting, notify and jobs were not deployed.

## Changes
- `integration-agent/src/mw_integration_agent/receipt_people.py` (new) and `conversation_poll.py`, `receipt_identity.py`, `receipt_master.py`, `receipt_rules.py`: with `receipt_people_rules_enabled`, our own accounts (`receipt_service_usernames` and the group account) are ignored, a borrower's linked second Instagram account counts as that borrower, both partners forward (`receipt_forwarder_partner_ids`), and a referrer's slip in a referred borrower's group is that borrower's payment. A direct slip in a referrer's name is held `PAYER_NAME_REFERRER` unless a nickname follows; a referrer's own direct message always needs a Reviewer. Names of account holders of ours and of related referrers are not learned. A group first read only because of these rules starts two days back. Poll outcome names are unchanged.
- `receipt_rules.py`, `receipt_run.py`: the R177 outgoing rule no longer looks at borrowers' saved names, and a transfer between two of our own accounts is ignored (this part is not behind a new switch; `receipt_outgoing_ignore_enabled` stays off by default).
- `receipt_image.py`, `receipt_provider_claude.py`, `receipt_run.py`, `receipt_hold.py`: `receipt_second_read_enabled` and `receipt_second_read_effort` (default `high`) read the slip once more, at a larger image size and without names, when the payer name is unreadable or matches nobody; the result is used only when date, amount, reference and receiving account agree and the name fully matches exactly one borrower. The hold alert shows both names.
- `conversation_poll.py`, `receipt_journal.py`, `webhook.py`, `receipt_hold.py`, `hold_reply.py`, `review_app.py`, `review_cycle.py`: `receipt_unhandled_review_enabled` sends unknown direct senders, unread groups and slips sent as files (`RECEIPT_SENT_AS_FILE`, never downloaded or read) to the Review page; `PAYER_NAME_REFERRER` joins the holds a Reviewer can answer with a borrower name (R179).
- `config.py`, `config.example.json`: the six new keys, all off or empty by default, with dependency checks. `cli.py`: `check` reports the three switches. The catalogue (`service-catalogue.json`) is unchanged and no catalogue revision is added.
- `database/migrations/V173__agent_ig_accounts_read.sql` (new): the agent role reads four columns of `public.borrower_ig_accounts`; no other change. `scripts/database/Test-AgentIgAccounts-Before.sql`, `Test-AgentIgAccounts.sql` and `Test-CI.ps1`: its SQL tests. `services/chat/assets/schema-digest.json`: migration 173.
- Tests: `tests/test_receipt_people.py` (new), `test_receipt_master.py`, `test_receipt_outgoing.py`, `test_receipt_short_mask.py`.
- Documents: [Conversation poll](../docs/CONVERSATION_POLL.md), [Receipts](../docs/RECEIPTS.md), [Partner review](../docs/PARTNER_REVIEW.md), [Operations](../docs/OPERATIONS.md), [PostgreSQL operations](../docs/POSTGRESQL_OPERATIONS.md), [Service catalogue](../SERVICE_CATALOGUE.md), [database README](../../database/README.md), [Solution Design](../../project/Documents/Solution_Design.md), [PWA Data Model](../../project/Documents/PWA_Data_Model_Overview.md), [Development Changes](../../project/Documents/Development_Changes.md) and [Release Tracker](../../project/Documents/Release_Tracker.md).

## Checks
| Command | Result |
| --- | --- |
| All agent unit tests except the PostgreSQL ones (`python -m unittest`, six parallel parts) | Pass: 1,323 tests on the candidate tree |
| Independent scenario tests by Chase (`tests/test_receipt_people.py`, 99 tests, including 34 switches-off cases recorded on the previous code) | Pass, after eight defects Chase found were fixed: referral chain, referrer of a switched-off borrower, partner account saved on a borrower (group and direct), referrer name learned from the borrower's own name (automatic and designated), second reading of two copies, file from our own account |
| `ruff check --no-cache integration-agent` | Pass |
| V173 from V172 (`Test-MigrationsCloud.py --pre-target 172`, C collation) and a full disposable rebuild of 173 migrations with `build-schema-digest.mjs --check` | Pass |
| Node unit tests that read the schema digest, migration head or component registry | Pass: 160, 1 skipped |
| Replay of 46 days of saved PROD slip readings on the agent host (read only, in memory, planned configuration, group membership read live, payer names as saved today) | 551 posted slips keep an answer: 550 the same borrower, 1 changes to the group's borrower as the referrer rule intends. 34 posted partner direct messages would be asked: 23 in a name saved on a referrer, 11 in a name saved on two borrowers or misread. 9 transfers from our own account that had been proposed as payments are ignored. The replay could not see nicknames sent after every direct slip, so the asked count is an upper bound |
| Second reading of 4 saved slips with the production reader | 2 misread names corrected with equal facts, 1 unchanged, 1 still unreadable |
| Pull request #496 (commit `a7081048`): `Development checks` | Success; agent test, lab, guards, lint, check, rebuild migrations, phase5, phase8 and receiving all success; e2e and terraform skipped (not affected) |
| `npm run check:docs` (closure records) | Pass: 0 failures |

## Not run
No Playwright: no PWA file changes (e2e skipped in CI). The first live slip under the new rules has not been observed: none had arrived when PROD was checked after activation (13:23Z), so the rules and the second reading have run on saved readings (the replay above) but not yet on a real slip. The read, command and chat services were not deployed (see accepted drift below).

## Recovery
Configuration: `config-only-change.py restore --tag r234-people` (the people, second-reading and unhandled-review switches back to their previous values; the agent then no longer reads `borrower_ig_accounts`). Package: `deploy-runtime.py rollback --commit 2add2949b7fbbec3ff0acc265a397d8eb01b6e88` restores the R227 package from the freeze `runtime-20261222T132003093893Z`; it is only needed for the R177 outgoing change. V173 is additive and idempotent and needs no rollback; a later migration may revoke the grant (restore points: the DEV backup `dev-refresh-35c7b9fd1b0c40608ca48ff572c14c2f` and the PROD backup `prod-promotion-644e97de4ab748fbbd2d9adbd7bcb39c`, both at V172). Slips already posted stay posted.

## Open questions
None.

## Remaining work
Done: merged, deployed to DEV and PROD and Released on 22 December 2026 (records below). Still open:
- Not observed: the first real slip under the new rules (a referrer's slip, a second account, a file, a second reading). The first ones should be read in the Review page and the agent journal.
- Owner: the saved payer-name clean-up is done (record below); the owner may add the second service account to the one group now that the rules are live; the three Muse prompt changes are the owner's.
- Owner acceptance of R234 and the earlier releases.
- Accepted drift: `component-versions.mjs derive` lists the API read, command and chat services as R234 (changed) only because `services/chat/assets/schema-digest.json` changed (`"migration"` 172 to 173, no behaviour), and Grafana dashboards as R234 (changed) because of PR #494 (source adoption of the live alert routes, no dashboard change). Neither was deployed; the services pick the digest up at their next deploy and the inventory shows what is live.

## DEV deployment (main session, 22 December 2026 UTC)
Schema V173 only; DEV has no integration agent; no image, Hosting or Terraform change.
- Backup `dev-refresh-35c7b9fd1b0c40608ca48ff572c14c2f` at V172 (observed 13:06:10Z, dump sha256 `7d4b3b59…`, restore passed, 46 tables with matching fingerprints).
- V173 applied 13:09:24Z and validated, inside the six-owner window (opened and restored).
- Deviation: an 80 s limit on the migrate command cut the post-migrate application-role reconciliation after V173 had committed. The reconciliation was run again on its own in a second owner window: exit 0, no violations, window restored, readback 0 open memberships. Do not put a short timeout on `Invoke-Flyway migrate` over the tunnel: the reconciliation takes several minutes.

## PROD promotion record (main session, 22 December 2026 UTC)
Schema V173 and the integration agent (code and configuration); read, command, chat, notify, jobs and PWA Hosting unchanged. Pins live in the [Environment inventory](../../project/Documents/Environment_Inventory.md).
- Freeze: `main` `2add2949b7fbbec3ff0acc265a397d8eb01b6e88` (PR #496, tested head `a7081048`); baseline R233 `52ef9c25`.
- CI evidence: `Development checks` on `a7081048` success (agent test, lab, guards, lint, check, rebuild migrations, phase5, phase8 and receiving all success; e2e and terraform skipped, not affected).
- SQL: backup `prod-promotion-644e97de4ab748fbbd2d9adbd7bcb39c` at V172 (13:11:50Z, dump sha256 `ab0f0e06…`, restore passed, 46 tables match). Release file `release-r234-v173-2add294.json`; connect preflight 2026-12-22T131614Z (sha256 `14b4f57c…`, 0 DEV sessions). V173 applied 13:17:57Z, 1 migration; `verify --target prod`: valid, version 173, nothing pending. Read-back: the agent role holds SELECT on `borrower_id`, `username`, `state` and `position` only. No PROD owner window was needed (the table is owned by `postgres`).
- Agent on `vm-mw-credit-agent`: R227 `5872079` to R234 `2add2949`; catalogue revision 51 and agent schema V16 unchanged; units unchanged. Freeze 13:20:02Z (rollback runtime `runtime-20261222T132003093893Z`), install 13:20:52Z, activate 13:21:09Z to 13:21:25Z (probe `4f089e49-69ec-4fd5-ac84-48e25e26cc55`). Rollback: `deploy-runtime.py rollback --commit 2add2949b7fbbec3ff0acc265a397d8eb01b6e88`.
- Configuration: `config-only-change.py apply --tag r234-people`, 13:21:38Z to 13:22:30Z; `check` true, receiver ready, recognizer and chat relay R234. Keys: `receipt_people_rules_enabled`, `receipt_unhandled_review_enabled` and `receipt_second_read_enabled` true; `receipt_second_read_effort` high; `receipt_forwarder_partner_ids` (the owner's partner), `receipt_service_usernames` (one account) and `receipt_outgoing_senders` (now all three numbered cash accounts). Rollback: `config-only-change.py restore --tag r234-people`.
- Verification (read-only): the live masters read 57 borrowers with linked accounts, 4 of them with a second account; the conversation-poll, receipt-cycle, audit-relay, group-chat-summary and email-retry heartbeats COMPLETED on `2add294`; no error-level host log; `mw-resource-health` 13:23:44Z all healthy, `webhook_code_version` `2add2949`.
- Not verified: no slip had arrived since activation when checked, so the first live slip under the new rules is not observed.
- Not deployed: the read, command and chat services (accepted drift, see Remaining work). No payment, forced notification, mail or DM.

## PROD saved payer-name clean-up (main session, 22 December 2026 UTC)
Owner approval after seeing the exact list: "go ahead to remove those 9 saved names". One transaction at 14:09:52Z on `loan_manager_prod` removed 9 payer lines (names of a partner, an account holder of ours, a referrer or another borrower) from `"Communication Name"` of 6 borrowers; each row had to hold the reviewed text exactly, all other borrower rows were compared unchanged, and the audit triggers stayed on. One borrower now has no saved name and learns it from the next accepted slip. Restore point: the PROD backup above; the before and after values are in the session's private folder and in the row audit.
- Replay of 662 saved slip readings with the names removed: no slip that was recognised now asks; 17 that asked are recognised, 9 as the right borrower and 8 as the partner's own outgoing transfers, which the outgoing rule ignores before this step.
- Known gap (closed by R235): the outgoing rule needs both printed numbers with ours first. If the reading misses the sender's number on a transfer in an account holder's name, the slip is processed as a payment; the removed names used to stop some of these by accident.

## Tag record (Dewey, 22 December 2026)
Tag `R234` (annotated, object `fb168fe95980d6d68d6612ff12bc92a5ce4b2022`) on `2add2949b7fbbec3ff0acc265a397d8eb01b6e88`, created by the Release tag workflow ([run 51068848672](https://github.com/welct0407/MW-Credit-App/actions/runs/51068848672)).

## Closure records (Dewey)
- Component versions (`derive --release R234`): API read, command and chat services R234 (changed, schema digest only, not deployed), database schema R234 (changed, V173), integration agent R234 (changed, revision 51) and Grafana dashboards R234 (changed, source only); the PWA frontend R232, notification and jobs workers R228, Metabase reports R221. `render --write` and `render --check` ok.
- Release tracker: R234 Released, R235 Open, next unused R236. Environment inventory: the header line, the component block, the DEV and PROD Cloud Run schema cell, the DEV and PROD Flyway rows and the Debian agent host rows (source checkout, deployed commit, catalogue revision, the R234 configuration row). Development changes: the R234 row is replaced by a follow-up row and an R235 row carries the open candidates.
- Prune (22 December 2026): deleted `Change Logs/CHANGE_NOTES_R231_SLIP_ONLY_RECEIVING_ACCOUNT_2026-12-21.md` (R231 fell out of the three most recent Released releases R234, R233 and R232) and `integration-agent/Change Logs/CHANGE_NOTES_CHAT_RELAY_TEST_RACES_2026-12-04.md` (no release, no current link; it was the only `check:docs` warning). Links to the R231 note point to commit `2add2949`; nothing linked the other note.
