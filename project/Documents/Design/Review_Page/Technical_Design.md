# Review page — technical design

Part of the [Review page design](README.md), approved by the owner on 3 December 2026. Implemented and released in R202 (PROD switched on 3 Dec 2026; see the [change note](https://github.com/welct0407/MW-Credit-App/blob/6f6bea99/Change%20Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md)). Facts come from a read-only study of the repository by Archie (architecture) and Forge (infrastructure); file references are as of that date. Nothing was read from a live system.

## Summary

| Question | Answer |
| --- | --- |
| Who decides and records | The integration agent, as today. The app only shows requests and stores answers. |
| How the app sees requests | The agent pushes a copy of each open request and held slip to the command service after every receipt cycle. |
| How an answer reaches the agent | The command service stores it; the agent pulls it on the next cycle (20 second timer) and applies it through the same decision core as an Instagram reply. |
| First answer wins | One answer slot per item in SQL (between app users), then the agent's existing `UPDATE … WHERE state='PENDING'` (between app and Instagram). |
| Slip image | The existing command service receipt reader, from the receipt evidence archive. |
| Notification | The existing web push service, one new event type. |
| New infrastructure | None: no Terraform, IAM, secret or network change. |
| New schema | One business table, its functions and grants, one widened check constraint; authorized by the owner on 3 December 2026. No integration agent migration. |

This follows the pattern already used for group chat refresh requests (R165, [V150](../../../../database/migrations/V150__group_chat_refresh_requests.sql)): the command service owns a table in the business database, and the agent reads and reports through `/internal/agent/*` routes with its Google identity token.

## Where the data lives today

- **Agent state.** Database `mw_agent`, schema `runtime`, on the shared Cloud SQL instance ([PostgreSQL operations](../../../../integration-agent/docs/POSTGRESQL_OPERATIONS.md)). Tables: `partner_reviews`, `partner_review_replies`, `receipt_jobs`, `partner_notices`, `receipt_reconsiderations`, `receipt_assets` (`integration-agent/src/mw_integration_agent/state.py`).
- **A review.** `partner_reviews.proposal` is frozen JSON. States: PENDING, APPROVED, POSTING, POSTED, UNKNOWN, REJECTED, STALE, EXPIRED, SUPERSEDED, MANUAL_REQUIRED. Expiry is creation plus 24 hours (`partner_review.py`, `ReviewStore.reserve`).
- **Request text.** `request_text` renders every request kind from the proposal plus two flags of the receipt job (unidentified sender, named by a reviewer). Nothing has to be derived again, but the wording logic exists in Python only.
- **A hold.** A `receipt_jobs` row with `status='REVIEW'`; `detail` is the reason (`receipt_hold.py`). Its text also needs master data and accounts.
- **The image.** `receipt_assets` (ARCHIVED) holds the object key, hash, generation and type. The original bytes are in the receipt bucket under `receipts/{env}/…` ([Receipt evidence](../../../../integration-agent/docs/RECEIPT_EVIDENCE.md)). There is no display-size copy.
- **No Cloud Run service reads `mw_agent`** and no route exists from Cloud Run to the VM. The VM already calls the command service ([Shared receipt payment API](../../../../integration-agent/docs/SHARED_RECEIPT_PAYMENT_API.md), `services/agent-receipts/runtime.mjs`).

## Routes considered

| Route | Infrastructure change | Risk |
| --- | --- | --- |
| A Cloud Run service reads `mw_agent` | New database role and grants, connection for the command identity; no DEV equivalent | High: breaks the agent journal boundary |
| The app writes answers into the agent journal | As above plus a write grant | High |
| **The agent pushes items to the command service; the app reads and answers in the business database; the agent pulls answers** | **None** | **Low: same audited route as R146 and R165** |
| Cloud Run calls the VM for an immediate answer | New inbound path to the VM, a VM listener, catalogue entry | High: new attack surface |

The third route is the design. Its cost is a delay of typically 5 to 40 seconds between the tap and the result.

## Data flow

```text
Agent receipt cycle (every 20 s)
  1. GET  /internal/agent/review-decisions      answers waiting from the app
  2. apply each answer through the shared decision core; POST the outcome
  3. decide Instagram replies, execute approvals, send notices   (unchanged)
  4. POST /internal/agent/review-items           changed items: new, decided, expired, superseded, results

PWA (reviewer)
  GET  /api/review-items                 open items and items closed in the last 7 days
  GET  /api/review-items/{id}            one item
  GET  /api/review-items/{id}/receipt    the slip image
  POST /api/review-items/{id}/decision   {requestId, code, borrowerId?}
```

## The projected item

The agent composes each item with the same phrase functions that build the Instagram text (`offered_numbers`, `principal_phrase`, `close_line`, `approval_action`, the hold `REASONS`). The app displays what it is given and never works out loan arithmetic itself.

| Field | Content |
| --- | --- |
| `id` | The review ID, or the hold key for a held slip |
| `kind` | `approve`, `options`, `close`, `manual`, `hold` |
| `state` | Open, waiting for the agent, or a closed state with its result |
| Times | Created, expires, decided, with who decided and on which channel |
| Facts | Borrower (ID and names), amount, transfer time, receiving account, bank reference, loans, due and unpaid amounts, check lines; English and Thai where text is composed |
| `approvalAction` | What Approve records, English and Thai |
| `choices` | For an options request: `[{code, label}]` exactly as offered on Instagram, plus the note lines |
| `designationOpen` | For a hold: whether naming a borrower can still settle it |
| Flags | Unidentified sender, named by a reviewer, corrected or updated request |
| Image locator | Object key, hash, generation and type of the archived slip, or none |
| Result | State and result text after execution |

## Database (one migration)

The next free migration number at the time of writing is V158 (schema head 157). Rules: [database/README.md](../../../../database/README.md).

- **Table `pwa_review_items`**: the projected item, plus the answer slot columns (request ID, code, borrower ID, actor, requested at, outcome, completed at). This is the only new table.
- **Functions**: put items (agent side, idempotent upsert that never reopens a closed item), read for a reviewer, request a decision, list waiting decisions (agent side), complete a decision (agent side).
- **Request-decision function** checks, in one transaction: the caller is a current reviewer; the item is open; the code is one the item offers; the slot is free. A second caller gets `ALREADY_DECIDED` with who decided. The same `requestId` again returns the first outcome.
- **Reviewer check**: the SQL already used for agent posting: one Partner with that Login Email, `AI Reviewer` and `IG Integration Enabled` (`services/agent-receipts/runtime.mjs`). It is evaluated on every read and every decision.
- **Notification**: widen the `event_type` and source checks on `pwa_notification_events` to add `review.requested`; the put-items function inserts one event the first time an item appears (dedupe key `review.requested:<itemId>`), eligible to current reviewers only.
- **Grants**: the app role of each environment; the agent role is revoked from the table and uses the routes only, as in V150.
- **Retention**: reads return closed items of the last 7 days. Rows older than 30 days may be deleted by the put-items function; the agent journal remains the record.
- Update the [Data Dictionary](../../Data%20Dictionary/README.md) for the new table and functions in the implementation batch.

## Command service

- Agent routes under `/internal/agent/`, with the existing workload identity check (issuer, audience, email, subject): put items, list waiting decisions, complete a decision.
- Reviewer routes under `/api/review-items`, behind Firebase sign-in, `resolveActor` and the reviewer check. A non-reviewer gets 403.
- All routes return 404 while `REVIEW_APP_ENABLED` is off.
- The items are **not** part of the offline dataset, so devices of non-reviewers never receive them.

## Integration agent

Instagram behaviour must stay byte-identical with the switch off and on.

- **Authorisation split.** `authorize_reply` requires an accepted Instagram notice, a reply link and the sender's Instagram identity, so an app answer cannot use it. Split `ReviewStore.decide` into authorisation and a shared core. Add `authorize_app`: the actor is a current, enabled, unique reviewer, read from fresh master data.
- **Applying an answer.** The shared core runs with `message_id='app:<requestId>'` and the code as text (`yes`, `reject`, `1`, `2`, `2 n`, `3`, or the close code offered). Idempotency stays `partner_review_replies` (primary key `message_id`). First answer wins stays `UPDATE … WHERE state='PENDING'`. The journal audit is unchanged.
- **Execution.** `execute_approved` links an approval to its Instagram notice and would raise `APPROVING_PARTNER_CHANGED` for an app answer (`review_cycle.py`). It needs an `app:` branch that keeps the current-reviewer check.
- **Holds.** The same split for `hold_reply` (`_decide`, `designate`). Naming a borrower sends a `borrowerId` from the picker instead of a typed name. "Record it myself" is navigation in the PWA only.
- **Unchanged.** Validation, duplicate and identity checks before every post, POSTING and UNKNOWN reconciliation, the never-retry rule for unknown outcomes, the 24 hour expiry, result notices, all Instagram texts.
- **Switches.** Agent configuration `review_app_enabled` and `review_app_cutoff`, with a service catalogue revision under [integration-agent/AGENTS.md](../../../../integration-agent/AGENTS.md).
- **New trust.** The agent accepts an answer asserted by the command service for a named Partner. It still re-checks that Partner's reviewer flags itself.

## Slip image

- Route `GET /api/review-items/{id}/receipt` copies the three-phase pattern of the payment image route (`services/payment-command/store.mjs`, `paymentImage`): resolve the locator from the item row, download outside the transaction pinned to generation and hash (`services/receipts/production-agent-receipts.mjs`), then re-check the row and the actor.
- The command identities can already read `receipts/prod/` and `receipts/dev/` in their own environment. No IAM change. Do not widen the prefix conditions.
- The reader caps an image at 5,242,880 bytes; a larger original returns 503 and the page shows "Slip image unavailable". The agent archives originals up to 12 MB, so this can happen.
- The PWA loads the image with `readCachedBlob`, as the payment record does. A cached image is viewable offline.
- No archived asset (for example a hold with reason `RECEIPT_ARCHIVE_UNAVAILABLE`) shows "Slip image unavailable". Answers stay possible, except naming a borrower, which the agent refuses without an image.

## PWA

- Add `review` to `workspaceViews` with `frequent: true` (`apps/pwa/src/live/LiveHeader.tsx`) and filter it in `navigation` (`apps/pwa/src/live-main.tsx`) on a reviewer flag from a startup read.
- New view with list, detail, viewer and confirm, following the [UX design](UX_Design.md). Answers use `OperationConfirm` as an online-only operation.
- After an answer the item is locked and polled every 2 seconds (5 seconds before R203) until the agent reports the outcome. R203 (released 3 December 2026) adds a 5-second agent watcher that wakes the receipt cycle for a waiting answer, so the expected tap to result is about 3 to 8 seconds instead of 5 to 40 seconds ([Partner review](../../../../integration-agent/docs/PARTNER_REVIEW.md#review-page-answer-pickup--revision-49-r203)).
- R215 (7 December 2026, PWA Hosting only; no service, SQL or agent change, [change note](https://github.com/welct0407/MW-Credit-App/blob/d83530b8/Change%20Logs/CHANGE_NOTES_R215_REVIEW_COLLECTION_LINK_AND_MY_ANSWER_2026-12-07.md)): `mineState(item)` in `apps/pwa/src/review-items.ts` is the one place that says what the signed-in reviewer's own answer did: `mine-waiting` (I answered, the agent has not closed it), `mine-applied` (closed, answered in the app by me, the agent names the same person), `mine-unused` (my answer was refused), `other-waiting` (another reviewer's answer is with the agent) or `none`. The To do list gains a last group for `mine-waiting` and the To do and bottom-bar counts leave it out; the list is read every 5 seconds (`LIST_POLL_MS`) only while a `mine-waiting` row is under two minutes old on the device's own clock (counted from when the row was first seen waiting); the count and the group change with the answer itself. `mine-applied` needs the agent to name the app and the same reviewer (for a hold, the app channel alone) and a result in an allow-list (POSTED, APPROVED, POSTING, REJECTED, CLEARED, DESIGNATED, RESOLVED); SUPERSEDED, an empty or missing result and any other or future status are never green. Answers given on Instagram are not marked: the projected item does not say who answered there. The detail's "Collection details" action (`onCollection`, shown only when `facts.borrowerId` is known and no answer is being sent) opens the borrower in Collection as a "review visit": the shell (`apps/pwa/src/live-main.tsx`) keeps the Review page mounted but hidden (`visible=false`, so the header refresh and the review probe follow Collection), shows "Back to review" and returns with `useListReturn` (scroll and chosen option kept, no history entry); any other navigation ends the visit.
- Add a `review` target to the notification handler (`apps/pwa/src/Notifications.tsx`) and a content entry (`services/notifications/content.mjs`).
- Bottom bar count from the list read; refresh on focus and on the existing context refresh.

## Rollout

1. Migration, DEV first, with a verified backup before PROD.
2. Command service with the routes off.
3. Agent projection on (`review_app_enabled`), answers still off.
4. Answers on.
5. PWA with the Review button.

- **Off** means: routes return 404, the agent ignores the queue, Instagram is unchanged. Turning the switches off is the rollback; the table can stay.
- **At switch-on** every open review and hold is projected at once and can be answered. Done is backfilled 7 days from `partner_reviews`. Notifications fire only for items created after `review_app_cutoff`, so old items do not notify.
- **DEV.** There is no DEV integration agent according to the receipt evidence document. DEV testing then uses synthetic projected items in `loan_manager_dev` and the DEV image prefix. Never copy PROD items into DEV.
- PROD deployment needs the owner's promotion instruction ([Release workflow](../../Rules/Release_Workflow.md)).

## Edge cases

| Case | Behaviour |
| --- | --- |
| Answered on Instagram while the detail is open | The poll shows the new state. A late tap returns `ALREADY_DECIDED` with who decided. |
| Two reviewers tap | The SQL slot takes the first; the agent's `state='PENDING'` update is the final guard. |
| App answer and Instagram reply in the same cycle | The agent applies app answers first, then Instagram replies; the second finds the review no longer pending and changes nothing. |
| Expired | The agent's `expire()` is projected; the actions are removed. An answer arriving after expiry is completed as expired. |
| Corrected, rechecked or reconsidered request | The old item closes (superseded or stale). The new review ID is a new item marked "Updated request". An old answer never transfers. |
| Reviewer flag removed | 403 on the next read. A waiting answer is refused by the agent; an approval is refused again at execution. |
| Offline | Cached list is read-only. Answers are never queued. |
| Unknown posting outcome | Shown as "Not confirmed", no action. The agent reconciles by reading back and never posts again. |
| Agent stopped | Items stay visible; an answer waits with "Still waiting; nothing recorded yet". Instagram works as before once the agent runs. |
| Instagram request not delivered | The app answer still works (allowed by the owner, see the [overview](README.md#owner-authorizations-3-december-2026)). |

## Test plan

- **Agent** (`integration-agent/tests/`: `test_partner_review.py`, `test_partner_review_options.py`, `test_review_cycle.py`, `test_hold_reply.py`, `test_hold_designation.py`, `test_review_close.py`): an app answer for every kind and code; Instagram-then-app and app-then-Instagram; the same `requestId` twice; non-reviewer; expired; execution of an `app:` approval; an unknown outcome is not sent again; Instagram texts byte-identical with the switch off and on.
- **SQL** (`database/`): a new review items test (slot, reviewer check, code validation, notification dedupe) and the access matrix test.
- **Services**: the agent receipt command tests (new routes, identity check, 404 when off), notification content tests, image route tests (hash mismatch, over 5 MB, non-reviewer).
- **PWA**: unit tests for navigation (five buttons for a reviewer, four otherwise), the confirm step, the waiting state and the late-answer banner; one end-to-end happy path in the pull request's Development checks.
- **Not automated**: a 360 px WebKit check of the five-button bar in English and Thai; a real push on a reviewer's phone (a PROD test push needs owner scope).

## Unverified facts to check first

Resolved by Archie's contract (3 December 2026); the answers and evidence are in the [change note](https://github.com/welct0407/MW-Credit-App/blob/6f6bea99/Change%20Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md) and are not repeated here. In short: the reviewer flag comes from the list read itself (no startup read), a DEV agent caller is assumed absent, the DEV reader works unchanged, the PROD notify worker may be off and nothing stale is sent, the bottom bar shows on detail pages, and only the replying reviewer gets an Instagram result note.

| Fact | Why it matters |
| --- | --- |
| Which startup read carries a reviewer flag to the PWA | The fifth button depends on it |
| Whether a DEV agent caller exists and is enabled in the DEV receipt policy | Decides between a real and a synthetic DEV test |
| How the DEV receipt reader handles the `receipts/dev/` prefix | DEV image tests |
| Whether the PROD notify worker is currently enabled | The notification depends on it |
| Whether the bottom bar shows on detail pages today | Spacing of the sticky action bar |
| Who receives result notices today when a hold is cleared | Whether other reviewers need an Instagram note |
