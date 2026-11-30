param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$ExpectedSourceCommit,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($Repo)
$head = (& git -C $root rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -ne $ExpectedSourceCommit) {
  throw 'Exact 136 causal source commit differs from the reviewed handoff'
}
$migrations = Join-Path $root 'packages\db\migrations'
if (@(Get-ChildItem -LiteralPath $migrations -Filter '*.sql' -File).Count -ne 136) {
  throw 'Exact 136 causal source migration count differs'
}
$named = @{
  '20261124021800_gate3_probe_expired_commit_terminal.sql' = '44C93735D8E0B798F3245F822EC290E3BFA1F89FD541BEE59A8629C11E6327A9'
  '20261124021900_gate3_probe_targeted_timeout.sql' = '7CC5DCCFA29B78A000105E005A506FCDA3B00615E81F169926E4990C4A0AFFCD'
  '20261124022200_gate3_exact_evidence_side_identity.sql' = 'E2235BF4AA379F21682359BD32EF950749636FB01E740365CA91C306A4A12C92'
}
foreach ($entry in $named.GetEnumerator()) {
  $path = Join-Path $migrations $entry.Key
  if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or
      (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $entry.Value) {
    throw "Exact 136 named migration absent or changed: $($entry.Key)"
  }
}
if ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne 'true' -or
    $env:STRIPE_SECRET_KEY -or $env:TREMENDOUS_TEST_API_KEY -or
    $env:OPENAI_API_KEY -or $env:GROQ_API_KEY -or $env:VERCEL_ENV) {
  throw 'Exact 136 causal preflight requires clock enabled and no provider or hosted keys'
}
$build = Join-Path $root 'apps\web\.next'
$receiptPath = Join-Path $build 'gate5-causal-build-receipt.json'
$buildIdPath = Join-Path $build 'BUILD_ID'
if (-not (Test-Path -LiteralPath $receiptPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $buildIdPath -PathType Leaf)) {
  throw 'Exact 136 causal build receipt or BUILD_ID is absent'
}
$receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
$lock = Get-FileHash -LiteralPath (Join-Path $root 'pnpm-lock.yaml') -Algorithm SHA256
if ($receipt.sourceCommit -ne $head -or $receipt.lockHash -ne $lock.Hash -or
    $receipt.buildId -ne (Get-Content -LiteralPath $buildIdPath -Raw).Trim() -or
    $receipt.clockEnabled -ne $true) {
  throw 'Exact 136 causal build receipt differs from source, lock, BUILD_ID or clock'
}
Write-Output "Exact 136 causal source/build preflight passed: $head / $($receipt.buildId)"
