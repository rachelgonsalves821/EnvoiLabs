param(
  [Parameter(Mandatory)][ValidatePattern('^gate5-alt-[0-9a-f]{8}$')]
    [string]$ExpectedProjectId,
  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path)
if ((Split-Path $repo -Leaf) -notmatch '^EnvoiLabs-gate5-alt-[0-9a-f]{8}$') {
  throw 'Alternate recovery requires its isolated Gate 5 worktree'
}
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-alt-auth'))
$markerPath = Join-Path $repo '.gate5-alt-recovery.json'
if (-not (Test-Path -LiteralPath $markerPath -PathType Leaf)) {
  Write-Output 'No alternate Gate 5 project marker'
  return
}
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json -DateKind String
if ($marker.projectId -ne $ExpectedProjectId -or
    $marker.portProfile -ne 'alternate-557' -or
    $marker.sourceCommit -notmatch '^[0-9a-f]{40}$' -or
    $marker.target -ne $target -or
    -not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
    (Split-Path $target -Leaf) -ne '.gate5-alt-auth' -or
    ($marker.queueLaunchState -and $marker.queueLaunchState -ne 'stopped')) {
  throw 'Alternate project marker or queue state is not owned by this worktree'
}
$owner = Get-Process -Id ([int]$marker.ownerPid) -ErrorAction SilentlyContinue
if ($owner) {
  if ($owner.StartTime.ToUniversalTime().ToString('o') -ne $marker.ownerStartUtc) {
    throw 'Alternate runner PID was reused; refusing recovery'
  }
  throw 'Alternate runner is still active; refusing recovery'
}
if ($marker.webLaunchState -eq 'pending') {
  throw 'Alternate web launch lacks a verified PID; retain project for inspection'
}
if ($marker.webLaunchState -notin @('not-started', 'running') -or
    ($marker.webLaunchState -eq 'not-started' -and [int]$marker.webPid -ne 0) -or
    ($marker.webLaunchState -eq 'running' -and [int]$marker.webPid -le 0)) {
  throw 'Alternate web process receipt is invalid'
}
$web = if ([int]$marker.webPid -gt 0) {
  Get-Process -Id ([int]$marker.webPid) -ErrorAction SilentlyContinue
} else { $null }
if ($web -and $web.StartTime.ToUniversalTime().ToString('o') -ne $marker.webStartUtc) {
  throw 'Alternate web PID was reused; refusing recovery'
}
$configPath = Join-Path $target 'supabase\config.toml'
if ((Test-Path -LiteralPath $target) -and
    -not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
  throw 'Alternate Auth directory lacks its project config'
}
$supabaseCli = $null
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  $config = Get-Content -LiteralPath $configPath -Raw
  if ($config -notmatch "(?m)^project_id = `"$([regex]::Escape($ExpectedProjectId))`"\r?$" -or
      $config -notmatch '(?m)^port = 55721\r?$' -or
      $config -notmatch '(?m)^port = 55722\r?$' -or
      $config -notmatch 'http://127\.0\.0\.1:55700' -or
      $config -match '127\.0\.0\.1:3100|\b5432[0-9]\b') {
    throw 'Alternate Auth config does not match its isolated project and ports'
  }
  $cliCache = Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'
  $supabaseCli = Get-ChildItem -LiteralPath $cliCache -Filter 'supabase.CMD' `
    -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object FullName -Match 'node_modules\\.bin\\supabase.CMD$' |
    Select-Object -First 1 -ExpandProperty FullName
  if (-not $supabaseCli -or (& $supabaseCli --version) -ne '2.84.2') {
    throw 'Pinned local Supabase CLI is unavailable for alternate recovery'
  }
}
$named = @(& docker ps -a --filter "name=$ExpectedProjectId" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot inventory alternate project containers' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($ExpectedProjectId))$") {
    throw 'Refusing a container outside the alternate project'
  }
}
Write-Output "Alternate project ${ExpectedProjectId}: $($named.Count) named containers"
if ($WhatIf) { return }
if ($web) {
  & taskkill.exe /PID ([int]$marker.webPid) /T /F *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop verified alternate web child' }
}
if ($supabaseCli) {
  & $supabaseCli stop --workdir $target --no-backup *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop alternate Supabase project' }
}
$named = @(& docker ps -a --filter "name=$ExpectedProjectId" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Cannot verify alternate container cleanup' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($ExpectedProjectId))$") {
    throw 'Refusing a container outside the alternate project'
  }
  & docker stop $name *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop alternate named container' }
  & docker rm $name *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Could not remove alternate named container' }
}
if (@(& docker ps -a --filter "name=$ExpectedProjectId" --format '{{.Names}}').Count -ne 0 -or
    $LASTEXITCODE -ne 0) { throw 'Alternate named containers remain' }
foreach ($port in @(55700, 55720, 55721, 55722, 55723, 55724, 55725)) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start() }
  catch { throw "Alternate loopback port remains occupied: $port" }
  finally { $listener.Stop() }
}
if (Test-Path -LiteralPath $target) {
  if (-not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
      (Split-Path $target -Leaf) -ne '.gate5-alt-auth') {
    throw 'Refusing unverified alternate Auth directory removal'
  }
  Remove-Item -LiteralPath $target -Recurse -Force
}
Remove-Item -LiteralPath $markerPath -Force
Write-Output 'Alternate project recovery complete'
