# Change notes — R233 Claude Opus 5.6 for the live services, 22 December 2026

## Purpose
Move the PWA chat, the receipt reader and the group chat summary from Claude Opus 5.5 to Claude Opus 5.6, with every effort and limit unchanged. Owner, 22 December 2026: "Go ok ahead and push all the way to prod", scope chosen as "Rules + all live services" (the orchestration rules ship in the same pull request, [their note](CHANGE_NOTES_ORCHESTRATION_OPUS_5_6_2026-12-22.md)).

## Changes
- Chat: `chat_models` in `infrastructure/dev/chat-service.tf` and `infrastructure/production/chat-service.tf` lists only `claude-opus-5-6` (default); the header comment of `services/chat/server.mjs` (chat-only, so read and command keep their image; the `claude.mjs` header still names Opus 5.5 until those images next change). A thread stored on Opus 5.5 continues on the default model. The model is part of the prompt digest, so the thread opens a new model history seeded from its transcript, and no Opus 5.5 reasoning is replayed.
- Promotion runner: hand-written kind R233 in `scripts/promotion/deploy-business-hosting.mjs`; the chat rule is Opus 5.5 up to R232 and Opus 5.6 from R233.
- Monitoring: `model-prices.json` gains `claude-opus-5-6` at the Opus 5.5 prices (Anthropic charges the same); dashboards regenerated with the R233 tag.
- Grafana source: `infrastructure/grafana/owned-services.tf.json` adopts the two live `team = home-unifi` notification routes and the live provenance setting, which were missing from source; without this the dashboard apply would have deleted both routes. No live policy change.
- Integration agent: `config.example.json`. On the VM only `receipt_claude_model` and `group_chat_summary_model` change, by configuration; the agent code stays on R227. The receipt key is shared by the DEV and PROD callers and the Instagram cycle, so that switch is made once, in the PROD stage. Gemini stays the receipt fallback.
- Documents: Solution Design, monitoring guide, agent Receipts, Conversation poll and Operations.
- Data retention: Opus 5.6 requires Anthropic's 30-day retention of requests and replies. The account accepted the model, so no account setting was changed.

## Checks
| Command | Result |
| --- | --- |
| Side-by-side run on `vm-mw-credit-agent` before any change, synthetic input only, DEV federation rule for slips and chat rounds, no live configuration change | Opus 5.6 and 5.5 each: 6 of 6 slips as expected (5.6 1.4 to 2.3 s, 5.5 1.8 to 4.5 s), a valid Thai and English summary (4.0 s, 4.3 s), and three chat rounds with tool calls and replayed history |
| Lint, typecheck, 367 promotion and chat unit tests, `npm run test:monitoring`, `component-versions.mjs check-source` (Byte, working tree over `34fd87a7`) | Pass (1 test skipped) |
| Terraform fmt, validate and the chat tests (Byte, same tree) | DEV 21 pass, PROD 10 pass |
| Adversarial review of the runner, runtime pins, thread switch and Grafana diff, with one mutation run (Chase, same tree) | No blocking defect |
| Agent unit suite in the cloud session (Byte) | Not conclusive: 23 errors from missing `psycopg` and `zxingcpp`, and 1 failure not traced; the CI run decides |
| `npm run check:docs` | 0 failures, 1 warning that predates the batch |

## Not run
No real slip, group chat or chat thread was sent in the side-by-side run.

Known limitation: A chat page left open through the switch keeps the old model list, so its next message can answer "This model is unavailable right now" once; refreshing the chat loads the new list. Existing R108 behaviour, the thread is kept.

## Recovery
Chat: the previous Cloud Run revision and `CHAT_MODELS_JSON`. VM: `config-only-change.py restore` with the R233 tag. Hosting: redeploy the R232 version. No SQL, so no database recovery.

## Open questions
None.

## Remaining work
CI, DEV deployment, PROD promotion and closure.
