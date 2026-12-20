# Change notes — R228 B1 the app icon badge follows a push while the app is closed, 20 December 2026

## Purpose
Since R225 B10a the app icon badge shows the Review count only while the app is open. With the app closed it kept the last value until the next open. Now each push to a reviewer carries that reviewer's Review count, and the service worker sets the badge from it. Owner authority: "start R228. push all the way to prod" (20 December 2026), relayed by the orchestrator with the specification. Batch state: built; uncommitted on `a24c348f`, nothing deployed.

## Changes
- [`database/migrations/V172__notify_badge.sql`](../database/migrations/V172__notify_badge.sql) (V172 was the next free number on main) adds `pwa_notify_badge_v1(delivery uuid, generation bigint) RETURNS integer`.
  - It has the same shape as `pwa_notify_content_v5`:
    - the notify owner's SECURITY DEFINER, with the search_path pinned to `pg_catalog, public`;
    - `pwa_worker_guard_v1('dispatch')`;
    - the same lease fence;
    - EXECUTE for `mw_notify_dispatch_<env>` only. PUBLIC, every other grantee and `mw_integration_agent` are revoked.
  - The recipient is `pwa_notification_deliveries.recipient_partner_id`.
  - It returns NULL when:
    - the lease does not match;
    - or the recipient is not a current reviewer (`"AI Reviewer"` and `"IG Integration Enabled"`, the rule of `pwa_review_items_v1`).
  - Otherwise it returns the open items minus those holding the recipient's own answer still with the agent (no outcome yet, or accepted), at most 99. This is the PWA's `todoCount` with `mineState`/`awaitingResult`.
  - The notify owner already had every read it needs (V86, V88, V158), so no table grant changes and nothing writes.
  - On Cloud SQL the migration needs the owner window for `mw_notify_owner_<env>`, as V137 and V158 did.
- [`services/notifications/dispatcher.mjs`](../services/notifications/dispatcher.mjs) calls the function after the content read and before the send fence, in its own catch.
  - Any error (42883 before V172, 42501, or anything else), NULL or a value outside 0 to 99 gives no badge.
  - The send is never deferred, failed or re-ordered by the badge read.
  - The badge goes to the transport beside the content.
- [`services/notifications/web-push.mjs`](../services/notifications/web-push.mjs) adds `badge` to the v2 JSON only when it is an integer from 0 to 99.
- [`apps/pwa/pwa/sw.js`](../apps/pwa/pwa/sw.js), when a v2 push carries such a badge and `navigator.setAppBadge` exists:
  - 0 clears the badge (`clearAppBadge`, or `setAppBadge(0)` where only that exists);
  - any other value sets it.
  - A refusal, rejected or thrown, is ignored, and `showNotification` always runs.
  - A v1 push, a missing field or an invalid value leaves the badge as it is.
- The parity fixture [`tests/fixtures/review-badge-cases.json`](../tests/fixtures/review-badge-cases.json) has four cases:
  - three open items, one of them A's waiting answer, with closed items: A gets 2 and B gets 3;
  - slot states: an accepted answer still waits, a refused one counts again;
  - nothing open: 0;
  - 104 open: the cap of 99.
  - In every case a non-reviewer and a reviewer without Instagram get NULL.
- The fixture is checked on both sides:
  - [`tests/unit/review-badge-parity.test.mjs`](../tests/unit/review-badge-parity.test.mjs) checks it against `todoCount` on the decision shape of `pwa_review_items_v1`, checks that the SQL lab embeds the identical JSON, and checks the V172 predicate.
  - [`scripts/database/Test-NotifyBadge.sql`](../scripts/database/Test-NotifyBadge.sql) runs it against the function. It is included in `Test-StatementBatch.sql` after `Test-ReviewItems.sql` and also covers:
    - the ACL;
    - the lease fence: a wrong generation, a pending delivery, an expired lease and an unknown delivery give NULL;
    - nothing written;
    - refusals: the app role and the API capability get 42501, and `postgres` fails the worker guard.
