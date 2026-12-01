param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [ValidateSet(138, 139, 141)][int]$RequiredMigrations = 138,
  [ValidateSet('scope', 'joined', 'joined-report', 'joined-refund',
    'full-typed', 'screening-timer')]
    [string]$Mode = 'scope',
  [switch]$PrepareScreeningProjectBinding,
  [switch]$JoinedReferral,
  [switch]$AlternatePorts,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$Run
)

$ErrorActionPreference = 'Stop'
if (($Mode -in @('joined-report', 'joined-refund', 'screening-timer') -and
      $RequiredMigrations -ne 141) -or
    ($Mode -notin @('scope', 'joined-report', 'joined-refund', 'screening-timer') -and
      $RequiredMigrations -ne 139)) {
  throw 'Joined fictional marketplace requires its exact migration count'
}
if ($PrepareScreeningProjectBinding -and $Mode -ne 'joined-report') {
  throw 'Screening project binding is only prepared for the joined report fixture'
}
if ($JoinedReferral -and $Mode -ne 'joined-report') {
  throw 'Fictional five-referral extension requires joined-report mode'
}
if ($AlternatePorts -and ($Mode -ne 'scope' -or $RequiredMigrations -ne 141 -or
    $PrepareScreeningProjectBinding -or $JoinedReferral)) {
  throw 'Alternate ports are reserved for the first 141-migration scope case'
}
$repoRoot = [IO.Path]::GetFullPath($Repo)
if (-not (Test-Path -LiteralPath $repoRoot -PathType Container)) {
  throw 'Pinned fictional checkout is absent'
}
if ($AlternatePorts -and (Split-Path $repoRoot -Leaf) -notmatch
    '^EnvoiLabs-gate5-alt-[0-9a-f]{8}$') {
  throw 'Alternate scope requires a new isolated Gate 5 worktree'
}
$appOrigin = if ($AlternatePorts) { 'http://127.0.0.1:55700' }
  else { 'http://127.0.0.1:3100' }
$apiOrigin = if ($AlternatePorts) { 'http://127.0.0.1:55721' }
  else { 'http://127.0.0.1:54321' }
$mailOrigin = if ($AlternatePorts) { 'http://127.0.0.1:55724' }
  else { 'http://127.0.0.1:54324' }
$authLeaf = if ($AlternatePorts) { '.gate5-alt-auth' } else { '.gate5-auth' }
$markerLeaf = if ($AlternatePorts) { '.gate5-alt-recovery.json' }
  else { '.gate5-scope-recovery.json' }
