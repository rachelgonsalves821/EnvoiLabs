# Fictional saved-answer to probe rehearsal

This is an opt-in, disposable local fixture for the registered Inngest worker.
It is not a Gate 1 redaction qualification, a live model run, or a device p95
measurement. Use a fresh local Supabase database for each outcome.

## Seed and local redactor

Before running this seed, verify the pinned Inngest CLI identity in the next
section. After applying the full ordered migration history and `seed.sql`, calculate
the SHA-256 of `packages/db/scripts/gate3-causal-redactor.py`. Pass that value
as `redaction_digest` when running
`packages/db/scripts/seed-gate3-causal-probe.sql` with `psql` against **only**
the disposable database. The one-shot script uses seeded respondent 60,
creates four core questions and an accepted current offer, and inserts the
matching synthetic redaction policy. It aborts if the study already has guide
questions or the offer exists.
The base seed's `auth.users` row for respondent 60 is not a usable GoTrue email
account. Directly adding an identity row did not fix local sign-in. After the
one-shot SQL seed, run `node packages/db/scripts/bind-gate3-causal-auth.mjs`
with `ENVOI_GATE3_CAUSAL_AUTH_SETUP=1`, the fictional probe flags below,
loopback `SUPABASE_URL` and `ENVOI_APP_ORIGIN`, and the disposable service key.
The helper first verifies the one seeded respondent, has local Auth Admin
create `gate3-causal-respondent60@example.test`, and changes only that
respondent's Auth binding to the returned user ID. It rejects hosted origins,
preview mode, missing flags and reruns; a failed binding requires a full
disposable database reset. Run the browser only after it prints one confirmed
respondent/Auth/email binding. The helper does not provision a hosted account
or change the normal Auth seed.

Configure the app's local worker with these values:

| Environment variable | Fictional value |
| --- | --- |
| `ENVOI_GATE1_REDACTION_EXECUTABLE` | Absolute path to the local Python executable |
| `ENVOI_GATE1_REDACTION_SCRIPT` | Absolute path to `gate3-causal-redactor.py` |
| `ENVOI_GATE1_REDACTION_MANIFEST`, `ENVOI_GATE1_REDACTION_REPORT`, `ENVOI_GATE1_REDACTION_CONTEXT_MODEL`, `ENVOI_GATE1_REDACTION_CASING_MODEL` | Same absolute script path |
| `ENVOI_GATE1_REDACTION_MANIFEST_SHA256`, `ENVOI_GATE1_REDACTION_REPORT_SHA256` | Script SHA-256 in lowercase |
| `ENVOI_GATE1_REDACTION_POLICY_DIGEST` | 64 lowercase `a` characters |

The script accepts only a nonblank fictional text input and emits a fixed
fictional redacted phrase. It verifies that every supplied file path and both
SHA-256 values identify its own bytes. Keep `OPENAI_API_KEY` and
`GROQ_API_KEY` unset: the local saved-answer fixture rejects either key.

## App, queue and browser

Build the app with `NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED=true` and
run it on loopback with a loopback Supabase project and local Inngest Dev
Server. Set `ENVOI_GATE3_PROBE_DISPATCH_ENABLED=true`,
`ENVOI_GATE3_PROBE_FIXTURE_REPLAY=1`, `ENVOI_TEST_LOCAL_SUPABASE=1`,
`INNGEST_DEV=1`, a local service key, and loopback `ENVOI_APP_ORIGIN` and
`SUPABASE_URL`; leave `VERCEL_ENV` unset. Start the Inngest Dev Server in its
own disposable process using the existing Windows binary, after checking its
identity:

```powershell
$cli = 'C:\Users\Rachel\Downloads\Agents\Labs\envoilabs-expiry-smoke\inngest.exe'
$expected = '15CC246C59670E1E852871E4FA4F3FE36A919ED8F2671ED109F01D377972FC2C'
if ((Get-FileHash -LiteralPath $cli -Algorithm SHA256).Hash -ne $expected) {
    throw 'The pinned fictional Inngest CLI hash changed.'
}
if ((& $cli version).Trim() -ne '1.53.0-d7720d230') {
    throw 'The pinned fictional Inngest CLI version changed.'
}
& $cli dev -u http://127.0.0.1:3100/api/inngest
```

Wait until the local server advertises
`gate1-process-saved-answer-fixture` and
`gate3-dispatch-qualified-probe-answer` before selecting the browser test.
For the pinned Inngest TypeScript SDK 4.26.2 in this repository, a GET to the
built app's `/api/inngest` returns JSON with top-level `function_count`, not
`functionsFound`. With the fictional probe flags on and Gate 1 production
jobs off, expect three functions: saved answer, probe wake and terminal sweep.
The count alone does not prove the dev server synced their identities: inspect
the local Dev Server Functions view or its registered function receipt, and
require an observed event run and private decision/terminal row in the browser
case. HTTP 200 from the app and queue home pages is only readiness.
If a browser run saves an answer but no turn appears, retain the saved answer
UUID and run the read-only `packages/db/scripts/diagnose-gate3-causal-answer.sql`
against that same disposable database with `psql -v answer_id=<UUID> -f ...`
before teardown. Its output contains only job, qualification, clock, consent,
opportunity and decision state; it does not print answer or transcript text.
Preserve the app and queue function-run status alongside it so a missing
qualified job can be separated from a missing registered-worker dispatch.

