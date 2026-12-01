param(
  [Parameter(Mandatory)][string]$ManifestPath,
  [Parameter(Mandatory)][string]$OutputPath,
  [Parameter(Mandatory)][string]$ReceiptPath,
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
$output = [IO.Path]::GetFullPath($OutputPath)
$receipt = [IO.Path]::GetFullPath($ReceiptPath)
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
$container = 'supabase_db_' + $projectId
$running = (& docker inspect -f '{{.State.Running}}' $container 2>$null) -join ''
if ($LASTEXITCODE -ne 0 -or $running -ne 'true') {
  throw 'The generated disposable database is not running.'
}
$actualSha = (& git -C $repo rev-parse HEAD).Trim()
$actualBuild = (Get-Content -LiteralPath (Join-Path $repo 'apps\web\.next\BUILD_ID') -Raw).Trim()
if ($SourceSha -ne $actualSha -or $BuildId -ne $actualBuild) {
  throw 'The source or app build receipt does not match.'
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
      coalesce(roots.queued_at, roots.confirmed_floor)) * 1000))
    filter (where roots.completed_at is null), 0)::bigint,
  'terminalCount', count(roots.answer_id) filter (where roots.completed_at is not null),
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
$final = [ordered]@{
  manifestSha256 = $manifestHash.ToLowerInvariant()
  sourceSha = $SourceSha
  buildId = $BuildId
  firstSampleEpochMs = $started.ToUnixTimeMilliseconds()
  finalSampleEpochMs = $lastSample
  terminalPublishedCount = [int]$counts.terminalPublishedCount
  terminalPrivateCount = [int]$counts.terminalPrivateCount
  terminalOtherCount = [int]$counts.terminalOtherCount
}
$final | ConvertTo-Json -Compress |
  Set-Content -LiteralPath $receipt -Encoding utf8
