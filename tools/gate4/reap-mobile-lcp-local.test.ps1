param([switch]$Run)

$ErrorActionPreference = 'Stop'
if (-not $Run) { throw 'Explicit -Run is required for the file-only recovery test.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$root = [IO.Path]::GetFullPath((Join-Path $repo 'apps\web\.next\gate4-stack'))
$markerPath = Join-Path $root 'recovery.json'
$projectId = 'gate4-perf-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$target = [IO.Path]::GetFullPath((Join-Path $root $projectId))
if (-not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or
    -not $root.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
    (Test-Path -LiteralPath $markerPath) -or (Test-Path -LiteralPath $target)) {
  throw 'An existing recovery marker or unexpected test target prevents the file-only test.'
}
$reaper = Join-Path $PSScriptRoot 'reap-mobile-lcp-local.ps1'
$testOwner = Get-Process -Id $PID
$base = [ordered]@{
  projectId = $projectId
  target = $target
  supabaseCli = 'deliberately-missing-supabase.CMD'
  sourceCommit = 'a' * 40
  buildId = 'fixture-build-id'
  ownerPid = $PID
  ownerStartTicks = 1
  webPid = 0
  webStartTicks = 0
  watcherPid = 0
  watcherStartTicks = 0
}
function Invoke-ExpectedRefusal([string]$message, [int]$survivorPid = $PID) {
  $prior = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $reaper -Run 2>&1 |
      Out-String
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prior }
  if ($code -eq 0 -or $output -notmatch [regex]::Escape($message) -or
      -not (Test-Path -LiteralPath $markerPath -PathType Leaf) -or
      -not (Get-Process -Id $survivorPid -ErrorAction SilentlyContinue) -or
      (Test-Path -LiteralPath (Join-Path $target 'stop.log'))) {
    throw "Recovery did not fail closed before side effects: $output"
  }
}
New-Item -ItemType Directory -Path (Join-Path $target 'supabase') -Force | Out-Null
$helper = $null
try {
  Set-Content -LiteralPath (Join-Path $target 'supabase\config.toml') `
    -Value "project_id = `"$projectId`""
  $outside = [IO.Path]::GetFullPath((Join-Path $repo 'not-gate4-owned'))
  $base.target = $outside
  $base | ConvertTo-Json | Set-Content -LiteralPath $markerPath
  Invoke-ExpectedRefusal 'Recovery target is outside the owned project directory'

  $base.target = $target
  $base.webPid = $PID
  $base.webStartTicks = $testOwner.StartTime.ToUniversalTime().Ticks + 1
  $base | ConvertTo-Json | Set-Content -LiteralPath $markerPath
  Invoke-ExpectedRefusal 'was reused; refusing to stop it'

  $helper = Start-Process -FilePath 'powershell.exe' -PassThru -WindowStyle Hidden `
    -ArgumentList '-NoProfile -Command Start-Sleep -Seconds 60'
  $base.webPid = $helper.Id
  $base.webStartTicks = $helper.StartTime.ToUniversalTime().Ticks
  $base.supabaseCli = 'forged-supabase.CMD'
  $base | ConvertTo-Json | Set-Content -LiteralPath $markerPath
  Invoke-ExpectedRefusal 'Pinned local Supabase CLI is unavailable for scoped recovery' $helper.Id
  Write-Output '3/3 file-only recovery refusals passed; no stop or delete reached.'
} finally {
  if ($helper) {
    $running = Get-Process -Id $helper.Id -ErrorAction SilentlyContinue
    if ($running -and $running.StartTime -eq $helper.StartTime) {
      Stop-Process -Id $helper.Id -Force
    }
  }
  if (Test-Path -LiteralPath $markerPath -PathType Leaf) {
    $current = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
    if ($current.projectId -ne $projectId) { throw 'Recovery marker changed owner; refusing cleanup.' }
    Remove-Item -LiteralPath $markerPath -Force
  }
  if (-not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or
      (Split-Path $target -Leaf) -ne $projectId) {
    throw 'Fixture cleanup target escaped the owned project directory.'
  }
  Remove-Item -LiteralPath $target -Recurse -Force
}
