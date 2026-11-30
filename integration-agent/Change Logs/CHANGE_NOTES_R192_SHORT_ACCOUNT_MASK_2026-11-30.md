# Change notes — R192 short account mask on other-bank slips, 30 November 2026

## Purpose
Owner request of 30 November 2026 (Asia/Bangkok, verbatim): "I want to change the rule to allow the matching. Take this request to the team, and push all the way to prod, then reprocess Bell2's receipt." Incident: a PROD job for Bell2 (a ฿500 SCB-to-ttb slip of 30 November, 04:26) was held `RECIPIENT_UNKNOWN_OR_AMBIGUOUS` because SCB prints the other-bank recipient as a short mask such as `x-9702`, while the agent required an 8 to 15 character mask of the same length as our account number. Evidence (read-only, PROD, last 30 days, aggregates only): 1 such hold in 973 jobs. Status: Open; not yet deployed.

Production instruction: the owner, 30 November 2026: "push all the way to prod, then reprocess Bell2's receipt". Under the [Release workflow](../../project/Documents/Rules/Release_Workflow.md#promotion) it covers the pull request and merge, the PROD promotion of the agent package, the config-only switch, the tag and the closure pull request, and the reprocessing of that one held job. It does not cover other financial writes, forced notifications or unrelated changes. No DEV agent exists; PROD follows CI directly.

Team: Archie (design), Byte (implementation), Chase (review and tests), Dewey (records), Forge (deployment). Echo is not applicable (no wording change).

## Changes
Baseline `main` `1fd8b453` (R191 closed). Design (Archie, agreed):
- `account_fits` accepts a printed number of 1 to 3 mask characters followed only by 4 to 6 digits (total at most 7, for example `x-9702`, `xxx9702`, `*9702`) when the Cash Account's number or alternative number ends with those digits. A mask is required: `9702`, `...9702` and `x-702` never fit. Patterns of 8 to 15 characters keep the equal-length rule.
- `match_account` is unchanged in outcome: exactly one Active account across all printed numbers, else `RECIPIENT_UNKNOWN_OR_AMBIGUOUS`; there is no precedence of a full number over a short one.
- The R177 `outgoing_transfer` check gets the same relaxation, so our own transfer printed with a short sender is still ignored.
- Switch `receipt_short_account_mask_enabled` (strict boolean, default off in code, reported by `check`; no catalogue revision, which stays 47). With it off the rule is as before. It is switched on in PROD at promotion with `config-only-change.py`.
- Divergence kept on purpose: the PWA receiving-form suggestion `services/receipts/recognizer-rules.mjs` stays strict in R192; extending it is an owner decision.
- No migration, unit, PWA, image, Hosting, Grafana or Metabase change. No wording change.
- Code and tests (Byte): `integration-agent/src/` and `integration-agent/tests/`, with `config.example.json` carrying the new key (Byte).
- Records (Dewey): [Receipts](../docs/RECEIPTS.md) rule step 5 and the R192 section, [Partner review](../docs/PARTNER_REVIEW.md) (the R192 section beside R177), [Operations](../docs/OPERATIONS.md) (activation and rollback of the switch), the [agent README](../README.md) current state, the [Release tracker](../../project/Documents/Release_Tracker.md) scope row and [Development changes](../../project/Documents/Development_Changes.md). Checked and unchanged: Solution design (no architecture or business-meaning change), Data model and Data dictionary (no schema, API or model change), Database README, Environment inventory (pins only at promotion), Resource monitoring and the Dashboard guide, Events bridge, Service catalogue (revision 47).

## Checks
Tree: `1fd8b453` plus the uncommitted batch (commit SHAs not yet assigned).

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `python -m unittest discover -s tests -v` in `integration-agent` (CI-style venv from `requirements.lock`); new `tests/test_receipt_short_mask.py` (12 tests, the 10 design cases) | OK, 1197 tests, 84 skipped (PostgreSQL lab); one unrelated timing flake in `test_chat_relay.test_federation_failures_answer_503` on the first run, passed three times alone and in the final full run | batch tree |
| Byte | `ruff check --no-cache integration-agent` (ruff 0.16.8) | All checks passed | batch tree |
| Chase | Adversarial review of the diff against the design: switch threaded through every caller (`receipt_run` validate and outgoing, `receipt_prepare`, `receipt_hold` held text, `review_resend`, recheck and reconsider via `process`), off by default, 8 to 15 character path unchanged | PASS, no defect | batch tree, run now |
| Chase | Ad-hoc asserts on `receipt_rules`: 25 inputs (`x-9702`, `xxx9702`, `*`, bullet, `●`, Thai digits, `9702`, `...9702`, `x-702`, `9702x`, `xxxx9702`, 7-digit tails, `x-x-9702`) with the switch on and off; two accounts sharing a tail (ambiguous), inactive account (no match), number plus alternative of one account (one match); `outgoing_transfer` with short sender (ignored only with the switch), ours printed last (incoming) | As designed; off equals old rule | batch tree, run now |
| Chase | `PYTHONPATH=src:tests python -m unittest test_receipt_short_mask -v` in `integration-agent` | OK, 12 tests | batch tree, run now |
| CI | Pull request `Development checks` (the one broad run) | To be filled | head |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings | batch tree |

## Not run
To be filled. No DEV agent exists, so there is no DEV run of this rule. No live financial write is made except the one reprocessing under the owner's instruction.

## Recovery
Git baseline `main` `1fd8b453` (R191 closed). Fast rollback without redeploy: set `receipt_short_account_mask_enabled` to false with `config-only-change.py restore --tag <tag>` or a new apply; the held job then keeps its current state. Package rollback follows [Operations](../docs/OPERATIONS.md). Posting the reprocessed receipt is a financial write that a rollback cannot undo.

## Open questions
- Whether the PWA receiving-form suggestion (`services/receipts/recognizer-rules.mjs`) should accept the same short mask (owner decision; strict in R192).

## Remaining work
Byte's tests, Chase's review and CI; promotion (Forge); `receipt-reconsider --job-id` on the held job after deployment, by the end of 1 December 2026 Bangkok (it re-reads the image); the Released move, tag and R193 only in the closure pull request.

## PROD promotion record (Forge, 30 November 2026 UTC)
To be filled by Forge.
