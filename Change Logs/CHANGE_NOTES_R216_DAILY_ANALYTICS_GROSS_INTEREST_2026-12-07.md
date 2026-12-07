# Change notes — R216 Daily Analytics gross interest excludes principal write-offs, 7 December 2026

## Purpose
The Metabase "Today" page chart "Daily gross interest · 7-day average" showed -1,838 for 6 December 2026. The Daily Analytics snapshot (`refresh_daily_analytics_scoped`) summed `"Interest Paid" + "Late Charge Paid"` of every repayment, including the principal write-off loss pairs (`df10:`, negative interest): 3,162 real interest minus 5,000 of write-offs (two kept-charges defaults, 3,000 and 2,000). R116 separated write-offs in the Dashboard and income views but left Daily Analytics out of scope.

Authority: owner instruction of 7 December 2026, "Go with option 1 and push to prod". Option 1 is to fix the snapshot so gross interest excludes principal write-offs, regenerate past snapshots, and release DEV then PROD (tested schema migration, backups and records are in that scope).

## Changes
- New: `database/migrations/V165__daily_analytics_gross_interest.sql` (Archie's design, Byte's implementation). `"Interest Received"` becomes gross interest plus late charges excluding write-offs, using `public.is_principal_writeoff`. Net Profit, Unsettled Profit EOD, the partner columns, Principal Returned, Outstanding Principal EOD, Repayments Count and Model Version are unchanged. Column grant `SELECT ("Row ID", "Ref Payment")` on Repayments to the jobs owner. Targeted restatement of `"Interest Received"` on write-off dates only, with fail-closed self-checks.
- PROD read-only pre-check through Metabase, 7 December 2026: 10 write-off dates (2026-08-26, 08-28, 10-05, 10-31, 11-01, 11-13, 11-15, 11-19, 12-01, 12-06), 34,500 in total; on each the stored value equals gross minus write-off; no stale date.
- Consumers follow without edits: Metabase model 74 "Daily Performance" ("Profit", "Cumulative Profit", "Daily Capital Yield") and question 222 "Daily gross interest & 7-day average" read the column. After V165, Income minus Expenses in `daily-cash-snapshot` differs from Net Profit by the write-off on those days, as R116 already shows elsewhere.
- Records: [database/README.md](../database/README.md) (V165 entry), [Development Changes](../project/Documents/Development_Changes.md), the [release tracker](../project/Documents/Release_Tracker.md), the R116 paragraph of [Solution Design](../project/Documents/Solution_Design.md), [PWA data model overview](../project/Documents/PWA_Data_Model_Overview.md), the dictionary record `project/Documents/Data Dictionary/systems/postgresql/relations/daily-analytics.yaml` (column comment of `"Interest Received"`), the capital-yield formula note in the loan-reports dashboard dictionary record, and the source text of the model 74 grain in `project/scripts/metabase/Install-ReportingModels.ps1`.
- Metabase text proposed, not applied live (apply at PROD promotion, owner-approved report edit; text only):
  - Model 74 "Daily Performance" grain: "One stored snapshot per Date. Central signed principal-flow amounts and overdue exclusion flag. Daily profit means gross interest and late charges received, excluding principal write-offs (from R216; earlier dates restated). Net Profit in the snapshot still includes write-offs."
  - Question 222 "Daily gross interest & 7-day average" description: "Gross interest and late charges received per day, excluding principal write-offs (R216). A day's value no longer drops when a defaulted loan is written off; the write-off is shown in the income statement and in Net Profit."

