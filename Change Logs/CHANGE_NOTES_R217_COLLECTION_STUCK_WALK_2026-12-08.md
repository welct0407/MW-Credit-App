# Change notes — R217 collection stuck after a torn walk, 8 December 2026

## Purpose
The owner's PROD troubleshooting file of 8 December 2026, 12:14 Bangkok, showed the header "Collection not updated" continuously on the owner's iPhone (R216 build) while every other domain was fine: the collection domain failed each cycle at the apply stage with a stored partial walk, after the source data changed during a multi-chunk walk. R217 stops a locally unapplicable walk chunk from being retried forever.

Authority: owner instruction of 8 December 2026 (Asia/Bangkok), "fix it and push to prod / engage the team to work on it", scoped PROD approval for this fix (expected PWA Hosting only, DEV first, then PROD).

## Changes
- `apps/pwa/src/offline-dataset.ts`: when a chunk after the first cannot be applied onto the saved partial, the partial is forgotten and the domain's walk restarts once from the start. The restart is quiet: one `dataset-retry` event, counted as a failure in diagnostics, and it does not use the R163 quiet retry; a second failure shows in the header with back-off. A first-chunk failure never restarts, and a Full sync stays forced across the restart. A phone already stuck heals on its first check after the deploy.
- Same file, second defect: a partial patched in memory is never saved or resumed after a failure, so the walk resumes from the durable cursor and no row is duplicated; the flag is cleared after a successful commit.
- `tests/unit/offline-dataset-coordinator.test.mjs`: cases A to D.
- Root cause: `borrowerUpcomingEvents` appends at `[key,'previews',<index>,'items']`; the index comes from the current chunk but `previews` came from an earlier chunk, so after source changes the append throws "Invalid dataset patch" (code `client`, stage `apply`) and every retry resumed the same cursor. Only collection has index paths.
- `apps/pwa/src/ReviewWorkspace.tsx` (Byte, `94982a64`): fixes a real R215 race, independent of R217, found when PR #456's first `Development checks` run failed on the iPad landscape WebKit shard l3 in `tests/e2e/review-independent.spec.ts:213`. The Review list and item reads paint the saved IndexedDB copy (`readCachedJson` `onCached`) while the network answer has not settled; a 503 never settles it and a local answer does not bump the revision, so after an item was answered a late saved copy could put back the old count ("Review, 5 to do") or the open detail. Now the saved list copy paints only while no list is shown, and the saved item copy only while that item's detail is not shown.
- No server, SQL, infrastructure or visible text change; scope is PWA Hosting only. Echo: not applicable.
- Records: this note, `project/Documents/Development_Changes.md`, `project/Documents/Release_Tracker.md`, the offline sync paragraph in `project/Documents/Solution_Design.md`.

## Checks
| Command | Result |
| --- | --- |
| biome lint | Pass (exit 0), `580fb49e` |
| typecheck | Pass (exit 0), `580fb49e` |
| coordinator unit test | Pass, 79/79 (adds cases A to D), `580fb49e` |
| other offline unit files | Pass, 196/196, `580fb49e` |
| `npm test` | 1574 of 1575 pass, `580fb49e`; the one not counted is `tests/unit/chat-schema-digest.test.mjs:47`, a pre-existing skip unless `MW_CHAT_DIGEST_PORT` is set, unrelated to R217 |
| `vite build --mode synthetic` | Pass (exit 0), `580fb49e` |
| Chase adversarial review of `13226720..580fb49e` against Archie's design | Pass, no defects: the R195 `cut` is still computed before any await; non-poisoned failures are unchanged (R163, R195, `changedRetries`, R064, media, `failedDomains`); the restart is bounded because `walkRestarts` is cleared only in `succeeded()`; `forceWalk` survives a restart |
| Chase extra scenarios (scratch copy of the harness, `node --test`) | Pass, 8/8, `580fb49e`. S1: after case B an explicit tap walks once and fails visibly with no silent restart, and a later success clears all state. S2: a Full sync stays forced through the restart and commits. S3: offline at the poisoned chunk makes no requests and no failure; back online it restarts and commits. S4: hidden makes no requests (code reading only) |
| Review race repro on `86125ba2`, before the fix: `npx playwright test tests/e2e/review-independent.spec.ts:213 --project=desktop-chromium --project=mobile-chromium --repeat-each=8 --retries=0` | Fail, 6 of 16 runs |
| Same command after the fix | Pass, 16 of 16, `94982a64` |
| biome lint, typecheck, Review unit tests, whole `review-independent.spec` on Chromium | Pass: exit 0, exit 0, 24/24, 10 passed and 2 skipped, `94982a64` |
| PR `Development checks`, first run 47996542582 on `86125ba2` | Fail on the iPad landscape WebKit shard l3 only (`review-independent.spec.ts:213`, the R215 Review race above); everything else passed |
| PR x

## Not run
The wide browser suite is left to the pull request's `Development checks` run (lean check routine). Echo's visual check is not applicable. WebKit for the Review fix was left to PR CI, because the browser is not installed in the build session; the green attempt 2 covers it. A signed-in Collection and Review page load in DEV and PROD, and the owner's device recovering from the stuck state, were not verified. No server, SQL or Terraform check, because none changed. Not verified: a fresh poisoning after a success getting its one restart again; this rests on reading `succeeded()`, not on a test.

## Recovery
Redeploy the previous (R216) PWA Hosting version recorded in the PROD Hosting entry of the [Environment Inventory](../project/Documents/Environment_Inventory.md), or revert the R217 code commit; nothing else changed, so no database or service recovery is needed.

