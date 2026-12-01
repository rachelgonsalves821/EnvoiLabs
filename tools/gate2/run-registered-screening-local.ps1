param(
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][string]$SupabaseExe,
  [switch]$Run
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'owned-web-listener.ps1')
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$project = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
$spec = Join-Path $repo 'apps\web\e2e\gate2-screening-timer.spec.ts'
$seed = Join-Path $repo 'apps\web\e2e\fixtures\gate2-registered-screening-timer.sql'
$playwrightConfig = Join-Path $repo 'tools\gate5\scope-playwright.config.ts'
$recoveryPath = Join-Path $repo '.gate5-scope-recovery.json'
$configPath = Join-Path $project 'supabase\config.toml'
$head = (& git -C $repo rev-parse HEAD).Trim()
$sourceChanges = @(& git -C $repo status --porcelain --untracked-files=all -- . `
  ':(exclude).gate5-auth' ':(exclude).gate5-scope-recovery.json')
if ($LASTEXITCODE -ne 0 -or $head -ne $ExpectedSourceCommit -or
    $sourceChanges.Count -ne 0 -or
    -not (Test-Path -LiteralPath $spec -PathType Leaf) -or
    -not (Test-Path -LiteralPath $seed -PathType Leaf)) {
  throw 'The exact clean registered-screening source is unavailable.'
}
if (-not $Run) {
  Write-Output 'Registered-screening source preflight passed; no services started.'
  return
}
if (-not (Test-Path -LiteralPath $playwrightConfig -PathType Leaf) -or
    (Get-Content -LiteralPath $playwrightConfig -Raw) -match '\bwebServer\s*:') {
  throw 'The owned-app Playwright configuration is missing or can launch another app.'
}
$ownedApp = Get-Content -LiteralPath $recoveryPath -Raw |
  ConvertFrom-Json -DateKind String
if ([int]$ownedApp.webPid -le 0 -or
    $ownedApp.webLaunchState -ne 'running') {
  throw 'The owned app process receipt is unavailable.'
}
$webProcess = Get-Process -Id ([int]$ownedApp.webPid) -ErrorAction SilentlyContinue
$webListeners = @(Get-NetTCPConnection -State Listen -LocalPort 3100 `
  -ErrorAction SilentlyContinue)
if (-not $webProcess -or
    $webProcess.StartTime.ToUniversalTime().ToString('o') -ne $ownedApp.webStartUtc -or
    -not (Test-Gate2OwnedWebListener $webListeners ([int]$ownedApp.webPid))) {
  throw 'The owned app process or port differs from its receipt.'
}
if ($env:ENVOI_TEST_LOCAL_SUPABASE -ne '1' -or
    $env:ENVOI_GATE2_SCREENING_FIXTURE_WORKER -ne '1' -or
    $env:INNGEST_DEV -ne '1' -or
    $env:SUPABASE_URL -ne 'http://127.0.0.1:54321' -or
    $env:ENVOI_APP_ORIGIN -ne 'http://127.0.0.1:3100' -or
    $env:INNGEST_BASE_URL -ne 'http://127.0.0.1:8288' -or
    $env:VERCEL_ENV -or $env:OPENAI_API_KEY -or $env:GROQ_API_KEY -or
    $env:STRIPE_SECRET_KEY -or $env:TREMENDOUS_API_KEY -or
    $env:INNGEST_API_KEY -or $env:INNGEST_SIGNING_KEY) {
  throw 'The registered timer requires its provider-off disposable mode.'
}
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf) -or
    $env:ENVOI_GATE2_SCREENING_PROJECT_DIR -ne $project) {
  throw 'The generated project directory is unavailable.'
}
$config = Get-Content -LiteralPath $configPath -Raw
$projectId = [regex]::Match($config,
  '(?m)^project_id = "(gate5-scope-[a-f0-9]{8})"\r?$').Groups[1].Value
