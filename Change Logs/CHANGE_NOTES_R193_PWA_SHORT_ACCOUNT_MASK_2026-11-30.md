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
| Forge | DEV deploy of the read, command and chat images (see the DEV deployment record) | `/health` R193, 401 without a token, no ERROR or 5xx | `c86652e8` |

## Not run
To be filled. No PWA, SQL or agent input changed. A real slip through the form in PROD is not exercised (it needs a natural slip).

## Recovery
Git baseline `main` `9e27978f` (R192 closed; tag `R192`). Rollback is the previous command-service image (R190 build); no SQL, no backup.

## Open questions
- Owner acceptance of R193, written into the next release's closure or product pull request.

## Remaining work
Byte's tests, Chase's review and CI; DEV then PROD deploy of the command image (Forge); the Released move, tag and R194 only in the closure pull request.

## DEV deployment record (Forge, 30 November 2026 UTC)
Authority: the owner, 30 November 2026: "Yes, all should be the same", following "push all the way to prod" (DEV first). Package `main` `c86652e89b04aa40ff1e721e6b717b14ef164dd9` (PR #404 merge, head `3c191033`); Development checks run 46355047309 and database CI run 46355025396 passed. Components: the read, command and chat images. The role derivation (`scripts/promotion/generic-roles.mjs`) finds that all three entry points reach `services/receipts/recognizer-rules.mjs` through `services/payment-command/store.mjs`, so the shared image changes all three, as in R183 and R190. Between R190 `c58042f6` and the package, the only image input that changed is that file. No SQL, Hosting, notify, jobs, agent, Grafana or other infrastructure change.

| Step | Result |
| --- | --- |
| Before | Read `mw-credit-app-read-dev-00109-dv7`, command `mw-credit-app-command-dev-00126-2rs`, chat `mw-credit-app-chat-dev-00078-c4m` on `c725b39b…` (R190); notify `00034-744` and jobs `00034-txx` on `06c6ba44…`. The state bucket's `activation/dev.activation.tfvars` (generation `1795886671508589`) was saved as `dev.activation.before-r193.tfvars`; the plan from it showed no changes |
| Image | `mw-credit-app/api@sha256:8aeaf93ba30c4ea4b30b80b454a553694ae543394ee43d935965990621a7de87` (Cloud Build `e11f89f1-89b5-493c-8c42-c370af4c2b52`, `cloudbuild-command.yaml`, `_MW_RELEASE=R193`, from a clean clone at the package commit, 04:50:40Z to 04:51:08Z) |
| Cloud Run | Plan 0 add, 3 change, 0 destroy (`read_api`, `command_api`, `chat_api`), plan sha256 `2bc6661e…78c2`; in the JSON export the only difference is `template[0].containers[0].image`. Applied 04:52:33Z to 04:53:08Z; re-plan clean; activation file uploaded (generation `1796014422230223`). Revisions: read `mw-credit-app-read-dev-00110-9qg`, command `mw-credit-app-command-dev-00127-g9w`, chat `mw-credit-app-chat-dev-00079-qmw` (100%); notify and jobs unchanged |
| Verified | To 04:54:31Z: `/health` of the three services R193 `c86652e8`; 401 without a token (read `/api/collection`, command `/api/receipts/read`, chat `/api/chat/models`); no ERROR or 5xx entries from the five DEV services since 04:52:30Z |

Rollback: `dev.activation.before-r193.tfvars` (image `c725b39b…`; read `00109-dv7`, command `00126-2rs`, chat `00078-c4m`), an image-only 3-change plan. The private files are under `promotion-packages/r193/` in the operator-private bucket.

## PROD promotion record (Forge, 30 November 2026 UTC)
Authority: the owner, 30 November 2026: "Yes, all should be the same", following "push all the way to prod". Scope: the read, command and chat images only. No SQL, backup, Hosting, notify, jobs, agent, Grafana or other infrastructure change; no authenticated read, financial write or forced notification.

Package: `main` `c86652e89b04aa40ff1e721e6b717b14ef164dd9` (PR #404 merge, head `3c191033`); baseline for the services: R190 `c58042f6`; Hosting R191. Target: project `clever-oasis-508610-n7`, services `mw-credit-app-{read,command,chat,notify,jobs}-prod` in `asia-southeast1`, Terraform state `mw-credit-app-prod-tfstate-737787224638` (prefix `application`). The Hosting runner was not run (no frontend change; R183 precedent). Private package `promotion-packages/r193/` (outside Git).

| Step | Result |
| --- | --- |
| Before | Read `mw-credit-app-read-prod-00075-mpk`, command `mw-credit-app-command-prod-00080-w9z`, chat `mw-credit-app-chat-prod-00059-p5s` on `efe9a736…` (R190), `/health` R190 `c58042f6`; notify `00032-khj` and jobs `00032-9nr` on `237a3d22…`; Hosting `build-version.json` R191. `activation/production.activation.tfvars` (generation `1795887745763700`) saved as `production.activation.before-r193.tfvars`; the plan from it showed no changes |
| Image (first live step) | `mw-credit-app-prod/api@sha256:ba8fddee69560d8bb818d3ac939a5d23f46bf53a64fded22baa6ee3896a4ea5b` (Cloud Build `3aacd619-798d-4029-864c-66bcfb144a56`, `cloudbuild-business.yaml` as `mw-credit-app-build-prod`, source in `mw-credit-app-prod-builds-737787224638`, `_MW_RELEASE=R193`, same clean clone, 04:54:51Z to 04:55:17Z) |
| Cloud Run | `runtime_image_overrides` read, command and chat set to the new digest. Plan 0 add, 3 change, 0 destroy (`chat[0]`, `foundation["command"]`, `foundation["read"]`), plan sha256 `c63f412b…0b06`, JSON `5d68c589…61e6`; in the JSON export the only difference is `template[0].containers[0].image`. Applied 04:58:45Z to 04:59:21Z; re-plan clean; activation file uploaded (generation `1796014789433613`). Revisions: read `mw-credit-app-read-prod-00076-r7f`, command `mw-credit-app-command-prod-00081-nqw`, chat `mw-credit-app-chat-prod-00060-br5` (100%) |
| Verified, read-only | To 05:00:19Z: `/health` of the three services R193 `c86652e8`; 401 without a token (read `/api/collection`, command `/api/receipts/read`, chat `/api/chat/models`); notify `00032-khj` and jobs `00032-9nr` unchanged on `237a3d22…`; Hosting still R191; no ERROR, 42501 or 409-and-above entries from the five services in DEV or PROD since 04:52:30Z |

Rollback: `production.activation.before-r193.tfvars` (image `efe9a736…`; read `00075-mpk`, command `00080-w9z`, chat `00059-p5s`), an image-only 3-change plan; nothing for SQL or Hosting.
