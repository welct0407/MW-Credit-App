# Change notes — Collection borrower detail charge tile opens from its left side, 3 December 2026

## Purpose
The owner reported on 3 December 2026: "When tapping the left side of charges in collection borrower details page, the charges don't open. Only tapping right side will only the charge. Engage the team to fix it and push all the way to prod". That covers DEV, then PROD (Hosting only) and the R201 closure.

Team: Archie (test plan), Byte (implementation), Chase (verification), Echo (UX check), Forge (DEV then PROD Hosting), Dewey (records).

## Changes
Status: Released to DEV and PROD on 3 December 2026 (package `main` `283cf277`, PR #421; tag `R201`); owner acceptance pending. Fix in commits `7cfceea` and `6902253`.

- Root cause (Byte), two parts. (1) `.collection-charge-row>.charge-late-line` spanned the whole tile above the overlay `button.charge-tile-action` (z-index 2, pointer-events auto) with its buttons right-aligned, so its blank left part swallowed taps: a strip about 230 px wide on iPhone and about 570 px on iPad, whenever the late-charge shortcut shows. (2) With a real-length loan name, the wrapped `.charge-loan-link` button covered the whole left column, so blank space beside the name opened the loan.
- `apps/pwa/src/live-style.css` (commits `7cfceea` and `6902253`): the late line is pointer-events none and its buttons and alert are auto, including disabled or saving buttons. The loan link is a grid box of at least 44 px whose block `.charge-loan-text` (flex centred) is the only loan hit area, not overhanging. A pressed state covers the tile (`:active`), and the row hover is scoped to `@media (hover:hover)` (no sticky grey on iPhone).
- `apps/pwa/src/CollectionRecords.tsx`: the loan name is wrapped in `span.charge-loan-text`; the accessible name, keyboard stop and focus are unchanged.
- `tests/e2e/collection-read.spec.ts`: the R201 tap-point test with a wrapping name, probing 2 px above and below the link.
- `tests/e2e/late-charge-independent.spec.ts`: late-line blank and gap taps; disabled and saving taps open nothing.
- Design decision (Archie): no design change; the blank gaps in the late line open the detail.
- Hosting only (confirmed by Forge: only `CollectionRecords.tsx`, `live-style.css`, two e2e specs and records changed since R200): no API, offline shape, SQL, image or Terraform change.
- Records (Dewey): [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md). The [Solution design](../project/Documents/Solution_Design.md) does not describe the charge tile tap behaviour, so it is unchanged.

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test` | Biome lint exit 0 (1 warning and 1 info, pre-existing and unrelated); typecheck ok; `npm test` 1515 pass | `7cfceea` |
| Byte | R201 tests on mobile-webkit, tablet-webkit-portrait, tablet-webkit-landscape, desktop-chromium and mobile-chromium; `list-return-independent`; `late-charge-independent` | R201 tests 10/10 on each; `list-return-independent` 174 pass, 16 skip; `late-charge-independent` 34 pass on mobile-webkit and desktop-chromium; the new tests fail on the old CSS | `7cfceea` |
| Byte | Lint, typecheck and the same R201 tests; `list-return-independent` | Lint and typecheck ok; `npm test` not rerun (no TS change); R201 tests 10/10 on the 5 projects; `list-return-independent` 172 pass, 2 fail, 16 skip (the 2 pass 6/6 alone; see Chase's re-check) | `6902253` |
| Archie | Test plan | No design change; the blank gaps in the late line open the detail | |
| Echo | Local UX check, CT-TAP-1 to 8 | Before the fix the dead strip reproduced; on `7cfceea` CT-TAP-1 to 5 pass, no must-fix; CT-TAP-6 (44 px target), CT-TAP-7 (wrapped-name overhang) and CT-TAP-8 (sticky hover) fixed in `6902253` | `7cfceea`, `6902253` |
| Chase | Review against Archie's plan (tap points with the shortcut on and off, negatives, keyboard order and Enter/Space, focus return, read-only, scoped selectors) | Plan passes; one defect (wrapped-name overhang), fixed in `6902253` | `7cfceea` |
| Chase | Re-check of `6902253` | Pass. Overhang fixed: on mobile-webkit, for short, 3-line and 4-line names, the points 2 px above and below the link hit the overlay, the name hits the loan and the text stays inside the link box; keyboard order, Enter/Space and focus return hold. The iPad landscape "board returns to the opened tile" failure is a pre-existing flake (1/3 on base `73c1f94` in the full file, 1/1 on `6902253`). The iPhone "row after the 2 s cap" timeout did not reproduce: 2 full-file runs, 68 pass, 8 skip, 0 fail | `6902253` |
| CI | Pull request #421 `Development checks` [run 47104149520](https://github.com/welct0407/MW-Credit-App/actions/runs/47104149520) | All green after one re-run of failed jobs. iPhone shard w1 failed once on the unrelated `back-consumers-independent.spec.ts:209` (offline loan draft restore); it passed 4/4 locally with its file 52/52, and the re-run passed. The merge tree equals head `2efd346b` | `2efd346b` |
| Forge | DEV Hosting deployment and read-only verification | Done; see the DEV deployment record below | `283cf277` |
| Forge | PROD Hosting promotion and read-only verification | Done; see the PROD promotion record below | `283cf277` |
| Dewey | `npm run check:docs`; `node scripts/promotion/component-versions.mjs render --check`; dictionary `validate` | 0 failures and 0 warnings; render --check ok (R201); dictionary `validate` ok | closure working tree on `283cf277` |

## DEV deployment record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Engage the team to fix it and push all the way to prod". Package: `main` `283cf277ecdcb69ba4ccc77af8270c199bcaf6fe` (merge of PR #421; tree `3d6cc17b…` equal to the CI-green head `2efd346b`, [`Development checks` run 47104149520](https://github.com/welct0407/MW-Credit-App/actions/runs/47104149520)); baseline R200 `d2cb3065`. Changed between the baseline and the package: `apps/pwa/src/CollectionRecords.tsx`, `apps/pwa/src/live-style.css`, two e2e specs and records only (no `services/`, `database/`, `infrastructure/` or image input).

| Step | Result |
| --- | --- |
| Hosting | `026530777eebf5af` (release `1796292834643000`, R200) to `0cfe51dc487106d9` (release `1796301628276000`), build R201 (`770486e54f6c279b5ba0459b`, entry `index-D6O5a7EM.js`), 12:40:21Z to 12:40:28Z, from the clean checkout at `283cf277` with `MW_RELEASE_NUMBER=R201` (web build 12:39:54Z to 12:40:04Z, settings file shredded); `--check` 17 files; the nine bundle settings equal the previous live bundle's (the Firebase web config equals the live one, DEV web app) |
| Verified | The three DEV origins serve R201 (index 200, the entry contains `283cf27`, `sw.js` no-store); services unchanged on R199 `9a2d2e51` (`/health` of read, command and chat) |
| Not done | A device or UI check |

Rollback: Hosting back to `026530777eebf5af`.

## PROD promotion record (Forge, 3 December 2026 UTC)
Authority: the owner, 3 December 2026: "Engage the team to fix it and push all the way to prod". Scope: PWA Hosting only; no service, SQL (schema V157), backup, notify, jobs or agent change; no authenticated PROD read other than the Flyway readback, no financial write, forced notification or job run.

Freeze (pinned here): package `main` `283cf277ecdcb69ba4ccc77af8270c199bcaf6fe` (merge of PR #421, head `2efd346b`, identical tree `3d6cc17b…`); baseline tag R200 `4c99b1f3` on `d2cb3065`. PROD window 12:42:43Z to 12:45:57Z; first live write 12:44:37Z. CI evidence per job (runner `--check` passed): `check` and the three e2e shards [run 47104149520](https://github.com/welct0407/MW-Credit-App/actions/runs/47104149520) (`2efd346b`, attempt 2: `e2e iPhone WebKit (shard w1 of 3)` failed once on the unrelated `back-consumers-independent.spec.ts:209` and passed on its one allowed re-run of failed jobs; every job successful in the latest attempt), `terraform` [run 46870380405](https://github.com/welct0407/MW-Credit-App/actions/runs/46870380405), all database jobs [Database migrations run 47074910509](https://github.com/welct0407/MW-Credit-App/actions/runs/47074910509) (input-equivalent). Package evidence under `promotion-packages/r201/` in the operator-private bucket (generic kind, scope `frontend-only`, package sha256 `d91922bc85fbad58798d2f8df9258a91aecc24814e1992a5b63ce806613c56d2`).

| Step | Result |
| --- | --- |
| Before | Targets matched the Environment inventory (project `clever-oasis-508610-n7`, Hosting site `mw-credit-prod-737787224638`, instance `mw-credit-pg-20261017`, `loan_manager_prod`). Flyway read as `codex-cloud-read` through the IAP tunnel (a difference from R200, which read it directly): `Invoke-CloudFlyway.py verify --target prod` 12:42:43Z to 12:43:31Z (validation successful, schema 157, no pending, 0 writes) and a read-only history readback at 12:43:44Z: 157, 157 rows, all successful. Hosting `1a1ae0a86d447aff` (release `1796292917443000`, R200); services pinned unchanged: read `00081-5wx`, command `00086-jtl`, chat `00065-jhl` (`5ec1ef80…`), notify `00034-vnr`, jobs `00034-cvs` (`464b0700…`) |
| Hosting | `live-prod` build from a clean clone at `283cf277` with the pinned public config (equal to the live one) and `releaseNumber` R201 (12:41:24Z to 12:41:28Z); runner `--check` passed; `--apply` 12:44:37Z to 12:45:16Z with the approval reference `Owner, 3 December 2026: "Engage the team to fix it and push all the way to prod" (R201 charge tile left tap: Hosting only)`: version `1a1ae0a86d447aff` to `7a1c57b8935976af` (release `1796301911159000`), build version `aca7134d0c10f8a28f42f289`, 18 files; the receipt is kept in the operator-private bucket |
| Verified, read-only | The three PROD origins serve R201 (index 200, entry `index-BLN5mcLD.js` contains `283cf27`, `sw.js` no-store). `/health` R199 `9a2d2e51` on read, command and chat (unchanged, as expected); 401 without a token on read and command; the five revisions unchanged at 100% traffic. 12:44:37Z to 12:45:57Z: 0 ERROR or worse, 0 5xx, 0 `42501` |
| Tag | The Release tag workflow, [run 47108879166](https://github.com/welct0407/MW-Credit-App/actions/runs/47108879166) (dispatched through the API at 12:46:12Z, a difference from R200; success), created annotated tag `R201` (object `ef930ae17fb731b2402d0c6cb420a8b1ffe89118`) on `283cf277ecdcb69ba4ccc77af8270c199bcaf6fe` and published the GitHub Release |
| Not verified | A device or UI check of the charge tile tap |

Rollback: Hosting back to `1a1ae0a86d447aff` (no service, SQL or configuration step).

## Not run
- A device check on real iPhone hardware, and on an iOS version older than 17.4 (the CSS now avoids `align-content` on a block).
- A device or UI check of the charge tile tap in DEV and PROD.
- An authenticated PROD read, forced notification, job run or PROD financial write: none, not authorized.

## Recovery
Git baseline R200 `d2cb306` (tag `R200`); revert the R201 commit and redeploy Hosting to the previous version recorded in the Environment inventory. No SQL, image or configuration change.

## Open questions
- Owner acceptance of R195 to R201 in PROD, written into the next closure or product pull request.
- The first PROD use of the charge tile tap: no device check on real iPhone hardware, none on iOS older than 17.4.

## Remaining work
The first PROD use. Known pre-existing flake, not caused by R201: the iPad landscape "board returns to the opened tile" test in `list-return-independent` (failed 1/3 on base `73c1f94`). Carried over from R200, still open: the three forecast changes not attempted and the draft per-loan lookups; step 2 (a dedicated-core database) and step 3 (a server-side prepared copy); the reconciliation mismatch cause; nice-to-have R200-UX-01 (noted only).

## Applied (Dewey, 3 December 2026)
Applied and verified in DEV (Hosting 12:40:21Z to 12:40:28Z) and PROD (Hosting 12:44:37Z to 12:45:16Z): PWA Hosting only. The read, command and chat services stay on R199, notify and jobs on R196; schema head 157 unchanged (no SQL, no backup). No Terraform source, IAM, secret, dependency, agent, Grafana or Metabase change; no PROD financial write, forced notification or job run, and no authenticated PROD read beyond the read-only Flyway history readback. Differences from R200: Flyway was read through the IAP tunnel, and the tag workflow was dispatched through the API.

## Tag record (Dewey, 3 December 2026)
Annotated tag `R201` on `main` `283cf277ecdcb69ba4ccc77af8270c199bcaf6fe`, created by the Release tag workflow, [run 47108879166](https://github.com/welct0407/MW-Credit-App/actions/runs/47108879166) (success; object `ef930ae1…`, see the PROD promotion record).

## Closure records (Dewey)
- Component versions: changed in R201 is the PWA frontend only; unchanged: read, command and chat (R199), database schema (R198, V157), notify and jobs (R196), integration agent (R192), Grafana dashboards (R180), Metabase reports (R190). `render --write` and `render --check` pass (R201).
- Environment inventory: the R201 DEV and PROD Hosting rows (the R200 rows are now previous) and the Updated line; the Cloud Run and Flyway rows are unchanged.
- Dictionary: no change (no API, schema or access change); `validate` passes.
- Released wording: the Release tracker carries the R201 row, R202 is Open and the next unused number is R203; Development changes carries the R201 follow-up row and the R202 row.
- Pruned at closure (the three newest Released are R201, R200 and R199): `Change Logs/CHANGE_NOTES_R198_SYNC_JOURNAL_INDEXES_2026-12-02.md`, with its inbound links (the Release tracker R198 row and the Environment inventory Updated line, DEV and PROD Cloud Run rows and Flyway rows) repointed to permalinks at `283cf277`, and the R198 follow-up row removed from Development changes. It cited `project/outputs/dictionary-r198-20261202`, which the dictionary records still cite, so no evidence directory was removed.
