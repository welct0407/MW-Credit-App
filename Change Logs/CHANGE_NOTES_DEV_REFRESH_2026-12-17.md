# Change notes — DEV database refresh from PROD, 17 December 2026

## Purpose
The owner asked on 17 December 2026 for `loan_manager_dev` to be refreshed from PROD (approval reference `owner 2026-12-17: refresh DEV from PROD (data only)`), following the [refresh runbook](../project/Documents/Rules/Development_Refresh_Runbook.md), steps 1 to 8 including 7a. Scope: the database only. DEV code and configuration were not deployed; the owner treated the time of the request as the quiet window.

## Changes
- Live DEV `loan_manager_dev` on `clever-oasis-508610-n7` / `mw-credit-pg-20261017` (system identifier `7685391508477894672`) was replaced with the PROD snapshot observed at 13:13:57Z (V169), using `pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error -1`. The PROD notification rows were deleted (`pwa_push_subscriptions` 6, `pwa_notification_deliveries` 1,409), then owners and privileges were reconciled back to the DEV snapshot. The [Environment inventory](../project/Documents/Environment_Inventory.md) DEV database row records the references.
- The DEV test Partner `claude-dev-test` was written again (AI Reviewer true) inside a ledger-owner window (step 7a; see Open questions).
- The three DEV schedulers were paused for the replacement and re-enabled by a Terraform apply of the `dev` stack. The plan showed only the three `paused` attributes, and the re-plan showed no changes.
- [Refresh runbook](../project/Documents/Rules/Development_Refresh_Runbook.md): step 7a now opens a `mw_ledger_owner_dev` window around `Ensure-DevTestPartner.sql`, step 6 gives the 13-to-25-minute restore range, step 8 names the Terraform runner and `init`, and History records this run.
- PROD was only read, for the snapshot through `Backup-ProductionPromotion.py`. No PROD write, no notification send, no bucket object copied, no schema change and no service activation.

