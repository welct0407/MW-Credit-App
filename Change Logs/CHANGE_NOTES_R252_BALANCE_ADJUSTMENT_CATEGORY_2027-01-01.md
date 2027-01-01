# Change notes — R252 Balance Adjustment expense category, 1 January 2027

## Purpose
Balance adjustments were booked under "Other", so they could not be told apart in the expense list and the reports. Owner instruction of 1 January 2027: "add one more category in expense for balance adjustment then look through the past expenses with note like balance adjustment, re-categorize them into balance adjustment".

## Changes
- New expense category `Balance Adjustment / ปรับยอดคงเหลือ`, last in the list: `services/contracts/expense-command.mjs` (the app reads its list from the server) and the chat's `services/chat/assets/command-catalogue.json`.
- `database/migrations/V177__balance_adjustment_expense_category.sql`: `pwa_apply_expense_v2` accepts the category. Past Manual expenses in "Other" whose whole note is "balance adjustment" (any case, outer spaces, plural, and the spelling "adjustement") move to it. Only the category changes; the migration stops if another column of these expenses or their Cash Ledger rows would change. No table, column, grant or trigger change.
- A read-only PROD check on 1 January 2027 finds 8 such expenses, 30 November 2026 to 1 January 2027, net −฿1,979. Other expenses stay as they are, also the automatic referral rebate whose note says "adjusted".
- Totals, net profit, cash and the Partner split do not change; the reports group by the stored category, so the new one shows by itself and "Other" gets smaller.
- Generated copies: `database/current/public-functions.sql` and the chat schema digest (migration number only).
- Tests: `scripts/database/Test-BalanceAdjustment-Before.sql` and `Test-BalanceAdjustment.sql` (V176 to V177, in `Test-CI.ps1`); the category lists of the command integration test and two browser fixtures. The command test runs on the V96 schema, so it now expects that older database to refuse the new category.
- `scripts/database/Test-RowChanges.sql` gives its synthetic assessment a forecast end date. The column default is 2026-12-31, so the migrations group failed on `main` too from 1 January 2027. The app always sends its own dates and is not affected.

## Checks
| Command | Result |
| --- | --- |
| `npx biome lint`, `npm run typecheck` | Pass, on the tree of this commit |
| `npm test` | Pass, 1,758 passed, 1 skipped, on the tree of this commit |
| Migrations group of `Test-CI.ps1`, its steps run one by one (Linux, disposable PostgreSQL 18) | Pass: the full V1 to V177 rebuild with nine concurrency suites and 19 upgrade steps, V176 to V177 included |
| `mw-db-ci -Group phase5` | Pass, after the V96 test expectation was corrected |
| `mw-db-ci -Group receiving`, `mw-db-ci -Group phase8` | Pass, 174 and 26 tests; run before the two test-only corrections, which they do not load |
| Playwright `phase5-borrower-expense-independent`, `rebate-offset-independent`, desktop Chromium | Pass, 50 |
| Chase: independent review of the diff | No defect in V177, the code or the tests; four record gaps, corrected here |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- Nothing was applied to DEV or PROD, and no expense was changed yet.
- The wide browser suite: left to the pull request's CI run.
- Archie, Forge and Echo: not applicable (no design question, infrastructure or layout change). The main session did the work of Byte and Dewey.

## Recovery
Before promotion: revert the commit. After promotion: a later migration restores the V176 list and moves the expenses back to "Other"; the earlier app then works unchanged. Deploy the migration before the services: an earlier database refuses the new category. Deploy the chat service right after it: an earlier chat service cannot edit an expense that already has the new category (`FIELD_UNREADABLE:category`).

## Open questions
None.

## Remaining work
- Owner approval to promote: V177 on DEV, then PROD (with a verified backup), then the command, read and chat services. V177 needs the owner window of the journal owner (`owner-authority-cli.mjs` prepare, then restore).
- Before PROD, read-only: the stored Partner split of the 8 expenses equals today's calculation. V177 stops without any change if it does not. The reporting login cannot read the contributions, so this is not checked yet.
- After PROD: the dictionary record of `pwa_apply_expense_v2`.
