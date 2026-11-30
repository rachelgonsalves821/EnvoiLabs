param([switch]$Run, [switch]$NoEchoExclusion)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (-not $Run) { throw 'Explicit -Run opt-in is required; no local stack is started by this harness.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Push-Location $repo
try {
  if ($env:ENVOI_TEST_LOCAL_SUPABASE -ne '1' -or
    $env:SUPABASE_URL -ne 'http://127.0.0.1:54321' -or
    $env:ENVOI_APP_ORIGIN -ne 'http://127.0.0.1:3100' -or
    -not $env:SUPABASE_SERVICE_ROLE_KEY) {
    throw 'An already running isolated loopback Auth/database and app are required.'
  }
  $dirty = @(git status --porcelain | Where-Object { $_ -notmatch '^\?\? \.gate5-auth/$' })
  if ($LASTEXITCODE -ne 0 -or $dirty.Count -gt 0) {
    throw 'Commit the exact combined source; only the active disposable .gate5-auth directory may be untracked.'
  }
  foreach ($file in @('apps/web/.next/BUILD_ID', 'apps/web/e2e/gate4-performance.spec.ts',
      'tools/gate4/check-interview-bundle.mjs', 'tools/gate4/summarize-interview-runs.mjs',
      'tools/gate4/playwright-performance.config.mjs',
      'packages/ui/src/echo-webgl.ts')) {
    if (-not (Test-Path -LiteralPath $file)) { throw "Missing combined build or fixture: $file" }
  }
  $revision = (git rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0 -or $revision -notmatch '^[a-f0-9]{40}$') { throw 'Invalid source revision.' }
  $buildId = (Get-Content -LiteralPath 'apps/web/.next/BUILD_ID' -Raw).Trim()
  if ($buildId -notmatch '^[A-Za-z0-9_-]{8,100}$') { throw 'Invalid production build ID.' }
  $nextVersion = (Get-Content -LiteralPath 'apps/web/package.json' -Raw | ConvertFrom-Json).dependencies.next

  # Strict acceptance requires a manifest-exclusive WebGL chunk; diagnostic mode excludes none.
  $buildRoot = (Resolve-Path -LiteralPath 'apps/web/.next').Path
  $echoChunk = $null
  if (-not $NoEchoExclusion) {
    $inspectionText = @(node tools/gate4/check-interview-bundle.mjs `
      --build-dir $buildRoot --source-sha $revision --build-id $buildId)
    if ($LASTEXITCODE -ne 0) { throw 'The WebGL-aware bundle inspector must prove the Echo split first.' }
    $inspection = ($inspectionText -join "`n") | ConvertFrom-Json
    $exclusive = @($inspection.excludedLazyEcho)
    if ($inspection.echoSeparated -ne $true -or
      $inspection.echoImplementationInInitial -or $exclusive.Count -ne 1 -or
      $exclusive[0].file -notmatch '^static/chunks/[A-Za-z0-9._-]+\.js$') {
      throw 'One exclusive lazy Echo renderer chunk was not proven.'
    }
    $echoChunk = $exclusive[0].file
  }

  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
  $output = Join-Path $repo "apps/web/.next/gate4-perf/$($revision.Substring(0, 12))-$stamp"
  if (Test-Path -LiteralPath $output) { throw 'The performance output directory already exists.' }
  New-Item -ItemType Directory -Path $output | Out-Null
  $env:ENVOI_PERF_REVISION = $revision
  $env:ENVOI_PERF_BUILD_ID = $buildId
  if ($NoEchoExclusion) {
    Remove-Item Env:ENVOI_ECHO_CHUNK -ErrorAction SilentlyContinue
    $env:ENVOI_PERF_NO_ECHO_EXCLUSION = '1'
  } else {
    $env:ENVOI_ECHO_CHUNK = $echoChunk
    $env:ENVOI_PERF_NO_ECHO_EXCLUSION = '0'
  }
  $env:ENVOI_PERF_OUTPUT = $output
  $env:ENVOI_PERF_RUNS = '20'
  $env:ENVOI_PERF_ORDER = 'voice-first'
  $env:ENVOI_PERF_CPU_PROFILE = '0'
  $env:ENVOI_PERF_TRACE = '1'
  $env:ENVOI_PERF_FINAL_WEBGL = '1'
  [ordered]@{
    revision = $revision; buildId = $buildId; nextVersion = $nextVersion
    echoChunk = $echoChunk; noEchoExclusion = [bool]$NoEchoExclusion; plannedRunsPerMode = 20
    profile = 'Pixel 7 Chromium; 4x CPU; 150ms; 1.6Mbps down; 0.75Mbps up'
    source = 'Fictional respondent on isolated loopback Auth and production Next build'
  } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output 'run-manifest.json')

  pnpm exec playwright test --config tools/gate4/playwright-performance.config.mjs `
    gate4-performance.spec.ts --project desktop-chromium --workers 1 --retries 0
  $testExit = $LASTEXITCODE
  $samplesFile = Join-Path $output 'samples-voice-first.jsonl'
  $failuresFile = Join-Path $output 'failures-voice-first.jsonl'
  $metricsFile = Join-Path $output 'metrics-voice-first.json'
  $samples = if (Test-Path -LiteralPath $samplesFile) { @(Get-Content -LiteralPath $samplesFile) } else { @() }
  $failures = if (Test-Path -LiteralPath $failuresFile) { @(Get-Content -LiteralPath $failuresFile) } else { @() }
  $summary = $null
  $summaryError = $null
  if ($testExit -eq 0 -and (Test-Path -LiteralPath $metricsFile)) {
    $summaryText = @(node tools/gate4/summarize-interview-runs.mjs $metricsFile)
    if ($LASTEXITCODE -eq 0) {
      try { $summary = ($summaryText -join "`n") | ConvertFrom-Json }
      catch { $summaryError = 'Invalid diagnostic summary JSON' }
    } else { $summaryError = 'Diagnostic summarizer failed' }
  }
  $complete = $testExit -eq 0 -and $samples.Count -eq 40 -and $failures.Count -eq 0 -and
    $null -ne $summary -and $summary.modes.voice.count -eq 20 -and
    $summary.modes.typed.count -eq 20
  $candidate = -not $NoEchoExclusion -and $complete -and @($summary.warnings).Count -eq 0 -and
    $summary.modes.voice.lcpP75Ms -lt 2500 -and $summary.modes.typed.lcpP75Ms -lt 2500 -and
    $summary.modes.voice.nonEchoJsMaxBytes -lt 200000 -and
    $summary.modes.typed.nonEchoJsMaxBytes -lt 200000 -and
    $summary.modes.voice.echoRequestCount -eq 20 -and
    $summary.modes.typed.echoRequestCount -eq 0
  $outcome = if (-not $complete) { 'incomplete' } elseif ($NoEchoExclusion) {
    'diagnostic_only_echo_unverified'
  } elseif ($candidate) {
    'candidate_pass_pending_trace_review'
  } else { 'candidate_fail' }
  $verdict = [ordered]@{
    outcome = $outcome; revision = $revision; buildId = $buildId; nextVersion = $nextVersion
    profile = 'Pixel 7 Chromium; 4x CPU; 150ms; 1.6Mbps down; 0.75Mbps up'
    plannedRunsPerMode = 20; completedSamples = $samples.Count; failedAttempts = $failures.Count
    playwrightExitCode = $testExit; echoChunk = $echoChunk
    noEchoExclusion = [bool]$NoEchoExclusion
    output = $output; summary = $summary; summaryError = $summaryError
  }
  $verdict | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $output 'verdict.json')
  Write-Output "Gate 4 mobile result: $outcome; samples $($samples.Count)/40; failures $($failures.Count)."
  Write-Output "Local artifacts: $output"
  if (-not $candidate) { exit 1 }
} finally {
  Pop-Location
}
