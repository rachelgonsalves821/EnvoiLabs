# Gate 3 total analyst run deadline

`runCurrentQualifiedAnalysis` now creates one monotonic deadline, at most five
minutes, for the first qualified source read, every current consent/source and
prompt authorization check, all forty map calls, reduction, evidence screen,
private qualification, validator attestation and private save. The nested
map/reduce function uses that same deadline rather than starting a second
budget. A timeout aborts the shared signal and no later map/reduce call or
private save may start. The Anthropic AI transport combines this signal with
its own per-call timeout; a late response is ignored. The five-minute bound
is a conservative code ceiling, not an approved model cost or latency target;
Gate 2 should choose a shorter policy budget where warranted.

The AI private save port now carries `deadlineAtEpochMs` and the abort signal.
`runCurrentQualifiedAnalysisFromService` checks both immediately before its
restricted write. Gate 2 must derive or verify this deadline against the
server-owned analysis request/lease, then check `clock_timestamp()` against it
under the final lock in `write_gate3_private_analysis_proposal`, together with
current source, consent, reviewer, quote, guide and price bindings. Do not
trust a browser-supplied deadline or a caller's `true` result. If the write
times out, the AI caller returns `withheld` even if a late service promise
resolves; only the database transaction can guarantee no late row was saved.
Preserve request-id idempotency and one numeric cost/outcome receipt per
provider attempt, including a billed late attempt, without logging source or
prompt text.

The offline fixture reaches the normal 41-call path, stops after the twentieth
map when the shared clock elapses, aborts a stalled first provider call, denies
a source/consent change during that wait, and withholds when a fake sink
resolves after the deadline. It does not establish cancellation behavior for
a real provider or a database transaction; those require Gate 2's locked sink
and later isolated integration checks. No public report or hypothesis is
enabled by this change.
