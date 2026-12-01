param([string]$ExpectedProjectId, [switch]$WhatIf)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$markerPath = Join-Path $repo '.gate5-scope-recovery.json'
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
if (-not (Test-Path -LiteralPath $markerPath -PathType Leaf)) {
  Write-Output 'No abandoned scope project marker'
  return
}
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json -DateKind String
if ($ExpectedProjectId -notmatch '^gate5-scope-[0-9a-f]{8}$' -or
    $marker.projectId -ne $ExpectedProjectId -or
    $marker.sourceCommit -notmatch '^[0-9a-f]{40}$' -or
    $marker.target -ne $target -or
    -not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
    (Split-Path $target -Leaf) -ne '.gate5-auth') {
  throw 'Recovery marker or target is outside the scoped fictional project'
}
$owner = Get-Process -Id ([int]$marker.ownerPid) -ErrorAction SilentlyContinue
if ($owner) {
  if ($owner.StartTime.ToUniversalTime().ToString('o') -ne $marker.ownerStartUtc) {
    throw 'Recorded runner process ID was reused; refusing recovery'
  }
  throw 'Original scope runner is still active; refusing recovery'
}
if ($marker.webLaunchState -eq 'pending') {
  throw 'Web launch has no verified PID/start receipt; retain project for owner inspection'
}
if ($marker.webLaunchState -notin @('not-started', 'running') -or
    ($marker.webLaunchState -eq 'not-started' -and [int]$marker.webPid -ne 0) -or
    ($marker.webLaunchState -eq 'running' -and [int]$marker.webPid -le 0)) {
  throw 'Recovery marker has an invalid web launch state'
}
if ($null -eq $marker.webPid -or [int]$marker.webPid -lt 0 -or
    ([int]$marker.webPid -gt 0 -and
      $marker.webStartUtc -notmatch '^\d{4}-\d\d-\d\dT')) {
  throw 'Recovery marker lacks a verifiable web child receipt'
}
$web = if ([int]$marker.webPid -gt 0) {
  Get-Process -Id ([int]$marker.webPid) -ErrorAction SilentlyContinue
} else { $null }
if ($web -and $web.StartTime.ToUniversalTime().ToString('o') -ne $marker.webStartUtc) {
  throw 'Recorded web process ID was reused; refusing recovery'
}
$configPath = Join-Path $target 'supabase\config.toml'
if ((Test-Path -LiteralPath $configPath -PathType Leaf) -and
    (Get-Content -LiteralPath $configPath -Raw) -notmatch
      "(?m)^project_id = `"$([regex]::Escape($marker.projectId))`"\r?$") {
  throw 'Disposable Auth directory does not name the recorded project'
}
$supabaseCli = $null
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  $cliCache = Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'
  $supabaseCli = Get-ChildItem -LiteralPath $cliCache -Filter 'supabase.CMD' `
    -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object FullName -Match 'node_modules\\.bin\\supabase.CMD$' |
    Select-Object -First 1 -ExpandProperty FullName
  if (-not $supabaseCli -or (& $supabaseCli --version) -ne '2.84.2') {
    throw 'Pinned local Supabase CLI 2.84.2 is unavailable for recovery'
  }
}
$named = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot inventory disposable Docker containers' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw 'Refusing unexpected local container'
  }
}
if ((Test-Path -LiteralPath $target) -and
    -not (Test-Path -LiteralPath $configPath -PathType Leaf) -and
    $named.Count -gt 0) {
  throw 'Named containers exist without a verifiable disposable config'
}
Write-Output "Scoped recovery project $($marker.projectId): $($named.Count) named containers"
if ($WhatIf) { return }
if ($web) {
  & taskkill.exe /PID ([int]$marker.webPid) /T /F *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop verified owned web process' }
}
if ($supabaseCli) {
  & $supabaseCli stop --workdir $target --no-backup *> $null
}
$named = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot verify disposable Docker cleanup' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw 'Refusing unexpected local container'
  }
  & docker stop $name *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop named disposable container' }
  & docker rm $name *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not remove named disposable container' }
}
if (@(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}').Count -ne 0 -or
    $LASTEXITCODE -ne 0) { throw 'Named disposable containers remain' }
foreach ($port in @(3100, 54320, 54321, 54322, 54323, 54324, 54325)) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start() }
  catch { throw "Loopback listener remains; inspect its owner before recovery: $port" }
  finally { $listener.Stop() }
}
if (Test-Path -LiteralPath $target) {
  if (-not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
      (Split-Path $target -Leaf) -ne '.gate5-auth') {
    throw 'Refusing unverified Auth directory removal'
  }
  Remove-Item -LiteralPath $target -Recurse -Force
}
Remove-Item -LiteralPath $markerPath -Force
Write-Output 'Scoped scope project recovery complete; marker and Auth directory removed'
