import { summarizeProbeOutcomes, type ProbeMetrics, type ProbeOutcome } from "./probe-metrics.js";

/** Structural subset of Gate 2's private, whole-study opportunity snapshot. */
export interface PersistedProbeOpportunity {
  readonly answerId: string;
  readonly currentQualified: boolean;
  readonly currentTurn: boolean;
  readonly outcome: "rendered" | "rendered_unmeasured" | "no_probe" | "error" | "timeout" |
    "superseded" | "pending_render" | "pending" | "withheld" | "invalidated";
  readonly renderOutcome: "shown" | "error" | "timeout" | "superseded" | null;
}

export interface PersistedProbeSnapshot {
  readonly recordedCount: number;
  readonly items: readonly PersistedProbeOpportunity[];
}

/** Additional private timing fields from Gate 2's captured-clock snapshot. */
export interface PersistedTimedProbeOpportunity extends PersistedProbeOpportunity {
  readonly browserClockOriginId: string | null;
  readonly browserUploadReceiptMs: number | null;
  readonly browserUploadConfirmedMs: number | null;
  readonly browserRenderedMs: number | null;
  readonly browserMeasurementComparable: boolean;
}

export interface PersistedTimedProbeSnapshot extends PersistedProbeSnapshot {
  readonly items: readonly PersistedTimedProbeOpportunity[];
}

export interface PersistedProbeScore {
  readonly coverage: ProbeTerminalCoverage;
  /** Rates use every surviving captured opportunity, including unresolved rows. */
  readonly outcomes: ProbeMetrics;
}

