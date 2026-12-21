# Change notes — R229 CI stability, 20 December 2026

## Purpose
Make the pull request's `Development checks` run stable. Owner authority: "Start CI fixes now" (20 December 2026). Batch state: Released to DEV and PROD on 21 December 2026 (PR #485). Byte edited the test files and wrote the findings below; Dewey wrote the `ci.yml` section. The batch holds:
- the CI setup retries (the Playwright dependencies step has its own limit, fails fast and retries once);
- the flaky-test fixes: list-return (an app fix plus test settling), the back-consumers harness `flushSync`, font-free receipt images, offline-delta and saved-drafts-list;
- Android narrowed to the Chromium touch and CDP specs, by the owner's decision;
- `logicTier()` gating of layout-independent logic tests;
- outdated and duplicate tests removed or updated;
- `foundation` runs once;
- fake clocks in the slow `payment-command` tests;
- `phase5-borrower` split into four files.

## Changes
`.github/workflows/ci.yml`, the Playwright setup in the Chromium shards (`e2e`) and the WebKit device shards (`e2e-webkit`):
- Cause (PR #483, run 50655233763, e2e shard 2): the step `npx playwright install-deps chromium` (apt) took 13 min 56 s instead of the usual 3 min 16 s. The job's `timeout-minutes: 25` then left the tests about 11 minutes, and the job was cut off while its tests were still passing.
- How the two old install steps interacted: they were mutually exclusive. On a cache miss, `install --with-deps` downloaded the browser and ran install-deps; on a hit, that step was skipped (0 s in the log) and the second step, `install-deps`, ran alone. The browser cache holds only `~/.cache/ms-playwright`; the apt packages and fonts live outside it on a fresh runner, so install-deps ran on every job either way. The slow step was therefore the apt install, whichever branch ran it.
- Change: the two steps become
  - `Playwright <browser> download`, only on a cache miss: `npx playwright install <browser>` (no `--with-deps`);
  - `Playwright <browser> system dependencies`, always: it writes an apt config (`Acquire::Retries 3`, http and https timeouts of 20 s) so a stalled connection fails fast, runs `npx playwright install-deps <browser>` under `timeout 300` (5 minutes), and on a failure or timeout stops any leftover `apt-get` and `dpkg`, runs `dpkg --configure -a` and retries once. The step has its own `timeout-minutes: 12`, so its worst case is about 10 minutes and it shows separately from the tests.
  - Net effect on a normal run: the same packages are installed once, as before; the browser download still happens only on a miss.
- Job limits: `e2e` 25 to 35 minutes and `e2e-webkit` 30 to 40 minutes. The extra 10 minutes is the setup ceiling, so the test budget is unchanged; a slow mirror can no longer eat it.
- Unchanged: the cache keys (`playwright-chromium-...` and `playwright-webkit-...`), the evidence names and `--check` names, the job names (`e2e (shard N of 3)` and `e2e <device> WebKit (shard ...)`, which `validateR074Ci` in `scripts/promotion/deploy-business-hosting.mjs` matches), the artifact names, the job count and the run count. The R074 receipt check looks at job names and step conclusions only; the step names changed, and a retry inside one step leaves its conclusion `success`.
- Considered and not taken: caching apt `.deb` files (install-deps runs `apt-get update` and `install` as root and the package set follows the runner image, so a cache needs its own invalidation and was judged riskier than a retry); the Playwright container image (it changes the runner's fonts, and the Thai label and Apple-metrics fit checks depend on them, so it needs its own evidence run).
- `docs/Development.md` mentions the separate step.

Whole-workflow review (owner: "CI should be comprehensive yet with good performance"; Dewey, from the step timings of run 50655233763 attempt 1, the repository being public so `ubuntu-latest` has 4 vCPU):
- Shape: `changes` (about a minute, with the docs and binary-evidence checks) then `check`, `lint`, `terraform`, six-way `e2e` and nine-way `e2e-webkit` all in parallel, then `result`. The critical path is `changes` plus the slowest shard. Records-only, agent-only and reused-evidence runs already skip the heavy jobs, so there is nothing to gain from more gating.
- Setup is not the cost. Per e2e job: `setup-node` 5 to 7 s, `npm ci` 3 to 6 s, `vite build` 3 to 5 s, the cache restore 1 to 4 s, `install-deps` 10 to 40 s on a healthy mirror. About 35 to 60 s of a 5 to 17 minute job; building once and sharing an artifact would save about 5 s a job and cost a similar upload and download, so it is not worth doing. The one outlier is the 836 s apt step this change guards against.
- Tests are the cost, and they are unbalanced. Playwright splits by file group on test count: iPhone WebKit shards run 282, 255 and 211 tests in 710, 1014 and 467 s; iPad portrait 469, 856 and 415 s; iPad landscape 583, 546 and 313 s; Chromium about 685, 650 and 920 s. Total e2e runner time was about 125 minutes (151 with the cancelled shard); the longest shard sets the wall clock at about 17 minutes. An even split of the same work would end near 12 minutes, saving about 5 minutes of wall clock and no coverage.
- Proposals for the test side (Byte, with Chase's audit; not changed here because they touch `playwright.config.ts` or spec files): move the heavy spec files so each shard holds about the same time (the iPhone shard 2 and iPad portrait shard 2 are the long ones), or try `fullyParallel: true` where specs do not share state (it splits by test, not by file), then re-measure; a worker count above the default of two on four vCPU is a possible further saving but raises flake risk, so it should follow the stability work.
- Not changed in `ci.yml`: shard counts, the `vite build` per job, cache keys, evidence and job names, job count. The only edits are the dependencies step and the job time limits.

Intermittent tests (Byte). Each was reproduced under load with `--repeat-each 12 --workers 6 --retries 0` or heavier, unless noted, and fixed at its cause; no test was skipped, retried or loosened.
- `list-return-independent:303` (Collection board, iPad landscape; CI "2457 vs 2425"). Two causes. Test: the baseline was read while the borrower's payment lights were still loading; their reserved 91 px became 51 px, a 40 px shift. App (`apps/pwa/src/list-return.ts`): the Back restore ended at 0.5 s even when content above the row was still loading (`aria-busy`), and WebKit has no scroll anchoring, so the row then jumped 40 px. The restore now keeps the row in place while such content above it loads, up to the 2 s cap. The test waits for a settled page before its baseline (`steadyRow`). Unit test added in `tests/unit/list-return.test.mjs`; it fails on the old code. Loop: 5 of 12 failed before; 36 of 36 and 12 of 12 after; with only the test fix the exact CI error came back 3 times in 36.
- The same test's desktop branch (found in the verification run; desktop-chromium, "2372 vs 2412"): the panel baseline (`steadyTops`) had the same race; Chromium's scroll anchoring moved the panel by the 40 px. It now also waits for no loading content. 1 of 30 failed before; 90 of 90 after.
- `back-consumers-independent:320` (iPhone; CI "Test timeout of 30000ms exceeded"). Not reproduced locally (12x6 and 36x12 all passed), so the cause is inferred from the CI artifacts of run 50605995539, attempt 1, job 156151617333, artifact 17357674580: the error context names no Playwright call, test line or snapshot, so the test was stuck in a non-Playwright await; no `correction-receipt-390.png` was written; the retry trace shows 2.3 s between page ready and the first route, which is the sharp SVG text render (0.14 s locally); it was the first text render in that worker (font discovery). Fix: the receipt fixture draws a font-free image (rectangles, no SVG text), the JPEG is made once, and the upload hold no longer holds the recognition request and releases every held request. The same font-free image now replaces the SVG text in `payment-command`, `phase5-final-ui-independent` and `receipt-recognition-independent`. The first CI runs on the pull request are the real check.
- `offline-delta-independent:213` (iPad landscape; CI: "Verified receipt evidence" not visible). Cause in the test harness: `selectBackCase(null)` and the next `selectBackCase` in separate `page.evaluate` calls were batched by React under load, so the case never remounted and kept the previous payment and its offline state. `tests/e2e/fixtures/back-consumers-harness.tsx` now commits the empty state inside `flushSync` before `selectBackCase(null)` returns. This covers all 14 specs that use the harness; a non-null selection is unchanged. Loop: the old harness failed 4 of 90 (30 repeats on the three WebKit projects, 10 workers) at the same lines as CI; the new one passed 90 of 90 and 12 of 12.
- `offline-delta-independent:132` (found while running the affected specs; desktop-chromium 8 of 30). Cause in the test: the app joins a write to a collection check that is still queued (one request, run after the write), so the expected second collection check depended on timing. The test now makes the write once collection's first check is in flight; the assertions are unchanged. 0 of 60 failed on Chromium and 0 of 36 on WebKit after.
- `receipt-recognition-independent` on mobile-chromium failed 23 of 84 locally at 6 workers, and also on the unchanged spec; it passed 42 of 42 at the CI worker count (2). The cause is CPU load on the Pixel 7 profile, not the test. Android no longer runs this spec (below).
- Found in the local full run (below) and fixed:
  - `back-consumers-independent:24` (R219, iPhone): "window.selectBackCase is not a function" straight after `page.goto('/')`. Cause in the harness: App sets `window.selectBackCase` as it renders, and `createRoot().render` schedules that first render as a separate task, so the page's load event (where `goto` resolves) can come first. Probe: with the old harness `selectBackCase` was undefined at the load event in 40 of 40 runs on Chromium and WebKit; tests passed only because the render usually ran before the next `evaluate`. `tests/e2e/fixtures/back-consumers-harness.tsx` now renders the root inside `flushSync`, so the function exists at load: 40 of 40. This covers the 14 specs that use the harness; the existing `waitForFunction` guards stay.
  - `list-return-independent` LRP-BOR-1 (iPad landscape, "421 vs 373" and "469 vs 421"). Two test causes; the app behaves the same on `HEAD` (3 of 48 failures there too). First, the baseline was read while the borrower's Upcoming Charges, above the loans, was still loading; it then moved the row 47.5 px before the tap. The baseline now uses `steadyRow`. Second, `settleBack` (a fixed 650 ms) could end between a late height change above the row and the next frame, in which the restore corrects it before paint; two frames later the row was in place every time. `settleBack` now ends with two animation frames (21 tests use it). Loop: 4 of 12 and 6 of 48 failed before; 96 of 96 after; the whole spec 149 of 149 on every project.
  - `saved-drafts-list` "Cancel on the charge form…" (found in the harness rerun; 5 of 204 with the new harness, 0 of 168 with the old, so a timing shift exposed it). Cause in the test: a new charge disables its fields while it reads the business date, which starts once its draft is read, and the test typed before that read ended; text typed into the disabled field was lost (dump: Notes empty, date filled). The test now waits for the date to fill before typing. 216 of 216 after.
- Found and not fixed (pre-existing, load-sensitive; the same rate on a clean `HEAD` checkout):
  - At 6 workers on the three WebKit projects, 8 repeats: `upcoming-read:75` (swipe transition), `more-tab-independent:48`, `pay-forward-independent:79` and `:95` failed 27 of 96, and 27 of 96 on `HEAD`. They passed at the CI worker count (2). CI has not shown them; they need their own investigation.
  - In the full run at load 28 on 4 CPUs, 20 iPhone tests in `phase5-borrower-*`, `rebate-offset-independent` and `loan-form-defaults-independent` timed out in `chooseLanguage`, waiting for the sidebar language button to be stable after the 1440 px detour. `phase5-borrower-records-independent:145` (iPhone, 8 px bar clearance) and `phase5-borrower-expense-independent:154` (iPhone and iPad landscape, draft not saved within 5 s) failed once each. All of these passed on rerun at 2 workers (194 of 194 on iPhone, 48 of 48 on iPad landscape).
  - The full run's 31 failures are therefore: 2 fixed above, 20 `chooseLanguage` timeouts, 6 from the four tests above and 3 single failures, all passing at 2 workers.

Test-suite clean-up (Byte; owner rule: outdated tests removed or updated, CI comprehensive and fast, nothing removed or loosened to get green).
- Android (owner decision, 20 December 2026: not a supported device). `playwright.config.ts`: the mobile-chromium project's `testMatch` keeps six specs: `chat`, `header-activity-independent`, `header-back-independent`, `more-tab-independent`, `pay-forward-independent` and `phase5-final-ui-independent`. Inside them, the tests that do not need Chromium touch, CDP or a phone layout only Chromium reaches skip there with `android()` from `tests/e2e/fixtures/test.ts`. Still on mobile-chromium:
  - `chat` 183, 212, 242, 255, 473 and 923 (phone branches; touch and CDP swipes). This spec launches Chromium directly, so it has no WebKit run.
  - `phase5-final-ui-independent` 66, 192, 219, 235, 261, 318, 335 and 595 (phone branches), plus 139, 301, 430 and 444 (CDP touch).
  - `header-back-independent` 47 and 77 (CDP native touch).
  - `more-tab-independent` 206 and 269 (CDP safe-area insets).
  - `pay-forward-independent` 214 (gated on mobile-chromium).
  - All of `header-activity-independent`.
  Every test that no longer runs on mobile-chromium still runs on another project:
  - skipped tests in `chat` and `phase5-final-ui-independent`: desktop-chromium runs them, at the same widths where they set one;
  - skipped tests in `header-back-independent`, `more-tab-independent` and `pay-forward-independent`: desktop-chromium and the three WebKit projects run them;
  - `startup-back`, `startup-generations` and `startup-session` (Chromium-only launches with no phone branch): desktop-chromium runs every test.
- Layout-independent logic (orchestrator decision D): a new `logicTier()` in `tests/e2e/fixtures/test.ts` runs a test on desktop-chromium (pane layout) and mobile-webkit (stacked layout and sheet, WebKit) only. That covers both sheet and pane and both engines; only the iPad and Android duplicates go.
  - A test was gated only if it reads no viewport, project or layout, and touches none of these: the sheet versus pane split, Receive payment, swipes, scrolling, sticky bars, focus, `More` or the bars. Each was reviewed; `list-return` was excluded entirely. The bar-title test `phase5-borrower-independent` (now `-records` 86) was kept on every project.
  - Gated, by file (current line numbers). The reason for each is the same: the test asserts data, command, sync, draft or wording logic that is identical at every width.
    - `back-consumers-independent` 9, 12, 41, 50, 76, 90, 98, 102, 110, 119, 126, 133, 139, 144, 151, 155, 160, 164, 169, 173, 177, 181, 185, 189, 193, 197, 201, 205, 212, 226, 231, 244, 250, 284, 294, 301, 324, 328: harness-rendered offline, cache, queue and receipt logic.
    - `collection-read` 183, 199, 208, 281, 291: business-date retries, lights unavailable and proposal wording.
    - `dataset-replay-independent` 60, 71, 119, 135, 151, 175, 215, 375: replayed writes and filters.
    - `late-charge-independent` 71, 97, 171, 182, 195, 209, 219, 235, 251, 307, 347: late-charge commands, reconciliation and refusals; the scroll, sticky and Receive payment tests stay everywhere.
    - `loan-form-defaults-independent` 27, 51, 61: form defaults and refusal.
    - `offline-delta-independent` 39, 88, 101, 109, 120, 132, 154, 164, 172, 198, 216, 237, 247, 308, 329, 357, 370: sync protocol.
    - `pay-forward-independent` 65, 106, 118, 128, 173, 194, 206: allocation previews and payloads.
    - `payment-command` 84, 139, 214, 241, 251, 286: command, receipt and refresh logic.
    - `payment-phase4-independent` 50, 56: pending storage.
    - `phase5-borrower-*` (split, below): borrower 22, 47, 56, 70, 81, 107, 224, 229, 246, 248, 250, 252, 255; loan 13, 16, 70, 74, 81, 92, 98, 121; expense 18, 39, 48, 86, 112, 143, 145, 147, 150, 152, 159; records 33, 41, 48, 65. These are record views, payloads, durable pending and drafts.
    - `rebate-offset-independent` 55, 111, 116, 124, 132, 138, 152, 177, 184, 188, 192, 196, 200, 204, 211, 220, 235, 241, 245, 252, 261: rebate choice and wording; the 320 px and geometry tests stay everywhere.
    - `receiving-ux-independent` 50, 60, 78: review hints and plan refetch.
    - `reconcile-independent` 33, 43, 54, 61, 67, 88: reconciliation timing.
    - `receipt-recognition-independent`, whole file (the skip is in its `beforeAll`): recognition fills and payloads.
  - Kept on every project after review (orchestrator follow-up; first gated in this batch, then ungated, so they run as at `HEAD`), because they assert scroll, bounding boxes, sticky bars, `scrollWidth` or the sheet versus pane layout: `payment-command` 40 (G06), 162 (G07, both widths) and 102 (G07 removed upload, sheet); `unified-receiving-independent` 39 (U10); `payment-phase4-independent` 32 (P4-16); `receiving-ux-independent` 34 (UX1, three widths); `collection-read` 369 (R211); `phase5-borrower-loan-independent` 31 (F6; its header activity depends on the layout). The Default Loan sheet test (`-loan` 35) was never gated.
- Duplicates (C).
  - Removed `payment-command` "Native root left swipe opens nothing…" (accepted by the orchestrator): a duplicate, and there is no desktop drawer for it to guard. `phase5-final-ui-independent` 301 and `header-back-independent` 68 and 77 still cover the native root swipe.
  - Trimmed the desktop sidebar-order check from `phase5-final-ui-independent` F13 (old 182). `chat` 183 lost the same check and the sidebar clause of its title. `more-tab-independent` 226 and the `visibleRoutes` unit test in `tests/unit/review-pwa.test.mjs`, which covers every chat and reviewer combination, still cover the order. F13 then no longer had a phone branch, so it left Android.
  - `phase5-final-ui-independent` 392 has no sidebar-order check; its bottom-bar order pairs the icons, so it stays.
- Outdated (B).
  - `foundation` "AppSheet colors…" is now "Theme colours…", with the matching title in its `beforeEach`.
  - The `chat` R182 swipe title and comment no longer mention the drawer.
  - The drawer-era `toPass` retry in `full-sync-independent` became a direct step. The two drawer-era account reopen steps in `live-signout-blocked-independent` are gone. Both tests passed 96 of 96 at 12 repeats on desktop-chromium and the three WebKit projects, so the steps are deterministic.
- `foundation` (the synthetic preview shell, not the shipped app) runs once, on desktop-chromium. Its narrow layout stays covered by the tests that set 360 and 390 px themselves and by the 1440 to 360 px readability scan. The two capture-only tests run when `REVIEW_SCREENS` is set.
- Speed, with the same checks.
  - `payment-command` "One refresh icon…" and "R163 a transient 503…" install `page.clock`. Time still runs normally; only the announcement's 5 s clear and the rest of the 3 s quiet-retry hold are fast-forwarded. The negative waits stay in real time.
  - `tests/unit/inline-values-caps.test.mjs`: the byte-cap search sums per-row sizes instead of encoding every probe. It took 33 s because it rebuilt the rows for each value; now 0.2 s. The encoder is still checked on both sides of the boundary, and the size formula is checked against the encoder.
  - `more-tab-independent` reuses its Vite cache directory (it was a new directory each run).
- Shard balance: `phase5-borrower-independent.spec.ts` (100 tests) is now four files: borrower, `-loan`, `-expense` and `-records`. Their helpers and dev server moved to `tests/e2e/fixtures/phase5-borrower.ts`. Test titles and assertions are unchanged (the title lists are identical and the moved lines match one for one); each file has its own port range.
- Not done:
  - fake timers in `refresh-hold-independent` 20, 51 and 89 (they assert real elapsed windows of 9 to 12.5 s, so a clock needs a rewrite of those checks);
  - fake timers for the slow unit retry tests (`offline-dataset-receipts` "503, another 422…" 12 s, the R163 and R195 retries 3 to 9 s), which poll real timers through a shared harness;
  - splitting `payment-command` and `list-return` (to be measured on the pull request's run first).

## Checks
| Command | Result |
| --- | --- |
| YAML parse of `.github/workflows/ci.yml` (Python `yaml`) | Pass; job limits read back 35 and 40 minutes |
| `bash -n` of the new dependencies step | Pass |
| `npm run check:docs` | See the final result in the pull request |
| Each fix above, looped with `npx playwright test <spec>:<line> --repeat-each 12 or more --workers 6 --retries 0` on its projects, before and after | Results as given in each item |
| `npx playwright test` (all five projects, `PLAYWRIGHT_WEBKIT=1`, `--workers 6 --retries 0`, local, load about 28 on 4 CPUs) | 3112 listed, 2117 passed, 964 skipped, 31 failed, 55 min. Every failure was rerun or classified (above) |
| Rerun of the failed files at `--workers 2` on their projects | iPhone 194 passed; iPad portrait 23 passed; iPad landscape 48 passed |
| The 14 harness specs on every project, `--workers 4`, after the harness change | 502 passed, 1 failed (the charge draft test, then fixed); with the fix `saved-drafts-list` and `back-consumers-independent` 195 passed |
| `list-return-independent` on every project, `--workers 4` | 149 passed |
| The eight tests ungated in the follow-up (13 with their widths), `--project=tablet-webkit-portrait --project=tablet-webkit-landscape --workers 2 --retries 0` | 26 passed |
| `full-sync-independent` and `live-signout-blocked-independent`, `--project=mobile-webkit --project=tablet-webkit-portrait --workers 2 --retries 0` | 10 passed, 2 skipped (the iPad-landscape-only test) |
| `npm run lint` | 1 warning and 1 info, the existing baseline |
| `npx tsc -p tsconfig.json --noEmit`, `-p tsconfig.e2e.json`, `-p tsconfig.services.json` | Pass |
| `npm test` | 1698 tests: 1697 pass, 0 fail, 1 skipped (153 s) |

Tests run per project and estimated test-seconds, from the per-test durations of CI run 50655233763. "After" is an upper bound: 141 tests with dynamic titles are counted as still running. It includes the follow-up that keeps eight tests on every project. The local full run, before that follow-up, ran 694, 35, 618, 411 and 390 tests on these projects, in the same order.

| Project | Before | After |
| --- | --- | --- |
| desktop-chromium | 698 tests, 1720 s | 696, 1716 s |
| mobile-chromium | 720, 2335 s | 33, 161 s |
| mobile-webkit | 629, 3685 s | 619, 3653 s |
| tablet-webkit-portrait | 620, 2893 s | 431, 2095 s |
| tablet-webkit-landscape | 598, 2450 s | 409, 1816 s |
| Total | 13,084 s | about 9,441 s (minus about 136 s more from the clocks) |

Actions cannot run locally; the first pull request run is the proof.

## Not run
- The workflow itself (Actions only).
- The test changes on CI: the local runs above are on a 4-CPU machine; the pull request's `Development checks` run is the real check, and its shard times confirm or correct the estimate.

## Recovery
Revert the commit; the old two-step install returns. No data, cache key or evidence change to undo. The test changes and the `list-return.ts` restore change revert with the same commit.

## Open questions
- Whether to move to the Playwright container image later, with its own font-fit evidence run.

## Remaining work
Done: merged and Released on 21 December 2026 (records below). Still open:
- The measured shard imbalance (the iPhone WebKit shard w2): queued as R230, see the closure records.
- The not-done items under the clean-up (fake timers in `refresh-hold-independent` and the slow unit retry tests; splitting `payment-command` and `list-return`).
- The load-sensitive tests found above: `upcoming-read:75`, `more-tab-independent:48`, `pay-forward-independent:79` and `:95`, and the `chooseLanguage` stability wait under heavy load.

## Owner decisions (21 December 2026)
- The seven other DraftCancel forms (New Loan, expense and so on) keep discarding the draft on Cancel without asking. Will decided to leave them as they are: no Cancel confirmation will be added. This closes the R228 B4 follow-up that listed them as an owner decision; the R228 change notes stay as they were.
- The R229 closure pull request is approved for merge in advance by Will. The closure step (freeze pin, promotion record, tag record and prune, as for R226 to R228) may therefore be merged once its checks pass, without a further owner approval.

## DEV deployment (Forge, 21 December 2026 UTC)
- Hosting only (generic-v1, frontend-only): version `448506843d19cf59`, release `1797817519260000`; smoke pass; Cloud Run revisions unchanged. Rollback: `b45ffb00d4891ed2` (release `1797791056357000`, R228).

## PROD promotion record (Forge, 21 December 2026 UTC)
Hosting only; no service, SQL or schema change (schema stays V172); the integration agent stays on R227. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: `main` `a2e00478a948373416d41639dc51adb17abb0424` (PR #485, head `a4dba40a`); baseline R228 `5166d439`.
- CI evidence: Development checks run 50707215972 passed on attempt 1; Database evidence run 50649004433, unchanged.
- Hosting PROD: `554d822763974ea4` to `89d4e65dd055b420` (release `1797817648678000`; public version `5fe537325602413319b117f0`; package sha256 `be6b2b91…`). Rollback: `554d822763974ea4` (release `1797791682610000`, R228).
- Verification (read-only): smoke pass; Cloud Run revisions unchanged. Drift: DEV 0; PROD 1 (PWA R229 against the R228 tag), which clears with the R229 tag.
- Not verified: the list-return fix on a device; the CI e2e run covers it.
- Evidence (private, by path only): `gs://mw-credit-operator-private-737787224638/promotion-packages/r229p/`.
- Measured CI (run 50707215972): wall time about 19 minutes; the iPhone WebKit shard w2 took 1061 s and set the critical path, w1 took 521 s and w3 about 11 minutes; the other browser shards took 7 to 9 minutes; the Android shards dropped the most.

## Tag record (Dewey, 21 December 2026)
Tag `R229` (annotated, object `a00aa93c7abc5f7201b881ba2f68d00c8f59d935`) on `a2e00478a948373416d41639dc51adb17abb0424`, created by the Release tag workflow [run 50709911854](https://github.com/welct0407/MW-Credit-App/actions/runs/50709911854).

## Closure records (Dewey)
- Component versions (`derive --release R229`): PWA frontend R229; API read, command, notification, jobs and chat services and the database schema R228 (V172); the integration agent R227 (revision 51); Metabase reports R221; Grafana dashboards R204. `render --write` ok.
- Release tracker: R229 Released, R230 Open (the iPhone WebKit shard rebalance, owner request of 21 December 2026), next unused R231. Environment inventory: the R229 DEV and PROD Hosting rows, the component versions block and the header line.
- The R229 closure pull request was approved for merge in advance by Will (see Owner decisions).
- Prune (21 December 2026): deleted `Change Logs/CHANGE_NOTES_R226_B11_IG_ACCOUNTS_AND_PHOTOS_2026-12-20.md` (R226 fell out of the three most recent Released releases R229, R228 and R227); its links point to commit `a2e00478`.