- Unit tests:
  - [`tests/unit/notifications-independent.test.mjs`](../tests/unit/notifications-independent.test.mjs):
    - the payload carries `badge` for 0, 2 and 99;
    - it has no field for null, undefined, -1, 100, 2.5, "2" or NaN;
    - the dispatcher passes 2 and 0, sends without a badge on NULL, out-of-range values, 42883, 42501 or 08006, and keeps the call order.
  - [`tests/unit/sw-push-render.test.mjs`](../tests/unit/sw-push-render.test.mjs):
    - 2 and 99 set the badge;
    - 0 clears it;
    - absent, "2", -1, 2.5, 100, null or true make no call;
    - a rejected or throwing `setAppBadge`, or no Badging API, still shows the notification;
    - a badge on a v1 push is ignored.
  - [`tests/unit/notifications.test.mjs`](../tests/unit/notifications.test.mjs): the scripted pool answers the badge read, and the call order includes it.
- Records:
  - [`database/README.md`](../database/README.md): V172 entry.
  - [`Test-AccessMatrix.sql`](../scripts/database/Test-AccessMatrix.sql): two rows.
  - [`database/current/public-functions.sql`](../database/current/public-functions.sql) and [`services/chat/assets/schema-digest.json`](../services/chat/assets/schema-digest.json): regenerated from a disposable rebuild. The digest changes only its migration number, since `public.pwa_` routines are excluded.

## Behaviour and limits
- A push changes the badge; nothing else does while the app is closed. A decrease shows only on the next push or when the app opens (R225 B10a sets it from the Review list).
- A push without a badge leaves the badge unchanged. This covers a non-reviewer, a read that failed, and a database before V172.
- A service worker from before this release ignores the field until the new one activates.
- Where it shows:
  - iPhone and iPad: a Home Screen app with notifications allowed and badges allowed in Settings.
  - Desktop: installed Chrome or Edge apps.
  - Android: no number; the launcher shows at most a dot, if anything.
- Parity holds for up to 200 open items, because the PWA reads at most 200. Above 99 both sides show 99.

## Checks
All results come from the uncommitted working tree on `a24c348f` (Byte).

| Command | Result |
| --- | --- |
| `python3 scripts/database/Test-MigrationsCloud.py --sql-only` (as the `postgres` OS user; PostgreSQL 18.6, C collation) | 172 migrations, second run 0, `public-functions.sql` matches, statement batch passed ("Notification badge regression passed", "Review items regression passed", "Access matrix regression passed"), checksum tampering rejected |
| `Test-NotifyBadge.sql` in a lab with a wrong fixture count, then with a rule that ignores accepted answers | Failed as expected: "expected 3, got 2" and "expected 5, got 6 … expected 4, got 5"; rolled back |
| `Update-PublicFunctions.ps1 -Port <lab> -Write`; `node scripts/chat/build-schema-digest.mjs --port <lab>` | Regenerated; the digest reports migration 172 |
| `node --test tests/unit/notifications-independent.test.mjs tests/unit/sw-push-render.test.mjs` against HEAD's dispatcher, web-push and sw.js | 5 new tests fail, as expected; the files were restored (checked with `cmp`) |
| `npm test` (all unit tests) | 1696 tests: 1695 pass, 1 skipped, 0 fail |
| `npm run lint`; `npx tsc --noEmit -p .` and `-p tsconfig.services.json` | Pass (lint: the existing 1 warning and 1 info) |

## Not run
- The wide Playwright suite (the pull request's `Development checks` run is the broad run); the spec asks for no e2e test.
- The Windows database route (`Test-Migrations.ps1`): CI runs it.
- A real device: Chase or the owner checks the badge on an iPhone Home Screen app and installed desktop Chrome after DEV deploy.

## Recovery
- Git baseline is `a24c348f`. Revert the batch commit to undo the dispatcher, web-push and service-worker changes. The dispatcher then never calls V172.
- V172 stays: it only reads, and nothing else calls it. A later migration may drop it. A verified backup at V171 is required before PROD applies it.

## Open questions
None.

## Remaining work
- Dewey: done in the R228 records (Release tracker, Development changes, Solution_Design, the pwa dictionary `notifications-jobs.yaml` and `application.yaml`, the Review page design). The PostgreSQL dictionary export is captured from PROD after promotion, so `pwa_notify_badge_v1` is added there then.
- Forge: the owner window for `mw_notify_owner_<env>` when V172 is applied to DEV and PROD; deploy the notification worker and the PWA.
- Chase's verification.
