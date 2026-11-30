param(
  [ValidateSet('full-typed', 'paid-voice', 'refund-12-11', 'issuer-recovery')]
    [string]$Mode,
  [string]$Repo = (Join-Path $PSScriptRoot '..\..')
)
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath($Repo)
$marketplace = 'apps\web\e2e\gate2-marketplace.spec.ts'
$refund = 'apps\web\e2e\gate5-refund-12-11.spec.ts'
$spec = if ($Mode -eq 'refund-12-11') { $refund } else { $marketplace }
$specPath = Join-Path $repoRoot $spec
if (-not (Test-Path -LiteralPath $specPath -PathType Leaf)) {
  throw "Walkthrough selector is missing: $spec"
}
$source = Get-Content -LiteralPath $specPath -Raw
$required = switch ($Mode) {
  'full-typed' { @(
      'ENVOI_GATE5_FULL_WALKTHROUGH',
      'gate5-simulated-payment-inline', 'No card charged',
      'Fictional product test reward. No real payment made.',
      'markLocalFictionalReferral', 'gate5-mocked-referral-inline',
      'gate5-mocked-payout-inline', 'Pending payout simulated. No Visa order placed.',
      'No Visa sent', 'receipt is synthetic',
      'approvedSessions', 'toHaveLength(10)',
      'same-study', 'orderPosts).toBe(1)') }
  'paid-voice' { @(
      'ENVOI_GATE5_VOICE_COMPLETION', 'installSyntheticMicrophone',
      'Start recording', 'gate1-interview-audio',
      'recorded.sha256', 'Pending quality check',
      'gate5-simulated-payment-inline', 'No card charged',
      'Fictional product test reward. No real payment made.') }
  'refund-12-11' { @(
      'ENVOI_GATE5_REFUND_REHEARSAL', 'gate5-simulated-payment-inline',
      'No card charged',
      'gate3-fictional-refund-inline',
      'Fictional refund recorded: $10.00 for 1 unfilled respondent slot.',
      'not.toContainText(/Stripe|TEST refund|card refunded/i)',
      'simulationProvenance: "fictional"') }
  'issuer-recovery' { @(
      'fictionalProvider: true', 'TEST_browser_fixture',
      'disabledRoute.status()).toBe(404)',
      'orderPosts).toBe(1)', 'gate5-mocked-payout-inline',
      'No Visa sent', 'receipt is synthetic') }
}
foreach ($marker in $required) {
  if (-not $source.Contains($marker)) {
    throw "Walkthrough $Mode lacks required selector or fictional-money assertion: $marker"
  }
}
$title = if ($Mode -eq 'refund-12-11') {
  'freezes $120, reviews eleven, and records one mock $10 refund'
} else {
  'AAL2 feasibility, frozen $2/$1 quote, synthetic paid launch and matched respondent offer'
}
$specName = Split-Path $spec -Leaf
Push-Location $repoRoot
try {
  $listing = & pnpm exec playwright test --list --project=desktop-chromium $specName 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Walkthrough $Mode Playwright discovery failed: $($listing -join ' ')"
  }
  $lines = @($listing | ForEach-Object { [string]$_ })
  if (@($lines | Where-Object { $_ -match '^\s*\[desktop-chromium\].*' -and
        $_.Contains($title) }).Count -ne 1 -or
      @($lines | Where-Object { $_ -eq 'Total: 1 test in 1 file' }).Count -ne 1) {
    throw "Walkthrough $Mode did not discover exactly its expected Chromium case"
  }
} finally { Pop-Location }
Write-Output "Walkthrough source/discovery preflight passed: $Mode, one Chromium case, fictional-money markers present"
