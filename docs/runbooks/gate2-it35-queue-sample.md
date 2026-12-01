# Local IT-3.5 queue sample preparation

`tools/gate2/sample-it35-queue.ps1` is a default-off, read-only sampler for
Gate 3's 200 fictional voice uploads. Start it before k6 confirmations and run
it through at least 60 seconds after the last confirmation. Its private
manifest, numeric output and final aggregate receipt must live under this
checkout's `.gate5-auth`.
The output contains only the four fields expected by Gate 3's scorer:
`observedEpochMs`, `pendingCount`, `oldestPendingAgeMs`, `terminalCount`.

The sampler requires `ENVOI_IT35_LOCAL=1`,
`ENVOI_TEST_LOCAL_SUPABASE=1`, the exact loopback app and database URLs,
the generated `gate5-scope-<8 hex>` project, its running matching database
container, the current full source SHA and the current `.next/BUILD_ID`.
It rejects provider keys, hosted settings, and enabled probe/analyst modes.
It also stops if any of the 200 answers has a probe opportunity or if its
study has a private analyst request. This narrow run therefore measures Gate 1
source processing only. A probe/analysis-enabled load needs a broader
attributed queue reader before its result can qualify.

Each sample is one database statement. A confirmed voice answer counts as
pending until its root `internal.gate1_answer_jobs.completed_at` is set,
including the interval before a job row exists. Oldest pending age uses the
root job's queue time, or the saved answer's creation time if its job is
missing. Terminal count is the number of distinct confirmed root answer jobs
completed; retries cannot inflate it. The manifest must contain exactly 200
distinct RFC UUID answer, guide-question, session and respondent fields,
distinct answer/session/respondent IDs and cookies, and exactly Gate 3's five
upload manifest keys. Pass the SHA-256 of the **same private file**
used by Gate 3's k6 runner. The sampler verifies it before and after the run;
Gate 5 must separately verify each cookie belongs to its listed respondent.
IDs go to local `psql` on stdin and never enter the numeric output. Sampling
stops on a database error, forbidden work, or a gap over five seconds; a
partial file is not an acceptance receipt. The separate final receipt records
only source/build and manifest hashes, sample times, and published/private/
other terminal counts. A completed root clears backlog even if processing
ended private; do not call that a qualified publication success.

Example, after starting the disposable project and building the exact source:

```powershell
$env:ENVOI_IT35_LOCAL = '1'
$env:ENVOI_TEST_LOCAL_SUPABASE = '1'
$env:SUPABASE_URL = 'http://127.0.0.1:54321'
$env:ENVOI_APP_ORIGIN = 'http://127.0.0.1:3100'
$sha = (git rev-parse HEAD).Trim()
$buildId = (Get-Content apps/web/.next/BUILD_ID -Raw).Trim()
$manifest = '.gate5-auth/it35-respondents.json'
$manifestHash = (Get-FileHash $manifest -Algorithm SHA256).Hash
./tools/gate2/sample-it35-queue.ps1 `
  -ManifestPath $manifest -ExpectedManifestSha256 $manifestHash `
  -OutputPath .gate5-auth/it35-queue.jsonl `
  -ReceiptPath .gate5-auth/it35-queue-final.json `
  -SourceSha $sha -BuildId $buildId -DurationSeconds 420
```

Start the sampler before k6 and use the same manifest file for
`ENVOI_IT35_RESPONDENTS`. The default 420 seconds covers a five-minute upload
run plus the required 60-second tail with margin; extend it if setup or upload
duration requires. The sampler and k6 must use the same host wall clock or a
measured offset. Gate 3's scorer rejects an insufficient horizon or sample
gap. The exact source/build, manifest hash, distinct authenticated cookie
ownership, numeric output and final aggregate are one restricted local run
receipt, not separate reusable approvals.

This script has not yet been run against a 200-person disposable stack. Gate
3's k6 and scorer, source/build clock receipt, and clean teardown remain
separate acceptance checks.
