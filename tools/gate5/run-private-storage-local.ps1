param(
  [switch]$Run,
  [string]$CombinedRepo,
  [string]$Gate1RunnerSha256,
  [string]$Gate1CheckSha256,
  [string]$Gate2SpecSha256
)
$ErrorActionPreference = 'Stop'
if (-not $Run) {
  Write-Output 'Private Storage checks disabled. Supply -Run with an exact integrated checkout and owner hashes.'
  exit 0
}

$labs = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
if (-not $CombinedRepo -or -not [IO.Path]::IsPathRooted($CombinedRepo)) {
  throw 'An absolute, isolated combined checkout is required'
}
$combined = [IO.Path]::GetFullPath($CombinedRepo)
if (-not $combined.StartsWith($labs + [IO.Path]::DirectorySeparatorChar,
    [StringComparison]::OrdinalIgnoreCase) -or
    -not (Test-Path -LiteralPath (Join-Path $combined '.git'))) {
  throw 'Combined checkout must be a Git worktree inside the Labs workspace'
}
$gate1 = Join-Path $labs 'EnvoiLabs-gate1-transcript-standalone-check'
$gate1Runner = Join-Path $gate1 'run-private-storage.ps1'
$gate1Check = Join-Path $gate1 'check-private-storage.mjs'
$gate2Spec = Join-Path $combined 'apps\web\e2e\gate2-screening-storage.spec.ts'
$combinedRunner = Join-Path $combined 'tools\gate5\run-report-local.ps1'
foreach ($entry in @(
    @{ Path = $gate1Runner; Expected = $Gate1RunnerSha256; Name = 'Gate 1 runner' },
    @{ Path = $gate1Check; Expected = $Gate1CheckSha256; Name = 'Gate 1 checker' },
    @{ Path = $gate2Spec; Expected = $Gate2SpecSha256; Name = 'Gate 2 HTTP fixture' }
  )) {
  if (-not (Test-Path -LiteralPath $entry.Path -PathType Leaf) -or
      $entry.Expected -notmatch '^[0-9a-fA-F]{64}$') {
    throw "$($entry.Name) or its exact owner-approved SHA-256 is missing"
  }
  $actual = (Get-FileHash -LiteralPath $entry.Path -Algorithm SHA256).Hash
  if ($actual -ne $entry.Expected) { throw "$($entry.Name) differs from its owner-approved SHA-256" }
  Write-Output "$($entry.Name) SHA-256: $actual"
}
if (-not (Test-Path -LiteralPath $combinedRunner -PathType Leaf) -or
    -not (Select-String -LiteralPath $combinedRunner -Pattern "gate2-screening-storage.spec.ts" -Quiet)) {
  throw 'The combined source does not contain the Gate 5 Storage-enabled disposable runner'
}
$head = & git -C $combined rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') {
  throw 'Combined source SHA is unavailable'
}
$dirty = @(& git -C $combined status --porcelain)
if ($LASTEXITCODE -ne 0 -or $dirty.Count -ne 0) {
  throw 'Combined checkout must be clean before source-attributed Storage checks'
}
Write-Output "combined_source=$head"

# The Gate 1 owner entrypoint owns its separate seeded disposable stack and
# checks its own named-container teardown. Its result is never attributed to
# the combined checkout above.
& $gate1Runner
if ($LASTEXITCODE -ne 0) { throw 'Gate 1 standalone private Storage check failed' }
Write-Output 'gate1_standalone_storage=passed'

# Gate 2 runs against the coordinator-supplied combined source in a second,
# fresh stack with Storage API enabled. The existing runner removes its named
# Auth directory and containers in finally even when Playwright fails.
& $combinedRunner -Spec 'gate2-screening-storage.spec.ts'
if ($LASTEXITCODE -ne 0) { throw 'Gate 2 combined private Storage check failed' }
Write-Output 'gate2_combined_storage=passed'
