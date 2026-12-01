# Gate 3 fictional upload load rehearsal

This is a default-off preparation for BUILD_PLAN `IT-3.5`, not a load result.
Only run it on a newly seeded disposable loopback stack after the stack owner
allocates the ports. The k6 binary is not installed in this Gate 3 checkout.

`it35-voice-upload.k6.js` runs exactly 200 concurrent virtual respondents,
one attempt each. Each uses a separate preauthorized fictional cookie, session
and answer ID. It reserves a private voice upload, PUTs the checked-in fictional
WebM fixture to the returned local signed URL, then confirms the same answer.
It performs no provider call or report publication. The script refuses nonlocal
app/Storage origins, a missing exact 40-character source SHA, an absent build
ID, a missing opt-in flag, or a fixture other than 200 distinct rows. The
private fixture JSON is supplied through `ENVOI_IT35_RESPONDENTS` and must stay
outside Git and shared logs. Each row has exactly `answerId`, `cookie`,
`guideQuestionId`, `respondentId`, `sessionId`; the script requires 200
distinct respondent, session and answer IDs and 200 distinct cookies. The
stack owner must verify each cookie belongs to its listed respondent; string
uniqueness is not authenticated ownership. The study, consent, opportunity, and Storage
permissions must already be valid. Use only disposable accounts and audio.

Before dispatch, `verifyIt35CookieOwnership` can check the private 200-row
fixture through an injected local authority. `resolveCookie(cookie)` must use
the disposable Auth session to return only the server-derived auth user and
respondent IDs; it must not accept the row's claimed IDs as inputs.
`ownsCurrentAnswer({authUserId,respondentId,sessionId,answerId,guideQuestionId})`
must read current same-study session/question ownership and required consent
under restricted DB access. The preflight returns only a boolean and refuses
missing, swapped, reused or stale identities. Gate 5 must supply and verify
these live local ports; the offline fake test is not an Auth receipt. Keep the
private fixture and any cookie values out of logs and checked-in files.

Before the run, the owner records the built app SHA and `.next/BUILD_ID` and
sets `ENVOI_IT35_LOCAL=1`, `ENVOI_IT35_ORIGIN=http://127.0.0.1:3100`,
`ENVOI_IT35_STORAGE_ORIGIN=http://127.0.0.1:54321`,
`ENVOI_IT35_SOURCE_SHA`, `ENVOI_IT35_BUILD_ID`, and the private fixture path.
Run `k6 run tools/gate3/it35-voice-upload.k6.js` with stdout captured in a
restricted local file. The only custom lines are `ENVOI_IT35` numeric/status
receipts; they include no cookies, signed URLs, IDs, text, or media bytes.
Do not put the private fixture, k6 log, or queue receipts in a PR.

Gate 2 must supply a **restricted, read-only, run-scoped** queue sampler before
runtime acceptance. Every five seconds or faster, from before the first
confirmation through at least 60 seconds after the last, write JSON rows with
exactly `observedEpochMs`, `pendingCount`, `oldestPendingAgeMs`, and
`terminalCount`. The pending/oldest values must cover all Gate 1 source jobs
and any enabled Gate 3 probe/analysis jobs attributable to these 200 answers,
using a fake provider; `terminalCount` counts distinct root answer jobs, not
retries. Do not expose answer IDs, transcript text, prompts or access tokens.
The queue reader needs an atomic view of queue state at each sample and
should document its job inclusion rule. Until it exists, a numeric queue
receipt cannot be trusted and `IT-3.5` remains open.
The queue sampler and k6 runner must use the same host wall clock for their
epoch-millisecond timestamps, or record and apply a measured clock offset.

Run `node tools/gate3/score-it35-load.mjs <restricted-k6-log> <restricted-queue-jsonl> <private-200-row-manifest> <queue-final-sidecar> <exact-build-receipt>`.
The scorer also accepts a JSON array for earlier fictional receipts; Gate 2's
restricted sampler writes JSONL. Keep the sampler output inside `.gate5-auth`.
The scorer requires 200 unique attempt slots, 200 successful reservations,
PUTs and confirmations, and 200 measured PUT durations. It computes nearest
rank p95 from the PUT durations and requires **strictly below 2,000 ms**.
Failures or missing slots remain in the 200-person denominator and fail even
if the measured p95 is low. Queue samples must be ordered with no gap over
five seconds, start before the first finished attempt, end at least 60 seconds
after the last, never show an oldest pending age over 60,000 ms, and end with
zero pending and 200 terminal root answer jobs. The scorer checks the final
sidecar hashes against the exact manifest, queue, upload log and build receipt
bytes, binds source/build/lock identity, and reports published, private and
other terminal roots separately. It rejects a completed root queue age over
60 seconds even when periodic samples missed it. A historical two-file score
can still show numeric rehearsal results, but cannot produce a ready run
receipt. The scorer prints aggregates only and always reports
`gateQualified:false`: the stack owner must verify authenticated cookie
ownership, job-query scope, environment, cleanup and retained receipts.
Private terminal work is not presented as published completion. No 200-person
runtime has occurred.
