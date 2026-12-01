$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runner = Join-Path $PSScriptRoot 'run-registered-screening-local.ps1'
$source = Get-Content -LiteralPath $runner -Raw
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($runner,
  [ref]$tokens, [ref]$errors)
if ($errors.Count -ne 0) { throw 'Registered timer runner does not parse.' }
if ($source -notmatch '--config=tools/gate5/scope-playwright\.config\.ts' -or
    $source -notmatch '\$ownedApp\.webPid' -or
    $source -notmatch 'Get-NetTCPConnection -State Listen -LocalPort 3100' -or
    $source -notmatch 'Test-Gate2OwnedWebListener' -or
    $source -notmatch ':\(exclude\)\.gate5-auth' -or
    $source -notmatch ':\(exclude\)\.gate5-scope-recovery\.json') {
  throw 'Registered timer must use the owned app and its no-webServer browser config.'
}
. (Join-Path $PSScriptRoot 'owned-web-listener.ps1')
$owned = [pscustomobject]@{
  LocalAddress = '127.0.0.1'; LocalPort = 3100; OwningProcess = 8123
}
$foreign = [pscustomobject]@{
  LocalAddress = '127.0.0.1'; LocalPort = 3100; OwningProcess = 9999
}
if (-not (Test-Gate2OwnedWebListener @($owned) 8123) -or
    (Test-Gate2OwnedWebListener @($foreign) 8123) -or
    (Test-Gate2OwnedWebListener @($owned, $foreign) 8123) -or
    (Test-Gate2OwnedWebListener @() 8123)) {
  throw 'The registered timer accepted a foreign or missing web listener.'
}
$pendingAt = $source.IndexOf('Set-Gate2QueueRecoveryState pending')
$launchAt = $source.IndexOf('$queue = Start-Process')
$runningAt = $source.IndexOf('Set-Gate2QueueRecoveryState running')
$stoppedAt = $source.IndexOf('Set-Gate2QueueRecoveryState stopped')
if ($pendingAt -lt 0 -or $pendingAt -ge $launchAt -or
    $launchAt -ge $runningAt -or $runningAt -ge $stoppedAt) {
  throw 'Queue recovery receipt order is not pending, launch, running, stopped.'
}
$queueFunction = $ast.Find({
  param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and
    $node.Name -eq 'Set-Gate2QueueRecoveryState'
}, $true)
if (-not $queueFunction) { throw 'Queue recovery writer is unavailable.' }
. ([scriptblock]::Create($queueFunction.Extent.Text))
$markerFile = New-TemporaryFile
try {
  $recoveryPath = $markerFile.FullName
  $projectId = 'gate5-scope-12345678'
  $head = 'a' * 40
  $ownedApp = [pscustomobject]@{
    webPid = 8123; webStartUtc = '2026-12-01T00:00:00.0000000Z'
  }
  @{
    projectId = $projectId; sourceCommit = $head
    webPid = 8123; webStartUtc = $ownedApp.webStartUtc
    webLaunchState = 'running'
  } | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath
  Set-Gate2QueueRecoveryState pending
  Set-Gate2QueueRecoveryState running 9123 '2026-12-01T00:01:00.0000000Z'
  $receipt = Get-Content -LiteralPath $recoveryPath -Raw |
    ConvertFrom-Json -DateKind String
  if ($receipt.queueLaunchState -ne 'running' -or
      [int]$receipt.queuePid -ne 9123) {
    throw 'Queue process receipt was not recorded.'
  }
  $wrongProcessRefused = $false
  try {
    Set-Gate2QueueRecoveryState stopped 9999 '2026-12-01T00:01:00.0000000Z'
  } catch { $wrongProcessRefused = $true }
  if (-not $wrongProcessRefused) {
    throw 'Queue cleanup accepted a different process ID.'
  }
  Set-Gate2QueueRecoveryState stopped 9123 '2026-12-01T00:01:00.0000000Z'
  $receipt = Get-Content -LiteralPath $recoveryPath -Raw |
    ConvertFrom-Json -DateKind String
  if ($receipt.queueLaunchState -ne 'stopped' -or
      [int]$receipt.queuePid -ne 0) {
    throw 'Queue cleanup receipt was not recorded.'
  }
} finally {
  Remove-Item -LiteralPath $markerFile.FullName -ErrorAction SilentlyContinue
}
$config = Join-Path $repo 'tools\gate5\scope-playwright.config.ts'
if (Test-Path -LiteralPath $config -PathType Leaf) {
  $configSource = Get-Content -LiteralPath $config -Raw
  if ($configSource -match '\bwebServer\s*:' -or
      $configSource -notmatch '127\.0\.0\.1:3100') {
    throw 'The owned-app browser config is not safe for the registered timer.'
  }
  Write-Output 'Registered timer source and owned-app browser config passed.'
} else {
  Write-Output 'Registered timer source passed; owned-app config awaits joined source.'
}
