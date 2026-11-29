import { createSavedProbeDispatchRunner, type LLMProvider } from "@envoi-labs/ai";
import type { ProbeRpc } from "@envoi-labs/services/probe-turn";
import { sweepDueProbeRenders, sweepDueProbeTimeouts,
} from "@envoi-labs/services/probe-turn";
import { trustedClient } from "../auth/supabase";
import { dispatchGate3ProbeWake } from "./gate3-probe-wake";

/** The first causal wake can run only on a disposable local stack. This is not
 * an authorization path for an external model or a hosted preview. */
export function gate3ProbeFixtureConfig(env: NodeJS.ProcessEnv) {
  if (env.ENVOI_GATE3_PROBE_DISPATCH_ENABLED !== "true"
    || env.ENVOI_GATE3_PROBE_FIXTURE_REPLAY !== "1"
    || env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
    || !["development", "production"].includes(env.NODE_ENV ?? "") || env.VERCEL_ENV
    || env.INNGEST_DEV !== "1" || !env.SUPABASE_SERVICE_ROLE_KEY?.trim())
    return null;
  try {
    const url = new URL(env.SUPABASE_URL ?? "");
    const app = new URL(env.ENVOI_APP_ORIGIN ?? "");
    const queue = env.INNGEST_BASE_URL ? new URL(env.INNGEST_BASE_URL) : null;
    if (url.protocol !== "http:"
      || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      || app.protocol !== "http:"
      || !["127.0.0.1", "localhost", "[::1]"].includes(app.hostname)
      || (queue && (queue.protocol !== "http:"
        || !["127.0.0.1", "localhost", "[::1]"].includes(queue.hostname)))) return null;
  } catch { return null; }
  return { client: { isDev: true } } as const;
}

const fixtureProvider: LLMProvider = {
  async generate(_request, signal) {
    if (signal?.aborted) throw new Error("fictional probe cancelled");
    return { output: { action: "probe", text: "What stood out most?" },
      model: "fictional-probe-replay", inputTokens: 0, outputTokens: 0,
      latencyMs: 0, costMicros: 0 };
  },
};

export async function runGate3ProbeFixtureEvent(event: { name: string; data: unknown },
  call?: ProbeRpc, provider: LLMProvider = fixtureProvider) {
  if (!gate3ProbeFixtureConfig(process.env)) return "disabled" as const;
  const service = call ? null : trustedClient();
  if (!call && !service) return "unavailable" as const;
  const rpc: ProbeRpc = call ?? (service!.rpc.bind(service) as unknown as ProbeRpc);
  return dispatchGate3ProbeWake(event, { enabled: true, call: rpc,
    buildRequest: (_candidate, source) => ({ purpose: "ai_followup",
      promptVersion: "fictional-probe-replay-v1", system: source.questionText,
      messages: [{ role: "user", content: source.sourceText }] }),
    runSaved: createSavedProbeDispatchRunner(provider),
  });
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
