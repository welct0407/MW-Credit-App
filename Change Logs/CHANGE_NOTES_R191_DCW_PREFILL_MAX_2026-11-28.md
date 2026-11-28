# Change notes — R191 Daily cash withdrawal prefills the maximum, 28 November 2026

## Purpose
Owner request of 28 November 2026 (Asia/Bangkok, verbatim): "In the cash position - daily withdrawal page, prefill the numbers to the maximum available amount, floor to nearest hundred." Then: "Engage the team to work on it and push to prod." On the Daily cash withdrawal page each source account's Withdraw amount starts at its maximum withdrawable amount rounded down to a whole hundred baht. Status: Open.

Production instruction: the owner, 28 November 2026: "Engage the team to work on it and push to prod." Under the [Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion) it covers the pull request and its merge, the DEV deploy and then the PROD promotion, the tag and the closure pull request, the same coverage as R188's "Push all the way to prod". It does not cover financial writes, forced notifications or unrelated changes. Deploy set: PWA Hosting only (`frontend-only`); the services stay on R190; no SQL, no backup.

Team: Archie (design), Byte (implementation), Echo (UX review), Chase (review and tests), Dewey (records), Forge (deployment).

## Changes
Baseline `777d669` (`main`, R190 closed). Scope (design by Archie, final):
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
| CI | Pull request `Development checks` (the one broad run) | Pending | - |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings (re-run at closure) | batch tree |

## Not run
- The spec on `mobile-webkit` locally: Chase's container lacks the WebKit system libraries (launch failures, not product failures); left to CI's iPhone and iPad WebKit shards.
- A real iPhone and the iPhone Home Screen app; iPad, desktop and VoiceOver.
- No authenticated PROD read, financial write or notification.
- Database and service groups: no SQL or service input changed.

## Recovery
Git baseline `777d669` (R190 closed). A frontend-only revert restores the empty Withdraw amounts. No SQL, no backup.

## Open questions
- DCW-PF-UX-6 (Echo, could, pre-existing): a satang balance shows the "Max ... keeps later balances" note when nothing limits it; deferred to a later release.
- Owner acceptance of R191 in PROD, written into the next release's closure or product pull request.

## Remaining work
The pull request and its Development checks, the merge, the DEV deploy, the PROD promotion (Hosting only), the R191 tag and the closure pull request. Owner acceptance of R191. Deferred: DCW-PF-UX-6.
