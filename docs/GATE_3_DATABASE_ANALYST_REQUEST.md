# Database-issued private analyst request handoff

Gate 3's `runCurrentQualifiedAnalysisFromService` now reads the current
qualified frozen snapshot, validates its exact source binding, authorizes the
map prompt tuple and **begins** Gate 2's private request before any provider
call. `RestrictedAnalysisService.beginPrivateAnalysisRequest` must call
`public.begin_gate3_private_analysis_request` from migration 199 with the
server-derived `studyId`, paid `quoteId`, researcher auth user ID, map
provider/model/prompt version/digest, the exact current snapshot JSON,
canonical binding key and digest, and the stable `requestId`. A null or past
database deadline withholds before model dispatch.

The RPC's returned timestamptz must be serialized as a parseable absolute
timestamp. The AI local run uses the lesser of its approved budget, remaining
database time and 41 seconds. The final private write carries the same
`requestId`, snapshot and binding and cannot claim a later client deadline.
After begin, `readApprovedLedgerPolicy` must supply the current provider name,
exact approved model and bounded per-call timeout. Gate 2 must provide
`reserveAttempt`, `writeAttempt` and `reconcileLate` through the restricted
service. The AI runner passes the ledger-wrapped provider to all forty map
calls and the reduce call; failure of policy or pre-dispatch reservation makes
no model call. Ledger rows carry one request ID and fresh attempt IDs with
numeric-only usage, never source or prompt text.
Gate 2's locked writer remains authoritative: it must recheck request liveness
under its final lock using the database clock, plus current source, consent,
reviewer, quote and output receipt. A delayed JS response cannot justify a
post-deadline insert. The content-free attempt ledger uses this same request
UUID as its operation ID, with fresh attempt IDs for map/reduce retries.

An ignored-abort service writer can resolve `true` after the AI run has already
returned `withheld`. The AI service adapter now calls
`quarantineLatePrivateProposal` with the same request, source binding and
output receipt when it observes that late success. This is defense in depth,
not a release gate: the process can exit or the callback can fail. Gate 2 must
either deny the late insert inside the final locked transaction or quarantine
the row under that same lock so private proposal reads/replay cannot expose it,
then perform a bounded restricted rollback/erasure. Test a two-connection
writer held across expiry, an ignored-abort late `true`, quarantine failure,
replay and private read denial. The AI-only regression proves only that its
caller returns `withheld` and requests quarantine after the late response.

Gate 2's `codex/gate2-analyst-deadline` revision `974c0d3` now sets a local
PostgreSQL transaction timeout to the remaining request lease before the
writer takes its locks. Its disposable full-writer script, corrected at
`f607327`, tests both a writer that returned `true` but committed after expiry
and a writer blocked on an earlier study lock. The coordinator reports that
database run green. Gate 3 reviewed the source only and did not run that DB
stack; the AI quarantine callback remains a secondary signal, while the
database transaction rollback is the required protection.

The service adapter is pure and has no production RPC registration yet. Its
fake service test proves a bound begin on the normal 41-call path and no model
call on null/past begin; it does not prove the SQL lock-crossing race. Gate 2
owns maintenance of that separate two-connection test, service implementation and durable
attempt sink. No real provider or public publication is enabled.
