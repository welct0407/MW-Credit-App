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
- A signed-in read of the PROD screens: no sanctioned PROD session; the owner is asked to look.
- DEV Hosting: the app's own files did not change, so the DEV website stays on R246.
- Archie, Forge and Echo: not applicable (no design question, infrastructure or layout change). The main session did the work of Byte, Dewey and the deployments.

## Recovery
A later migration restores the V176 list and moves the expenses back to "Other"; the earlier services then work unchanged. Roll the services back only after that: an earlier chat service cannot edit an expense that has the new category (`FIELD_UNREADABLE:category`). The rollback values are in the [Environment inventory](../project/Documents/Environment_Inventory.md). Backups at V176 are named below.

## Open questions
None.

## Remaining work
- Owner acceptance.

## DEV deployment (main session, 1 January 2027 UTC)
Authority: owner, 1 January 2027, "Release to DEV and PROD".
- Backup `dev-refresh-a48ad1912ca84ad3b23cb2282a238e4f` at V176, restore verified (46 tables).
- V177 applied in 2.9 s inside the six-owner window 05:27:27Z to 05:35:09Z, closed; validate passed. 4 expenses moved. Expense totals, the Partner split, every other expense field and the Cash Ledger were equal before and after.
- Services read, command and chat: build `fab12147`, saved plan 0 add, 3 change (images), 0 destroy, 05:35:41Z to 05:36:14Z; re-plan clean.
- Check with the DEV test account: the category list has the new category last; a synthetic unpaid expense of 1 baht was created, changed and deleted in it; the totals then equalled those before. No error log.

## PROD promotion record (main session, 1 January 2027 UTC)
Owner instruction: "Release to DEV and PROD". Package sha256 `0b82b0fe4987563ec6d19e3e8bcf0bf214393a81cc54fc2dcb1f0850fc755444`.
- Freeze: `main` `ef3f870f2525aab1f43c8f64715ee4f1e9f8b280` (PR #540, tested head `800fd995`, identical tree); baseline R251 `3b2cb69f`; schema V176 before. CI: Development checks 53093787240, Database migrations 53093682220, Agent tests 53093787244; Terraform by evidence from run 52798258639.
- Before the migration, read-only: 8 matching expenses, each with a stored Partner split equal to the current calculation.
- Backup: `prod-promotion-3bf301b45f0943fab021c56a569ce11c` at V176, restore verified (46 tables).
- SQL: V177 05:43:18Z to 05:44:28Z in one transaction. No owner window: `pwa_apply_expense_v2` belongs to `postgres`. 8 expenses moved, net −฿1,979 (30 November 2026 to 1 January 2027). Expense totals, the Partner split, every other expense field and the Cash Ledger were equal before and after.
- Services read, command and chat: build `bd6455ae`, saved plan 0 add, 3 change (images), 0 destroy, 05:44:28Z to 05:45:05Z; re-plan clean; notify and jobs unchanged.
- Hosting: 05:46:37Z to 05:47:21Z, generic-v1 kind. The app itself is unchanged; it shows the release number. A first `--check` refused the package because one field still said schema 176; nothing was applied before it was corrected.
- Verification: the three services and both web addresses serve R252; no error log; a request without sign-in is refused.
- No forced notification, job run or other financial write.
- Evidence (private): `promotion-packages/r252/` and `r252p/` in the operator bucket; receipt `promotion-receipts/R252-prod-receipt.json`.

## Tag record
Tag `R252` on `ef3f870f2525aab1f43c8f64715ee4f1e9f8b280`, created by the Release tag workflow ([run 53096522156](https://github.com/welct0407/MW-Credit-App/actions/runs/53096522156)).

## Closure records
R252 Released, R253 Open, next unused R254. Component versions rendered from the tag. The dictionary record of `pwa_apply_expense_v2` is reconciled with a PROD capture (`project/outputs/dictionary-r252-20270101/`). Deleted, outside the retention window, with links repointed to `ef3f870f`: `integration-agent/Change Logs/CHANGE_NOTES_GROUP_ALERTS_2026-12-29.md`.
