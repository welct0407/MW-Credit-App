# Change notes — R230 CI shard balance, 21 December 2026

## Purpose
Shorten the pull request's `Development checks` run to about 11 minutes by evening out the iPhone WebKit (mobile-webkit) shards: a fourth iPhone shard, split by measured seconds per spec file. Owner authority: "Start R230 and push it all the way to prod" (21 December 2026). Batch state: Released on 21 December 2026 (PR #487); no deployment was needed.

## Changes
- Measurement, from run 50707215972 (PR #485, attempt 1; per-test durations from each job's list reporter). Test-sum is the sum of the shard's test durations, retries included; each shard runs two workers.

  | Job | Job time | Test step | Listed / ran | Test-sum |
  | --- | --- | --- | --- | --- |
  | e2e iPhone WebKit w1 | 9:32 | 521 s | 282 / 225 | 955 s |
  | e2e iPhone WebKit w2 | 18:36 | 1061 s | 236 / 226 | 2055 s |
  | e2e iPhone WebKit w3 | 11:11 | 621 s | 231 / 169 | 1147 s |
  | e2e iPad portrait p1, p2, p3 | 8:01, 8:54, 8:09 | 432, 462, 426 s | 282, 236, 230 listed | 692, 825, 718 s |
  | e2e iPad landscape l1, l2, l3 | 8:22, 7:39, 7:55 | 454, 403, 422 s | 282, 236, 230 listed | 722, 671, 718 s |
  | e2e Chromium 1, 2, 3 | 7:33, 8:39, 7:16 | 409, 473, 397 s | 291, 291, 290 listed | 730, 774, 656 s |

  Only the iPhone shards are skewed; the iPads and Chromium are within about 1 minute of each other.
- Cause. Without `fullyParallel`, `--shard` cuts a project's files, in alphabetical order, into equal test counts, and a test that skips at run time still counts. On every WebKit project, 105 listed tests in 13 files always skip, and most of them sit in the first and last iPhone shards (`chat` 33, `foundation` 10, `header-activity` 5, `phase5-final-ui` 43, `startup-*` 8). That pushed the dense middle of the alphabet (`live-*` to `phase5-borrower-*`: `payment-sheet` 278 s, the `phase5-borrower` files 286, 299 and 220 s, `more-tab` 295 s, `payment-command` 180 s) into w2. An iPhone test takes about twice its iPad time (the 3x screen), so the same files are not a problem on the iPads.
- Considered:
  - Splitting files with the same titles, as for phase5-borrower in R229. A split file stays at the same place in the order, so its tests stay in the same shard. The best split (`phase5-borrower-independent` at test 22) moves about 80 s, and any test added before it moves the cut.
  - Turning on `fullyParallel`. The shards are still equal test counts in order, so w2 still gets 13.2 min of test time.
- Change. `playwright.config.ts`: a new `webkitSkippedSpecs` pattern names the 13 specs none of whose tests can run in WebKit. The three WebKit projects ignore them (`testIgnore`), so shard counts reflect work. Each file skips WebKit for a fixed reason, recorded in the config comment:
  - `chat`, `header-activity-independent`, `phase5-final-ui-independent` and `startup-back`, `-generations`, `-session` launch Chromium directly;
  - `foundation`, `payment-offline-sdk`, `payment-sw-independent`, `phase5-offline-sdk-independent`, `pwa-canonical` and `pwa-worker` run once, on desktop-chromium;
  - `responsive-gaps` is desktop only.
  This step alone leaves the Chromium projects, test files, job names, matrix, shard counts, evidence names, cache keys and `ci.yml` unchanged.
- Coverage:
  - The (file, title) set over all projects is identical before and after: 747 titles.
  - The Chromium shard lists are identical: 871 tests.
  - Each WebKit project lists 642 tests instead of 747. All 315 removed entries (105 on each project) were skipped in run 50707215972, so no test that runs is lost.
- Estimate (`npx playwright test --list --project=<project> --shard=N/3`, priced with the measured durations; a test not in the run is priced at its file's average):

  | Project | Before, test-sum per shard | After |
  | --- | --- | --- |
  | mobile-webkit | 955, 1905, 1137 s | 955, 1606, 1436 s |
  | tablet-webkit-portrait | 692, 774, 718 s | 692, 710, 782 s |
  | tablet-webkit-landscape | 722, 636, 718 s | 722, 568, 785 s |
  | Chromium (both projects) | 730, 752, 656 s | unchanged |

  From the measured relation (test step about half the test-sum plus 45 s, job about 50 s more), the iPhone jobs go from 9.5, 18.6 and 11.2 min to about 9.6, 15.0 and 13.6 min, and the run from 19 to about 15 min. The iPad jobs stay near 8 to 9 min.
- About 11 minutes is out of reach with three iPhone shards: the iPhone work is 3997 s, so even a perfect three-way split is 1332 s a shard, about 12.7 min a job.
- Fourth iPhone shard (Claude decision under the owner's ~11 min goal; reversible by reverting the matrix entry). Only mobile-webkit gets four shards; each iPad keeps three and Chromium three.
  - `.github/workflows/ci.yml`, job `e2e-webkit`: each matrix device carries its `shards` count (iPhone 4, iPads 3) and its `split`; an `include` entry repeating the iPhone device adds `shard: 4`. The job name and the evidence `--check` read the count, so the iPhone jobs are `e2e iPhone WebKit (shard w1 of 4)` to `(shard w4 of 4)` and every other name is unchanged. The artifact (`e2e-webkit-shard-w4`) and cache key stay unique; `Development checks result` still needs `e2e-webkit`, which now covers ten jobs.
  - `scripts/ci/stages.json`: the e2e checks list the four iPhone names (13 checks). `scripts/ci/reuse-evidence.mjs` needs no change: it reads the variant (`w4`) from the name with a pattern that does not depend on the total.
- The iPhone count split is replaced by a weighted file split. With four count-based shards (`--shard=N/4`) the iPhone shards priced at 666, 800, 1533 and 998 s (jobs about 7.1, 8.2, 14.4 and 9.9 min), a run of about 15 min: the `payment-*` and `phase5-borrower-*` files cost about 10 s an iPhone test against 3 to 4 s elsewhere, and equal test counts in name order keep them together in one shard whatever the shard count.
  - `scripts/ci/webkit-shard-weights.json`: seconds per spec file on mobile-webkit, from the three iPhone job logs of run 50707215972 (67 files, 4002 s).
  - `scripts/ci/shard-files.mjs --project mobile-webkit --shard N/4 [--out <file>]`: lists the project's spec files with Playwright (`--list --reporter=json`, so `testMatch` and `testIgnore` apply as configured), splits them by greedy LPT (heaviest first, ties by name, each file to the shard with the least seconds, ties to the lowest shard) and prints shard N's files. A file without a weight gets the median weight (26 s now), so a new spec is always run. With `--out` it writes a `--test-list` file and checks that Playwright lists exactly those files from it, since a list that selects nothing passes silently.
  - The iPhone job runs `npx playwright test --project=mobile-webkit --test-list=$RUNNER_TEMP/shard-files.txt` (Playwright 1.63, documented in its CLI reference). A `--test-list` line is compared whole with the file's path from `testDir`, so `unified-receiving.spec.ts` does not select `unified-receiving-independent.spec.ts`, as a positional filter would. The list is written outside the checkout, which the next step requires clean. The iPads (`split: count`) keep `--shard`.
  - Refreshing the weights: download the logs of the four `e2e iPhone WebKit` jobs of a recent green run (job page, "Download log archive", or `/repos/{owner}/{repo}/actions/jobs/{job_id}/logs`) and run `node scripts/ci/shard-files.mjs --project mobile-webkit --weights-from-logs <the four logs> --out scripts/ci/webkit-shard-weights.json`. It sums each test's first passing duration per file (a test that never passed counts its first attempt, skipped tests 0) and keeps only the files the project lists. Worth doing when a shard runs well past the others; a weights change re-runs every stage that includes `scripts/ci/`.
  - Chosen over an order-only alternative (renaming or reordering files so the count cut falls well): the cost is not in a few files (15 files of 100 s or more hold 2700 of the 4002 s; the top four 1083 s), and any test added before a cut moves it. The weighted split keeps whole files, so the per-file `beforeAll` setups and the two-worker scheduling are as today, and a new file or test changes at most where one file goes.
- Rejected: `PWTEST_SHARD_WEIGHTS`, an undocumented Playwright variable; and a fifth iPhone shard, which with count shards gives a longest job of about 11.3 min only for the present test order, at one more job's setup.
- Weighted estimate (each shard's files priced per test with the measured durations, two workers simulated in Playwright's file order):

  | iPhone shard | Files | Tests | Test-sum | Two-worker test time | Job, estimated |
  | --- | --- | --- | --- | --- | --- |
  | w1 of 4 | 17 | 125 | 999 s | 539 s | 10.6 min |
  | w2 of 4 | 17 | 160 | 1001 s | 503 s | 10.0 min |
  | w3 of 4 | 17 | 196 | 998 s | 532 s | 10.4 min |
  | w4 of 4 | 16 | 161 | 999 s | 501 s | 9.9 min |

  Job time is the two-worker time plus about 45 s of step start and 50 s of job set-up, as measured. The iPad jobs stay at about 8 to 8.5 min and Chromium at 7 to 9 min, so the run should be about 11 min, against about 15 min with count shards and 19 min before R230.
- Tests:
  - `tests/unit/ci-shard-files.test.mjs` (new): the weights name only listed files, as whole seconds in name order; for each N/4 the shards are disjoint and their union is exactly the project's spec set, also with two unweighted files added (which count the median); the result is the same for the input in any order; the LPT rule on a small case; the CLI for 1/4 to 4/4 (union, written list, same as the function); a `--test-list` line selects only its own file; weights from a synthetic log (retries, colour codes, skipped, never passed).
  - `tests/unit/ci-reuse-evidence.test.mjs`: names, run summaries and run ids for thirteen shards, and a test that derives the expected e2e names from the `ci.yml` matrix (devices, `shards`, `split`, `include` entries, the name, the weighted and `--shard` commands) and compares them with `stages.json`.
  - `tests/unit/business-hosting-delivery.test.mjs`: `validateR074Ci` accepts a run carrying 3 Chromium, 4 iPhone and 3 + 3 iPad jobs. The release runner gates only the three Chromium e2e names, so no runner change; an extra WebKit job in the gated set is still refused.
- `tests/e2e/foundation.spec.ts`: the opt-in "Thai mobile review screenshot" capture (runs only with `REVIEW_SCREENS=1`) no longer skips non-mobile projects. It sets its own 390 and 360 px viewports, and after R229's Android narrowing and this batch's WebKit ignore list desktop-chromium is the only project that lists the file, so without this it could never run (Chase, R230 L1).
- `docs/Development.md`: the CI sentence names four iPhone shards split by measured seconds, the per-device `shards` and `split`, the weights refresh and `webkitSkippedSpecs`.

## Checks
| Command | Result |
| --- | --- |
| `npx playwright test --list` per project and `--shard=1/3` to `3/3`, before (`235fdf96`) and after | Counts and title sets as above |
| `PLAYWRIGHT_WEBKIT=1 npx playwright test --list --project=<each project>` | iPhone, iPad portrait and iPad landscape list the same 642 (file, title) pairs; desktop-chromium lists 747, equal to the WebKit set plus the 13 ignored files |
| `node scripts/ci/shard-files.mjs --project mobile-webkit --shard N/4 --out <scratch>/list-N.txt`, N = 1 to 4 | 17, 17, 17 and 16 files at 1002, 1001, 1000 and 999 s by weight; disjoint, together the 67 listed files; each written list checked by Playwright |
| `PLAYWRIGHT_WEBKIT=1 npx playwright test --project=mobile-webkit --test-list=<list of about-independent and unified-receiving> --workers 2` | 6 passed: the 5 `about` tests and the 1 `unified-receiving` test, none of the 21 `unified-receiving-independent` tests |
| `PLAYWRIGHT_WEBKIT=1 npx playwright test tests/e2e/about-independent.spec.ts tests/e2e/responsive-gaps.spec.ts tests/e2e/pwa-worker.spec.ts --project=mobile-webkit --project=desktop-chromium --workers 2 --retries 0` | 12 passed; the two ignored files list only on desktop-chromium |
| `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml'))"` and the matrix expanded by hand in Python | Parses; ten WebKit jobs: w1 to w4 of 4 weighted, p1 to p3 and l1 to l3 of 3 by count, unique artifact names; the 13 e2e names equal `stages.json` |
| `node --test tests/unit/ci-shard-files.test.mjs tests/unit/ci-reuse-evidence.test.mjs` | 18 pass. Negative checks (restored): `w4` taken out of `stages.json` fails 4; `assign` dropping unweighted files fails the coverage test; a real file taken out of the weights still passes (median) |
| `REVIEW_SCREENS=1 npx playwright test tests/e2e/foundation.spec.ts -g "Thai mobile review" --project=desktop-chromium` | 1 passed |
| `npm run lint` | 1 warning and 1 info, the existing baseline |
| `npm run typecheck` | Pass |
| `npm test` | 1707 tests: 1706 pass, 0 fail, 1 skipped |
| `npm run check:docs` | 0 failures, 1 warning (an older integration-agent change note, unrelated) |

## Not run
- No spec file moved or split, so there is no moved file to run; the narrow runs above show the config and the test list select as intended.
- The new shard times on CI and the GitHub expansion of the matrix: the pull request's `Development checks` run is the measurement.

## Recovery
Revert the commit. To go back to count shards for the iPhone only: set its `split` to `count` (in the device list and the `include` entry); `shard-files.mjs` and the weights then go unused. To drop only the fourth shard as well: remove the `include` entry, set the iPhone `shards` to 3, and restore the `of 3` iPhone names in `stages.json` and the two unit tests. To drop only `webkitSkippedSpecs`: remove the pattern and the three `testIgnore` lines. No data or cache key change.

## Open questions
None.

## Remaining work
Done: merged and Released on 21 December 2026 (records below). Still open:
- The release runner (`validateR074Ci`) has not yet seen the new iPhone job names (`w1` to `w4` of 4); the next Hosting promotion is the first runner check.
- The longest job is now iPhone w1 (11:35), about a minute over the 10.6 minute estimate; the weights in `scripts/ci/webkit-shard-weights.json` can be refreshed from these logs.

## Promotion record (Forge, 21 December 2026 UTC)
No deployment: `component-versions derive` shows R230 changes no component. Read-back confirms DEV and PROD are unchanged (Hosting DEV `448506843d19cf59` and PROD `89d4e65dd055b420`, both build-version R229; Cloud Run revisions and V172 unchanged; the integration agent still R227). Drift across all environments: 0. Evidence (private, by path only): `gs://mw-credit-operator-private-737787224638/promotion-packages/r230p/`.
- Freeze: `main` `260ad3da069a0849f6a03fbdd2b3d097aa659d2a` (PR #487, head `ff1782b8`); baseline R229 `a2e00478`.
- CI evidence: Development checks run 50714877222, Database migrations run 50714852760 and Agent tests run 50714877142, all passed on attempt 1.
- Not verified: `validateR074Ci` has not yet seen the new iPhone job names; the next Hosting promotion is the first runner check.

Measured CI (job times):

| Job group | R229 run 50707215972 | R230 run 50714877222 |
| --- | --- | --- |
| Whole run | about 19 min | 12 min 9 s (02:31:39 to 02:43:48) |
| iPhone WebKit | w2 alone 18:36 | w1 11:35, w2 8:40, w3 9:02, w4 7:45 |
| iPad portrait | 7 to 9 min | 7:18, 7:48, 10:35 |
| iPad landscape | 7 to 9 min | 8:28, 5:51, 7:20 |
| Chromium | 7 to 9 min | 7:24, 8:40, 7:26 |

The longest job is now iPhone w1 (11:35), about a minute over the 10.6 minute estimate.

## Tag record (Dewey, 21 December 2026)
Tag `R230` (annotated, object `a85b730cf76210570b4078d63d6124a4df8ec200`) on `260ad3da069a0849f6a03fbdd2b3d097aa659d2a`, created by the Release tag workflow [run 50717670577](https://github.com/welct0407/MW-Credit-App/actions/runs/50717670577).

## Closure records (Dewey)
- Component versions (`derive --release R230`): no component changed; the block is re-rendered as of R230 (PWA frontend R229; the API, worker, chat and schema rows R228, V172; the integration agent R227). `render --write` ok.
- Release tracker: R230 Released, R231 Open with no items, next unused R232. Environment inventory: only the component versions block; no pin changed.
- Prune (21 December 2026): deleted the three R227 change notes (`CHANGE_NOTES_R227_B1_COLLECTION_CARD_2026-12-20.md`, `CHANGE_NOTES_R227_B2_SEVERAL_LOAN_CLOSE_2026-12-20.md` and `CHANGE_NOTES_R227_B3_FORWARDER_DM_GROUP_TWIN_2026-12-20.md`); R227 fell out of the three most recent Released releases R230, R229 and R228. Their links point to commit `260ad3da`.
