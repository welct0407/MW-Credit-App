[CmdletBinding()]
param(
    # One entry point for local pre-push verification and GitHub Actions.
    # Without -Group every stage runs in sequence, as before. GitHub Actions
    # runs the four groups as parallel jobs; each group owns its own disposable
    # clusters, so the groups share no state. Every group runs on Windows and
    # Linux; only the migrations group uses a different (Python) driver on Linux.
    # PostgreSQL refuses to run as root: on Linux run as an unprivileged user.
    [ValidateSet('all','migrations','receiving','phase5','phase8')]
    [string]$Group = 'all'
)
$ErrorActionPreference = 'Stop'
function Test-Selected([string]$Name) { $Group -eq 'all' -or $Group -eq $Name }

if (-not $IsWindows -and (Test-Selected 'migrations')) {
    # Linux migration route: Test-MigrationsCloud.py adapts the same concurrency
    # suites and also owns the schema-rebuild and checksum-tamper proofs.
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py"
    if ($LASTEXITCODE) { throw 'Cloud disposable migration checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 19 --pre-sql scripts/database/Test-R005-Before.sql --sql scripts/database/Test-OpeningIncludedCrud.sql --sql-only
    if ($LASTEXITCODE) { throw 'Historical opening CRUD checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 22 --pre-sql scripts/database/Test-AccountOpeningBeforeV23.sql --sql scripts/database/Test-AccountOpeningCrud.sql --sql-only
    if ($LASTEXITCODE) { throw 'Account opening attribution checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 68 --pre-sql scripts/database/Test-DefaultChargeBeforeV69.sql --sql scripts/database/Test-DefaultChargeUpgrade.sql --sql-only
    if ($LASTEXITCODE) { throw 'Legacy default charge upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 69 --pre-sql scripts/database/Test-DefaultRepaymentBeforeV70.sql --sql scripts/database/Test-DefaultRepaymentUpgrade.sql --sql-only
    if ($LASTEXITCODE) { throw 'Legacy default repayment upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 110 --pre-sql scripts/database/Test-PayerName-Before.sql --sql scripts/database/Test-PayerName.sql --sql-only
    if ($LASTEXITCODE) { throw 'V111 payer name upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 131 --pre-sql scripts/database/Test-LateCharges-Before.sql --sql scripts/database/Test-LateCharges.sql --sql-only
    if ($LASTEXITCODE) { throw 'V132 late charge upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 9 --pre-sql scripts/database/Test-WriteOffLegacyPair-Before.sql --sql scripts/database/Test-WriteOffLegacyPair.sql --sql-only
    if ($LASTEXITCODE) { throw 'V130 legacy loss pair checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 143 --pre-sql scripts/database/Test-PaidDate-Before.sql --sql scripts/database/Test-PaidDate.sql --sql-only
    if ($LASTEXITCODE) { throw 'V144 paid date upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 144 --pre-sql scripts/database/Test-PaidDateOrder-Before.sql --sql scripts/database/Test-PaidDateOrder.sql --sql-only
    if ($LASTEXITCODE) { throw 'V145 paid date order upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 154 --pre-sql scripts/database/Test-RebateSettlement-Before.sql --sql scripts/database/Test-RebateSettlementUpgrade.sql --sql-only
    if ($LASTEXITCODE) { throw 'V155 rebate settlement upgrade checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 162 --pre-sql scripts/database/Test-ReportingReaderBorrowers-Before.sql --sql scripts/database/Test-ReportingReaderBorrowers.sql --sql-only
    if ($LASTEXITCODE) { throw 'V163 reporting reader Borrowers checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 163 --pre-sql scripts/database/Test-ReportingReaderProposals-Before.sql --sql scripts/database/Test-ReportingReaderProposals.sql --sql-only
    if ($LASTEXITCODE) { throw 'V164 reporting reader proposals checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 164 --pre-sql scripts/database/Test-GrossInterest-Before.sql --sql scripts/database/Test-GrossInterest.sql --sql-only
    if ($LASTEXITCODE) { throw 'V165 gross interest restatement checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 167 --pre-sql scripts/database/Test-PrincipalReturned-Before.sql --sql scripts/database/Test-PrincipalReturned.sql --sql-only
    if ($LASTEXITCODE) { throw 'V168 principal returned restatement checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 168 --pre-sql scripts/database/Test-ThemeColour-Before.sql --sql scripts/database/Test-ThemeColour.sql --sql-only
    if ($LASTEXITCODE) { throw 'V169 theme colour checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 169 --pre-sql scripts/database/Test-BorrowerIgAccounts-Before.sql --sql scripts/database/Test-BorrowerIgAccounts.sql --sql-only
    if ($LASTEXITCODE) { throw 'V170 and V171 Instagram accounts checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 172 --pre-sql scripts/database/Test-AgentIgAccounts-Before.sql --sql scripts/database/Test-AgentIgAccounts.sql --sql-only
    if ($LASTEXITCODE) { throw 'V173 agent Instagram accounts checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 173 --pre-sql scripts/database/Test-MeasureAlignment-Before.sql --sql scripts/database/Test-MeasureAlignment.sql --sql-only
    if ($LASTEXITCODE) { throw 'V174 to V176 recovery and measure alignment checks failed' }
    & python3 "$PSScriptRoot/Test-MigrationsCloud.py" --pre-target 176 --pre-sql scripts/database/Test-BalanceAdjustment-Before.sql --sql scripts/database/Test-BalanceAdjustment.sql --sql-only
    if ($LASTEXITCODE) { throw 'V177 balance adjustment category checks failed' }
}

if ($IsWindows -and (Test-Selected 'migrations')) {
# Test-Migrations creates and stops its own loopback-only disposable PostgreSQL.
& "$PSScriptRoot/Test-Migrations.ps1" -TestSqlFile scripts/database/Test-StatementBatch.sql -BusinessExpensesConcurrency -ExpenseReimbursementConcurrency -PaymentCrudConcurrency -ReceiptDeleteConcurrency -InterestReallocationConcurrency -CorePaymentConcurrency -AtomicLoanCloseConcurrency -ChargeGenerationConcurrency -DefaultLoanConcurrency

# DB-SCHEMA-01: committed database/current/public-functions.sql must match a fresh
# rebuild (own disposable cluster; MW_WRITE_PUBLIC_FUNCTIONS=1 rewrites it instead).
& "$PSScriptRoot/Update-PublicFunctions.ps1"

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 19 -PreMigrationSqlFile scripts/database/Test-R005-Before.sql -TestSqlFile scripts/database/Test-OpeningIncludedCrud.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 22 -PreMigrationSqlFile scripts/database/Test-AccountOpeningBeforeV23.sql -TestSqlFile scripts/database/Test-AccountOpeningCrud.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 68 -PreMigrationSqlFile scripts/database/Test-DefaultChargeBeforeV69.sql -TestSqlFile scripts/database/Test-DefaultChargeUpgrade.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 69 -PreMigrationSqlFile scripts/database/Test-DefaultRepaymentBeforeV70.sql -TestSqlFile scripts/database/Test-DefaultRepaymentUpgrade.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 110 -PreMigrationSqlFile scripts/database/Test-PayerName-Before.sql -TestSqlFile scripts/database/Test-PayerName.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 131 -PreMigrationSqlFile scripts/database/Test-LateCharges-Before.sql -TestSqlFile scripts/database/Test-LateCharges.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 9 -PreMigrationSqlFile scripts/database/Test-WriteOffLegacyPair-Before.sql -TestSqlFile scripts/database/Test-WriteOffLegacyPair.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 143 -PreMigrationSqlFile scripts/database/Test-PaidDate-Before.sql -TestSqlFile scripts/database/Test-PaidDate.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 144 -PreMigrationSqlFile scripts/database/Test-PaidDateOrder-Before.sql -TestSqlFile scripts/database/Test-PaidDateOrder.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 154 -PreMigrationSqlFile scripts/database/Test-RebateSettlement-Before.sql -TestSqlFile scripts/database/Test-RebateSettlementUpgrade.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 162 -PreMigrationSqlFile scripts/database/Test-ReportingReaderBorrowers-Before.sql -TestSqlFile scripts/database/Test-ReportingReaderBorrowers.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 163 -PreMigrationSqlFile scripts/database/Test-ReportingReaderProposals-Before.sql -TestSqlFile scripts/database/Test-ReportingReaderProposals.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 164 -PreMigrationSqlFile scripts/database/Test-GrossInterest-Before.sql -TestSqlFile scripts/database/Test-GrossInterest.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 167 -PreMigrationSqlFile scripts/database/Test-PrincipalReturned-Before.sql -TestSqlFile scripts/database/Test-PrincipalReturned.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 168 -PreMigrationSqlFile scripts/database/Test-ThemeColour-Before.sql -TestSqlFile scripts/database/Test-ThemeColour.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 169 -PreMigrationSqlFile scripts/database/Test-BorrowerIgAccounts-Before.sql -TestSqlFile scripts/database/Test-BorrowerIgAccounts.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 173 -PreMigrationSqlFile scripts/database/Test-MeasureAlignment-Before.sql -TestSqlFile scripts/database/Test-MeasureAlignment.sql

& "$PSScriptRoot/Test-Migrations.ps1" -PreMigrationTarget 176 -PreMigrationSqlFile scripts/database/Test-BalanceAdjustment-Before.sql -TestSqlFile scripts/database/Test-BalanceAdjustment.sql
}

if (Test-Selected 'receiving') {
# Phase 4 receiving and true nonsuperuser maintenance proof use separate owned clusters.
& "$PSScriptRoot/../../tests/integration/Run-PaymentPhase4.ps1"
if($LASTEXITCODE){throw 'Phase 4 receiving integration checks failed'}
& "$PSScriptRoot/../rehearsal/Run-ApplicationRoleOperatorProof.ps1" -MaintenanceProof -MaintenanceTarget 83
if($LASTEXITCODE){throw 'Existing-package V83 operator maintenance proof failed'}
& "$PSScriptRoot/../rehearsal/Run-ApplicationRoleOperatorProof.ps1" -MaintenanceFailureProof -MaintenanceTarget 83
if($LASTEXITCODE){throw 'Existing-package operator failure cleanup proof failed'}

# Unified amount-first PWA and preserved legacy routes use an owned disposable cluster.
& "$PSScriptRoot/../../tests/integration/Run-UnifiedReceiving.ps1"
if($LASTEXITCODE){throw 'Unified receiving integration checks failed'}
}

if (Test-Selected 'phase5') {
# Phase 5 reuses the maintained borrower and populated-journal upgrade fixtures.
& "$PSScriptRoot/../../tests/integration/Run-Phase5.ps1"
if($LASTEXITCODE){throw 'Phase 5 borrower integration checks failed'}
& "$PSScriptRoot/../../tests/integration/Run-Phase5.ps1" -JournalOnly
if($LASTEXITCODE){throw 'Phase 5 populated journal and operation integration checks failed'}

# Historical anchor compatibility stays populated83-to84; management runs its own isolated upgrade family.
& "$PSScriptRoot/../../tests/integration/Run-Phase5.ps1" -AnchorOnly
if($LASTEXITCODE){throw 'Phase 5 populated anchor compatibility checks failed'}
& "$PSScriptRoot/../../tests/integration/Run-Phase5.ps1" -ManagementOnly
if($LASTEXITCODE){throw 'Phase 6 management integration checks failed'}
& "$PSScriptRoot/../../tests/integration/Run-Phase5.ps1" -SettingsOnly
if($LASTEXITCODE){throw 'V92 editable settings integration checks failed'}
}

if (Test-Selected 'phase8') {
# R053 covers request-driven push, V89 agent RPCs and true three-owner restoration.
& "$PSScriptRoot/../../tests/integration/Run-Phase8.ps1" -R053
if($LASTEXITCODE){throw 'R053 notification/jobs and agent receipt RPC checks failed'}
# R091: the native source-operation route (V90, dropped by V107) and its phase8 mode are retired.
& "$PSScriptRoot/../../tests/integration/Run-Phase8.ps1" -AgentReadsOnly
if($LASTEXITCODE){throw 'R053 native read column/type/ACL checks failed'}
& "$PSScriptRoot/../../tests/integration/Run-R053OperatorIndependent.ps1" -AgentReceipts
if ($LASTEXITCODE) { throw "R053 DEV operator proof failed" }
& "$PSScriptRoot/../../tests/integration/Run-R053OperatorIndependent.ps1" -Production -AgentReceipts
if($LASTEXITCODE){throw 'R053 nonsuperuser operator/restoration checks failed'}
& "$PSScriptRoot/../../tests/integration/Run-R053OperatorIndependent.ps1" -LedgerOwner
if($LASTEXITCODE){throw 'V93 ledger-owner nonsuperuser migration/authority checks failed'}
}
