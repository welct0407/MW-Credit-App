# Change notes — R190 Long overdue by charge age and late-days tile wording, 28 November 2026

## Purpose
Owner report of 28 November 2026 with a Collection board screenshot: why one borrower with a new loan paid every 7 days was categorized Long overdue, and a proposed solution; then "Shall we standardize wording into something like 'overdue xx day late'?"; then "Go ahead and push to prod" (DEV first, then PROD). Status: Released to DEV and PROD on 28 November 2026 (V156, the read, command and chat images and PWA Hosting; PR #398, package `c58042f6`; tag `R190`); owner acceptance pending.

Finding (PROD, read-only through the Metabase reader): the borrower's last cash payment was 16 November on a loan closed that day; a new loan of 20 November is charged every 7 days ("Interest Payment Interval" 7); its day-one charge was netted off at disbursement, which R137 does not count as a payment; the first weekly charge of 27 November was unpaid, so on 28 November the charge was 1 day late and the borrower was 12 days from the last payment, which R137 (8 or more days) classes as Long overdue. The 8-day limit assumes a daily payment: a 7-day loan turns Long overdue on its first late day, 3-day and 5-day loans get a shortened Overdue stage, and the never-paid branch has the same flaw. Open auto-charge loans in PROD on 28 November by interval: 1 day 35, 3 days 4, 5 days 2, 7 days 2.

Production instruction: "Go ahead and push to prod" covers the pull request and its merge, the DEV deploy and then PROD promotion, the tag and the closure pull request ([Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion)). It does not cover financial writes, forced notifications or unrelated changes. Components at promotion: SQL V156 (view only), the read and command images (the generic roles decide chat, notify and jobs) and Hosting; no Metabase write, no infrastructure change.

Package: `main` `c58042f6786d106a74838dd5883884d814969081` (PR #398, merged 28 November 2026 17:05Z, tree equal to the tested head `4db5fff8`), baseline R189 `fe931f48`. Freeze 17:06Z. Owner instruction of 28 November 2026 (Asia/Bangkok): "Go ahead and push to prod" (DEV first).

Team: Archie (design), Byte (implementation), Echo (UX review), Chase (review and tests), Dewey (records), Forge (deployment).

## Changes
Baseline `main` `2509b46` (R189 closed). Scope:
- Rule (Archie): Long overdue is the oldest unpaid past-due charge at least 7 days past its date AND 8 or more days since the last cash payment (never paid: since the first charge); the rest of R137 is unchanged. `LONG_OVERDUE_CHARGE_DAYS = 7` in `services/api/collection-read-contract.mjs`.
- SQL: `database/migrations/V156__long_overdue_charge_seven_days_late.sql`, view only, one counted replacement of `collection_long_overdue` in `olap_borrowers_analytics` by the V140 method; no table or column. Test: `scripts/database/Test-LongOverdue.sql` (Chase).
- API: `sinceLastPaymentDays` and `neverPaid` on every Overdue and Long overdue row with a count of 0 or more (Overdue was 0 to 7 only), null otherwise. The Overdue group is ordered by days since the last payment without the R183 cap, rows without a count take the sentinel 2147483647 and come last. Board cursor version 7: a version 6 cursor is refused and the offline walk restarts. Offline dataset shape unchanged.
- PWA tile wording (Echo, COL-LATE-01 to 07): every Overdue and Long overdue tile reads `<status> · N days late · <last payment>`, parts joined with " · ", N the days since the oldest unpaid charge fell due (`overdueDays`). English: Overdue / Long overdue, "1 day late" / "N days late", "paid today", "paid yesterday", "paid N days ago", "never paid". Thai: เกินกำหนด / เกินกำหนดนาน, ช้า N วัน, ชำระล่าสุดวันนี้, ชำระล่าสุดเมื่อวาน, ชำระล่าสุด N วันก่อน, ยังไม่เคยชำระ.
  - COL-LATE-02: Long overdue rows use the short form "paid Nd ago" (ชำระ N วันก่อน), Overdue rows the full form, fixed by status, not width (WebKit, iPhone 17 Pro Max profile, 440 px, 290 px available: the full Long overdue form 309 px wraps, the short form 283 px fits). Accepted limit: three digits on both counts (294 px) may wrap.
  - COL-LATE-03: each part is a `collection-tile-status-part` span with `white-space:nowrap`; on phones of 390 px and narrower the line wraps only at the separators.
  - A row without a usable payment count shows `<status> · N days late`; a row without `overdueDays` leaves out the late part.
  - COL-LATE-04: the R182 e2e expectations change with the strings. COL-LATE-05 and 06: the borrower detail header (name only) is not affected; search results and offline viewed records use the same tile; the dashboard shows no per-borrower line.
  - COL-LATE-07 (known limitation, not done): the sample-data preview app in `apps/pwa/src/main.tsx` translates Overdue as "เลยกำหนด" while the live app uses "เกินกำหนด".
- Code layout (Byte): the status words and the status line live in the new module `apps/pwa/src/collection-status-text.ts`; `CollectionRecords.tsx` renders each part as a `.collection-tile-status-part` span. `services/chat/assets/schema-digest.json` changes only its `migration` number, 155 to 156 (a unit test requires the digest to match the migration head). `tests/unit/search-query.test.mjs` moved to cursor v7 with a v6 refusal. `tests/e2e/collection-read.spec.ts` and `scripts/database/Test-LongOverdue.sql` are Chase's.
- Design summary (Archie): the rule predicate above; V156 is one counted replacement; the two fields ride every rank 2 and 3 row with a count of 0 or more; the sort drops the R183 cap, with sentinel 2147483647 for rows without a count; cursor v7; offline shape unchanged. One deviation by Byte: the projector checks `overdue_days` (Long overdue 7 or more, Overdue 1 or more) even when a row has no payment fields; Chase confirmed the SQL always meets it.
- Test plan correction: case 4 (weekly loan, charge 7 days late, Long overdue) needs a prior cash payment 14 or more days ago; a never-paid weekly borrower 7 days late counts 7 days from the first charge and stays Overdue.
- Echo's check of the built tile (WebKit, iPhone 17 Pro Max profile at 440, 390 and 320 px, English and Thai, commit `8aa9714`): COL-LATE-01 and 02 pass, including Overdue rows with 8 or more days since payment ("Overdue · 1 day late · paid 12 days ago" 253 px of 290; "Overdue · 6 days late · paid 125 days ago" 272 px); only a three-digit late count with a three-digit payment count wraps at 440 px, at a separator. COL-LATE-03 defect, Thai only: a wrapped line could start with "·"; fixed in `b6939d3` by rendering the separator as a no-break space, the dot and an ordinary space, proven by Chase's e2e. COL-LATE-07 stays out: `apps/pwa/src/main.tsx` loads only in synthetic mode.
- Corrections after the first CI run (pull request #398, run 46164919600 on `b80955d`, failed; see Checks):
  - Failure A, ours, a real defect: `tests/e2e/phase5-final-ui-independent.spec.ts:377` (pull to refresh across workspaces). Its catch-all fixture answers `/api/collection` with a row without `status`; the new `collectionStatusText` threw `TypeError: undefined is not iterable` for an unknown status and the Collection screen unmounted (the pre-R190 lookup rendered an empty label). Fix `cf4e47c6` (Byte): `collectionStatusText` returns the word only for a string that is an own key of the table, else ''; `collectionStatusParts` returns `['']` for a non-object row; unit cases for undefined, null, '', 'unknown', 'toString', '__proto__', 'constructor', 3, a row without `status` and non-object rows. Remaining visible differences from the old code: an unknown status shows nothing (the old tile showed the literal "undefined"); a fractional day count drops the payment part.
  - Failure B, not caused by R190, a test race present on `main`: `tests/e2e/chat.spec.ts:592` CWR-13 on `mobile-chromium` expected "Saving 41 of 100…" after a reload, a state that lasts only until the card's first read-back returns. The diff touches no chat code. Fix `72fc01ce` (Chase), test only, nothing weakened: the stub holds the proposal read behind a `readGate` until the first state and the missing Confirm button are asserted, then releases it.
- Known consequences the owner was told: a borrower whose payment covered days ahead stays Overdue until a charge is 7 days late; the groups stay ordered by days since the last payment while the tile leads with days late.
- Records (Dewey): [Solution design](../project/Documents/Solution_Design.md) R190 clause and pointers in the R102, R182 and R183 clauses; [Database README](../database/README.md) V156 entry; [Read service](../docs/Development_Read_Service.md) ordering sentence and R190 clause; [Development changes](../project/Documents/Development_Changes.md) R190 row; the data dictionary page `systems/pwa/human-api.yaml` (`overdue_since_last_payment`, `overdue_order`); the rule comment in `project/scripts/metabase/CollectionMonitor.mjs`. Checked: `services/chat/assets/schema-digest.json` holds column names and types only, no view text, so V156 changes only its migration number (Byte), the Release tracker (the Open row stands until closure), the PWA data model, the environment inventory (pins only at promotion).

## Checks
Each check once.

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npx biome lint` | Exit 0 | `8aa9714` |
| Byte | `npm run typecheck` | Exit 0 | `8aa9714` |
| Byte | `npm test` | 1450 tests, 1449 pass, 0 fail, 1 skipped (needs `MW_CHAT_DIGEST_PORT`) | `8aa9714` |
| Byte | `node --test tests/integration/collection-postgres.test.mjs` | 29/29 | `8aa9714` |
| Byte | `node --test tests/integration/collection-prepaid-source-independent.test.mjs` | 5/5 | `8aa9714` |
| Byte | Flyway 155 to 156 and validate on a disposable cluster | Pass | `8aa9714` |
| Byte | `mw-db-ci -Group migrations` | Exit 0 | `8aa9714` |
| Byte | `build-schema-digest.mjs` | Only the migration number changed | `8aa9714` |
| Byte | Lint, type check, `tests/unit/collection-receiving-display.test.mjs` and `tests/unit/group-chat-refresh.test.mjs` after the separator fix | Lint 0, type check 0, 20/20 | `b6939d3` |
| Chase | Adversarial review of `2509b46..8aa9714` | Pass, no defects | `8aa9714` |
| Chase | `Test-MigrationsCloud.py --pre-target 155` on a disposable cluster | V156 only applied, validate OK, second migrate 0, checksum tamper rejected | `8aa9714` |
| Chase | Replay of V156 | Refused by the preflight ("olap_borrowers_analytics is already patched") | `8aa9714` |
| Chase | `pg_get_viewdef` of the view | `"Charge Date" <= (ctx.d - 7)` exactly once | `8aa9714` |
| Chase | `scripts/database/Test-LongOverdue.sql` (final file) | Pass, all R190 cases and portfolio deltas | `e68c9b8` |
| Chase | Negative control at V155 only | The old blocks pass and the first R190 status assertion fails (it stops there, so each case is not shown failing individually) | `e68c9b8` |
| Chase | `npx playwright test tests/e2e/collection-read.spec.ts -g "R190\|board child pages"` on `mobile-chromium`, and on `mobile-webkit` (`PLAYWRIGHT_WEBKIT=1`) | 3/3 and 3/3, including Thai wrapping at 320 px with no line starting with "·" | `b6939d3` |
| Echo | Built tile in WebKit, iPhone 17 Pro Max profile at 440, 390 and 320 px, English and Thai | COL-LATE-01 and 02 pass; COL-LATE-03 defect fixed in `b6939d3` (container fonts Inter and Loma, not iPhone fonts) | `8aa9714` |
| CI | Pull request #398 `Development checks`, run 46164919600 | Failed. Green: lint, check, the four database groups (`rebuild (migrations)`, `(phase5)`, `(phase8)`, `(receiving)`), `test`, `lab`, and the WebKit shards that finished. Failed: `e2e (shard 2 of 3)` (371 passed, 2 failed, 2 skipped) and `e2e (shard 3 of 3)` (363 passed, 1 failed, 16 skipped), so `Development checks result` failed. Cause: failures A and B under Changes | `b80955d` |
| Byte | Lint, type check, `tests/unit/collection-receiving-display.test.mjs` and `tests/unit/group-chat-refresh.test.mjs` after fix A | Lint 0, type check 0, 20/20 | `cf4e47c6` |
| Chase | Failure A reproduced: `phase5-final-ui-independent.spec.ts:377` | Branch 0 of 3, `main` `2509b46` 3 of 3 | `b80955d` |
| Chase | Re-verification after fix A: test 377 on `desktop-chromium` and `mobile-chromium` (`--retries=0`); changed tests of `collection-read.spec.ts` on `mobile-chromium` | 1 each passed; 3/3 | `cf4e47c6` |
| Chase | Failure B reproduced on `main` `2509b46` (`--repeat-each=12 --workers=6 --retries=0`) | 10 passed, 2 failed | `2509b46` |
| Chase | Same load with fix B (`chat.spec.ts:592`) | 12 of 12 | `72fc01ce` |
| CI | Pull request #398 `Development checks`, [run 46167222646](https://github.com/welct0407/MW-Credit-App/actions/runs/46167222646) on `4db5fff8` (the one broad run after the two e2e fixes): lint, check, three Chromium e2e shards and nine WebKit shards. The database groups come from [run 46164897122](https://github.com/welct0407/MW-Credit-App/actions/runs/46164897122) on `b80955d`, reused by content; Terraform evidence reused from run 44874582128 (no infrastructure change) | Success | `4db5fff8` |
| Dewey | `npm run check:docs`; `dictionary.py validate`; `component-versions.mjs render --check` | 0 failures and 0 warnings; 0 errors; ok (R190) | closure commit |
| Forge | `capture_postgresql.py production`, then `reconcile_captures.py` plan and apply for `relation:public.olap_borrowers_analytics`; `dictionary.py index` and `validate` | 1 file replaced, 0 authored keys preserved or orphaned, index no change, 507 documents, 0 errors; evidence in `project/outputs/dictionary-r190-20261128/` | `846b490f` |
| Forge | `component-versions.mjs drift --env all --observed` from a clean clone at `c58042f6` with tag `R190` (GET requests only) | Exit 0, drift 0, unverified 2. Matching: PWA R190 in DEV and PROD; read, command and chat on `c58042f6` R190; notify and jobs on `5c5002f0` R175 (jobs has internal-only ingress, so its row is inferred from notify's `/health`, the same image digest in each environment); Flyway 156 in both; PROD integration agent R181 `5042366b` from `/ready`. Unverified: `prod grafana-dashboards` (expected R180; the tags need a Grafana API credential that is a Secret Manager payload no read-only identity may read; R190 changed no dashboard) and `prod metabase-reports` (expected R190 because `CollectionMonitor.mjs` changed; comment only, not stamped by decision, so a read of the stamp would show the earlier stamp; recorded as unchanged in substance) | `c58042f6` |

## Not run
- The wide e2e suite locally: the pull request's `Development checks` was the one broad run.
- Coverage limit: `chat.spec.ts` and `phase5-final-ui-independent.spec.ts` skip on WebKit (`test.skip(browserName==='webkit', …)` at line 6 of each), so the WebKit shards never ran those two tests and their green result says nothing about them.
- A real iPhone and the iPhone Home Screen app; iPad, desktop and VoiceOver. Echo's measurements used Inter and Loma, not iPhone fonts.
- An authenticated PROD app read, financial write, notification, job run or Metabase write: none was made. The first PROD view of the Collection board is owner acceptance. The reporting borrower's status was confirmed through the Metabase reader at 17:46Z (`Daily Collection Status` = Overdue).
- The reclassification in DEV: every DEV borrower has a charge at least 7 days old, so the status counts stayed 43 Long Overdue and 0 Overdue before and after; DEV could not show it.
- iPad, desktop and VoiceOver.

## Recovery
Git baseline `main` `fe931f48` (R189 closed; the Open-time baseline `2509b46` is the R189 closure merge). Revert the batch for the code, tile wording and cursor. V156 is a view-only migration: rollback is a later migration restoring the V140 view text (prefer a forward fix); no table or column to undo; restore points are the DEV and PROD V155 backups below. Cloud Run activation files and Hosting versions for rollback are in the DEV and PROD records.

## Open questions
- Owner acceptance of R190 in PROD, written into the next release's closure or product pull request.
- Thai strings: Echo's drafts for the owner's or Lisa's check.

## Remaining work
Owner acceptance of R190 (the first PROD view of the Collection board; the Thai wording check by the owner or Lisa). Known limitations: DEV could not show the reclassification; no authenticated PROD read; real iPhone, iPad, desktop and VoiceOver not checked; three-digit late and payment counts may wrap at 440 px; COL-LATE-07 not done; the two WebKit-skipped specs; the first PROD Hosting apply was refused (below).

## DEV deployment record (Forge, 28 November 2026 UTC)
Authority: the owner's "Go ahead and push to prod" of 28 November 2026 (DEV first). Package `main` `c58042f6786d106a74838dd5883884d814969081` (PR #398, tree equal to the tested head `4db5fff8`). Development checks run 46167222646 passed; database groups from run 46164897122 reused by content. Components: SQL V156 (view only), the read, command and chat images (the generic roles decide chat, notify and jobs), Hosting.

| Step | Result |
| --- | --- |
| Before | Flyway 155; no-op plan from `dev.activation.r189.tfvars` (the state bucket's `activation/dev.activation.tfvars` was stale at the R187 image and was replaced with the R190 file at 17:24:31Z) |
| Backup | `dev-refresh-27a9d9a816f94c43b642b74400fb5d28` at V155, archive listing and test restore passed, 43 table fingerprints match (17:09:00Z to 17:11:39Z) |
| SQL | Six-owner window 17:12:12Z to 17:20:30Z (24 statements each way, all six owners restored). V156 installed 17:12:39Z, 3.3 s, checksum 2121384727; post-migrate role check 0 violations; validate passed; history 156 rows, 0 failed |
| Image | `mw-credit-app/api@sha256:c725b39b8666740cc669724e84eef16b2709fe0d7cb110fd6fede508f51fac55` (Cloud Build `9c0550d9-23a5-4821-acc9-1403c52dc7ea`) |
| Cloud Run | Plan 0 add, 3 change, 0 destroy, image only; applied 17:23:22Z to 17:23:57Z; clean re-plan. Revisions read `mw-credit-app-read-dev-00109-dv7`, command `mw-credit-app-command-dev-00126-2rs`, chat `mw-credit-app-chat-dev-00078-c4m`; notify and jobs unchanged |
| Hosting | Version `9b1f0cf6991f0bb6`, release `1795886754850000`, build version `4670f3e1f35aff24fc99ebff`, 17:25:47Z to 17:25:55Z |
| Verified | To 17:27:48Z: the three origins on R190; `/health` R190 `c58042f6` on read, command and chat; 401 without a token; test-account `GET /api/collection` 200 with 43 items; no ERROR, 5xx or 42501. Status counts 43 Long Overdue and 0 Overdue before and after (every DEV borrower has a charge at least 7 days old, so DEV could not show a reclassification); the view owner and access list are identical |

Rollback: `dev.activation.before-r190.tfvars` (image `832815ec…`, read `00108-w6b`, command `00125-gsc`, chat `00077-jtq`); Hosting `bf555537c1a2a5e0`; SQL forward-only, restore point the backup above.

## PROD promotion record (Forge, 28 November 2026 UTC)
Authority: the owner's "Go ahead and push to prod" of 28 November 2026. Scope: V156 (view only), the read, command and chat images and PWA Hosting. No authenticated PROD app read, financial write, notification, job run or Metabase write.

Freeze (pinned here) at 17:06Z: package `main` `c58042f6786d106a74838dd5883884d814969081` (PR #398, tree equal to the tested head `4db5fff8`); baseline R189 `fe931f48`. CI: run 46167222646 (success), database groups run 46164897122 reused by content, Terraform evidence reused from run 44874582128 (no infrastructure change). Private package under `promotion-packages/r190/` in the operator-private bucket.

| Step | Result |
| --- | --- |
| Before | 17:29:00Z to 17:31:11Z: project, instance `mw-credit-pg-20261017`, `loan_manager_prod`, five services and the Hosting site verified; Flyway 155; no-op plan; Hosting `94beb4c181a5df55` |
| Backup (first live step) | `prod-promotion-345d5f7736194a8f9f000dcff1e6905e` at V155, 17:31:32Z to 17:34:09Z, archive listing and test restore passed, 43 fingerprints match |
| SQL | Connect preflight 0 DEV sessions; dry check pending [156], 0 writes. Apply 17:35:02Z to 17:36:18Z, no owner window; V156 installed 17:35:42Z, 3.1 s, checksum 2121384727; validate passed; history 156 rows, 0 failed |
| Reclassification | `olap_borrowers_analytics` (business date 2026-11-29): before 8 Long Overdue, 9 Overdue, 17 total; after 7, 10, 17; `olap_portfolio_summary` consistent. One borrower moved: one unpaid charge 2 days late, 13 days since the last cash payment (the 13 came from a manual query without the view's amount filter). View owner `postgres` and access list identical before and after. The borrower from the owner's report reads `Daily Collection Status` = Overdue through the Metabase reader at 17:46Z |
| Image | `mw-credit-app-prod/api@sha256:efe9a73637088d08c7fb30846cfeecc8846d18762018a90348ae48e57f47af4a` (Cloud Build `0e350069-77c1-4b85-84fe-cb17ffd82fe5`) |
| Cloud Run | Plan 0 add, 3 change, 0 destroy, image only; applied 17:41:20Z to 17:41:56Z; clean re-plan. Revisions read `mw-credit-app-read-prod-00075-mpk`, command `mw-credit-app-command-prod-00080-w9z`, chat `mw-credit-app-chat-prod-00059-p5s`; notify `00032-khj` and jobs `00032-9nr` unchanged |
| Hosting | The first `--apply` at 17:42:56Z was refused by the runner's live pre-check because the package lacked the build's `build.storageSource`; nothing was uploaded and Hosting stayed on R189. The field was added from the Cloud Build record, `--check` passed, and the second apply succeeded 17:43:32Z to 17:44:19Z: version `cdf131ee6e3ff384`, release `1795887852292000`, build version `609e2f39c7f3b0d6a74eb238`. For those minutes SQL and images were R190 and Hosting R189 |
| Verified, read-only | To 17:45:06Z: three origins on R190 with `sw.js` no-store; `/health` R190 `c58042f6` on read, command and chat; 401 without a token; no ERROR, 42501 or 409-and-above from the five services |

Rollback: `production.activation.before-r190.tfvars` (image `3eb240b5…`, read `00074-8wb`, command `00079-m69`, chat `00058-6bw`); Hosting `94beb4c181a5df55`; SQL forward-only, restore point the PROD backup above.

Disclosure by Forge: part of `production-public-config.input.json` was printed in the session, including the PROD Firebase web `apiKey`, which is public client configuration shipped in the bundle, not a secret. No secret was printed.

## Tag record (Dewey, 28 November 2026)
Annotated tag `R190` on `main` `c58042f6786d106a74838dd5883884d814969081`, created by the Release tag workflow, run [46172299450](https://github.com/welct0407/MW-Credit-App/actions/runs/46172299450) (dispatched 28 November 2026 17:46:52Z, success 17:47:14Z), which also published the GitHub Release.

## Closure records (Dewey)
- Component versions (`derive --release R190 --commit c58042f6`): changed in R190 are the PWA frontend, the read, command and chat services and the database schema (V156); unchanged: notify and jobs (R175), integration agent (R181, revision 47), Grafana dashboards (R180). Metabase reports derive as changed in R190 only because the comment in `project/scripts/metabase/CollectionMonitor.mjs` changed; the reports are unchanged in substance, no Metabase write was made and the stamp was not applied, so the PROD stamp stays at its earlier value. `render --write` and `render --check` pass (R190).
- Environment inventory: the R190 Hosting rows and Cloud Run rows for DEV and PROD (the R189 rows are now previous) and the V156 Flyway rows (head 156 in both); the generated component block is current.
- Released wording: the R190 clauses of the Solution design, the Read service page and the data dictionary page say Released; the Release tracker and Development changes carry the R190 row and R191 is Open (next unused R192).
- Dictionary (Forge, commit `846b490f`): `public.olap_borrowers_analytics` was reconciled from the read-only PROD capture at V156 of 28 November 2026 17:52Z (identity `codex-cloud-read`, IAP tunnel, no writes). One file replaced (`systems/postgresql/relations/public-olap-borrowers-analytics-2ac154a3.yaml`), 0 authored keys preserved or orphaned; the only definition change is the V156 condition `"Charge Date" <= (ctx.d - 7)` in `collection_long_overdue`; owner, access list and columns unchanged. Evidence: `project/outputs/dictionary-r190-20261128/` (three files, catalog metadata only, scanned for connection strings, passwords, keys, tokens and emails with 0 hits; no table rows or borrower data); the raw capture stays outside Git.
- Pruned at closure (the three newest Released are R190, R189 and R188): `Change Logs/CHANGE_NOTES_R187_DASHBOARD_PROFIT_KPIS_2026-11-27.md`, with its inbound links (release tracker, Development changes, environment inventory, Solution design) repointed to permalinks at `c58042f6`. No uncited evidence file was found (`check:docs` reports no warning). R190's entry in Development changes is its follow-up row.
