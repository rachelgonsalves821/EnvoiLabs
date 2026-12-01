param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

# Source-only preflight for the separately pinned fictional full journey.
# This script never starts Auth, the app, a browser, a provider or Docker.
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath($Repo)
$head = (& git -C $repoRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -ne $ExpectedSourceCommit) {
  throw 'IT-2.1 source differs from the reviewed full commit'
}
$migrations = @(Get-ChildItem -LiteralPath (Join-Path $repoRoot 'packages\db\migrations') `
  -Filter '*.sql' -File)
if ($migrations.Count -ne 139) { throw 'IT-2.1 exact 139 migration count differs' }
foreach ($version in @('20261124007100', '20261124015100', '20261124018900',
    '20261124019100', '20261124019500', '20261124020300',
    '20261124021500', '20261124021600', '20261124021700',
    '20261124021800', '20261124021900', '20261124022000',
    '20261124022100', '20261124022200', '20261124022300')) {
  if (@($migrations | Where-Object Name -Like "${version}_*").Count -ne 1) {
    throw "IT-2.1 named migration absent or duplicated: $version"
  }
}
$spec = Join-Path $repoRoot 'apps\web\e2e\gate2-marketplace.spec.ts'
if (-not (Test-Path -LiteralPath $spec -PathType Leaf) -or
    (Get-FileHash -LiteralPath $spec -Algorithm SHA256).Hash -ne
      $ExpectedSpecHash.ToUpperInvariant()) {
  throw 'IT-2.1 full fixture differs from the reviewed test blob'
}
$dirty = @(& git -C $repoRoot status --porcelain -- apps/web/app `
  apps/web/components apps/web/server apps/web/e2e/support `
  apps/web/e2e/gate2-marketplace.spec.ts playwright.config.ts `
  packages/contracts/src packages/core/src packages/db/src `
  packages/db/migrations packages/db/seed.sql packages/db/templates `
  packages/db/scripts/auth-test-config.toml packages/services/src packages/ai/src `
  pnpm-lock.yaml)
if ($LASTEXITCODE -ne 0 -or $dirty.Count -ne 0) {
  throw 'IT-2.1 runtime, database, test or lockfile differs from the pinned source'
}
$source = Get-Content -LiteralPath $spec -Raw
foreach ($marker in @('createServerClient', 'approve_gate2_marketplace_scope',
    'read_gate2_marketplace_scope_draft',
    'unapprovedScope.readApprovedScope(study.data.id)).toBeNull()',
    'await approveFixtureScope(study.data.id)')) {
  if (-not $source.Contains($marker)) {
    throw "IT-2.1 current AAL2 approval fixture marker missing: $marker"
  }
}
& (Join-Path $PSScriptRoot 'check-walkthrough-selection.ps1') `
  -Mode full-typed -Repo $repoRoot
Write-Output "IT-2.1 exact 139 source-only guard passed: $head"
Write-Output "spec=$($ExpectedSpecHash.ToUpperInvariant()) lock=$((Get-FileHash -LiteralPath (Join-Path $repoRoot 'pnpm-lock.yaml') -Algorithm SHA256).Hash)"
Write-Output 'No Auth, database, app, browser or provider started'