## Checks
| Command | Result |
| --- | --- |
| Step 1 readings, DEV and PROD | Both V169, 169 rows, history md5 `e1080a07…` equal, no checksum difference; newest file `V169__partner_theme_colour.sql`; DEV had 2 idle command-service sessions, 1 subscription and 220 deliveries; PROD had 6 subscriptions and 1,409 deliveries; DEV schedulers were all `ENABLED` |
| `Refresh-DevCatalog.py snapshot --identity read --fingerprints` | 368 objects, 224 triggers, 169 Flyway rows, 45 tables; `_prod` appears only as `postgres` memberships with inherit and set false, never as an owner or grantee |
| `application-role-cli.mjs --action plan` | 604 statements (the full idempotent set), 0 violations; after the refresh the same set of 604 statements in a different order, 0 violations |
| `configure-dev-read-role.py` | No statements, before and after (identical output) |
| `Backup-ProductionPromotion.py --environment development --expected-version 169` | Restore passed, 45 table fingerprints match, sha256 `e1af83ad3f05ec6d5483d57e9419c4a0b13024fde30589c5ef55626e8c989413`, `dev-backups/dev-refresh-2f532b28782946d887edfecb057449dd/` |
| `Backup-ProductionPromotion.py --expected-version 169` (PROD snapshot) | Observed 13:13:57Z; restore passed, 45 table fingerprints match, sha256 `8d94f18acbdd5b3ab1b936245d7aee73ccd5e1b2f06d73d9497768c1569887f2`, `prod-backups/prod-promotion-04a70ab2e30e4bc2856662faa197cf82/`; 1,735 TOC entries, schemas `agent_audit`, `assessment_lab`, `monitoring`, extension `pg_stat_statements` |
| Step 4 rehearsal, PostgreSQL 18 lab (`lab-prepare`: 53 statements, 28 roles) | PROD dump restored in 2 s; deletes 1,409 and 6; reconcile 75 owner and 956 privilege statements, residual 0; compare: catalog and fingerprints equal; `Test-TriggerOrder` and `Test-RowChanges` pass. Rollback rehearsal with the DEV dump: 75 owner and 930 privilege statements, residual 0, compare equal. Cluster destroyed |
| Step 5 quiesce | DEV schedulers paused; 2 idle command-service sessions terminated, none returned after 20 s or before the restore |
| `owner-authority-cli.mjs prepare` (six DEV owners) | `authority-prepared` 13:18:16Z, record `owner-authority-dev-prepare-a2646a8e-4351-4927-b694-27046cbbe2f0` |
| Live `pg_restore` | Exit 0, empty log, 13:18:36Z to 13:41:41Z (23 minutes over the IAP tunnel) |
| `reconcile --identity admin --window-owner` ×6, dry run, then `--apply` | Dry run 13:41:55Z: 75 owner and 930 privilege statements, residual 0, nothing committed. Apply 13:46:33Z to 13:51:03Z: same counts, committed |
| `Invoke-Flyway.ps1 -Environment development -Command validate` | `validationSuccessful: true`, 170 validated, 0 invalid; no migration pending |
| `owner-authority-cli.mjs restore` | `authority-restored` 13:51:42Z on the first attempt |
| Step 7 `compare --identity read --prod-baseline` | Catalog equal (0 differences of any kind), fingerprints equal to PROD, both notification tables empty |
| DEV read and command `/health`, unauthenticated `/api/session`; chat `/health` | 200 and 401 on read and command; chat 200; `https://dev-lm.mw-credit.com/` 200 |
| Step 7a `Ensure-DevTestPartner.sql` | First run (outside a window): `permission denied for function sync_cash_ledger`, rolled back. Second run inside the `mw_ledger_owner_dev` window (record `owner-authority-dev-prepare-65d2f975-9c90-4f41-8d86-3a44744586d0`, 13:53:44Z to 13:53:51Z, restored): `claude-dev-test written`; row reads `Test`, AI Reviewer true. No owner role keeps CREATE on `public`, and no DEV owner window membership stays elevated |
| `Invoke-Terraform.ps1 -Stack dev` init, plan, apply, re-plan | Plan 0 add, 3 change (`paused` true to false), 0 destroy; apply 13:55:21Z to 13:55:38Z; re-plan no changes; the three DEV schedulers `ENABLED` |
| First dispatcher tick | `mw-credit-app-notify-dev` request 200 at 13:56Z; 0 deliveries, 0 subscriptions |
| First hourly job | `recent-analytics` run `hour:21` (business date 17 December) completed 14:00:04Z, 2 results; still 0 deliveries at 14:02Z; no ERROR log on the DEV jobs or notify services since 13:55Z |

Wall-clock (UTC): preflight 13:09; baselines and DEV backup 13:10 to 13:14; PROD snapshot 13:14 to 13:17; rehearsal 13:17 to 13:18; quiesce 13:18; replace 13:18 to 13:52 (restore 23 min, reconcile 9 min); verify and 7a 13:52 to 13:54; Terraform 13:55; records 13:57.

## Not run
The owner's sign-in on the DEV PWA and re-enabling DEV notifications on each device are left to the owner. No synthetic write test (not requested). No database CI or browser suite: no migration, SQL test or application code changed.

## Recovery
Run step 6 of the runbook with the DEV dump in `gs://mw-credit-operator-private-737787224638/dev-backups/dev-refresh-2f532b28782946d887edfecb057449dd/` (without the two notification deletes), then step 7 against the pre-refresh snapshot in the evidence folder `gs://mw-credit-operator-private-737787224638/dev-backups/dev-refresh-20261217-evidence/`. The rollback rehearsal of this run ended equal.

## Open questions
None. One lesson is now in the runbook: inserting a Partner fires `expense_partner_changed`, whose expense recalculation calls the ledger definer `sync_cash_ledger`, which `postgres` cannot execute outside the owner window. Step 7a therefore runs inside a `mw_ledger_owner_dev` window. The ACL is unchanged from before the refresh.

## Remaining work
- Owner: open the DEV PWA on each DEV device and re-enable notifications (the PROD subscriptions were removed, and so was DEV's own subscription).
- Owner: no DEV test-session token step is needed. `mw-credit-app-dev-claude-test-session` already has an enabled version (created 25 October 2026), and the refresh does not touch it.
