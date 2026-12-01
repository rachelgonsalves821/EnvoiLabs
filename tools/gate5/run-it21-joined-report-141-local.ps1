param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$PrepareScreeningProjectBinding,
  [switch]$JoinedReferral,
  [switch]$Run
)

# Deliberately refuses before services until Gate 2's reviewed-completion
# helper and preapproval brief controls exist in the exact integrated source.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'run-scope-138-local.ps1') `
  -ExpectedSourceCommit $ExpectedSourceCommit `
  -ExpectedSpecHash $ExpectedSpecHash `
  -RequiredMigrations 141 -Mode joined-report -Repo $Repo `
  -PrepareScreeningProjectBinding:$PrepareScreeningProjectBinding `
  -JoinedReferral:$JoinedReferral -Run:$Run
