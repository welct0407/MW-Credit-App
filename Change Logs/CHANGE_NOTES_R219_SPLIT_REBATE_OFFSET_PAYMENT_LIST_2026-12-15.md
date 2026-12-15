# Change notes — split rebate offset amount on loan payment lists, 15 December 2026

## Purpose
A referral rebate offset split across two of the referrer's loans listed its whole amount (100 baht) in each loan's payment list, although each loan received only its share and the interest totals reconcile (seen by Chase in live DEV during the R218 check). This batch shows each loan's own share. Display only.

Authority: owner request of 15 December 2026 (Asia/Bangkok), "Fix split rebate offset amount on payment lists" (owner: "Do this task here"). Production promotion was authorized by the owner on 15 December 2026 (see the PROD promotion record). Team: Byte (implementation), Dewey (records); Chase has not yet reviewed. Status: Released to DEV and PROD on 15 December 2026 (package `main` `fa566e22`, tag `R219`), owner-accepted on 15 December 2026; built on baseline `8f0dd46f`.

## Changes
- Root cause: `services/business/loan-related.mjs` (the loan payments query) listed a payment's whole `Amount Received` on every loan its repayments touched.
- Server, `services/business/loan-related.mjs`: a payment that also paid another loan's charges shows this loan's share (principal, interest and late charge) as `amount` and carries the full total as the new `paymentAmount`. A one-loan payment is unchanged (`paymentAmount` null).
- Device, `apps/pwa/src/own-write-apply.ts`: the optimistic insert after an own write splits by allocation the same way.
- Screen, `apps/pwa/src/LoanRelated.tsx`: a secondary line "of ฿100 payment" (Thai "จากยอดรับชำระ ฿100") under a split share.
- Offline dataset, `services/business/offline-dataset-delta.mjs`: shape raised from `business-offline-v20` to `business-offline-v21`, so every installed bundle downloads once more.
- Database: no migration; the stored payment, totals and Cash Ledger are unchanged.
- Coverage: split rebate offsets, Lump Sum, selected charges across loans and pay-forward. Loan close and rollover settlement pay only their target loan. Borrower-level lists keep the full amount, which is correct there.
- Not changed: the rebate expense and the Referrers pages still label an offset with its first loan next to the full amount, a rebate-level figure.
- Tests: `tests/unit/collection-read.test.mjs`, `offline-dataset-delta.test.mjs`, `own-write-apply.test.mjs`, `proposed-account.test.mjs`, `tests/integration/collection-postgres.test.mjs`, `rebate-offset-independent.test.mjs`, `tests/e2e/back-consumers-independent.spec.ts`.
- Closure prune (15 December 2026): deleted `Change Logs/CHANGE_NOTES_R216_DAILY_ANALYTICS_GROSS_INTEREST_2026-12-07.md` (R216 fell out of the three most recent Released releases; its links in the tracker, Development changes, Environment inventory and `database/README.md` now point to commit `fa566e22`); its follow-up row in Development changes is removed with it. No evidence file was pruned.
- Records: this note, `project/Documents/Development_Changes.md` and `Release_Tracker.md` (R219 rows), `docs/Development_Read_Service.md` (R219 paragraph) and the Data Dictionary `systems/pwa/human-api.yaml` (`payment_share`), the last two written by Byte. No other current document describes the payment list or dataset v20 as current (the R211 mentions are history).