## Open questions
None.

## Remaining work
- Owner acceptance of R217, including the owner's device recovering from the stuck "Collection not updated" state on its first check after the update.
- A fresh poisoning after a success getting its one restart again is covered only by code reading.

## DEV deployment record (Forge, 8 December 2026 UTC)
PWA Hosting only, package PR #456 head `6b495f443d027f92759e7f57cd1d37c4b6244ac1` built in a clean clone (`build:live-dev`, label R217). Site `mw-credit-app-dev-737787224638`: R216 version `db7c51cda74f732d` to R217 version `75e7297239d3e92b` (release `1796711413418000`, public version `391d7baeb9db621b92494648`), 06:30:05Z to 06:30:14Z. `.env.live-dev` written from Secret Manager, every setting matched to the live R216 bundle, shredded before the apply. Verified: dev-lm, web.app and firebaseapp.com serve R217 with commit `6b495f4`, `sw.js` no-store; read, command and chat `/health` 200; unauthenticated `/api/session` and `/api/chat/models` 401. No Cloud Run, SQL, agent or Terraform change. Not verified: a signed-in Collection and Review page load. Rollback: Hosting `db7c51cda74f732d` (FINALIZED).

## PROD promotion record (Forge, 8 December 2026 UTC)
Owner authority: "fix it and push to prod" (8 December 2026), relayed by the orchestrator; PWA Hosting only. Freeze: 2026-12-08 06:31:53Z (promotion start; package pinned at `main` `012b608cb4faf23a145635584d2150fb0b564d2d`, merge of PR #456, head `6b495f44`, identical tree); next unused number R218. Baseline R216 `78896bb0`. Targets verified: project `clever-oasis-508610-n7`, site `mw-credit-prod-737787224638`, database `loan_manager_prod` (read only). No payment, notification or job was executed or forced.
- SQL: none. Read-only Flyway `verify --target prod` (codex-cloud-read) 06:31:53Z to 06:33:00Z: schema 165, 165 history rows (baseline plus 164 successful), validate passed, 0 pending, 0 writes.
- Build: live-prod candidate from a clean clone at `012b608c`, `MW_RELEASE_NUMBER=R217`, the R216 PROD public configuration (every value matched to the live R216 bundle); 19 files, entry `/assets/index-6NvcRN1D.js`.
- Runner: generic kind, frontend-only; `--check` passed; `--apply` 06:34:58Z to 06:35:36Z as `mw-credit-unattended-admin`. Hosting `d26600f28035f934` (release `1796663771959000`) to `20512925a69e582f` (release `1796711729690000`, public version `1a015a8ea7d22763db45f25a`). Package sha256 `108630f5…1017`, receipt `R217-prod-receipt.json` (sha256 `72838296…1206`). CI cited: `Development checks` 47998925025 (head `6b495f44`, attempt 2) for check and e2e shards 1 to 3 by stage evidence; terraform 47200544373 and `Database migrations` 47864807916 (head `ace6a309`) as input-equivalent; no manual dispatch.
- Verification (read-only): lm.mw-credit.com, the web.app and firebaseapp.com hosts serve R217 with commit `012b608`, `sw.js` no-store; read, command and chat `/health` 200 on R216 `78896bb0` (revisions `00090-mdn`, `00096-7q6`, `00074-hsv`; notify `00035-4kk` and jobs `00035-6m7` unchanged); unauthenticated `/api/session` and `/api/chat/models` 401; no PROD Cloud Run ERROR or 5xx and no `loan_manager_prod` ERROR from 06:30Z to 06:36Z. Not verified: a signed-in Collection and Review load, and the owner's device recovering from the stuck "Collection not updated" state.
- No Cloud Run, SQL, agent or Terraform change; PROD schema stays 165.
- Rollback: Hosting `d26600f28035f934` (FINALIZED).
- Evidence: `promotion-packages/r217/` and `promotion-receipts/R217-prod-receipt.json` in the operator private bucket; private material outside Git.

## Tag record (Dewey, 8 December 2026)
Annotated tag `R217` on `main` `012b608cb4faf23a145635584d2150fb0b564d2d` (merge of PR #456), tag object `da32916a8ab96614eeb906f9a6960b8513f34b11`, tagged 06:38:01Z by the Release tag workflow, [run 48003777205](https://github.com/welct0407/MW-Credit-App/actions/runs/48003777205) (dispatched 06:37:38Z); GitHub Release published 06:38:06Z.

## Closure records
- Component versions (`derive --release R217 --commit 012b608c`): PWA frontend R217 (changed); read, command, chat and schema (V165) R216; notify and jobs R202; integration agent R214 (revision 51); Grafana dashboards R204; Metabase reports R216. `render --write` and `render --check` ok.
- Environment inventory: the R217 Hosting rows (DEV and PROD), its header line and the component block.
- Released wording: the Release tracker carries the R217 row, R218 is Open and the next unused number is R219; Development changes carries the R217 follow-up row and the R218 row.
- Pruned at closure (the three newest Released are R217, R216 and R215): `integration-agent/Change Logs/CHANGE_NOTES_R214_RECEIPT_ROLLBACK_NOT_SENT_2026-12-06.md`, with its inbound links (the Release tracker R214 row, the Environment inventory rows, the Development changes R214 follow-up row) repointed to permalinks at `012b608c`; the R214 follow-up row of Development changes is removed and its open item (owner acceptance of R214) is carried in the R217 follow-up row.
