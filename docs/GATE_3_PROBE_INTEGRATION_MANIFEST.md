# Gate 3 probe integration manifest

This is an AI-owned, local integration recipe for coordinator baseline `091c9d4`.
It does not enable a provider, register a worker, or accept Gate 3.

## Source overlay order

Direct cherry-picks of `d1ca074` fail because the coordinator baseline has no
`probe-integration.ts` or saved-dispatch test. Add the **current whole files**
from Gate 3 `d1ca074` in this order, without copying Gate 3's `index.ts`:

| Order | AI-owned file | Introduced by | Git blob at `d1ca074` |
| --- | --- | --- | --- |
| 1 | `packages/ai/src/probe-metrics.ts` | `0564937` | `917ac7e6b03612cfa4a8e5aba4b8554a7be7d833` |
| 2 | `packages/ai/src/probe-runtime.ts` | `a368627` | `11906a3ab61ce72343ca7b665586eb412048a669` |
| 3 | `packages/ai/src/probe-state.ts` | `0916b85` | `102b68a07ee27c479efcbb0af5e6a2ce8b28328d` |
| 4 | `packages/ai/src/probe-integration.ts` | `78fd094`; saved-answer wrapper `25eb6c2`; runner `d1ca074` | `65353a68038364053ed72331eb4b2d4ec8f27295` |

Add only these four exports to the **coordinator's** `packages/ai/src/index.ts`:
`probe-metrics.js`, `probe-runtime.js`, `probe-state.js`,
`probe-integration.js`. Preserve its Gate 1 `Transcriber` and analyst exports.
Then add the current Gate 3 tests `probe-metrics.test.ts`,
`probe-runtime.test.ts`, `probe-state.test.ts`, `probe-integration.test.ts`,
and `probe-saved-dispatch.test.ts`. This file overlay includes all intervening
AI fixes since the introduction commits; replaying only `78fd094`, `25eb6c2`
and `d1ca074` would omit them. `probe-opportunity-coverage.ts` and its test are
the next timing-acceptance overlay, not a dependency of saved-answer dispatch.

The coordinator baseline already has Gate 2's
`packages/services/src/probe-turn.ts` (`dispatchReadyProbeAnswer` and
`createProbeDecisionPort`), `apps/web/server/platform/gate3-probe-wake.ts`
(`dispatchGate3ProbeWake`) and
`apps/web/inngest/platform/gate3-probe-wake.ts`
(`gate3ProbeWakeFunction`). Gate 2 owns registration and the service-only
RPC/request builder. Give its `runSaved(candidate, port)` slot the Gate 3
`createSavedProbeDispatchRunner(injectedProvider, serverNow, 4000)` callback.
Derive respondent identity from the selector and the request from the checked
current redacted source. Do not pass source text through the event payload.
Keep registration default-off until the current `ai_followup` grant, approved
provider policy, same-question SQL race fix and disposable tests are in place.

## Local assembly evidence

In a temporary folder **inside Gate 3's checkout**, the coordinator `091c9d4`
AI `src` files were copied and overlaid with the four current Gate 3 probe
files and additive exports above. Five fake-provider test files passed **58/58**
under Vitest 5.0.3. Source-only TypeScript checking passed. A diagnostic
typecheck that also included legacy test files reported fixture typing errors
in `probe-integration.test.ts` and `probe-metrics.test.ts`; regular AI
`tsconfig.json` includes `src` only. The temporary assembly was removed after
verification. This proves the source imports and pure behavior on that
assembled file set, not a registered event, database turn or browser p95.

## Gate 2 turn and event handoff

The targeted ready selector excludes a newer answer in the same
session/question/probe slot, but `gate3_probe_current_for_answer` (migration
090) and `gate3_probe_current` (migration 179, with the clock override in 187)
exclude only later guide-question positions. Gate 2 must enforce the same-slot
newer `(created_at,id)` answer exclusion in both current predicates under the
session lock. Test old A selected, B replacing A on the same question, then
A's late upload receipt: A's targeted read, begin, ready read and commit must
all deny; B remains eligible. Also test an A turn inserted before B and a
two-session interleaving. The Gate 3 fake-port case proves no provider call
only **when the database reports A stale**.

