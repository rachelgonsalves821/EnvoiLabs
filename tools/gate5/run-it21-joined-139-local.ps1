param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$Run
)

# Opt-in UI-authored study bridge. The selected test uses a fictional Checkout
# provider and withholds the report until reviewed completions are present.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'run-scope-138-local.ps1') `
  -ExpectedSourceCommit $ExpectedSourceCommit `
  -ExpectedSpecHash $ExpectedSpecHash `
  -RequiredMigrations 139 -Mode joined -Repo $Repo -Run:$Run
