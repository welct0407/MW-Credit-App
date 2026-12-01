# Change notes — R194 PWA shows a net expense credit as +฿100, 1 December 2026

## Purpose
Owner request of 1 December 2026 (Asia/Bangkok, verbatim): "make the expense credit show as +฿100". PROD's only December expense is a manual -฿100 "Balance adjustment" credit, so the Dashboard "Income MTD" card showed Gross ฿1,950, Expenses "-฿100", Write-offs ฿5,000 and Net -฿2,950; the minus read like a ฿100 cost and the card looked as if it did not add up. The figures and the view formula (`income - expenses - write-offs`) are correct; only the sign presentation changes. Status: Released to DEV and PROD on 1 December 2026 (PWA Hosting only; PR #406, package `a8c56e1d`; tag `R194`); owner acceptance pending.

Production instruction: the owner, 1 December 2026 (verbatim, after the request above): "Push to prod". Under the [Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion) it covers the DEV deploy and then the PROD promotion, the tag and the closure pull request. It does not cover financial writes, forced notifications or unrelated changes. Deploy set: PWA Hosting only (`frontend-only`), DEV first, as in R191; the services stay on R193 `c86652e8`; no SQL, backup, image, Terraform, agent, Grafana or Metabase change.

Team: Byte (implementation), Chase (verification), Echo (UX review), Dewey (records). Archie and Forge are not applicable (no design ambiguity beyond the stated rule; UI only).

