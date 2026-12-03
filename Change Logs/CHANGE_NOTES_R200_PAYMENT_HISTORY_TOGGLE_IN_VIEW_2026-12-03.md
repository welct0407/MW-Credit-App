# Change notes — R200 Payment history toggle kept in view after paging, 3 December 2026

## Purpose
After the owner asked about the payment-history toggle item found during R199 CI (after paging the Collection borrower detail's payment history, the toggle hid under the sticky top bar; it predates R199), the owner said on 3 December 2026: "Fix it and push to prod in R200". That covers DEV, then PROD and the R200 closure.

Team: Archie (not applicable, no design ambiguity), Byte (implementation), Echo and Chase (checking), Forge (DEV then PROD Hosting), Dewey (records).

## Changes
Status: Released to DEV and PROD on 3 December 2026 (package `main` `d2cb3065`, PR #419; tag `R200`); owner acceptance pending.

- `apps/pwa/src/PaymentHistory.tsx`: new `revealBelowTopBar`. After Next or Previous payment history page on the Collection borrower detail, the header row (name, chat, toggle) scrolls into view 8 px below the sticky top bar instead of the panel heading; on the desktop split (1200 px and wider) it comes to the top of the detail panel. The panel heading keeps the focus (PH-UX-09).
- `tests/e2e/payment-history.spec.ts`: a `pagedInView` check after each page change and a 320x568 test; the R199 setup line that placed the toggle below the bar is removed.
- Hosting only: no SQL, image, Terraform or agent change; no API or offline shape change.
- Records (Dewey): [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md), [Solution design](../project/Documents/Solution_Design.md) (the R182 paging sentence).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test` | Lint and typecheck pass; `npm test` 1515 pass | Byte's run (base `2076ecb`) |
| Byte | payment-history spec on mobile-chromium, desktop-chromium, mobile-webkit, tablet-webkit-portrait and tablet-webkit-landscape | 25/25 on each; 50/50 with repeat-each 2; the new tests fail on the old code | Byte's run |
| Echo | Local WebKit check: iPhone, 320, iPad portrait and landscape, desktop 1280 | The toggle sat under the bar before the fix and sits 8 px below it after; no must-fix. Nice-to-have R200-UX-01: the heading now sits 25 px lower, noted only | `dd0f2a46` |
| Chase | Review and extra runs | No defects; extra 1100 and 1250 px runs 2/2 pass | `dd0f2a46` |
| CI | Pull request #419 `Development checks` [run 47081212863](https://github.com/welct0407/MW-Credit-App/actions/runs/47081212863) | All green; the merge tree `d2cb306` equals head `dd0f2a46` | `dd0f2a46` |
| Forge | DEV Hosting deployment and read-only verification | Done; see the DEV deployment record below | `d2cb306` |
| Forge | PROD Hosting promotion and read-only verification | Done; see the PROD promotion record below | `d2cb306` |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check`; dictionary `validate` | 0 failures and 0 warnings; render --check ok (R200) | closure working tree on `d2cb306` |

## DEV deployment record (Forge, 3 December 2026 UTC)
Authority: the owner's "Fix it and push to prod in R200" of 3 December 2026. Package: `main` `d2cb306559008c98ee5f31e222b92195cd076cf4` (merge of PR #419; tree `6724c363…` equal to the CI-green head `dd0f2a46`, [`Development checks` run 47081212863](https://github.com/welct0407/MW-Credit-App/actions/runs/47081212863)); baseline R199 `9a2d2e51`. `derive --release R200` lists only the PWA frontend as changed (read, command and chat R199; notify and jobs R196; schema V157).

| Step | Result |
| --- | --- |
| Hosting | `c9ca0f7b7adee605` (release `1796290208189000`, R199) to `026530777eebf5af` (release `1796292834643000`), build R200 (`5fd27a526fcbce6ee2d2ef36`, entry `index-C22pmbqN.js`), 10:13:48Z to 10:13:55Z, from the clean checkout at `d2cb306` with `MW_RELEASE_NUMBER=R200`, `--check` 17 files; the nine bundle settings equal the previous live bundle's |
| Verified | The three DEV origins serve R200 (the entry contains `d2cb306`, `sw.js` no-store); services unchanged on R199 `9a2d2e51` |
| Not done | A device or UI check |

Rollback: Hosting back to `c9ca0f7b7adee605`.

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Fix it and push to prod in R200". Scope: PWA Hosting only; no service, SQL (schema V157), backup, notify, jobs or agent change; no authenticated PROD read, financial write, forced notification or job run.

Freeze (pinned here): package `main` `d2cb306559008c98ee5f31e222b92195cd076cf4` (merge of PR #419, head `dd0f2a46`, identical tree); baseline tag R199 `24f5b1fc` on `9a2d2e51`. PROD window 10:14:36Z to 10:15:45Z; first live write 10:14:53Z. CI evidence per job (runner `--check` passed): `check` and the three e2e shards [run 47081212863](https://github.com/welct0407/MW-Credit-App/actions/runs/47081212863) (`dd0f2a46`), `terraform` [run 46870380405](https://github.com/welct0407/MW-Credit-App/actions/runs/46870380405), all database jobs [Database migrations run 47074910509](https://github.com/welct0407/MW-Credit-App/actions/runs/47074910509) (input-equivalent). Package evidence under `promotion-packages/r200/` in the operator-private bucket (generic kind, scope `frontend-only`, package sha256 `3175167c1a24248a36906d7b81757004c6fb1a06cf0f8a06bd1b1da9ff4eb40b`).

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory (project `clever-oasis-508610-n7`, Hosting site `mw-credit-prod-737787224638`, `loan_manager_prod`). Flyway read as `codex-cloud-read` at 10:14:36Z: 157, 157 rows, all successful, 0 writes. Hosting `06f8a722a2483c18` (release `1796290605681000`, R199); services pinned unchanged: read `00081-5wx`, command `00086-jtl`, chat `00065-jhl` (`5ec1ef80…`), notify `00034-vnr`, jobs `00034-cvs` (`464b0700…`) |
| Hosting | `live-prod` build from a clean clone at `d2cb306` with the pinned public config (equal to the live one) and `releaseNumber` R200; runner `--check` passed; `--apply` 10:14:53Z to 10:15:24Z with the approval reference `Owner, 3 December 2026: "Fix it and push to prod in R200" (R200 payment history toggle in view: Hosting only)`: version `06f8a722a2483c18` to `1a1ae0a86d447aff` (release `1796292917443000`), build version `2a2427931dd88668ebc31637`, 18 files; receipt `promotion-receipts/r200-hosting-receipt.json` in the operator-private bucket |
| Verified, read-only | The three PROD origins serve R200 (entry `index-BedLLYLk.js` contains `d2cb306`, `sw.js` no-store). `/health` R199 `9a2d2e51` on read, command and chat (unchanged, as expected); 401 without a token; the five revisions unchanged. 10:14:53Z to 10:15:45Z: 0 ERROR or worse, 0 5xx, 0 `42501` |
| Tag | The Release tag workflow, [run 47084317141](https://github.com/welct0407/MW-Credit-App/actions/runs/47084317141) (success), created annotated tag `R200` (object `4c99b1f332921b5e6fc1187a52931595bfaf7554`) on `d2cb306559008c98ee5f31e222b92195cd076cf4` and published the GitHub Release |
| Not verified | A device or UI check of the paging behaviour |

Rollback: Hosting back to `06f8a722a2483c18` (no service, SQL or configuration step).

## Not run
- A device or UI check of the paging behaviour in DEV and PROD (Echo checked local WebKit and desktop viewports only).
- An authenticated PROD read: none, Hosting only.
- A forced notification, job run or PROD financial write: none, not authorized.

## Recovery
Git baseline R199 `9a2d2e51` (tag `R199`); revert the R200 commit and redeploy Hosting to the previous version recorded in the Environment inventory. No SQL, image or configuration change.

## Open questions
- Owner acceptance of R195 to R200 in PROD, written into the next closure or product pull request.
- The first PROD use of the paging behaviour (no device or UI check was made).

## Remaining work
The first PROD use. Carried over from R198, still open: the three forecast changes not attempted and the draft per-loan lookups; step 2 (a dedicated-core database) and step 3 (a server-side prepared copy); the reconciliation mismatch cause. Nice-to-have R200-UX-01 (the heading sits 25 px lower after paging) is noted only.

## Applied (Dewey, 3 December 2026)
Applied and verified in DEV (Hosting 10:13:48Z to 10:13:55Z) and PROD (Hosting 10:14:53Z to 10:15:24Z): PWA Hosting only. The read, command and chat services stay on R199, notify and jobs on R196; schema head 157 unchanged (no SQL, no backup). No Terraform source, IAM, secret, dependency, agent, Grafana or Metabase change; no PROD authenticated read, financial write, forced notification or job run.

## Tag record (Dewey, 3 December 2026)
Annotated tag `R200` on `main` `d2cb306559008c98ee5f31e222b92195cd076cf4`, created by the Release tag workflow, [run 47084317141](https://github.com/welct0407/MW-Credit-App/actions/runs/47084317141) (success; object `4c99b1f3…`, see the PROD promotion record).

## Closure records (Dewey)
- Component versions: changed in R200 is the PWA frontend only; unchanged: read, command and chat (R199), database schema (R198, V157), notify and jobs (R196), integration agent (R192), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R200).
- Environment inventory: the R200 DEV and PROD Hosting rows (the R199 rows are now previous) and the Updated line; the Cloud Run and Flyway rows are unchanged.
- Dictionary: no change (no API, schema or access change).
- Released wording: the Release tracker carries the R200 row, R201 is Open and the next unused number is R202; Development changes carries the R200 follow-up row and the R201 row.
- Pruned at closure (the three newest Released are R200, R199 and R198): `Change Logs/CHANGE_NOTES_R197_SYNC_BATCHING_2026-12-02.md`, with its inbound links (the Release tracker R197 row, the Environment inventory Updated line and the R197 Hosting and Cloud Run rows) repointed to permalinks at `d2cb3065`, and the R197 follow-up row removed from Development changes. It cited no `project/outputs` path, so no evidence directory was removed.