## Checks
| Command | Result |
| --- | --- |
| lint | Pass, 0 errors, Byte, uncommitted tree on `8f0dd46f` |
| typecheck | Pass, Byte |
| `npm test` | Pass, 1578 pass, 0 fail, 1 skipped, Byte |
| collection-postgres integration | Pass, 30/30, Byte |
| rebate-offset-independent | Pass, 17/17, Byte |
| back-consumers-independent e2e | Pass, 4/4 on desktop-chromium and mobile-webkit, Byte |
| `npm run check:docs` | Pass, 0 failures, 0 warnings, Dewey |
| Chase adversarial review | Pass, no blocking defect: unit 1578 pass; `rebate-offset-independent` 17/17 and `collection-postgres` 30/30 on disposable PostgreSQL 18 at V166; `back-consumers-independent` 106/106 on desktop-chromium and mobile-webkit (Thai row fits at 320 px). Probed: Lump Sum split with a leftover (120 + 160 of 300), single-loan overpayment unchanged, negative and zero shares, null amount or date, paging walk with limit 3 (same order, no gaps or duplicates), v20 bundle walks once. Low, not blocking: a payment targeting loan X with repayments only on loan Y now shows 0 of the total on X (not seen in normal flows; watch in DEV); the optimistic row shows the whole amount until the next read when the other loan's charge is not cached. Not run: `phase6-management-independent` (needs the Phase 5 fixture cluster) |
| PR `Development checks` | Pass, run 49580978344 attempt 2 on head `2d250586` (attempt 1 failed only on a runner timeout while installing WebKit dependencies, no test failed; check and e2e shards by evidence artifact); `Database migrations` 49580888487; no manual dispatch |

## Not run
At build time no DEV or PROD check, deployment or read was made; the DEV and PROD records below hold the later promotion. The wide browser suite ran only as the pull request's `Development checks`. Not verified: a signed-in loan payment list in PROD, and installed devices moving to offline dataset v21.

## Recovery
Revert the R219 code commit. No database change was made. Installed bundles that took shape v21 walk once more after a revert.

## Open questions
None.

## Remaining work
- None. R219 accepted by the owner on 15 December 2026.