## Changes
Baseline `d8b6efd6` (`main`, R193 closed); package `main` `a8c56e1d79597a2bd11401bd864ee2805b58e645` (PR #406, head `08a4213b`, equal tree). PWA display only; no SQL, API, service, infrastructure, dictionary or wording change. For the expense cost lines, expressed as a cost amount (positive is a cost):
- Cost above zero is unchanged: "฿100" in red `#b3261e`. A cost that rounds to zero is unchanged: "฿0" in `#222`.
- Cost below zero, that is, the period's expenses net to a credit, now reads "+฿100" in the profit green `#188038` instead of "-฿100" in red.
- Surfaces: Expenses MTD on the Dashboard "Income MTD" card, on the Cash page "Cash dashboard" card and on the Analytics data card; Analytics "Total Business Expenses" follows the same rule because it shares the code path.
- Unchanged: principal write-off lines, Net Profit, withdrawals, and every stored or computed value.
- Files (Byte):
  - `apps/pwa/src/display-money.ts`: shared helpers `costBaht` (text) and `costTone` (colour).
  - `apps/pwa/src/Dashboard.tsx`: Income MTD card Expenses MTD uses the helpers on the negated statement amount; `expensesMtd` removed from the colour map; R116 comment updated.
  - `apps/pwa/src/CashWorkspace.tsx`: Cash dashboard card Expenses MTD uses the helpers; write-off colour logic unchanged.
  - `apps/pwa/src/ManagementAnalytics.tsx`: Expenses MTD and Total Business Expenses use the helpers on the cost as received; write-off lines keep `costColor`.
  - `tests/unit/display-money.test.mjs`: one test (cost, credit, zero, 0.4 and -0.4, null, undefined).
  - `tests/e2e/phase5-final-ui-independent.spec.ts`: one credit-case assertion per surface ("+฿100" in rgb(24, 128, 56)) in the existing "Page7 Dashboard source formats", "R102 Cash Statement Date returns to yesterday" and "P6 T8 analytics nine charts" tests.
- One deliberate widening: the zero colour follows the displayed text, so 0.4 or -0.4 read "฿0" in `#222` (before, only exact 0 was `#222`).
- Records (Dewey): the sign sentence after the net profit formula in the R116 paragraph of the [Solution design](../project/Documents/Solution_Design.md); the R194 row in the Release tracker and Development changes at closure. Checked and unchanged: PWA data model overview, Data dictionary and the dashboard references (values and definitions unchanged; UI-only edits need no dictionary rebuild), Environment inventory (no pin; not deployed).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck` (rerun after the spec edit) | Exit 0 both (lint: 1 warning and 1 info, both in untouched test files) | working tree on `d8b6efd`, published in this note's commit |
| Byte | `node --test tests/unit/display-money.test.mjs tests/unit/principal-writeoffs-read.test.mjs`; `npm test` | 8 of 8 pass; 1452 tests, 1451 pass, 0 fail, 1 skipped | working tree on `d8b6efd`, published in this note's commit |
| Byte | `npx playwright test tests/e2e/phase5-final-ui-independent.spec.ts --project=mobile-chromium -g "Page7 Dashboard source formats\|R102 Cash Statement Date returns to yesterday\|P6 T8 analytics nine charts"` | 3 passed | working tree on `d8b6efd`, published in this note's commit |
| Chase | Adversarial diff review (sign handling per surface, null, undefined, -0, string inputs, write-off colour intact, no other user of the removed colour-map entry); rendered check in Chromium at 402x874 with mocked routes from a scratchpad copy of the phase5 spec | Pass, no defect: credit reads "+฿" in rgb(24, 128, 56) on Dashboard, Cash, Analytics Expenses MTD and Total Business Expenses; normal cost rgb(179, 38, 30) on all three; write-off lines and Net Profit unchanged. Reused Byte's lint, typecheck and unit results | working tree on `d8b6efd`, published in this note's commit |
| Echo | UX review in WebKit, iPhone 17 Pro Max profile, local build with mocked API; credit, cost and ฿0.3 cases; Dashboard and Analytics in English and Thai, Cash in English | Acceptable as built, no must-fix. UXR194-DASH-01, UXR194-CASH-01, UXR194-ANL-01, UXR194-A11Y-01 (`#188038` on white about 5.0:1, AA), UXR194-CONS-01 ("+฿" used nowhere else), all no change | working tree on `d8b6efd`, published in this note's commit |
| CI | Pull request #406 `Development checks`, [run 46622656048](https://github.com/welct0407/MW-Credit-App/actions/runs/46622656048) (the one broad run on the head `08a4213b`, merged as `a8c56e1d` with an equal tree) | Success: `check`, `lint`, e2e shards 1 to 3, iPhone WebKit w1 to w3, iPad portrait p1 to p3 and landscape l1 to l3 all executed and passed; `terraform` skipped. This covered the WebKit shards that Chase could not run locally | `08a4213b` |
| Dewey | `npm run check:docs`; `component-versions.mjs render --check` | 0 failures and 0 warnings; ok (R194) | working tree on `d8b6efd`, published in this note's commit |

## Not run
The wide Playwright suite (lean check routine); WebKit for Chase's rendered check and Byte's targeted run (not installed in this session; Echo used WebKit, and the CI WebKit shards passed); desktop, iPad, Cash in Thai and real VoiceOver (not reviewed by Echo); no DEV or PROD deployment (not authorized by this request). No SQL, API, service or infrastructure input changed. A real PROD page is not viewed before deployment.

## Recovery
Git baseline `d8b6efd6` (R193 closed; tag `R193` `c86652e8` for the services). A frontend-only revert restores the earlier display. No SQL, no backup. Hosting rollback: see the DEV and PROD records below.

## Open questions
- Owner acceptance, written into the next closure or product pull request.

## Remaining work
Owner acceptance of R194 (the first real view of a net credit in PROD; no authenticated PROD read is made by the team). No real-iPhone, desktop, iPad Cash-in-Thai or VoiceOver check.

## DEV deployment record (Forge, 1 December 2026 UTC)
Authority: the owner's "Push to prod" of 1 December 2026 (DEV first). Package: `main` `a8c56e1d79597a2bd11401bd864ee2805b58e645` (PR #406); its tree equals the tested head `08a4213b`; Development checks run 46622656048 passed. Hosting only (`frontend-only`); the services stay on R193 `c86652e8`. No SQL.

| Step | Result |
| --- | --- |
| Before | Hosting `5b9df48f9680bd42` (release `1795897398067000`, R191, build `26fecea0…`); the five DEV services on their R193 revisions (read `00110-9qg`, command `00127-g9w`, chat `00079-qmw`; notify `00034-744`, jobs `00034-txx`) |
| Build and deploy | Web build with `MW_RELEASE_NUMBER=R194` 10:22:31Z to 10:22:42Z (settings file shredded); `--check` 17 files; deployed 10:22:50Z to 10:22:59Z: Hosting `578e2881b00d45d2`, release `1796120578598000`, build version `2852a4a21752864e14186390` |
| Verified | The three DEV origins serve R194 (index and entry 200, the entry contains `a8c56e1`, `sw.js` no-store). WebKit at iPhone 17 Pro Max with the test account, 10:23:25Z to 10:23:36Z; the write-guard probe was blocked and the Dashboard rendered. DEV has no expense this month, so Expenses MTD read ฿0 in `#222`; the "+฿100" green case and the red cost case could not be shown on DEV without a write and are covered by the pre-merge checks. DEV logs 10:22Z to 10:24Z: only GETs apart from the scheduled notify POSTs |

Rollback: Hosting back to `5b9df48f9680bd42`.

## PROD promotion record (Forge, 1 December 2026 UTC)
Authority: the owner, 1 December 2026: "Push to prod". Scope: PWA Hosting only; no service image, SQL, backup, authenticated PROD app read, financial write or notification.

Freeze (pinned here) at 10:23:54Z: package `main` `a8c56e1d79597a2bd11401bd864ee2805b58e645` (PR #406, tree equal to the tested head `08a4213b`); baseline tag R193 `e44d7557` on `c86652e8`. CI evidence: check and e2e run 46622656048; Terraform run 44874582128 and database run 46355025396 reused (no Terraform or database input changed). Package manifest (outside Git): `/root/.mw-private/MW-Credit-App/promotion/r194/promotion-package.json`, sha256 `334383d8c022b4dbe08db1342848478addad06f3c536be4203d9baac8d0ea5b1`, copy under `promotion-packages/r194/` in the operator-private bucket

| Step | Result |
| --- | --- |
| Before | Hosting `e41d285d0e605b35` (release `1795897846106000`, R191, build `aeb1b245…`); services read `00076-r7f`, command `00081-nqw`, chat `00060-br5`, notify `00032-khj`, jobs `00032-9nr`; chat, read and command on `ba8fddee…`, notify and jobs on `237a3d22…`; project ACTIVE, instance `mw-credit-pg-20261017` RUNNABLE. Flyway read-back as `codex-cloud-read` at 10:24:47Z: validate passed, V156, 0 pending, 0 writes |
| Hosting | Runner `--check` 18 files; `--apply` 10:25:41Z to 10:26:16Z: version `ffd17e6a32e9262e`, release `1796120769306000`, build version `6e00052a91706f368a1b08e3`; receipt `r194-hosting-receipt.json`, also in `promotion-receipts/` |
| Verified, read-only | 10:26:23Z to 10:26:59Z: the three origins serve R194 with `a8c56e1` (index and entry 200), `sw.js` no-store; `build-version.json` on the Hosting origin reads R194, version `6e00052a91706f368a1b08e3`. `/health` on read, command and chat still reports R193 `c86652e8`. Requests without a token get 401. Revisions unchanged. No ERROR, 42501 or response of 409 or higher since the freeze. Incidents: none |

Rollback: Hosting back to `e41d285d0e605b35` (release `1795897846106000`). The services were not changed.

## Applied (Dewey, 1 December 2026)
Applied and verified in DEV (apply 10:22:50Z to 10:22:59Z) and PROD (apply 10:25:41Z to 10:26:16Z): PWA Hosting on the R194 build, DEV `578e2881b00d45d2` and PROD `ffd17e6a32e9262e`. The services stay on R193 `c86652e8`; no SQL, backup, notify, jobs, agent or Grafana change; no PROD financial write, forced notification or authenticated read

## Tag record (Dewey, 1 December 2026)
Annotated tag `R194` (object `afb6a8ea43cb840c5967ea997d707078bb17291d`) on `main` `a8c56e1d79597a2bd11401bd864ee2805b58e645`, created by the Release tag workflow, run [46626788265](https://github.com/welct0407/MW-Credit-App/actions/runs/46626788265) (success), which also published the GitHub Release R194. The tag exists on origin

## Closure records (Dewey)
- Component versions (`derive --release R194 --commit a8c56e1d`): changed in R194 is the PWA frontend; unchanged: API read, command and chat services (R193), notify and jobs (R175), database schema (R190, V156), integration agent (R192, revision 47), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R194). `drift` was not run.
- Environment inventory: the R194 DEV and PROD Hosting rows (the R191 rows are now previous) and the Updated line; the Cloud Run, Flyway and agent rows unchanged.
- Released wording: the Release tracker carries the R194 row, R195 is Open and the next unused number is R196; Development changes carries the R194 follow-up row; the Solution design sentence states the behaviour from R194.
- Pruned at closure (the three newest Released are R194, R193 and R192; Open R195 has no note): `Change Logs/CHANGE_NOTES_R191_DCW_PREFILL_MAX_2026-11-28.md`, with its inbound links (release tracker row, Environment inventory Updated line and the R191 Hosting rows) repointed to permalinks at `a8c56e1d`, and the R191 follow-up row removed from Development changes. No evidence directory was cited only by that note (it cited no `project/outputs` path).
