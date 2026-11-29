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
      deadlineEndMs: number | null; commitStatus?: "committed" | "stale" | "other" }) => void): ProbeRpc {
  let deadlineAtMs: number | null = null;
  const remaining = () => deadlineAtMs === null ? null :
    Math.max(-10_000, Math.min(10_000, Math.trunc(deadlineAtMs - Date.now())));
  return async (name, args) => {
    const started = Date.now();
    const stage = diagnosticRpcNames.has(name) ? name : "other_rpc";
    const deadlineStartMs = name === "commit_gate3_probe_decision"
      ? remaining() : null;
    try {
      const result = await call(name, args);
      if (name === "read_gate3_ready_probe_turn" && result.data &&
        typeof result.data === "object" && !Array.isArray(result.data)) {
        const value = result.data as Record<string, unknown>;
        deadlineAtMs = typeof value.decisionDeadlineAtMs === "number" &&
          Number.isFinite(value.decisionDeadlineAtMs)
          ? value.decisionDeadlineAtMs : null;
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
        (timing.commitStatus ? ` commit_status=${timing.commitStatus}` : "") : ""))) : rpc;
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
  try {
    const outcome = await dispatchGate3ProbeWake(event, { enabled: true, call: observedRpc,
      buildRequest: (_candidate, source) => ({ purpose: "ai_followup",
        promptVersion: "fictional-probe-replay-v1", system: source.questionText,
        messages: [{ role: "user", content: source.sourceText }] }),
      runSaved: createSavedProbeDispatchRunner(heldProvider),
    });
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
