# Change notes — R243 default loss recovery and one set of measures (V174 to V176), 24 December 2026

## Purpose
The owner approved a design on 24 December 2026 so that the app, Metabase and Muse read the same measures, and money received on a loan after its principal was written off is recorded as a recovery of that loss. Batch state: Released to DEV and PROD on 24 December 2026 (PR #514, tag `R243`); the two loans are corrected and Metabase is changed; the owner changed Muse with the prompt the same day. Owner-accepted on 24 December 2026 ("i accept R243").

Outcome:
- A payment that takes a written-off loan below zero now posts a recovery, so a loan never reads below zero, the write-off stays whole in history, and net profit, partner shares, outstanding principal and the available cash pool follow.
- Gross profit, write-offs, recoveries and net profit are separate, named figures in the views, the services and the app. The design's standard is in the owner's approved design of 24 December 2026 (kept outside the repository); the rules this batch implements are below.
- Overdue, on-time rates, return on closed loans, the forecast of written-off loans, the cash check and free cash are corrected.

Authority (owner, 24 December 2026, quoted exactly):
- "Approve design only": the design, with no application.
- "build, test, and release to prod.": the build, the tests on synthetic data, DEV then PROD for the database and the app, with the verified PROD backup, the migrations in that scope and the technical records.
- "correct the two loans too. also change Metabase. after everything done, give me prompt to change Muse": the one-time correction of two live loans (this scope only), the Metabase card and model changes in the design, and a prompt for Muse written after everything else is live.
- Muse itself is changed only by the owner pasting the prompt. Nothing here authorizes a forced notification, an unrelated financial correction or any other live write.

Rules implemented (Bangkok date from `olap_reporting_date()` throughout):

| Measure | Rule |
| --- | --- |
| Gross profit | Interest + late charges received, by payment date; write-offs are not deducted |
| Write-offs | Principal written off with no money received; always its own line |
| Recovery | Written-off principal paid later. It cancels that much of the write-off on the payment date, never more than is left of it. Interest and late charges paid stay gross profit |
| Net profit | Gross profit − expenses − write-offs + recoveries |
| Overdue | Unpaid amount on charges dated before today for Overdue and Long Overdue borrowers; charges a write-off keeps count; the write-off entries themselves never do |
| Free cash | Business cash held − owed to cash holders − pending referral rebates − unpaid expenses |
| Return on closed loans | Interest on closed loans ÷ original principal of closed loans. The interest stays net of a loan's principal loss, as before this release |

## Changes
Migrations (shared, immutable, V130 method: counted text patches, owner, ACL and comment kept, self-check; no table, trigger, role or data change; the migrations post nothing). Details and rollback are in the [database README](../database/README.md).
- `database/migrations/V174__default_recovery_posting.sql`: a recovery is a zero-cash pair like the loss it reduces, key `df10:r:<length of payment id>:<payment id>:<loan id>`: charge principal −X and interest +X, repayment principal −X and interest +X, dated the payment date, `"Ref Payment"` null. Rule per loan: events in date order, a loss before the payments of its day; with P the loan principal, A the payment principal so far and W the losses so far, recovered so far is `least(W, greatest(0, A + W − P))`, and a payment's recovery is what it adds (live principal first, never more than was written off). New functions `default_recovery_expected`, `default_recovery_drift_v1`, `default_recovery_permitted`, `default_recovery_sync`, `default_recovery_post`. Thirteen functions are patched: `post_payment_explicit_v6` and `post_payment_legacy_v59` (recovery posts before the loan may close), `payment_crud_prepare_core_v83` (a changed or deleted payment takes its recovery back), `default_posting_guard`, `guard_charge_consistency`, `lump_sum_child_guard` and `guard_loan_consistency` (a recovery row is written or removed only by the sync; the principal of a loan with a recovery cannot change), `undo_loan_default` (a posted loss is refused while the loan holds any recovery), `post_loan_default` (a fully recovered loan can still be written off and closed at 0), `create_referral_rebate` and `pwa_referral_rebate_projection_v1` (a recovery never raises a rebate), `pwa_apply_loan_source_v2` and `pwa_apply_charge_v2` (refusals map to `dependency_conflict`). `"Default Loss Amount"` stays the ledger sum of the loan's pairs, now the remaining loss.
- `database/migrations/V175__measure_alignment_views.sql`: 13 views replaced and `reporting_borrower_period_v1` dropped and created again (same owner, ACL and comment). Existing columns keep their names, types and positions; new columns are appended last. Meaning changes: in `reporting_borrower_activity_daily_v1` and `reporting_borrower_period_v1`, `interest_received` is now gross profit and `principal_returned` is principal received, both without loss pairs and recoveries; in `olap_borrowers_analytics` the on-time rates divide as numerics (they returned only 0 or 1), "Projected Monthly Profit Contribution" is before write-offs (the borrowers add up to the portfolio's "Projected Monthly Profit"), "Closed Loan Principle" and "Return on Closed Loans" use closed loans only, `profit30`, `profit10` and the month figure leave out loss pairs and recoveries, and a partly written-off borrower who paid everything is no longer Overdue (`olap_charges_analytics` gives a `df10:` row no collection reference); the payment health views accept a write-off that keeps its charges instead of marking the borrower's records invalid, and a fully recovered loss still counts as default history, so no borrower changes category. Existing write-off columns stay net of recoveries. Appended columns: `olap_loans_analytics` "Default Loss Recovered", "Default Loss Written Off"; `olap_borrowers_analytics` "Interest Received Gross", "Principal Written Off", "Principal Recovered", "Net Profit"; `olap_portfolio_summary` "Principal Write-offs Gross MTD", "Principal Write-offs Gross", "Principal Recoveries MTD", "Principal Recoveries"; `reporting_income_daily`, `reporting_income_events` and `reporting_income_monthly` "Principal Write-offs Gross", "Principal Recoveries"; `"Cash Dashboard"` "Principal Write-offs Gross MTD", "Principal Recoveries MTD"; `reporting_borrower_activity_daily_v1` and `reporting_borrower_period_v1` `principal_written_off`, `principal_recovered`, `net_profit`.
- `database/migrations/V176__free_cash_and_forecast.sql`: four views and `forecast_schedule_v1`. `reporting_cash_daily` subtracts, for each date, pending referral rebates (`REFERRAL_REBATE_V3`: amount less its offset payment, less settlement allocations from their settlement date) and unpaid manual expenses from the reconciliation difference, so it reads Reconciled when only these are owed and a real gap still warns; appended "Pending Rebates", "Unpaid Expenses", "Free Cash". `reporting_forecast_context_v1` appends `owed_to_cash_holders`, `pending_rebates`, `unpaid_expenses`, `free_cash` (`current_cash` stays business cash held). `reporting_forecast_actuals_v1` takes gross profit and leaves loss pairs and recoveries out. `reporting_forecast_inputs_v1` gives each loan a `loss` key and `forecast_schedule_v1` compares kept principal charges with the outstanding principal plus the remaining loss (0 when missing, so a loan without a loss is forecast exactly as before).
- `database/current/public-functions.sql` regenerated; `services/chat/assets/schema-digest.json` and `scripts/chat/build-schema-digest.mjs` carry the new functions.

Services (`services/**`):
- `services/business/loans.mjs`: loan facts add `hasDefaultLoss` and `defaultRecovered`; `defaultLoss` is the remaining loss; the loss date and the undo ignore `df10:r:` rows.
- `services/business/charges.mjs` (and `loan-related.mjs`): charge records, the repayments of a charge and the related charges of a loan carry `entryKind` (`loss`, `recovery` or null), derived on the server. Payments carry none: a loss or recovery pair has no payment.
- `services/business/borrowers.mjs`: `closedPrincipal` is the principal of closed loans and `closedReturn` their interest over it.
- `services/business/cash.mjs`, `management-analytics.mjs`: gross write-offs and recoveries read like the net figure (`principalWriteOffsGross(Mtd)`, `principalRecoveries(Mtd)`); a response from before V175 omits them.
- `services/business/referrers.mjs`: the referrer profit leaves recoveries out, as the rebate functions do.
- `services/api/collection-read-contract.mjs` and `services/agent-conversations/virtuals.mjs`: `df10:` rows are no charge on the Collection board, so a borrower who paid everything is not Overdue and a write-off row is not "collection today".
- `services/chat/prompt.mjs` (and the chat assets, owned by the main conversation): the assistant reports the remaining loss and the recovery.

App (`apps/pwa/src/**`):
- `loss-figures.ts` (new), `Dashboard.tsx`, `CashWorkspace.tsx`, `ManagementAnalytics.tsx`: write-offs show gross with a "recovered" line only above ฿0, so gross profit − expenses − write-offs + recovered = net profit on screen.
- `LoanRecord.tsx`, `default-loss.ts`: Undo Default is offered from `hasDefaultLoss` (also after a full recovery) and a refused undo says why; "Loss recovered" shows beside the loss, in English and Thai.
- `ChargeRecord.tsx`, `LoanRelated.tsx`: a loss or recovery entry is labelled and has no Edit, Delete or late-charge action (the server refuses them).
- `OfflineViewedRecord.tsx`, `viewed-snapshot.ts`: the saved copy keeps `defaultRecovered`.

The separate correction step (go-ahead C, not run):
- `scripts/database/Post-DefaultRecoveries.py` posts the recoveries of payments received before V174, which the migration deliberately leaves alone. Two live loans are expected; their ids, amounts and dates are run-time `--expect` arguments and are never committed. The runbook is in the [database README](../database/README.md#default-loss-recovery-correction-r243).
- Dry run by default (read-only transaction); `--execute` needs `--private-dir` and `--approval-reference`, and `--backup-reference` in PROD. It posts through `default_recovery_sync`, in one transaction, and rolls back unless the drift was exactly the expected set and the changes are exactly: write-offs net down, recoveries and net profit up, outstanding principal up and cash pool remaining down by the total, with cash held, gross write-offs, payments, the cash ledger and every other row unchanged.
- Tests: `scripts/database/test_post_default_recoveries.py` (arguments, built transaction and receipt states, no database) and `tests/integration/default-recovery-independent.test.mjs` (the transaction on disposable PostgreSQL).

Metabase (go-ahead D, applied 24 December 2026):
- Saved definitions of every changed card and model are kept first, for restore.
- Gross profit including late charges: models 71, 72, 73 and cards 56, 217, 220, 233, 235, 387, 391, 427, 430. Late charges added to received and collections: 237, 426, 430, 431 and model 77. "Today's dues" rule: 252, 381. Overdue from `olap_borrowers_analytics."Overdue Amount"`: 254, 293, 389. Renamed: 64 "Due to date · end of day", 49 and 207 "Available cash pool", 365 "Business cash held". Borrower period cards default to today and the 29 days before it (281 and the others). Partner cards 326, 333, 335 and 401 keep write-offs deducted and say "after write-offs". Cash forecast 366 and 364 start from free cash and show what is owed to the cash holder's account and to referrers; 249 is kept.
- Cards 384, 416 and 430 name the net figure "Write-offs less recoveries" and keep its sign (they took an absolute value, which would have shown a net recovery as a loss). Cards 367 and 368 follow free cash like 364 and 366. The script is `project/scripts/metabase/AlignMeasures.mjs` (`--prepare`, `--trial`, `--apply`, `--verify`, `--rollback`); `build_design.py` and `layout.json` carry the same definitions.
- Cards 306 and 310 list or sum the raw repayment rows and are not changed: a loss and a recovery show there as a principal and interest pair.
- Applied about 13:25Z: 46 cards and models and dashboard 32; the collection stamp is R243. All 191 of 191 dashboard cards answer afterwards.

Muse: not changed here. After A to D are live the main conversation gives the owner one prompt that uses the final filter; the owner applied it on 24 December 2026. Muse published its dashboard v2 (v1 stays restorable) and reported its figures at 21:34 Bangkok; the database and the matching Metabase cards, read at 21:36, gave the same figures. Muse also renamed its per-borrower "Paid today" column to the lane column's label.

Records updated in this batch: [database README](../database/README.md) (V174 to V176 and the correction runbook), [Development changes](../project/Documents/Development_Changes.md) (R243 row), [Release tracker](../project/Documents/Release_Tracker.md) (stale sentence only; state unchanged), [Solution design](../project/Documents/Solution_Design.md), [PWA data model](../project/Documents/PWA_Data_Model_Overview.md), [Read service](../docs/Development_Read_Service.md), and the Data Dictionary business rules of the affected relations and routines.

## Checks
Local rows ran on commit `a589955d` unless stated; database checks used disposable PostgreSQL with synthetic data. The pull request, deployment and correction rows are from the closure (24 December 2026 UTC).

| Command | Result |
| --- | --- |
| `npm run check:docs` | pass, 0 failures, 0 warnings (Dewey) |
| `npm run typecheck`, `npx biome lint` | pass; 1 warning and 1 info that were there before (Byte) |
| `npm test` | 1,739 pass, 0 fail, 1 skipped (Byte) |
| `python3 -m unittest discover -s scripts/database -p "test_*.py"` | 81 run, OK, 2 skipped, which need a lab database (Byte) |
| `Test-CI.ps1` groups migrations (full chain and the V173 upgrade route) and receiving (14 recovery tests) | exit 0 (Byte) |
| Groups phase5 and phase8 | exit 0 on the tree just before the commit (Byte) |
| `phase5-borrower-loan-independent.spec.ts -g R243` | pass on desktop Chromium (Byte) and on iPhone 17 Pro Max WebKit (Chase) |
| Independent review by Chase | no money defect: random payment, write-off, edit, delete and undo sequences kept every invariant; forged loss and recovery rows refused for the app, chat and integration roles; concurrency without double posting; the correction script refused 8 wrong expectations; BCG quadrants unchanged |
| Metabase edits, `AlignMeasures.mjs --trial` (read only, live data) | the edited queries answer and gross profit rises by exactly the late charges |
| `Development checks` run 51583722997 (attempt 2; attempt 1 failed in shard w1 on a stalled package download, no test ran) and `Database migrations` run 51583696634, on PR #514 | Pass; on `main` after the merge `b03612f2` (same tree as `164d852d`): runs 51591315666, 51591315862 and 51591315779 pass |
| DEV: migrations, app and services, figures read back | Pass; see the DEV deployment record below |
| PROD: verified backup, migrations, app and services, read-back | Pass; see the PROD promotion record below. Not done: a signed-in read of PROD screens |
| Correction dry run, then `--execute`, on PROD (two loans) | Pass; posted, read back `already_posted`; see the correction record below |
| Metabase `--apply` and `--verify` | Pass; 46 cards and models and dashboard 32, 191 of 191 dashboard cards answer |
| The database, the Metabase cards and the Muse formulas read in the same minutes and compared | Pass; the same figures at 13:27Z to 13:29Z (the app screens in PROD were not read signed in) |

## Not run
- A signed-in read of the PROD screens: no sanctioned session exists; the owner was asked to look.
- The monthly "Loss recovered this month" rows were read in a browser in English on desktop Chromium only; the Thai text of those rows and the offline record row were checked in the source and unit tests, not rendered.
- The random test did not cover rollover (refused for a loan with a loss) or business expenses.

## Recovery
- Files: the Git baseline before `a589955d`, which is R242 `7e936e6a`.
- Database: migrations are never edited or removed. A rollback is a later tested migration that restores the V173 bodies (V174), the V174 definitions (V175) and the V175 definitions (V176), keeping the appended columns; posted recovery rows stay valid `df10:` rows under the older code (every reader excludes them and the old undo refuses with "no longer matches"). A PROD change needs a verified restorable backup at V173 first.
- Correction of the two loans: undoing it needs a reviewed script or a restore from the backup taken before it; re-running the script is a no-op (`already_posted`).
- App and services: the previous Hosting release and the previous service activation file (pins in the [Environment inventory](../project/Documents/Environment_Inventory.md)). An older app on the new views works, because columns are appended only.
- Metabase: restore the saved definitions of the changed cards and models.
- Muse: restore dashboard v1 from its version history (the owner does this).

Known limits:
- Today's dues: an overdue borrower who pays everything moves to Fully Paid, so that money counts towards today's dues, not "Recovered from overdue".
- Muse's saved boards miss payments recorded after the last capture at about 23:45; the database has the full amounts, so use the app or Metabase for final past-day totals. Muse cannot recalculate the new progress bar for past days.
- A recovery day shows a negative write-off in per-day charts that use the net column; use the gross and recovered columns.
- A payment received before V174 that overpays a written-off loan shows as drift (`default_recovery_drift_v1`) until the correction posts it; editing that payment first posts its recovery as part of the edit, and the correction's dry run then shows no drift for it.
- The guard's recovery branch needs the function privilege, the transaction setting and a row that equals the rule; a setting alone does not authorize a write.
- `Post-DefaultRecoveries.py` records the backup reference but cannot check that the backup can be restored; the operator does that first.
- `reporting_cash_daily` takes longer with many business expenses (95 to 400 ms at 4,000 synthetic expenses, JIT off). Metabase and the correction script read it; the app does not.
- The new views take their locks for about 10.2 s when the migration applies (measured in PROD); after that they answer as before.

## Open questions
None blocks the release. The approved build plan settles that a recovery never raises a rebate and is shared at the partner shares of the payment date, and that the cash check counts unpaid rebates and expenses. For the owner to change later if wanted: "Return on Closed Loans" keeps counting a closed loan's principal loss against its interest.

## Remaining work
- After PROD promotion, a targeted dictionary capture and reconcile (item R243-RECONCILE in the dictionary's `unresolved.yaml`). It needs a read of `loan_manager_prod` metadata through the existing read-only capture route (`scripts/dictionary/capture_postgresql.py production`, then `reconcile_captures.py --postgres-only`), which this closure session did not run. Until then the dictionary text is `business_rules` from the migration source and the five new `default_recovery_*` routines have no record.

## DEV deployment (main session, 24 December 2026 UTC)
Authority: "build, test, and release to prod." Verified backup `dev-refresh-a564bf55a67e4cdc9448169abae56444` at V173 (restore verified). Six-owner window 12:48:04Z to 12:56:33Z, closed. V174 applied in 8.2 s (checksum 923153161), V175 in 6.2 s (-493250550), V176 in 4.1 s (921744083). The ledger of 12 tables was equal before and after; 0 role violations.
- Services: one image for read, command and chat (build `4c5abeaa-9ca5-4860-bbab-4ef1f4580f99`); notify and jobs unchanged. Hosting applied after the services. Versions, digest and activation are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Verification: a GET comparison of all loans and borrowers and the main pages, before and after: every difference is explained by this note.

## PROD promotion record (main session, 24 December 2026 UTC)
Owner instruction: "build, test, and release to prod." Package sha256 `a733318c43e0baa56242f0ef2f5ec8a6279358144f39a73b1a5891d40cfce568`; Hosting receipt sha256 `4ea4718ab3bb95d554cde0f7c8a5cdf274e8ffa4fbf54163b33c9e5285bd5369`.
- Freeze: `main` `b03612f20ad9c6305282b73e83d77a115ce2f6de` (PR #514 merged 13:07:05Z, tree identical to the tested head `164d852d`); baseline R242 `7e936e6a`; schema V173 before.
- Backup: `prod-promotion-3947b0a966ad46ccbf25cca52c29d098` at V173, 13:08:50Z to 13:11:28Z, restore verified (46 tables).
- SQL: V174 to V176 13:16:53Z to 13:18:22Z in one transaction, no owner window, checksums as in DEV; the view locks lasted about 10.2 s. The ledger was equal before and after.
- Services: images 13:20:01Z to 13:20:38Z, saved plan 0 add, 3 change, 0 destroy; build `e9886907-2d59-4c68-8fbd-ca57a907f94c`; notify and jobs unchanged. A first image build `8eb88314` failed its self-test on private file modes in the clone and pushed nothing.
- Hosting: 13:21:28Z to 13:22:20Z.
- Verification: the read, command and chat services and both origins serve R243; the revisions, digests and versions, with the rollback values, are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Not verified: a signed-in read of PROD screens (no sanctioned session; the owner was asked to look).
- Evidence (private): the operator bucket; no loan, borrower or balance figure is kept in the repository.

## Correction record (main session, 24 December 2026 UTC)
Owner scope: "correct the two loans too". Verified backup `prod-promotion-a254480008374b6e8d80074a1a51c69e` at V176, 13:24:19Z to 13:26:56Z, restore verified. `scripts/database/Post-DefaultRecoveries.py`: dry run, then posted 13:27:31Z for 2 loans, status posted, read back `already_posted`; every total moved exactly as the script requires and cash was unchanged. The database, the Metabase cards and the Muse formulas then gave the same figures (13:27Z to 13:29Z). The receipt is private; loan ids and amounts are not recorded in the repository.

## Metabase record (main session, 24 December 2026 UTC)
`AlignMeasures.mjs --apply` about 13:25Z: 46 cards and models and dashboard 32; the collection stamp is R243; `--verify` read 191 of 191 dashboard cards.

## Tag record
Tag `R243` on `b03612f20ad9c6305282b73e83d77a115ce2f6de`, created by the Release tag workflow ([run 51595008475](https://github.com/welct0407/MW-Credit-App/actions/runs/51595008475)).

## Closure records
R243 Released, R244 Open (next unused R245). Component versions rendered from the tag: PWA frontend, read, command and chat services, database schema (V176) and Metabase reports changed. Deleted, outside the retention window, with links repointed to `b03612f2`: `integration-agent/Change Logs/CHANGE_NOTES_R240_CHAT_SUMMARY_ROLES_2026-12-23.md`.
