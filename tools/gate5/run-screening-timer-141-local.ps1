param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$Run
)

# Separate from the joined-report browser. The Gate 5 parent owns the random
# disposable project/web child; Gate 2 owns queue registration, seed and case.
& (Join-Path $PSScriptRoot 'run-scope-138-local.ps1') `
  -ExpectedSourceCommit $ExpectedSourceCommit `
  -ExpectedSpecHash $ExpectedSpecHash `
  -RequiredMigrations 141 -Mode screening-timer -Repo $Repo -Run:$Run
