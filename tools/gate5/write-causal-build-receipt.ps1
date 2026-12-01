param(
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$MarketplaceDefaultOff
)

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath($Repo)
$buildRoot = Join-Path $repoRoot 'apps\web\.next'
$buildIdPath = Join-Path $buildRoot 'BUILD_ID'
$lockPath = Join-Path $repoRoot 'pnpm-lock.yaml'
$staticRoot = Join-Path $buildRoot 'static'
if ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne $(if ($MarketplaceDefaultOff) { 'false' } else { 'true' }) -or
    -not (Test-Path -LiteralPath $buildIdPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $lockPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $staticRoot -PathType Container)) {
  throw 'A completed local build with the selected probe clock mode and lockfile is required'
}
Push-Location $repoRoot
try {
  $paths = @('apps/web/app', 'apps/web/components', 'apps/web/server',
    'packages/contracts/src', 'packages/core/src', 'packages/db/src',
    'packages/services/src', 'packages/ai/src', 'pnpm-lock.yaml')
  $dirty = @(git status --porcelain -- $paths)
  if ($LASTEXITCODE -ne 0 -or $dirty.Count -ne 0) {
    throw 'Product source or lockfile is dirty; rebuild from a pinned source'
  }
  $sourceCommit = (& git rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0 -or $sourceCommit -notmatch '^[0-9a-f]{40}$') {
    throw 'No pinned application source commit'
  }
} finally { Pop-Location }
$pageRoot = Join-Path $staticRoot 'chunks\app\(respondent)\r\interviews\[inviteId]'
$chunks = @(Get-ChildItem -LiteralPath $pageRoot -Filter 'page-*.js' -File `
  -ErrorAction SilentlyContinue)
if ($chunks.Count -ne 1) {
  throw 'Expected one built typed interview page chunk'
}
$chunk = [IO.Path]::GetFullPath($chunks[0].FullName)
if (-not $chunk.StartsWith($staticRoot + [IO.Path]::DirectorySeparatorChar)) {
  throw 'Built browser chunk resolved outside the static output'
}
$pageBytes = Get-Content -LiteralPath $chunk -Raw
if ($MarketplaceDefaultOff) {
  if ($pageBytes.Contains('browserUploadKind:"text_save_response"')) {
    throw 'Default-off marketplace build unexpectedly requests the probe clock'
  }
} elseif (-not $pageBytes.Contains('/api/respondent/probes/upload-clock') -or
    -not $pageBytes.Contains('browserUploadKind:"text_save_response"') -or
    $pageBytes -notmatch '\.clock\?\?=') {
  throw 'Built causal typed interview page omitted the public clock call'
}
$receipt = [ordered]@{
  sourceCommit = $sourceCommit
  lockHash = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
  buildId = (Get-Content -LiteralPath $buildIdPath -Raw).Trim()
  clockEnabled = -not $MarketplaceDefaultOff
  chunkPath = [IO.Path]::GetRelativePath($buildRoot, $chunk)
  chunkHash = (Get-FileHash -LiteralPath $chunk -Algorithm SHA256).Hash
  createdUtc = (Get-Date).ToUniversalTime().ToString('o')
}
if ($receipt.buildId -notmatch '^[A-Za-z0-9_-]+$') {
  throw 'Invalid built app ID'
}
$path = Join-Path $buildRoot $(if ($MarketplaceDefaultOff) {
  'gate5-marketplace-build-receipt.json'
} else { 'gate5-causal-build-receipt.json' })
$receipt | ConvertTo-Json -Depth 2 | Set-Content -LiteralPath $path -Encoding utf8
Write-Output "Local build receipt bound to $($receipt.sourceCommit) / $($receipt.buildId) / clock=$($receipt.clockEnabled)"
