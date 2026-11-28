# Change notes — R191 Daily cash withdrawal prefills the maximum, 28 November 2026

## Purpose
Owner request of 28 November 2026 (Asia/Bangkok, verbatim): "In the cash position - daily withdrawal page, prefill the numbers to the maximum available amount, floor to nearest hundred." Then: "Engage the team to work on it and push to prod." On the Daily cash withdrawal page each source account's Withdraw amount starts at its maximum withdrawable amount rounded down to a whole hundred baht. Status: Released to DEV and PROD on 28 November 2026 (PWA Hosting only; PR #400, package `f4d97ba6`; tag `R191`); owner acceptance pending.

Production instruction: the owner, 28 November 2026: "Engage the team to work on it and push to prod." Under the [Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion) it covers the pull request and its merge, the DEV deploy and then the PROD promotion, the tag and the closure pull request, the same coverage as R188's "Push all the way to prod". It does not cover financial writes, forced notifications or unrelated changes. Deploy set: PWA Hosting only (`frontend-only`); the services stay on R190; no SQL, no backup.

Team: Archie (design), Byte (implementation), Echo (UX review), Chase (review and tests), Dewey (records), Forge (deployment).

## Changes
Baseline `777d669` (`main`, R190 closed); package `main` `f4d97ba605e4ec4a9a1f776bb20765577581fdec` (PR #400, head `d97a0621`, equal tree). Scope (design by Archie, final):
- `apps/pwa/src/DailyCashWithdrawal.tsx` (Archie's final design, Byte):
  - D1: each source account's Withdraw amount prefills to floor(maximum withdrawable / 100) x 100; empty when the maximum is 0 or unknown.
  - D2: derived, not an effect. A line the person touched (including cleared to empty) keeps its value; untouched lines follow a reloaded basis and a destination change (the old destination prefills as a source).
  - D3: "Withdraw all" still sets the exact maximum; the confirm step, API and SQL are unchanged.
  - D4: while the basis reloads, the prefill follows the basis shown; submit is already blocked until the basis matches.
  - DCW-PF-UX-3 (Echo): one quiet hint line, "Prefilled with the maximum, rounded down to ฿100" (Thai "กรอกยอดถอนสูงสุดให้แล้ว (ปัดลงเป็นหลักร้อย)"). Echo UX-1 and UX-2 are covered by D2; UX-5 kept as is.
- Tests (Byte): DCW-PF-1 to 6 in `tests/e2e/daily-cash-withdrawal-independent.spec.ts`.
- No API, SQL, service or infrastructure change; the server checks (P5B08, P5B10) and the idempotent `cash-withdrawal.create` request are unchanged.
- Records (Dewey): the R191 sentence in the Daily Cash withdrawal paragraph of the [Solution design](../project/Documents/Solution_Design.md). Checked and unchanged: Release tracker (R191 is already Open), Development changes (the R191 follow-up row comes at closure), Environment inventory (pins only at promotion), Database README, Data dictionary (UI-only, no dictionary rebuild), Data model.

## Checks
Tree: `777d669` plus the uncommitted batch (commit SHAs not yet assigned).

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint` | Exit 0 (1 warning and 1 info in two test files outside the batch) | batch tree |
| Byte | `npm run typecheck` | Exit 0 | batch tree |
| Byte | `npm test` | 1449 pass, 0 fail, 1 skipped | batch tree |
| Byte | `npx playwright test tests/e2e/daily-cash-withdrawal-independent.spec.ts --project=mobile-chromium` | 5 passed. Deviation: the fresh-page-at-11:00 case and DCW-PF-6 sit in a new "R191 a fresh page..." test because the R123 test is clock-fixed | batch tree |
| Chase | Adversarial review (satang, max under 100, null max, destination switch, stale basis, offline, submitted lines) | Pass, no defects. Low notes: the hint stays while any line is prefilled (by design); one-tap confirm withdraws all maxima (the owner's request; the review step shows the amounts); `Object.hasOwn` needs Safari 15.4 or later | batch tree |
| Echo | Visual pass, WebKit iPhone 17 Pro Max profile, English and Thai, opened and after-clearing states | OK; no layout, desktop, iPad or confirm change. DCW-PF-UX-6 deferred (below) | batch tree |
| CI | Pull request #400 `Development checks`, [run 46184580412](https://github.com/welct0407/MW-Credit-App/actions/runs/46184580412) (the one broad run on the head `d97a0621`, merged as `f4d97ba6` with an equal tree) | Success, all 17 jobs; this covered the WebKit shards that Chase could not run locally | `d97a0621` |
| Dewey | `npm run check:docs`; `component-versions.mjs render --check` | 0 failures and 0 warnings; ok (R191) | closure commit |

## Not run
- The spec on `mobile-webkit` locally: Chase's container lacks the WebKit system libraries (launch failures, not product failures); left to CI's iPhone and iPad WebKit shards (run 46184580412 green).
- A real iPhone and the iPhone Home Screen app; iPad, desktop and VoiceOver.
- No authenticated PROD read, financial write or notification.
- Database and service groups: no SQL or service input changed.

## Recovery
Git baseline `777d669` (R190 closed; tag `R190` `c58042f6`). A frontend-only revert restores the empty Withdraw amounts. No SQL, no backup.

## Open questions
- DCW-PF-UX-6 (Echo, could, pre-existing): a satang balance shows the "Max ... keeps later balances" note when nothing limits it; deferred to a later release.
- Owner acceptance of R191 in PROD, written into the next release's closure or product pull request.

## Remaining work
Owner acceptance of R191 (the first real use of the prefilled page in PROD; no authenticated PROD read was made). Deferred: DCW-PF-UX-6. Known: the spec on WebKit ran only in CI and in Echo's pass, not in Chase's container; no real iPhone, iPad, desktop or VoiceOver check.

## DEV deployment record (Forge, 28 November 2026 UTC)
Authority: the owner's "Engage the team to work on it and push to prod" of 28 November 2026 (DEV first). Package: `main` `f4d97ba605e4ec4a9a1f776bb20765577581fdec` (PR #400); its tree equals the tested head `d97a0621`; Development checks run 46184580412 passed all 17 jobs. Hosting only (`frontend-only`: the diff since R190 `c58042f6` touches only `apps/pwa`, `tests` and Markdown records); the services stay on R190 `c58042f6`. No SQL.

| Step | Result |
| --- | --- |
| Build and deploy | Web build with `MW_RELEASE_NUMBER=R191` 20:22:45Z to 20:22:57Z (env file shredded); `--check` 17 files; deployed 20:23:09Z to 20:23:18Z: Hosting `5b9df48f9680bd42`, release `1795897398067000`, build version `26fecea0a33a6a7510124e8c` |
| Verified | The three origins serve R191 (index and entry 200, the entry contains `f4d97ba`, `sw.js` no-store). WebKit check at iPhone 17 Pro Max with the test account, 20:26:41Z to 20:26:59Z; the write-guard probe was blocked and no write reached DEV. On Daily cash withdrawal the Dad SCB balance of ฿26,700 prefilled 26700 and the Dad TTB balance of ฿19 stayed empty (under ฿100). The hint "กรอกยอดถอนสูงสุดให้แล้ว (ปัดลงเป็นหลักร้อย)" showed with the total "1 รายการโอน · รวม ฿26,700". Confirm was enabled and not pressed. DEV request logs from 20:23Z to 20:28Z show only GETs, apart from the scheduled per-minute notify POSTs |

Smoke incident: switching the language to English during the DEV check queued three POST `/api/operations` requests; all three were blocked by the write guard, so nothing reached DEV.

Rollback: Hosting back to `9b1f0cf6991f0bb6`.

## PROD promotion record (Forge, 28 November 2026 UTC)
Authority: the owner, 28 November 2026: "Engage the team to work on it and push to prod". Scope: PWA Hosting only; no service image, SQL, backup, authenticated PROD app read, financial write or notification.

Freeze (pinned here) at 20:27:39Z: package `main` `f4d97ba605e4ec4a9a1f776bb20765577581fdec` (PR #400, tree equal to the tested head `d97a0621`); baseline tag R190 `c58042f6`. The runner used CI run 46184580412, reused Terraform evidence from run 44874582128 and database evidence from run 46164897122 (no database input changed). Package manifest (outside Git): `/root/.mw-private/MW-Credit-App/promotion/r191/promotion-package.json`, sha256 `2b30df5a12da03cc8b239172986b1f3c0b3c52d3c3b8088fcdb4306091b548a3`, with a copy and the receipt in the operator-private bucket.

| Step | Result |
| --- | --- |
| Before | Project, instance `mw-credit-pg-20261017` (RUNNABLE), `loan_manager_prod`, five services and the Hosting site checked; Hosting `cdf131ee6e3ff384`. Flyway read-back, read-only as `codex-cloud-read`: validate passed, V156, 156 history rows, 0 failed, 0 pending (20:29:12Z) |
| Hosting | Runner `--check` 18 files; `--apply` 20:30:16Z to 20:30:52Z: version `e41d285d0e605b35`, release `1795897846106000`, build version `aeb1b245ecd6a573266c8050` |
| Verified, read-only | 20:31:00Z to 20:31:26Z: the three origins serve R191 with `f4d97ba` (index and entry 200), `sw.js` no-store. `/health` on read, command and chat still reports R190 `c58042f6`. Requests without a token get 401. No ERROR, 42501 or response of 409 or higher from the five services since 20:27:39Z. Revisions unchanged: read `00075-mpk`, command `00080-w9z`, chat `00059-p5s`, notify `00032-khj`, jobs `00032-9nr` |

Rollback: Hosting back to `cdf131ee6e3ff384` (release `1795887852292000`). The services were not changed.

## Tag record (Dewey, 28 November 2026)
Annotated tag `R191` (object `5acf96c5115b03d52e4676943fbef0d3158ce4b8`) on `main` `f4d97ba605e4ec4a9a1f776bb20765577581fdec`, created by the Release tag workflow, run [46186984967](https://github.com/welct0407/MW-Credit-App/actions/runs/46186984967) (dispatched 28 November 2026 20:33:03Z; tag created 20:33:20Z), which also publishes the GitHub Release R191. The tag exists on origin.

## Closure records (Dewey)
- Component versions (`derive --release R191 --commit f4d97ba6`): changed in R191 is the PWA frontend only; unchanged: read, command and chat services (R190), notify and jobs (R175), database schema (R190, V156), integration agent (R181), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R191).
- Environment inventory: the R191 Hosting rows for DEV and PROD (the R190 Hosting rows are now previous); the Cloud Run and Flyway rows are unchanged (services on R190, no SQL).
- Released wording: the R191 sentence of the Solution design says Released; the Release tracker carries the R191 row and R192 is Open (next unused R193); Development changes carries the R191 follow-up row.
- Pruned at closure (the three newest Released are R191, R190 and R189; Open R192 has no note): `Change Logs/CHANGE_NOTES_R188_BOTTOM_TABS_PAYMENTS_MENU_2026-11-27.md`, with its inbound links (release tracker, Development changes, environment inventory) repointed to permalinks at `f4d97ba6`. No uncited evidence file was found (`check:docs` reports no warning).
- Drift (`component-versions.mjs drift --env all --observed`, Forge, with the R191 tag on `f4d97ba6` present, 28 November 2026): exit 0, drift 0, unverified 3: the PROD agent (R181), the Grafana dashboards (R180) and the Metabase reports (R190), none of which R191 touches. Matched in DEV and PROD: PWA R191 `f4d97ba6`; read, command and chat R190 `c58042f6`; notify and jobs R175 `5c5002f0`; schema V156.