## DEV deployment record (Forge, 15 December 2026 UTC)
Package `fa566e22` (main merge of PR #460; head `2d250586`, identical tree). Targets verified: project `clever-oasis-508610-n7`, services `mw-credit-app-{read,command,chat}-dev`, site `mw-credit-app-dev-737787224638`; `loan_manager_dev` read only (head 166, 166 rows all successful). Owner authority: see the PROD promotion record. No SQL, agent or Terraform source change.
- Image `mw-credit-app/api@sha256:84ebaf7821c58dd7f258e135222620002554da2a8e49f6d5b217439eb7b4d43b` (build `2677ffd2`, `cloudbuild-command.yaml`, `_MW_RELEASE=R219`, git archive of `fa566e22`). Terraform image-only plan 0/3/0 applied 16:38:11Z to 16:38:47Z; activation published; re-plan clean. Revisions: read `00127-9kr`, command `00144-b7m`, chat `00096-dpz`; notify `00037-995` and jobs `00037-26m` unchanged.
- Hosting `152cdb21ce773ed5` to `8de74f1d937b2839` (release `1797352786720000`, public version `7dfd83a5b3146e7c74d80da4`, label R219) 16:39:38Z to 16:39:47Z, built in a clean clone (`.env.live-dev` written from Secret Manager, every setting equal to the live R218 bundle, shredded after the build).
- Smoke: `/health` R219 `fa566e22` on read, command and chat; dev-lm, web.app and firebaseapp.com serve R219, `sw.js` no-store; unauthenticated `/api/session` and `/api/chat/models` 401; no Cloud Run ERROR or 5xx and no `loan_manager_dev` ERROR since 16:38Z.
- Split offset check (read only, the DEV test account, `GET /api/loan-records/<id>/payments`): on both synthetic "R218 Test Referrer Active" loans (`2b271e48…`, `a65d0906…`) the split ฿100 offset `ro122:pwa:8541070a-…` is listed with `amount` 50.00 and `paymentAmount` 100.00, status Posted. No write.
- Rollback: `dev.activation.before-r219` (read, command and chat on `5780efd9…`, R218) and Hosting `152cdb21ce773ed5`. Evidence: `promotion-packages/r219/` (private).

## PROD promotion record (Forge, 15 December 2026 UTC)
Owner authority: "once CI passes, merge it and push R219 to prod" (15 December 2026, relayed by the orchestrator). It does not cover forced payments, notifications, jobs or financial corrections, and none was run.
- Freeze: 2026-12-15 16:35:00Z (promotion start; package pinned at `main` `fa566e22e4bf5c748be6faf5818a5f78042b1a7b`, merge of PR #460, head `2d250586`, identical tree); next unused number R220. Baseline R218 `d83530b8`. Changed components (`derive`): PWA, read, command and chat; schema (V166) and the agent stay at R218. CI on the head, no manual dispatch: `Development checks` 49580978344 attempt 2 (attempt 1 failed only because `e2e iPhone WebKit (shard w1 of 3)` hit its 30-minute limit while installing WebKit dependencies; the failed jobs were re-run once), check and e2e shards cited by evidence artifact; `Database migrations` 49580888487; terraform cited from 47200544373 as input-equivalent.
- Targets verified: project `clever-oasis-508610-n7`, services `mw-credit-app-{read,command,chat}-prod`, site `mw-credit-prod-737787224638`, `loan_manager_prod` read only. SQL: none; read-only readback 16:40:39Z: head 166, 166 rows all successful. No backup needed.
- Image `mw-credit-app-prod/api@sha256:d9c573bbc374ead06fd0c1bd276a1c9490589641863a2e28aa181f501ffc3bf6` (build `aa120b39`, PROD builder, `_MW_RELEASE=R219`). Runner `--check` passed before and after (a first prepared check was refused until the `sql` block carried baseline and target 166 with no migration). Terraform 0/3/0 (image only, plan sha256 `8a8a53a5…464f`) applied 16:42:09Z to 16:42:44Z at 100% traffic; activation published; re-plan clean. Revisions: read `00092-59h`, command `00098-lfj`, chat `00076-zn9`; previous `00091-6vc`, `00097-9sq`, `00075-f9r` on `5a5b381c`. Notify `00035-4kk` and jobs `00035-6m7` unchanged.
- Hosting through the guarded runner (generic kind) 16:43:20Z to 16:44:08Z as `mw-credit-unattended-admin`: `e65c35263e661b5a` to `4ac83099058f590b` (release `1797353041754000`, public version `2b203e098332463dc27ac18a`, label R219; public configuration equal to the live R218 bundle), package sha256 `aaa9a99e…68ff`, receipt `R219-prod-receipt.json` (sha256 `fd610cfb…86c4`).
- Verification (read-only): `/health` R219 `fa566e22` on read, command and chat; lm.mw-credit.com, the web.app and firebaseapp.com hosts serve R219 with `sw.js` no-store; unauthenticated borrowers, session and chat models requests 401; no PROD Cloud Run ERROR or 5xx and no `loan_manager_prod` ERROR since 16:42Z. Not verified: a signed-in loan payment list in PROD, and installed devices moving to offline dataset v21.
- Rollback: `production.activation.before-r219` (read, command and chat on R218 `5a5b381c`) and Hosting `e65c35263e661b5a` (FINALIZED). No database change.
- Evidence: `promotion-packages/r219/` and `promotion-receipts/R219-prod-receipt.json` in the operator private bucket; private material outside Git.

## Tag record (Forge, 15 December 2026)
Annotated tag `R219` on `main` `fa566e22e4bf5c748be6faf5818a5f78042b1a7b` (merge of PR #460), tag object `821e2434e058dbc6de8da3bfcba069d1dc9c93f7`, tagged 16:45:16Z by the Release tag workflow, [run 49593250842](https://github.com/welct0407/MW-Credit-App/actions/runs/49593250842) (dispatched 16:44:51Z); GitHub Release published 16:45:21Z.

## Closure records (Forge)
- Component versions (`derive --release R219 --commit fa566e22`): PWA, read, command and chat R219; schema (V166) and integration agent (revision 51) R218; notify and jobs R202; Grafana dashboards R204; Metabase reports R216. `render --write` and `render --check` ok (R219). `drift --env all` (Flyway 166 and agent `/ready` R218 `d83530b8` through `--observed`): drift 0, unverified 6 (notify and jobs in DEV and PROD, Grafana tags, Metabase stamp: credentialed, not observed).
- Environment inventory: the R219 Hosting and Cloud Run rows (DEV and PROD), the header line and the component block.
