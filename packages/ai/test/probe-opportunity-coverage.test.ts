import { expect, it } from "vitest";
import { assessPersistedProbeCoverage, scorePersistedProbeSnapshot,
  type PersistedProbeOpportunity, type PersistedTimedProbeOpportunity } from
  "../src/probe-opportunity-coverage.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, values: Partial<PersistedProbeOpportunity>): PersistedProbeOpportunity => ({
  answerId: id(n), currentQualified: true, currentTurn: true,
  outcome: "no_probe", renderOutcome: null, ...values,
});

it("separates surviving terminal decisions from unresolved and withheld opportunities", () => {
  const items = [
    row(1, { outcome: "rendered", renderOutcome: "shown" }),
    row(2, { outcome: "timeout" }),
    row(3, { outcome: "timeout", renderOutcome: "timeout" }),
    row(4, { outcome: "pending_render" }),
    row(5, { outcome: "invalidated", currentTurn: false }),
    row(6, { outcome: "withheld", currentQualified: false }),
    row(7, { outcome: "pending", currentTurn: false }),
    row(8, { outcome: "superseded", currentTurn: false }),
    row(9, { outcome: "superseded", renderOutcome: "superseded" }),
    row(10, { outcome: "rendered_unmeasured", renderOutcome: "shown" }),
    row(11, { outcome: "error" }),
    row(12, { outcome: "error", renderOutcome: "error" }),
  ];
  expect(assessPersistedProbeCoverage({ recordedCount: items.length, items }))
    .toEqual({ survivingRecorded: 12, withheld: 1, invalidated: 1,
      pending: 1, pendingRender: 1, terminal: 8, unmeasuredRendered: 1,
      decisionErrors: 1, renderErrors: 1,
      decisionTimeouts: 1, renderTimeouts: 1,
      terminalCoverageComplete: false });
  expect(assessPersistedProbeCoverage({ recordedCount: 10,
    items: items.filter((item) => item.outcome !== "pending"
      && item.outcome !== "pending_render") }).terminalCoverageComplete).toBe(true);
  expect(assessPersistedProbeCoverage({ recordedCount: 0, items: [] })
    .terminalCoverageComplete).toBe(false);
});

it("fails closed on missing, duplicate or inconsistent persisted outcomes", () => {
  const rendered = row(1, { outcome: "rendered", renderOutcome: "shown" });
  expect(() => assessPersistedProbeCoverage({ recordedCount: 2, items: [rendered] }))
    .toThrow("Incomplete private probe snapshot");
  expect(() => assessPersistedProbeCoverage({ recordedCount: 2, items: [rendered, rendered] }))
    .toThrow("Invalid private probe outcome");
  for (const bad of [
    row(2, { outcome: "rendered", renderOutcome: null }),
    row(2, { outcome: "rendered_unmeasured", renderOutcome: null }),
    row(2, { outcome: "rendered_unmeasured", renderOutcome: "timeout" }),
    row(2, { outcome: "pending_render", renderOutcome: "timeout" }),
    row(2, { outcome: "timeout", renderOutcome: "shown" }),
    row(2, { outcome: "timeout", renderOutcome: "superseded" }),
    row(2, { outcome: "error", renderOutcome: "timeout" }),
    row(2, { outcome: "no_probe", renderOutcome: "error" }),
    row(2, { outcome: "superseded", renderOutcome: "superseded", currentTurn: false }),
    row(2, { outcome: "rendered", renderOutcome: "shown", currentTurn: false }),
    row(2, { outcome: "rendered_unmeasured", renderOutcome: "shown", currentTurn: false }),
    row(2, { outcome: "withheld", currentQualified: true }),
  ]) expect(() => assessPersistedProbeCoverage({ recordedCount: 1, items: [bad] }))
    .toThrow("Invalid private probe outcome");
});

const timed = (n: number, values: Partial<PersistedTimedProbeOpportunity> = {}):
  PersistedTimedProbeOpportunity => ({ ...row(n, {}), browserClockOriginId: null,
    browserUploadReceiptMs: null, browserUploadConfirmedMs: null,
    browserRenderedMs: null, browserMeasurementComparable: false, ...values });

it("counts same-origin measured and legacy clockless shown rows in one surviving denominator", () => {
  const items = [
    timed(1, { outcome: "rendered", renderOutcome: "shown", browserClockOriginId: id(100),
      browserUploadReceiptMs: 1000, browserUploadConfirmedMs: 1000,
      browserRenderedMs: 1400, browserMeasurementComparable: true }),
    timed(2, { outcome: "rendered", renderOutcome: "shown",
      browserUploadConfirmedMs: 2000, browserRenderedMs: 2300 }),
    timed(3),
    timed(4, { outcome: "error", renderOutcome: "error" }),
    timed(5, { outcome: "timeout", renderOutcome: "timeout" }),
    timed(6, { outcome: "superseded", currentTurn: false }),
  ];
  const score = scorePersistedProbeSnapshot({ recordedCount: items.length, items });
  expect(score.coverage).toMatchObject({ survivingRecorded: 6, terminal: 6,
    unmeasuredRendered: 1, renderErrors: 1, renderTimeouts: 1,
    terminalCoverageComplete: true });
  expect(score.outcomes).toMatchObject({ total: 6, rendered: 1,
    unmeasuredRendered: 1, renderedP95Ms: 400, noProbe: 1,
    errors: 1, timeouts: 1, superseded: 1,
    unmeasuredRenderedRate: 1 / 6, errorRate: 1 / 6 });
});

