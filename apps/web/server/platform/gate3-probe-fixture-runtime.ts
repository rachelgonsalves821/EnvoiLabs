import { createSavedProbeDispatchRunner, type LLMProvider } from "@envoi-labs/ai";
import type { ProbeRpc } from "@envoi-labs/services/probe-turn";
import { sweepDueProbeRenders, sweepDueProbeTimeouts,
} from "@envoi-labs/services/probe-turn";
import { trustedClient } from "../auth/supabase";
import { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-config";
import { awaitGate3ProbeAfterProvider, awaitGate3ProbeBeforeDispatch,
  noteGate3ProbeWorkerOutcome,
} from "./gate3-probe-race-fixture";
import { dispatchGate3ProbeWake, qualifiedAnswerEvent, uploadReceiptEvent,
} from "./gate3-probe-wake";

export { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-config";

const diagnosticRpcNames = new Set([
  "read_gate3_probe_ready_answer", "begin_gate3_probe_turn_with_clock",
  "read_gate3_committed_probe", "read_gate3_ready_probe_turn",
  "commit_gate3_probe_decision",
]);

/** Local queue diagnostics expose only stage and result presence, never RPC
 * arguments, returned source, model input, IDs or error messages. */
export function createFictionalProbeDiagnosticRpc(call: ProbeRpc,
  report: (stage: string, result: "value" | "missing" | "error" | "threw",
    elapsedMs: number, timing?: { deadlineStartMs: number | null;
      deadlineEndMs: number | null; commitStatus?: "committed" | "stale" | "other";
      identityMatches?: boolean | null; clockMatches?: boolean | null;
      shapeValid?: boolean | null; capAvailable?: boolean | null }) => void): ProbeRpc {
  let deadlineAtMs: number | null = null;
  let readyIdentity: Record<string, unknown> | null = null;
  const remaining = () => deadlineAtMs === null ? null :
    Math.max(-10_000, Math.min(10_000, Math.trunc(deadlineAtMs - Date.now())));
  return async (name, args) => {
    const started = Date.now();
    const stage = diagnosticRpcNames.has(name) ? name : "other_rpc";
    const deadlineStartMs = name === "commit_gate3_probe_decision"
      ? remaining() : null;
    const decision = name === "commit_gate3_probe_decision" && args.supplied_decision &&
      typeof args.supplied_decision === "object" &&
      !Array.isArray(args.supplied_decision)
      ? args.supplied_decision as Record<string, unknown> : null;
    const shapeValid = decision ? decision.action === "probe"
      ? Object.keys(decision).length === 4 &&
        typeof decision.text === "string" && decision.text.trim().length > 0 &&
        decision.text.length <= 240 && decision.text.endsWith("?") &&
        typeof decision.uploadConfirmedAtMs === "number" &&
        Number.isFinite(decision.uploadConfirmedAtMs)
      : decision.action === "next" && Object.keys(decision).length === 3 &&
        ["no_probe", "error", "timeout", "superseded"].includes(
          String(decision.outcome)) : null;
    const identityMatches = readyIdentity && decision ?
      args.supplied_session_id === readyIdentity.sessionId &&
      args.supplied_question_id === readyIdentity.questionId &&
      args.supplied_answer_id === readyIdentity.answerId &&
      args.supplied_turn_id === readyIdentity.turnId &&
      args.supplied_source_version === readyIdentity.sourceVersion &&
      args.supplied_transcript_revision === readyIdentity.transcriptRevision &&
      decision.turnId === readyIdentity.turnId : null;
    const clockMatches = readyIdentity && decision && decision.action === "probe"
      ? decision.uploadConfirmedAtMs === readyIdentity.browserUploadConfirmedAtMs
      : null;
    const capAvailable = readyIdentity && typeof readyIdentity.probesUsed === "number"
      && typeof readyIdentity.maxProbes === "number"
      ? readyIdentity.probesUsed < readyIdentity.maxProbes : null;
    try {
      const result = await call(name, args);
      if (name === "read_gate3_ready_probe_turn" && result.data &&
        typeof result.data === "object" && !Array.isArray(result.data)) {
        const value = result.data as Record<string, unknown>;
        deadlineAtMs = typeof value.decisionDeadlineAtMs === "number" &&
          Number.isFinite(value.decisionDeadlineAtMs)
          ? value.decisionDeadlineAtMs : null;
        readyIdentity = {
          sessionId: value.sessionId, questionId: value.questionId,
          answerId: value.answerId, turnId: value.turnId,
          sourceVersion: value.sourceVersion,
          transcriptRevision: value.transcriptRevision,
          browserUploadConfirmedAtMs: value.browserUploadConfirmedAtMs,
          probesUsed: value.probesUsed, maxProbes: value.maxProbes,
        };
      }
      const commitStatus = name === "commit_gate3_probe_decision"
        && result.data && typeof result.data === "object" &&
        !Array.isArray(result.data)
        ? (result.data as Record<string, unknown>).status : null;
      report(stage, result.error ? "error" : result.data == null ? "missing" : "value",
        Date.now() - started,
        name === "commit_gate3_probe_decision" ? {
          deadlineStartMs, deadlineEndMs: remaining(),
          commitStatus: commitStatus === "committed" || commitStatus === "stale"
            ? commitStatus : "other",
          identityMatches, clockMatches, shapeValid, capAvailable,
        } : name === "read_gate3_ready_probe_turn" ? {
          deadlineStartMs: remaining(), deadlineEndMs: remaining(),
        } : undefined);
      return result;
    } catch {
      report(stage, "threw", Date.now() - started);
      throw new Error("fictional probe RPC unavailable");
    }
  };
}

export function fictionalProbeProvider(mode: "probe" | "no_probe" | "error" | "timeout"):
LLMProvider { return {
  async generate(_request, signal) {
    if (signal?.aborted) throw new Error("fictional probe cancelled");
    if (mode === "error") throw new Error("fictional provider error");
    if (mode === "timeout") return new Promise<never>(() => undefined);
    return { output: mode === "no_probe" ? { action: "next" } :
      { action: "probe", text: "What stood out most?" },
      model: "fictional-probe-replay", inputTokens: 0, outputTokens: 0,
      latencyMs: 0, costMicros: 0 };
  },
}; }

export async function runGate3ProbeFixtureEvent(event: { name: string; data: unknown },
  call?: ProbeRpc, provider?: LLMProvider) {
  if (!gate3ProbeFixtureConfig(process.env)) return "disabled" as const;
  const answerId = (event.name === qualifiedAnswerEvent || event.name === uploadReceiptEvent)
    && event.data && typeof event.data === "object" && !Array.isArray(event.data)
    && "answerId" in event.data && typeof event.data.answerId === "string"
    ? event.data.answerId : null;
  const service = call ? null : trustedClient();
  if (!call && !service) {
    if (answerId) noteGate3ProbeWorkerOutcome(answerId, "unavailable");
    return "unavailable" as const;
  }
  const rpc: ProbeRpc = call ?? (service!.rpc.bind(service) as unknown as ProbeRpc);
  const trace = process.env.ENVOI_GATE3_PROBE_TRACE === "1";
  const observedRpc = trace ? createFictionalProbeDiagnosticRpc(rpc,
    (stage, result, elapsedMs, timing) => console.info(
      `fictional-probe-rpc ${stage} ${result} ${elapsedMs}ms` +
      (timing ? ` deadline_start_ms=${timing.deadlineStartMs}` +
        ` deadline_end_ms=${timing.deadlineEndMs}` +
        (timing.commitStatus ? ` commit_status=${timing.commitStatus}` +
          ` identity_match=${timing.identityMatches}` +
          ` clock_match=${timing.clockMatches}` +
          ` shape_valid=${timing.shapeValid}` +
          ` cap_available=${timing.capAvailable}` : "") : ""))) : rpc;
  if (answerId) await awaitGate3ProbeBeforeDispatch(answerId);
  const mode = process.env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME as
    "probe" | "no_probe" | "error" | "timeout" | undefined;
  const selected = provider ?? fictionalProbeProvider(mode ?? "probe");
  const heldProvider: LLMProvider = answerId ? { async generate(request, signal) {
    if (trace) console.info("fictional-probe-provider start");
    const result = await selected.generate(request, signal);
    if (trace) console.info("fictional-probe-provider returned");
    await awaitGate3ProbeAfterProvider(answerId);
    return result;
  } } : selected;
  const runSaved = createSavedProbeDispatchRunner(heldProvider);
  try {
    let outcome = await dispatchGate3ProbeWake(event, { enabled: true, call: observedRpc,
      buildRequest: (_candidate, source) => ({ purpose: "ai_followup",
        promptVersion: "fictional-probe-replay-v1", system: source.questionText,
        messages: [{ role: "user", content: source.sourceText }] }),
      runSaved: async (candidate, port) => {
        const result = await runSaved(candidate, port);
        if (result.status !== "stale") return result;
        // The ready read may expire before the final commit. Resolve only the
        // exact current answer under the server's source/consent/deadline lock.
        // A still-open window or withdrawn source remains stale for retry.
        try {
          const terminal = await port.recordTimeout(candidate.answerId);
          return terminal.status === "committed"
            ? { status: "committed" as const } : result;
        } catch { return result; }
      },
    });
    if (outcome === "stale" && answerId) {
      // A late ID-only event has no model-ready candidate to supply an auth
      // identity. This service-only RPC derives the stored respondent and
      // applies the same locked currentness/deadline check as the due sweep.
      const { data, error } = await observedRpc(
        "record_gate3_probe_timeout_for_answer",
        { supplied_answer_id: answerId });
      if (error) outcome = "unavailable";
      else if (data && typeof data === "object" && !Array.isArray(data)) {
        const result = data as Record<string, unknown>;
        if (result.status === "committed") {
          const value = result.value;
          outcome = value && typeof value === "object" && !Array.isArray(value)
            && (value as Record<string, unknown>).answerId === answerId
            ? "committed" : "unavailable";
        } else if (result.status !== "stale" && result.status !== "not_due")
          outcome = "unavailable";
      } else outcome = "unavailable";
    }
    if (answerId) noteGate3ProbeWorkerOutcome(answerId, outcome);
    if (trace) console.info(`fictional-probe-worker ${outcome}`);
    return outcome;
  } catch (error) {
    if (answerId) noteGate3ProbeWorkerOutcome(answerId, "error");
    if (trace) console.info("fictional-probe-worker threw");
    throw error;
  }
}

/** A local-only backstop for captured opportunities whose immediate wake was
 * unavailable or whose committed probe never produced a browser paint. */
export async function runGate3ProbeFixtureTerminalSweep(call?: ProbeRpc) {
  if (!gate3ProbeFixtureConfig(process.env)) return "disabled" as const;
  const service = call ? null : trustedClient();
  if (!call && !service) return "unavailable" as const;
  const rpc: ProbeRpc = call ?? (service!.rpc.bind(service) as unknown as ProbeRpc);
  const timeouts = await sweepDueProbeTimeouts(rpc, 100);
  const renders = await sweepDueProbeRenders(rpc, 100);
  if (timeouts.unavailable || renders.unavailable) return "unavailable" as const;
  return { timeouts, renders };
}
