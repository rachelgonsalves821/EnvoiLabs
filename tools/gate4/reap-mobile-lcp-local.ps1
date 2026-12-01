param([switch]$Run, [switch]$Watch)

$ErrorActionPreference = 'Stop'
if (-not ($Run -xor $Watch)) { throw 'Choose explicit -Run recovery or -Watch supervision.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$root = [IO.Path]::GetFullPath((Join-Path $repo 'apps\web\.next\gate4-stack'))
$markerPath = Join-Path $root 'recovery.json'
if ($Watch) {
  while (Test-Path -LiteralPath $markerPath -PathType Leaf) {
    $marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
    $owner = Get-Process -Id ([int]$marker.ownerPid) -ErrorAction SilentlyContinue
    if (-not $owner -or $owner.StartTime.ToUniversalTime().Ticks -ne [long]$marker.ownerStartTicks) {
      & $PSCommandPath -Run
      exit $LASTEXITCODE
    }
    Start-Sleep -Seconds 3
  }
  exit 0
}
if (-not (Test-Path -LiteralPath $markerPath -PathType Leaf)) {
  Write-Output 'No Gate 4 performance recovery marker'
  exit 0
}
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
if ($marker.projectId -notmatch '^gate4-perf-[0-9a-f]{8}$' -or
    $marker.sourceCommit -notmatch '^[0-9a-f]{40}$' -or
    $marker.buildId -notmatch '^[A-Za-z0-9_-]{8,100}$') {
  throw 'Invalid Gate 4 recovery identity'
}
$target = [IO.Path]::GetFullPath((Join-Path $root $marker.projectId))
if (-not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or
    $target -ne [IO.Path]::GetFullPath([string]$marker.target)) {
  throw 'Recovery target is outside the owned project directory'
}
$owner = Get-Process -Id ([int]$marker.ownerPid) -ErrorAction SilentlyContinue
if ($owner -and $owner.StartTime.ToUniversalTime().Ticks -eq [long]$marker.ownerStartTicks) {
  throw 'Gate 4 launcher is still running; refusing recovery'
}
$configPath = Join-Path $target 'supabase\config.toml'
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf) -or
    (Get-Content -LiteralPath $configPath -Raw) -notmatch
      "(?m)^project_id = `"$([regex]::Escape($marker.projectId))`"\r?$") {
  throw 'Project config does not match the recovery marker'
}
$ownedProcesses = @()
foreach ($role in @('web', 'watcher')) {
  $processId = [int]$marker."${role}Pid"
  $started = [long]$marker."${role}StartTicks"
  if ($processId -le 0 -or $started -le 0) { continue }
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if (-not $process) { continue }
  if ($process.StartTime.ToUniversalTime().Ticks -ne $started) {
    throw "Process ID $processId was reused; refusing to stop it"
  }
  $ownedProcesses += [pscustomobject]@{ role = $role; id = $processId }
}
$cli = [IO.Path]::GetFullPath([string]$marker.supabaseCli)
$cliCache = [IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'))
if (-not $cli.StartsWith($cliCache + [IO.Path]::DirectorySeparatorChar) -or
    $cli -notmatch 'node_modules\\\.bin\\supabase\.CMD$' -or
    -not (Test-Path -LiteralPath $cli -PathType Leaf) -or
    (& $cli --version) -ne '2.84.2') {
  throw 'Pinned local Supabase CLI is unavailable for scoped recovery'
}
$preStopNames = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory owned containers before cleanup' }
foreach ($name in $preStopNames) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw "Unexpected container in project filter: $name"
  }
}
foreach ($ownedProcess in $ownedProcesses) {
  if ($ownedProcess.id -eq $PID) { continue }
  & taskkill.exe /PID $ownedProcess.id /T /F *> $null
  if ($LASTEXITCODE -ne 0) { throw "Could not stop owned $($ownedProcess.role) process" }
}
$ErrorActionPreference = 'Continue'
try {
  & $cli stop --workdir $target --no-backup *> (Join-Path $target 'stop.log')
  $stopExit = $LASTEXITCODE
} finally { $ErrorActionPreference = 'Stop' }
if ($stopExit -ne 0) { throw 'Scoped Supabase stop failed; marker retained' }
$named = @(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory owned containers' }
foreach ($name in $named) {
  if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($marker.projectId))$") {
    throw "Unexpected container in project filter: $name"
  }
  & docker stop $name *> $null
  if ($LASTEXITCODE -ne 0) { throw "Could not stop owned container $name" }
  & docker rm $name *> $null
  if ($LASTEXITCODE -ne 0) { throw "Could not remove owned container $name" }
}
if (@(& docker ps -a --filter "name=$($marker.projectId)" --format '{{.Names}}').Count -ne 0 -or
    $LASTEXITCODE -ne 0) { throw 'Owned containers remain; marker retained' }
foreach ($port in @(3100, 54320, 54321, 54322, 54323, 54324)) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start() }
  catch { throw "Loopback port $port remains occupied; marker retained" }
  finally { $listener.Stop() }
}
Remove-Item -LiteralPath $markerPath -Force
Write-Output "Recovered only $($marker.projectId); project logs retained at $target"
