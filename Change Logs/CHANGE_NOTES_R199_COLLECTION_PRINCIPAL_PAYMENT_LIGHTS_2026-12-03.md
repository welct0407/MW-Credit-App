# Change notes — R199 Collection outstanding principal and recent-payment lights, 3 December 2026

## Purpose
The owner asked on 3 December 2026: "In the collection page, I want to add more info: 1. Add one more number after the existing 3: outstanding principal. Make the 4 numbers aligned nicely 2. Below the 4 numbers, add recent payment payment status (traffic light), same logic and style like the one in Metabase dashboard borrower details page, add date below the lights. Add the same traffic like in borrower detail page. Ask echo to make it look nicely in UI UX. PUSH TO DEV to let me verify the look". DEV only; no PROD authority is given or implied.

Team: Archie (design), Byte (implementation), Chase (verification), Echo (UI/UX spec and local visual check), Forge (DEV deploy, after the pull request's CI), Dewey (records).

## Changes
Status: Released to DEV and PROD on 3 December 2026 (package `main` `9a2d2e51`, PR #417; tag `R199`); owner acceptance pending.

- Read service (`services/business/payment-lights.mjs` new, `borrowers.mjs`): `GET /api/borrower-records/:id` gains `details.paymentLights` = `[{date, status}]`, `status` one of `overdue`, `late`, `on_time`, oldest to newest, at most 7. Rule is Metabase question 369 on `public.reporting_charge_payment_health_v1`: the latest 7 distinct `history_eligible` due dates; a date is red (`overdue`) if any charge due that date is overdue, else orange (`late`) if any was paid late, else green (`on_time`). The key is omitted when the reader cannot SELECT the view (no new grant, no fallback query).
- Offline (`offline-dataset-chunks.mjs`, `offline-dataset-delta.mjs`, `payment-lights.mjs`): the records walk and the targeted delta read the lights in one batched query per page; `OFFLINE_DATASET_SHAPE` moves from `business-offline-v15` to `business-offline-v16`, so every installed bundle walks the records once after deployment.
- PWA (`apps/pwa/src/PaymentLights.tsx`, `payment-lights.ts` new; `CollectionRecords.tsx`, `BorrowerRecord.tsx`, `live-style.css`): the Collection detail shows four numbers (Amount due, Collected today, Remaining to collect, Outstanding principal / เงินต้นคงเหลือ), 2×2 at 600 px and below and four across from 601 px, then a "Recent payments / การชำระล่าสุด" lights row with the date under each light and a legend. The Borrower page shows the same lights row at the top of its summary. Echo UX codes: COL-NUM-1..5, LT-1..9, COL-LT-1, BOR-LT-1..2.
- Tests (Byte): `tests/unit/payment-lights.test.mjs`, `tests/unit/collection-read.test.mjs`, `tests/unit/offline-dataset-delta.test.mjs`, `tests/integration/payment-lights-lab.test.mjs`, `tests/e2e/collection-read.spec.ts`.
- Design (Archie): no SQL migration, table, column or grant; the view and the reader's SELECT on it already exist.
- Records (Dewey): [Read service](../docs/Development_Read_Service.md), the PWA [human API dictionary](../project/Documents/Data%20Dictionary/systems/pwa/human-api.yaml), [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test` | Lint and typecheck pass; `npm test` 1513 of 1514 pass, 0 fail | `b69201c` |
| Byte | R199 e2e (`collection-read`) and `collection-loading-shift` on mobile-chromium | 15/15 | Byte's run |
| Byte | Labs on disposable PostgreSQL at V157: `payment-lights-lab`; `offline-walk-batch-lab` | 1/1 (the route equals the question 369 SQL; the field is omitted without SELECT); 4/4 | Byte's run |
| Byte | Chase-1 fix, focused units | 72 pass | `b803463` |
| Byte | Chase-1 follow-up: `b803463` also dropped the lights from the locked read that answers a create replay, so a replayed create no longer matched the original body (`Database migrations` `rebuild (phase5)`, `borrower-domain.test.mjs:25`, failed on run 47063767766 and on the package `2d05d22`, run 47073478158; the pull request checks do not run that workflow). The lights are now skipped on the locked read for edit and delete only. Lint, typecheck, 225 unit tests, phase5 (138) and receiving (157) groups, lights lab 1/1 | pass | follow-up commit |
| Chase | Adversarial review | No blocking defects. Finding Chase-1 (a locked mutate read ran the lights query) fixed in `b803463` | `3984850` and later |
| Chase | Units | 42/42 | `3984850` and later |
| Chase | WebKit R199 tests (mobile-webkit, tablet-webkit-landscape) | 6/6 | `3984850` and later |
| Chase | `EXPLAIN ANALYZE` on the lab (327 borrowers, 37.6k charges) | All borrowers 265 ms; 64 ids 59 ms; one borrower 34 ms | `3984850` and later |
| Echo | Local visual check: mobile-webkit 440 and 320, tablet-webkit-portrait 820, desktop-chromium 1051 and 1280, the empty and Unavailable states, the Borrower page | No must-fix; polish E-R199-1 to 3 applied | `0cebf86` |
| CI | PR #416 `Development checks` [run 47063986099](https://github.com/welct0407/MW-Credit-App/actions/runs/47063986099) | Failed: `payment-history.spec.ts:35` on mobile-chromium, mobile-webkit and tablet-webkit-landscape ("button moved 89/101px"). Cause: a test setup flaw the taller detail exposed (after paging, the toggle sat under the sticky top bar and Playwright scrolled the page before tapping); fixed in the test, assertion unchanged and stricter, no product change | `0cebf86` |
| CI | PR #416 `Development checks` [run 47066513176](https://github.com/welct0407/MW-Credit-App/actions/runs/47066513176) | Green; shard w2 needed one re-run of a failed job after an apt package-install failure on the runner (no tests ran in that attempt) | `b69201c` |
| CI | `Database migrations` on the main push of the PR #416 merge [run 47073478158](https://github.com/welct0407/MW-Credit-App/actions/runs/47073478158) | Failed `rebuild (phase5)`: a create replay lost `paymentLights` (the Chase-1 change regressed the replay path). Package `2d05d22f` was not promoted. Lesson: pull request checks do not run the database workflow, so a change to a create or mutate read needs that workflow run before promotion | `2d05d22f` |
| CI | PR #417 (the fix): `check` [run 47074936415](https://github.com/welct0407/MW-Credit-App/actions/runs/47074936415) and the PROD package evidence in the promotion record | Green; the package is `9a2d2e51` | `c6781796` |
| Forge | DEV deployment, DEV re-deploy of the PROD package and PROD promotion, read-only verification | See the records below | `b69201c`, `9a2d2e51` |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings | working tree on `b69201c` |

## DEV deployment record (Forge, 3 December 2026 UTC)
Authority: the owner's "PUSH TO DEV to let me verify the look" of 3 December 2026 (DEV only; no PROD action). Package: PR #416 head `b69201cdefd6a323cb214fb1e0d113dab223311a` ([`Development checks` run 47066513176](https://github.com/welct0407/MW-Credit-App/actions/runs/47066513176), green); baseline R198 `49f05acf`. `derive --release R199` lists the PWA frontend, read, command and chat as changed (read and command share `business-server.mjs`; `GET /api/borrower-records/:id` and the offline dataset run on command); notify and jobs stay R196; schema V157 unchanged. No SQL, grant, IAM, secret or Terraform source change.

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `DB_NAME` `loan_manager_dev` on read, command and chat, state prefix `development`, Hosting site `mw-credit-app-dev-737787224638`; baseline plan with the current activation file: no changes |
| View access (read-only, `codex-cloud-read`) | `public.reporting_charge_payment_health_v1` (owner `postgres`, not security-invoker) grants SELECT to `mw_app_dev` and `mw_chat_read_dev`: the command login inherits it through `mw_app_dev`; the read login has no SELECT but does not serve the lights; nothing granted |
| Image | `mw-credit-app/api@sha256:f7c047393b4ce9d59492d02d5f8857907e199ac507ec3565352fbf32de3b344b`, Cloud Build `408bc115-81b3-4328-ae41-625969aed4d6` (`_MW_RELEASE=R199`, clean `git archive` of `b69201cd`, 08:53:48Z to 08:54:18Z, container smoke passed) |
| Terraform | Activation generation `1796239556707347` (saved as `promotion-packages/r199/dev.activation.before-r199.tfvars` in the operator-private bucket) to `1796288167931565`; plan 0 add, 3 change, 0 destroy, image only (plan sha256 `1df3a57f889f630cdc3824472ec5f8e5505fc3b80f6bb520949229c703808395`, JSON `2befd7edb7277f72145f320cbda5fc8796fac522c91d8968b0d6490071b7b5b1`); applied 08:55:23Z to 08:55:57Z; re-plan clean against the uploaded file |
| Revisions | read `00114-sgq` to `00115-48n`; command `00131-g24` to `00132-c4x`; chat `00083-8l7` to `00084-m6s`; notify `00036-sgd` and jobs `00036-srz` unchanged (`fd2274f2…`, R196) |
| Hosting | `bda9d47a45768631` (release `1796228393120000`, R197) to `7c73560ab2cc85c2` (release `1796288272373000`), build R199 (`1172c68ebab70042c525897d`, entry `index-DUNqywIV.js`), 08:57:46Z to 08:57:53Z, `--check` 17 files; the nine bundle settings equal the previous live bundle's |
| Verified | The three DEV origins serve R199 (the entry contains `b69201c`, `sw.js` no-store). `/health` R199 `b69201cd` on read, command and chat; 401 without a token. With the test token, `GET /api/borrower-records/:id` on command: 200 in 0.33 to 0.48 s for three borrowers, each with 7 `details.paymentLights` equal (dates and statuses) to the Metabase question 369 rule run independently on `loan_manager_dev` (one borrower shows all three statuses). Since 08:55:23Z: 0 ERROR, 0 5xx, 0 `42501`, `57014` or `25P02` |
| Not done | A device or UI check (the owner's DEV review); an offline walk on shape v16 |

Rollback: re-apply `dev.activation.before-r199` (read, command and chat on `5c176960…`, R198); Hosting back to `bda9d47a45768631`.

### DEV re-deploy of the PROD package (Forge, 3 December 2026 UTC)
After the create-replay fix (PR #417), DEV was moved to the exact PROD package `main` `9a2d2e51fb14aefbf0bdce6ff81b2e21707d42b5` (source differs from `b69201cd` only in `services/business/borrowers.mjs`, a unit test and records).

| Step | Result |
| --- | --- |
| Image | `mw-credit-app/api@sha256:143aa8e6d9e5111a0246b4c8340cf3d1a87a1e74ea041d69ba5dbaaf39546755`, Cloud Build `e1e264b3-fadb-46b0-b51e-985607ada234` (`_MW_RELEASE=R199`, clean `git archive` of `9a2d2e51`, 09:26:48Z to 09:27:25Z, container smoke passed) |
| Terraform | Activation generation `1796288167931565` (saved as `promotion-packages/r199/dev.activation.before-r199b.tfvars`) to `1796290147980947`; plan 0 add, 3 change, 0 destroy, image only (plan sha256 `d8b414dfa6b599cea9cf9fbf34c88bf5698feeeecf9b2532f1b9cc3630774be9`, JSON `5bcb6b1f8dc3886dc3bfc1084785ebd2f8398b5cdcc61adadab5f272db580907`); applied 09:28:26Z to 09:29:02Z; re-plan clean |
| Revisions | read `00115-48n` to `00116-mwt`; command `00132-c4x` to `00133-b4w`; chat `00084-m6s` to `00085-2jf`; notify and jobs unchanged |
| Hosting | `7c73560ab2cc85c2` to `c9ca0f7b7adee605` (release `1796290208189000`), build R199 (`e9a045cb3e731ddf3a40982f`, entry `index-DIkbmpdS.js`), 09:30:03Z to 09:30:08Z, from the clean checkout at `9a2d2e5`, `--check` 17 files |
| Verified | The three DEV origins serve the build (entry contains `9a2d2e5`, `sw.js` no-store); `/health` R199 `9a2d2e51` on read, command and chat. With the test token, `GET /api/borrower-records/:id`: 200 in 0.34 to 0.43 s for the same three borrowers, 7 lights each, equal to the question 369 rule on `loan_manager_dev`. Since 09:28:26Z: 0 ERROR, 0 5xx, 0 `42501`, `57014` or `25P02` |

Rollback of the re-deploy: re-apply `dev.activation.before-r199b` (image `f7c04739…`); Hosting back to `7c73560ab2cc85c2`.

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Push to prod". Scope: the read, command and chat services on the R199 image (image only) and PWA Hosting; notify, jobs and the agent unchanged; no SQL (schema V157), so no backup; no authenticated PROD app read, financial write, forced notification or job run.

Freeze (pinned here): package `main` `9a2d2e51fb14aefbf0bdce6ff81b2e21707d42b5` (merge of PR #417, head `c6781796`, identical tree); baseline tag R198 `7c058680` on `49f05acf`. The first package `2d05d22f` (PR #416 merge) was not promoted: its main-push Database migrations [run 47073478158](https://github.com/welct0407/MW-Credit-App/actions/runs/47073478158) failed `rebuild (phase5)` (a create replay left out the lights), fixed by PR #417. PROD window 09:30:57Z to 09:37:21Z; first live write 09:34:38Z. CI evidence, per job (runner `--check` passed): `check` [run 47074936415](https://github.com/welct0407/MW-Credit-App/actions/runs/47074936415) (`c6781796`), the three e2e shards [run 47066513176](https://github.com/welct0407/MW-Credit-App/actions/runs/47066513176) (`b69201cd`), `terraform` [run 46870380405](https://github.com/welct0407/MW-Credit-App/actions/runs/46870380405), all database jobs [Database migrations run 47074910509](https://github.com/welct0407/MW-Credit-App/actions/runs/47074910509) (`c6781796`); the main-push runs on `9a2d2e51` (`Development checks` [47076020167](https://github.com/welct0407/MW-Credit-App/actions/runs/47076020167), Database migrations [47076019238](https://github.com/welct0407/MW-Credit-App/actions/runs/47076019238)) are green and reuse that evidence. Package evidence under `promotion-packages/r199/` in the operator-private bucket (package sha256 `d7bde35bcc288c5f924b934b3e65e747cbb40a964c4645870d79ea0774ae4b2d`).

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `DB_NAME` `loan_manager_prod` on read, command and chat, state `mw-credit-app-prod-tfstate-737787224638` prefix `application`, Hosting site `mw-credit-prod-737787224638`. Flyway read as `codex-cloud-read` at 09:33:40Z: 157, 157 rows, all successful, 0 writes. Baseline plan with the current activation file: no changes. Hosting `2e79cdb490006280` (release `1796229017373000`, R197); revisions read `00080-kp6`, command `00085-r5c`, chat `00064-x5w` (image `81fe270d…`, R198), notify `00034-vnr`, jobs `00034-cvs` (`464b0700…`) |
| View access (read-only) | `public.reporting_charge_payment_health_v1` grants SELECT to `mw_app_prod`, `mw_chat_read_prod`, `mw_integration_agent` and `metabase_borrower_reader`; the command login can SELECT it (through `mw_app_prod`); nothing granted |
| Image | `mw-credit-app-prod/api@sha256:5ec1ef80c75b26d12a33612aa11f573785f5792e683da52a5d17bfb34d12704f`, Cloud Build `2d5f04b6-1875-4e6b-aa03-a8464029c1f5` (as `mw-credit-app-build-prod`, `cloudbuild-business.yaml`, `_MW_RELEASE=R199`, clean `git archive` of `9a2d2e51`, 09:31:06Z to 09:31:40Z, smoke passed) |
| Terraform | Plan 0 add, 3 change, 0 destroy (read, command, chat), image only, `workers.image` untouched; plan sha256 `e482cd58b56ef47a5a6ed8438c16279c4bede2fe6a30da80bbf1096a4f2f8a92`, JSON sha256 `e1dee08db027618140f8e2650229c914f46298e080c1965b3937ffb5f68fb7a5`; applied 09:34:38Z to 09:35:13Z; re-plan clean; activation generation `1796240302781593` (saved as `production.activation.before-r199`) to `1796290524877532` |
| Revisions | read `00080-kp6` to `00081-5wx`; command `00085-r5c` to `00086-jtl`; chat `00064-x5w` to `00065-jhl`; notify `00034-vnr` and jobs `00034-cvs` unchanged |
| Hosting | `live-prod` build from a clean clone at `9a2d2e51` with the pinned public config (equal to the live one); runner `--check` passed before the services apply and again with the applied readback; `--apply` 09:36:08Z to 09:36:52Z with the approval reference `Owner, 3 December 2026: "Push to prod" (R199 Collection outstanding principal and recent payment lights: read, command and chat services and Hosting)`: version `2e79cdb490006280` to `06f8a722a2483c18` (release `1796290605681000`), build version `206957d0a5caaf42201b771e`, 18 files; receipt `promotion-receipts/r199-hosting-receipt.json` in the operator-private bucket |
| Verified, read-only | The three PROD origins serve R199 (entry `index-BptWT1SF.js` contains `9a2d2e5`, `sw.js` no-store). `/health` R199 `9a2d2e51` on read, command and chat; 401 without a token (chat `/api/chat/models`); notify answers 403 without IAM, as before. Since 09:34:38Z to 09:37:21Z: 0 ERROR or worse, 0 5xx, 0 `42501`, `57014` or `25P02`; scheduler calls on the unchanged notify revision 200; 13 command GETs, all 200 |
| Not verified | An authenticated PROD read of `details.paymentLights` (no test identity in PROD; DEV proved the rule on the same source); a device or UI check; an offline walk on shape v16 |

Rollback: re-apply `production.activation.before-r199.tfvars` (a 3-change, image-only plan, back to `81fe270d…`); Hosting back to `2e79cdb490006280`.

## Not run
- An authenticated PROD read of `details.paymentLights` (no test identity in PROD; DEV proved the rule on the same source).
- A device or UI check and an offline walk on shape v16, in DEV and PROD.
- The Thai-language screenshot (Echo: the harness switches the language back to English).
- Pre-existing, not changed: after paging the payment history, its toggle hides under the sticky top bar (predates R199).
- A forced notification, job run or PROD financial write: none, not authorized.

## Recovery
Git baseline R198 `49f05acf` (tag `R198`); revert PR #416 and PR #417. Services roll back by re-applying `dev.activation.before-r199b` and `production.activation.before-r199` (image only), Hosting by the previous versions in the records below. No migration or grant was added, so no database step; an older offline bundle simply walks the records again.

## Open questions
- Owner acceptance of R195 to R199 in PROD, written into the next closure or product pull request.
- The first PROD use of the lights; the DEV look was shared for review first and acceptance is not recorded beyond the owner's "Push to prod".
- The pre-existing payment-history toggle under the sticky top bar after paging: fix it or leave it.

## Remaining work
The first PROD use of the lights, a device or UI check and an offline walk on shape v16. Carried over from R198, still open: the three forecast changes not attempted and the draft per-loan lookups; step 2 (a dedicated-core database) and step 3 (a server-side prepared copy); the reconciliation mismatch cause.

## Applied (Dewey, 3 December 2026)
Applied and verified in DEV (services 09:28:26Z to 09:29:02Z, Hosting 09:30:08Z) and PROD (services 09:34:38Z to 09:35:13Z, Hosting 09:36:52Z): the read, command and chat services on the R199 image (image only) and PWA Hosting; notify and jobs unchanged on R196; schema head 157 unchanged (no SQL, no backup). No Terraform source, IAM, secret, dependency, agent, Grafana or Metabase change; no PROD financial write, forced notification, job run or authenticated PROD read.

## Tag record (Dewey, 3 December 2026)
Annotated tag `R199` on `main` `9a2d2e51fb14aefbf0bdce6ff81b2e21707d42b5`, created by the Release tag workflow, [run 47077899153](https://github.com/welct0407/MW-Credit-App/actions/runs/47077899153). Evidence under `promotion-packages/r199/` in the operator-private bucket.

## Closure records (Dewey)
- Component versions: changed in R199 are the PWA frontend, the read, command and chat services; unchanged: database schema (R198, V157), notify and jobs (R196), integration agent (R192), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R199).
- Environment inventory: the R199 DEV and PROD Hosting and Cloud Run rows (the earlier rows are now previous) and the Updated line; Flyway rows unchanged (V157).
- Dictionary: the `payment_lights` note in `human-api.yaml` (R199); no schema change, so no PostgreSQL capture.
- Released wording: the Release tracker carries the R199 row, R200 is Open and the next unused number is R201; Development changes carries the R199 follow-up row and the R200 row.
- Pruned at closure (the three newest Released are R199, R198 and R197): `Change Logs/CHANGE_NOTES_R196_SYNC_SPEED_2026-12-02.md`, with its inbound links (the Release tracker R196 row, the Environment inventory Updated line and the R196 Hosting and Cloud Run rows) repointed to permalinks at `9a2d2e51`, and the R196 follow-up row removed from Development changes. It cited no `project/outputs` path, so no evidence directory was removed.
