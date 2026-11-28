import type { LLMProvider, LLMRequest, LLMResponse } from "./index.js";

/** No IDs, model output, prompt, transcript, rationale or error text enter this receipt. */
export interface AiCallReceipt {
  /** Opaque, caller-minted UUIDs; no respondent, study or prompt text. */
  readonly operationId: string;
  readonly attemptId: string;
  readonly purpose: "ai_analysis" | "ai_followup" | "ai_screening" | "researcher_scoping" | "other";
  readonly outcome: "success" | "invalid_metadata" | "error" | "timeout";
  readonly elapsedMs: number;
  readonly providerLatencyMs: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costMicros: number | null;
}

/** Reconcile a late billed result against the same attempt, never add a second call. */
export interface AiLateCostReconciliation {
  readonly operationId: string;
  readonly attemptId: string;
  readonly providerLatencyMs: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costMicros: number | null;
}

export interface AiCallObserverOptions {
  /** One stable operation and a fresh attempt UUID for every provider dispatch. */
  readonly nextAttempt: (ordinal: number) => { readonly operationId: string;
    readonly attemptId: string };
  readonly timeoutMs?: number;
  readonly now?: () => number;
  /** Restricted idempotent replacement of the timed-out attempt's unknown cost. */
  readonly reconcileLate?: (value: AiLateCostReconciliation) => void;
}

const MAX_METRIC = 1_000_000_000_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const metric = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    && value <= MAX_METRIC ? value : null;
const purpose = (value: string): AiCallReceipt["purpose"] =>
  value === "ai_analysis" || value === "ai_followup" || value === "ai_screening"
    || value === "researcher_scoping" ? value : "other";

/** Wrap a provider at the authorized dispatch boundary. Mint one attempt UUID
 * per actual dispatch and persist receipts idempotently by that UUID. A late
 * reconciliation replaces unknown cost on the same attempt, never adds a call.
 * The restricted sink must durably retry errors; this wrapper cannot do so. */
export function observeAiCalls(provider: LLMProvider, record: (receipt: AiCallReceipt) => void,
  options: AiCallObserverOptions): LLMProvider {
  let ordinal = 0;
  const usedAttempts = new Set<string>();
  return { async generate(request: LLMRequest, signal?: AbortSignal): Promise<LLMResponse> {
    signal?.throwIfAborted();
    const identity = options.nextAttempt(++ordinal);
    if (!identity || !uuid.test(identity.operationId) || !uuid.test(identity.attemptId)
      || usedAttempts.has(identity.attemptId)) throw new Error("Invalid AI call identity");
    usedAttempts.add(identity.attemptId);
    const now = options.now ?? (() => performance.now());
    const started = now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let removeAbort: (() => void) | undefined;
    let outcome: AiCallReceipt["outcome"] = "error";
    let response: LLMResponse | undefined;
    let timeoutWon = false;
    let receiptSent = false;
    let bufferedLate: LLMResponse | undefined;
    const late = (value: LLMResponse) => {
      const reconciliation: AiLateCostReconciliation = Object.freeze({
        operationId: identity.operationId, attemptId: identity.attemptId,
        providerLatencyMs: metric(value.latencyMs), inputTokens: metric(value.inputTokens),
        outputTokens: metric(value.outputTokens), costMicros: metric(value.costMicros) });
      try { options.reconcileLate?.(reconciliation); } catch { /* Do not change the turn. */ }
    };
    const bounded = Number.isSafeInteger(options.timeoutMs) && Number(options.timeoutMs) > 0;
    try {
      const providerCall = Promise.resolve().then(() => {
        signal?.throwIfAborted();
        return provider.generate(request, signal);
      });
      void providerCall.then((value) => {
        if (timeoutWon) {
          if (receiptSent) late(value);
          else bufferedLate = value;
        }
      }, () => undefined);
      const races: Promise<LLMResponse>[] = [providerCall];
      if (bounded) races.push(new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { timeoutWon = true; outcome = "timeout";
          reject(new Error("AI call timed out")); }, options.timeoutMs);
      }));
      if (signal) races.push(new Promise<never>((_resolve, reject) => {
        const onAbort = () => { timeoutWon = true; outcome = "timeout";
          reject(new Error("AI call timed out")); };
        signal.addEventListener("abort", onAbort, { once: true });
        removeAbort = () => signal.removeEventListener("abort", onAbort);
        if (signal.aborted) onAbort();
      }));
      response = await Promise.race(races);
      outcome = [response.latencyMs, response.inputTokens, response.outputTokens,
        response.costMicros].every((value) => metric(value) !== null)
        ? "success" : "invalid_metadata";
      return response;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      removeAbort?.();
      const elapsedMs = metric(Math.max(0, Math.round(now() - started))) ?? MAX_METRIC;
      const receipt: AiCallReceipt = Object.freeze({ operationId: identity.operationId,
        attemptId: identity.attemptId, purpose: purpose(request.purpose), outcome,
        elapsedMs, providerLatencyMs: metric(response?.latencyMs),
        inputTokens: metric(response?.inputTokens), outputTokens: metric(response?.outputTokens),
        costMicros: metric(response?.costMicros) });
      try { record(receipt); } catch { /* Observability cannot expose or change decisions. */ }
      receiptSent = true;
      if (bufferedLate) late(bufferedLate);
    }
  } };
}
