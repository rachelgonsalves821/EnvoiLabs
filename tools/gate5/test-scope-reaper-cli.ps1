$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$markerPath = Join-Path $repo '.gate5-scope-recovery.json'
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
$testRoot = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-reaper-cli-test'))
if ((Test-Path -LiteralPath $markerPath) -or (Test-Path -LiteralPath $target) -or
    (Test-Path -LiteralPath $testRoot) -or
    -not $testRoot.StartsWith($repo + [IO.Path]::DirectorySeparatorChar)) {
  throw 'Refusing CLI recovery test while a scoped project or test directory exists'
}
$project = 'gate5-scope-a1b2c3d4'
$originalProfile = $env:USERPROFILE
$helper = $null
$helperStartUtc = ''
try {
  New-Item -ItemType Directory -Path (Join-Path $target 'supabase') -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $target 'supabase\config.toml') `
    -Value "project_id = `"$project`""
  New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
  $helperScript = Join-Path $testRoot 'held-web.ps1'
  Set-Content -LiteralPath $helperScript -Value 'Start-Sleep -Seconds 120'
  $shell = (Get-Command pwsh -ErrorAction Stop).Source
  $helper = Start-Process -FilePath $shell `
    -ArgumentList @('-NoProfile', '-File', $helperScript) `
    -WindowStyle Hidden -PassThru
  $helperStartUtc = (Get-Process -Id $helper.Id -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')
  @{ projectId = $project; target = $target;
    sourceCommit = '978aaa7ec83f3ebaa38580227f5f0e8071cc4f7b';
    ownerPid = 2147483647; ownerStartUtc = '2000-01-01T00:00:00.0000000Z';
    webPid = $helper.Id; webStartUtc = $helperStartUtc;
    webLaunchState = 'running' } |
    ConvertTo-Json | Set-Content -LiteralPath $markerPath -Encoding utf8
  $env:USERPROFILE = $testRoot
  foreach ($case in @('missing', 'wrong-version')) {
    if ($case -eq 'wrong-version') {
      $fakeCli = Join-Path $testRoot 'AppData\Local\pnpm-cache\dlx\fake\node_modules\.bin\supabase.CMD'
      New-Item -ItemType Directory -Path (Split-Path $fakeCli) -Force | Out-Null
      Set-Content -LiteralPath $fakeCli -Value "@echo off`r`necho 0.0.0"
    }
    $refused = $false
    try {
      & (Join-Path $PSScriptRoot 'reap-scope-138-local.ps1') `
        -ExpectedProjectId $project | Out-Null
    } catch {
      if ($_.Exception.Message -notmatch 'Pinned local Supabase CLI 2.84.2 is unavailable') { throw }
      $refused = $true
    }
    $running = Get-Process -Id $helper.Id -ErrorAction SilentlyContinue
    if (-not $refused -or -not $running -or
        $running.StartTime.ToUniversalTime().ToString('o') -ne $helperStartUtc -or
        -not (Test-Path -LiteralPath $markerPath) -or
        -not (Test-Path -LiteralPath (Join-Path $target 'supabase\config.toml'))) {
      throw "CLI $case refusal did not preserve the owned web process and marker"
    }
    Write-Output "scope reaper $case CLI refusal retained owned process and marker"
  }
} finally {
  $env:USERPROFILE = $originalProfile
  if ($helper) {
    $running = Get-Process -Id $helper.Id -ErrorAction SilentlyContinue
    if ($running -and $running.StartTime.ToUniversalTime().ToString('o') -eq $helperStartUtc) {
      Stop-Process -Id $helper.Id -Force
    }
  }
  if ((Test-Path -LiteralPath $target) -and
      $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -and
      (Split-Path $target -Leaf) -eq '.gate5-auth' -and
      (Get-Content -LiteralPath (Join-Path $target 'supabase\config.toml') -Raw) -match
        "(?m)^project_id = `"$project`"\r?$") {
    Remove-Item -LiteralPath $target -Recurse -Force
  }
  if (Test-Path -LiteralPath $markerPath) {
    $recorded = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
    if ($recorded.projectId -eq $project -and $recorded.webPid -eq $helper.Id) {
      Remove-Item -LiteralPath $markerPath -Force
    }
  }
  if ((Test-Path -LiteralPath $testRoot) -and
      $testRoot.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -and
      (Split-Path $testRoot -Leaf) -eq '.gate5-reaper-cli-test') {
    Remove-Item -LiteralPath $testRoot -Recurse -Force
  }
}
