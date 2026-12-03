# Change notes — Review page answer pickup (R203), 3 December 2026

## Purpose
The owner instructed on 3 December 2026 to implement faster pickup of app answers on the Review page and promote it to PROD. An answer waited for the next receipt cycle (5 to 40 s); a watcher now starts the cycle when an answer is waiting, for an expected 3 to 8 s. Design: Archie (contract section 8, summarized below).

Team: Archie (design), Byte (implementation), Chase (verified), Echo (not applicable, no visual change), Forge (promotion only), Dewey (records). Models and effort: as R202 (Archie Fable 5.2 high, Byte Fable 5.2 medium, others default).

## Changes
Status: deployed to DEV (Hosting) and PROD (Hosting and the integration agent, watcher on) on 3 December 2026; see the promotion record. Promotion is the integration agent plus PWA Hosting; no service or SQL change (schema head stays 158).

- Watcher (Byte): `review-app-watch` in `integration-agent/src/mw_integration_agent/cli.py` and `review_app.py`, units `integration-agent/systemd/mw-review-app-watch.service` and `.timer` (every 5 s). A read probe with no job row, audit row, database or Instagram call. It touches the existing receipt wake file when `GET /internal/agent/review-decisions` shows a waiting answer, only while the cycle's marker `state/review-app-open` shows an answerable open item (written after each projection, expires after 15 minutes), and skips for 6 s after the last wake so one answer wakes the cycle once. Any error is silent; the 20 s receipt timer stays the fallback.
- Fix round (Byte, after Chase's low finding): the watcher wakes the cycle only for a waiting `requestId` not already woken within 60 s, using the new state file `state/review-app-woken` next to the marker; the 20 s timer stays the fallback.
- Config: new key `review_app_watch_enabled` (default off; requires `review_app_answers_enabled`) in `config.py` and `config.example.json`.
- Catalogue revision 48 to 49 with the services unchanged (`service-catalogue.json`, `SERVICE_CATALOGUE.md`, `tests/test_config.py`); `deploy-runtime.py` accepts live 48 to candidate 49; `deploy-shared-receipt-api.py` UNITS gains the new unit.
- PWA: the waiting poll goes from 5 s to 2 s (`apps/pwa/src/review-items.ts`, `ReviewWorkspace.tsx`).
- Expected latency 3 to 8 s (5 to 40 s before). Cost: at most 17,280 short GETs a day while an item is open, about US$1.50 a month before the free tier, none when nothing is open.
- Records (Dewey): [Service catalogue](../integration-agent/SERVICE_CATALOGUE.md), [agent README](../integration-agent/README.md), [Operations](../integration-agent/docs/OPERATIONS.md#review-page-answer-pickup-r203-revision-49), [Partner review](../integration-agent/docs/PARTNER_REVIEW.md#review-page-answer-pickup--revision-49-r203), [Technical design](../project/Documents/Design/Review_Page/Technical_Design.md), [Development changes](../project/Documents/Development_Changes.md) and the [Release tracker](../project/Documents/Release_Tracker.md). The [integration agent change note](../integration-agent/Change%20Logs/CHANGE_NOTES_R203_REVIEW_ANSWER_PICKUP_2026-12-03.md) covers the agent part.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Agent suite `python -m unittest discover` in `integration-agent/` | 1236 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; CI Agent tests cover it | working tree on `64178917` |
| Byte | `ruff check` | Clean | working tree |
| Byte | `node --test tests/unit/review-pwa.test.mjs` | 9 pass | working tree |
| Byte | `npm run check` | Exit 0 | working tree |
| Byte | `npm run lint` | One pre-existing warning | working tree |
| Byte | `tests/e2e/review-independent.spec.ts` on mobile-chromium | 3 pass, 1 skipped | working tree |
| Chase | Independent verification | No blocking defect. Low finding: a stuck answer woke the cycle every 6 to 11 s; fixed (the watcher wakes only for a waiting `requestId` not woken in the last 60 s, state file `state/review-app-woken`) and tested. Info: the watcher's "woken" line is below the unit's notice log level, as for the group chat refresh watch | |
| Byte | Fix round: agent suite, `ruff check`; new tests (Instagram notices identical with the watch on; a wake during a running cycle replays the recorded outcome only; a stuck answer wakes once a minute) | 1239 run, 84 skipped, 1 error (`test_receipt_qr`, `zxingcpp` not installed locally; CI Agent tests cover it); ruff clean | working tree on `700f9ef` |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --write` then `--check` | 0 failures and 0 warnings; render --check ok (R203) | closure working tree on `2a76db66` | |
| CI | Development checks [run 47186403378](https://github.com/welct0407/MW-Credit-App/actions/runs/47186403378) (attempt 2: the iPad l1 shard re-run once for an unrelated WebKit console flake); Agent tests on the pull request; main push runs 47193330711 (Agent tests) and 47193331007 (Development checks) | Success | `85047f11` (merge `2a76db66`, identical tree) |

## Not run
- A DEV check: DEV has no integration agent and no receipt policy.
- The first real watcher wake in PROD: no answerable item was open during the promotion (22 items, all closed), so the watcher made no call.
- A device check of the 2 s poll.

## Recovery
Git baseline R202 `345c6412` (tag `R202`) or `main` `64178917`. Exact PROD steps are in the promotion record below. Turn the watcher off with `config-only-change.py restore` of the `review_app_watch_enabled` change, then stop and disable `mw-review-app-watch.timer`; behaviour returns to R202. Agent code rollback by `deploy-runtime.py rollback`; PWA Hosting back to its previous version (see the Environment inventory). No SQL or service rollback.

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Yes go ahead and push to prod" (R203: PWA Hosting and the integration agent, catalogue revision 49, watcher on). Not covered and not done: an answer to an item, a forced notification, any SQL, image or Terraform change.

Package: `main` `2a76db66f023a811b40c5535e279a59eec15d743` (merge of PR #425, tree equal to head `85047f11`); baseline tag R202 `a54338de` on `345c6412`. Scope as derived: PWA sources, the integration agent and documents; no migration (schema 158), no service input, no infrastructure. Window 20:13:11Z to 20:23:23Z.

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory: project `clever-oasis-508610-n7`, Hosting sites `mw-credit-app-dev-737787224638` (`586efa5647b314e3`, R202) and `mw-credit-prod-737787224638` (`6d28573620450d41`, R202); the five PROD services on R202 `dcb12e71…` (read `00082-w94`, command `00088-db9`, chat `00066-hpb`, notify `00035-4kk`, jobs `00035-6m7`), unchanged; PROD Flyway history read as `codex-cloud-read` 20:14:31Z: `loan_manager_prod` 158, 158 rows, all successful; agent `vm-mw-credit-agent` `/ready` R202 `345c6412`, catalogue 48, `review_app_enabled` and `review_app_answers_enabled` true |
| DEV Hosting | Build from the clean checkout with `MW_RELEASE_NUMBER=R203` (the nine bundle settings equal the live R202 bundle's; settings file shredded); `--check` 18 files; deployed 20:13:31Z to 20:13:38Z: `586efa5647b314e3` to `0b7680749ef43ac0` (release `1796328817774000`), build `2e09d8db45da4506435189c2`, entry `index-CqzKnWS7.js`; the three DEV origins serve R203, `sw.js` no-store. DEV has no integration agent, so DEV has no watcher |
| PROD Hosting | `live-prod` build with the pinned public config and `releaseNumber` R203 (20:14:36Z to 20:14:41Z). The runner accepted the package as the generic `frontend-only` kind (`schemaVersion` 36; integration agent paths are not runtime inputs), so no hand-written kind or runner change was needed; CI cited per job: `check` and the three e2e shards from run 47186403378, `terraform` from run 47139012145 (skipped in 47186403378; no infrastructure change since), database jobs from run 47152547384 (no SQL change since); `--check` passed; `--apply` 20:15:18Z to 20:15:58Z: `6d28573620450d41` to `aed4afce9c365b71` (release `1796328950990000`), build `d7d11a0dcf827e42236ed297`, entry `index-Bk_CXKMe.js`, 19 files; package sha256 `2b4e736e87d7f6b9b5c0ea5d76a90c211e94d6a4032786a352e29aedbd786279`; the three PROD origins serve R203 (`sw.js` no-store); `/health` R202 `345c6412` on read, command and chat (unchanged) |
| Agent units | Checkout fast-forwarded to `2a76db66` by `update-from-github.sh` (20:16:25Z, clean); `systemd/mw-review-app-watch.service` (sha256 `23ba2f45f87b0f9efb452d02cd45a8b635ca383dfac87d477817083412a0080b`) and `.timer` (sha256 `c8c4021ef7e56d924588c95062cf9da9caee30b23aae4a63869b1d0eee3e9e72`) installed by hand, root:root 0644, 20:16:28Z, before the deploy; `systemd-analyze verify` ok; `daemon-reload`; timer disabled and inactive |
| Agent deploy | Temporary root-only operator file `/root/r203-op` (password piped from Secret Manager, never printed) 20:16:40Z to 20:17:33Z (shredded). Dry run: changed `cli.py`, `config.py`, `review_app.py`; units unchanged against the checkout; ancestry ancestor; agent schema 15, nothing missing or drifted; the watcher timer not among the paused triggers. Freeze `--release R203` 20:16:58Z (rollback dir `runtime-20261203T201658691857Z`, metadata sha256 `8fa7d740…1d62d`); install 20:17:16Z (no file removed, no unit changed); activate 20:17:22Z to 20:17:33Z (probe `05e3b984-5953-4229-9bfd-f2dd846e3485`, nine triggers resumed); `mw-chat-relay` restarted. `/ready` true at R203 `2a76db66`; catalogue 48 to 49, 19 services, every switch kept (`review_app` enabled); recognizer and relay `/healthz` R203; 0 failed units, 0 warnings |
| Watcher on | `systemctl enable --now mw-review-app-watch.timer` 20:18:25Z; `config-only-change.py apply --tag r203-review-watch` 20:18:29Z to 20:18:47Z: `review_app_watch_enabled` true, the other three `review_app` keys unchanged (config sha256 `3e429580…f2ae`; backup `/root/config.json.pre-r203-review-watch`); `check` true, receiver ready |
| Verified, read-only (20:18:57Z to 20:23:23Z) | `/ready` R203; `systemctl list-timers` shows the watcher every 5 s (last and next 5 s apart), service result success, exit 0; no `state/review-app-open` marker (no answerable item: `pwa_review_items` 22, all closed) and no `review-app-woken` file; `GET /internal/agent/review-decisions` on the command service stayed at 1 to 2 calls a minute (the receipt cycle's, as before the deploy), so the watcher made no call; receipt cycles `failures` and `notification_failures` empty; 0 agent warnings or failed units since the freeze; 0 PROD Cloud Run ERROR or 5xx since 20:13Z. No item answered, no notification forced |
| Not verified | A real watcher wake and the 3 to 8 s pickup (none open); a device check of the 2 s poll |

Rollback: the watcher first: `config-only-change.py restore --tag r203-review-watch`, then `systemctl disable --now mw-review-app-watch.timer` (behaviour returns to R202). Agent code: `deploy-runtime.py rollback --commit 345c64122863477e3cd31bd45cfbc64a50c7d6e5` with a fresh operator file. Hosting: DEV back to `586efa5647b314e3`, PROD to `6d28573620450d41` (release `1796316311971000`). Evidence in the operator-private bucket under `promotion-packages/r203/`.

## Applied (Dewey, 3 December 2026)
Applied and verified in PROD: PWA Hosting and the integration agent at catalogue revision 49 (agent `/ready` R203); the watcher timer enabled 20:18:25Z and `review_app_watch_enabled` true 20:18:47Z. DEV: Hosting only (DEV has no integration agent). Services stay on R202, schema head 158; no SQL, image, Terraform, IAM or secret change, no forced notification, no answer to an item. The runner's existing `frontend-only` kind was used with no runner change.

## Tag record (Dewey, 3 December 2026)
Annotated tag `R203` (object `ca1516b1`) on `main` `2a76db66f023a811b40c5535e279a59eec15d743` (merge of PR #425), created by the Release tag workflow, [run 47195762812](https://github.com/welct0407/MW-Credit-App/actions/runs/47195762812).

## Closure records (Dewey)
- Component versions (`derive --release R203 --commit 2a76db66`; `render --write`, `render --check` ok): see the table in the [Environment inventory](../project/Documents/Environment_Inventory.md#component-versions); changed in R203 are the PWA frontend and the integration agent (revision 49); the services, database schema (V158, R202), Grafana and Metabase are unchanged.
- Environment inventory: Forge's R203 rows stay; the component block is regenerated.
- Dictionary: no change (no API, schema or access change).
- Released wording: the Release tracker carries the R203 row, R204 is Open and the next unused number is R205; Development changes carries the R203 follow-up row and the R204 row. The Review page design status lines say the R203 latency is released.
- Pruned at closure (the three newest Released are R203, R202 and R201): `Change Logs/CHANGE_NOTES_R200_PAYMENT_HISTORY_TOGGLE_IN_VIEW_2026-12-03.md`, with its inbound links (the Release tracker R200 row, the Environment inventory Updated line and the DEV and PROD Hosting rows, the R200 follow-up row of Development changes, which is removed) repointed to permalinks at `2a76db66`.

## Open questions
None. Owner acceptance of R195 to R203 stays open.

## Remaining work
Owner acceptance; observe the first real watcher wake and the 3 to 8 s pickup in PROD, and a device check of the 2 s poll (none was observed, no item was open).
