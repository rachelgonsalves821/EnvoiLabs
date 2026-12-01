$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$markerPath = Join-Path $repo '.gate5-scope-recovery.json'
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
if ((Test-Path -LiteralPath $markerPath) -or (Test-Path -LiteralPath $target)) {
  throw 'Refusing marker test while a scope project exists'
}
$project = 'gate5-scope-a1b2c3d4'
$marker = @{ projectId = $project; target = $target;
  sourceCommit = 'b71da7ba54c2713e69099ee4f1c57b143c374577';
  ownerPid = 2147483647; ownerStartUtc = '2000-01-01T00:00:00.0000000Z';
  webPid = 0; webStartUtc = ''; webLaunchState = 'pending' }
try {
  foreach ($case in @(
      @{ state = 'pending'; expected = 'Web launch has no verified PID/start receipt' },
      @{ state = 'running'; expected = 'Recorded web process ID was reused' })) {
    $marker.webLaunchState = $case.state
    if ($case.state -eq 'running') {
      $marker.webPid = $PID
      $marker.webStartUtc = '2000-01-01T00:00:00.0000000Z'
    }
    $marker | ConvertTo-Json | Set-Content -LiteralPath $markerPath -Encoding utf8
    $refused = $false
    try {
      & (Join-Path $PSScriptRoot 'reap-scope-138-local.ps1') `
        -ExpectedProjectId $project | Out-Null
    } catch {
      if ($_.Exception.Message -notmatch [regex]::Escape($case.expected)) { throw }
      $refused = $true
    }
    if (-not $refused -or -not (Test-Path -LiteralPath $markerPath) -or
        (Test-Path -LiteralPath $target) -or
        -not (Get-Process -Id $PID -ErrorAction SilentlyContinue)) {
      throw "Scope reaper did not safely refuse $($case.state) marker"
    }
    Write-Output "scope reaper $($case.state) marker refusal passed"
  }
} finally {
  if (Test-Path -LiteralPath $markerPath) {
    Remove-Item -LiteralPath $markerPath -Force
  }
}
