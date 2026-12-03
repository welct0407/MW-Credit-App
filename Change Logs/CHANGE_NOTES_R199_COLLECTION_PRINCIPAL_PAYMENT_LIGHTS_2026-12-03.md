# Change notes — R199 Collection outstanding principal and recent-payment lights, 3 December 2026

## Purpose
The owner asked on 3 December 2026: "In the collection page, I want to add more info: 1. Add one more number after the existing 3: outstanding principal. Make the 4 numbers aligned nicely 2. Below the 4 numbers, add recent payment payment status (traffic light), same logic and style like the one in Metabase dashboard borrower details page, add date below the lights. Add the same traffic like in borrower detail page. Ask echo to make it look nicely in UI UX. PUSH TO DEV to let me verify the look". DEV only; no PROD authority is given or implied.

Team: Archie (design), Byte (implementation), Chase (verification), Echo (UI/UX spec and local visual check), Forge (DEV deploy, after the pull request's CI), Dewey (records).

## Changes
Status: Open; applied to DEV on 3 December 2026, owner review pending.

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
| Forge | DEV deployment and read-only verification | See the DEV deployment record below | `b69201c` |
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

## Not run
- PROD: not authorized, nothing run there.
- A device or UI check in DEV and an offline walk on shape v16 (the owner's DEV review).
- The Thai-language screenshot (Echo: the harness switches the language back to English).
- Pre-existing, not changed: after paging the payment history, its toggle hides under the sticky top bar (predates R199).

## Recovery
Revert the R199 commits (baseline R198, tag `R198`). No migration or grant was added, so no database step; an older offline bundle simply walks the records again.

## Open questions
- Owner verification of the look in DEV, then whether to promote.

## Remaining work
The owner reviews the look in DEV.
