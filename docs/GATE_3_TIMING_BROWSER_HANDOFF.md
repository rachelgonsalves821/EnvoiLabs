# Gate 3 fictional browser timing handoff

Gate 5 owns the browser fixture and Gate 2 owns the private persisted snapshot. This
contract does not authorize a provider call or establish a physical-device result.

1. Predeclare one fictional study and 40 distinct saved core-answer IDs. Assign 20
   to voice and 20 to typed, preferably ten of each on iOS Safari and Android
   Chrome. Record `answerId`, `modality`, `device`, and truthful `evidence`
   (`emulated-browser` or `physical-device`) in `ProbeBrowserRun[]` before seeing
   outcomes. Use a fresh isolated study/stack for a mutating replay.
2. For each answer, capture the same browser page-clock origin UUID and monotonic
   upload-confirmation receipt ms that Gate 2 persists; after the probe is
   actually shown, persist browser-rendered ms from that same page clock. Record
   a terminal no-probe, decision/render error, timeout or superseded state when
   no probe is shown. Do not replace clockless shown rows with invented times.
3. Read `read_gate3_probe_opportunity_snapshot(studyId)` through the restricted
   service after the run. Pass its complete `studyId`, `recordedCount`, and
   `items` plus the predeclared manifest to `assessProbeTimingAcceptance`.
   It rejects missing, extra or duplicate answer IDs and mixed study identity.
   Return the private coverage and outcome counts for overall, modality and
   device, with no answer text, prompt, transcript or private rationale in logs.
4. Check all 40 opportunities are terminal and current. `overall.total`,
   `voice.total`, and `typed.total` must be 40, 20, and 20. Error, timeout,
   no-probe, superseded and clockless shown outcomes stay in those totals.
   `renderedP95Ms` uses only valid same-clock upload-to-shown pairs, including
   legitimate renders slower than six seconds. A render before its upload
   confirmation is invalid even when the page clock is missing. If a run is
   pending, withheld or invalidated, or fewer than 20 comparable renders
   exist overall, 10 per modality or 10 per device, `underSixSecondP95` is
   null. This is a conservative fixture evidence floor for Gate 5 to review,
   not an approved product success rate. A sufficiently measured set passes the latency
   target only when p95 is strictly below 6000 ms. Report the measured-render
   count and clockless-render count beside p95; never imply p95 covers all 40.

The manifest's device/evidence labels are assertions from the browser runner,
not independent attestation. A physical-device acceptance claim needs recorded
device/browser/build provenance and an independently reviewed run receipt. The
private snapshot covers surviving stored opportunities only; deleted receipts
need a separate historical accounting source. This fixture does not replace
Gate 2's pending production event registration or a live timing run.

Migration 196 changes same-slot classification: after answer B replaces A on
the same core question, A can have `outcome=invalidated` while its original
source and turn still say `currentQualified=true`, `currentTurn=true`. Keep A
and B as separate captured opportunities in the denominator. A's invalidated
row cannot contribute a new measured paint; B can contribute only after its
own current receipt and same-page-clock render. A previously shown probe may
also retain an old `renderOutcome=shown` with `currentTurn=false` after source
invalidation; count the historical row but do not replay it as current.
