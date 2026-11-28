# Private analyst attempt ledger handoff

`createAnalystAttemptLedger` wraps the existing numeric-only
`observeAiCalls` once per map or reduce dispatch. It requires a server-issued
stable request UUID, a fresh attempt UUID for every real provider call, two
approved provider/model/prompt-version/SHA-256-digest tuples, and a bounded
per-call timeout. The prompt text is used only to check its approved digest;
the sink receives no system prompt, source, transcript, model output,
rationale or provider error message. Each row contains only the random IDs,
fixed purpose/outcome, approved tuple and bounded numeric/null usage.

Gate 2's restricted durable writer must key `writeAttempt` by `attemptId`,
compare exact bytes on replay and reject an attempt ID reused for different
work. It must first `reserveAttempt` with only the stable request UUID, fresh
attempt UUID, `ai_analysis` purpose and approved provider/model/prompt tuple;
reservation failure denies model dispatch. A reservation abandoned by a run
abort before transport starts needs a bounded no-dispatch expiry/terminal
marker, not a billable call. `operationId` equals the stable database-issued analysis `requestId`;
all 40 map attempts and one reduce attempt share it, while retries get fresh
attempt IDs. Persist one terminal receipt per dispatch (`success`,
`invalid_metadata`, `error`, `timeout`). A timed-out provider can bill late:
`reconcileLate` updates the **same** attempt's unknown tokens/cost, never
inserts a second call. Aggregate cost is the sum of final per-attempt
`costMicros`; unknown remains unknown, not zero. Reconciliation must be
idempotent and durable after the analyst request ends, with a bounded retry
path and invoice correction for providers that never return usage.

The AI wrapper waits for the initial restricted write before returning a
provider result; sink failure throws and must withhold private save. Its
`generate(request, signal)` forwards the shared run AbortSignal through the
numeric observer to the provider transport. Run-level abort is recorded as a
timeout, suppresses late output and still permits same-attempt billed-usage
reconciliation. A pre-aborted signal never dispatches the provider. Its
`flush()` covers known late-reconciliation writes at call time, but a provider
can settle after the process exits, so Gate 2 needs a durable callback/inbox
or billing reconciliation job. Apply one overall database-issued analysis
deadline to the 41-call run; this per-call timeout does not extend it. The
restricted service may report numeric totals and outcome counts to operators,
without content or respondent/study IDs in shared logs.

Fake-provider tests cover approved successful receipt, two attempts under one
request with late timeout billing (91+5 micros, never three calls), prompt and
attempt-ID denial, and sink failure. They do not prove database durability,
provider billing, real model cost, or permission to dispatch externally.
