param([string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path)

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath($Repo)
$buildRoot = Join-Path $repoRoot 'apps\web\.next'
$buildIdPath = Join-Path $buildRoot 'BUILD_ID'
$lockPath = Join-Path $repoRoot 'pnpm-lock.yaml'
$staticRoot = Join-Path $buildRoot 'static'
if ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne 'true' -or
    -not (Test-Path -LiteralPath $buildIdPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $lockPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $staticRoot -PathType Container)) {
  throw 'A completed local clock-enabled web build and lockfile are required'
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
$chunks = @(& rg -l --fixed-strings '/api/respondent/probes/upload-clock' `
  $staticRoot -g '*.js' | Sort-Object)
if ($LASTEXITCODE -ne 0 -or $chunks.Count -eq 0) {
  throw 'The built browser bundle has no upload-clock path'
}
$chunk = [IO.Path]::GetFullPath($chunks[0])
if (-not $chunk.StartsWith($staticRoot + [IO.Path]::DirectorySeparatorChar)) {
  throw 'Built browser chunk resolved outside the static output'
}
$receipt = [ordered]@{
  sourceCommit = $sourceCommit
  lockHash = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
  buildId = (Get-Content -LiteralPath $buildIdPath -Raw).Trim()
  clockEnabled = $true
  chunkPath = [IO.Path]::GetRelativePath($buildRoot, $chunk)
  chunkHash = (Get-FileHash -LiteralPath $chunk -Algorithm SHA256).Hash
  createdUtc = (Get-Date).ToUniversalTime().ToString('o')
}
if ($receipt.buildId -notmatch '^[A-Za-z0-9_-]+$') {
  throw 'Invalid built app ID'
}
$path = Join-Path $buildRoot 'gate5-causal-build-receipt.json'
$receipt | ConvertTo-Json -Depth 2 | Set-Content -LiteralPath $path -Encoding utf8
Write-Output "Causal build receipt bound to $($receipt.sourceCommit) / $($receipt.buildId)"
