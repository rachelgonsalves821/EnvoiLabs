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
  if (answerId) await awaitGate3ProbeBeforeDispatch(answerId);
  const mode = process.env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME as
    "probe" | "no_probe" | "error" | "timeout" | undefined;
  const selected = provider ?? fictionalProbeProvider(mode ?? "probe");
  const heldProvider: LLMProvider = answerId ? { async generate(request, signal) {
    const result = await selected.generate(request, signal);
    await awaitGate3ProbeAfterProvider(answerId);
    return result;
  } } : selected;
  try {
    const outcome = await dispatchGate3ProbeWake(event, { enabled: true, call: rpc,
      buildRequest: (_candidate, source) => ({ purpose: "ai_followup",
        promptVersion: "fictional-probe-replay-v1", system: source.questionText,
        messages: [{ role: "user", content: source.sourceText }] }),
      runSaved: createSavedProbeDispatchRunner(heldProvider),
    });
    if (answerId) noteGate3ProbeWorkerOutcome(answerId, outcome);
    return outcome;
  } catch (error) {
    if (answerId) noteGate3ProbeWorkerOutcome(answerId, "error");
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
