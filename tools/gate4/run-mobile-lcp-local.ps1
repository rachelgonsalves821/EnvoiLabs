param(
  [switch]$Run,
  [switch]$NoEchoExclusion,
  [switch]$ProvenEchoExclusion,
  [Parameter(Mandatory = $true)][string]$BuildReceipt,
  [Parameter(Mandatory = $true)][string]$SupabaseCli
)

$ErrorActionPreference = 'Stop'
if (-not $Run -or ([bool]$NoEchoExclusion -eq [bool]$ProvenEchoExclusion)) {
  throw 'Explicit -Run with exactly one of -NoEchoExclusion or -ProvenEchoExclusion is required.'
}
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$root = [IO.Path]::GetFullPath((Join-Path $repo 'apps\web\.next\gate4-stack'))
$markerPath = Join-Path $root 'recovery.json'
$reaperPath = Join-Path $PSScriptRoot 'reap-mobile-lcp-local.ps1'
$projectId = 'gate4-perf-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$target = [IO.Path]::GetFullPath((Join-Path $root $projectId))
if (-not $target.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or
    (Test-Path -LiteralPath $markerPath) -or (Test-Path -LiteralPath $target)) {
  throw 'A prior recovery marker or unexpected project target exists'
}
Push-Location $repo
try {
  if (@(git status --porcelain).Count -ne 0 -or $LASTEXITCODE -ne 0) {
    throw 'The integrated source must be clean before creating the stack'
  }
  $sourceCommit = (& git rev-parse HEAD).Trim()
  $buildId = (Get-Content -LiteralPath 'apps\web\.next\BUILD_ID' -Raw).Trim()
  $lockHash = (Get-FileHash -LiteralPath 'pnpm-lock.yaml' -Algorithm SHA256).Hash
  $receipt = Get-Content -LiteralPath $BuildReceipt -Raw | ConvertFrom-Json
  if ($sourceCommit -notmatch '^[0-9a-f]{40}$' -or
      $buildId -notmatch '^[A-Za-z0-9_-]{8,100}$' -or
      $receipt.sourceCommit -ne $sourceCommit -or $receipt.buildId -ne $buildId -or
      $receipt.lockHash -ne $lockHash) {
    throw 'Build receipt, clean source, lockfile and BUILD_ID must match exactly'
  }
  $cli = (Resolve-Path -LiteralPath $SupabaseCli).Path
  $cliCache = [IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'))
  if (-not $cli.StartsWith($cliCache + [IO.Path]::DirectorySeparatorChar) -or
      $cli -notmatch 'node_modules\\\.bin\\supabase\.CMD$' -or
      (& $cli --version) -ne '2.84.2') {
    throw 'A local cached Supabase CLI 2.84.2 is required'
  }
  $node = (Get-Command node -ErrorAction Stop).Source
  $next = Join-Path $repo 'apps\web\node_modules\next\dist\bin\next'
  if (-not (Test-Path -LiteralPath $next -PathType Leaf) -or
      -not (Test-Path -LiteralPath $reaperPath -PathType Leaf)) {
    throw 'Built Next dependencies or scoped reaper are missing'
  }
  if ($ProvenEchoExclusion) {
    & $node (Join-Path $PSScriptRoot 'check-interview-bundle.mjs') `
      --build-dir (Join-Path $repo 'apps\web\.next') `
      --source-sha $sourceCommit --build-id $buildId *> $null
    if ($LASTEXITCODE -ne 0) {
      throw 'The exact build does not prove an exclusive, under-budget Echo renderer chunk'
    }
  }
  foreach ($port in @(3100, 54320, 54321, 54322, 54323, 54324)) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
    try { $listener.Start() }
    catch { throw "Loopback port $port is occupied; Gate 5 may still own its stack" }
    finally { $listener.Stop() }
  }
  $existing = @(& docker ps -a --filter "name=$projectId" --format '{{.Names}}')
  if ($LASTEXITCODE -ne 0 -or $existing.Count -ne 0) {
    throw 'Could not prove the generated disposable project is unused'
  }
  New-Item -ItemType Directory -Path (Join-Path $target 'supabase') -Force | Out-Null
  $config = "project_id = `"$projectId`"`n`n" +
    (Get-Content -LiteralPath 'packages\db\scripts\auth-test-config.toml' -Raw)
  Set-Content -LiteralPath (Join-Path $target 'supabase\config.toml') -Value $config
  Copy-Item -LiteralPath 'packages\db\migrations' -Destination (Join-Path $target 'supabase') -Recurse
  Copy-Item -LiteralPath 'packages\db\templates' -Destination (Join-Path $target 'supabase') -Recurse
  $owner = Get-Process -Id $PID
  $marker = [ordered]@{
    projectId = $projectId; target = $target; supabaseCli = $cli
    sourceCommit = $sourceCommit; buildId = $buildId
    ownerPid = $PID; ownerStartTicks = $owner.StartTime.ToUniversalTime().Ticks
    webPid = 0; webStartTicks = 0; watcherPid = 0; watcherStartTicks = 0
  }
  $marker | ConvertTo-Json | Set-Content -LiteralPath $markerPath
  $watcher = Start-Process -FilePath 'powershell.exe' -PassThru -WindowStyle Hidden `
    -WorkingDirectory $repo `
    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$reaperPath`" -Watch" `
    -RedirectStandardOutput (Join-Path $target 'watcher.log') `
    -RedirectStandardError (Join-Path $target 'watcher-error.log')
  $marker.watcherPid = $watcher.Id
  $marker.watcherStartTicks = $watcher.StartTime.ToUniversalTime().Ticks
  $marker | ConvertTo-Json | Set-Content -LiteralPath $markerPath
  $web = $null
  $cleaned = $false
  $diagnosticExit = 2
  try {
    $ErrorActionPreference = 'Continue'
    try {
      & $cli start --workdir $target --exclude 'storage-api,imgproxy,vector,logflare' `
        *> (Join-Path $target 'start.log')
      $startExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = 'Stop' }
    if ($startExit -ne 0) { throw 'Disposable Auth stack failed to start' }
    $expectedMigrations = @(Get-ChildItem -LiteralPath 'packages\db\migrations' -Filter '*.sql' -File).Count
    $appliedMigrations = & docker exec ('supabase_db_' + $projectId) psql -U postgres `
      -d postgres -Atc 'select count(*) from supabase_migrations.schema_migrations'
    if ($LASTEXITCODE -ne 0 -or $appliedMigrations -ne [string]$expectedMigrations) {
      throw 'Disposable migrations do not match the exact source file count'
    }
    $ErrorActionPreference = 'Continue'
    try {
      $status = & $cli status --workdir $target --output env 2>$null
      $statusExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = 'Stop' }
    if ($statusExit -ne 0) { throw 'Could not read disposable project status' }
    $values = @{}
    foreach ($line in $status) {
      if ($line -match '^([A-Z_]+)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim('"') }
    }
    if ($values['API_URL'] -ne 'http://127.0.0.1:54321') {
      throw 'Disposable API URL is not the required loopback project'
    }
    $publishable = if ($values['PUBLISHABLE_KEY']) { $values['PUBLISHABLE_KEY'] } else { $values['ANON_KEY'] }
    $service = if ($values['SERVICE_ROLE_KEY']) { $values['SERVICE_ROLE_KEY'] } else { $values['SECRET_KEY'] }
    if (-not $publishable -or -not $service) { throw 'Disposable Auth keys unavailable' }
    Get-Content -LiteralPath 'packages\db\seed.sql' -Raw |
      docker exec -i ('supabase_db_' + $projectId) psql -U postgres -d postgres `
        -v ON_ERROR_STOP=1 *> (Join-Path $target 'seed.log')
    if ($LASTEXITCODE -ne 0) { throw 'Fictional local seed failed' }
    $env:SUPABASE_URL = $values['API_URL']
    $env:SUPABASE_PUBLISHABLE_KEY = $publishable
    $env:SUPABASE_SERVICE_ROLE_KEY = $service
    $env:ENVOI_APP_ORIGIN = 'http://127.0.0.1:3100'
    $env:ENVOI_TEST_LOCAL_SUPABASE = '1'
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $web = Start-Process -FilePath $node -PassThru -WindowStyle Hidden `
      -WorkingDirectory (Join-Path $repo 'apps\web') `
      -ArgumentList "`"$next`" start --hostname 127.0.0.1 --port 3100" `
      -RedirectStandardOutput (Join-Path $target 'web.log') `
      -RedirectStandardError (Join-Path $target 'web-error.log')
    $marker.webPid = $web.Id
    $marker.webStartTicks = $web.StartTime.ToUniversalTime().Ticks
    $marker | ConvertTo-Json | Set-Content -LiteralPath $markerPath
    $ready = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
      if ($web.HasExited) { throw 'Built local app exited before readiness' }
      try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3100/r/signup' `
          -TimeoutSec 2 -UseBasicParsing
        if ($response.StatusCode -eq 200) { $ready = $true; break }
      } catch { }
      Start-Sleep -Seconds 1
    }
    if (-not $ready) { throw 'Built local app did not become ready' }
    $measurementArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      (Join-Path $PSScriptRoot 'run-mobile-lcp.ps1'), '-Run')
    if ($NoEchoExclusion) { $measurementArgs += '-NoEchoExclusion' }
    & powershell.exe @measurementArgs
    $diagnosticExit = $LASTEXITCODE
    Write-Output "Gate 4 measurement child exited $diagnosticExit; inspect its verdict and samples"
  } finally {
    $issues = @()
    if ($web) {
      $current = Get-Process -Id $web.Id -ErrorAction SilentlyContinue
      if ($current -and $current.StartTime -eq $web.StartTime) {
        & taskkill.exe /PID $web.Id /T /F *> $null
        if ($LASTEXITCODE -ne 0) { $issues += 'Owned web process remained' }
      }
    }
    try {
      $ErrorActionPreference = 'Continue'
      & $cli stop --workdir $target --no-backup *> (Join-Path $target 'stop.log')
      if ($LASTEXITCODE -ne 0) { $issues += 'Scoped Supabase stop failed' }
    } catch { $issues += 'Scoped Supabase stop threw; marker retained' }
    finally { $ErrorActionPreference = 'Stop' }
    $named = @(& docker ps -a --filter "name=$projectId" --format '{{.Names}}')
    if ($LASTEXITCODE -ne 0) { $issues += 'Cannot inventory scoped containers' }
    foreach ($name in $named) {
      if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($projectId))$") {
        $issues += "Unexpected container name $name"
        continue
      }
      & docker stop $name *> $null
      if ($LASTEXITCODE -ne 0) { $issues += "Could not stop $name"; continue }
      & docker rm $name *> $null
      if ($LASTEXITCODE -ne 0) { $issues += "Could not remove $name" }
    }
    if (@(& docker ps -a --filter "name=$projectId" --format '{{.Names}}').Count -ne 0 -or
        $LASTEXITCODE -ne 0) { $issues += 'Owned project containers remain' }
    foreach ($port in @(3100, 54320, 54321, 54322, 54323, 54324)) {
      $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
      try { $listener.Start() }
      catch { $issues += "Loopback port $port remains occupied" }
      finally { $listener.Stop() }
    }
    if ($issues.Count -eq 0) {
      Remove-Item -LiteralPath $markerPath -Force
      $cleaned = $true
    }
    if (-not $cleaned) { throw "Cleanup incomplete; recovery marker retained: $($issues -join '; ')" }
  }
} finally { Pop-Location }
if ($diagnosticExit -ne 0) { exit $diagnosticExit }
