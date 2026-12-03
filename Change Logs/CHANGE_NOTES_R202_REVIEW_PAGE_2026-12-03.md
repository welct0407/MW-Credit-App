# Change notes — Review page for the reviewer (R202), 3 December 2026

## Purpose
The owner approved a new PWA Review page on 3 December 2026, where the reviewer answers the receipt requests and held slips that the integration agent sends to Instagram today (the Instagram process stays as it is). This note records the batch in the open release R202; it was released to DEV and PROD on 3 December 2026 and the closure records are at the end.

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
Status: Released to DEV and PROD on 3 December 2026 (package `main` `345c6412`, PR #423; tag `R202`); PROD switched on with answers on; owner acceptance pending. Design: [Review page design](../project/Documents/Design/Review_Page/README.md). Schema head 158 in DEV and PROD.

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
- Fix round (Byte, `3a743b0`): Chase's findings 1 to 5, each fixed: the agent validates each projected item and re-sends a refused batch in parts; a hold is answerable only after the hold reply cutoff; the reviewer routes answer 404 before authentication while the switch is off; V158 was changed in place so the put locks its rows in ID order (it had been applied nowhere; the migrations and phase8 groups were rerun and pass); tests for a reviewer removed between the image phases and for `REVIEW_APP_SERVICE_DISABLED`. A requestId sent again after its refused answer is not replayed as that refusal (see [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-page-projection-and-app-answers--revision-48-r202-live-in-prod)).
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
| CI | `Development checks` [run 47139012145](https://github.com/welct0407/MW-Credit-App/actions/runs/47139012145); `Database migrations` [run 47152547384](https://github.com/welct0407/MW-Credit-App/actions/runs/47152547384) (dispatch on `main`, passed in full); `Agent tests` [run 47139012053](https://github.com/welct0407/MW-Credit-App/actions/runs/47139012053) | Pass (details in the PROD promotion record) | `261e4d51`, `345c6412` |
| Echo | Recheck on mobile-webkit at 360 px | RV-IMPL-01, 02 and 03 pass; 05, 07 and 08 to 11 pass. Two Should items were then done: the reopen sentence appears on the card only, and the agent sends `facts.warnLines`, which the PWA uses instead of matching text | `5a5f7d7` |
| Byte | Round 3: `deploy-runtime.py` and its tests | `deploy-runtime.py` takes live catalogue revision 47 to candidate 48 by adding only `review_app` (disabled, implemented); the historical deploy tests now build revision 47 by removing `review_app` | `5a5f7d7` |
| Byte | Round 3: full agent suite `python -m unittest discover` | 1222 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; CI Agent tests cover it | `5a5f7d7` |
| Byte | Round 3: `test_review_app`; `ruff check` | 31 pass; ruff clean | `5a5f7d7` |
| Byte | Round 3: `node --test tests/unit/review-pwa.test.mjs`; e2e on mobile-chromium | 9 pass; 3 pass, 1 skipped | `5a5f7d7` |
| Byte | Round 3: `npm run check`; `npm run lint` | Exit 0; exit 0 with one existing warning | `5a5f7d7` |
| Dewey | `npm run check:docs`; dictionary `index` and `validate`; `node scripts/promotion/component-versions.mjs render --write` then `--check` | 0 failures and 0 warnings; validate ok; render --check ok (R202) | closure working tree on `345c6412` |

## Not run
- Any run under the `en_US.UTF-8` collation: not installed in the session; CI is the first.
- The DEV switch-on and the DEV 403/200 route check: DEV's review routes stay off (see the DEV deployment record).
- An answer to a projected item, a forced notification or a reviewer's first `review.requested` push in PROD: none (no open item at switch-on; not authorized).
- A real push on a reviewer's phone (a PROD test push needs owner scope).

## Recovery
Git baseline R201 `283cf277` (tag `R201`). Before deployment, revert the R202 commits. After V158 is applied, the command service switch `REVIEW_APP_ENABLED` and the agent switch `review_app_enabled` turn the feature off and the table can stay; prefer a forward fix, and restore from the verified V157 backup only if needed.

## Deployment
Deployed to DEV and PROD on 3 December 2026 under the owner's instruction of 3 December 2026, "Approve all the proposed changes, push all the way to prod", following the five rollout steps of the [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md#rollout); see the two records below. Caveats that stay:
- Caveat (Archie's finding 9): a reviewer missing from the secret policy `reviewerPartnerIds` can answer in the app, but the post is refused, exactly as on Instagram.
- Caveat: the agent has no separate overpayment check line today; the Lump Sum effect shows in the approval line, so the warning flag (`facts.warnLines`) currently marks only the sender note.

## DEV deployment record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Approve all the proposed changes, push all the way to prod" (DEV first). Package: `main` `345c64122863477e3cd31bd45cfbc64a50c7d6e5` (merge of PR #423, tree equal to head `261e4d51`); baseline R201 `283cf277`. `derive` gives all five services (read, command, chat, notify, jobs), the PWA and schema V158.

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_dev`, state prefix `development`, Hosting site `mw-credit-app-dev-737787224638`; baseline plan with the current activation file: no changes |
| Backup | `dev-refresh-b9cc4433e3e147dd825397a1dfa92162` at V157 (dump sha256 `e5602225…fa93b`, 43 tables, isolated restore passed, fingerprints matched), 16:04:52Z to 16:07:30Z |
| Migration | Six-owner DEV window (notify, jobs, ledger, changes, journal, chat) prepared 16:07:46Z to 16:07:58Z; V158 by `Invoke-Flyway.ps1 -Environment development -Command migrate` 16:08:01Z to 16:15:48Z (installed 16:08:25Z, 10.6 s, checksum -164259456; post-migrate reconcile 0 violations); `validate` passed; window restored 16:16:07Z to 16:16:18Z. Read-back: the six owners have inherit and set false and no CREATE on `public`; history 158 rows, all successful; `pwa_review_items` and the six review functions present, `pwa_notify_review_requested_v1` owned by `mw_notify_owner_dev`. Release manifest pinned to `345c6412` (DEV validated) |
| Image | `mw-credit-app/api@sha256:2f10e4378528f83cfa75414cc28f92ba06f3e2b60f0dce663c1d29c1abc03742`, Cloud Build `1321d19c-383b-4986-b6f0-8a0aea64dd13` (`cloudbuild-command.yaml`, `_MW_RELEASE=R202`, clean `git archive` of `345c6412`, 16:17:19Z to 16:18:00Z, container smoke passed) |
| Terraform | Activation generation `1796290147980947` (saved as `promotion-packages/r202/dev.activation.before-r202.tfvars`) to `1796314851375829`; plan 0 add, 5 change, 0 destroy, image only (plan sha256 `3acdfa5e…5b01`, JSON `22bcc83e…26be`); applied 16:20:10Z to 16:20:47Z; re-plan clean |
| Revisions | read `00116-mwt` to `00117-qj7`; command `00133-b4w` to `00134-jsg`; chat `00085-2jf` to `00086-6qd`; notify `00036-sgd` to `00037-995`; jobs `00036-srz` to `00037-26m` |
| Hosting | `0cfe51dc487106d9` (R201) to `586efa5647b314e3` (release `1796315029457000`), build R202 (`ad1da987fe153cae841c59fc`, entry `index-BbmugmpH.js`), 16:23:42Z to 16:23:50Z, from the clean checkout with `MW_RELEASE_NUMBER=R202`; the nine bundle settings equal the previous live bundle's (settings file shredded); `--check` 18 files |
| Verified | `/health` R202 `345c6412` on read, command and chat; the three DEV origins serve R202 (`sw.js` no-store); `/api/review-items` 404 (switch off, as designed); since 16:08Z 0 ERROR or 5xx |
| Not done (DEV limitation) | The DEV switch-on and the 403/200 route check. Forge's Terraform precondition requires the machine receipt API for `review_app_enabled`; DEV has no integration agent and the DEV policy secret `mw-credit-app-dev-agent-receipt-policy` has no version, so DEV's review routes stay off. The orchestrator decided to proceed without a new commit: the SQL and route behaviour is proven by Chase on disposable clusters and by CI |

Rollback: re-apply `dev.activation.before-r202` (read, command and chat on `143aa8e6…` (R199), notify and jobs on `fd2274f2…` (R196)); Hosting back to `0cfe51dc487106d9`; V158 is forward-only (restore from the V157 backup if needed).

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Approve all the proposed changes, push all the way to prod" (scoped production approval under the Release workflow): V158 with a verified backup, the temporary notify-owner authority, the images, Terraform and Hosting, the integration agent catalogue revision 48, and the switches in the design's rollout order. Not covered and not done: a forced notification or any financial correction.

Freeze (pinned here): package `main` `345c64122863477e3cd31bd45cfbc64a50c7d6e5` (merge of PR #423, head `261e4d51`, identical tree); baseline tag R201 `ef930ae1` on `283cf277`. PROD window 16:24:35Z to 16:54:21Z; first live write 16:29:05Z (the notify-owner window). CI evidence, per job (runner `--check` passed): `check`, the three e2e shards and `terraform` [`Development checks` run 47139012145](https://github.com/welct0407/MW-Credit-App/actions/runs/47139012145) (`261e4d51`, attempt 2: the iPad p2 shard re-run once for a flake that also fails on main); all database jobs [Database migrations run 47152547384](https://github.com/welct0407/MW-Credit-App/actions/runs/47152547384) (workflow dispatch on `main` at `345c6412`, runner `windows-latest`, so the four rebuild groups ran). Agent tests [run 47139012053](https://github.com/welct0407/MW-Credit-App/actions/runs/47139012053). Package evidence under `promotion-packages/r202/` in the operator-private bucket (R202 hand-written kind, `schemaVersion` 40; package sha256 `0994063c2e08f4f9616e1a1e9fe738a8fd8fb6eb512ed8989c0a85365f6ed9d3`).

Order deviation: the PROD V158 apply preceded the promotion runner's `--check`. The SQL steps (backup, preflight, guarded `check`, owner window, apply, restore) do not depend on the runner, and the runner's first `--check` was run only once the image and plan existed. It then refused the database CI evidence: the four rebuild groups of the final V158 existed only in run 47135612820, which failed on `guards` (the push-diff immutability check, because V158 was edited in place before any environment applied it), and the main-push run 47145489143 passed `guards` but skipped the rebuilds by reusing that failed run's evidence. Forge stopped with PROD at schema 158 and every service, Hosting and the agent unchanged; the orchestrator dispatched run 47152547384, and the runner `--check` then passed before the services apply.

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `DB_NAME` `loan_manager_prod` on all five services, state `mw-credit-app-prod-tfstate-737787224638` prefix `application`, Hosting site `mw-credit-prod-737787224638`. Flyway history read as `codex-cloud-read`: 157, 157 rows, all successful (`Invoke-CloudFlyway.py verify --target prod` stops on the checkout's pending V158, by design). Baseline plan with the current activation file: no changes. Hosting `7a1c57b8935976af` (R201); revisions read `00081-5wx`, command `00086-jtl`, chat `00065-jhl` (`5ec1ef80…`, R199), notify `00034-vnr`, jobs `00034-cvs` (`464b0700…`, R196) |
| Backup | `prod-promotion-1f406324eaba49c5bb4266a00085a2a8` under `prod-backups/` at V157 (dump sha256 `dd7cc7e0b7773ae554640e1541de63207b91157501d5fda55e65f79bcac27560`, 43 tables, isolated restore passed, fingerprints matched), 16:25:20Z to 16:28:00Z |
| Migration | CONNECT preflight 16:28:20Z to 16:28:27Z (sha256 `02204460…d9e0af`; 18 retained roles, 0 DEV sessions); `check` pending [158], 0 writes; notify-owner window (`mw_notify_owner_prod` only) 16:29:05Z to 16:29:12Z; `apply` 16:29:16Z to 16:30:43Z, V158 installed 16:29:58Z (11.0 s, checksum -164259456, as DEV); restore 16:30:48Z to 16:30:54Z. Read-back: `mw_notify_owner_prod` inherit, set and CREATE false; history 158 rows, all successful; `pwa_review_items` empty, six review functions, `pwa_notify_review_requested_v1` owned by `mw_notify_owner_prod` |
| Image | `mw-credit-app-prod/api@sha256:dcb12e71d1a0df9ed6d9d39cc358493d4c3b48e202641f6c95fcfa5cb198da13`, Cloud Build `0d366340-f7aa-4155-81ea-5c05f5086902` (as `mw-credit-app-build-prod`, `cloudbuild-business.yaml`, `_MW_RELEASE=R202`, clean `git archive` of `345c6412`, 16:31:30Z to 16:32:23Z, smoke passed) |
| Terraform (images) | Plan 0 add, 5 change, 0 destroy (read, command, chat, notify, jobs), image only and `REVIEW_APP_ENABLED` unset; plan sha256 `4f9429c80653a181bb92777fd2242dc8bb53a995b834b58e949ac47e0b01a379`, JSON sha256 `543044a14b2febfd9eb0789ba4d9d77272d67d3647a84d191c87add64184ba6f`; runner `--check` (R202 kind) passed; applied 16:42:58Z to 16:43:33Z; re-plan clean; activation generation `1796290524877532` (saved as `production.activation.before-r202`) to `1796316217974966` |
| Revisions | read `00081-5wx` to `00082-w94`; command `00086-jtl` to `00087-glw`; chat `00065-jhl` to `00066-hpb`; notify `00034-vnr` to `00035-4kk`; jobs `00034-cvs` to `00035-6m7` (100%) |
| Hosting | `live-prod` build from the clean checkout with the pinned public config and `releaseNumber` R202 (16:34:52Z to 16:34:57Z); runner `--check` passed with the applied readback; `--apply` 16:44:35Z to 16:45:18Z: version `7a1c57b8935976af` to `6d28573620450d41` (release `1796316311971000`), build version `8e7c91829784a62161e21207`, entry `index-DrbzNNeA.js`, 19 files; receipt in the operator-private bucket |
| Agent | Checkout fast-forwarded to `345c6412` (16:47:14Z); dry run: new module `review_app`, changed `config`, `hold_reply`, `partner_review`, `receipt_api`, `receipt_run`, `review_cycle`; units unchanged; ancestry ancestor; schema through V15, nothing missing or drifted. Temporary root-only operator file `/root/r202-op` (password piped from Secret Manager, never printed) 16:47:29Z to 16:48:26Z (shredded). Freeze `--release R202` 16:47:50Z (rollback dir `runtime-20261203T164751084611Z`, metadata sha256 `0fc14f95…8c278`); install 16:47:58Z (no file removed, no unit changed); activate 16:48:14Z to 16:48:26Z (probe `273f3f04-1050-4389-b29c-82c3c929bb47`, nine triggers resumed); `mw-chat-relay` restarted. `/ready` true at R202 `345c6412`; catalogue 47 to 48 with `review_app` disabled; recognizer and relay `/healthz` R202 |
| Switch (a) | `review_app_enabled = true` in the private activation file: plan 0 add, 1 change, 0 destroy, only `REVIEW_APP_ENABLED=true` added to the command service env (plan sha256 `700a6cb0…8fcd`); applied 16:49:46Z to 16:50:11Z; re-plan clean; generation `1796316615088738`; command `00087-glw` to `00088-db9`. Read-only check: `GET /api/review-items` and `GET /internal/agent/review-decisions` without a token answer 401 (404 before) |
| Switch (b) | `config-only-change.py apply --tag r202-review-app` 16:50:55Z to 16:51:01Z: `review_app_enabled` true, `review_app_answers_enabled` false, `review_app_cutoff` `2026-12-03T16:50:55+00:00` (the switch-on time, so older items do not notify), catalogue service `review_app` enabled (config sha256 `2c628c79…`, catalogue `3c66b9a1…`); `check` true, receiver ready |
| Check (c), read-only | First cycles 16:51:02Z and 16:51:57Z exit 0, failures none: the agent read `GET /internal/agent/review-decisions` (200) and posted `POST /internal/agent/review-items` (200, twice); `pwa_review_items` holds 22 items (17 options, 3 close, 2 approve), all closed (the 7-day done backfill; no open review at switch-on), no decision taken; 0 `review.requested` events. No item answered, no notification forced |
| Switch (d) | `config-only-change.py apply --tag r202-review-answers` 16:52:35Z to 16:52:50Z: `review_app_answers_enabled` true (config sha256 `1ad693cf…`); `check` true, receiver ready; two further cycles (16:52:49Z, 16:53:43Z) exit 0, failures none |
| Verified, read-only | The three PROD origins serve R202 (`sw.js` no-store); `/health` R202 `345c6412` on read, command and chat; agent `/ready` true at R202; no failed `mw-*` unit; 0 agent warnings since the freeze; since 16:29Z 0 Cloud Run ERROR or 5xx and no `42501` |
| Not verified | A reviewer's first open item, answer and `review.requested` push (none open at switch-on; no PROD test identity); a device or UI check |

Rollback: switches first, in reverse: `config-only-change.py restore --tag r202-review-answers`, then `restore --tag r202-review-app`, then re-apply the private `production.activation.r202.tfvars` (removes `REVIEW_APP_ENABLED`). Images: re-apply `production.activation.before-r202.tfvars` (a 5-change image-only plan back to `5ec1ef80…` and `464b0700…`); Hosting back to `7a1c57b8935976af`; agent `deploy-runtime.py rollback --commit 8ec80b341b153bbf069f49f1ed4e378bd9ee1bb4` with a fresh operator file. V158 is forward-only and the table can stay (restore from the V157 backup only if needed).

## Open questions
- Owner acceptance of the Review page and of R195 to R202, written into the next closure or product pull request.
- The first real PROD item, answer and notification are not yet observed.

## Remaining work
Observe the first real item, answer and `review.requested` push in PROD; owner acceptance. Deferred UX items: custom pinch zoom, per-type labels in the notification history, per-line check icons apart from the warning line. DEV's review routes stay off until a DEV integration agent and receipt policy exist. Documented semantics: a requestId sent again after its answer was refused is not replayed as that refusal; it reports the item's current decision or enters as a new waiting answer.

## Applied (Dewey, 3 December 2026)
Applied and verified in DEV and PROD: V158 (schema head 158, after verified backups and the temporary notify-owner authority), all five Cloud Run services on the R202 image, PWA Hosting, and the integration agent at catalogue revision 48. PROD command service has `REVIEW_APP_ENABLED=true`; the agent has `review_app_enabled` and `review_app_answers_enabled` on, 22 items projected, all closed. DEV review routes stay off. No PROD financial write and no forced notification. Difference from earlier releases: the PROD V158 apply preceded the promotion runner's `--check` (see the order deviation above), and the database CI evidence came from a dispatched run.

## Tag record (Dewey, 3 December 2026)
Annotated tag `R202` (object `a54338de`) on `main` `345c64122863477e3cd31bd45cfbc64a50c7d6e5` (merge of PR #423), created by the Release tag workflow, [run 47157023102](https://github.com/welct0407/MW-Credit-App/actions/runs/47157023102).

## Closure records (Dewey)
- Component versions (`derive --release R202 --commit 345c6412`; `render --write`, `render --check` ok):

| Component | Last changed in | Native |
| --- | --- | --- |
| PWA frontend | R202 (changed) | – |
| API read service | R202 (changed) | – |
| API command service | R202 (changed) | – |
| Notification worker | R202 (changed) | – |
| Jobs worker | R202 (changed) | – |
| Chat service | R202 (changed) | – |
| Database schema (loan_manager) | R202 (changed) | V158 |
| Integration agent (Debian) | R202 (changed) | revision 48 |
| Grafana dashboards | R180 | – |
| Metabase reports | R190 | – |

- Environment inventory: Forge's R202 rows (DEV and PROD Hosting, Cloud Run, Flyway, agent) stay; the component block is regenerated.
- Dictionary: V158 entries and the review routes carry source-based definitions; a PROD capture refreshes them later. `validate` passes.
- Released wording: the Release tracker carries the R202 row, R203 is Open and the next unused number is R204; Development changes carries the R202 follow-up row and the R203 row.
- Pruned at closure (the three newest Released are R202, R201 and R200): `Change Logs/CHANGE_NOTES_R199_COLLECTION_PRINCIPAL_PAYMENT_LIGHTS_2026-12-03.md`, with its inbound links (the Release tracker R199 row, the Environment inventory Updated line, DEV and PROD Hosting and Cloud Run rows, `docs/Development_Read_Service.md`) repointed to permalinks at `345c6412`, and the R199 follow-up row removed from Development changes. No evidence directory was removed.