The four-second model budget leaves room for transcript and browser render,
but only the persisted same-page-clock, upload-confirmation-to-browser-shown
series can establish the less-than-six-second p95. Keep timeout/error/no-probe
and clockless opportunities in the outcome denominator even when no measured
paint exists.
If a shown row retains the same page-clock origin and complete ordered upload
and render timestamps, it is a measured render even when it exceeds six
seconds. The Gate 3 scorer now rejects a snapshot that labels such a row
`rendered_unmeasured`; otherwise slow paints could disappear from p95 while
the 40-opportunity count still looked complete. This is a synthetic snapshot
guard, not physical iOS/Android latency evidence.

Migration 196 now binds targeted read, begin, ready read and commit to the
latest core answer in the same session/question slot, and Gate 2's #279
database run covers the two-connection race. The AI saved-answer wrapper's
fictional A-then-B replay confirms that A cannot call the provider when B is
seen before dispatch, and a provider result for A cannot commit after B
replaces it; B can dispatch from its own saved answer. This is an offline
port replay, not a repeat of Gate 2's database proof.

**Remaining Gate 2 event/provider binding:** Register
`gate3ProbeWakeFunction` with the actual server Inngest functions only from a
default-off combined Gate 1/3 caller. Emit the qualified-answer event after
the exact redacted source qualification and the upload-receipt event after the
immutable page-clock receipt commits; keep their stable delivery IDs distinct.
Invoke `dispatchGate3ProbeWake` with a service-only RPC,
`createSavedProbeDispatchRunner(injectedProvider, serverNow, 4000)` as
`runSaved`, and a `buildRequest` formed solely from the locked qualified
`sourceText` and current guide `questionText`. The event supplies only
`answerId`. Bind `enabled`, provider/model and prompt version to the current
`ai_followup` purpose grant and approved provider policy, not an environment
switch alone; deny a stale grant, source version, same-slot answer or deadline
before any model call. Keep a six-second decision/render budget and record
outcomes on the persisted opportunity row. The separate external provider
approval and browser latency run remain closed.

## Separate public reviewer contract

The AAL2 review receipt in migration 193 attests a *source set*. It does not
approve any later model claim. Before public theme or hypothesis publication,
Gate 2 needs an immutable, current, independently authorized reviewer decision
for each proposed public theme and brief hypothesis: actor/tenant/AAL2,
approve/edit/drop action, decision and proposal IDs, exact study/paid quote,
source-set/consent/source-review receipt, brief/guide/price versions,
binding/draft/screened digests, chosen claim and current claim-redaction
receipt, supporting and contradicting exact quote UUID/version/Unicode
span/text, full approved-respondent support membership, count/denominator,
and hypothesis evidence links plus score. The publisher must re-check these
under its final lock after re-redaction, withdrawal or review replacement.
Gate 3's `reviewed-analysis-decision.ts` is only an offline preflight; it
cannot authenticate the reviewer or judge semantic support. Keep the public
`hypotheses=[]` guard until that database contract and reader/UI are tested.

## Private erasure contract

Migration 194 stores `frozen_snapshot` (redacted transcript text),
`draft_json` (model prose and private rationale) and `screened_json` (quote
text) in `pii.gate3_private_analysis_proposals`, with an immutable
UPDATE/DELETE trigger. Its output-receipt row stores content-derived digests.
Migration 193 also retains the full candidate JSON in an immutable reviewer
receipt. Gate 2 needs a restricted, tested erasure transaction keyed to a
durable confirmed source-deletion request. It should revoke report/CSV reads,
lock affected proposal/review/receipt rows, scrub or cryptographically erase
content-bearing JSON and content-derived digests under a one-time exception,
and append a tombstone containing only random row IDs, timestamp and deletion
receipt ID. Ordinary UPDATE/DELETE must remain denied. Old proposal/attestation
replay after erasure must deny without rehydrating text. Test source deletion,
repeat erasure, stale direct RPC/replay, and absence of fictional private
sentinels from remaining rows and logs. This is a proposed retention contract,
not an erasure implementation or permission to delete records now.
