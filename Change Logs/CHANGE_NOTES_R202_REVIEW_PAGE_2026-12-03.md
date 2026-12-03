# Change notes — Review page for the reviewer (R202), 3 December 2026

## Purpose
The owner approved a new PWA Review page on 3 December 2026, where the reviewer answers the receipt requests and held slips that the integration agent sends to Instagram today (the Instagram process stays as it is). This note records the batch in the open release R202; it is a draft until the services, agent and PWA phases are verified.

Team: Archie (contract), Byte (SQL, command service, agent, PWA), Chase (verification, to come), Echo (UX check, to come), Forge (switches, not applicable to this batch), Dewey (records).

| Agent | Model and effort |
| --- | --- |
| Archie | Fable 5.2, high |
| Byte | Fable 5.2, medium |
| Forge | Default; not applicable this batch (no Terraform change now; switching `REVIEW_APP_ENABLED` on later needs one `env` line per environment, in `infrastructure/dev/command-service.tf` and `infrastructure/production/runtime.tf`, with no new resource) |
| Chase | Independent verification (done) |
| Echo | UX review, real WebKit at 360 px (done) |
| Dewey | Default |

## Changes
Status: in development, not applied to DEV or PROD, not published. Design: [Review page design](../project/Documents/Design/Review_Page/README.md). Schema head stays 157 until V158 is applied.

- Owner authorizations (3 December 2026, "Accept your recommendations"; this feature only): one new business table `pwa_review_items` with its functions and grants in one migration; widening the notification event type check to add `review.requested`; an app sign-in alone can answer (the Partner flags decide who is a reviewer); an app answer is allowed when the Instagram message was not delivered; Thai "close loan" on this page is ปิดสัญญา; no home screen badge, only the bottom bar count; no Instagram note to other reviewers when a hold is cleared in the app. Design decisions: one confirm step before each answer, held slips in the first version, a 7-day Done list, an app notification for a new request or held slip. Still needed later: the owner's DEV and PROD deployment instruction, including the integration agent catalogue revision.
- SQL (Byte, done): `database/migrations/V158__review_items.sql` adds the table `pwa_review_items` and six functions (put, reviewer read, answer, waiting read, outcome, notify insert), widens the `event_type` and `source_kind` checks, and replaces `pwa_notify_eligible_v1`, `pwa_notify_content_v5` and `pwa_notify_history_content_v2` in place by exact-count text replacement. Proof: `scripts/database/Test-ReviewItems.sql` and rows in `Test-AccessMatrix.sql`, `Test-NotifyContent.sql` and `Test-StatementBatch.sql`; `database/current/public-functions.sql` regenerated.
- Accepted deviations from Archie's contract (Byte): (1) the put also updates on a state-only change; (2) a replayed `requestId` with a different code or borrower raises 22023; (3) an accepted answer keeps its slot while the item is open; (4) the payload is at most 31,744 bytes at the put and `decided` at most 960; (5) the notify insert returns false unless the item is open; (6) the content functions use exact-count text replacement; (7) `decision` always carries all its keys.
- Unverified facts, resolved (Archie, contract section 1):
  1. No startup read carries a reviewer flag. The flag is the result of `GET /api/review-items` (200 reviewer, 403 or 404 not), read once when the shell is ready and cached, so `/api/preferences` is unchanged.
  2. A DEV agent caller is settleable live only; repository evidence says none exists, so every automated test uses a disposable cluster or a fake pool, and a DEV check uses synthetic items put through the SQL function.
  3. The DEV reader and `receipts/dev/` work without change; the PROD reader needs the receipt ID and receive time in the projection.
  4. Whether the PROD notify worker is enabled is settleable live only; the event insert never depends on it, and eligibility needs the item open and the event under 24 hours old, so a worker switched on later sends nothing stale.
  5. The bottom bar shows on detail pages; the Review action bar uses `.form-sticky-actions` and the bar stays.
  6. Only the replying reviewer gets an Instagram acknowledgement when a hold is cleared; other reviewers' hold alerts retire as `HOLD_RESOLVED_OR_REVIEWER_REMOVED`; the app path queues no result.
