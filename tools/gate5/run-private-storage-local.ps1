param(
  [switch]$Run,
  [string]$CombinedRepo,
  [string]$Gate1RunnerSha256,
  [string]$Gate1CheckSha256,
  [string]$Gate1InputsSha256,
  [string]$Gate1CliSha256,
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
$gate1Source = Join-Path $gate1 'browser-source'
$gate1Db = Join-Path $gate1Source 'packages\db'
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
if ($Gate1InputsSha256 -notmatch '^[0-9a-fA-F]{64}$') {
  throw 'Gate 1 owner-approved source-input SHA-256 is missing'
}
# Gate 1's copied browser-source has no Git metadata. Pin every file its
# standalone runner reads to make a result attributable to that source.
function Get-Gate1SourceInputFiles {
  $inputFiles = @(
    @{ Path = (Join-Path $gate1Db 'seed.sql'); Key = 'browser-source/packages/db/seed.sql' },
    @{ Path = (Join-Path $gate1Source 'apps\web\package.json'); Key = 'browser-source/apps/web/package.json' },
    @{ Path = (Join-Path $gate1Source 'pnpm-lock.yaml'); Key = 'browser-source/pnpm-lock.yaml' },
    @{ Path = (Join-Path $labs 'envoi-gate1-orphan-disposable\seed-fixture.sql'); Key = 'orphan/seed-fixture.sql' },
    @{ Path = (Join-Path $labs 'envoi-gate1-orphan-disposable\supabase\config.toml'); Key = 'orphan/supabase/config.toml' }
  )
  foreach ($directory in @('migrations', 'templates')) {
    $root = Join-Path $gate1Db $directory
    if (-not (Test-Path -LiteralPath $root -PathType Container)) {
      throw "Gate 1 $directory input directory is missing"
    }
    if (((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      throw "Gate 1 $directory input directory is linked"
    }
    $files = @(Get-ChildItem -LiteralPath $root -Recurse -File)
    if ($files.Count -eq 0) { throw "Gate 1 $directory input directory is empty" }
    foreach ($file in $files) {
      if (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Gate 1 $directory contains a linked input"
      }
      $relative = [IO.Path]::GetRelativePath($gate1Db, $file.FullName).Replace('\', '/')
      $inputFiles += @{ Path = $file.FullName; Key = "browser-source/packages/db/$relative" }
    }
  }
  return $inputFiles
}
function Get-Gate1SourceInputHash($files) {
  $manifest = foreach ($entry in ($files | Sort-Object Key -CaseSensitive)) {
    if (-not (Test-Path -LiteralPath $entry.Path -PathType Leaf)) {
      throw "Gate 1 source input is missing: $($entry.Key)"
    }
    if (((Get-Item -LiteralPath $entry.Path).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      throw "Gate 1 source input is linked: $($entry.Key)"
    }
    "$($entry.Key)`t$((Get-FileHash -LiteralPath $entry.Path -Algorithm SHA256).Hash.ToLowerInvariant())"
  }
  $manifestBytes = [Text.Encoding]::UTF8.GetBytes(($manifest -join "`n") + "`n")
  return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($manifestBytes))
}
$inputFiles = @(Get-Gate1SourceInputFiles)
$actualInputs = Get-Gate1SourceInputHash $inputFiles
Write-Output "Gate 1 source inputs: $($inputFiles.Count) files; SHA-256: $actualInputs"
if ($actualInputs -ne $Gate1InputsSha256) {
  throw 'Gate 1 source migrations, templates, seed, config or package inputs changed'
}
$gate1Cli = 'C:\Users\Rachel\AppData\Local\npm-cache\_npx\8dfcd2bd07ab3cbd\node_modules\supabase\bin\supabase.exe'
if ($Gate1CliSha256 -notmatch '^[0-9a-fA-F]{64}$' -or
    -not (Test-Path -LiteralPath $gate1Cli -PathType Leaf)) {
  throw 'Gate 1 standalone CLI or its owner-approved SHA-256 is missing'
}
if (((Get-Item -LiteralPath $gate1Cli).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'Gate 1 standalone CLI is linked'
}
$cliHash = (Get-FileHash -LiteralPath $gate1Cli -Algorithm SHA256).Hash
if ($cliHash -ne $Gate1CliSha256) { throw 'Gate 1 standalone CLI differs from its owner-approved SHA-256' }
$cliVersion = & $gate1Cli --version
if ($LASTEXITCODE -ne 0 -or $cliVersion -ne '2.84.2') { throw 'Gate 1 standalone CLI version is not 2.84.2' }
Write-Output "gate1_standalone_cli=$cliVersion sha256=$cliHash"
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
$trialsBefore = @(Get-ChildItem -LiteralPath $gate1 -Directory -Filter 'gate1-media-*' | Select-Object -ExpandProperty Name)
$gate1Exit = 1
try {
  & $gate1Runner
  $gate1Exit = $LASTEXITCODE
} finally {
  $newTrials = @(Get-ChildItem -LiteralPath $gate1 -Directory -Filter 'gate1-media-*' |
    Where-Object { $_.Name -notin $trialsBefore })
  if ($newTrials.Count -ne 1 -or $newTrials[0].Name -notmatch '^gate1-media-\d{14}$') {
    throw 'Expected exactly one newly created named Gate 1 trial directory for scoped cleanup'
  }
  $trial = $newTrials[0]
  $trialPath = [IO.Path]::GetFullPath($trial.FullName)
  if (-not $trialPath.StartsWith(([IO.Path]::GetFullPath($gate1) + [IO.Path]::DirectorySeparatorChar),
      [StringComparison]::OrdinalIgnoreCase) -or
      ($trial.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw 'Refusing linked or out-of-scope Gate 1 trial cleanup'
  }
  $remaining = @(docker ps -a --format '{{.Names}}' --filter "name=$($trial.Name)")
  if ($LASTEXITCODE -ne 0 -or $remaining.Count -ne 0) {
    throw 'Named Gate 1 trial containers remain; trial directory retained for inspection'
  }
  Remove-Item -LiteralPath $trialPath -Recurse -Force
  if (Test-Path -LiteralPath $trialPath) { throw 'Named Gate 1 trial directory remains' }
  Write-Output "gate1_trial_cleanup=$($trial.Name) absent; named_containers=0"
}
if ($gate1Exit -ne 0) { throw 'Gate 1 standalone private Storage check failed' }
$afterCliVersion = & $gate1Cli --version
if ($LASTEXITCODE -ne 0 -or
    (Get-FileHash -LiteralPath $gate1Cli -Algorithm SHA256).Hash -ne $Gate1CliSha256 -or
    $afterCliVersion -ne $cliVersion) {
  throw 'Gate 1 standalone CLI changed during the Storage run'
}
$afterFiles = @(Get-Gate1SourceInputFiles)
if ($afterFiles.Count -ne $inputFiles.Count -or
    (Get-Gate1SourceInputHash $afterFiles) -ne $Gate1InputsSha256) {
  throw 'Gate 1 source inputs changed during the standalone Storage run'
}
Write-Output 'gate1_standalone_storage=passed'
Write-Output 'gate1_elapsed_bearer_expiry=unrun; gate1_physical_object_deletion=unrun'

# Gate 2 runs against the coordinator-supplied combined source in a second,
# fresh stack with Storage API enabled. The existing runner removes its named
# Auth directory and containers in finally even when Playwright fails.
& $combinedRunner -Spec 'gate2-screening-storage.spec.ts'
if ($LASTEXITCODE -ne 0) { throw 'Gate 2 combined private Storage check failed' }
Write-Output 'gate2_combined_storage=passed'
