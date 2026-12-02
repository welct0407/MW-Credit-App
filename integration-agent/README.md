# MW Integration Agent

## Current state

- Runs on the Debian 13 VM `vm-mw-credit-agent` (GCP project `clever-oasis-508610-n7`, `asia-southeast1`) as the `mwagent` service user, installed from `/opt/mw-integration-agent-src` (a clone of this repository).
- Always on: the signed Instagram webhook receiver (`mw-instagram-webhook`) behind the Cloudflare tunnel, and the Cloud SQL Auth Proxy units.
- Timers (installed from `systemd/`; which ones are enabled is set by the owner, see the [catalogue](SERVICE_CATALOGUE.md)): conversation poll (every minute), receipt summary (with the `mw-receipt-wake.path` trigger), daily cash statement and its email retry, audit relay (every 30 s) and audit retention.
- State and audit live in the Cloud SQL database `mw_agent`; business data stays in `loan_manager_prod`. AppSheet is retired.
- The Instagram Partner conversation is retired (R091, 23 October 2026; stopped since R090 phase 0): the in-app chat replaced it. Source has no conversation modules, units or keys; catalogue revision 32; agent migration V11 deletes the conversation journal. The live host runs the old package until the R091 deploy, recorded in the [R091 change note](Change%20Logs/CHANGE_NOTES_R091_IG_CONVERSATION_DECOMMISSION_2026-10-23.md).
- R128 (Released 5 November 2026): catalogue revision 36 adds the Instagram-approved Loan Close behind the switch `loan_close_execution_enabled` (on in PROD since 08:17:19Z, default off in the template; see [Partner review](docs/PARTNER_REVIEW.md#loan-close-through-instagram--revision-36-r128-on-in-prod) and the [R128 change note](https://github.com/welct0407/MW-Credit-App/blob/39fe4303/Change%20Logs/CHANGE_NOTES_R128_IG_LOAN_CLOSE_2026-11-05.md)).
- R129 (Released 5 November 2026): the Partner review rebate lines say the payable part is pending payment ("Referral rebate ฿300: pending to Mai") instead of "pay out"; wording only, no catalogue change (see the [R129 agent change note](https://github.com/welct0407/MW-Credit-App/blob/ede185fa/Change%20Logs/CHANGE_NOTES_R129_AGENT_REBATE_PENDING_WORDING_2026-11-05.md)).
- R166 (Released 17 November 2026; deployed to PROD, revision 40 live since 10:13Z): catalogue revision 40 (services unchanged) records each `group_chat_summary` run's effect in `runtime.job_runs` for the Grafana `mw-agent` row 25 and the backlog alert; no agent migration, setting or unit. See the [R166 change note](https://github.com/welct0407/MW-Credit-App/blob/d7b467c0/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_SUMMARY_MONITORING_2026-11-17.md).
- R192 (Released 30 November 2026; deployed to PROD, tag `R192`, switch on): `receipt_short_account_mask_enabled` (default off, catalogue revision 47 unchanged) lets a short other-bank printed account such as `x-9702` (1 to 3 mask characters then 4 to 6 digits) match one Active Cash Account, also in the R177 outgoing-transfer check; no migration; see [Partner review](docs/PARTNER_REVIEW.md#short-account-mask-on-other-bank-slips-r192-30-november-2026) and the [change note](https://github.com/welct0407/MW-Credit-App/blob/2e869a93/integration-agent/Change%20Logs/CHANGE_NOTES_R192_SHORT_ACCOUNT_MASK_2026-11-30.md).
- R181 (Open): `loan_settle_options_enabled` (default off, catalogue unchanged) offers closing one or several loans in the options request, one atomic payment through the agent command schemaVersion 11 (shared migration V153); see [Partner review](docs/PARTNER_REVIEW.md#closing-loans-from-the-options-request-r181-21-november-2026) and the [change note](https://github.com/welct0407/MW-Credit-App/blob/f14ddaca/Change%20Logs/CHANGE_NOTES_R181_IG_LOAN_SETTLE_OPTIONS_2026-11-21.md).
- R179 (Released 21 November 2026; deployed to PROD, tag `R179`): `receipt_hold_designation_enabled` and `receipt_hold_designation_learn_enabled` (default off, catalogue unchanged): a reviewer's reply naming the borrower on a borrower-identity hold re-runs the slip through the normal path; see [Partner review](docs/PARTNER_REVIEW.md#naming-the-borrower-on-a-hold-r179-21-november-2026) and the [change note](https://github.com/welct0407/MW-Credit-App/blob/546a8bfd/integration-agent/Change%20Logs/CHANGE_NOTES_R179_HOLD_REPLY_BORROWER_2026-11-21.md).
- R177 (Released 20 November 2026; deployed to PROD, tag `R177`): `receipt_arrears_auto_enabled` and `receipt_outgoing_ignore_enabled` with `receipt_outgoing_senders` (all default off, catalogue unchanged) and agent migration V15 `monitoring.receipt_ftr_daily_v1()`; see [Partner review](docs/PARTNER_REVIEW.md#arrears-auto-post-and-our-own-outgoing-transfers-r177-20-november-2026) and the [change note](https://github.com/welct0407/MW-Credit-App/blob/5825b2d/integration-agent/Change%20Logs/CHANGE_NOTES_R177_RECEIPT_FIRST_TIME_RIGHT_2026-11-20.md).
- R175 (Released 18 November 2026; deployed to PROD, tag `R175`; with agent migration V14 `audit.events_kind_idx`): catalogue revision 47 (services unchanged): Partner Instagram message wording and layout (options request, plain and close requests, results, hold alerts, icons), one length budget that counts the icon, plain requests re-ask on anything but approval or reject words, and ℹ️ acknowledgements; no new Thai reply words; no unit change. See [Partner review](docs/PARTNER_REVIEW.md) and the [R175 change note](https://github.com/welct0407/MW-Credit-App/blob/a9a6b77/integration-agent/Change%20Logs/CHANGE_NOTES_PARTNER_MESSAGES_2026-11-18.md).
- R174 (Released 18 November 2026; deployed to PROD, tag `R174`): catalogue revision 46 (services unchanged): `receipt-reconsider` and the poll's held-slip recheck supersede a review only while it is undecided and move the job only from the status read, rolling back otherwise (`DECIDED_REVIEW_CANNOT_BE_REOPENED`, `RECONSIDERATION_NOT_ELIGIBLE`); no unit change. See [Partner review](docs/PARTNER_REVIEW.md) and the [R174 change note](https://github.com/welct0407/MW-Credit-App/blob/0f668aa/integration-agent/Change%20Logs/CHANGE_NOTES_RECONSIDER_STATE_GUARD_2026-11-18.md).
- R173 (Released 18 November 2026; deployed to PROD, tag `R173`): catalogue revision 45 (services unchanged): a recheck that plans the same proposal again reserves a new review instead of the superseded review's id, so the job is no longer left in `REVIEW_REQUESTED` with no review; no unit change. See [Partner review](docs/PARTNER_REVIEW.md) and the [R173 change note](https://github.com/welct0407/MW-Credit-App/blob/2636231b/integration-agent/Change%20Logs/CHANGE_NOTES_RECHECK_SAME_PLAN_2026-11-18.md).
- R171 (Released 17 November 2026; deployed to PROD, tag `R171`; agent part): catalogue revision 44 (services unchanged) gives the summary cycle a 15 s Instagram read timeout and one retry per run on 5xx or transport failure, adds `retries` and `first_page.failed` to the effect and fixed `INSTAGRAM_*` error codes; no unit change. The same release also changes the PWA (desktop sync while hidden). See [Conversation poll](docs/CONVERSATION_POLL.md) and the [R171 change note](https://github.com/welct0407/MW-Credit-App/blob/a2d43604/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_RETRY_2026-11-17.md).
- R170 (Released 17 November 2026; deployed to PROD, tag `R170`): catalogue revision 43 (services unchanged) guesses from the poll's stored messages whether a refreshed group is on the 5-conversation first page and skips that page when it is not, and records `first_page` counts in the run's effect. No unit change. See [Conversation poll](docs/CONVERSATION_POLL.md) and the [R170 change note](https://github.com/welct0407/MW-Credit-App/blob/9b111eb9/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_FIRST_PAGE_2026-11-17.md).
- R169 (Released 17 November 2026; deployed to PROD, tag `R169`): catalogue revision 42 (services unchanged) makes a refresh tap faster: the summariser reads one small page first and stops at 100 messages, and `group-chat-refresh-watch` (every 15 s, `mw-group-chat-refresh-watch.timer`, with `mw-group-chat-refresh-wake.path`) starts the run when a request is open. See [Conversation poll](docs/CONVERSATION_POLL.md) and the [R169 change note](https://github.com/welct0407/MW-Credit-App/blob/56a77afc/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_REFRESH_FAST_2026-11-17.md).
- R168 (Released 17 November 2026; deployed to PROD, tag `R168`): catalogue revision 41 (services unchanged) cuts the group chat summary latency: quiet period 600 to 180 s (maximum wait stays 600 s), `mw-group-chat-summary.timer` every minute (installed by hand at promotion), a summariser listing of 25 conversations per page and 100 messages that stops paging once the selected groups are found, and `seconds` and `instagram_calls` in the run's effect. See [Conversation poll](docs/CONVERSATION_POLL.md) and the [R168 change note](https://github.com/welct0407/MW-Credit-App/blob/89bb33d8/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_LATENCY_2026-11-17.md).
- R165 (Released 16 November 2026; deployed to PROD, revision 39 live since 17:18:52Z): catalogue revision 39 (services unchanged) adds the forced refresh of one borrower's group chat summary on request from the PWA's refresh button: the 2-minute `group_chat_summary` run reads `GET /internal/agent/group-chat-refreshes`, summarises that borrower's group first and posts the outcome (`stored`, `unchanged`, `cleared`, `no_group` or `failed`) to `POST /internal/agent/group-chat-refreshes`. No agent migration, setting or unit; it needs app migration V150 and runs under the existing switch. Tag `R165`. See [Conversation poll](docs/CONVERSATION_POLL.md) and the [R165 change note](https://github.com/welct0407/MW-Credit-App/blob/605f334e/integration-agent/Change%20Logs/CHANGE_NOTES_GROUP_CHAT_REFRESH_2026-11-16.md).
- R146 (Open, not deployed): catalogue revision 38 adds `group_chat_summary` (`mw-group-chat-summary.timer`, every 2 minutes, installed disabled; switch `group_chat_summary_enabled`, default off) and agent migration V12 (`runtime.group_chat_summary_state`). The poll marks groups with new substantive text; the service summarises the last 3 days with Claude Opus 5.5 and posts the summary to the command service. No chat text is stored or logged. See [Conversation poll](docs/CONVERSATION_POLL.md) and [Operations](docs/OPERATIONS.md).
- R142 (Released 12 November 2026; deployed and activated in DEV on 11 November 2026 (merge `d2de3330`), follow-up fix `813462e7` on 12 November; DEV accepted by tests; the PROD caller and the Instagram receipt cycle moved to Claude by configuration under the owner's instruction "move everything to prod"; first real PROD use pending): catalogue revision 37 (services unchanged) adds a Claude Opus 5.5 receipt provider with keyless federation and Gemini as automatic fallback, opt-in invisible-character stripping, and the reference read from a CRC-valid slip QR for allowlisted banks (zxing-cpp 3.1.1, `receipt_qr.py`). Per-caller route keys on `receipt_recognition_callers` and the cycle switches are off by default, so PROD and the cycle keep today's behaviour until the owner approves PROD. See [Receipts](docs/RECEIPTS.md#claude-opus-55-reader-and-slip-qr-reference-r142) and the [change note](https://github.com/welct0407/MW-Credit-App/blob/c88b16ee/integration-agent/Change%20Logs/CHANGE_NOTES_R142_RECEIPT_READER_OPUS_QR_2026-11-11.md).
- Deployed version and pins: see the [Environment Inventory](../project/Documents/Environment_Inventory.md#latest-verified-deployments).
- Read next: [Operations](docs/OPERATIONS.md) (deploy route, verification, recovery).

Linux-native foundation for MW Credit integrations on a Debian 13 Google Compute Engine VM. This directory was an earlier standalone repository (archived) and is now part of MW-Credit-App; project-wide rules are in the root [AGENTS.md](../AGENTS.md).

Status: **daily cash statements and receipt review active on Debian; the Partner conversation was retired in R091**. The Debian receiver is live through `https://hooks.mw-credit.com/instagram`. Database roles and sign-in: [PostgreSQL operations](docs/POSTGRESQL_OPERATIONS.md). The statement runs at 00:15 Asia/Bangkok with Partner-master Instagram routing and Microsoft Graph email fallback. Receipt review/payment processing has its own activation switch; see its operating guide and deployment logs. Receipt payments use the shared receipt command API. New ordinary receipts can post automatically under the owner-authorized policy; other actions retain reviewer/manual handling. Lisa-forwarded receipts use verified three-member group identity. See [receipt policy](docs/PARTNER_REVIEW.md). Reviewer-only structured database DML was part of the conversation and is retired (R091).

## Initial target

PostgreSQL state, generic audit and the reviewer/native DELETE route are implemented: see [PostgreSQL operations](docs/POSTGRESQL_OPERATIONS.md).

The earlier persistent Partner conversations (Codex, Gemini, Claude) were retired in R091; their last documentation is in Git history before the R091 commit.

[Daily cash statements](docs/CASH_STATEMENT.md) cover 00:00–00:00 Bangkok posting activity, per-account English/Thai PNGs and the current Partner opt-in. The [maintained business process](docs/BUSINESS_PROCESS.md) documents the Instagram-first and email-fallback flow.

- Machine profile: E2 shared-core, 2 GB memory (`e2-small`; 0.5 fractional vCPU across 2 exposed vCPUs)
- System timezone: `Asia/Bangkok` (`UTC+07:00`), synchronized by NTP
- Backups: regional Compute Engine snapshot policy `default-schedule-1`, attached and verified after VM creation
- Network: static regional external IPv4 `136.85.96.197` (`vm-mw-credit-agent-ip`) retained without public SSH/RDP; normal administration uses Tailscale `100.71.171.91`, with targeted IAP SSH as recovery
- Installed application: `/opt/mw-integration-agent`
- Service account: `mwagent` with a non-login shell
- GCP identity: `mw-integration-agent@clever-oasis-508610-n7.iam.gserviceaccount.com`; Cloud SQL Client is conditionally limited to the production instance, with project-level Monitoring Metric Writer and Logs Writer for Ops Agent telemetry
- Telemetry: Google Cloud Ops Agent 2.71.0 managed by the existing VM policy, collecting guest memory, process, filesystem and system metrics every 60 seconds
- VM Manager inventory: Google OS Config agent enabled with guest attributes publishing Debian OS details on the default inventory cadence
- Administrative overlay: Tailscale 1.102.4 with ordinary public-key OpenSSH; the VM is not an exit node or subnet router
- Cloud SQL transport: Auth Proxy on loopback; role and listener details in [PostgreSQL operations](docs/POSTGRESQL_OPERATIONS.md)
- GitHub transport: repository-scoped read-only deploy key for `MW-Credit-App`; updates are manual, clean-checkout, and fast-forward-only. The Debian source checkout was cut over to this repository on 15 October 2026

## Local verification

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install ./integration-agent
python -m unittest discover -s tests -v
mw-integration-agent check --config config.example.json
```

## Debian preparation

The bootstrap script installs only host prerequisites and the Codex CLI. It does not copy credentials, configure webhooks, enable systemd services, or start business processing. Run it from any working directory; it changes to the service account's home before invoking the Codex installer.

```bash
sudo bash scripts/bootstrap-debian.sh
sudo bash scripts/install-layout.sh
sudo bash scripts/install-cloud-sql-proxy.sh
sudo bash scripts/install-instagram-runtime.sh
sudo bash scripts/install-cloudflared.sh
sudo -u mwagent -H env CODEX_HOME=/var/lib/mw-integration-agent/codex-runtime /var/lib/mw-integration-agent/.local/bin/codex login --device-auth
```

Use device-code authentication on the headless VM. Treat `/var/lib/mw-integration-agent/codex-runtime/auth.json` as a secret and include it only in an explicitly approved credential-recovery design.

The Instagram receiver binds only to `127.0.0.1:8000` and is intended to sit behind the authenticated Cloudflare tunnel. Captured messages are durably deduplicated with status `CAPTURED_NO_PROCESSING`. The outbound adapter cannot send while `instagram_delivery` or `sending_enabled` is false.

The `native-api-probe` command left with the Instagram conversation (R091). The retired `appsheet-probe` command and AppSheet credential installer are removed; AppSheet access keys and app IDs are not runtime inputs. PostgreSQL connects only through the Cloud SQL Auth Proxy on loopback; the reporting role defaults to read-only transactions and has SELECT plus TEMPORARY privileges.

See [operations](docs/OPERATIONS.md) and the [service catalogue](SERVICE_CATALOGUE.md).

The editable [Debian VM connectivity architecture](docs/VM_CONNECTIVITY_ARCHITECTURE.drawio) shows the current network and service boundaries; see its [maintainer notes and preview](docs/VM_CONNECTIVITY_ARCHITECTURE.md).