## Checks
| Command | Result |
| --- | --- |
| `python3 scripts/database/Test-MigrationsCloud.py` (all test SQL, concurrency suites, public-functions check, checksum tamper) | Pass on `c17b70a`, 7 December 2026 |
| Upgrade routes `--pre-target 164` (`Test-GrossInterest-Before` and `Test-GrossInterest-After`), `--pre-target 131` and `--pre-target 9` | Pass on `88c9280`, whose V165 is identical to that of `c17b70a` |
| `tests/integration/Run-R053OperatorIndependent.ps1 -LedgerOwner` | Pass |
| `node --test tests/unit/chat-schema-digest.test.mjs tests/unit/business-hosting-delivery.test.mjs` | 142 of 142 pass |
| Verify-AnalyticsSnapshots and Verify-DailyCashSnapshots on a restated fixture | 6 of 6 dates match; the Net Profit check passes |
| Chase adversarial review | PASS, no defect |
| CI on the package: `Database migrations` 47864807916 on `ace6a309` (guards and the four rebuild groups success); `Development checks` 47864858633 on `ace6a309`; on `main` `78896bb0` 47866898411 and 47866898582 (evidence reuse) and `Agent tests` 47866898480 | Success; e2e by evidence from 47818654760 and terraform by evidence from 47200544373 (input-equivalent stage hashes, accepted by the promotion runner); no manual dispatch |
| DEV and PROD promotion, read-only verification | Done; see the DEV deployment and PROD promotion records below |
| `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check` | 0 failures, 0 warnings on this batch and on the closure batch; render ok (R216) |

Echo was not applicable (no UI change). The app's management analytics profit charts read the same column, so they now show gross interest with no code change.

