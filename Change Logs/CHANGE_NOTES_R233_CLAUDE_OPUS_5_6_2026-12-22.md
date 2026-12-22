# Change notes — R233 Claude Opus 5.6 for the live services, 22 December 2026

## Purpose
Move the PWA chat, the receipt reader and the group chat summary from Claude Opus 5.5 to Claude Opus 5.6, with every effort and limit unchanged. Owner, 22 December 2026: "Go ok ahead and push all the way to prod", scope chosen as "Rules + all live services" (the orchestration rules ship in the same pull request, [their note](CHANGE_NOTES_ORCHESTRATION_OPUS_5_6_2026-12-22.md)). Owner, later the same day: "close the release once prod is verified". Batch state: Released to DEV and PROD on 22 December 2026 (PR #493): the chat service, the VM configuration, PWA Hosting and the Grafana dashboards.

## Changes
- Chat: `chat_models` in `infrastructure/dev/chat-service.tf` and `infrastructure/production/chat-service.tf` lists only `claude-opus-5-6` (default); the header comment of `services/chat/server.mjs` (chat-only, so read and command keep their image; the `claude.mjs` header still names Opus 5.5 until those images next change). A thread stored on Opus 5.5 continues on the default model. The model is part of the prompt digest, so the thread opens a new model history seeded from its transcript, and no Opus 5.5 reasoning is replayed.
- Promotion runner: hand-written kind R233 in `scripts/promotion/deploy-business-hosting.mjs`; the chat rule is Opus 5.5 up to R232 and Opus 5.6 from R233.
- Monitoring: `model-prices.json` gains `claude-opus-5-6` at the Opus 5.5 prices (Anthropic charges the same); dashboards regenerated with the R233 tag.
- Grafana source: `infrastructure/grafana/owned-services.tf.json` adopts the two live `team = home-unifi` notification routes and the live provenance setting, which were missing from source; without this the dashboard apply would have deleted both routes. No live policy change. This source change is not in the package `52ef9c25`: PR #494 (open) carries it.
- Integration agent: `config.example.json`. On the VM only `receipt_claude_model` and `group_chat_summary_model` change, by configuration; the agent code stays on R227. The receipt key is shared by the DEV and PROD callers and the Instagram cycle, so that switch is made once, in the PROD stage. Gemini stays the receipt fallback.
- Documents: Solution Design, monitoring guide, agent Receipts, Conversation poll, Operations and (at closure) the service catalogue text.
- Data retention: Opus 5.6 requires Anthropic's 30-day retention of requests and replies. The account accepted the model, so no account setting was changed.

## Checks
| Command | Result |
| --- | --- |
| Side-by-side run on `vm-mw-credit-agent` before any change, synthetic input only, DEV federation rule for slips and chat rounds, no live configuration change | Opus 5.6 and 5.5 each: 6 of 6 slips as expected (5.6 1.4 to 2.3 s, 5.5 1.8 to 4.5 s), a valid Thai and English summary (4.0 s, 4.3 s), and three chat rounds with tool calls and replayed history |
| Lint, typecheck, 367 promotion and chat unit tests, `npm run test:monitoring`, `component-versions.mjs check-source` (Byte, working tree over `34fd87a7`) | Pass (1 test skipped) |
| Terraform fmt, validate and the chat tests (Byte, same tree) | DEV 21 pass, PROD 10 pass |
| Adversarial review of the runner, runtime pins, thread switch and Grafana diff, with one mutation run (Chase, same tree) | No blocking defect |
| Agent unit suite in the cloud session (Byte) | Not conclusive: 23 errors from missing `psycopg` and `zxingcpp`, and 1 failure not traced; the CI run below decides |
| Pull request #493 (tested head `cc09c686`): `Development checks` run 50985959610 | Success, `e2e` skipped because no app or e2e file changed since R232 (e2e evidence: the R232 run 50829926851) |
| Pull request #493: `Agent tests` run 50985959617 | Success (this decides the cloud-session result above) |
| Pull request #493: `Database migrations` run 50985955328 | Success |
| `npm run check:docs` | 0 failures, 1 warning that predates the batch |

## Not run
No real slip, group chat or chat thread was sent in the side-by-side run. After the deploy, no real PROD chat turn, slip, PWA recognizer read or group chat summary has used Opus 5.6 yet (see the PROD promotion record); that stays open until one does.

Known limitation: A chat page left open through the switch keeps the old model list, so its next message can answer "This model is unavailable right now" once; refreshing the chat loads the new list. Existing R108 behaviour, the thread is kept.

## Recovery
Chat: the previous Cloud Run revision and `CHAT_MODELS_JSON`. VM: `config-only-change.py restore` with the R233 tag. Hosting: redeploy the R232 version. No SQL, so no database recovery. The exact rollback values (DEV and PROD) are in the sections below and the pins in the [Environment inventory](../project/Documents/Environment_Inventory.md).

## Open questions
None.

## Remaining work
Done: merged, deployed to DEV and PROD and Released on 22 December 2026 (records below). Still open:
- Not verified: a real PROD chat turn, slip, PWA recognizer read and group chat summary on Opus 5.6. The first real ones should be read in the logs and the cost panel.
- Owner acceptance of R233 and the earlier releases.
- Component drift for the PWA: `component-versions.mjs drift` reports the PWA as drift in DEV and PROD (live `R233`, expected `R232`). The R233 tag does not clear it. Cause: `build-version.json` carries `release` but no `commit`, so the tool falls back to comparing release labels, while the registry derives the PWA as last changed in R232 (no `apps/pwa` or other PWA path changed in R233) and the build is labelled R233. It stays until a release changes the frontend source (the label and the derived release then agree) or the tool compares the build version instead; no code was changed. The PROD chat drift seen before the tag (live R233, expected R231) cleared with it.

## DEV deployment (Forge, 22 December 2026 UTC)
Chat service and PWA Hosting; read, command, notify and jobs unchanged; no SQL.
- Image build `c718cbcb`, digest `sha256:d48de37b…`. Two earlier builds (`58a429aa`, `6939d805`) failed the smoke step before any push because of restrictive clone file permissions.
- Terraform 0 add, 1 change, 0 destroy (the chat image and `CHAT_MODELS_JSON`), 06:11:47Z to 06:12:24Z, re-plan clean. Chat `mw-credit-app-chat-dev-00104-4fg` at 100%; read `00134-8gc`, command `00152-5dc`, notify `00039-xv5` and jobs `00039-7jl` unchanged. Activation tfvars generation `1797919972994657` (previous `1797790966851593`).
- Hosting `ac882d3d6fa1dd8d` (release `1797920011393000`, about 06:13Z).
- Verification: the three origins serve R233; `sw.js` is no-store; 401 without a token; no ERROR logs. Signed-in synthetic chat: a new thread with a tool question and a follow-up, and a thread started on Opus 5.5 before the deploy, were all served by `claude-opus-5-6` (six relay calls, all 200). Two test threads remain in DEV.
- Rollback: `dev.activation.before-r233.tfvars` (chat `00103-5xr`, image `1baf61f1…`); Hosting `5a030698ae25fa10`.

## PROD promotion record (Forge, 22 December 2026 UTC)
Chat service, PWA Hosting and the VM configuration; schema stays V172 (verified read-only at 06:15:16Z, no SQL); read, command, notify and jobs unchanged. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: `main` `52ef9c25cad2d0da0a1335d8aefeb26b76048525` (PR #493, tested head `cc09c686`); baseline R232 `305d1964`.
- CI evidence: Development checks run 50985959610, Agent tests run 50985959617 and Database migrations run 50985955328, all success (the e2e job was skipped; the e2e evidence is the R232 run 50829926851).
- Chat: image build `dfc78d05`, digest `sha256:9fb766277c6ddf776151da63637d583e086d0960ad96c19426b79ff9ddab3d5d`; Terraform plan 0/1/0 (sha256 `430a6efb…`), applied 06:18:05Z to 06:18:31Z, re-plan clean. Chat `mw-credit-app-chat-prod-00086-c4r` at 100%; read `00101-pp2`, command `00107-jth`, notify `00037-j6j` and jobs `00037-v2l` unchanged. Activation tfvars generation `1797920333168799`. The previous generation `1797791585465243` held the stale R228 images: the canonical activation files in the bucket had not been refreshed at R231; they are current now.
- Hosting PROD: `6c4ede0ffabeee0b` to `0e727cdf3b36fcf7` (release `1797920398998000`, 06:19:16Z to 06:20:05Z; public version `5a3f5691e950f9e6712f5fdf`, 19 files). Applied package sha256 `1fc47d95…` (approved `f8cae25a…`; the package was rebuilt only with the applied read-back); receipt sha256 `3c83c180e4c5f8f1d73603ac62412e457228ed9f790c72990ad08fe23425cbd1`. Rollback: `6c4ede0ffabeee0b` (release `1797866669188000`, R232).
- VM `vm-mw-credit-agent` (shared by DEV and PROD): `config-only-change.py apply --tag r233-opus-5-6`, 06:20:25Z to 06:20:31Z, changing only `receipt_claude_model` and `group_chat_summary_model`; configuration sha256 `1a5b1d68…` to `388b31ec…`. The agent code stays R227 `5872079`. Receiver ready, recognizer and relay `/healthz` 200, 12 triggers restarted, no failed units; the next natural health, receipt, summary and poll cycles were clean. One synthetic slip was read by `claude-opus-5-6` in 2.5 s without a Gemini fallback (the reader was called directly, not through the recognizer HTTP route). Rollback: `config-only-change.py restore --tag r233-opus-5-6`.
- Verification (read-only): `/health` R233 on the chat service, the three origins, 401 without a token, no ERROR logs since 06:07Z.
- Not verified: no real PROD chat turn, slip, PWA recognizer read or group chat summary has used Opus 5.6 as of 06:31Z (read-only counts); the signed-in chat test ran in DEV only.
- No payment, forced notification, mail or DM.
- Grafana: the first plan would have removed the two live `team = home-unifi` notification routes, which were not in source, so nothing was applied until PR #494 (merge `050160c4`) added them. Saved plan 0 add, 5 change, 0 destroy (sha256 `19a7aa08ef4287eae1c5cc59a202c8b26f326d6a683eab9bdd582f10c4c9bb70`), applied 06:30:05Z to 06:30:19Z, re-plan clean. The five dashboards carry `release:R233`, the three changed `mw-cost` panels return data, both home routes are unchanged. The Opus 5.6 price row has no real question to price yet. Rollback: a plan with the R232 dashboard files that keeps the policy source; a plan from plain R232 source would remove the home routes.
- Chat rollback file: `production.activation.before-r233.tfvars` in `promotion-packages/r233p/` (R231 image `13b03efe…`, Opus 5.5; the DEV file `dev.activation.before-r233.tfvars` is beside it). Do not restore the previous generations of the canonical activation files (PROD `1797791585465243`, DEV `1797790966851593`): they hold the R228 images.
- Evidence (private, by path only): `promotion-packages/r233p/` in the private operator bucket.

## Tag record (Dewey, 22 December 2026)
Tag `R233` (annotated, object `8122ac8445cdb9172af701d4000b07459021e285`) on `52ef9c25cad2d0da0a1335d8aefeb26b76048525`, created by the Release tag workflow [run 50989839594](https://github.com/welct0407/MW-Credit-App/actions/runs/50989839594) (success).

## Closure records (Dewey)
- Component versions (`derive --release R233`): Chat service R233 (changed) and Grafana dashboards R233 (changed); the PWA frontend R232, API read and command R231, notification worker, jobs worker and the database schema R228 (V172), the integration agent R227 (revision 51; the VM change was configuration only), Metabase reports R221. `render --write` ok, `render --check` ok.
- Drift (read-only, `drift --env all`, run after the tag was fetched, no `--observed` file): drift 2, both the PWA (DEV and PROD, live `R233` against expected `R232`; cause in Remaining work); the chat service matches in DEV and PROD (R233 `52ef9c25`) and read and command match (R231); the credentialed facts (notify, jobs, schema, agent, Grafana, Metabase) were not observed, so 11 stay unverified.
- Release tracker: R233 Released, R234 Open with no items, next unused R235. Environment inventory: the R233 DEV and PROD Hosting rows, the DEV and PROD Cloud Run rows, the Debian agent host model row, the component versions block and the header line.
- Prune (22 December 2026): deleted `Change Logs/CHANGE_NOTES_R230_CI_SHARD_BALANCE_2026-12-21.md` (R230 fell out of the three most recent Released releases R233, R232 and R231); its links point to commit `52ef9c25`. The orchestration-rules note stays (it is the R233 pull request's second note).