The browser trace can also distinguish a persisted undecided turn: repeated
session responses with `probePending=true` and `currentProbe=null` mean the
respondent reader is still waiting for a committed decision. The diagnostic
prints only the decision action, qualification latency, remaining server
decision budget and currentness booleans; it never prints the qualified text.
Capture it before the disposable stack is torn down. A turn count alone does
not show whether a decision was written or is still readable.
The `targeted_answer_ready_now` and `turn_ready_now` fields describe only the
instant of that query. Both can be false after the six-second deadline even
if they were briefly true earlier; use the worker-stage trace to reconstruct
the pre-deadline path and never treat a late false as proof of an earlier
authorization failure.
For a fresh local rerun, set `ENVOI_GATE3_PROBE_TRACE=1` only on the loopback
app. Its fixture worker logs RPC names from a fixed allowlist, presence/error
status, elapsed time, provider entry/return and terminal worker status. It
never logs IDs, RPC arguments, source text, model input or error messages.
Keep the app log until the result is diagnosed, then remove it with the
disposable stack. An `unavailable` or `stale` worker needs the matching
per-answer SQL receipt before assigning a cause.
After a durable upload-clock receipt, the local route now sends two events in
one queue request: `gate1-answer-clock-receipted:<answerId>` for a second
current saved-answer attempt, then `gate3-probe-upload-receipted:<answerId>`.
This covers the order in which the first saved-answer worker ran before the
clock created an opportunity. Both IDs stay stable on retry. The Gate 1
deadline, current consent and job claim still decide whether either attempt
may process. Verify both event receipts and the qualified job in the Dev
Server before attributing a missing turn to probe dispatch.
The runner must fail before seeding if the binary or hash check fails; it must
not fetch a new executable implicitly during the rehearsal.
Do not start an external model provider.

For Gate 3's opt-in browser case, use:

| Environment variable | Fictional value |
| --- | --- |
| `ENVOI_GATE3_CAUSAL_FIXTURE` | `1` |
| `ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL` | `gate3-causal-respondent60@example.test` after the guarded Auth binding |
| `ENVOI_GATE3_CAUSAL_INVITE_ID` | `a9740000-0000-4000-8000-000000000002` |
| `ENVOI_GATE3_CAUSAL_EXPECTED_PROBE` | `What stood out most?` for the probe case |
| `ENVOI_GATE3_CAUSAL_NEXT_QUESTION` | `What did you compare?` for terminal cases |
| `ENVOI_GATE3_PROBE_FIXTURE_OUTCOME` and `ENVOI_GATE3_CAUSAL_OUTCOME` | Set both identically to `probe`, `no_probe`, `error`, or `timeout` on separately reset stacks |

Run only the selected causal browser case on each reset stack. Capture the
answer ID, matching one-row opportunity/decision snapshot, displayed or
terminal outcome, and the registered Inngest function result without logging
the private answer or service key. Shut down the app, Inngest and disposable
Supabase stack and verify their listeners and containers are gone.

## Optional current-answer race rehearsal

On a single-process loopback app only, set `ENVOI_GATE3_PROBE_RACE_FIXTURE=1`
and a fresh 32-character-or-longer `ENVOI_GATE3_PROBE_RACE_SECRET` containing
only letters, digits, underscores and hyphens. The route is unavailable unless
the fictional probe configuration above is also current. Send the secret only
in `x-envoi-fictional-race-secret` to
`/api/internal/fixtures/gate3-probe-hold`; never put it in the URL or logs.

Before saving the fictional answer, POST `{ "action": "arm" }` and retain the
returned opaque token. This defaults to the `beforeDispatch` stage. The first
matching answer clock receipt binds that hold
to its answer ID. GET `?token=<token>` until it reports `held` and the exact
saved answer ID. The upload-clock route has already committed its receipt but
has not sent its wake; a qualified wake racing it is also held before the
current-source read. After the test changes the answer, consent or source,
POST `{ "action": "release", "token": "...", "answerId": "..." }`.
An incorrect answer ID cannot release the hold. The hold expires after nine
seconds and fails the upload-clock request closed. This process-local fixture
does not prove a cross-process worker race; the runner must verify a single
app process and capture the worker completion plus private opportunity status.

For a separate post-provider, pre-commit race, arm with
`{ "action": "arm", "stage": "afterProvider" }`. The current-source reader
and fictional provider run first. The holder then pauses the returned result
before the restricted decision writer. Wait for `held` with the saved answer
ID, change consent or the source version, release the exact token and answer
ID, and require a stale/withheld terminal result with no displayed probe. Run
this as a separate freshly reset case; the token holds only one stage.

For a late queue-send rehearsal, arm a fresh reset with
`{ "action": "arm", "stage": "afterSend" }`. The upload-clock handler first
persists the clock and waits for the local Inngest client to accept the ID-only
event. It then holds the send completion, so the browser can receive its bounded
503 even though the event was accepted. GET the token: `held` plus the exact
answer ID proves this accepted-before-response ordering, and
`workerCompletions`/`workerOutcomes` record bounded, source-free registered
worker results. Retry only the
same answer ID, page-clock origin and timestamp. After the chosen current-source
mutation, release the exact token and wait for the worker result and private
opportunity snapshot. A 503 alone proves neither cancellation nor delivery.
This one-stage hold does not pause the worker; use a separate `beforeDispatch`
or `afterProvider` reset for deterministic currentness races.
