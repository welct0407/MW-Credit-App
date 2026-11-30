# Change notes — R193 PWA slip suggestion accepts a short account mask, 30 November 2026

## Purpose
Owner answer of 30 November 2026 (Asia/Bangkok, verbatim) to the R192 open question whether the PWA receiving-form slip suggestion should accept the same short account mask as the agent: "Yes, all should be the same". The command service's suggestion (`services/receipts/recognizer-rules.mjs`) now matches a printed number such as `x-9702` to the one active cash account, as the agent has since R192. Status: Open; not yet deployed.

Production instruction: the owner's answer approves the change; delivery follows the standing process and the release instruction of this session (DEV first, then PROD, the same coverage as R192 and R191, via the [Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion)). It does not cover financial writes, forced notifications or unrelated changes. Deploy set: the command service image only; no SQL, Hosting or agent change, no backup.

Team: Archie (design), Byte (implementation), Chase (review and tests), Dewey (records), Forge (deployment). Echo is not applicable (no wording change).

## Changes
Baseline `main` `9e27978f` (R192 closed). Design (Archie):
- `services/receipts/recognizer-rules.mjs` (Byte): a printed number of 1 to 3 mask characters followed only by 4 to 6 digits (at most 7 in all, for example `x-9702`, `xxx9702`, `*9702`) fits an active cash account whose number or alternative number ends with those digits. A mask is required, so `9702`, `...9702` and `x-702` never fit. Exactly one account must match, else `account_unmatched` or the ambiguous warning as before.
- Unconditional, no switch: it equals the agent with `receipt_short_account_mask_enabled` on. If that agent switch is ever turned off the two differ; recorded in [Receipts](../integration-agent/docs/RECEIPTS.md#short-account-mask-on-other-bank-slips-r192).
- The suggestion only fills a form the person confirms; recognition never posts a payment.
- Archie found no other account matcher in `apps`, `services`, `database` or `scripts`. No SQL, Hosting, agent, Terraform (beyond image pins), dictionary or wording change.
- Tests (Byte): the unit test of `recognizer-rules.mjs`.
- Records (Dewey): the R193 sentence in the Solution design's receipt recognition paragraph; the divergence sentence in [Receipts](../integration-agent/docs/RECEIPTS.md#short-account-mask-on-other-bank-slips-r192); the closed question in the R192 note; the Release tracker scope row and Development changes. Checked and unchanged: Data dictionary (the contract list names the file only), Data model, Dashboard guide (warning names unchanged), Environment inventory (pins only at promotion), Database README, agent README and Partner review (agent behaviour unchanged).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `node --test tests/unit/receipt-recognition-rules.test.mjs`; `npm test` (all unit tests) | 9 of 9 pass; 1451 tests, 1450 pass, 0 fail | batch tree |
| Byte | `npx biome lint` on the two files (CI `npm run lint` is `biome lint`); `npx tsc -p tsconfig.services.json` | No issues; exit 0 | batch tree |
| Chase | Adversarial review of the diff against the design (no mask, 2 or 3 digit tail, two accounts sharing a tail, alternative number, masked stored number, inactive account, 8 to 15 character masks unchanged, Thai digits) | PASS, no defect | batch tree, run now |
| Chase | Differential harness: JS `matchAccounts` against Python `account_fits(short=True)` (active accounts), 37 printed inputs over 7 synthetic accounts (shared tail, alternative, inactive, masked stored, Thai-digit stored, 7-digit stored) plus a two-number set | Fit sets identical for all 37 inputs and the set | batch tree, run now |
| CI | Pull request `Development checks` (the one broad run) | To be filled | head |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings | batch tree |
| Forge | DEV deploy of the command image (see the DEV deployment record) | To be filled | package |

## Not run
To be filled. No PWA, SQL or agent input changed. A real slip through the form in PROD is not exercised (it needs a natural slip).

## Recovery
Git baseline `main` `9e27978f` (R192 closed; tag `R192`). Rollback is the previous command-service image (R190 build); no SQL, no backup.

## Open questions
- Owner acceptance of R193, written into the next release's closure or product pull request.

## Remaining work
Byte's tests, Chase's review and CI; DEV then PROD deploy of the command image (Forge); the Released move, tag and R194 only in the closure pull request.

## DEV deployment record (Forge, 30 November 2026 UTC)
To be filled by Forge.

## PROD promotion record (Forge, 30 November 2026 UTC)
To be filled by Forge.