if ($AlternatePorts -and ($env:SUPABASE_URL -or $env:SUPABASE_SERVICE_ROLE_KEY -or
    $env:SUPABASE_PUBLISHABLE_KEY -or $env:ENVOI_APP_ORIGIN -or
    $env:ENVOI_TEST_LOCAL_INBUCKET_URL -or $env:ENVOI_TEST_LOCAL_SUPABASE -or
    $env:ENVOI_GATE5_ALT_SCOPE)) {
  throw 'Alternate scope refuses inherited Auth, origin or selector values'
}
$headOutput = & git -C $repoRoot rev-parse HEAD 2>$null
if ($LASTEXITCODE -ne 0 -or -not $headOutput) {
  throw 'Pinned fictional checkout has no readable Git HEAD'
}
$head = ($headOutput | Select-Object -First 1).Trim()
if ($LASTEXITCODE -ne 0 -or $head -ne $ExpectedSourceCommit) {
  throw "Exact $RequiredMigrations scope source differs from the reviewed commit"
}
if ($Mode -in @('joined-report', 'joined-refund')) {
  if ($Mode -eq 'joined-report') {
  $ownerHelper = Join-Path $repoRoot 'apps\web\e2e\support\gate2-joined-reviewed-fixture.ts'
  if (-not (Test-Path -LiteralPath $ownerHelper -PathType Leaf) -or
      -not (Select-String -LiteralPath $ownerHelper `
        -Pattern 'runGate2JoinedReviewedFixture' -Quiet)) {
    throw 'Reviewed Gate 2 joined quality helper is absent; refusing before service startup'
  }
  }
  $draftForm = Join-Path $repoRoot 'apps\web\app\(researcher)\app\study-draft-form.tsx'
  $draftSource = Get-Content -LiteralPath $draftForm -Raw
  if (-not $draftSource.Contains('hypotheses') -or
      -not $draftSource.Contains('decision')) {
    throw 'Preapproval decision and hypothesis authoring is absent'
  }
}
if ($Mode -eq 'screening-timer') {
  foreach ($relative in @('tools\gate2\run-registered-screening-local.ps1',
      'apps\web\e2e\gate2-screening-timer.spec.ts',
      'apps\web\e2e\fixtures\gate2-registered-screening-timer.sql')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repoRoot $relative) -PathType Leaf)) {
      throw "Reviewed registered-screening fixture is absent: $relative"
    }
  }
}
$migrations = Join-Path $repoRoot 'packages\db\migrations'
$namedVersions = @('20261124007100', '20261124015100', '20261124018900',
  '20261124019100', '20261124019500', '20261124020300',
  '20261124021500', '20261124021600', '20261124021700',
  '20261124021800', '20261124021900', '20261124022000',
  '20261124022100', '20261124022200')
if ($RequiredMigrations -ge 139) { $namedVersions += '20261124022300' }
if ($RequiredMigrations -eq 141) {
  $namedVersions += @('20261124022400', '20261124022500')
}
$migrationFiles = @(Get-ChildItem -LiteralPath $migrations -Filter '*.sql' -File)
if ($migrationFiles.Count -ne $RequiredMigrations) {
  throw "Exact $RequiredMigrations migration source count differs"
}
foreach ($version in $namedVersions) {
  if (@($migrationFiles | Where-Object Name -Like "${version}_*").Count -ne 1) {
    throw "Exact $RequiredMigrations named migration absent or duplicated: $version"
  }
}
$specName = if ($Mode -eq 'full-typed') { 'gate2-marketplace.spec.ts' }
  elseif ($Mode -eq 'screening-timer') { 'gate2-screening-timer.spec.ts' }
  elseif ($Mode -eq 'joined-refund') { 'gate5-refund-12-11.spec.ts' }
  else { 'gate5-approved-scope.spec.ts' }
$specPath = Join-Path $repoRoot (Join-Path 'apps\web\e2e' $specName)
if (-not (Test-Path -LiteralPath $specPath -PathType Leaf) -or
    (Get-FileHash -LiteralPath $specPath -Algorithm SHA256).Hash -ne
      $ExpectedSpecHash.ToUpperInvariant()) {
  throw 'Selected fictional browser spec differs from the reviewed hash'
}
$dirtyRuntime = @(& git -C $repoRoot status --porcelain -- apps/web/app `
  apps/web/components apps/web/server apps/web/e2e/support `
  apps/web/e2e/gate5-approved-scope.spec.ts `
  apps/web/e2e/gate2-marketplace.spec.ts apps/web/e2e/fixtures `
  apps/web/e2e/gate5-refund-12-11.spec.ts `
  apps/web/e2e/gate2-screening-timer.spec.ts `
  tools/gate5/scope-playwright.config.ts `
  tools/gate2/run-registered-screening-local.ps1 `
  packages/contracts/src packages/core/src packages/db/src `
  packages/db/migrations packages/db/seed.sql packages/db/templates `
  packages/db/scripts/auth-test-config.toml `
  packages/db/scripts/gate2-visa-e2e-fixture.sql `
  packages/db/fixtures/gate3_fictional_report_receipts.sql `
  packages/services/src packages/ai/src `
  pnpm-lock.yaml)
if ($LASTEXITCODE -ne 0 -or $dirtyRuntime.Count -ne 0) {
  throw 'App runtime or lockfile differs from the pinned source'
}
$playwrightConfig = Join-Path $repoRoot 'tools\gate5\scope-playwright.config.ts'
if (-not (Test-Path -LiteralPath $playwrightConfig -PathType Leaf) -or
    (Select-String -LiteralPath $playwrightConfig -Pattern 'webServer\s*:' -Quiet)) {
  throw 'Scope Playwright config must not manage or reuse an untracked web child'
}
if ($env:STRIPE_SECRET_KEY -or $env:TREMENDOUS_TEST_API_KEY -or
    $env:TREMENDOUS_API_KEY -or
    $env:OPENAI_API_KEY -or $env:GROQ_API_KEY -or $env:VERCEL_ENV -or
    $env:INNGEST_API_KEY -or $env:INNGEST_SIGNING_KEY -or
    $env:ENVOI_GATE5_VISA_TEST_ENABLED -eq 'true' -or
    ($env:SUPABASE_URL -and $env:SUPABASE_URL -ne $apiOrigin) -or
    $env:ENVOI_GATE5_ALT_SCOPE) {
  throw 'Scope fixture forbids provider, hosted and non-loopback credentials'
}
if ($env:ENVOI_GATE2_SCREENING_FIXTURE_WORKER -or
    $env:ENVOI_GATE2_SCREENING_PROJECT_DIR -or
    $env:ENVOI_GATE2_SCREENING_PROJECT_ID -or
    $env:ENVOI_GATE2_SCREENING_SUPABASE_EXE -or
    $env:ENVOI_GATE2_SCREENING_REGISTERED -or
    $env:INNGEST_DEV -or $env:INNGEST_BASE_URL) {
  throw 'Scope fixture refuses inherited screening worker or project binding'
}
if ($env:ENVOI_GATE5_JOINED_REFERRAL_FIXTURE -or
    $env:ENVOI_GATE5_DISTINCT_ISSUER -or
    $env:ENVOI_GATE5_REFUND_REHEARSAL -or
    $env:ENVOI_GATE5_REFUND_UI_AUTHORED -or
    $env:ENVOI_GATE5_JOINED_REFUND_FIXTURE) {
  throw 'Scope fixture refuses inherited referral or issuer mode'
}
if (($Mode -eq 'full-typed' -and $env:ENVOI_GATE5_SCOPE_APPROVAL_FIXTURE) -or
    ($Mode -eq 'full-typed' -and $env:ENVOI_GATE5_PREPARE_GATE4) -or
    ($Mode -eq 'scope' -and $env:ENVOI_GATE5_JOINED_SCOPE_FIXTURE) -or
    ($Mode -ne 'joined-report' -and $env:ENVOI_GATE5_JOINED_REPORT_FIXTURE) -or
    ($Mode -ne 'scope' -and
      ($env:ENVOI_GATE5_VOICE_COMPLETION -or $env:ENVOI_GATE5_MOBILE_TRACE))) {
  throw 'Joined full-typed fixture refuses unrelated local test modes'
}
if ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne 'false') {
  throw 'Scope fixture requires a clock-disabled local build'
}
if ($Mode -eq 'full-typed') {
  & (Join-Path $PSScriptRoot 'check-it21-139-source.ps1') `
    -ExpectedSourceCommit $ExpectedSourceCommit `
    -ExpectedSpecHash $ExpectedSpecHash -Repo $repoRoot
}
Push-Location $repoRoot
try {
  if ($AlternatePorts) { $env:ENVOI_GATE5_ALT_SCOPE = '1' }
  $discovery = @(& pnpm exec playwright test --list --config=tools/gate5/scope-playwright.config.ts --project=desktop-chromium `
    "apps/web/e2e/$specName" 2>&1)
  if ($LASTEXITCODE -ne 0 -or
      @($discovery | Where-Object { $_ -match '^Total: 1 test in 1 file$' }).Count -ne 1) {
    throw 'Selected browser discovery must select exactly one desktop case'
  }
} finally {
  Remove-Item Env:ENVOI_GATE5_ALT_SCOPE -ErrorAction SilentlyContinue
  Pop-Location
}
Write-Output "Exact $RequiredMigrations $Mode source and one-case discovery passed: $head"
if (-not $Run) {
  Write-Output 'Source-only preflight complete; no service or browser started'
  return
}
if ($AlternatePorts -and $Mode -eq 'joined-report') {
  $ownerGuard = Join-Path $repoRoot 'apps\web\e2e\support\gate2-joined-project.ts'
  if (-not (Test-Path -LiteralPath $ownerGuard -PathType Leaf)) {
    throw 'Gate 2 reviewed-completion alternate project binding is not integrated; refusing before build or service startup'
  }
  $reviewedHelper = Get-Content -LiteralPath $ownerHelper -Raw
  $reviewedGuard = Get-Content -LiteralPath $ownerGuard -Raw
  if (-not $reviewedHelper.Contains('assertJoinedReviewedProject(input.origin, process.env)') -or
      -not $reviewedGuard.Contains('ENVOI_GATE5_ALT_SCOPE') -or
      -not $reviewedGuard.Contains('55721') -or
      -not $reviewedGuard.Contains('gate5-alt-') -or
      -not $reviewedGuard.Contains('.gate5-alt-auth')) {
    throw 'Gate 2 reviewed-completion alternate project binding is not integrated; refusing before build or service startup'
  }
}

$buildRoot = Join-Path $repoRoot 'apps\web\.next'
$receiptPath = Join-Path $buildRoot 'gate5-marketplace-build-receipt.json'
$buildIdPath = Join-Path $buildRoot 'BUILD_ID'
if (-not (Test-Path -LiteralPath $receiptPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $buildIdPath -PathType Leaf)) {
  throw "Exact $RequiredMigrations original-font build receipt or BUILD_ID is absent"
}
$receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
$lockHash = (Get-FileHash -LiteralPath (Join-Path $repoRoot 'pnpm-lock.yaml') `
  -Algorithm SHA256).Hash
$buildId = (Get-Content -LiteralPath $buildIdPath -Raw).Trim()
$staticRoot = [IO.Path]::GetFullPath((Join-Path $buildRoot 'static'))
$chunkPath = if ($receipt.chunkPath -match `
    '^static[/\\]chunks[/\\]app[/\\]\(respondent\)[/\\]r[/\\]interviews[/\\]\[inviteId\][/\\]page-[A-Za-z0-9_-]+\.js$') {
  [IO.Path]::GetFullPath((Join-Path $buildRoot $receipt.chunkPath))
} else { '' }
if ($receipt.sourceCommit -ne $head -or $receipt.lockHash -ne $lockHash -or
    $receipt.buildId -ne $buildId -or $receipt.clockEnabled -ne $false -or
    $buildId -notmatch '^[A-Za-z0-9_-]+$' -or -not $chunkPath -or
    -not $chunkPath.StartsWith($staticRoot + [IO.Path]::DirectorySeparatorChar) -or
    -not (Test-Path -LiteralPath $chunkPath -PathType Leaf) -or
    $receipt.chunkHash -ne (Get-FileHash -LiteralPath $chunkPath -Algorithm SHA256).Hash -or
    (Get-Content -LiteralPath $chunkPath -Raw).Contains('browserUploadKind:"text_save_response"')) {
  throw "Exact $RequiredMigrations build receipt differs from source, lock, build ID or clock-disabled chunk"
}
Write-Output "Exact $RequiredMigrations build receipt passed: $head / $buildId"

$cliCache = Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'
$supabaseCli = Get-ChildItem -LiteralPath $cliCache -Filter 'supabase.CMD' `
  -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object FullName -Match 'node_modules\\.bin\\supabase.CMD$' |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $supabaseCli -or (& $supabaseCli --version) -ne '2.84.2') {
  throw 'Pinned local Supabase CLI 2.84.2 is unavailable'
}
$target = [IO.Path]::GetFullPath((Join-Path $repoRoot $authLeaf))
$recoveryPath = Join-Path $repoRoot $markerLeaf
if (-not $target.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar) -or
    (Split-Path $target -Leaf) -ne $authLeaf -or
    (Test-Path -LiteralPath $target) -or
    (Test-Path -LiteralPath $recoveryPath)) {
  throw 'Refusing unexpected disposable Auth target'
}
$ports = if ($AlternatePorts) { @(55700, 55720, 55721, 55722, 55723, 55724, 55725) }
  else { @(3100, 54320, 54321, 54322, 54323, 54324, 54325) }
if ($Mode -eq 'screening-timer') { $ports += 8288 }
foreach ($port in $ports) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start() } catch { throw "Disposable port unavailable: $port" }
  finally { $listener.Stop() }
}
$projectId = $(if ($AlternatePorts) { 'gate5-alt-' } else { 'gate5-scope-' }) +
  [guid]::NewGuid().ToString('N').Substring(0, 8)
$dbContainer = 'supabase_db_' + $projectId
$owner = Get-Process -Id $PID
$ownerStartUtc = $owner.StartTime.ToUniversalTime().ToString('o')
$web = $null
$webStartUtc = ''
@{ projectId = $projectId; target = $target; sourceCommit = $head;
  portProfile = $(if ($AlternatePorts) { 'alternate-557' } else { 'default' });
  ownerPid = $PID; ownerStartUtc = $ownerStartUtc; webPid = 0;
  webStartUtc = ''; webLaunchState = 'not-started' } |
  ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
try {
  New-Item -ItemType Directory -Path (Join-Path $target 'supabase') -Force | Out-Null
  $configSource = Join-Path $repoRoot 'packages\db\scripts\auth-test-config.toml'
  $config = "project_id = `"$projectId`"`n`n" +
    (Get-Content -LiteralPath $configSource -Raw)
  if ($AlternatePorts) {
    . (Join-Path $PSScriptRoot 'scope-alt-config.ps1')
    $config = ConvertTo-Gate5AltConfig -Source $config
  }
  Set-Content -LiteralPath (Join-Path $target 'supabase\config.toml') -Value $config
  Copy-Item -LiteralPath (Join-Path $repoRoot 'packages\db\migrations') `
    -Destination (Join-Path $target 'supabase') -Recurse
  Copy-Item -LiteralPath (Join-Path $repoRoot 'packages\db\templates') `
    -Destination (Join-Path $target 'supabase') -Recurse
  & $supabaseCli start --workdir $target `
    --exclude 'storage-api,imgproxy,vector,logflare' *> (Join-Path $target 'start.log')
  if ($LASTEXITCODE -ne 0) { throw 'Disposable Auth stack failed to start' }
  $status = & $supabaseCli status --workdir $target --output env 2>$null
  $values = @{}
  foreach ($line in $status) {
    if ($line -match '^([A-Z_]+)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim('"') }
  }
  if ($values['API_URL'] -ne $apiOrigin) {
    throw 'Disposable Auth API does not match the selected loopback project'
  }
  $publishable = if ($values['PUBLISHABLE_KEY']) { $values['PUBLISHABLE_KEY'] }
    else { $values['ANON_KEY'] }
  $service = if ($values['SERVICE_ROLE_KEY']) { $values['SERVICE_ROLE_KEY'] }
    else { $values['SECRET_KEY'] }
  if (-not $publishable -or -not $service) { throw 'Disposable Auth keys unavailable' }
  Get-Content -LiteralPath (Join-Path $repoRoot 'packages\db\seed.sql') -Raw |
    docker exec -i $dbContainer psql -U postgres -d postgres `
      -v ON_ERROR_STOP=1 *> (Join-Path $target 'seed.log')
  if ($LASTEXITCODE -ne 0) { throw 'Fictional seed failed' }
  $versionChecks = ($namedVersions | ForEach-Object {
    "bool_or(version='$_')"
  }) -join ','
  $migrationReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
    "select count(*),$versionChecks from supabase_migrations.schema_migrations"
  $expectedReceipt = "$RequiredMigrations|" +
    (($namedVersions | ForEach-Object { 't' }) -join '|')
  if ($LASTEXITCODE -ne 0 -or $migrationReceipt -ne $expectedReceipt) {
    throw "Exact $RequiredMigrations applied migration receipt differs: $migrationReceipt"
  }
  Write-Output "Exact $RequiredMigrations applied named migration receipt: $migrationReceipt"
  if ($PrepareScreeningProjectBinding -or $Mode -eq 'screening-timer') {
    $screeningExe = [IO.Path]::GetFullPath((Join-Path `
      (Split-Path $supabaseCli -Parent) '..\supabase\bin\supabase.exe'))
    $screeningConfig = Get-Content -LiteralPath `
      (Join-Path $target 'supabase\config.toml') -Raw
    if (-not (Test-Path -LiteralPath $screeningExe -PathType Leaf) -or
        (& $screeningExe --version) -ne '2.84.2' -or
        $screeningConfig -notmatch "(?m)^project_id = `"$([regex]::Escape($projectId))`"\r?$" -or
        $values['API_URL'] -ne $apiOrigin) {
      throw 'Disposable screening project or pinned executable receipt differs'
    }
    $env:ENVOI_GATE2_SCREENING_PROJECT_DIR = $target
    $env:ENVOI_GATE2_SCREENING_PROJECT_ID = $projectId
    $env:ENVOI_GATE2_SCREENING_SUPABASE_EXE = $screeningExe
    Write-Output 'Disposable screening project binding prepared; worker remains off'
  }
  if ($Mode -eq 'joined-report') {
    foreach ($fixture in @(
        @{ source = 'packages\db\fixtures\gate3_fictional_report_receipts.sql';
          target = '/tmp/gate3_fictional_report_receipts.sql' },
        @{ source = 'apps\web\e2e\fixtures\gate5-ui-authored-report.sql';
          target = '/tmp/gate5-ui-authored-report.sql' })) {
      $source = Join-Path $repoRoot $fixture.source
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Joined report fixture is absent: $($fixture.source)"
      }
      & docker cp $source "$($dbContainer):$($fixture.target)" *> (Join-Path $target 'report.log')
      if ($LASTEXITCODE -ne 0) { throw 'Joined report fixture copy failed' }
    }
  }
  if ($JoinedReferral) {
    $roleReceipt = & docker exec $dbContainer psql -U postgres -d postgres -At `
      -v ON_ERROR_STOP=1 -c `
      'grant usage on schema extensions to gate2_fictional_issuer; grant execute on all functions in schema extensions to gate2_fictional_issuer; grant gate2_fictional_issuer to postgres; select rolcanlogin, pg_has_role(''service_role''::regrole, ''gate2_fictional_issuer''::regrole, ''MEMBER'') from pg_roles where rolname = ''gate2_fictional_issuer'''
    if ($LASTEXITCODE -ne 0 -or ($roleReceipt | Select-Object -Last 1) -ne 'f|f') {
      throw 'Joined referral fictional issuer role is unavailable'
    }
  }
  if ($Mode -eq 'screening-timer') {
    $env:ENVOI_GATE2_SCREENING_FIXTURE_WORKER = '1'
    $env:INNGEST_DEV = '1'
    $env:INNGEST_BASE_URL = 'http://127.0.0.1:8288'
  }
  if ($Mode -eq 'full-typed') {
    foreach ($fixture in @(
        @{ source = 'packages\db\fixtures\gate3_fictional_report_receipts.sql';
          target = '/tmp/gate3_fictional_report_receipts.sql'; execute = $false },
        @{ source = 'apps\web\e2e\fixtures\gate5-qualified-report.sql';
          target = '/tmp/gate5-qualified-report.sql'; execute = $true },
        @{ source = 'apps\web\e2e\fixtures\gate5-same-study-report.sql';
          target = '/tmp/gate5-same-study-report.sql'; execute = $false })) {
      $source = Join-Path $repoRoot $fixture.source
      if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Fictional report fixture is absent: $($fixture.source)"
      }
      & docker cp $source "$($dbContainer):$($fixture.target)" *> (Join-Path $target 'report.log')
      if ($LASTEXITCODE -ne 0) { throw 'Fictional report fixture copy failed' }
      if ($fixture.execute) {
        & docker exec $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 `
          -f $fixture.target *> (Join-Path $target 'report.log')
        if ($LASTEXITCODE -ne 0) { throw 'Fictional qualified report seed failed' }
      }
    }
    $visaFixture = Join-Path $repoRoot 'packages\db\scripts\gate2-visa-e2e-fixture.sql'
    Get-Content -LiteralPath $visaFixture -Raw |
      docker exec -i $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 `
        *> (Join-Path $target 'marketplace.log')
    if ($LASTEXITCODE -ne 0) { throw 'Fictional Visa database helper failed' }
    $roleReceipt = & docker exec $dbContainer psql -U postgres -d postgres -At `
      -v ON_ERROR_STOP=1 -c `
      'grant usage on schema extensions to gate2_fictional_issuer; grant execute on all functions in schema extensions to gate2_fictional_issuer; grant gate2_fictional_issuer to postgres; select rolcanlogin, pg_has_role(''service_role''::regrole, ''gate2_fictional_issuer''::regrole, ''MEMBER'') from pg_roles where rolname = ''gate2_fictional_issuer'''
    if ($LASTEXITCODE -ne 0 -or ($roleReceipt | Select-Object -Last 1) -ne 'f|f') {
      throw 'Fictional issuer gained LOGIN or ordinary service membership'
    }
    Write-Output 'Distinct local fictional issuer: NOLOGIN; ordinary service membership denied'
  }
  $env:SUPABASE_URL = $values['API_URL']
  $env:SUPABASE_PUBLISHABLE_KEY = $publishable
  $env:SUPABASE_SERVICE_ROLE_KEY = $service
  $env:ENVOI_APP_ORIGIN = $appOrigin
  $env:ENVOI_TEST_LOCAL_SUPABASE = '1'
  $env:ENVOI_TEST_LOCAL_INBUCKET_URL = $mailOrigin
  if ($AlternatePorts) { $env:ENVOI_GATE5_ALT_SCOPE = '1' }
  if ($Mode -in @('scope', 'joined', 'joined-report')) {
    $env:ENVOI_GATE5_SCOPE_APPROVAL_FIXTURE = '1'
  }
  if ($Mode -ne 'screening-timer') { $env:ENVOI_GATE2_TEST_CHECKOUT_ENABLED = 'true' }
  if ($Mode -eq 'scope') { $env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED = 'true' }
  if ($Mode -eq 'joined' -or $Mode -eq 'joined-report') {
    $env:ENVOI_GATE5_JOINED_SCOPE_FIXTURE = '1'
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED = 'true'
  }
  if ($Mode -eq 'joined-report') {
    $env:ENVOI_GATE5_JOINED_REPORT_FIXTURE = '1'
    $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
    $env:ENVOI_GATE2_EARNINGS_ENABLED = 'true'
  }
  if ($JoinedReferral) {
    $env:ENVOI_GATE5_JOINED_REFERRAL_FIXTURE = '1'
    $env:ENVOI_GATE5_DISTINCT_ISSUER = '1'
    $env:ENVOI_GATE2_REFERRAL_ENABLED = 'true'
  }
  if ($Mode -eq 'joined-refund') {
    $env:ENVOI_GATE5_REFUND_REHEARSAL = '1'
    $env:ENVOI_GATE5_REFUND_UI_AUTHORED = '1'
    $env:ENVOI_GATE5_JOINED_REFUND_FIXTURE = '1'
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED = 'true'
    $env:ENVOI_GATE2_EARNINGS_ENABLED = 'true'
  }
  if ($Mode -eq 'full-typed') {
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_GATE5_FULL_WALKTHROUGH = '1'
    $env:ENVOI_GATE5_ONE_CREATE_119 = '1'
    $env:ENVOI_GATE5_DISTINCT_ISSUER = '1'
    $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
    $env:ENVOI_GATE5_REPORT_FIXTURE = '1'
    $env:ENVOI_GATE1_TEST_LAUNCH = '1'
    $env:ENVOI_GATE2_SCREENING_SHEET_ENABLED = 'true'
    $env:ENVOI_GATE2_SCREENING_VOICE_ENABLED = 'true'
    $env:ENVOI_GATE2_EARNINGS_ENABLED = 'true'
    $env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED = 'true'
    $env:ENVOI_GATE2_REFERRAL_ENABLED = 'true'
  }
  $env:NEXT_TELEMETRY_DISABLED = '1'
  $node = (Get-Command node -ErrorAction Stop).Source
  $nextBin = Join-Path $repoRoot 'apps\web\node_modules\next\dist\bin\next'
  if (-not (Test-Path -LiteralPath $nextBin -PathType Leaf)) {
    throw 'Pinned checkout has no installed Next executable'
  }
  $recorded = Get-Content -LiteralPath $recoveryPath -Raw | ConvertFrom-Json -DateKind String
  if ($recorded.projectId -ne $projectId -or $recorded.ownerPid -ne $PID -or
      $recorded.ownerStartUtc -ne $ownerStartUtc -or
      $recorded.webLaunchState -ne 'not-started') {
    throw 'Recovery marker changed before web launch'
  }
  # A parent death after this write but before the PID receipt is ambiguous.
  # The reaper must preserve marker/Auth instead of assuming no child exists.
  $recorded.webLaunchState = 'pending'
  $recorded | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
  $web = Start-Process -FilePath $node -ArgumentList @($nextBin, 'start',
      '--hostname', '127.0.0.1', '--port', $(if ($AlternatePorts) { '55700' } else { '3100' })) `
    -WorkingDirectory (Join-Path $repoRoot 'apps\web') -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $target 'web.stdout.log') `
    -RedirectStandardError (Join-Path $target 'web.stderr.log') -PassThru
  $webStartUtc = (Get-Process -Id $web.Id -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')
  $recorded = Get-Content -LiteralPath $recoveryPath -Raw | ConvertFrom-Json -DateKind String
  if ($recorded.projectId -ne $projectId -or $recorded.ownerPid -ne $PID -or
      $recorded.ownerStartUtc -ne $ownerStartUtc) {
    throw 'Recovery marker changed before web child receipt'
  }
  $recorded.webPid = $web.Id
  $recorded.webStartUtc = $webStartUtc
  $recorded.webLaunchState = 'running'
  $recorded | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
  $ready = $false
  for ($attempt = 0; $attempt -lt 120; $attempt++) {
    $currentWeb = Get-Process -Id $web.Id -ErrorAction SilentlyContinue
    if (-not $currentWeb -or $currentWeb.StartTime.ToUniversalTime().ToString('o') -ne $webStartUtc) {
      throw 'Owned Next web process exited before readiness'
    }
    try {
      $response = Invoke-WebRequest -Uri "$appOrigin/" -Method Get `
        -TimeoutSec 2 -UseBasicParsing
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { $ready = $true; break }
    } catch { }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'Owned Next web process did not become ready' }
  if ($Mode -eq 'screening-timer') {
    & (Join-Path $repoRoot 'tools\gate2\run-registered-screening-local.ps1') `
      -ExpectedSourceCommit $head -SupabaseExe $screeningExe -Run
    if (-not $?) { throw 'Registered screening timer failed' }
    $currentWeb = Get-Process -Id $web.Id -ErrorAction SilentlyContinue
    if (-not $currentWeb -or
        $currentWeb.StartTime.ToUniversalTime().ToString('o') -ne $webStartUtc) {
      throw 'Owned Next web process changed during registered timer case'
    }
    return
  }
  Push-Location $repoRoot
  try {
    pnpm exec playwright test --config=tools/gate5/scope-playwright.config.ts `
      --project=desktop-chromium --retries=0 `
      --workers=1 "apps/web/e2e/$specName"
    if ($LASTEXITCODE -ne 0) { throw "Signed-in fictional $Mode browser case failed" }
    $currentWeb = Get-Process -Id $web.Id -ErrorAction SilentlyContinue
    if (-not $currentWeb -or $currentWeb.StartTime.ToUniversalTime().ToString('o') -ne $webStartUtc) {
      throw 'Owned Next web process changed during browser case'
    }
  } finally { Pop-Location }
} finally {
  Remove-Item Env:ENVOI_GATE2_SCREENING_PROJECT_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE2_SCREENING_PROJECT_ID -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE2_SCREENING_SUPABASE_EXE -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE2_SCREENING_FIXTURE_WORKER -ErrorAction SilentlyContinue
  Remove-Item Env:INNGEST_DEV -ErrorAction SilentlyContinue
  Remove-Item Env:INNGEST_BASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_JOINED_REFERRAL_FIXTURE -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_ALT_SCOPE -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_DISTINCT_ISSUER -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE2_REFERRAL_ENABLED -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_REFUND_REHEARSAL -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_REFUND_UI_AUTHORED -ErrorAction SilentlyContinue
  Remove-Item Env:ENVOI_GATE5_JOINED_REFUND_FIXTURE -ErrorAction SilentlyContinue
  $cleanupIssues = @()
  $recorded = Get-Content -LiteralPath $recoveryPath -Raw | ConvertFrom-Json -DateKind String
  if ($web -and [int]$recorded.webPid -eq 0 -and $webStartUtc) {
    $recorded.webPid = $web.Id
    $recorded.webStartUtc = $webStartUtc
    $recorded.webLaunchState = 'running'
    $recorded | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
  }
  if ($recorded.webLaunchState -eq 'pending') {
    $cleanupIssues += 'Web launch may have orphaned a child; retain project for owner inspection'
  }
  if ($recorded.webPid -gt 0) {
    $currentWeb = Get-Process -Id ([int]$recorded.webPid) -ErrorAction SilentlyContinue
    if ($currentWeb) {
      if ($currentWeb.StartTime.ToUniversalTime().ToString('o') -ne $recorded.webStartUtc) {
        $cleanupIssues += 'Recorded web PID was reused; refusing web process stop'
      } else {
        & taskkill.exe /PID ([int]$recorded.webPid) /T /F *> $null
        if ($LASTEXITCODE -ne 0) { $cleanupIssues += 'Owned web process stop failed' }
      }
    }
  }
  try {
    & $supabaseCli stop --workdir $target --no-backup *> $null
    if ($LASTEXITCODE -ne 0) { $cleanupIssues += 'Disposable Supabase stop failed' }
  } catch { $cleanupIssues += 'Disposable Supabase stop failed' }
  try {
    $leftovers = @(& docker ps -a --filter "name=$projectId" --format '{{.Names}}')
    if ($LASTEXITCODE -ne 0) { throw 'Could not list disposable containers' }
    foreach ($name in $leftovers) {
      if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($projectId))$") {
        throw 'Refusing unexpected local container'
      }
      & docker stop $name *> $null
      if ($LASTEXITCODE -ne 0) { throw 'Could not stop named disposable container' }
      & docker rm $name *> $null
      if ($LASTEXITCODE -ne 0) { throw 'Could not remove named disposable container' }
    }
    if (@(& docker ps -a --filter "name=$projectId" --format '{{.Names}}').Count -ne 0 -or
        $LASTEXITCODE -ne 0) { throw 'Named disposable containers remain' }
  } catch { $cleanupIssues += $_.Exception.Message }
  foreach ($port in $ports) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
    try { $listener.Start() }
    catch { $cleanupIssues += "Disposable loopback port remains occupied: $port" }
    finally { $listener.Stop() }
  }
  try {
    if ($cleanupIssues.Count -eq 0 -and (Test-Path -LiteralPath $target) -and
        $target.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar) -and
        (Split-Path $target -Leaf) -eq $authLeaf) {
      Remove-Item -LiteralPath $target -Recurse -Force
    }
  } catch { $cleanupIssues += 'Disposable Auth directory removal failed' }
  Write-Output "Disposable Auth directory remains: $(Test-Path -LiteralPath $target)"
  if ($cleanupIssues.Count -eq 0) {
    $recorded = Get-Content -LiteralPath $recoveryPath -Raw | ConvertFrom-Json
    if ($recorded.projectId -ne $projectId -or $recorded.target -ne $target) {
      $cleanupIssues += 'Recovery marker changed during cleanup'
    } else {
      Remove-Item -LiteralPath $recoveryPath -Force
    }
  }
  Write-Output "Scoped recovery marker remains: $(Test-Path -LiteralPath $recoveryPath)"
  if ($cleanupIssues.Count -gt 0) { throw ($cleanupIssues -join '; ') }
}
