param(
  [Parameter(Mandatory)][string]$ManifestPath,
  [Parameter(Mandatory)][string]$OutputPath,
  [Parameter(Mandatory)][string]$SourceSha,
  [Parameter(Mandatory)][string]$BuildId,
  [ValidateRange(65, 900)][int]$DurationSeconds = 180
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$project = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
$configPath = Join-Path $project 'supabase\config.toml'
$output = [IO.Path]::GetFullPath($OutputPath)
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
    -not $manifest.StartsWith($project + [IO.Path]::DirectorySeparatorChar,
      [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $output)) {
  throw 'The private manifest and new numeric output must be inside .gate5-auth.'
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
$ids = @($rows | ForEach-Object {
  $parsed = [guid]::Empty
  if (-not [guid]::TryParse($_.answerId, [ref]$parsed)) {
    throw 'The private manifest has an invalid answer ID.'
  }
  $parsed.ToString()
})
if (@($ids | Select-Object -Unique).Count -ne 200) {
  throw 'The private manifest must have 200 distinct answer IDs.'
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
    job.queued_at, job.completed_at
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
