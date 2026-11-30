# Change notes — R192 short account mask on other-bank slips, 30 November 2026

## Purpose
Owner request of 30 November 2026 (Asia/Bangkok, verbatim): "I want to change the rule to allow the matching. Take this request to the team, and push all the way to prod, then reprocess Bell2's receipt." Incident: a PROD job for Bell2 (a ฿500 SCB-to-ttb slip of 30 November, 04:26) was held `RECIPIENT_UNKNOWN_OR_AMBIGUOUS` because SCB prints the other-bank recipient as a short mask such as `x-9702`, while the agent required an 8 to 15 character mask of the same length as our account number. Evidence (read-only, PROD, last 30 days, aggregates only): 1 such hold in 973 jobs. Status: Released to PROD on 30 November 2026 (the Debian agent only; PR #402, package `8ec80b34`; tag `R192`); owner acceptance pending.

Production instruction: the owner, 30 November 2026: "push all the way to prod, then reprocess Bell2's receipt". Under the [Release workflow](../../project/Documents/Rules/Release_Workflow.md#promotion) it covers the pull request and merge, the PROD promotion of the agent package, the config-only switch, the tag and the closure pull request, and the reprocessing of that one held job. It does not cover other financial writes, forced notifications or unrelated changes. No DEV agent exists; PROD follows CI directly.

Team: Archie (design), Byte (implementation), Chase (review and tests), Dewey (records), Forge (deployment). Echo is not applicable (no wording change).

## Changes
Baseline `main` `1fd8b453` (R191 closed). Design (Archie, agreed):
- `account_fits` accepts a printed number of 1 to 3 mask characters followed only by 4 to 6 digits (total at most 7, for example `x-9702`, `xxx9702`, `*9702`) when the Cash Account's number or alternative number ends with those digits. A mask is required: `9702`, `...9702` and `x-702` never fit. Patterns of 8 to 15 characters keep the equal-length rule.
- `match_account` is unchanged in outcome: exactly one Active account across all printed numbers, else `RECIPIENT_UNKNOWN_OR_AMBIGUOUS`; there is no precedence of a full number over a short one.
- The R177 `outgoing_transfer` check gets the same relaxation, so our own transfer printed with a short sender is still ignored.
- Switch `receipt_short_account_mask_enabled` (strict boolean, default off in code, reported by `check`; no catalogue revision, which stays 47). With it off the rule is as before. It is switched on in PROD at promotion with `config-only-change.py`.
- Divergence kept on purpose: the PWA receiving-form suggestion `services/receipts/recognizer-rules.mjs` stayed strict in R192; the owner then answered "Yes, all should be the same" (30 November 2026), and [R193](../../Change%20Logs/CHANGE_NOTES_R193_PWA_SHORT_ACCOUNT_MASK_2026-11-30.md) extends it.
- No migration, unit, PWA, image, Hosting, Grafana or Metabase change. No wording change.
- Code and tests (Byte): `integration-agent/src/` and `integration-agent/tests/`, with `config.example.json` carrying the new key (Byte).
- Records (Dewey): [Receipts](../docs/RECEIPTS.md) rule step 5 and the R192 section, [Partner review](../docs/PARTNER_REVIEW.md) (the R192 section beside R177), [Operations](../docs/OPERATIONS.md) (activation and rollback of the switch), the [agent README](../README.md) current state, the [Release tracker](../../project/Documents/Release_Tracker.md) scope row and [Development changes](../../project/Documents/Development_Changes.md). Checked and unchanged: Solution design (no architecture or business-meaning change), Data model and Data dictionary (no schema, API or model change), Database README, Environment inventory (pins only at promotion), Resource monitoring and the Dashboard guide, Events bridge, Service catalogue (revision 47).

## Checks
Package `main` `8ec80b341b153bbf069f49f1ed4e378bd9ee1bb4` (PR #402, head `beb2562d`); Byte's and Chase's rows ran on the batch tree before the commit.

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `python -m unittest discover -s tests -v` in `integration-agent` (CI-style venv from `requirements.lock`); new `tests/test_receipt_short_mask.py` (12 tests, the 10 design cases) | OK, 1197 tests, 84 skipped (PostgreSQL lab); one unrelated timing flake in `test_chat_relay.test_federation_failures_answer_503` on the first run, passed three times alone and in the final full run | batch tree |
| Byte | `ruff check --no-cache integration-agent` (ruff 0.16.8) | All checks passed | batch tree |
| Chase | Adversarial review of the diff against the design: switch threaded through every caller (`receipt_run` validate and outgoing, `receipt_prepare`, `receipt_hold` held text, `review_resend`, recheck and reconsider via `process`), off by default, 8 to 15 character path unchanged | PASS, no defect | batch tree, run now |
| Chase | Ad-hoc asserts on `receipt_rules`: 25 inputs (`x-9702`, `xxx9702`, `*`, bullet, `●`, Thai digits, `9702`, `...9702`, `x-702`, `9702x`, `xxxx9702`, 7-digit tails, `x-x-9702`) with the switch on and off; two accounts sharing a tail (ambiguous), inactive account (no match), number plus alternative of one account (one match); `outgoing_transfer` with short sender (ignored only with the switch), ours printed last (incoming) | As designed; off equals old rule | batch tree, run now |
| Chase | `PYTHONPATH=src:tests python -m unittest test_receipt_short_mask -v` in `integration-agent` | OK, 12 tests | batch tree, run now |
| CI | Pull request `Development checks`, [run 46350141696](https://github.com/welct0/MW-Credit-App/actions/runs/46350141696) (the one broad run; PWA stages skipped, no PWA change); agent tests, [run 46350141728](https://github.com/welct0/MW-Credit-App/actions/runs/46350141728) (`test` and `lab`) | Success | `beb2562d` |
| Dewey | `npm run check:docs`; `component-versions.mjs render --check` | 0 failures and 0 warnings; ok (R192) | closure commit |

## Not run
No DEV agent exists, so there is no DEV run of this rule. No live financial write is made except the one reprocessing under the owner's instruction.

## Recovery
Git baseline `main` `1fd8b453` (R191 closed). Fast rollback without redeploy: set `receipt_short_account_mask_enabled` to false with `config-only-change.py restore --tag <tag>` or a new apply; the held job then keeps its current state. Package rollback follows [Operations](../docs/OPERATIONS.md). Posting the reprocessed receipt is a financial write that a rollback cannot undo.

## Open questions
- Owner acceptance of R192, written into the next release's closure or product pull request.
- Closed: whether the PWA receiving-form suggestion should accept the same short mask. The owner answered "Yes, all should be the same" on 30 November 2026; see [R193](../../Change%20Logs/CHANGE_NOTES_R193_PWA_SHORT_ACCOUNT_MASK_2026-11-30.md).

## Remaining work
Owner acceptance of R192. Watch for the first natural short-mask slip (none seen in PROD apart from the reprocessed one). The PWA suggestion follows in R193 (owner decision made).

## PROD promotion record (Forge, 30 November 2026 UTC)
Authority: owner, 30 November 2026, in session: "push all the way to prod, then reprocess Bell2's receipt". Scope: agent code only plus the one config-only switch and the reprocessing of that one held job; no migration (`mw_agent` V15), catalogue change (47), unit change, Grafana change, Cloud Run image, Hosting or Metabase change, and no other financial write.

Package: `main` 8ec80b341b153bbf069f49f1ed4e378bd9ee1bb4 (PR #402, head `beb2562d`). CI: Development checks 46350141696, agent tests 46350141728 (`test` and `lab`). Baseline: agent R181 `5042366b` (`/ready` before the deploy: R181, ready).
Target: project clever-oasis-508610-n7, VM vm-mw-credit-agent (asia-southeast1-a), read from the metadata server and the dry run's identity block.

| Step | Result |
| --- | --- |
| Checkout fast-forward | `update-from-github.sh` 04:00:56Z; HEAD 8ec80b3, clean |
| Dry run | Changed modules `cli`, `config`, `receipt_hold`, `receipt_prepare`, `receipt_rules`, `receipt_run`, `review_resend`; units unchanged; ancestry ancestor; live and repository catalogue 47; with the operator file: schema applied through V15, nothing missing or drifted |
| Config before the freeze | `/root/config.json.pre-r192` (root:mwagent 0640); only `receipt_short_account_mask_enabled` added (false); `check` exit 0 (04:01:28Z) |
| Operator file | Temporary root-only `/root/r192-op` (`postgres` on `mw_agent` through the 5432 proxy, password piped from Secret Manager `mw-credit-ops-cloudsql-postgres-admin`, never printed) created 04:01:38Z, shredded 04:02:23Z |
| Freeze | 04:01:54Z to 04:01:57Z; `runtime-20261130T040154970607Z`; metadata sha256 1680cebc11399215fec4f0f887e9940a388f8833ee4ef6f6acddaf02272a2805 |
| Install and activate | Install to 04:02:11Z (no file removed, units unchanged); activate to 04:02:23Z, probe `e4c56c75-d5d3-459f-97a7-77db87301bb6`; 7 timers and 2 paths resumed |
| Switch on | 04:02:33Z to 04:02:47Z: `config-only-change.py apply --tag r192-short-mask`, backup `/root/config.json.pre-r192-short-mask`, config sha256 0273db7fadf556d8afebc1dbb65d6ccf0f3557d4d8ecbb958bd86aaf2e1dfb9b (root:mwagent 0640); `check` true, `receipt_short_account_mask` true; receiver ready; recognizer and relay ok, enabled, R192 `8ec80b3`; 11 triggers restarted; problems none |
| Readback | `/ready` true, release R192, commit 8ec80b3 (started 04:02:43Z); all `mw-*` timers and paths active; no failed units |
| Run after the switch | Receipt cycle 04:03:02Z to 04:03:21Z exit 0, failures and notification failures none |
| Warnings since the freeze | None (`journalctl -p warning -u 'mw-*'` from 04:01:55Z); the three `mw-conversation-poll` exit failures of the night (21:45Z, 22:54Z, 01:35Z) precede the window |

Reprocessing of Bell2's held receipt (job `fae73e6d…4d794`, slip of 30 November 04:26 Bangkok):

| Step | Result |
| --- | --- |
| Before (read-only) | Job `REVIEW` / `RECIPIENT_UNKNOWN_OR_AMBIGUOUS`, no review, no earlier reconsideration; `loan_manager_prod` (as `codex-cloud-read`): no Payment for the borrower dated 2026-11-30 (04:04:08Z) |
| `receipt-reconsider --job-id <id>` as `mwagent` with the live config and catalogue | 04:04:16Z: `RECONSIDERATION_QUEUED`, `prior_review_superseded` false; lock free, no retry |
| Next receipt cycle | 04:04:21Z to 04:04:55Z exit 0: image read again and matched; review created 04:04:40Z and `POSTED` under `OWNER_AUTHORIZED_AUTO_PAYMENT`; job `REVIEW_REQUESTED` (the state every posted job carries, 504 of 504) |
| Payment (read-only) | One row `pwa:1883310f-6d79-499b-a39d-f75447aa74cd`: `Posted`, ฿500.00 (posted 500.00), 2026-11-30, Bank Transfer, cash account "Dad TTB", bank reference `2026…` |

Recovery: `deploy-runtime.py rollback --commit 5042366bb80eb07a2c42638ba218b99bdd55f4a9` (rollback folder above; needs the same kind of temporary operator file); switch `config-only-change.py restore --tag r192-short-mask`; config before the package `/root/config.json.pre-r192`. The posted payment is a financial write a rollback does not undo.

## Applied (Dewey, 30 November 2026)
Applied and verified in PROD on 30 November 2026 UTC: agent freeze 04:01:54Z, activate 04:02:23Z (`/ready` release R192, commit `8ec80b3`), switch on 04:02:47Z (`config-only-change.py apply --tag r192-short-mask`). The held job was requeued at 04:04:16Z and auto-posted as one ฿500 Bell2 payment dated 30 November (confirmed read-only: one row, Posted; the bank reference equals the slip's reference in uppercase, the normal normalisation). No other financial write, notification or Cloud Run, Hosting, SQL or Grafana change.

## Tag record (Dewey, 30 November 2026)
Annotated tag `R192` (object `34be5d8a`) on `main` `8ec80b341b153bbf069f49f1ed4e378bd9ee1bb4`, created by the Release tag workflow, run [46351169377](https://github.com/welct0407/MW-Credit-App/actions/runs/46351169377), which also publishes the GitHub Release R192. The tag exists on origin.

## Closure records (Dewey)
- Component versions (`derive --release R192 --commit 8ec80b34`): changed in R192 is the integration agent (revision 47); unchanged: PWA frontend (R191), read, command and chat services and schema (R190, V156), notify and jobs (R175), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R192).
- Environment inventory: the Debian agent rows (source checkout, deployed commit `8ec80b34`, catalogue revision 47 unchanged) and the Updated line; Cloud Run, Hosting and Flyway rows unchanged.
- Released wording: the Release tracker carries the R192 row, R193 is Open and the next unused number is R194; Development changes carries the R192 follow-up row; the agent README bullet says Released.
- Pruned at closure (the three newest Released are R192, R191 and R190; Open R193 has no note): `Change Logs/CHANGE_NOTES_R189_BORROWER_UNPAID_CHARGES_2026-11-28.md`, with its inbound links (release tracker, Development changes, environment inventory) repointed to permalinks at `8ec80b34`. No uncited evidence file was found.
