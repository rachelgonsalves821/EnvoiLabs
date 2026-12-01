# IT-3.5 disposable cookie ownership preflight

This local preflight is default off. It does not seed respondents, run k6,
sample jobs, call a model, or authorize a hosted project. Invoke
`node apps/web/e2e/support/it35-verify-local.mjs` only after a fresh
`gate5-scope-<8 lowercase hex>` project is running in this exact checkout's
`.gate5-auth` and the app has a matching original-font build receipt.

Process-local inputs are `ENVOI_IT35_LOCAL=1`, fixed app and Storage origins
`http://127.0.0.1:3100` and `http://127.0.0.1:54321`, the exact source SHA and
BUILD_ID, `ENVOI_IT35_PROJECT_DIR`, `ENVOI_IT35_PROJECT_ID`, the installed
Supabase 2.84.2 executable as `ENVOI_IT35_SUPABASE_EXE`, and the disposable
Supabase URL, publishable key and service key. The two manifest inputs
`ENVOI_IT35_RESPONDENTS` and `ENVOI_IT35_SAMPLER_MANIFEST` must resolve to the
same private file inside `.gate5-auth`; give that same answer-ID set to Gate 2's
restricted queue sampler. Never put the manifest, cookies, keys or signed URLs
in shared files or logs. The verifier prints only `IT35_AUTHORITY_VERIFIED:true`
or `false` and exits nonzero on refusal.

The project check matches the generated config ID, live CLI status, loopback
API, both status keys, source SHA, lockfile hash, BUILD_ID, initial browser
chunk and clock-disabled build receipt. Cookie resolution uses only the cookie
header with disposable Auth `getUser()`, rejects token refresh, then reads the
respondent under that authenticated user's database policy. The second check
uses the same restricted session: the respondent and interview must be active,
the accepted offer unexpired, the first guide question must be the live
`start_gate1_session` next question, and the latest recording, retention and
transcription grants must hold. The proposed voice answer UUID must be unused
in the visible session. Gate 3's validator additionally requires 200 distinct
Auth identities and exact fixture respondent matches.

The voice answer row does **not** exist before confirmation: the client supplies
its ID to `confirm_gate1_voice_answer` after the signed upload. Thus
`ownsCurrentAnswer` means a current writable session/question for an unused
proposed answer ID, not ownership of a previously persisted answer row. The
server upload and confirm routes recheck current authorization and UUID
collision. Gate 3 should review this interpretation before an IT-3.5 run.

No 200-person Auth/Storage/queue runtime has been executed by this preflight.
Gate 2's sampler, a fresh 200-person seed, k6 availability, exact teardown and
the full 60-second post-upload queue window remain separate acceptance gates.
