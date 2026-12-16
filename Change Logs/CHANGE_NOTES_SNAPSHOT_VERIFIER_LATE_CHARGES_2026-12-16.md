# Change notes — snapshot verifier late charges and stale September rows, 16 December 2026

## Purpose
The independent snapshot check flagged `Pending Charges EOD` and `Unsettled Profit EOD` on many dates after R221 (52 of 138 PROD dates). Most were false alarms from the verifier, and 9 PROD and 11 DEV rows were really stale. This batch fixes the verifier and refreshes the stale rows. It is not R222 product work: no runtime, migration, image or Hosting change.

## Changes
- Verifier, commit `3bfb4a92`, `scripts/database/Verify-AnalyticsSnapshots.sql`: `Pending Charges EOD` now includes "Late Charge Due" and "Late Charge Paid"; the `Unsettled Profit EOD` A/B share is taken on Interest Paid + Late Charge Paid, write-off pairs included, as `refresh_daily_analytics_scoped` does. On PROD the old verifier flagged 52 of 138 dates, mostly false alarms from the missing late charges; the new one flags 9.
- Stale rows (Archie's investigation): PROD "Daily Analytics" 7 to 15 September 2026 was last generated on 23 September, with `Pending Charges EOD` overstated by 300 to 850.
- Refresh (Forge, as `postgres`, `refresh_daily_analytics` with a target guard); evidence is outside Git in the operator bucket under `promotion-packages/snapshot-refresh-20261216/`.
  - PROD: backup `prod-promotion-1c6cb6a935ce44268c985effd6681ae0` (11:11Z, restore verified). Verifier before: 129 of 138, exactly 7 to 15 September failing on `Pending Charges EOD` only. Refreshed 11:14:29Z to 11:14:30Z, 9 rows. Verifier after: 138 of 138. Outside the range unchanged: "Daily Analytics" 129 rows hash `bc7a8ff4…840b`, "Cash Account Daily Analytics" 516 rows `0c58368e…5bab`. In the refreshed rows only `Pending Charges EOD` and `Generated At` changed; Row IDs unchanged. `Pending Charges EOD` 7 to 15 September, before to after: 6,750 to 6,450; 7,750 to 7,450; 7,850 to 7,550; 8,150 to 7,850; 9,050 to 8,650; 11,130 to 10,580; 14,450 to 13,900; 10,720 to 9,870; 7,720 to 6,870. Outstanding Principal EOD equals live at 120,461.
  - DEV: backup `dev-refresh-50e4bf9cdf904746a635e7c856d3d8e8` (10:47Z, restore verified). Verifier before: 127 of 138, 11 stale dates: 7 to 16 September (overstated by 300 to 950) and 30 September (understated by 600). Refreshed all 11 dates at 11:10:26Z. Verifier after: 138 of 138. Outside the range unchanged: "Daily Analytics" 127 rows `1debbf13…0c61`, "Cash Account Daily Analytics" 585 rows `0ee51b87…8130`. Outstanding Principal EOD equals live at 162,756. Those dates also gained 11 `R052-4G-ACCOUNT` rows in "Cash Account Daily Analytics" (44 to 55), because the generator writes one row per current account.
- Owner instructions (Will, 16 December 2026): "merge the closure PR and fix the verifier and stale September rows"; "open the PR when Forge is done, push all the way to prod".
- Records: this note, one line in `project/Documents/Development_Changes.md`, and the R221 rows that listed these differences as open.

## Checks
| Command | Result |
| --- | --- |
| Byte's test of the verifier on a disposable cluster at head 168 with a late-charge fixture | New verifier 6 of 6 match; old verifier flagged 4 |
| Chase's review of the verifier | Pass, a static diff-to-generator check (no rerun) |
| Forge's PROD and DEV verifier runs before and after the refresh | PROD 129 to 138 of 138; DEV 127 to 138 of 138 (details above) |
| `npm run check:docs` | Pass, 0 failures, 0 warnings (Dewey) |

## Not run
- The new verifier was not rerun by Chase; the review was a static comparison with the generator.
- The DEV "before" values for 16 and 30 September exist only in the backup.

## Recovery
The verifier: revert `3bfb4a92`. The rows: restore from the backups above only if the owner decides; a refresh of the same dates reproduces them.

## Open questions
None. The Daily Capital Employed yield question of the R221 note was answered by Will on 16 December 2026: the change is the intended meaning.

## Remaining work
None. The 41 PROD `Unsettled Profit EOD` differences were all verifier false alarms: the new verifier flagged no `Unsettled Profit EOD` date. Its 9 flagged dates were the stale 7 to 15 September `Pending Charges EOD` rows, now refreshed (0 flagged afterwards).
