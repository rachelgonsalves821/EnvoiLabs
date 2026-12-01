$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runner = Join-Path $PSScriptRoot 'run-registered-screening-local.ps1'
$source = Get-Content -LiteralPath $runner -Raw
$tokens = $null
$errors = $null
[void][Management.Automation.Language.Parser]::ParseFile($runner,
  [ref]$tokens, [ref]$errors)
if ($errors.Count -ne 0) { throw 'Registered timer runner does not parse.' }
if ($source -notmatch '--config=tools/gate5/scope-playwright\.config\.ts' -or
    $source -notmatch '\$ownedApp\.webPid' -or
    $source -notmatch 'Get-NetTCPConnection -State Listen -LocalPort 3100' -or
    $source -notmatch ':\(exclude\)\.gate5-auth' -or
    $source -notmatch ':\(exclude\)\.gate5-scope-recovery\.json') {
  throw 'Registered timer must use the owned app and its no-webServer browser config.'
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