if (-not $projectId -or
    $env:ENVOI_GATE2_SCREENING_PROJECT_ID -ne $projectId) {
  throw 'The generated project ID differs from the app receipt.'
}
if ($ownedApp.projectId -ne $projectId) {
  throw 'The owned app process belongs to another generated project.'
}
$cli = [IO.Path]::GetFullPath($SupabaseExe)
if ($cli -ne $env:ENVOI_GATE2_SCREENING_SUPABASE_EXE -or
    -not $cli.EndsWith('\node_modules\supabase\bin\supabase.exe',
      [StringComparison]::OrdinalIgnoreCase) -or
    ((& $cli --version) -join '').Trim() -ne '2.84.2') {
  throw 'The pinned local Supabase executable differs from the app receipt.'
}
$status = & $cli status --workdir $project --output env 2>$null
if ($LASTEXITCODE -ne 0) { throw 'The generated project is unavailable.' }
$fields = @{}
foreach ($line in @($status)) {
  if ($line -match '^([A-Z_]+)=(.*)$') {
    $fields[$Matches[1]] = $Matches[2].Trim('"')
  }
}
$key = if ($fields.ContainsKey('SERVICE_ROLE_KEY')) {
  $fields['SERVICE_ROLE_KEY']
} else { $fields['SECRET_KEY'] }
if ($fields['API_URL'] -ne $env:SUPABASE_URL -or
    -not $key -or -not $env:SUPABASE_SERVICE_ROLE_KEY) {
  throw 'The local API does not match the generated project.'
}
$actual = [Text.Encoding]::UTF8.GetBytes($key)
$expected = [Text.Encoding]::UTF8.GetBytes($env:SUPABASE_SERVICE_ROLE_KEY)
if ($actual.Length -ne $expected.Length -or
    -not [Security.Cryptography.CryptographicOperations]::FixedTimeEquals(
      $actual, $expected)) {
  throw 'The local service key does not match the generated project.'
}
$container = 'supabase_db_' + $projectId
if (((& docker inspect -f '{{.State.Running}}' $container 2>$null) -join '') -ne
    'true' -or $LASTEXITCODE -ne 0) {
  throw 'The generated disposable database is not running.'
}
$versions = @(& docker exec $container psql -X -A -t -U postgres -d postgres `
  -v ON_ERROR_STOP=1 -c "select version from supabase_migrations.schema_migrations where version in ('20261124022400', '20261124022500') order by version" 2>$null)
if ($LASTEXITCODE -ne 0 -or
    ($versions -join ',') -ne '20261124022400,20261124022500') {
  throw 'The qualified screening wake and reviewed marketplace brief migrations are required.'
}
$buildRoot = Join-Path $repo 'apps\web\.next'
$buildId = (Get-Content -LiteralPath (Join-Path $buildRoot 'BUILD_ID') -Raw).Trim()
$receiptPath = Join-Path $buildRoot 'gate5-marketplace-build-receipt.json'
$receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
$lockPath = Join-Path $repo 'pnpm-lock.yaml'
$lockHash = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
if ($receipt.sourceCommit -ne $head -or $receipt.buildId -ne $buildId -or
    $receipt.lockHash -ne $lockHash) {
  throw 'The exact built app/source/lock receipt differs.'
}
$queueCli = 'C:\Users\Rachel\Downloads\Agents\Labs\envoilabs-expiry-smoke\inngest.exe'
if (-not (Test-Path -LiteralPath $queueCli -PathType Leaf) -or
    (Get-FileHash -LiteralPath $queueCli -Algorithm SHA256).Hash -ne
      '15CC246C59670E1E852871E4FA4F3FE36A919ED8F2671ED109F01D377972FC2C') {
  throw 'The pinned local Inngest executable is unavailable.'
}
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 8288)
try { $listener.Start() } catch { throw 'The local queue port is occupied.' }
finally { $listener.Stop() }
$endpoint = Invoke-WebRequest -Uri 'http://127.0.0.1:3100/api/inngest' `
  -TimeoutSec 3 -UseBasicParsing
$sdk = $endpoint.Content | ConvertFrom-Json
if ($endpoint.StatusCode -ne 200 -or $sdk.mode -ne 'dev' -or
    $sdk.function_count -lt 1) {
  throw 'The built app does not advertise the local Inngest route.'
}
function Set-Gate2QueueRecoveryState {
  param([ValidateSet('pending','running','stopped')][string]$State,
    [int]$QueuePid = 0, [string]$QueueStartUtc = '')
  $marker = Get-Content -LiteralPath $recoveryPath -Raw |
    ConvertFrom-Json -DateKind String
  if ($marker.projectId -ne $projectId -or
      $marker.sourceCommit -ne $head -or
      [int]$marker.webPid -ne [int]$ownedApp.webPid -or
      $marker.webStartUtc -ne $ownedApp.webStartUtc -or
      $marker.webLaunchState -ne 'running') {
    throw 'The owned app recovery receipt changed before queue handoff.'
  }
  $previousState = [string]$marker.queueLaunchState
  if (($State -eq 'pending' -and $previousState -notin @('', 'stopped')) -or
      ($State -eq 'running' -and $previousState -ne 'pending') -or
      ($State -eq 'stopped' -and
        ($previousState -ne 'running' -or
          [int]$marker.queuePid -ne $QueuePid -or
          $marker.queueStartUtc -ne $QueueStartUtc))) {
    throw 'The queue recovery state changed unexpectedly.'
  }
  $marker | Add-Member -NotePropertyName queueLaunchState -NotePropertyValue $State -Force
  $marker | Add-Member -NotePropertyName queuePid -NotePropertyValue $(if ($State -eq 'running') { $QueuePid } else { 0 }) -Force
  $marker | Add-Member -NotePropertyName queueStartUtc -NotePropertyValue $(if ($State -eq 'running') { $QueueStartUtc } else { '' }) -Force
  $marker | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
}
$queue = $null
$queueStartUtc = ''
$previousMarker = $env:ENVOI_GATE2_SCREENING_REGISTERED
try {
  Set-Gate2QueueRecoveryState pending
  $queue = Start-Process -FilePath $queueCli -PassThru -WindowStyle Hidden `
    -WorkingDirectory $repo `
    -ArgumentList @('dev', '-u', 'http://127.0.0.1:3100/api/inngest',
      '--host', '127.0.0.1', '--port', '8288') `
    -RedirectStandardOutput (Join-Path $project 'screening-queue.log') `
    -RedirectStandardError (Join-Path $project 'screening-queue-error.log')
  $queueStartUtc = (Get-Process -Id $queue.Id -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')
  Set-Gate2QueueRecoveryState running $queue.Id $queueStartUtc
  $registered = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ($queue.HasExited) { throw 'The local queue exited before registration.' }
    try {
      $raw = & $queueCli api --api-host http://127.0.0.1 `
        --api-port 8288 get-function envoi-labs `
        gate2-review-qualified-screening-fixture --raw 2>$null
      if ($LASTEXITCODE -eq 0) {
        $function = ($raw -join '') | ConvertFrom-Json
        if ($function.data.id -eq 'gate2-review-qualified-screening-fixture' -and
            $function.data.app.id -eq 'envoi-labs') {
          $registered = $true; break
        }
      }
    } catch { }
    Start-Sleep -Seconds 1
  }
  if (-not $registered) { throw 'The fictional timer did not register.' }
  Get-Content -LiteralPath $seed -Raw |
    & docker exec -i $container psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 `
      *> (Join-Path $project 'screening-seed.log')
  if ($LASTEXITCODE -ne 0) { throw 'The fictional qualified-answer seed failed.' }
  $env:ENVOI_GATE2_SCREENING_REGISTERED = '1'
  Push-Location $repo
  try {
    pnpm exec playwright test --config=tools/gate5/scope-playwright.config.ts `
      --project=desktop-chromium --workers=1 `
      --retries=0 apps/web/e2e/gate2-screening-timer.spec.ts
    if ($LASTEXITCODE -ne 0) { throw 'The registered timer browser case failed.' }
  } finally { Pop-Location }
} finally {
  if ($null -eq $previousMarker) {
    Remove-Item Env:\ENVOI_GATE2_SCREENING_REGISTERED -ErrorAction SilentlyContinue
  } else { $env:ENVOI_GATE2_SCREENING_REGISTERED = $previousMarker }
  if ($queue -and -not $queue.HasExited) {
    Stop-Process -Id $queue.Id -ErrorAction SilentlyContinue
    $queue.WaitForExit(5000)
  }
  if ($queue -and $queue.HasExited -and $queueStartUtc) {
    Set-Gate2QueueRecoveryState stopped $queue.Id $queueStartUtc
  }
}
