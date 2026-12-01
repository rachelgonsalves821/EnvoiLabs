import type { LLMProvider, LLMRequest, LLMResponse } from "./index.js";
import { analystTextDigest } from "./analyst-draft.js";
import { observeAiCalls, type AiCallReceipt,
  type AiLateCostReconciliation } from "./ai-call-observability.js";

export interface ApprovedAnalystPromptTuple {
  readonly provider: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly promptDigest: string;
}

/** Content-free row keyed by attemptId. Never attach source, prompt or output. */
export interface AnalystAttemptRow extends AiCallReceipt,
  ApprovedAnalystPromptTuple {
  readonly requestId: string;
}

export interface AnalystAttemptLedgerPort {
  /** Persist an ID-only pending dispatch before any provider call. */
  reserveAttempt(input: { readonly requestId: string;
    readonly attemptId: string; readonly purpose: "ai_analysis" } &
    ApprovedAnalystPromptTuple): Promise<boolean>;
  /** Close a saved reservation if the run aborts before provider dispatch. */
  closeWithoutDispatch(input: { readonly requestId: string;
    readonly attemptId: string }): Promise<boolean>;
  /** Gate 2 must insert idempotently and reject changed bytes for the same ID. */
  writeAttempt(row: AnalystAttemptRow): Promise<boolean>;
  /** Replace the same attempt's unknown billed usage, never insert a call. */
  reconcileLate(value: AiLateCostReconciliation): Promise<boolean>;
}

export interface AnalystAttemptLedger {
  readonly provider: LLMProvider;
  /** Await all writes known at call time; repeat after late provider settlement. */
  flush(): Promise<boolean>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;
const bounded = (value: string) => value.trim().length > 0 && value.length <= 120;

/** Per-call ledger bridge for the 40 maps plus one reduce. Request/system text
 * is used only to check the pinned digest and is never passed to the sink. */
export function createAnalystAttemptLedger(provider: LLMProvider,
  port: AnalystAttemptLedgerPort, input: {
    readonly requestId: string;
    readonly prompts: readonly ApprovedAnalystPromptTuple[];
    readonly nextAttemptId: (ordinal: number) => string;
    readonly perCallTimeoutMs: number;
  }): AnalystAttemptLedger | null {
  if (!uuid.test(input.requestId) || !Number.isSafeInteger(input.perCallTimeoutMs)
    || input.perCallTimeoutMs < 1 || input.perCallTimeoutMs > 300_000
    || input.prompts.length !== 2 || input.prompts.some((tuple) =>
      !bounded(tuple.provider) || !bounded(tuple.model)
      || !bounded(tuple.promptVersion) || !digest.test(tuple.promptDigest))
    || input.prompts[0]!.provider !== input.prompts[1]!.provider
    || input.prompts[0]!.model !== input.prompts[1]!.model
    || input.prompts[0]!.promptVersion === input.prompts[1]!.promptVersion)
    return null;
  let ordinal = 0;
  const attempts = new Set<string>();
  const pending = new Map<string, Promise<boolean>>();
  let failed = false;
  const queued = (attemptId: string, task: () => Promise<boolean>) => {
    const prior = pending.get(attemptId) ?? Promise.resolve(true);
    const next = prior.then(async (okay) => {
      if (!okay) return false;
      try { return await task() === true; } catch { return false; }
    });
    pending.set(attemptId, next);
    void next.then((okay) => { if (!okay) failed = true; });
  };
  const flush = async () => !failed
    && (await Promise.all(pending.values())).every((okay) => okay) && !failed;
  return { flush, provider: { async generate(request: LLMRequest,
    signal?: AbortSignal): Promise<LLMResponse> {
    signal?.throwIfAborted();
    if (request.purpose !== "ai_analysis") throw new Error("Unapproved analyst purpose");
    const tuple = input.prompts.find((item) => item.promptVersion === request.promptVersion);
    if (!tuple || await analystTextDigest(request.system) !== tuple.promptDigest)
      throw new Error("Unapproved analyst prompt");
    const attemptId = input.nextAttemptId(++ordinal);
    if (!uuid.test(attemptId) || attempts.has(attemptId))
      throw new Error("Invalid analyst attempt identity");
    attempts.add(attemptId);
    try {
      if (await port.reserveAttempt({ requestId: input.requestId, attemptId,
        purpose: "ai_analysis", ...tuple }) !== true)
        throw new Error("Analyst attempt ledger unavailable");
    } catch { throw new Error("Analyst attempt ledger unavailable"); }
    if (signal?.aborted) {
      try {
        if (await port.closeWithoutDispatch({ requestId: input.requestId,
          attemptId }) !== true)
          failed = true;
      } catch { failed = true; }
      throw new Error("Analyst attempt cancelled before dispatch");
    }
    let dispatched = false;
    const observed = observeAiCalls({ generate: (value, activeSignal) => {
      dispatched = true;
      return provider.generate(value, activeSignal);
    } }, (receipt) => {
      if (!dispatched) {
        queued(attemptId, () => port.closeWithoutDispatch({
          requestId: input.requestId, attemptId }));
        return;
      }
      const row: AnalystAttemptRow = Object.freeze({ ...receipt,
        requestId: input.requestId, provider: tuple.provider, model: tuple.model,
        promptVersion: tuple.promptVersion, promptDigest: tuple.promptDigest });
      queued(attemptId, () => port.writeAttempt(row));
    }, { nextAttempt: () => ({ operationId: input.requestId, attemptId }),
      timeoutMs: input.perCallTimeoutMs,
      reconcileLate: (value) => queued(attemptId, () => port.reconcileLate(value)) });
    try { return await observed.generate(request, signal); }
    finally {
      if (!await flush()) throw new Error("Analyst attempt ledger unavailable");
    }
  } } };
}
