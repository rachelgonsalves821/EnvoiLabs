param([switch]$WhatIf)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$markerPath = Join-Path $repo '.gate5-causal-recovery.json'
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
if (-not (Test-Path -LiteralPath $markerPath -PathType Leaf)) {
  Write-Output 'No abandoned causal project marker'
  exit 0
}
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json -DateKind String
if ($marker.projectId -notmatch '^gate5-auth-[0-9a-f]{8}$' -or
    $marker.sourceCommit -notmatch '^[0-9a-f]{40}$' -or
    -not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
    (Split-Path $target -Leaf) -ne '.gate5-auth') {
  throw 'Recovery marker or target is outside the scoped fictional project'
}
function Get-OwnedProcess([int]$processId, [string]$startedUtc) {
  if ($processId -le 0 -or -not $startedUtc) { return $null }
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if (-not $process) { return $null }
  if ($process.StartTime.ToUniversalTime().ToString('o') -ne $startedUtc) {
    throw "Process ID $processId was reused; refusing to stop it"
  }
  return $process
}
$owner = Get-OwnedProcess ([int]$marker.ownerPid) ([string]$marker.ownerStartUtc)
if ($owner) { throw 'Original causal runner is still active; refusing recovery' }
$named = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot inventory disposable Docker containers' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw "Refusing unexpected local container $name"
  }
}
$configPath = Join-Path $target 'supabase\config.toml'
if ((Test-Path -LiteralPath $target) -and
    (-not (Test-Path -LiteralPath $configPath -PathType Leaf) -or
      (Get-Content -LiteralPath $configPath -Raw) -notmatch
        "(?m)^project_id = `"$([regex]::Escape($marker.projectId))`"$")) {
  throw 'Disposable Auth directory does not name the recorded project'
}
Write-Output "Scoped recovery project $($marker.projectId): $($named.Count) named containers"
if ($WhatIf) { exit 0 }
foreach ($role in @('queue', 'web')) {
  $process = Get-OwnedProcess ([int]$marker."${role}Pid") ([string]$marker."${role}StartUtc")
  if ($process) { Stop-Process -Id $process.Id -Force }
}
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  $cliCache = Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'
  $supabaseCli = Get-ChildItem -LiteralPath $cliCache -Filter 'supabase.CMD' -Recurse -File `
    -ErrorAction SilentlyContinue | Where-Object {
      $_.FullName -match 'node_modules\\.bin\\supabase.CMD$'
    } | Select-Object -First 1 -ExpandProperty FullName
  if ($supabaseCli) { & $supabaseCli stop --workdir $target --no-backup *> $null }
}
$named = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot verify disposable Docker cleanup' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw "Refusing unexpected local container $name"
  }
  & docker stop $name *> $null
  if ($LASTEXITCODE -ne 0) { throw "Could not stop disposable container $name" }
  & docker rm $name *> $null
  if ($LASTEXITCODE -ne 0) { throw "Could not remove disposable container $name" }
}
if (@(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}').Count -ne 0 -or
    $LASTEXITCODE -ne 0) { throw 'Disposable project containers remain' }
if (Test-Path -LiteralPath $target) {
  Remove-Item -LiteralPath $target -Recurse -Force
}
Remove-Item -LiteralPath $markerPath -Force
Write-Output 'Scoped causal project recovery complete; marker and Auth directory removed'