export interface ProbeTerminalCoverage {
  /** Surviving receipts only; deletion can remove older opportunities. */
  readonly survivingRecorded: number;
  readonly withheld: number;
  readonly invalidated: number;
  readonly pending: number;
  readonly pendingRender: number;
  readonly terminal: number;
  readonly unmeasuredRendered: number;
  readonly decisionErrors: number;
  readonly renderErrors: number;
  readonly decisionTimeouts: number;
  readonly renderTimeouts: number;
  /** Does not establish a historical denominator, latency or model quality. */
  readonly terminalCoverageComplete: boolean;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const terminalOutcomes = new Set(["rendered", "rendered_unmeasured", "no_probe", "error", "timeout", "superseded"]);

/** Audit stored outcomes without treating an unresolved probe as a timeout. */
export function assessPersistedProbeCoverage(snapshot: PersistedProbeSnapshot): ProbeTerminalCoverage {
  if (!snapshot || !Number.isSafeInteger(snapshot.recordedCount)
    || snapshot.recordedCount < 0 || snapshot.recordedCount > 5000
    || !Array.isArray(snapshot.items) || snapshot.items.length !== snapshot.recordedCount)
    throw new Error("Incomplete private probe snapshot");
  const seen = new Set<string>();
  const counts = { survivingRecorded: snapshot.recordedCount, withheld: 0,
    invalidated: 0, pending: 0, pendingRender: 0, terminal: 0, unmeasuredRendered: 0,
    decisionErrors: 0, renderErrors: 0, decisionTimeouts: 0, renderTimeouts: 0 };
  for (const item of snapshot.items) {
    if (!item || !uuid.test(item.answerId) || seen.has(item.answerId.toLowerCase())
      || typeof item.currentQualified !== "boolean" || typeof item.currentTurn !== "boolean"
      || ![...terminalOutcomes, "pending", "pending_render", "withheld", "invalidated"]
        .includes(item.outcome)
      || ![null, "shown", "error", "timeout", "superseded"].includes(item.renderOutcome)
      || (!item.currentQualified && item.outcome !== "withheld")
      || (item.outcome === "withheld" && item.currentQualified)
      // A later answer in the same guide slot can invalidate an otherwise
      // current source/turn. Keep that historical opportunity in the total.
      || (item.outcome === "invalidated" && !item.currentQualified)
      || (item.renderOutcome !== null && item.currentQualified && !item.currentTurn
        && item.outcome !== "invalidated")
      || (["rendered", "rendered_unmeasured", "no_probe", "error", "timeout", "pending_render"]
        .includes(item.outcome) && !item.currentTurn)
      || (["rendered", "rendered_unmeasured"].includes(item.outcome)
        && item.renderOutcome !== "shown")
      || (item.renderOutcome === "shown" && item.outcome !== "rendered"
        && item.outcome !== "rendered_unmeasured"
        && item.outcome !== "withheld" && item.outcome !== "invalidated")
      || (item.renderOutcome === "timeout" && item.outcome !== "timeout"
        && item.outcome !== "withheld" && item.outcome !== "invalidated")
      || (item.renderOutcome === "error" && item.outcome !== "error"
        && item.outcome !== "withheld" && item.outcome !== "invalidated")
      || (item.renderOutcome === "superseded" && item.outcome !== "superseded"
        && item.outcome !== "withheld" && item.outcome !== "invalidated")
      || (item.outcome === "pending_render" && item.renderOutcome !== null))
      throw new Error("Invalid private probe outcome");
    seen.add(item.answerId.toLowerCase());
    if (item.outcome === "withheld") counts.withheld++;
    else if (item.outcome === "invalidated") counts.invalidated++;
    else if (item.outcome === "pending") counts.pending++;
    else if (item.outcome === "pending_render") counts.pendingRender++;
    else {
      counts.terminal++;
      if (item.outcome === "rendered_unmeasured") counts.unmeasuredRendered++;
      if (item.outcome === "error") {
        if (item.renderOutcome === "error") counts.renderErrors++;
        else counts.decisionErrors++;
      }
      if (item.outcome === "timeout") {
        if (item.renderOutcome === "timeout") counts.renderTimeouts++;
        else counts.decisionTimeouts++;
      }
    }
  }
  return { ...counts, terminalCoverageComplete: counts.terminal > 0
    && counts.pending === 0 && counts.pendingRender === 0 };
}

const finiteClock = (value: number | null): boolean => value === null
  || (typeof value === "number" && Number.isFinite(value) && value >= 0);

/** Turn Gate 2's complete private snapshot into outcome rates and comparable p95. */
export function scorePersistedProbeSnapshot(snapshot: PersistedTimedProbeSnapshot): PersistedProbeScore {
  assessPersistedProbeCoverage(snapshot);
  const normalized = snapshot.items.map((item) => {
    if (typeof item.browserMeasurementComparable !== "boolean"
      || !finiteClock(item.browserUploadReceiptMs)
      || !finiteClock(item.browserUploadConfirmedMs)
      || !finiteClock(item.browserRenderedMs)
      || (item.browserClockOriginId === null) !== (item.browserUploadReceiptMs === null)
      || (item.browserClockOriginId !== null && !uuid.test(item.browserClockOriginId))
      // Six seconds is the target, not a limit on valid measurements. Slow
      // same-origin renders must remain in p95 rather than become unmeasured.
      || (item.browserMeasurementComparable && (item.outcome !== "rendered"
        || item.renderOutcome !== "shown" || item.browserClockOriginId === null
        || item.browserUploadReceiptMs === null
        || item.browserUploadConfirmedMs !== item.browserUploadReceiptMs
        || item.browserRenderedMs === null
        || item.browserRenderedMs < item.browserUploadReceiptMs))
      || (item.outcome === "rendered" && (item.browserUploadConfirmedMs === null
        || item.browserRenderedMs === null
        || item.browserRenderedMs < item.browserUploadConfirmedMs
        || (!item.browserMeasurementComparable && item.browserClockOriginId !== null
          && item.browserUploadReceiptMs === item.browserUploadConfirmedMs
          && item.browserRenderedMs >= item.browserUploadReceiptMs)))
      || (item.outcome === "rendered_unmeasured"
        && item.browserUploadConfirmedMs !== null && item.browserRenderedMs !== null
        && (item.browserRenderedMs < item.browserUploadConfirmedMs
          || (item.browserClockOriginId !== null
            && item.browserUploadReceiptMs === item.browserUploadConfirmedMs))))
      throw new Error("Invalid private probe timing");
    return item.outcome === "rendered" && !item.browserMeasurementComparable
      ? { ...item, outcome: "rendered_unmeasured" as const } : item;
  });
  const coverage = assessPersistedProbeCoverage({ recordedCount: snapshot.recordedCount,
    items: normalized });
  const terminal: ProbeOutcome[] = normalized.flatMap((item): ProbeOutcome[] => {
    if (item.outcome === "rendered") return [{ outcome: "rendered",
      uploadConfirmedAtMs: item.browserUploadReceiptMs!, renderedAtMs: item.browserRenderedMs! }];
    if (item.outcome === "rendered_unmeasured") return [{ outcome: "rendered_unmeasured",
      reason: "clock_unverified" }];
    if (item.outcome === "timeout") return [{ outcome: "timeout",
      stage: item.renderOutcome === "timeout" ? "render" : "decision" }];
    if (item.outcome === "no_probe" || item.outcome === "error"
      || item.outcome === "superseded") return [{ outcome: item.outcome }];
    return [];
  });
  if (terminal.length !== coverage.terminal) throw new Error("Incomplete private probe outcomes");
  const metrics = summarizeProbeOutcomes(terminal);
  const denominator = coverage.survivingRecorded;
  const rate = (count: number) => denominator === 0 ? 0 : count / denominator;
  return { coverage, outcomes: { ...metrics, total: denominator,
    renderedP95Ms: coverage.terminalCoverageComplete ? metrics.renderedP95Ms : null,
    noProbeRate: rate(metrics.noProbe), unmeasuredRenderedRate: rate(metrics.unmeasuredRendered),
    errorRate: rate(metrics.errors), timeoutRate: rate(metrics.timeouts),
    supersededRate: rate(metrics.superseded) } };
}