- Contract section 7 resolutions (Archie): (1) "no Terraform" against `REVIEW_APP_ENABLED`: one boolean variable and one `env` line per environment (Forge); (2) the notification change is larger than one check (second check, definer insert function, eligibility replacement, two content replacements, two column grants, one table grant), and on Cloud SQL needs temporary `mw_notify_owner_<env>` authority; (3) the confirm step is built inside the Review view, not through `OperationConfirm` and the operation journal; (4) a third agent key `review_app_answers_enabled` is projected as `payload.answerable` and SQL answers `answers_off`; (5) a hold that leaves REVIEW is closed through the `closed` list of the put; (6) a refused answer frees the slot while the item stays open; (7) `payload_sha256` and the `known` list are the agent's comparison base; (8) readers keep pinning the generation they resolve and the key's SHA-256 is the guarantee; (9) a flagged reviewer missing from the secret policy `reviewerPartnerIds` can approve in the app but the post is refused, as on Instagram today; (10) a waiting answer blocks other reviewers with `already_decided` until the agent completes it, with no timeout in the first version.
- Temporary authority needed when V158 is applied: the owner window on `mw_notify_owner_<env>` only (`owner-authority-cli.mjs prepare --owner mw_notify_owner_<env>`, then restore), as V105 and V137, because the migration alters that role's table, replaces its three routines and grants it reads; the migration preflight refuses without it. No other owner window. A PROD apply needs a verified restorable backup first.
- Data Dictionary (Dewey): new entries for the relation `public.pwa_review_items` and the six routines, the two widened checks in `public.pwa_notification_events`, the replaced `pwa_notify_eligible_v1` and `pwa_notify_content_v5`, and a new `pwa_notify_history_content_v2` entry (the dictionary held only the older v1 generation). All are source-based, not captured; a PROD capture refreshes them after promotion. [Database README](../database/README.md): the V158 paragraph.
- Fix round (Byte, `3a743b0`): Chase's findings 1 to 5, each fixed: the agent validates each projected item and re-sends a refused batch in parts; a hold is answerable only after the hold reply cutoff; the reviewer routes answer 404 before authentication while the switch is off; V158 was changed in place so the put locks its rows in ID order (it had been applied nowhere; the migrations and phase8 groups were rerun and pass); tests for a reviewer removed between the image phases and for `REVIEW_APP_SERVICE_DISABLED`. A requestId sent again after its refused answer is not replayed as that refusal (see [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-page-projection-and-app-answers--revision-48-r202-implemented-off)).
- Echo's review (RV-IMPL-01 to 11, with Byte's deviations): RV-IMPL-01 is solved by making the section stop scrolling on its own (the sticky bar no longer covers content); the close confirm wording is "close loan ... now"; the options confirm shows the remaining amount, composed by the agent (Instagram texts unchanged); the warning icon is chosen by text match; manual pill and Thai wording fixed. Echo's first review used real WebKit at 360 px (iPhone 17 Pro Max profile): the bottom bar passes in both languages, "Collection" is 52 px in a 72 px button, and the Thai label fits.
- Services (Byte, `7d4ef1f`, done): agent routes `POST /internal/agent/review-items`, `GET` and `POST /internal/agent/review-decisions` (`services/agent-receipts/runtime.mjs`, `contract.mjs`); reviewer routes `GET /api/review-items`, `GET /api/review-items/{id}`, `GET /api/review-items/{id}/receipt` and `POST /api/review-items/{id}/decision` (`services/payment-command/handler.mjs`, `store.mjs`); the switch `REVIEW_APP_ENABLED` (off by default in code, every route 404 while off, `true` on a non-command role fails start-up; `services/production/business-config.mjs`, `business-runtime.mjs`); push content for `review.requested` (`services/notifications/content.mjs`). Accepted deviations: (1) the routes use the existing `{ok, code}` envelope; (2) the `expired` and `answers_off` refusals and the three 422 refusals also return `item`; (3) the switch on a non-command role fails start-up; (4) with no notice the push title falls back to "Review needed" / "มีรายการรอตรวจสอบ"; (5) an oversized body is 413 `body_too_large`. Dictionary: the Pwa `agent-api`, `human-api`, `notifications-jobs` and `application` entries, [Solution design](../project/Documents/Solution_Design.md) and [docs/Development.md](../docs/Development.md).
- Integration agent (Byte, `390b554`, done): new `integration-agent/src/mw_integration_agent/review_app.py`, `authorize_app` and `decide_app` (reply ids `app:<requestId>`), the `app:` execution branch, switches `review_app_enabled`, `review_app_answers_enabled` and `review_app_cutoff`, catalogue revision 48 with `review_app` (implemented, not deployed). Deviations: `decide_app` checks a replay before authorisation; the cutoff controls only `notify`; closed reviews are projected for 6 days; every review no longer pending is projected as closed with its result status; a hold cleared from the app carries only the channel; no new audit events. Records: [agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R202_REVIEW_APP_2026-12-03.md), [catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md) and its Partner review, Operations and Receipts docs.
- PWA (Byte, `c050438`, done): `apps/pwa/src/ReviewWorkspace.tsx` and `review-items.ts` (new), `live-main.tsx`, `live/LiveHeader.tsx`, `Notifications.tsx`, `read-cache.ts`, `live-style.css`; `tests/unit/review-pwa.test.mjs` and `tests/e2e/review-independent.spec.ts`. Deviations: (1) the list response carries `reviewer:true` and the fifth button shows only when it is present (`store.mjs` adds the key); (2) the flag is remembered in `localStorage` by user id, so the button shows on an offline start; (3) polling continues while a closed item is still APPROVED or POSTING; (4) the options confirm button reads "Confirm: <label>" for now, Echo reviewing; (5) check lines have no per-line icons; (6) no custom pinch zoom in the image viewer; (7) no per-type labels in the notification history. Records: Solution design, the dictionary `application.yaml` and `human-api.yaml`, Development changes R202 row, the Review page design status lines and the Documents README row.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `mw-db-ci -Group migrations` | Pass on a disposable cluster, C collation only (`en_US.UTF-8` is not installed in this session), so CI is the first run under the DEV and PROD collation | `97d9df2` |
| Byte | `mw-db-ci -Group phase8` | Pass on a disposable cluster, C collation only, as above | `97d9df2` |
| Byte | Chat schema digest test | 3 pass, 1 skipped | `97d9df2` |
| Byte | Lint | Clean | `97d9df2` |
| Byte | Focused node tests (`tests/unit/review-items.test.mjs`, `tests/unit/notification-content.test.mjs`) | 45 pass, 1 skipped | `7d4ef1f` |
| Byte | `npm run check` | 1529 tests, 0 fail | `7d4ef1f` |
| Byte | `npm run lint` | Clean apart from warnings that were already there | `7d4ef1f` |
| Byte | `python -m unittest discover` in `integration-agent/` | 1215 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; unrelated to this change, CI Agent tests will cover it | `390b554` |
| Byte | `ruff check` | Clean | `390b554` |
| Dewey | Catalogue, config-only-change and config tests | 35 run; the only error is `psycopg` not installed here, as before the change | `390b554` |
| Byte | `node --test tests/unit/review-pwa.test.mjs` | 9/9 | `c050438` |
| Byte | `tests/e2e/review-independent.spec.ts` on mobile-chromium | 3 pass, 1 skipped (the screenshot helper) | `c050438` |
| Byte | `npm run check` | 1537 pass, 1 skipped | `c050438` |
| Byte | `npm run lint` | One existing warning | `c050438` |
| Chase | Independent verification | No blocking defects; real two-session checks on a disposable cluster (V1 to V158 with the PROD default-privilege replay); every result reused from Byte's runs; low findings fixed in `3a743b0` | `c050438` |
| Echo | Real WebKit at 360 px, iPhone 17 Pro Max profile | Bottom bar passes in English and Thai; "Collection" 52 px in a 72 px button; the Thai label fits | |
| Echo | Implementation review RV-IMPL-01 to 11 | Fixed in `3a743b0`; remaining deferrals in the UX design | `3a743b0` |
| Byte | Fix round: `npm run check` | 1537 pass, 1 skipped | `3a743b0` |
| Byte | Fix round: `npm run lint`, `ruff check` | Lint clean except one pre-existing warning; ruff clean | `3a743b0` |
| Byte | Fix round: `mw-db-ci -Group migrations` and `-Group phase8` | Exit 0 (C collation only, as before) | `3a743b0` |
| Byte | Fix round: `test_review_app` | 30 pass | `3a743b0` |
| Byte | Fix round: `tests/e2e/review-independent.spec.ts` on mobile-chromium | 3 pass, 1 skipped | `3a743b0` |
| CI | Development checks, Database migrations, Agent tests | Pending the pull request run | |
| Echo | Recheck on mobile-webkit at 360 px | RV-IMPL-01, 02 and 03 pass; 05, 07 and 08 to 11 pass. Two Should items were then done: the reopen sentence appears on the card only, and the agent sends `facts.warnLines`, which the PWA uses instead of matching text | `5a5f7d7` |
| Byte | Round 3: `deploy-runtime.py` and its tests | `deploy-runtime.py` takes live catalogue revision 47 to candidate 48 by adding only `review_app` (disabled, implemented); the historical deploy tests now build revision 47 by removing `review_app` | `5a5f7d7` |
| Byte | Round 3: full agent suite `python -m unittest discover` | 1222 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; CI Agent tests cover it | `5a5f7d7` |
| Byte | Round 3: `test_review_app`; `ruff check` | 31 pass; ruff clean | `5a5f7d7` |
| Byte | Round 3: `node --test tests/unit/review-pwa.test.mjs`; e2e on mobile-chromium | 9 pass; 3 pass, 1 skipped | `5a5f7d7` |
| Byte | Round 3: `npm run check`; `npm run lint` | Exit 0; exit 0 with one existing warning | `5a5f7d7` |
| Dewey | `npm run check:docs`; dictionary `index` and `validate` | 0 failures and 0 warnings; validate ok | `5a5f7d7` working tree |

