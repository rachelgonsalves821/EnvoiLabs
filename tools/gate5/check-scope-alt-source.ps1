$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'scope-alt-config.ps1')
$source = "project_id = `"gate5-alt-1234abcd`"`n`n" +
  (Get-Content -LiteralPath (Join-Path $repo `
    'packages\db\scripts\auth-test-config.toml') -Raw)
$mapped = ConvertTo-Gate5AltConfig -Source $source
foreach ($required in @('port = 55721', 'port = 55722',
    'shadow_port = 55725', 'port = 55724', 'port = 55723',
    'http://127.0.0.1:55700')) {
  if (-not $mapped.Contains($required)) { throw "Alternate port map omitted $required" }
}
if ($mapped -match '127\.0\.0\.1:3100|\b5432[0-9]\b') {
  throw 'Alternate config names a fixed fixture port'
}
$tampered = $source.Replace('port = 54324', 'port = 54329')
try {
  ConvertTo-Gate5AltConfig -Source $tampered | Out-Null
  throw 'Tampered Auth config was accepted'
} catch {
  if ($_.Exception.Message -notmatch 'source differs') { throw }
}
$runner = Join-Path $PSScriptRoot 'run-scope-138-local.ps1'
$dummy = '0' * 40
$hash = '0' * 64
try {
  & $runner -ExpectedSourceCommit $dummy -ExpectedSpecHash $hash `
    -RequiredMigrations 141 -Mode joined-report -AlternatePorts -Repo $repo
  throw 'Wrong alternate mode was accepted'
} catch {
  if ($_.Exception.Message -notmatch 'reserved for the first') { throw }
}
try {
  & $runner -ExpectedSourceCommit $dummy -ExpectedSpecHash $hash `
    -RequiredMigrations 141 -Mode scope -AlternatePorts `
    -Repo (Split-Path $repo -Parent)
  throw 'Non-isolated checkout was accepted'
} catch {
  if ($_.Exception.Message -notmatch 'new isolated Gate 5 worktree') { throw }
}
if ((Test-Path -LiteralPath (Join-Path $repo '.gate5-alt-auth')) -or
    (Test-Path -LiteralPath (Join-Path $repo '.gate5-alt-recovery.json'))) {
  throw 'Source-only refusal created an alternate project'
}
$reaper = Get-Content -LiteralPath (Join-Path $PSScriptRoot `
  'reap-scope-alt-141-local.ps1') -Raw
if ($reaper -match 'gate5-scope-|\.gate5-auth' -or
    $reaper -notmatch '\.gate5-alt-auth' -or
    $reaper -notmatch 'gate5-alt-') {
  throw 'Alternate recovery source references a fixed-port project'
}
Write-Output 'Alternate config and early project/mode refusals: PASS; no service started'
