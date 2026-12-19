# Change notes — Instagram token rotation after the account move, 19 December 2026

## Purpose
Owner request of 19 December 2026: the business Instagram account was moved to another Meta account. Confirm the API impact, guide the token regeneration and import the new token. Second occurrence of the [24 November 2026 move](CHANGE_NOTES_INSTAGRAM_TOKEN_ROTATION_2026-11-24.md); the runbook in `docs/OPERATIONS.md` (Instagram access token renewal) applied unchanged.

## Incident
- Cause: the account move revoked the access token. The last good poll finished at 11:27:31 Bangkok; from 11:28:32 to 11:43:27 every `mw-conversation-poll` run exited 2 with `Instagram REJECTED (HTTP 401, code 190, subcode 0)` (16 runs). Timers, the webhook receiver and the tunnel kept running.
- Owner steps (Meta dashboard and Cloud console, outside the agent), following the runbook: account `tttlll8709` re-added to the existing app "MW Collection Agent" under "API setup with Instagram login", Webhook Subscription on, new token generated and added by hand as Secret Manager `mw-instagram-access-token` version 7 (created 04:43:56Z, 11:43:56 Bangkok). The owner disabled versions 5 and 6 (the revoked tokens).

## Changes
- Live, owner instruction of 19 December 2026: `sudo systemctl start mw-instagram-token-refresh.service` at 11:44:23 Bangkok installed version 7 into `/etc/mw-integration-agent/secrets/instagram-access-token.txt` (`{"status": "ok", "action": "synced", "version": 7, "file_age_days": 0.0}`; root:mwagent 0640). No deploy, configuration, catalogue or unit change.
- No document change: the runbook was followed as written.

## Checks
| Command | Result |
| --- | --- |
| `gcloud secrets versions list mw-instagram-access-token` (metadata only) | Version 7 enabled; versions 5 and 6 disabled; 1 to 3 destroyed |
| `instagram_account_id` in the live `config.json` compared with 17841432882176626 | Equal (the account ID did not change with the move) |
| `mw-integration-agent instagram-probe` | `authenticated` true, the expected username, 25 conversations on the page |
| `GET <account id>/subscribed_apps` through the agent's Instagram client (audited read) | One app, `subscribed_fields` `messages` |
| `journalctl -u mw-conversation-poll.service` | Last failure 11:43:27; first success 11:44:56, then 11:46:06 and 11:47:21: 49 conversations, 44 eligible, 0 new messages, 0 failed; no 401 after the install |
| `mw-resource-health` (last run before the install) | `polling` 0, `ig_token` 1, `receipts` 1, `held_receipts` 0, `unnotified_holds` 0, `stalled_jobs` 0 |

## Outage window (11:27:31 to 11:44:23 Bangkok)
- The first poll after the install read the conversations from their stored cursors and found 0 new messages, so nothing arrived in the window.
- No webhook delivery and no receipt job in the window; `held_receipts` 0, so no reconsideration is needed.

## Second revocation (20:46 Bangkok) and version 8
- Version 7 worked from 11:44:56 to 20:45:53. From 20:46:56 every poll failed again with `HTTP 401, code 190, subcode 0`, and the collector's `polling` went 0 (Grafana alert to the owner). The token file and secret were unchanged, so Meta revoked the token.
- One audited read of `GET /me` with the file's token returned Meta's reason (token never printed): "The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons." This is a session reset on the Meta side shortly after the account move.
- Owner steps: a new token generated in the Meta dashboard and added as version 8 (created 14:08:45Z, 21:08:45 Bangkok).
- Live, owner instruction: `mw-instagram-token-refresh.service` started at 21:09:03 Bangkok: `{"status": "ok", "action": "synced", "version": 8, "file_age_days": 0.0}`; file root:mwagent 0640.

| Check | Result |
| --- | --- |
| `instagram-probe` | `authenticated` true, the expected username, 25 conversations on the page |
| `instagram_account_id` compared with 17841432882176626 | Equal |
| `GET <account id>/subscribed_apps` | `subscribed_fields` `messages` |
| Polls after the install | 21:10:06 (1 new message caught up, no image), 21:11:29, 21:12:37: 0 failed conversations, no 401 |
| `mw-resource-health` after the install | `polling` 1, `ig_token` 1, `receipts` 1, `held_receipts` 0, `unnotified_holds` 0, `stalled_jobs` 0 |

Second outage window 20:45:53 to 21:09:03: one text message, picked up by the first poll from its cursor; no webhook delivery and no receipt job, so nothing to reconsider.

## Not run
- No Meta renewal of the new token: it is due when the file is 7 days old, on the daily run of 27 December 2026.

## Recovery
Versions 5 to 7 are revoked, so there is no rollback to them. If the new token fails, generate another in the Meta dashboard, add it as a new secret version and start `mw-instagram-token-refresh.service`.

## Open questions
None.

## Remaining work
None.
