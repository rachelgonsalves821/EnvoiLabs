param(
  [ValidateSet('gate5-report.spec.ts', 'gate2-marketplace.spec.ts',
    'gate5-refund-12-11.spec.ts',
    'gate2-screening-storage.spec.ts', 'gate5-earnings-states.spec.ts',
    'researcher/gate3-report.spec.ts', 'researcher/mounted-report.spec.ts',
    'gate3-full.spec.ts')][string]$Spec = 'gate5-report.spec.ts',
  [ValidateSet('desktop-chromium', 'mobile-webkit')][string]$Project = 'desktop-chromium',
  [ValidateSet('withdrawal', 'passive-withdrawal', 'reredaction', 'deletion', 'newest-withheld',
    'source-unqualified', 'reviewer-membership')]
    [string]$Scenario = 'withdrawal',
  [switch]$FullWalkthrough,
  [switch]$VoiceCompletion,
  [switch]$RefundRehearsal,
  [switch]$IssuerRecovery,
  [switch]$Gate4Recovery,
  [switch]$MobileTrace,
  [switch]$RequireIntegrated112,
  [switch]$RequireIntegrated113,
  [switch]$RequireIntegrated114,
  [switch]$RequireIntegrated115,
  [switch]$RequireIntegrated116,
  [switch]$RequireIntegrated117,
  [switch]$RequireIntegrated118,
  [switch]$RequireIntegrated119,
  [switch]$RequireIntegrated122,
  [switch]$RequireIntegrated123,
  [switch]$RequireIntegrated125,
  [switch]$RequireIntegrated126,
  [switch]$RequireIntegrated127,
  [switch]$RequireIntegrated130,
  [switch]$RequireIntegrated131,
  [switch]$RequireIntegrated132,
  [switch]$RequireIntegrated133,
  [ValidateSet('none', 'probe', 'no_probe', 'error', 'timeout')][string]$CausalOutcome = 'none',
  [switch]$RecoveryDrill,
  [switch]$DualQuote,
  [switch]$RetiredSupporter,
  [switch]$RetiredSupporterReredaction,
  [switch]$PassiveWithdrawal,
  [switch]$MoneyTransition,
  [ValidateRange(10000, 60000)][int]$PortBase = 54321,
  [ValidateRange(0, 60000)][int]$InbucketPort = 0
)
$ErrorActionPreference = 'Stop'
$mailPort = if ($InbucketPort -eq 0) { $PortBase + 3 } else { $InbucketPort }
$integrated130OrLater = $RequireIntegrated130 -or $RequireIntegrated131 -or
  $RequireIntegrated132 -or $RequireIntegrated133
$report125OrLater = $RequireIntegrated125 -or $RequireIntegrated126 -or
  $RequireIntegrated127 -or $integrated130OrLater
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$gate2StorageSpec = Join-Path $repo 'apps\web\e2e\gate2-screening-storage.spec.ts'
if ($Spec -eq 'gate2-screening-storage.spec.ts' -and
    -not (Test-Path -LiteralPath $gate2StorageSpec -PathType Leaf)) {
  throw 'Gate 2 owner Storage fixture is absent from this combined source'
}
if ($Spec -eq 'gate3-full.spec.ts' -and
    -not (Test-Path -LiteralPath (Join-Path $repo 'apps\web\e2e\gate3-full.spec.ts') -PathType Leaf)) {
  throw 'Gate 3 full browser fixture is absent from this combined source'
}
if (@($RequireIntegrated112, $RequireIntegrated113, $RequireIntegrated114,
    $RequireIntegrated115, $RequireIntegrated116, $RequireIntegrated117,
    $RequireIntegrated118, $RequireIntegrated119,
    $RequireIntegrated122, $RequireIntegrated123,
    $RequireIntegrated125, $RequireIntegrated126, $RequireIntegrated127,
    $RequireIntegrated130, $RequireIntegrated131,
    $RequireIntegrated132, $RequireIntegrated133).Where({ $_ }).Count -gt 1) {
  throw 'Choose one exact integrated migration receipt'
}
if ($RequireIntegrated133) { $RequireIntegrated132 = $true }
if ($RequireIntegrated132) { $RequireIntegrated131 = $true }
if ($RequireIntegrated131) { $RequireIntegrated130 = $true }
$causalMode = $RequireIntegrated132 -and $Spec -eq 'gate3-full.spec.ts'
$refund132Mode = $RequireIntegrated132 -and -not $RequireIntegrated133 -and
  $Spec -eq 'gate5-refund-12-11.spec.ts'
$marketplace133Mode = $RequireIntegrated133 -and $CausalOutcome -eq 'none' -and
  (($Spec -eq 'gate2-marketplace.spec.ts' -and $FullWalkthrough -and
    -not $RefundRehearsal -and -not $IssuerRecovery) -or
   ($Spec -eq 'gate5-refund-12-11.spec.ts' -and $RefundRehearsal -and
    -not $FullWalkthrough -and -not $VoiceCompletion -and -not $IssuerRecovery))
$passiveReport133Mode = $RequireIntegrated133 -and $PassiveWithdrawal -and
  $Spec -eq 'researcher/mounted-report.spec.ts' -and
  $Scenario -eq 'passive-withdrawal' -and $CausalOutcome -eq 'none' -and
  -not ($FullWalkthrough -or $VoiceCompletion -or $RefundRehearsal -or
    $IssuerRecovery -or $DualQuote -or $RetiredSupporter -or
    $RetiredSupporterReredaction -or $MoneyTransition -or $Gate4Recovery -or
    $MobileTrace -or $RecoveryDrill)