## Not run
- `Run-Phase8 -R053`: it pins V87 and V89 and never reaches V165.
- The lab clusters used C collation; CI uses en_US.
- The wide Playwright suite was left to CI (the pull request's `Development checks`).

## Recovery
Git baseline `75c77b4` (R215 closure). V165 is forward-only: the restated values are derivable again from the Repayments ledger, and the previous values (gross including write-offs) are recoverable by the refresh before the fix. Restore from the pre-promotion backup only if needed: PROD `prod-promotion-ac3f8f7ad6d145feae7876ba536da259` (V164, 7 December 2026 17:08Z, restore verified), DEV `dev-refresh-1154b034755b45cbbd5fdc2e78e9929f` (V164, 16:31Z, restore verified). Runtime rollback: the activation files `production.activation.before-r216` and `dev.activation.before-r216` (read, command and chat on R213) and Hosting PROD `a3b3415cccca1d88`, DEV `85f7f679854493b1`; the R213 images read V165 unchanged, so V165 can stay.

## Open questions
None.

## Remaining work
- Owner acceptance of R216 is pending.
- Metabase description text above is applied only after the owner approves report edits.
- Metabase reports: the component registry counts Metabase reports as changed in R216 (the model 74 grain text in `Install-ReportingModels.ps1`), but the live Metabase text is not yet applied, so the PROD stamp stays at its earlier release until the owner approves the report edit.
- The first natural hourly recent-analytics run after V165 (18:00Z) exercises the jobs owner's new column grant; it was not forced.

## DEV deployment record (Forge, 7 December 2026 UTC)
Package `78896bb0` (main merge of PR #454; head `ace6a309`, code `c17b70a`). Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_dev`, site `mw-credit-app-dev-737787224638`. Owner authority: "Go with option 1 and push to prod", relayed by the orchestrator.
- Pre-check (read-only, DEV and PROD): `refresh_daily_analytics_scoped`, `Repayments` and `Daily Analytics` are owned by `postgres`, so the runner holds the V165 preflight's `USAGE` and the column grant needs no owner window; the jobs owner had no `SELECT` on `Repayments` "Row ID" and "Ref Payment".
- Backup `dev-refresh-1154b034755b45cbbd5fdc2e78e9929f` at V164 (16:31:54Z to 16:34:42Z, dump sha256 `cce9de69…b302`, 45 tables, isolated restore passed, fingerprints matched).
- The six DEV owner windows (notify, jobs, ledger, changes, journal, chat) opened 16:35:06Z for the post-migrate reconcile and closed (restored) 16:44:00Z. V165 installed at 16:35:44Z (4,996 ms, checksum 1887486409); migrate 16:35:21Z to 16:43:32Z; reconcile 0 violations; `validate` passed (166 entries). Release manifest written from DEV (`Invoke-CloudFlyway.py prepare`).
- Read-back: head 165, 165 rows all successful; the function carries the R216 marker, owner and ACL unchanged; `mw_jobs_owner_dev` reads "Row ID" and "Ref Payment"; the column comment set; both row-change triggers enabled; no owner membership left open. Restated DEV dates among those read back: 26 August +5,000, 28 August +1,000, 5 October +4,000, 1 November +3,000 (DEV data differs from PROD).
- Image `mw-credit-app/api@sha256:e284657f7279db02bd7107e6df4053dd4a963b70a07a2c7ac180d227cd743796` (build `3103fd22`, `_MW_RELEASE=R216`, git archive of `78896bb0`). Terraform image-only plan 0/3/0 applied 16:47:52Z to 16:48:30Z; activation published; re-plan clean. Revisions: read `00125-2m9`, command `00142-pnv`, chat `00094-8m2`; notify `00037-995` and jobs `00037-26m` unchanged.
- Hosting `85f7f679854493b1` to `db7c51cda74f732d` (release `1796662229382000`, public version `f12e364e1c5d2f7d2f5c9b56`, label R216) 16:50:20Z to 16:50:30Z (`.env.live-dev` written from Secret Manager, every setting matched to the live R215 bundle, shredded after the build). The frontend source is unchanged since R215.
- Smoke: `/health` R216 `78896bb0` on read, command and chat; web.app and dev-lm serve R216, `sw.js` no-store; unauthenticated `/api/session` and `/api/chat/models` 401; no Cloud Run ERROR and no `loan_manager_dev` ERROR since 16:35Z.
- Rollback: `dev.activation.before-r216` (read, command and chat on `c4d30936…`, R213) and Hosting `85f7f679854493b1`. Evidence: `promotion-packages/r216/` (private).

## PROD promotion record (Forge, 7 December 2026 UTC)
Owner authority: "Go with option 1 and push to prod" (option 1: the snapshot's gross interest excludes principal write-offs, past snapshots regenerated, DEV then PROD). Package `78896bb0` (main merge of PR #454), baseline R215 `3648eb9d`. Targets verified: project `clever-oasis-508610-n7`, instance `mw-credit-pg-20261017`, `loan_manager_prod`, site `mw-credit-prod-737787224638`. No payment, notification or job was executed or forced.
- Timing: applied after the 17:00Z recent-analytics and 17:05Z (00:05 Bangkok) daily-charges runs completed, so no refresh ran concurrently.
- Backup `prod-promotion-ac3f8f7ad6d145feae7876ba536da259` at V164 (17:08:01Z to 17:10:50Z, dump sha256 `1307ad18…d337`, archive listing and restore passed, fingerprints matched, 45 tables).
- CONNECT preflight 17:11:11Z (sha256 `0c9be6ac…51bd`): 0 DEV sessions. Guarded `check`: 0 production writes, pending [165].
- Owner window: none (the function and both tables are owned by `postgres`; the runner held `USAGE` on the owner). `apply` 17:11:48Z to 17:13:10Z: V165 installed at 17:12:31Z (4,997 ms, checksum 1887486409, as DEV).
- Read-back: history 165 rows, all successful; the function carries the R216 marker, owner `postgres`, ACL unchanged; `mw_jobs_owner_prod` reads "Row ID" and "Ref Payment" of `Repayments`; comment set; triggers enabled; no owner membership open. "Interest Received" changed on exactly the 10 write-off dates, +34,500 in total (683,451 to 717,951 over 130 rows): 26 August -305 to 4,695; 28 August 2,076 to 3,076; 5 October 10,505 to 14,505; 31 October 1,080 to 5,080; 1 November 2,090 to 5,090; 13 November 205 to 5,205; 15 November 3,710 to 4,710; 19 November 3,800 to 5,300; 1 December 886 to 5,886; 6 December -1,838 to 3,162. Every other column of every row unchanged (hash of the rows without "Interest Received" equal before and after; Net Profit total 663,309 unchanged; 6 December Net Profit -1,966).
- Image `mw-credit-app-prod/api@sha256:132651825654d3eeb709236674d4d1ccca984dd9166519f8b810188e23608a95` (build `c9e44003`, PROD builder, `_MW_RELEASE=R216`). Runner `--check` passed before and after the apply. Terraform 0/3/0 (read, command, chat image only, plan sha256 `a31c3a4e…591d`) applied 17:13:53Z to 17:14:32Z at 100% traffic; activation published; re-plan clean. Revisions: read `00090-mdn`, command `00096-7q6`, chat `00074-hsv`; previous `00089-9tl`, `00095-9qv`, `00073-ttr` on `c7691488`. Notify `00035-4kk` and jobs `00035-6m7` unchanged.
- Hosting through the guarded runner 17:15:28Z to 17:16:19Z: `a3b3415cccca1d88` to `d26600f28035f934` (release `1796663771959000`, public version `c923db2afb9cac66b3405ffc`), package sha256 `7949193b…0fbe3`, receipt `R216-prod-receipt.json` (sha256 `84d12ff5…aaef`). The frontend source is unchanged since R215; the generic kind rebuilds it labelled R216.
- Verification (read-only): `/health` R216 `78896bb0` on read, command and chat; lm.mw-credit.com and the web.app host show R216 with `sw.js` no-store; unauthenticated borrowers and chat models requests get 401. Since 17:11Z: no Cloud Run ERROR or 5xx. `loan_manager_prod` logged only the routine `access_denied` of `pwa_review_items_v1` (seen 200+ times in the previous day) and two syntax errors from an ad-hoc reporting-login query, none from V165 or the new images.
- Rollback: `production.activation.before-r216` (read, command and chat on R213) and Hosting `a3b3415cccca1d88`. V165 stays (forward-only; see Recovery), or restore from the backup above only if needed.
- Evidence: `promotion-packages/r216/` and `promotion-receipts/R216-prod-receipt.json`. Private material outside Git: `/root/.mw-private/MW-Credit-App/promotion-packages/r216/`, mirrored to the operator private bucket.

## Tag record (Forge, 7 December 2026)
Annotated tag `R216` on `main` `78896bb0e6d4fd59634ed5318f80019fb80dd29f` (merge of PR #454), tag object `de3ab6116e5e97729b0f4f04516fb9bb8807bbc7`, tagged 17:17:32Z by the Release tag workflow, [run 47876878746](https://github.com/welct0407/MW-Credit-App/actions/runs/47876878746) (dispatched 17:17:10Z); GitHub Release published 17:17:37Z.

## Closure records (Forge)
- Component versions: read, command, chat and schema (V165) R216; PWA R215; notify and jobs R202; integration agent R214 (revision 51); Grafana dashboards R204; Metabase reports R216 in the registry (live text not yet applied, see Remaining work). `render --write` and `render --check` ok. `drift --env all`: drift 2, unverified 11; the two drifts are the PWA on DEV and PROD (build-version says R216 while the frontend last changed in R215, the generic kind's release label, as in R213).
- Environment inventory: the R216 Hosting, Cloud Run and Flyway rows (DEV and PROD) and the component block.
- Released wording: the Release tracker carries the R216 row, R217 is Open and the next unused number is R218; Development changes carries the R216 follow-up row and the R217 row.
- Pruned at closure (the three newest Released are R216, R215 and R214): `Change Logs/CHANGE_NOTES_R213_REPORTING_READER_PROPOSALS_2026-12-06.md`, with its inbound links (the Release tracker R213 row, the Environment inventory rows) repointed to permalinks at `78896bb0`; the R213 follow-up row of Development changes is removed and its open item (the first real two-message daily send by the owner's tool is not yet observed) is carried in the R216 follow-up row.
