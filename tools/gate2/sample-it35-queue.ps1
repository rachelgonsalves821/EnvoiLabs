param(
  [Parameter(Mandatory)][string]$ManifestPath,
  [Parameter(Mandatory)][string]$OutputPath,
  [Parameter(Mandatory)][string]$ReceiptPath,
  [Parameter(Mandatory)][string]$UploadLogPath,
  [Parameter(Mandatory)][string]$SupabaseExe,
  [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{64}$')]
    [string]$ExpectedManifestSha256,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$SourceSha,
  [Parameter(Mandatory)][string]$BuildId,
  [ValidateRange(360, 900)][int]$DurationSeconds = 420
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$project = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
$configPath = Join-Path $project 'supabase\config.toml'
$buildReceiptPath = Join-Path $repo 'apps\web\.next\gate5-marketplace-build-receipt.json'
$output = [IO.Path]::GetFullPath($OutputPath)
$receipt = [IO.Path]::GetFullPath($ReceiptPath)
$uploadLog = [IO.Path]::GetFullPath($UploadLogPath)
$manifest = [IO.Path]::GetFullPath($ManifestPath)
if ($env:ENVOI_IT35_LOCAL -ne '1' -or
    $env:ENVOI_TEST_LOCAL_SUPABASE -ne '1' -or
    $env:SUPABASE_URL -ne 'http://127.0.0.1:54321' -or
    $env:ENVOI_APP_ORIGIN -ne 'http://127.0.0.1:3100' -or
    $env:VERCEL_ENV -or $env:OPENAI_API_KEY -or $env:GROQ_API_KEY -or
    $env:ENVOI_GATE3_PROBE_FIXTURE_ENABLED -eq '1' -or
    $env:ENVOI_GATE3_ANALYST_ENABLED -eq '1') {
  throw 'IT-3.5 sampling requires the local provider-off project.'
}
if (-not (Test-Path -LiteralPath $configPath) -or
    -not $output.StartsWith($project + [IO.Path]::DirectorySeparatorChar,
      [StringComparison]::OrdinalIgnoreCase) -or
    -not $receipt.StartsWith($project + [IO.Path]::DirectorySeparatorChar,
      [StringComparison]::OrdinalIgnoreCase) -or
    -not $uploadLog.StartsWith($project + [IO.Path]::DirectorySeparatorChar,
      [StringComparison]::OrdinalIgnoreCase) -or
    -not $manifest.StartsWith($project + [IO.Path]::DirectorySeparatorChar,
      [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $output) -or
    (Test-Path -LiteralPath $receipt)) {
  throw 'The private manifest and new receipts must be inside .gate5-auth.'
}
$manifestHash = (Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash
if (-not [string]::Equals($manifestHash, $ExpectedManifestSha256,
    [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The private manifest hash does not match the upload runner receipt.'
}
$config = Get-Content -LiteralPath $configPath -Raw
$projectId = [regex]::Match($config, '(?m)^project_id = "(gate5-scope-[a-f0-9]{8})"\r?$').Groups[1].Value
if (-not $projectId) { throw 'The generated project ID is missing.' }
$cli = [IO.Path]::GetFullPath($SupabaseExe)
if (-not $cli.EndsWith('\node_modules\supabase\bin\supabase.exe',
    [StringComparison]::OrdinalIgnoreCase) -or
    -not (Test-Path -LiteralPath $cli -PathType Leaf) -or
    ((& $cli --version) -join '').Trim() -ne '2.84.2') {
  throw 'The pinned local Supabase executable is unavailable.'
}
$status = & $cli status --workdir $project --output env 2>$null
if ($LASTEXITCODE -ne 0) { throw 'The generated project status is unavailable.' }
$statusFields = @{}
foreach ($line in @($status)) {
  if ($line -match '^([A-Z_]+)=(.*)$') {
    $statusFields[$Matches[1]] = $Matches[2].Trim('"')
  }
}
$statusKey = if ($statusFields.ContainsKey('SERVICE_ROLE_KEY')) {
  $statusFields['SERVICE_ROLE_KEY']
} else { $statusFields['SECRET_KEY'] }
if ($statusFields['API_URL'] -ne $env:SUPABASE_URL -or
    -not $statusKey -or -not $env:SUPABASE_SERVICE_ROLE_KEY) {
  throw 'The fixed API does not belong to this generated project.'
}
$keyBytes = [Text.Encoding]::UTF8.GetBytes($statusKey)
$expectedKeyBytes = [Text.Encoding]::UTF8.GetBytes($env:SUPABASE_SERVICE_ROLE_KEY)
if ($keyBytes.Length -ne $expectedKeyBytes.Length -or
    -not [Security.Cryptography.CryptographicOperations]::FixedTimeEquals(
      $keyBytes, $expectedKeyBytes)) {
  throw 'The fixed API service key differs from the generated project.'
}
$container = 'supabase_db_' + $projectId
$running = (& docker inspect -f '{{.State.Running}}' $container 2>$null) -join ''
if ($LASTEXITCODE -ne 0 -or $running -ne 'true') {
  throw 'The generated disposable database is not running.'
}
$actualSha = (& git -C $repo rev-parse HEAD).Trim()
$actualBuild = (Get-Content -LiteralPath (Join-Path $repo 'apps\web\.next\BUILD_ID') -Raw).Trim()
$lockHash = (Get-FileHash -LiteralPath (Join-Path $repo 'pnpm-lock.yaml') -Algorithm SHA256).Hash
$buildReceipt = Get-Content -LiteralPath $buildReceiptPath -Raw | ConvertFrom-Json
if ($SourceSha -ne $actualSha -or $BuildId -ne $actualBuild -or
    $buildReceipt.sourceCommit -ne $actualSha -or
    $buildReceipt.buildId -ne $actualBuild -or
    $buildReceipt.lockHash -ne $lockHash -or
    @(& git -C $repo status --porcelain).Count -ne 0) {
  throw 'The clean source, lockfile or app build receipt does not match.'
}
$rows = @(Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json)
if ($rows.Count -ne 200) { throw 'The private manifest must have 200 answers.' }
$uuid = '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$respondents = @(); $sessions = @(); $cookies = @()
$ids = @($rows | ForEach-Object {
  $identities = @($_.answerId, $_.guideQuestionId,
    $_.respondentId, $_.sessionId)
  if ((($_.PSObject.Properties.Name | Sort-Object) -join ',') -ne
      'answerId,cookie,guideQuestionId,respondentId,sessionId' -or
      @($identities | Where-Object {
        $_ -isnot [string] -or $_ -notmatch $uuid }).Count -ne 0 -or
      -not ($_.cookie -is [string]) -or
      [string]::IsNullOrWhiteSpace($_.cookie)) {
    throw 'The private manifest has an invalid row shape or identity.'
  }
  $respondents += $_.respondentId.ToLowerInvariant()
  $sessions += $_.sessionId.ToLowerInvariant()
  $cookies += $_.cookie.Trim()
  $_.answerId.ToLowerInvariant()
})
if (@($ids | Select-Object -Unique).Count -ne 200 -or
    @($respondents | Select-Object -Unique).Count -ne 200 -or
    @($sessions | Select-Object -Unique).Count -ne 200 -or
    @($cookies | Select-Object -Unique).Count -ne 200) {
  throw 'The private manifest must have 200 distinct participants and attempts.'
}
$values = ($ids | ForEach-Object { "('$_'::uuid)" }) -join ','
$sql = @"
with scoped(answer_id) as (values $values),
confirmed as (
  select distinct upload.confirmed_answer_id as answer_id,
    answer.created_at as confirmed_floor
  from internal.gate1_audio_uploads as upload
  join scoped on scoped.answer_id = upload.confirmed_answer_id
  join public.answers as answer on answer.id = upload.confirmed_answer_id
), roots as (
  select confirmed.answer_id, confirmed.confirmed_floor,
    job.queued_at, job.completed_at, job.result_status
  from confirmed left join internal.gate1_answer_jobs as job
    on job.answer_id = confirmed.answer_id
), forbidden as (
  select
    (select count(*) from internal.gate3_probe_opportunities as opportunity
     join scoped on scoped.answer_id = opportunity.answer_id) +
    (select count(*) from internal.gate3_analysis_requests as request
     where request.study_id in (
       select distinct session.study_id from public.answers as answer
       join public.sessions as session on session.id = answer.session_id
       join scoped on scoped.answer_id = answer.id)) as count
)
select json_build_object(
  'pendingCount', count(roots.answer_id) filter (where roots.completed_at is null),
  'oldestPendingAgeMs', coalesce(max(greatest(0,
    extract(epoch from statement_timestamp() -
      least(roots.queued_at, roots.confirmed_floor)) * 1000))
    filter (where roots.completed_at is null), 0)::bigint,
  'terminalCount', count(roots.answer_id) filter (where roots.completed_at is not null),
  'maxTerminalQueueAgeMs', coalesce(max(greatest(0,
    extract(epoch from roots.completed_at -
      least(roots.queued_at, roots.confirmed_floor)) * 1000))
    filter (where roots.completed_at is not null), 0)::bigint,
  'terminalPublishedCount', count(roots.answer_id) filter
    (where roots.completed_at is not null and roots.result_status = 'published'),
  'terminalPrivateCount', count(roots.answer_id) filter
    (where roots.completed_at is not null and roots.result_status = 'private'),
  'terminalOtherCount', count(roots.answer_id) filter
    (where roots.completed_at is not null and roots.result_status is distinct from 'published'
      and roots.result_status is distinct from 'private'),
  'forbiddenCount', max(forbidden.count))::text
from forbidden left join roots on true;
"@
$lastSample = $null
$started = [DateTimeOffset]::UtcNow
while (([DateTimeOffset]::UtcNow - $started).TotalSeconds -lt $DurationSeconds) {
  $sampleAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($null -ne $lastSample -and $sampleAt - $lastSample -gt 5000) {
    throw 'A queue sample gap exceeded five seconds.'
  }
  $result = ($sql | & docker exec -i $container psql -X -A -t -U postgres -d postgres -v ON_ERROR_STOP=1)
  if ($LASTEXITCODE -ne 0 -or @($result).Count -ne 1) {
    throw 'The private single-snapshot queue read failed.'
  }
  $counts = @($result)[0] | ConvertFrom-Json
  if ($counts.forbiddenCount -ne 0) {
    throw 'Probe or analyst work is present; this sampler cannot account for it.'
  }
  $line = [ordered]@{
    observedEpochMs = $sampleAt
    pendingCount = [int]$counts.pendingCount
    oldestPendingAgeMs = [int64]$counts.oldestPendingAgeMs
    terminalCount = [int]$counts.terminalCount
  } | ConvertTo-Json -Compress
  Add-Content -LiteralPath $output -Value $line -Encoding utf8
  $lastSample = $sampleAt
  Start-Sleep -Seconds 2
}
if (-not [string]::Equals(
    (Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash,
    $manifestHash, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The private manifest changed during sampling.'
}
if ([int]$counts.pendingCount -ne 0 -or
    [int]$counts.terminalCount -ne 200) {
  throw 'The 200 fictional root jobs have not all reached a terminal state.'
}
if ([int64]$counts.maxTerminalQueueAgeMs -gt 60000) {
  throw 'A completed root job exceeded the 60-second queue limit.'
}
if (-not (Test-Path -LiteralPath $uploadLog -PathType Leaf)) {
  throw 'The matching fictional upload log is unavailable.'
}
$uploads = @(Get-Content -LiteralPath $uploadLog | Where-Object {
  $_.Contains('ENVOI_IT35 ') } | ForEach-Object {
  $marker = $_.IndexOf('ENVOI_IT35 ')
  $_.Substring($marker + 'ENVOI_IT35 '.Length) | ConvertFrom-Json
})
if ($uploads.Count -ne 200 -or
    @($uploads | Select-Object -ExpandProperty slot -Unique).Count -ne 200 -or
    @($uploads | Where-Object {
      $_.sourceSha -ne $SourceSha -or $_.buildId -ne $BuildId -or
      -not ($_.finishedEpochMs -is [long] -or
        $_.finishedEpochMs -is [int] -or
        $_.finishedEpochMs -is [double]) }).Count -ne 0 -or
    $started.ToUnixTimeMilliseconds() -gt
      ($uploads | Measure-Object -Property finishedEpochMs -Minimum).Minimum -or
    $lastSample -lt
      ($uploads | Measure-Object -Property finishedEpochMs -Maximum).Maximum + 60000) {
  throw 'Upload and queue receipts do not share a complete source/build/time horizon.'
}
$queueHash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash
$uploadHash = (Get-FileHash -LiteralPath $uploadLog -Algorithm SHA256).Hash
$final = [ordered]@{
  manifestSha256 = $manifestHash.ToLowerInvariant()
  queueSha256 = $queueHash.ToLowerInvariant()
  uploadLogSha256 = $uploadHash.ToLowerInvariant()
  buildReceiptSha256 = (Get-FileHash -LiteralPath $buildReceiptPath -Algorithm SHA256).Hash.ToLowerInvariant()
  projectId = $projectId
  sourceSha = $SourceSha
  lockSha256 = $lockHash.ToLowerInvariant()
  buildId = $BuildId
  firstSampleEpochMs = $started.ToUnixTimeMilliseconds()
  finalSampleEpochMs = $lastSample
  terminalPublishedCount = [int]$counts.terminalPublishedCount
  terminalPrivateCount = [int]$counts.terminalPrivateCount
  terminalOtherCount = [int]$counts.terminalOtherCount
  maxTerminalQueueAgeMs = [int64]$counts.maxTerminalQueueAgeMs
}
$final | ConvertTo-Json -Compress |
  Set-Content -LiteralPath $receipt -Encoding utf8