$defaultOff133Mode = $marketplace133Mode -or $passiveReport133Mode
if ($PassiveWithdrawal -and -not $passiveReport133Mode) {
  throw 'Passive withdrawal requires its separate exact-133 mounted report selector'
}
if ($Scenario -eq 'passive-withdrawal' -and -not $passiveReport133Mode) {
  throw 'Passive withdrawal cannot run through an older or default report selector'
}
if ($RequireIntegrated133 -and (-not ($causalMode -or $defaultOff133Mode) -or
    $RecoveryDrill -or $Project -ne 'desktop-chromium' -or
    $PortBase -ne 54321 -or ($defaultOff133Mode -and
      ($DualQuote -or $RetiredSupporter -or $RetiredSupporterReredaction -or
       $MoneyTransition -or $Gate4Recovery -or $MobileTrace)))) {
  throw 'Exact 133 mode requires one causal, marketplace, refund or passive report desktop case'
}
if ($RecoveryDrill -and (-not $causalMode -or $CausalOutcome -ne 'probe' -or
    $env:ENVOI_GATE5_RECOVERY_DRILL -ne '1')) {
  throw 'Recovery drill requires an explicit exact-132 local causal selector'
}
if ($RequireIntegrated132 -and -not $defaultOff133Mode -and
    (-not ($causalMode -or $refund132Mode) -or
    ($causalMode -and $CausalOutcome -eq 'none') -or
    ($refund132Mode -and ($CausalOutcome -ne 'none' -or -not $RefundRehearsal)) -or
    $Project -ne 'desktop-chromium' -or
    $PortBase -ne 54321 -or $FullWalkthrough -or $VoiceCompletion -or
    ($causalMode -and $RefundRehearsal) -or $DualQuote -or $RetiredSupporter -or
    $RetiredSupporterReredaction -or $MoneyTransition -or $IssuerRecovery -or
    $Gate4Recovery -or $MobileTrace)) {
  throw 'Exact 132/133 mode requires one selected causal or fictional refund desktop case'
}
if ($CausalOutcome -ne 'none' -and -not $causalMode) {
  throw 'Causal mode requires the exact 132/133 migration guard'
}
if ($RequireIntegrated131 -and -not $defaultOff133Mode -and
    ($Spec -notin @('gate3-full.spec.ts',
      'researcher/mounted-report.spec.ts', 'gate2-marketplace.spec.ts',
      'gate5-refund-12-11.spec.ts') -or
    $Project -ne 'desktop-chromium' -or $PortBase -ne 54321 -or
    ($FullWalkthrough -and -not $VoiceCompletion) -or $DualQuote -or $MoneyTransition -or
    $IssuerRecovery -or $Gate4Recovery -or $MobileTrace -or
    ($Spec -eq 'gate3-full.spec.ts' -and
      ($RetiredSupporter -or $RetiredSupporterReredaction)) -or
    ($Spec -eq 'researcher/mounted-report.spec.ts' -and
      -not ($RetiredSupporter -xor $RetiredSupporterReredaction)) -or
    ($Spec -eq 'gate2-marketplace.spec.ts' -and -not $VoiceCompletion) -or
    ($Spec -eq 'gate5-refund-12-11.spec.ts' -and -not $RefundRehearsal))) {
  throw 'Exact 131 selector requires one opt-in Gate 3 desktop case on fixed loopback'
}
if ($Spec -eq 'gate3-full.spec.ts' -and -not $RequireIntegrated131) {
  throw 'Gate 3 full browser fixture requires the exact 131 selector'
}
if ($VoiceCompletion -and -not ($RequireIntegrated131 -and
    $Spec -eq 'gate2-marketplace.spec.ts' -and $FullWalkthrough -and
    $Project -eq 'desktop-chromium' -and $PortBase -eq 54321)) {
  throw 'Real fictional voice completion requires exact 131 full marketplace loopback mode'
}
if ($RefundRehearsal -and -not ($RequireIntegrated131 -and
    $Spec -eq 'gate5-refund-12-11.spec.ts' -and -not $FullWalkthrough -and
    -not $VoiceCompletion -and $Project -eq 'desktop-chromium' -and
    $PortBase -eq 54321)) {
  throw 'Fictional refund rehearsal requires exact 131 selected loopback mode'
}
if ($DualQuote -and ($Spec -ne 'researcher/mounted-report.spec.ts' -or
    $Scenario -notin @('withdrawal', 'reredaction', 'source-unqualified') -or
    -not ($RequireIntegrated118 -or $RequireIntegrated123 -or $report125OrLater) -or
    $PortBase -ne 54321)) {
  throw 'Dual-quote mounted report requires one selected scenario on exact 118, 123, 125 or 126 loopback migrations'
}
if ($RequireIntegrated118 -and -not $DualQuote -and
    ($Spec -ne 'gate2-marketplace.spec.ts' -or -not $FullWalkthrough)) {
  throw 'Exact 118 receipt requires the opt-in dual-quote report or full fictional marketplace case'
}
if ($RequireIntegrated119 -and
    ($DualQuote -or $Spec -ne 'gate2-marketplace.spec.ts' -or -not $FullWalkthrough)) {
  throw 'Exact 119 receipt requires the full fictional marketplace case'
}
if ($RequireIntegrated122 -and
    ($DualQuote -or $Spec -ne 'gate2-marketplace.spec.ts' -or -not $FullWalkthrough)) {
  throw 'Exact 122 receipt requires the full fictional marketplace case'
}
if ($RequireIntegrated123 -and -not (
    ($Spec -eq 'gate2-marketplace.spec.ts' -and $FullWalkthrough -and -not $DualQuote) -or
    ($Spec -eq 'researcher/mounted-report.spec.ts' -and
      $Scenario -eq 'withdrawal' -and -not $FullWalkthrough -and
      $PortBase -eq 54321))) {
  throw 'Exact 123 receipt requires full fictional marketplace or mounted withdrawal'
}
if ($MoneyTransition -and ($Spec -ne 'gate5-earnings-states.spec.ts' -or
    -not ($RequireIntegrated126 -or $RequireIntegrated127) -or
    $FullWalkthrough -or $DualQuote -or
    $Project -ne 'desktop-chromium' -or $PortBase -ne 54321)) {
  throw 'Money transition requires focused Earnings on exact 126/127 fixed loopback source'
}
if ($RetiredSupporter -and (-not $RequireIntegrated130 -or
    $Spec -ne 'researcher/mounted-report.spec.ts' -or
    $Scenario -ne 'withdrawal' -or $FullWalkthrough -or $DualQuote -or
    $MoneyTransition -or $Project -ne 'desktop-chromium' -or
    $PortBase -ne 54321)) {
  throw 'Retired supporter requires selected mounted withdrawal on exact 130 fixed loopback source'
}
if ($RetiredSupporterReredaction -and (-not $RequireIntegrated131 -or
    $Spec -ne 'researcher/mounted-report.spec.ts' -or
    $Scenario -ne 'withdrawal' -or $FullWalkthrough -or $DualQuote -or
    $MoneyTransition -or $RetiredSupporter -or
    $Project -ne 'desktop-chromium' -or $PortBase -ne 54321)) {
  throw 'Retired supporter re-redaction requires one mounted case on exact 131 fixed loopback'
}
if ($InbucketPort -ne 0 -and -not ($RequireIntegrated131 -and
    ($RetiredSupporterReredaction -or $VoiceCompletion -or $RefundRehearsal -or
      $CausalOutcome -ne 'none') -and
    $InbucketPort -eq 54334)) {
  throw 'Alternate disposable mail port is limited to selected exact-131 cases'
}
if ($RequireIntegrated130 -and -not ($passiveReport133Mode -or $RetiredSupporter -or
    $RetiredSupporterReredaction -or
    ($Spec -eq 'gate2-marketplace.spec.ts' -and $FullWalkthrough -and
      -not $DualQuote -and -not $MoneyTransition -and
      $Project -eq 'desktop-chromium' -and $PortBase -eq 54321) -or
    ($RequireIntegrated131 -and $Spec -in @('gate3-full.spec.ts',
      'gate5-refund-12-11.spec.ts')))) {
  throw 'Exact 130/131 receipt requires its selected fictional browser case'
}
if ($report125OrLater -and -not $passiveReport133Mode -and -not $MoneyTransition -and
    -not ($RequireIntegrated130 -and (($Spec -eq 'gate2-marketplace.spec.ts' -and
      $FullWalkthrough) -or ($RequireIntegrated131 -and $Spec -in
        @('gate3-full.spec.ts', 'gate5-refund-12-11.spec.ts')))) -and
    ($Spec -ne 'researcher/mounted-report.spec.ts' -or
      $Scenario -ne 'withdrawal' -or -not ($DualQuote -or $RetiredSupporter -or
        $RetiredSupporterReredaction) -or
      $FullWalkthrough -or $PortBase -ne 54321)) {
  throw 'Exact 125/126 receipt requires the selected dual-quote mounted withdrawal'
}
if ($IssuerRecovery -and ($Spec -ne 'gate2-marketplace.spec.ts' -or
    $FullWalkthrough -or -not ($RequireIntegrated114 -or $RequireIntegrated115 -or
      $RequireIntegrated116 -or $RequireIntegrated117))) {
  throw 'Issuer recovery requires the short fictional marketplace case on an exact 114 through 117 migration receipt'
}
if (($RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117) -and
    ($Spec -ne 'gate2-marketplace.spec.ts' -or
    -not ($FullWalkthrough -or $IssuerRecovery))) {
  throw 'Distinct fictional issuer proof requires the marketplace fixture'
}
if (($RequireIntegrated112 -or $RequireIntegrated113 -or $RequireIntegrated114 -or
    $RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
    $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
    $RequireIntegrated123 -or $report125OrLater) -and
    -not ((($FullWalkthrough -or $IssuerRecovery) -and
      $Spec -eq 'gate2-marketplace.spec.ts') -or
      (($DualQuote -or $RetiredSupporter -or $RetiredSupporterReredaction -or
        $passiveReport133Mode -or
        $RequireIntegrated123) -and
        $Spec -eq 'researcher/mounted-report.spec.ts') -or
      ($Spec -eq 'gate5-earnings-states.spec.ts' -and -not $FullWalkthrough) -or
      ($RequireIntegrated131 -and $Spec -in
        @('gate3-full.spec.ts', 'gate5-refund-12-11.spec.ts')))) {
  throw 'Integrated money receipt requires the full marketplace or focused Earnings browser case'
}
if ($Spec -eq 'gate2-screening-storage.spec.ts' -or $RequireIntegrated112 -or
    $RequireIntegrated113 -or $RequireIntegrated114 -or $RequireIntegrated115 -or
    $RequireIntegrated116 -or $RequireIntegrated117 -or $RequireIntegrated118 -or
    $RequireIntegrated119 -or $RequireIntegrated122 -or $RequireIntegrated123 -or
    $report125OrLater) {
  foreach ($required in @(
      'packages\db\migrations\20261124019500_gate3_private_output_structure.sql',
      'packages\db\migrations\20261124019600_gate3_probe_same_slot_current.sql',
      'packages\db\fixtures\gate3_fictional_report_receipts.sql',
      'packages\db\tests\gate3_analyst_authority.sql'
    )) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Integrated migrations 195/196 or reviewer/validator fixture is absent: $required"
    }
  }
}
if ($RequireIntegrated113 -and
    -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124019700_gate2_fictional_money_provenance.sql') -PathType Leaf)) {
  throw 'Integrated fictional money migration 197 is absent from this combined source'
}
if ($RequireIntegrated114 -or $RequireIntegrated115 -or $RequireIntegrated116 -or
    $RequireIntegrated117 -or $RequireIntegrated118 -or $RequireIntegrated119 -or
    $RequireIntegrated122 -or $RequireIntegrated123 -or $report125OrLater) {
  foreach ($required in @(
      'packages\db\migrations\20261124019700_gate2_fictional_money_provenance.sql',
      'packages\db\migrations\20261124019800_gate2_payout_issuer_origin.sql')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Integrated fictional issuer migration is absent: $required"
    }
  }
}
if (($RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
    $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
    $RequireIntegrated123 -or $report125OrLater) -and
    -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124020000_gate2_fictional_issuer_authority.sql') -PathType Leaf)) {
  throw 'Distinct fictional issuer migration 200 is absent from this source'
}
if (($RequireIntegrated116 -or $RequireIntegrated117 -or $RequireIntegrated118 -or
    $RequireIntegrated119 -or $RequireIntegrated122 -or $RequireIntegrated123 -or
    $report125OrLater) -and
    -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124019900_gate3_analysis_request_deadline.sql') -PathType Leaf)) {
  throw 'Combined analyst migration 199 is absent from this source'
}
if (($RequireIntegrated117 -or $RequireIntegrated118 -or $RequireIntegrated119 -or
    $RequireIntegrated122 -or $RequireIntegrated123 -or $report125OrLater) -and
    -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124020100_gate3_analyst_attempt_ledger.sql') -PathType Leaf)) {
  throw 'Combined analyst attempt migration 201 is absent from this source'
}
if (($RequireIntegrated112 -or $RequireIntegrated113 -or $RequireIntegrated114 -or
    $RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
    $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
    $RequireIntegrated123 -or $report125OrLater) -and
    -not (Test-Path -LiteralPath (Join-Path $repo `
      'apps\web\e2e\fixtures\gate5-same-study-report.sql') -PathType Leaf)) {
  throw 'Same-study fictional report fixture is absent from this combined source'
}
if ($causalMode) {
  foreach ($required in @(
      'packages\db\migrations\20261124021600_gate1_probe_processing_deadline.sql',
      'packages\db\scripts\seed-gate3-causal-probe.sql',
      'packages\db\scripts\bind-gate3-causal-auth.mjs',
      'packages\db\scripts\diagnose-gate3-causal-answer.sql',
      'packages\db\scripts\gate3-causal-redactor.py',
      'apps\web\e2e\gate3-full.spec.ts',
      'docs\runbooks\gate3-causal-fixture.md')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Exact 132 causal source is missing: $required"
    }
  }
  if ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne 'true' -or
      $env:ENVOI_GATE3_PROBE_TRACE -ne '1' -or
      $env:OPENAI_API_KEY -or $env:GROQ_API_KEY -or $env:VERCEL_ENV -or
      $env:INNGEST_API_KEY -or $env:INNGEST_SIGNING_KEY -or $env:INNGEST_ENV) {
    throw 'Causal runner requires a clock-enabled local build and no model or hosted keys'
  }
}
if ($defaultOff133Mode -and
    ($env:NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED -ne 'false' -or
     $env:ENVOI_GATE5_VISA_TEST_ENABLED -eq 'true' -or
     $env:TREMENDOUS_TEST_API_KEY -or $env:STRIPE_SECRET_KEY -or
     $env:VERCEL_ENV -or $env:OPENAI_API_KEY -or $env:GROQ_API_KEY)) {
  throw 'Exact 133 fictional marketplace requires the clock-disabled local build and disabled provider/hosted keys'
}
if ($causalMode -or $defaultOff133Mode) {
  $buildRoot = Join-Path $repo 'apps\web\.next'
  $buildReceiptPath = Join-Path $buildRoot $(if ($defaultOff133Mode) {
    'gate5-marketplace-build-receipt.json'
  } else { 'gate5-causal-build-receipt.json' })
  if (-not (Test-Path -LiteralPath $buildReceiptPath -PathType Leaf)) {
    throw 'Exact 133/causal runner requires a source-bound build receipt before service startup'
  }
  $buildReceipt = Get-Content -LiteralPath $buildReceiptPath -Raw | ConvertFrom-Json
  $sourceCommit = (& git -C $repo rev-parse HEAD).Trim()
  $buildId = (Get-Content -LiteralPath (Join-Path $buildRoot 'BUILD_ID') -Raw).Trim()
  $lockHash = (Get-FileHash -LiteralPath (Join-Path $repo 'pnpm-lock.yaml') -Algorithm SHA256).Hash
  $chunkPath = if ($buildReceipt.chunkPath -match
      '^static[/\\]chunks[/\\]app[/\\]\(respondent\)[/\\]r[/\\]interviews[/\\]\[inviteId\][/\\]page-[A-Za-z0-9_-]+\.js$' -and
      $buildReceipt.chunkPath -notmatch '(^|[/\\])\.\.([/\\]|$)') {
    [IO.Path]::GetFullPath((Join-Path $buildRoot $buildReceipt.chunkPath))
  } else { '' }
  if ($LASTEXITCODE -ne 0 -or $buildReceipt.sourceCommit -ne $sourceCommit -or
      $buildReceipt.lockHash -ne $lockHash -or $buildReceipt.buildId -ne $buildId -or
      $buildReceipt.clockEnabled -ne (-not $defaultOff133Mode) -or -not $chunkPath -or
      -not $chunkPath.StartsWith((Join-Path $buildRoot 'static') + [IO.Path]::DirectorySeparatorChar) -or
      -not (Test-Path -LiteralPath $chunkPath -PathType Leaf) -or
      $buildReceipt.chunkHash -ne (Get-FileHash -LiteralPath $chunkPath -Algorithm SHA256).Hash -or
      ((Get-Content -LiteralPath $chunkPath -Raw).Contains('browserUploadKind:"text_save_response"') -eq $defaultOff133Mode)) {
    throw 'Exact 133/causal build receipt does not match pinned source, lockfile, build ID, clock or browser chunk'
  }
  $dirtyRuntime = @(& git -C $repo status --porcelain -- apps/web/app apps/web/components `
    apps/web/server packages/contracts/src packages/core/src packages/db/src `
    packages/services/src packages/ai/src pnpm-lock.yaml)
  if ($LASTEXITCODE -ne 0 -or $dirtyRuntime.Count -ne 0) {
    throw 'Exact 133/causal app runtime source is dirty after the recorded build'
  }
}
if ($causalMode) {
  $inngestCli = 'C:\Users\Rachel\Downloads\Agents\Labs\envoilabs-expiry-smoke\inngest.exe'
  if (-not (Test-Path -LiteralPath $inngestCli -PathType Leaf) -or
      (Get-FileHash -LiteralPath $inngestCli -Algorithm SHA256).Hash -ne
        '15CC246C59670E1E852871E4FA4F3FE36A919ED8F2671ED109F01D377972FC2C') {
    throw 'Pinned local Inngest CLI is unavailable or changed'
  }
  $redactorPath = Join-Path $repo 'packages\db\scripts\gate3-causal-redactor.py'
  $redactorDigest = (Get-FileHash -LiteralPath $redactorPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $pythonExecutable = (Get-Command python -ErrorAction SilentlyContinue).Source
  if (-not $pythonExecutable -or -not (Test-Path -LiteralPath $pythonExecutable -PathType Leaf)) {
    throw 'Causal fictional redactor requires a local Python executable'
  }
}
$target = [IO.Path]::GetFullPath((Join-Path $repo '.gate5-auth'))
$projectId = 'gate5-auth-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$dbContainer = 'supabase_db_' + $projectId
$recoveryPath = if ($causalMode) { Join-Path $repo '.gate5-causal-recovery.json' } else { '' }
$cliCache = Join-Path $env:USERPROFILE 'AppData\Local\pnpm-cache\dlx'
$supabaseCli = Get-ChildItem -LiteralPath $cliCache -Filter 'supabase.CMD' -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object FullName -Match 'node_modules\\.bin\\supabase.CMD$' |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $supabaseCli -or (& $supabaseCli --version) -ne '2.84.2') {
  throw 'Cached Supabase CLI 2.84.2 is unavailable'
}
if (-not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
  (Split-Path $target -Leaf) -ne '.gate5-auth' -or (Test-Path -LiteralPath $target)) {
  throw 'Refusing unexpected disposable Auth target'
}
if ($causalMode -and (Test-Path -LiteralPath $recoveryPath)) {
  throw 'Previous causal project recovery marker remains; run the scoped reaper first'
}
if ($FullWalkthrough -and $Spec -ne 'gate2-marketplace.spec.ts') {
  throw 'Full walkthrough mode requires the fictional marketplace browser case'
}
if ($Gate4Recovery -and ($Spec -ne 'gate2-marketplace.spec.ts' -or $FullWalkthrough -or
    $Project -ne 'desktop-chromium' -or $PortBase -ne 54321)) {
  throw 'Gate 4 recovery setup requires the isolated fixed-port Chromium marketplace fixture'
}
if ($MobileTrace -and -not $FullWalkthrough) {
  throw 'Mobile diagnostic requires the fictional full walkthrough fixture'
}
if ($Scenario -eq 'source-unqualified' -and $Spec -notin @(
    'researcher/gate3-report.spec.ts', 'researcher/mounted-report.spec.ts')) {
  throw 'Private sentinel fixture requires the local-only Gate 3 mounted case'
}
if ($PortBase -ne 54321 -and $Spec -eq 'gate2-marketplace.spec.ts') {
  throw 'Marketplace fictional guard requires the fixed loopback port'
}
if ($RequireIntegrated118) {
  foreach ($required in @(
      'packages\db\migrations\20261124019100_gate1_transcript_receipt_required.sql',
      'packages\db\migrations\20261124020100_gate3_analyst_attempt_ledger.sql',
      'packages\db\migrations\20261124020200_gate1_confirmed_audio_cleanup.sql')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Integrated 118 migration is absent: $required"
    }
  }
}
if ($RequireIntegrated119) {
  $required = 'packages\db\migrations\20261124020300_gate2_payout_create_claim.sql'
  if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf) -or
      @(Get-ChildItem -LiteralPath (Join-Path $repo 'packages\db\migrations') -Filter '*.sql' -File).Count -ne 119) {
    throw 'Exact 119 payout create-claim migration source is absent or migration count differs'
  }
}
if ($RequireIntegrated122) {
  foreach ($required in @(
      'packages\db\migrations\20261124020300_gate2_payout_create_claim.sql',
      'packages\db\migrations\20261124020400_gate1_final_audio_write_authority.sql',
      'packages\db\migrations\20261124020500_gate1_audio_retention_deadline.sql',
      'packages\db\migrations\20261124020600_gate1_storage_preflight_fence.sql')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Exact 122 migration source is absent: $required"
    }
  }
  if (@(Get-ChildItem -LiteralPath (Join-Path $repo 'packages\db\migrations') -Filter '*.sql' -File).Count -ne 122) {
    throw 'Exact 122 migration source count differs'
  }
}
if ($RequireIntegrated123) {
  foreach ($required in @(
      'packages\db\migrations\20261124020300_gate2_payout_create_claim.sql',
      'packages\db\migrations\20261124020400_gate1_final_audio_write_authority.sql',
      'packages\db\migrations\20261124020500_gate1_audio_retention_deadline.sql',
      'packages\db\migrations\20261124020600_gate1_storage_preflight_fence.sql',
      'packages\db\migrations\20261124020700_gate1_committed_audio_receipt.sql')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Exact 123 migration source is absent: $required"
    }
  }
  if (@(Get-ChildItem -LiteralPath (Join-Path $repo 'packages\db\migrations') -Filter '*.sql' -File).Count -ne 123) {
    throw 'Exact 123 migration source count differs'
  }
}
if ($report125OrLater) {
  foreach ($required in @(
      'packages\db\migrations\20261124020800_gate2_payout_retry_lease.sql',
      'packages\db\migrations\20261124020900_gate3_evidence_side_integrity.sql',
      'apps\web\e2e\fixtures\gate3-qualified-dual-quote.sql',
      'apps\web\e2e\researcher\mounted-report.spec.ts')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Exact 125/126 report source is absent: $required"
    }
  }
  if (($RequireIntegrated126 -or $RequireIntegrated127 -or $RequireIntegrated130) -and
      -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124021000_gate3_publication_source_fence.sql') -PathType Leaf)) {
    throw 'Exact 126 publication fence migration 210 is absent'
  }
  if (($RequireIntegrated127 -or $RequireIntegrated130) -and
      -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124021100_gate1_audio_retention_event_fence.sql') -PathType Leaf)) {
    throw 'Exact 127 retention event fence migration 211 is absent'
  }
  if ($RequireIntegrated130) {
    foreach ($required in @(
        'packages\db\migrations\20261124021200_gate1_retired_audio_redacted_source.sql',
        'packages\db\migrations\20261124021300_gate3_small_study_claim_guard.sql',
        'packages\db\migrations\20261124021400_gate3_retired_audio_support.sql',
        'packages\db\fixtures\gate3_retired_supporter_report.sql')) {
      if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
        throw "Exact 130 retired supporter source is absent: $required"
      }
    }
  }
  if ($RequireIntegrated131 -and -not (Test-Path -LiteralPath (Join-Path $repo `
      'packages\db\migrations\20261124021500_gate2_screening_storage_write_fence.sql') -PathType Leaf)) {
    throw 'Exact 131 screening Storage fence migration 215 is absent'
  }
  $expectedSourceCount = if ($RequireIntegrated133) { 133 }
    elseif ($RequireIntegrated132) { 132 }
    elseif ($RequireIntegrated131) { 131 }
    elseif ($RequireIntegrated130) { 130 }
    elseif ($RequireIntegrated127) { 127 }
    elseif ($RequireIntegrated126) { 126 } else { 125 }
  if (@(Get-ChildItem -LiteralPath (Join-Path $repo 'packages\db\migrations') -Filter '*.sql' -File).Count -ne $expectedSourceCount) {
    throw "Exact $expectedSourceCount migration source count differs"
  }
  if ($RequireIntegrated133) {
    $deadlineMigration = Join-Path $repo `
      'packages\db\migrations\20261124021600_gate1_probe_processing_deadline.sql'
    $budgetMigration = Join-Path $repo `
      'packages\db\migrations\20261124021700_gate2_test_webhook_provider_read_budget.sql'
    if (-not (Test-Path -LiteralPath $deadlineMigration -PathType Leaf) -or
        -not (Test-Path -LiteralPath $budgetMigration -PathType Leaf) -or
        (Get-FileHash -LiteralPath $budgetMigration -Algorithm SHA256).Hash -ne
          '8A7C12BE02D4DBB3125E67B32D7EF6EC0D76E12FB5539780BF293AEB4E1103F1') {
      throw 'Exact 133 Gate 2 TEST webhook read-budget migration 217 is absent or changed'
    }
  }
}
if ($DualQuote) {
  foreach ($required in @(
      'apps\web\e2e\fixtures\gate3-qualified-dual-quote.sql',
      'apps\web\e2e\researcher\mounted-report.spec.ts')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
      throw "Dual-quote integrated fixture is absent: $required"
    }
  }
}
$walkthroughMode = if ($Spec -eq 'gate2-marketplace.spec.ts') {
  if ($VoiceCompletion) { 'paid-voice' }
  elseif ($FullWalkthrough) { 'full-typed' }
  elseif ($IssuerRecovery) { 'issuer-recovery' }
  else { '' }
} elseif ($RefundRehearsal) { 'refund-12-11' } else { '' }
if ($walkthroughMode) {
  & (Join-Path $PSScriptRoot 'check-walkthrough-selection.ps1') `
    -Mode $walkthroughMode -Repo $repo
  if ($LASTEXITCODE -ne 0) { throw 'Walkthrough source/discovery preflight failed' }
}
if ($passiveReport133Mode) {
  $mountedSpec = Join-Path $repo 'apps\web\e2e\researcher\mounted-report.spec.ts'
  if (-not (Test-Path -LiteralPath $mountedSpec -PathType Leaf) -or
      -not (Select-String -LiteralPath $mountedSpec -SimpleMatch -Quiet `
        '"passive-withdrawal"')) {
    throw 'Pinned Gate 3 passive-withdrawal mounted case is absent'
  }
  Push-Location $repo
  try {
    $discovery = @(& pnpm exec playwright test --list --project=$Project `
      --grep 'passive-withdrawal withholds mounted evidence and fresh CSV' $Spec 2>&1)
    if ($LASTEXITCODE -ne 0 -or
        -not (@($discovery | Where-Object {
          $_ -match '^Total: 1 test in 1 file$'
        }).Count -eq 1)) {
      throw 'Passive-withdrawal discovery must select exactly one desktop case'
    }
    Write-Output 'Passive-withdrawal Playwright discovery: exactly one desktop case'
  } finally { Pop-Location }
}
$shadowPort = if ($PortBase -eq 54321) { 54320 } else { $PortBase + 4 }
$causalPorts = if ($causalMode) { @(8288, 8289, 50052, 50053) } else { @() }
foreach ($port in @(@(3100, $shadowPort, $PortBase, ($PortBase + 1),
    ($PortBase + 2), $mailPort, ($PortBase + 4)) + $causalPorts) | Select-Object -Unique) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
  try { $listener.Start() } catch { throw "Disposable port unavailable: $port" }
  finally { $listener.Stop() }
}
New-Item -ItemType Directory -Path (Join-Path $target 'supabase') -Force | Out-Null
$webProcess = $null
$queueProcess = $null
if ($causalMode) {
  $owner = Get-Process -Id $PID
  $recovery = [ordered]@{
    projectId = $projectId
    sourceCommit = $sourceCommit
    ownerPid = $PID
    ownerStartUtc = $owner.StartTime.ToUniversalTime().ToString('o')
    webPid = 0
    webStartUtc = ''
    queuePid = 0
    queueStartUtc = ''
  }
  $recovery | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
}
try {
  $configSource = Join-Path $repo 'packages\db\scripts\auth-test-config.toml'
  $config = "project_id = `"$projectId`"`n`n" + (Get-Content -LiteralPath $configSource -Raw)
  if ($PortBase -ne 54321) {
    $config = $config.Replace('port = 54321', "port = $PortBase")
    $config = $config.Replace('port = 54322', "port = $($PortBase + 1)")
    $config = $config.Replace('shadow_port = 54320', "shadow_port = $($PortBase + 4)")
    $config += "`n[studio]`nport = $($PortBase + 2)`n"
  }
  $config = $config.Replace('port = 54324', "port = $mailPort")
  Set-Content -LiteralPath (Join-Path $target 'supabase\config.toml') -Value $config
  Copy-Item -LiteralPath (Join-Path $repo 'packages\db\migrations') -Destination (Join-Path $target 'supabase') -Recurse
  Copy-Item -LiteralPath (Join-Path $repo 'packages\db\templates') -Destination (Join-Path $target 'supabase') -Recurse
  $ErrorActionPreference = 'Continue'
  $excludedServices = if ($Spec -eq 'gate2-screening-storage.spec.ts' -or
      $VoiceCompletion) {
    'imgproxy,vector,logflare'
  } elseif ($causalMode) {
    # The registered worker lives in the built Next app. The disposable Auth
    # fixture does not use Supabase Edge Functions, whose boot fetches Deno.
    'storage-api,imgproxy,vector,logflare,edge-runtime'
  } else { 'storage-api,imgproxy,vector,logflare' }
  & $supabaseCli start --workdir $target --exclude $excludedServices *> (Join-Path $target 'start.log')
  $ErrorActionPreference = 'Stop'
  if ($LASTEXITCODE -ne 0) {
    Get-Content -LiteralPath (Join-Path $target 'start.log') -Tail 15
    throw 'Disposable Auth stack failed to start'
  }

  $ErrorActionPreference = 'Continue'
  $status = & $supabaseCli status --workdir $target --output env 2>$null
  $ErrorActionPreference = 'Stop'
  $values = @{}
  foreach ($line in $status) {
    if ($line -match '^([A-Z_]+)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim('"') }
  }
  if ($values['API_URL'] -ne "http://127.0.0.1:$PortBase") {
    throw 'Not the expected disposable loopback API'
  }
  if ($RecoveryDrill) {
    Write-Output "RECOVERY_DRILL_READY project=$projectId owner=$PID started=$($recovery.ownerStartUtc)"
    while ($true) { Start-Sleep -Seconds 5 }
  }
  $publishable = if ($values['PUBLISHABLE_KEY']) { $values['PUBLISHABLE_KEY'] } else { $values['ANON_KEY'] }
  $service = if ($values['SERVICE_ROLE_KEY']) { $values['SERVICE_ROLE_KEY'] } else { $values['SECRET_KEY'] }
  if (-not $publishable -or -not $service) { throw 'Disposable Auth keys unavailable' }

  Get-Content -LiteralPath (Join-Path $repo 'packages\db\seed.sql') -Raw |
    docker exec -i $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 *> (Join-Path $target 'seed.log')
  if ($LASTEXITCODE -ne 0) { throw 'Fictional seed failed' }
  $migrationReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
    "select count(*),bool_or(version='20261124007100'),bool_or(version='20261124015100'),bool_or(version='20261124018900') from supabase_migrations.schema_migrations"
  if ($LASTEXITCODE -ne 0 -or $migrationReceipt -notmatch '^\d+\|t\|t\|t$') {
    throw 'Required report publisher, quality and reviewed-support migrations are absent'
  }
  Write-Output "Applied migration count, report 071, quality 151, support 189: $migrationReceipt"
  if ($RequireIntegrated131) {
    $screeningFence = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
      "select count(*),bool_or(version='20261124021500') from supabase_migrations.schema_migrations"
    $expectedScreening = if ($RequireIntegrated133) { '133|t' }
      elseif ($RequireIntegrated132) { '132|t' } else { '131|t' }
    if ($LASTEXITCODE -ne 0 -or $screeningFence -ne $expectedScreening) {
      throw "Exact 131 screening Storage fence was not applied: $screeningFence"
    }
    Write-Output "Exact 131 applied screening Storage fence migration 215: $screeningFence"
  }
  if ($RequireIntegrated132) {
    $causalMigration = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
      "select count(*),bool_or(version='20261124021600') from supabase_migrations.schema_migrations"
    $expectedCausal = if ($RequireIntegrated133) { '133|t' } else { '132|t' }
    if ($LASTEXITCODE -ne 0 -or $causalMigration -ne $expectedCausal) {
      throw "Exact $expectedCausal probe deadline migration 216 was not applied: $causalMigration"
    }
    Write-Output "Exact applied probe deadline migration 216: $causalMigration"
  }
  if ($RequireIntegrated133) {
    $budgetReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
      "select count(*),bool_or(version='20261124021700') from supabase_migrations.schema_migrations"
    if ($LASTEXITCODE -ne 0 -or $budgetReceipt -ne '133|t') {
      throw "Exact 133 Gate 2 TEST webhook read-budget migration 217 was not applied: $budgetReceipt"
    }
    Write-Output "Exact 133 applied TEST webhook read-budget migration 217: $budgetReceipt"
  }
  if ($RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
      $RequireIntegrated123 -or $report125OrLater) {
    $dualReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
      "select count(*),bool_or(version='20261124019100'),bool_or(version='20261124019500'),bool_or(version='20261124019600'),bool_or(version='20261124019700'),bool_or(version='20261124019800'),bool_or(version='20261124019900'),bool_or(version='20261124020000'),bool_or(version='20261124020100'),bool_or(version='20261124020200'),bool_or(version='20261124020300') from supabase_migrations.schema_migrations"
    $expectedNamed = if ($RequireIntegrated133) { '133|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated132) { '132|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated131) { '131|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated130) { '130|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated127) { '127|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated126) { '126|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated125) { '125|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated123) { '123|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated122) { '122|t|t|t|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated119) { '119|t|t|t|t|t|t|t|t|t|t' }
      else { '118|t|t|t|t|t|t|t|t|f' }
    if ($LASTEXITCODE -ne 0 -or $dualReceipt -ne $expectedNamed) {
      throw "Integrated run requires exact 191/195-203 migration receipt $expectedNamed; observed $dualReceipt"
    }
    Write-Output "Integrated named migrations: $dualReceipt"
    if ($RequireIntegrated122 -or $RequireIntegrated123 -or $report125OrLater) {
      $audioReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
        "select bool_or(version='20261124020300'),bool_or(version='20261124020400'),bool_or(version='20261124020500'),bool_or(version='20261124020600'),bool_or(version='20261124020700') from supabase_migrations.schema_migrations"
      $expectedAudio = if ($RequireIntegrated123 -or $report125OrLater) { 't|t|t|t|t' }
        else { 't|t|t|t|f' }
      if ($LASTEXITCODE -ne 0 -or $audioReceipt -ne $expectedAudio) {
        throw "Integrated run requires exact migrations 203-207 $expectedAudio; observed $audioReceipt"
      }
      $cutoverReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
        "select (select enabled from internal.gate1_audio_write_cutover where singleton), (select rolcanlogin from pg_roles where rolname='gate1_audio_write_issuer'), pg_has_role('service_role'::regrole,'gate1_audio_write_issuer'::regrole,'member'), pg_has_role('authenticated'::regrole,'gate1_audio_write_issuer'::regrole,'member')"
      if ($LASTEXITCODE -ne 0 -or $cutoverReceipt -ne 'f|f|f|f') {
        throw "Audio upload cutover, issuer login or ordinary role membership is enabled: $cutoverReceipt"
      }
      Write-Output "Integrated 203-207 and default-off audio upload/NOLOGIN issuer/no ordinary membership: $audioReceipt|$cutoverReceipt"
      if ($report125OrLater) {
        $reportReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
          "select bool_or(version='20261124020800'),bool_or(version='20261124020900'),bool_or(version='20261124021000') from supabase_migrations.schema_migrations"
        $expectedReport = if ($RequireIntegrated126 -or $RequireIntegrated127 -or
            $RequireIntegrated130) { 't|t|t' } else { 't|t|f' }
        if ($LASTEXITCODE -ne 0 -or $reportReceipt -ne $expectedReport) {
          throw "Integrated 125/126 run requires exact migrations 208-210 $expectedReport; observed $reportReceipt"
        }
        Write-Output "Integrated payout retry, evidence-side and publication fence migrations: $reportReceipt"
        if ($RequireIntegrated127 -or $RequireIntegrated130) {
          $retentionReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
            "select bool_or(version='20261124021100') from supabase_migrations.schema_migrations"
          if ($LASTEXITCODE -ne 0 -or $retentionReceipt -ne 't') {
            throw "Exact 127 migration 211 not applied: $retentionReceipt"
          }
          Write-Output "Integrated retention event fence migration 211: $retentionReceipt"
        }
        if ($RequireIntegrated130) {
          $retiredReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
            "select bool_or(version='20261124021200'),bool_or(version='20261124021300'),bool_or(version='20261124021400') from supabase_migrations.schema_migrations"
          if ($LASTEXITCODE -ne 0 -or $retiredReceipt -ne 't|t|t') {
            throw "Exact 130 migrations 212/213/214 not applied: $retiredReceipt"
          }
          Write-Output "Integrated retired source, small-study and support migrations 212/213/214: $retiredReceipt"
        }
      }
    }
  }
  if ($Spec -eq 'gate2-screening-storage.spec.ts' -or $RequireIntegrated112 -or
      $RequireIntegrated113 -or $RequireIntegrated114 -or $RequireIntegrated115 -or
      $RequireIntegrated116 -or $RequireIntegrated117 -or $RequireIntegrated118 -or
      $RequireIntegrated119 -or $RequireIntegrated122 -or $RequireIntegrated123 -or
      $report125OrLater) {
    $storageReceipt = & docker exec $dbContainer psql -U postgres -d postgres -Atc `
      "select count(*),bool_or(version='20261124019500'),bool_or(version='20261124019600'),bool_or(version='20261124019700'),bool_or(version='20261124019800'),bool_or(version='20261124019900'),bool_or(version='20261124020000'),bool_or(version='20261124020100') from supabase_migrations.schema_migrations"
    $expected = if ($RequireIntegrated133) { '133|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated132) { '132|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated131) { '131|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated130) { '130|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated127) { '127|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated126) { '126|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated125) { '125|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated123) { '123|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated122) { '122|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated119) { '119|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated118) { '118|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated117) { '117|t|t|t|t|t|t|t' }
      elseif ($RequireIntegrated116) { '116|t|t|t|t|t|t|f' }
      elseif ($RequireIntegrated115) { '115|t|t|t|t|f|t|f' }
      elseif ($RequireIntegrated114) { '114|t|t|t|t|f|f|f' }
      elseif ($RequireIntegrated113) { '113|t|t|t|f|f|f|f' }
      else { '112|t|t|f|f|f|f|f' }
    if ($LASTEXITCODE -ne 0 -or $storageReceipt -ne $expected) {
      throw "Integrated browser run requires exact migration receipt $expected; observed $storageReceipt"
    }
    Write-Output "Integrated required migrations: $storageReceipt"
    if ($RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
        $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
        $RequireIntegrated123 -or $report125OrLater) {
      # Grants exist only in this named disposable database, matching Gate 2's
      # rolled-back pgTAP fixture. No hosted credential or login role is made.
      $roleReceipt = & docker exec $dbContainer psql -U postgres -d postgres -At `
        -v ON_ERROR_STOP=1 -c `
        'grant usage on schema extensions to gate2_fictional_issuer; grant execute on all functions in schema extensions to gate2_fictional_issuer; grant gate2_fictional_issuer to postgres; select rolcanlogin from pg_roles where rolname = ''gate2_fictional_issuer'''
      if ($LASTEXITCODE -ne 0 -or ($roleReceipt | Select-Object -Last 1) -ne 'f') {
        throw 'Disposable issuer role preflight failed or gained LOGIN'
      }
      Write-Output 'Disposable issuer role: NOLOGIN; postgres membership and extensions grants scoped locally'
    }
    if ($RequireIntegrated117 -or $RequireIntegrated118 -or $RequireIntegrated119 -or
        $RequireIntegrated122 -or $RequireIntegrated123 -or $report125OrLater) {
      $analystReceipt = & docker exec $dbContainer psql -U postgres -d postgres -At `
        -v ON_ERROR_STOP=1 -c `
        "select to_regclass('internal.gate3_analysis_attempts') is not null, has_table_privilege('service_role'::regrole, 'internal.gate3_analysis_attempts'::regclass, 'SELECT'), has_function_privilege('authenticated'::regrole, 'public.reserve_gate3_analysis_attempt(uuid,uuid,text,text,text,text,text)'::regprocedure, 'EXECUTE'), has_function_privilege('service_role'::regrole, 'public.reserve_gate3_analysis_attempt(uuid,uuid,text,text,text,text,text)'::regprocedure, 'EXECUTE')"
      if ($LASTEXITCODE -ne 0 -or $analystReceipt -ne 't|f|f|t') {
        throw "Private analyst attempt role receipt failed: $analystReceipt"
      }
      Write-Output "Private analyst attempts present, direct service SELECT denied, authenticated reserve denied, service reserve granted: $analystReceipt"
    }
  }
  if ($causalMode) {
    $causalSeed = Join-Path $repo 'packages\db\scripts\seed-gate3-causal-probe.sql'
    & docker cp $causalSeed "$($dbContainer):/tmp/gate3-causal-seed.sql" `
      *> (Join-Path $target 'causal-seed.log')
    if ($LASTEXITCODE -ne 0) { throw 'Fictional causal seed copy failed' }
    & docker exec $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 `
      -v "redaction_digest=$redactorDigest" -f /tmp/gate3-causal-seed.sql `
      *> (Join-Path $target 'causal-seed.log')
    if ($LASTEXITCODE -ne 0) {
      Get-Content -LiteralPath (Join-Path $target 'causal-seed.log') -Tail 12
      throw 'Fictional causal seed failed'
    }
    Write-Output "One-shot fictional current-question seed applied; redactor SHA-256 $redactorDigest"
    $env:SUPABASE_URL = $values['API_URL']
    $env:SUPABASE_SERVICE_ROLE_KEY = $service
    $env:ENVOI_APP_ORIGIN = 'http://127.0.0.1:3100'
    $env:ENVOI_TEST_LOCAL_SUPABASE = '1'
    $env:ENVOI_GATE3_PROBE_FIXTURE_REPLAY = '1'
    $env:ENVOI_GATE3_CAUSAL_AUTH_SETUP = '1'
    try {
      $bindingRaw = & node (Join-Path $repo 'packages\db\scripts\bind-gate3-causal-auth.mjs')
      if ($LASTEXITCODE -ne 0) { throw 'Disposable causal Auth binding failed' }
      $binding = $bindingRaw | ConvertFrom-Json
      if ($binding.respondentId -ne '90500000-0000-4000-8000-000000000060' -or
          $binding.authUserId -notmatch '^[0-9a-f-]{36}$' -or
          $binding.email -ne 'gate3-causal-respondent60@example.test') {
        throw 'Disposable causal Auth binding returned an unexpected identity'
      }
      Write-Output 'Disposable causal respondent Auth binding confirmed by Gate 2 helper'
    } finally { Remove-Item Env:ENVOI_GATE3_CAUSAL_AUTH_SETUP -ErrorAction SilentlyContinue }
  } else {
  $receiptHelper = Join-Path $repo 'packages\db\fixtures\gate3_fictional_report_receipts.sql'
  if (-not (Test-Path -LiteralPath $receiptHelper -PathType Leaf)) {
    throw 'Gate 2 trusted fictional receipt helper is absent from this source'
  }
  & docker cp $receiptHelper `
    "$($dbContainer):/tmp/gate3_fictional_report_receipts.sql" *> (Join-Path $target 'receipt-helper.log')
  if ($LASTEXITCODE -ne 0) { throw 'Gate 2 receipt helper copy failed' }
  $reportFixture = Join-Path $repo 'apps\web\e2e\fixtures\gate5-qualified-report.sql'
  if ($DualQuote) {
    $reportFixture = Join-Path $repo 'apps\web\e2e\fixtures\gate3-qualified-dual-quote.sql'
  } elseif ($RetiredSupporter -or $RetiredSupporterReredaction) {
    $reportFixture = Join-Path $repo 'packages\db\fixtures\gate3_retired_supporter_report.sql'
  } elseif ($Scenario -eq 'source-unqualified') {
    $gate3Repo = [IO.Path]::GetFullPath((Join-Path $repo '..\EnvoiLabs-parallel-gate-3'))
    $reportFixture = Join-Path $gate3Repo `
      'apps\web\e2e\fixtures\gate3-qualified-report-private-sentinels.sql'
    if (-not (Test-Path -LiteralPath $reportFixture -PathType Leaf)) {
      throw 'Gate 3 local-only private sentinel fixture is unavailable'
    }
  }
  $ErrorActionPreference = 'Continue'
  & docker cp $reportFixture `
    "$($dbContainer):/tmp/gate5-qualified-report.sql" *> (Join-Path $target 'report.log')
  if ($LASTEXITCODE -eq 0) {
    & docker exec $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 `
      -f /tmp/gate5-qualified-report.sql *> (Join-Path $target 'report.log')
  }
  $ErrorActionPreference = 'Stop'
  if ($LASTEXITCODE -ne 0) {
    Get-Content -LiteralPath (Join-Path $target 'report.log') -Tail 15
    throw 'Fictional report fixture failed'
  }
  }
  if ($Spec -eq 'gate2-marketplace.spec.ts') {
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_GATE2_TEST_CHECKOUT_ENABLED = 'true'
    if ($RequireIntegrated119 -or $RequireIntegrated122 -or $RequireIntegrated123 -or
        $RequireIntegrated130) {
      $env:ENVOI_GATE5_ONE_CREATE_119 = '1'
    }
    if ($RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
        $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
        $RequireIntegrated123 -or $report125OrLater) {
      $env:ENVOI_GATE5_DISTINCT_ISSUER = '1'
    }
    Get-Content -LiteralPath (Join-Path $repo 'packages\db\scripts\gate2-visa-e2e-fixture.sql') -Raw |
      docker exec -i $dbContainer psql -U postgres -d postgres -v ON_ERROR_STOP=1 *> (Join-Path $target 'marketplace.log')
    if ($LASTEXITCODE -ne 0) { throw 'Fictional marketplace helper failed' }
  }
  if ($Spec -eq 'gate5-refund-12-11.spec.ts') {
    $env:ENVOI_GATE5_REFUND_REHEARSAL = '1'
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_GATE2_TEST_CHECKOUT_ENABLED = 'true'
  }
  if ($Spec -eq 'gate5-earnings-states.spec.ts') {
    $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'true'
    $env:ENVOI_GATE2_EARNINGS_ENABLED = 'true'
    $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
    if ($MoneyTransition) {
      $env:ENVOI_GATE5_MONEY_STATE_DIR = $target
      $env:ENVOI_GATE5_MONEY_PHASE = 'on'
      $env:VERCEL_ENV = 'preview'
      $env:ENVOI_GATE5_ISOLATION_APPROVED = 'true'
      $env:ENVOI_GATE2_TEST_CHECKOUT_ENABLED = 'true'
    }
  }
  if ($Spec -eq 'gate2-screening-storage.spec.ts') {
    $env:ENVOI_GATE1_TEST_LAUNCH = '1'
    $env:ENVOI_GATE2_SCREENING_SHEET_ENABLED = 'true'
    $env:ENVOI_GATE2_SCREENING_VOICE_ENABLED = 'true'
  }

  $env:SUPABASE_URL = $values['API_URL']
  $env:SUPABASE_PUBLISHABLE_KEY = $publishable
  $env:SUPABASE_SERVICE_ROLE_KEY = $service
  $env:ENVOI_APP_ORIGIN = 'http://127.0.0.1:3100'
  $env:ENVOI_TEST_LOCAL_SUPABASE = '1'
  $env:ENVOI_TEST_LOCAL_INBUCKET_URL = "http://127.0.0.1:$mailPort"
  $env:ENVOI_GATE5_REPORT_FIXTURE = '1'
  if ($Spec -eq 'gate3-full.spec.ts') {
    $env:ENVOI_GATE3_FULL_FIXTURE = '1'
    if ($causalMode) {
      $env:ENVOI_GATE3_CAUSAL_FIXTURE = '1'
      $env:ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL = 'gate3-causal-respondent60@example.test'
      $env:ENVOI_GATE3_CAUSAL_INVITE_ID = 'a9740000-0000-4000-8000-000000000002'
      $env:ENVOI_GATE3_CAUSAL_EXPECTED_PROBE = 'What stood out most?'
      $env:ENVOI_GATE3_CAUSAL_NEXT_QUESTION = 'What did you compare?'
      $env:ENVOI_GATE3_CAUSAL_OUTCOME = $CausalOutcome
      $env:ENVOI_GATE3_PROBE_FIXTURE_OUTCOME = $CausalOutcome
      $env:ENVOI_GATE3_PROBE_DISPATCH_ENABLED = 'true'
      $env:ENVOI_GATE3_PROBE_FIXTURE_REPLAY = '1'
      $env:INNGEST_DEV = '1'
      $env:INNGEST_BASE_URL = 'http://127.0.0.1:8288'
      $env:ENVOI_GATE1_REDACTION_EXECUTABLE = $pythonExecutable
      $env:ENVOI_GATE1_REDACTION_SCRIPT = $redactorPath
      $env:ENVOI_GATE1_REDACTION_MANIFEST = $redactorPath
      $env:ENVOI_GATE1_REDACTION_REPORT = $redactorPath
      $env:ENVOI_GATE1_REDACTION_CONTEXT_MODEL = $redactorPath
      $env:ENVOI_GATE1_REDACTION_CASING_MODEL = $redactorPath
      $env:ENVOI_GATE1_REDACTION_MANIFEST_SHA256 = $redactorDigest
      $env:ENVOI_GATE1_REDACTION_REPORT_SHA256 = $redactorDigest
      $env:ENVOI_GATE1_REDACTION_POLICY_DIGEST = 'a' * 64
    }
  }
  if ($Spec -eq 'gate5-report.spec.ts') {
    $env:ENVOI_GATE5_REPORT_SCENARIO = $Scenario
    $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
  }
  $env:NEXT_TELEMETRY_DISABLED = '1'
  if ($Spec -eq 'gate2-marketplace.spec.ts') {
    $env:ENVOI_GATE1_TEST_LAUNCH = '1'
    $env:ENVOI_GATE2_SCREENING_SHEET_ENABLED = 'true'
    $env:ENVOI_GATE2_SCREENING_VOICE_ENABLED = 'true'
    $env:ENVOI_GATE2_EARNINGS_ENABLED = 'true'
    $env:ENVOI_MARKETPLACE_FEASIBILITY_ENABLED = 'true'
    if ($RequireIntegrated115 -or $RequireIntegrated116 -or $RequireIntegrated117 -or
        $RequireIntegrated118 -or $RequireIntegrated119 -or $RequireIntegrated122 -or
        $RequireIntegrated123 -or $report125OrLater -or $IssuerRecovery) {
      $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
    }
    if ($Gate4Recovery) { $env:ENVOI_GATE5_PREPARE_GATE4 = '1' }
    if ($FullWalkthrough) {
      $env:ENVOI_GATE5_FULL_WALKTHROUGH = '1'
      if ($VoiceCompletion) { $env:ENVOI_GATE5_VOICE_COMPLETION = '1' }
      $env:ENVOI_GATE2_REFERRAL_ENABLED = 'true'
      if ($MobileTrace) { $env:ENVOI_GATE5_MOBILE_TRACE = '1' }
      $env:ENVOI_GATE5_MOUNTED_DB_CONTAINER = $dbContainer
      $ErrorActionPreference = 'Continue'
      & docker cp (Join-Path $repo 'apps\web\e2e\fixtures\gate5-same-study-report.sql') `
        "$($dbContainer):/tmp/gate5-same-study-report.sql" *> (Join-Path $target 'same-study.log')
      $ErrorActionPreference = 'Stop'
      if ($LASTEXITCODE -ne 0) { throw 'Same-study fictional report fixture copy failed' }
    }
  }
  if ($Spec -in @('researcher/gate3-report.spec.ts', 'researcher/mounted-report.spec.ts')) {
    $gate3Spec = Join-Path $repo ('apps\web\e2e\' + $Spec.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $gate3Spec)) {
      throw 'Gate 3 temporary local-only spec is absent'
    }
    $env:ENVOI_GATE3_MOUNTED_REPORT_FIXTURE = '1'
    $env:ENVOI_GATE3_MOUNTED_ORIGIN = 'http://127.0.0.1:3100'
    $env:ENVOI_GATE3_MOUNTED_DB_CONTAINER = $dbContainer
    $env:ENVOI_GATE3_MOUNTED_SCENARIO = $Scenario
    if ($DualQuote) { $env:ENVOI_GATE3_DUAL_QUOTE_FIXTURE = '1' }
    if ($RetiredSupporter -or $RetiredSupporterReredaction) {
      $env:ENVOI_GATE3_RETIRED_SUPPORTER_FIXTURE = '1'
    }
    if ($RetiredSupporterReredaction) {
      $env:ENVOI_GATE3_RETIRED_SUPPORTER_MUTATION = 'manifest-reredaction'
    }
    if ($Scenario -eq 'source-unqualified' -and -not $DualQuote) {
      $env:ENVOI_GATE3_MOUNTED_PRIVATE_SENTINELS = '1'
    }
  }
  if ($causalMode) {
    $nextCli = Join-Path $repo 'apps\web\node_modules\next\dist\bin\next'
    $buildId = Join-Path $repo 'apps\web\.next\BUILD_ID'
    if (-not (Test-Path -LiteralPath $nextCli -PathType Leaf) -or
        -not (Test-Path -LiteralPath $buildId -PathType Leaf)) {
      throw 'Causal run requires an existing built Next app with installed dependencies'
    }
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $nodeExe) { throw 'Node executable unavailable for built app' }
    $webProcess = Start-Process -FilePath $nodeExe -PassThru -WindowStyle Hidden `
      -WorkingDirectory (Join-Path $repo 'apps\web') `
      -ArgumentList "`"$nextCli`" start --hostname 127.0.0.1 --port 3100" `
      -RedirectStandardOutput (Join-Path $target 'causal-web.log') `
      -RedirectStandardError (Join-Path $target 'causal-web-error.log')
    $recovery.webPid = $webProcess.Id
    $recovery.webStartUtc = $webProcess.StartTime.ToUniversalTime().ToString('o')
    $recovery | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
    $webReady = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
      if ($webProcess.HasExited) { throw 'Built causal app exited before readiness' }
      try {
        $check = Invoke-WebRequest -Uri 'http://127.0.0.1:3100/api/inngest' `
          -TimeoutSec 2 -UseBasicParsing
        if ($check.StatusCode -eq 200) { $webReady = $true; break }
      } catch { }
      Start-Sleep -Seconds 1
    }
    if (-not $webReady) { throw 'Registered causal app endpoint did not become ready' }
    $sdkDiagnostic = (Invoke-WebRequest -Uri 'http://127.0.0.1:3100/api/inngest' `
      -TimeoutSec 3 -UseBasicParsing).Content | ConvertFrom-Json
    if ($sdkDiagnostic.mode -ne 'dev' -or $sdkDiagnostic.function_count -ne 3) {
      throw 'Built causal app did not advertise all three local worker functions'
    }
    Write-Output 'Built causal app SDK advertised three local worker functions'
    $queueProcess = Start-Process -FilePath $inngestCli -PassThru -WindowStyle Hidden `
      -WorkingDirectory $repo `
      -ArgumentList @('dev', '-u', 'http://127.0.0.1:3100/api/inngest',
        '--host', '127.0.0.1', '--port', '8288') `
      -RedirectStandardOutput (Join-Path $target 'causal-queue.log') `
      -RedirectStandardError (Join-Path $target 'causal-queue-error.log')
    $recovery.queuePid = $queueProcess.Id
    $recovery.queueStartUtc = $queueProcess.StartTime.ToUniversalTime().ToString('o')
    $recovery | ConvertTo-Json | Set-Content -LiteralPath $recoveryPath -Encoding utf8
    $queueReady = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
      if ($queueProcess.HasExited) { throw 'Local causal queue exited before readiness' }
      try {
        $check = Invoke-WebRequest -Uri 'http://127.0.0.1:8288/' `
          -TimeoutSec 2 -UseBasicParsing
        if ($check.StatusCode -eq 200) { $queueReady = $true; break }
      } catch { }
      Start-Sleep -Seconds 1
    }
    if (-not $queueReady) { throw 'Local causal queue did not become ready' }
    $functionsReady = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      if ($queueProcess.HasExited) { throw 'Local causal queue exited during function sync' }
      $registered = @()
      foreach ($functionId in @('gate1-process-saved-answer-fixture',
          'gate3-dispatch-qualified-probe-answer')) {
        $raw = & $inngestCli api --api-host http://127.0.0.1 --api-port 8288 `
          get-function envoi-labs $functionId --raw 2>$null
        if ($LASTEXITCODE -ne 0) { break }
        try { $function = ($raw -join '') | ConvertFrom-Json } catch { break }
        if ($function.data.id -ne $functionId -or
            $function.data.app.id -ne 'envoi-labs') { break }
        $registered += $functionId
      }
      if ($registered.Count -eq 2) { $functionsReady = $true; break }
      Start-Sleep -Seconds 1
    }
    if (-not $functionsReady) {
      throw 'Local queue did not register both causal worker functions'
    }
    Write-Output 'Local queue registered saved-answer and qualified-probe worker functions'
    Write-Output "Built causal app ready; Inngest CLI hash verified; local queue ready; outcome $CausalOutcome"
  }
  Push-Location $repo
  try {
    if ($RetiredSupporter -or $RetiredSupporterReredaction) {
      $selectedRetiredCase = if ($RetiredSupporterReredaction) {
        'retired voice manifest supporter withholds after manifest-reredaction'
      } elseif ($RequireIntegrated131) {
        'retired voice manifest supporter withholds after withdrawal'
      } else {
        'retired voice manifest supporter stays current until consent revocation'
      }
      pnpm exec playwright test --project=$Project --retries=0 --workers=1 `
        --grep $selectedRetiredCase $Spec
    } elseif ($passiveReport133Mode) {
      pnpm exec playwright test --project=$Project --retries=0 --workers=1 `
        --grep 'passive-withdrawal withholds mounted evidence and fresh CSV' $Spec
    } elseif ($causalMode) {
      $selectedCausalCase = if ($CausalOutcome -eq 'probe') {
        'saved qualified answer reaches registered fixture worker and browser shown receipt'
      } else { "registered fixture $CausalOutcome advances without a shown probe" }
      pnpm exec playwright test --project=$Project --retries=0 --workers=1 `
        --grep $selectedCausalCase $Spec
    } else {
      pnpm exec playwright test --project=$Project --retries=0 --workers=1 $Spec
    }
    if ($LASTEXITCODE -ne 0) {
      if ($causalMode) {
        try {
          $counts = & docker exec $dbContainer psql -U postgres -d postgres -tAc `
            'select (select count(*) from internal.gate3_probe_opportunities), (select count(*) from internal.gate3_probe_turns)' 2>$null
          if ($LASTEXITCODE -eq 0 -and $counts -match '^\s*\d+\|\d+\s*$') {
            Write-Output "Causal private opportunity/turn counts (no text): $($counts.Trim())"
          }
          $state = & docker exec $dbContainer psql -U postgres -d postgres -tAc `
            'select count(*), coalesce(bool_or(job.completed_at is not null),false), coalesce(max(job.attempts),0), coalesce(bool_or(turn.decision_json is not null),false), coalesce(bool_or(turn.probe_id is not null),false), coalesce(bool_or(turn.shown_at is not null),false), coalesce(bool_or(clock_timestamp() > turn.decision_deadline_at),false) from internal.gate3_probe_opportunities as opportunity join internal.gate1_answer_jobs as job on job.answer_id = opportunity.answer_id left join internal.gate3_probe_turns as turn on turn.answer_id = opportunity.answer_id' 2>$null
          if ($LASTEXITCODE -eq 0 -and $state -match '^\s*\d+\|[tf]\|\d+\|[tf]\|[tf]\|[tf]\|[tf]\s*$') {
            Write-Output "Causal job/turn state (count|job complete|attempts|decided|probe id|shown|deadline elapsed): $($state.Trim())"
          }
          $answerRows = @(& docker exec $dbContainer psql -U postgres -d postgres -tAc `
            'select answer_id from internal.gate3_probe_opportunities order by captured_at desc limit 1' 2>$null)
          $answerId = if ($answerRows.Count -eq 1) { $answerRows[0].Trim() } else { '' }
          if ($LASTEXITCODE -eq 0 -and $answerId -match '^[0-9a-f-]{36}$') {
            $diagnosticFile = Join-Path $repo 'packages\db\scripts\diagnose-gate3-causal-answer.sql'
            & docker cp $diagnosticFile "$($dbContainer):/tmp/gate3-causal-diagnostic.sql" *> $null
            if ($LASTEXITCODE -eq 0) {
              $details = & docker exec $dbContainer psql -U postgres -d postgres `
                -A -t -F '|' -v "answer_id=$answerId" `
                -f /tmp/gate3-causal-diagnostic.sql 2>$null
              if ($LASTEXITCODE -eq 0 -and @($details).Count -eq 1) {
                $fields = $details -split '\|'
                if ($fields.Count -ge 20 -and $fields[0] -eq $answerId) {
                  $fields[0] = 'fictional-answer'
                  Write-Output "Causal per-answer SQL state (no source text): $($fields -join '|')"
                }
              }
            }
            try {
              $snapshot = Invoke-RestMethod -Method Post `
                -Uri "$($values['API_URL'])/rest/v1/rpc/read_gate3_probe_opportunity_snapshot" `
                -Headers @{ apikey = $service; Authorization = "Bearer $service" } `
                -ContentType 'application/json' -TimeoutSec 5 `
                -Body '{"supplied_study_id":"90600000-0000-4000-8000-000000000001"}'
              $item = @($snapshot.items | Where-Object { $_.answerId -eq $answerId }) |
                Select-Object -First 1
              if ($item) {
                Write-Output ('Causal opportunity snapshot (count|outcome|current qualified|current turn|render outcome|comparable|clock equal|render after upload|session/turn/probe present): ' +
                  "$($snapshot.recordedCount)|$($item.outcome)|$($item.currentQualified)|$($item.currentTurn)|$($item.renderOutcome)|$($item.browserMeasurementComparable)|" +
                  "$($item.browserUploadReceiptMs -eq $item.browserUploadConfirmedMs)|" +
                  "$($item.browserRenderedMs -ge $item.browserUploadReceiptMs)|" +
                  "$([bool]$item.sessionId)/$([bool]$item.turnId)/$([bool]$item.probeId)")
              }
            } catch {
              Write-Output "Causal snapshot diagnostic unavailable: $($_.Exception.GetType().Name)"
            }
          }
          $stageLog = Join-Path $target 'causal-web.log'
          if (Test-Path -LiteralPath $stageLog -PathType Leaf) {
            # Only content-free stages and bounded timing/boolean receipts may leave
            # the disposable web log. Never emit IDs, source, model text or errors.
            $rpcStage = '(?:read_gate3_probe_ready_answer|begin_gate3_probe_turn_with_clock|read_gate3_committed_probe|read_gate3_ready_probe_turn|commit_gate3_probe_decision|other_rpc)'
            $bool = '(?:true|false|null|undefined)'
            $timing = '(?: deadline_start_ms=(?:-?\d{1,5}|null) deadline_end_ms=(?:-?\d{1,5}|null)(?: commit_status=(?:committed|stale|other) identity_match=' + $bool + ' clock_match=' + $bool + ' shape_valid=' + $bool + ' cap_available=' + $bool + ')?)?'
            $safeRpc = '^fictional-probe-rpc ' + $rpcStage + ' (?:value|missing|error|threw) \d{1,5}ms' + $timing + '$'
            $safeProvider = '^fictional-probe-provider (?:start|returned)$'
            $safeWorker = '^fictional-probe-worker (?:committed|stale|unavailable|disabled|error|threw)$'
            $stages = @(Get-Content -LiteralPath $stageLog |
              Where-Object { $_ -match $safeRpc -or $_ -match $safeProvider -or $_ -match $safeWorker })
            Write-Output "Causal local worker stages (no text): $($stages -join ';')"
          }
          $eventRaw = & $inngestCli api --api-host http://127.0.0.1 --api-port 8288 `
            list-events --limit 20 --raw 2>$null
          if ($LASTEXITCODE -eq 0) {
            $eventPage = ($eventRaw -join '') | ConvertFrom-Json
            $eventIds = @($eventPage.data | ForEach-Object { $_.id }) |
              Where-Object { $_ -match '^[0-9A-Za-z_-]+$' }
            $eventNames = @($eventPage.data | ForEach-Object { $_.name }) |
              Where-Object { $_ -match '^envoi/' }
            Write-Output "Causal local queue event IDs/names (no payload): $($eventIds -join ',') / $($eventNames -join ',')"
          }
          $runRaw = & $inngestCli api --api-host http://127.0.0.1 --api-port 8288 `
            get-function-runs --app-id envoi-labs --limit 20 --raw 2>$null
          if ($LASTEXITCODE -eq 0) {
            $runPage = ($runRaw -join '') | ConvertFrom-Json
            $runStates = @($runPage.data | ForEach-Object {
                "$($_.id):$($_.status)"
              })
            Write-Output "Causal local worker run states (no content): $($runStates -join ',')"
          }
        } catch {
          Write-Output "Causal byte-free diagnostics unavailable: $($_.Exception.GetType().Name)"
        }
      }
      throw "Disposable browser test failed: $Spec"
    }
    if ($MoneyTransition) {
      $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 3100)
      try { $listener.Start() } catch {
        throw 'Money transition refused: first app server did not release port 3100'
      } finally { $listener.Stop() }
      $env:ENVOI_GATE5_FICTIONAL_WALKTHROUGH = 'false'
      $env:ENVOI_GATE5_MONEY_PHASE = 'off'
      pnpm exec playwright test --project=$Project --retries=0 --workers=1 $Spec
      if ($LASTEXITCODE -ne 0) { throw 'Disposable money flag-off browser test failed' }
    }
    if ($Gate4Recovery) {
      $casesPath = Join-Path $target 'gate4-cases.json'
      $gate4Spec = Join-Path $repo 'apps\web\e2e\gate4-consent-closure.spec.ts'
      if (-not (Test-Path -LiteralPath $casesPath -PathType Leaf) -or
          -not (Test-Path -LiteralPath $gate4Spec -PathType Leaf)) {
        throw 'Local-only Gate 4 recovery cases or copied fixture are missing'
      }
      $env:ENVOI_GATE4_CONSENT_CASES = Get-Content -LiteralPath $casesPath -Raw
      $env:ENVOI_GATE4_CONSENT_CLOSURE = '1'
      $env:ENVOI_GATE5_MOBILE_RECOVERY = '1'
      Remove-Item Env:ENVOI_GATE5_PREPARE_GATE4
      pnpm exec playwright test --project=mobile-webkit --project=desktop-chromium `
        --retries=0 --workers=1 gate5-mobile-recovery.spec.ts
      $mobileFailed = $LASTEXITCODE -ne 0
      pnpm exec playwright test --project=desktop-chromium --retries=0 --workers=1 gate4-consent-closure.spec.ts
      if ($LASTEXITCODE -ne 0) { throw 'Disposable Gate 4 recovery browser test failed' }
      if ($mobileFailed) { throw 'Disposable mobile emulation smoke failed' }
    }
  } finally { Pop-Location }
} finally {
  $cleanupIssues = @()
  foreach ($started in @($queueProcess, $webProcess)) {
    if ($null -eq $started) { continue }
    try {
      $current = Get-Process -Id $started.Id -ErrorAction SilentlyContinue
      if ($current -and $current.StartTime -eq $started.StartTime) {
        & taskkill.exe /PID $started.Id /T /F *> $null
        if ($LASTEXITCODE -ne 0) {
          $cleanupIssues += "Could not stop owned causal process $($started.Id)"
        }
      }
    } catch {
      $cleanupIssues += "Owned causal process cleanup failed: $($_.Exception.Message)"
    }
  }
  $ErrorActionPreference = 'Continue'
  try {
    & $supabaseCli stop --workdir $target --no-backup *> $null
    if ($LASTEXITCODE -ne 0) {
      $cleanupIssues += "Disposable Supabase stop failed (exit $LASTEXITCODE)"
    }
  } catch {
    $cleanupIssues += "Disposable Supabase stop failed: $($_.Exception.Message)"
  }
  $ErrorActionPreference = 'Stop'
  try {
    $leftovers = @(& docker ps -a --filter "name=$projectId" --format '{{.Names}}')
    if ($LASTEXITCODE -ne 0) { throw 'Could not list disposable containers' }
    foreach ($name in $leftovers) {
      if ($name -notmatch "^supabase_[a-z0-9_]+_$([regex]::Escape($projectId))$") {
        throw "Refusing unexpected local container $name"
      }
      if ((& docker inspect --format '{{.State.Running}}' $name) -ne 'false' -or
          $LASTEXITCODE -ne 0) {
        throw "Disposable container still running or unavailable: $name"
      }
      & docker rm $name | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not remove disposable container $name" }
    }
    if (@(& docker ps -a --filter "name=$projectId" --format '{{.Names}}').Count -ne 0 -or
        $LASTEXITCODE -ne 0) {
      throw 'Disposable containers remain or cannot be verified after cleanup'
    }
  } catch {
    $cleanupIssues += $_.Exception.Message
  }
  try {
    if ((Test-Path -LiteralPath $target) -and
      $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -and
      (Split-Path $target -Leaf) -eq '.gate5-auth') {
      Remove-Item -LiteralPath $target -Recurse -Force
    }
  } catch {
    $cleanupIssues += "Disposable Auth directory removal failed: $($_.Exception.Message)"
  }
  Write-Output "Disposable Auth directory remains: $(Test-Path -LiteralPath $target)"
  if ($causalMode) {
    foreach ($port in @(3100, 8288, 8289, 50052, 50053)) {
      if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
        $cleanupIssues += "Owned causal listener remains on port $port"
      }
    }
  }
  if ($cleanupIssues.Count -gt 0) { throw ($cleanupIssues -join '; ') }
  if ($causalMode -and (Test-Path -LiteralPath $recoveryPath)) {
    $recorded = Get-Content -LiteralPath $recoveryPath -Raw | ConvertFrom-Json
    if ($recorded.projectId -ne $projectId) {
      throw 'Recovery marker changed during cleanup; refusing to remove it'
    }
    Remove-Item -LiteralPath $recoveryPath -Force
  }
}
