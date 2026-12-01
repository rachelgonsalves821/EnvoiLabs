param(
  [Parameter(Mandatory = $true)][string]$ExpectedHead,
  [Parameter(Mandatory = $true)][string]$Gate4FixturePath
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$target = Join-Path $repo 'apps\web\server\gate4\resilience.test.ts'
$actualHead = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $actualHead -ne $ExpectedHead) {
  throw 'The checked-out integration head does not match the coordinator handoff.'
}
if ((& git -C $repo status --porcelain).Length -ne 0) {
  throw 'The integration checkout must be clean before temporary fixture copying.'
}
if (Test-Path -LiteralPath $target) {
  throw 'The temporary Gate 4 fixture target already exists; refusing to overwrite it.'
}
$fixture = (Resolve-Path -LiteralPath $Gate4FixturePath).Path
if (-not (Test-Path -LiteralPath $fixture -PathType Leaf)) {
  throw 'The Gate 4 fixture source is not a file.'
}
$expectedTarget = Join-Path $repo 'apps\web\server\gate4\resilience.test.ts'
$previousFlag = [Environment]::GetEnvironmentVariable('ENVOI_GATE4_TRANSCRIPTION_ACCEPTANCE', 'Process')
try {
  Copy-Item -LiteralPath $fixture -Destination $target
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $fixture).Hash -ne
      (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash) {
    throw 'The temporary Gate 4 fixture copy differs from its owner source.'
  }
  Push-Location $repo
  try {
    & pnpm --filter '@envoi-labs/ai' build
    if ($LASTEXITCODE -ne 0) { throw 'The integrated AI package build failed.' }
    & pnpm --filter '@envoi-labs/ai' exec vitest run `
      test/vendor-adapters.test.ts test/gate1-answer-processor.test.ts
    if ($LASTEXITCODE -ne 0) { throw 'Gate 1 adapter and processor tests failed.' }
    [Environment]::SetEnvironmentVariable('ENVOI_GATE4_TRANSCRIPTION_ACCEPTANCE', '1', 'Process')
    & pnpm exec vitest run apps/web/server/gate4/resilience.test.ts -t `
      'retries primary before fallback and completes only the successful lease|does not complete a stale lease'
    if ($LASTEXITCODE -ne 0) { throw 'Gate 4 two-lease or stale-lease fixture failed.' }
  } finally { Pop-Location }
} finally {
  [Environment]::SetEnvironmentVariable('ENVOI_GATE4_TRANSCRIPTION_ACCEPTANCE', $previousFlag, 'Process')
  if (Test-Path -LiteralPath $target) {
    $resolvedTarget = (Resolve-Path -LiteralPath $target).Path
    if ($resolvedTarget -ne $expectedTarget -or $resolvedTarget -notlike "$repo\*") {
      throw 'Temporary fixture cleanup target is outside the Gate 5 checkout.'
    }
    Remove-Item -LiteralPath $resolvedTarget -Force
  }
}
if (Test-Path -LiteralPath $target) {
  throw 'Temporary Gate 4 fixture remained after the check.'
}
if ((& git -C $repo status --porcelain).Length -ne 0) {
  throw 'The integration checkout changed during the temporary check.'
}
Write-Output "Gate 1/Gate 4 focused synthetic retry checks passed on $actualHead; temporary fixture removed."
