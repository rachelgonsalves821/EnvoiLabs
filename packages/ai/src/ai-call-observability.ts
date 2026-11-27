import type { LLMProvider, LLMRequest, LLMResponse } from "./index.js";

/** No IDs, model output, prompt, transcript, rationale or error text enter this receipt. */
export interface AiCallReceipt {
  readonly purpose: "ai_analysis" | "ai_followup" | "ai_screening" | "researcher_scoping" | "other";
  readonly outcome: "success" | "invalid_metadata" | "error" | "timeout";
  readonly elapsedMs: number;
  readonly providerLatencyMs: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costMicros: number | null;
}

const MAX_METRIC = 1_000_000_000_000;
const metric = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    && value <= MAX_METRIC ? value : null;
const purpose = (value: string): AiCallReceipt["purpose"] =>
  value === "ai_analysis" || value === "ai_followup" || value === "ai_screening"
    || value === "researcher_scoping" ? value : "other";

/** Wrap a provider at the authorized dispatch boundary. The sink must persist
 * these whitelisted receipts in a restricted store; sink errors cannot alter a turn. */
export function observeAiCalls(provider: LLMProvider, record: (receipt: AiCallReceipt) => void,
  options: { readonly timeoutMs?: number; readonly now?: () => number } = {}): LLMProvider {
  return { async generate(request: LLMRequest): Promise<LLMResponse> {
    const now = options.now ?? (() => performance.now());
    const started = now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outcome: AiCallReceipt["outcome"] = "error";
    let response: LLMResponse | undefined;
    const bounded = Number.isSafeInteger(options.timeoutMs) && Number(options.timeoutMs) > 0;
    try {
      response = await (bounded ? Promise.race([
        provider.generate(request),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => { outcome = "timeout"; reject(new Error("AI call timed out")); },
            options.timeoutMs);
        }),
      ]) : provider.generate(request));
      outcome = [response.latencyMs, response.inputTokens, response.outputTokens,
        response.costMicros].every((value) => metric(value) !== null)
        ? "success" : "invalid_metadata";
      return response;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      const elapsedMs = metric(Math.max(0, Math.round(now() - started))) ?? MAX_METRIC;
      const receipt: AiCallReceipt = Object.freeze({ purpose: purpose(request.purpose), outcome,
        elapsedMs, providerLatencyMs: metric(response?.latencyMs),
        inputTokens: metric(response?.inputTokens), outputTokens: metric(response?.outputTokens),
        costMicros: metric(response?.costMicros) });
      try { record(receipt); } catch { /* Observability cannot expose or change decisions. */ }
    }
  } };
}
