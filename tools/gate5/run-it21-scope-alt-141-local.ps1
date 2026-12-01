param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')]
    [string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')]
    [string]$ExpectedSpecHash,
  [Parameter(Mandatory)][string]$Repo,
  [switch]$Run
)

# This selector is only for a new EnvoiLabs-gate5-alt-<8hex> worktree.
# It never falls back to the fixed-port Gate 5 Auth project.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'run-scope-138-local.ps1') `
  -ExpectedSourceCommit $ExpectedSourceCommit `
  -ExpectedSpecHash $ExpectedSpecHash `
  -RequiredMigrations 141 -Mode scope -AlternatePorts -Repo $Repo -Run:$Run
