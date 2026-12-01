import { expect, it } from "vitest";
import { assessProbeTimingAcceptance, type ProbeBrowserRun } from
  "../src/probe-timing-acceptance.js";
import type { PersistedTimedProbeOpportunity } from "../src/probe-opportunity-coverage.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(999);
const runs: ProbeBrowserRun[] = Array.from({ length: 40 }, (_, n) => ({
  answerId: id(n + 1), modality: n < 20 ? "voice" : "typed",
  device: n % 2 ? "android-chrome" : "ios-safari", evidence: "physical-device",
}));
const row = (n: number): PersistedTimedProbeOpportunity => ({
  answerId: id(n), currentQualified: true, currentTurn: true,
  outcome: "rendered", renderOutcome: "shown", browserClockOriginId: id(100 + n),
  browserUploadReceiptMs: 1000, browserUploadConfirmedMs: 1000,
  browserRenderedMs: 1500, browserMeasurementComparable: true,
});
const items = Array.from({ length: 40 }, (_, n) => row(n + 1));
const score = (rows: readonly PersistedTimedProbeOpportunity[], manifest = runs) =>
  assessProbeTimingAcceptance({ studyId, recordedCount: rows.length, items: rows },
    manifest, studyId);

it("joins all forty voice/typed opportunities and includes a valid slow paint in p95", () => {
  const rows = items.map((item, n) => n === 39 ? { ...item, browserRenderedMs: 7100 } : item);
  const result = score(rows);
  expect(result.overall.outcomes).toMatchObject({ total: 40, rendered: 40,
    renderedP95Ms: 500 });
  expect(result.voice.outcomes.total).toBe(20);
  expect(result.typed.outcomes.total).toBe(20);
  expect(result.byDevice["ios-safari"].outcomes.total).toBe(20);
  expect(result.byDevice["android-chrome"].outcomes.total).toBe(20);
  expect(result.physicalDeviceEvidence).toBe(true);
  expect(result.latencyEvidenceSufficient).toBe(true);
  expect(result.underSixSecondP95).toBe(true);
  const threeSlow = rows.map((item, n) => n === 37 || n === 38 ? { ...item,
    browserRenderedMs: 7100 } : item);
  expect(score(threeSlow).underSixSecondP95).toBe(false);
  const hiddenSlow = items.map((item, n) => n >= 37 ? { ...item,
    outcome: "rendered_unmeasured" as const, browserRenderedMs: 7100,
    browserMeasurementComparable: false } : item);
  expect(() => score(hiddenSlow)).toThrow("Invalid private probe timing");
});

it("retains no-probe, error, timeout and clockless shown in the forty-run denominator", () => {
  const rows = items.map((item, n): PersistedTimedProbeOpportunity => {
    if (n === 0) return { ...item, outcome: "no_probe", renderOutcome: null,
      browserRenderedMs: null, browserMeasurementComparable: false };
    if (n === 1) return { ...item, outcome: "error", renderOutcome: "error",
      browserRenderedMs: null, browserMeasurementComparable: false };
    if (n === 2) return { ...item, outcome: "timeout", renderOutcome: "timeout",
      browserRenderedMs: null, browserMeasurementComparable: false };
    if (n === 3) return { ...item, browserClockOriginId: null,
      browserUploadReceiptMs: null, browserMeasurementComparable: false };
    return item;
  });
  const result = score(rows);
  expect(result.overall.outcomes).toMatchObject({ total: 40, rendered: 36,
    unmeasuredRendered: 1, noProbe: 1, errors: 1, timeouts: 1,
    renderTimeouts: 1, renderedP95Ms: 500 });
  expect(result.overall.coverage.terminal).toBe(40);
  expect(result.underSixSecondP95).toBe(true);
});

it("withholds p95 acceptance on unresolved, withheld and invalidated opportunities", () => {
  for (const replacement of [
    { outcome: "pending_render", renderOutcome: null, browserRenderedMs: null,
      browserMeasurementComparable: false },
    { outcome: "withheld", currentQualified: false, renderOutcome: null,
      browserRenderedMs: null, browserMeasurementComparable: false },
    { outcome: "invalidated", currentTurn: false, renderOutcome: null,
      browserRenderedMs: null, browserMeasurementComparable: false },
  ] as const) {
    const result = score(items.map((item, n) => n === 0 ? { ...item, ...replacement } : item));
    expect(result.overall.outcomes.total).toBe(40);
    expect(result.underSixSecondP95).toBeNull();
  }
  const noVoiceRender = items.map((item, n): PersistedTimedProbeOpportunity => n < 20
    ? { ...item, outcome: "no_probe", renderOutcome: null,
      browserRenderedMs: null, browserMeasurementComparable: false } : item);
  expect(score(noVoiceRender).underSixSecondP95).toBeNull();
  const tooFewMeasured = items.map((item, n): PersistedTimedProbeOpportunity => n < 21
    ? { ...item, outcome: "no_probe", renderOutcome: null,
      browserRenderedMs: null, browserMeasurementComparable: false } : item);
  expect(score(tooFewMeasured)).toMatchObject({ latencyEvidenceSufficient: false,
    underSixSecondP95: null, overall: { outcomes: { total: 40, rendered: 19,
      noProbe: 21, renderedP95Ms: 500 } } });
});

it("rejects selected successes, wrong study, duplicate manifest and false comparable clocks", () => {
  expect(() => score(items.slice(0, 39))).toThrow("Incomplete probe timing cohort");
  expect(() => assessProbeTimingAcceptance({ studyId: id(998), recordedCount: 40,
    items }, runs, studyId)).toThrow("Incomplete probe timing cohort");
  expect(() => score(items, [...runs.slice(0, 39), runs[0]!]))
    .toThrow("Invalid probe timing manifest");
  expect(() => score(items.map((item, n) => n === 0 ? { ...item,
    browserMeasurementComparable: false } : item))).toThrow("Invalid private probe timing");
  expect(score(items, runs.map((run) => ({ ...run, evidence: "emulated-browser" })))
    .physicalDeviceEvidence).toBe(false);
});
