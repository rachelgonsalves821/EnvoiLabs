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
Gate 2's locked writer remains authoritative: it must recheck request liveness
under its final lock using the database clock, plus current source, consent,
reviewer, quote and output receipt. A delayed JS response cannot justify a
post-deadline insert. The content-free attempt ledger uses this same request
UUID as its operation ID, with fresh attempt IDs for map/reduce retries.

The service adapter is pure and has no production RPC registration yet. Its
fake service test proves a bound begin on the normal 41-call path and no model
call on null/past begin; it does not prove the SQL lock-crossing race. Gate 2
owns the two-connection expiry test, service implementation and durable
attempt sink. No real provider or public publication is enabled.