## Not run
- Any run under the `en_US.UTF-8` collation: not installed in the session; CI is the first.
- Any DEV or PROD action: V158 is not applied, and no deployment is authorized yet.
- A real push on a reviewer's phone (a PROD test push needs owner scope).

## Recovery
Git baseline R201 `283cf277` (tag `R201`). Before deployment, revert the R202 commits. After V158 is applied, the command service switch `REVIEW_APP_ENABLED` and the agent switch `review_app_enabled` turn the feature off and the table can stay; prefer a forward fix, and restore from the verified V157 backup only if needed.

## Deployment
Not deployed: V158 is applied nowhere, and every switch is off. Rollout follows the five steps of the [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md#rollout) under the owner's DEV and PROD instruction. Needed then:
- Forge adds one `REVIEW_APP_ENABLED` env line per environment (`infrastructure/dev/command-service.tf`, `infrastructure/production/runtime.tf`).
- The temporary `mw_notify_owner_<env>` authority for V158, and a verified backup before PROD.
- The integration agent catalogue revision 48 through `deploy-runtime`, and the agent config keys `review_app_enabled`, `review_app_answers_enabled` and `review_app_cutoff`.
- Caveat (Archie's finding 9): a reviewer missing from the secret policy `reviewerPartnerIds` can answer in the app, but the post is refused, exactly as on Instagram.
- Caveat: the agent has no separate overpayment check line today; the Lump Sum effect shows in the approval line, so the warning flag (`facts.warnLines`) currently marks only the sender note.

## Open questions
- The owner's authorization names the event type check; the migration also widens the `source_kind` check, adds a definer insert function, replaces the eligibility and two content functions and grants the notify owner reads. Archie reads the design's "functions and grants" as covering it; the owner is told here.
- The owner's DEV and PROD deployment instruction, including the integration agent catalogue revision, is still needed.

## Remaining work
CI on the pull request; deployment under the owner's instruction; owner acceptance. The evolving documents are updated except the deployment-time ones (agent docs, service catalogue, Development changes R202 row, Review page design status, Solution design, PWA data model, Environment inventory at deployment); the deployment record and owner acceptance.
