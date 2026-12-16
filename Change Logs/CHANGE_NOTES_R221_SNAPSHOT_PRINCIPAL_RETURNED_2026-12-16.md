# Change notes — R221 snapshot Principal Returned (V168), 16 December 2026

## Purpose
Owner request of 16 December 2026 (Will): "fix the snapshot principal returned with a migration". The daily snapshot counted principal write-offs (a loss pair: principal +X, interest -X, no money received) as principal returned. This is the first R221 product work; it is in progress and not applied to DEV or PROD.

## Changes
- `database/migrations/V168__daily_analytics_principal_returned.sql` (Archie's design, Byte's implementation): `refresh_daily_analytics_scoped(date, date, text[])` is replaced in place so `"Daily Analytics"."Principal Returned"` excludes principal write-offs, using the `loss_pair` flag of V165 and the predicate `is_principal_writeoff` of V130. `returned_eod` stays the raw cumulative principal, so Outstanding Principal EOD and Available Cash EOD still fall by the write-off. An in-migration, fail-closed restatement corrects the stored `"Principal Returned"` on the dates with a write-off only; every other column of every row is unchanged and a stale snapshot aborts. No new table or column; Model Version stays 3.
- PROD pre-check (read-only, Chase): 13 dates and 48,000. All-history goes from 329,439 to 281,439; 1 to 16 December 2026 from 69,425 to 45,925.
- Affected consumers: Metabase cards 223, 227 and 232, models 74 and 205, `management-analytics.mjs`, and the agent's virtual Daily Capital Employed and Yield.
- Files (Byte): `database/migrations/V168__daily_analytics_principal_returned.sql`, `database/current/public-functions.sql`, `scripts/database/Test-PrincipalReturned-Before.sql`, `scripts/database/Test-PrincipalReturned.sql`, `scripts/database/Test-AnalyticsRefresh.sql`, `scripts/database/Test-HistoryReference.sql`, `scripts/database/Verify-AnalyticsSnapshots.sql`, `scripts/database/Test-CI.ps1`, `services/chat/assets/schema-digest.json`.
- Records: `database/README.md` (V168 entry), `project/Documents/Release_Tracker.md` and `project/Documents/Development_Changes.md` (R221 row). The PostgreSQL dictionary records of the function and column are not changed yet: they record PROD and are refreshed from a PROD capture after the migration is applied there.
- `package-lock.json`: `semver` 7.8.5 to 7.8.6 (`npm audit fix --omit=dev`). PR #465's `check` job failed only at `npm audit --omit=dev --audit-level=moderate` on the newly published advisory GHSA-rfgr-cjwv-66j6 (ReDoS, moderate) for `semver` (via `firebase-admin`/`jsonwebtoken` and `sharp`); no other dependency changes.

## Checks
| Command | Result |
| --- | --- |
| Byte's database checks of V168 (commands in the [database README](../database/README.md): `Test-CI.ps1` route with `Test-PrincipalReturned-Before.sql` and `Test-PrincipalReturned.sql`, `Test-AnalyticsRefresh.sql`, `Test-HistoryReference.sql`) | Pass (Byte) |
| Chase's PROD read-only pre-check | 13 dates, 48,000, as above |
| Chase's review of V168 | Sound with one defect: V168 did not take the refresh advisory lock (7112026,7), so a refresh running the old body could overwrite the restated rows for yesterday or today. Fixed: V168 takes the blocking `pg_advisory_xact_lock(7112026,7)` before any read or edit; with the runner's 5 s `lock_timeout` a running refresh finishes first and V168 then restates its rows, and if the lock stays held V168 aborts and writes nothing |
| Byte's manual check of the lock fix on a disposable cluster | Lock held: abort, head stays 167, rows unchanged. Old-body refresh running with today tampered: V168 waited, then restated correctly. Upgrade route passes. No CI test (the runner uses a single session) |
| Chase's PROD read-only dry run of V168 | Pass: 13 dates (26 August to 11 December) totalling 48,000, each with a snapshot row; 0 reconciliation failures and 0 non-write-off dates differing; 329,439 to 281,439; 1 to 16 December 69,425 to 45,925 |
| `python3 project/scripts/dictionary/dictionary.py validate` | Pass, no errors |
| `npm run check:docs` | See the final report of this batch |

## Not run
- V168 is not applied to DEV or PROD, so no DEV or PROD verification, backup or schema-head check exists yet.
- The advisory-lock wait has no CI test; it was checked by hand only.
- No Metabase card (223, 227, 232) was re-read after the restatement.

## Recovery
Before PROD, delete the migration and revert the branch. After it is applied, roll forward: a later migration restores the V165 body of `refresh_daily_analytics_scoped`, and an explicit refresh restates the stored rows. A verified restorable backup precedes any PROD application.

## Open questions
Daily Capital Employed falls by the write-off on those 13 dates, so its yield rises slightly (display figure only): whether that is the intended meaning has been asked of Will. Production waits for the owner's instruction.

## Remaining work
Apply to DEV and verify; promote to PROD on the owner's instruction after a verified backup; refresh the PostgreSQL dictionary records of the function and column from a PROD capture; remaining netting in `reporting_borrower_period_v1` and the `olap_loans_analytics` totals is outside this migration.