it("counts a same-origin render beyond six seconds as a measured latency miss", () => {
  const slow = timed(1, { outcome: "rendered", renderOutcome: "shown",
    browserClockOriginId: id(100), browserUploadReceiptMs: 1000,
    browserUploadConfirmedMs: 1000, browserRenderedMs: 7100,
    browserMeasurementComparable: true });
  const score = scorePersistedProbeSnapshot({ recordedCount: 2,
    items: [slow, timed(2, { outcome: "no_probe" })] });
  expect(score.outcomes).toMatchObject({ total: 2, rendered: 1,
    renderedP95Ms: 6100, noProbe: 1, noProbeRate: 0.5 });
  expect(() => scorePersistedProbeSnapshot({ recordedCount: 1,
    items: [{ ...slow, browserMeasurementComparable: false }] }))
    .toThrow("Invalid private probe timing");
});

it("keeps changed-origin denial and unresolved renders in the denominator without inventing latency", () => {
  const items = [
    timed(1, { outcome: "rendered", renderOutcome: "shown", browserClockOriginId: id(100),
      browserUploadReceiptMs: 1000, browserUploadConfirmedMs: 1000,
      browserRenderedMs: 1400, browserMeasurementComparable: true }),
    timed(2, { outcome: "rendered", renderOutcome: "shown",
      browserUploadConfirmedMs: 2000, browserRenderedMs: 2300 }),
    timed(3, { outcome: "pending_render", browserClockOriginId: id(101),
      browserUploadReceiptMs: 3000, browserUploadConfirmedMs: 3000 }),
    timed(4, { outcome: "pending", currentTurn: false }),
    timed(5, { outcome: "withheld", currentQualified: false }),
    timed(6, { outcome: "invalidated", currentTurn: false }),
    timed(7, { outcome: "error" }),
  ];
  const score = scorePersistedProbeSnapshot({ recordedCount: items.length, items });
  expect(score.coverage).toMatchObject({ survivingRecorded: 7, terminal: 3,
    pendingRender: 1, pending: 1, withheld: 1, invalidated: 1,
    terminalCoverageComplete: false });
  expect(score.outcomes).toMatchObject({ total: 7, rendered: 1,
    unmeasuredRendered: 1, renderedP95Ms: null, errors: 1,
    unmeasuredRenderedRate: 1 / 7, errorRate: 1 / 7 });
});

it("retains a same-slot superseded old turn alongside its replacement receipt", () => {
  const items = [
    timed(1, { outcome: "invalidated", currentQualified: true, currentTurn: true,
      browserClockOriginId: id(101), browserUploadReceiptMs: 1000,
      browserUploadConfirmedMs: 1000 }),
    timed(2, { outcome: "no_probe", currentQualified: true, currentTurn: true }),
  ];
  const score = scorePersistedProbeSnapshot({ recordedCount: 2, items });
  expect(score.coverage).toMatchObject({ survivingRecorded: 2, invalidated: 1,
    terminal: 1 });
  expect(score.outcomes).toMatchObject({ total: 2, noProbe: 1,
    noProbeRate: 0.5, renderedP95Ms: null });
  expect(scorePersistedProbeSnapshot({ recordedCount: 1, items: [timed(3, {
    outcome: "invalidated", currentQualified: true, currentTurn: false,
    renderOutcome: "shown", browserUploadConfirmedMs: 1000,
    browserRenderedMs: 1400 })] }).coverage.invalidated).toBe(1);
});

it("rejects inconsistent comparable flags and incomplete stored rows", () => {
  const shown = timed(1, { outcome: "rendered", renderOutcome: "shown",
    browserClockOriginId: id(100), browserUploadReceiptMs: 1000,
    browserUploadConfirmedMs: 1000, browserRenderedMs: 1400,
    browserMeasurementComparable: true });
  for (const bad of [
    { ...shown, browserClockOriginId: null },
    { ...shown, browserUploadConfirmedMs: 900 },
    { ...shown, browserRenderedMs: 999 },
    { ...shown, browserMeasurementComparable: false },
    { ...shown, outcome: "rendered_unmeasured" as const,
      browserMeasurementComparable: false },
    { ...shown, outcome: "rendered_unmeasured" as const,
      browserRenderedMs: 999, browserMeasurementComparable: false },
  ]) expect(() => scorePersistedProbeSnapshot({ recordedCount: 1, items: [bad] }))
    .toThrow("Invalid private probe timing");
  expect(() => scorePersistedProbeSnapshot({ recordedCount: 2, items: [shown] }))
    .toThrow("Incomplete private probe snapshot");
  const clocklessBackwards = timed(2, { outcome: "rendered", renderOutcome: "shown",
    browserUploadConfirmedMs: 1500, browserRenderedMs: 1499 });
  expect(() => scorePersistedProbeSnapshot({ recordedCount: 1,
    items: [clocklessBackwards] })).toThrow("Invalid private probe timing");
});
