import { describe, expect, it, vi } from "vitest";
import { analystTextDigest } from "../src/analyst-draft.js";
import { createAnalystAttemptLedger, type AnalystAttemptRow } from
  "../src/analyst-attempt-ledger.js";
import type { LLMRequest, LLMResponse } from "../src/index.js";

const id = (n: number) => `b9750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const secret = "Fictional Private Name and private transcript";
const system = `Private analyst instruction ${secret}`;
const request: LLMRequest = { purpose: "ai_analysis", promptVersion: "map-v1",
  system, messages: [{ role: "user", content: secret }] };
const response: LLMResponse = { output: { rationale: secret }, model: "offline-model-v1",
  inputTokens: 13, outputTokens: 7, latencyMs: 48, costMicros: 91 };

async function fixture(generate: (request: LLMRequest,
  signal?: AbortSignal) => Promise<LLMResponse>) {
  const rows = new Map<string, AnalystAttemptRow>();
  const billed = new Map<string, number | null>();
  const writeAttempt = vi.fn(async (row: AnalystAttemptRow) => {
    const prior = rows.get(row.attemptId);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) return false;
    rows.set(row.attemptId, row);
    billed.set(row.attemptId, row.costMicros);
    return true;
  });
  const reserveAttempt = vi.fn(async () => true);
  const closeWithoutDispatch = vi.fn(async () => true);
  const reconcileLate = vi.fn(async (value: { attemptId: string;
    costMicros: number | null }) => {
    if (!rows.has(value.attemptId)) return false;
    billed.set(value.attemptId, value.costMicros);
    return true;
  });
  const prompts = [{ provider: "offline-provider", model: "offline-model-v1",
    promptVersion: "map-v1", promptDigest: await analystTextDigest(system) },
  { provider: "offline-provider", model: "offline-model-v1",
    promptVersion: "reduce-v1", promptDigest: await analystTextDigest("Reduce only") }];
  const ledger = createAnalystAttemptLedger({ generate }, {
    reserveAttempt, closeWithoutDispatch, writeAttempt, reconcileLate }, { requestId: id(1), prompts,
    nextAttemptId: (ordinal) => id(ordinal + 1), perCallTimeoutMs: 20 })!;
  return { ledger, rows, billed, reserveAttempt, closeWithoutDispatch,
    writeAttempt, reconcileLate };
}

describe("content-free analyst attempt ledger", () => {
  it("records pinned provider/model/prompt and bounded numeric outcome only", async () => {
    const { ledger, rows } = await fixture(async () => response);
    expect(await ledger.provider.generate(request)).toBe(response);
    expect(await ledger.flush()).toBe(true);
    expect(rows.get(id(2))).toMatchObject({ requestId: id(1),
      operationId: id(1), attemptId: id(2), provider: "offline-provider",
      model: "offline-model-v1", promptVersion: "map-v1",
      outcome: "success", inputTokens: 13, outputTokens: 7, costMicros: 91 });
    expect(JSON.stringify([...rows.values()])).not.toMatch(
      /Fictional Private|private transcript|Private analyst instruction|rationale/);
  });

  it("persists timeout, then replaces late bill on the same attempt after retry", async () => {
    vi.useFakeTimers();
    try {
      let release!: (value: LLMResponse) => void;
      let calls = 0;
      let started!: () => void;
      const providerStarted = new Promise<void>((resolve) => { started = resolve; });
      const { ledger, rows, billed, writeAttempt, reconcileLate } = await fixture(
        async () => { calls++; started();
          return calls === 1
            ? await new Promise<LLMResponse>((resolve) => { release = resolve; })
            : { ...response, costMicros: 5 }; });
      const first = ledger.provider.generate(request);
      const rejected = expect(first).rejects.toThrow("AI call timed out");
      await providerStarted; // Prompt digest is async; start clock after dispatch.
      await vi.advanceTimersByTimeAsync(20);
      await rejected;
      expect(rows.get(id(2))).toMatchObject({ outcome: "timeout", costMicros: null });
      expect(await ledger.provider.generate(request)).toMatchObject({ costMicros: 5 });
      release(response);
      await Promise.resolve();
      expect(await ledger.flush()).toBe(true);
      expect(writeAttempt).toHaveBeenCalledTimes(2);
      expect(reconcileLate).toHaveBeenCalledTimes(1);
      expect(rows.size).toBe(2);
      expect([...billed.values()].reduce<number>((sum, value) => sum + (value ?? 0), 0))
        .toBe(96);
    } finally { vi.useRealTimers(); }
  });

  it("forwards the run abort through both wrappers and reconciles a late bill", async () => {
    let release!: (value: LLMResponse) => void;
    let started!: () => void;
    const providerStarted = new Promise<void>((resolve) => { started = resolve; });
    let seenSignal: AbortSignal | undefined;
    const { ledger, rows, billed, reconcileLate } = await fixture(
      async (_request, signal) => { seenSignal = signal; started();
        return await new Promise<LLMResponse>((resolve) => { release = resolve; }); });
    const controller = new AbortController();
    const call = ledger.provider.generate(request, controller.signal);
    const rejected = expect(call).rejects.toThrow("AI call timed out");
    await providerStarted;
    expect(seenSignal).toBe(controller.signal);
    controller.abort();
    await rejected;
    expect(seenSignal?.aborted).toBe(true);
    expect(rows.get(id(2))).toMatchObject({ outcome: "timeout", costMicros: null });
    release(response);
    await Promise.resolve();
    expect(await ledger.flush()).toBe(true);
    expect(reconcileLate).toHaveBeenCalledTimes(1);
    expect(billed.get(id(2))).toBe(91);
  });

  it("keeps a late bill on the same attempt after the first flush and surfaces a failed reconcile", async () => {
    let release!: (value: LLMResponse) => void;
    let started!: () => void;
    const providerStarted = new Promise<void>((resolve) => { started = resolve; });
    const { ledger, rows, reserveAttempt, writeAttempt,
      reconcileLate } = await fixture(async () => {
      started();
      return await new Promise<LLMResponse>((resolve) => { release = resolve; });
    });
    const controller = new AbortController();
    const call = ledger.provider.generate(request, controller.signal);
    const rejected = expect(call).rejects.toThrow("AI call timed out");
    await providerStarted;
    controller.abort();
    await rejected;
    expect(await ledger.flush()).toBe(true);
    expect(rows.get(id(2))).toMatchObject({ outcome: "timeout", costMicros: null });
    expect(reconcileLate).not.toHaveBeenCalled();
    reconcileLate.mockResolvedValueOnce(false);
    release(response);
    await vi.waitFor(() => expect(reconcileLate).toHaveBeenCalledTimes(1));
    expect(await ledger.flush()).toBe(false);
    expect(reserveAttempt).toHaveBeenCalledTimes(1);
    expect(writeAttempt).toHaveBeenCalledTimes(1);
    expect(reconcileLate).toHaveBeenCalledExactlyOnceWith({
      operationId: id(1), attemptId: id(2), providerLatencyMs: 48,
      inputTokens: 13, outputTokens: 7, costMicros: 91 });
    expect(rows.size).toBe(1);
  });

  it("denies unapproved prompt and duplicate attempt before provider dispatch", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, rows } = await fixture(generate);
    await expect(ledger.provider.generate({ ...request, system: "Other secret" }))
      .rejects.toThrow("Unapproved analyst prompt");
    expect(generate).not.toHaveBeenCalled();
    await ledger.provider.generate(request);
    const repeated = createAnalystAttemptLedger({ generate }, {
      reserveAttempt: async () => true,
      closeWithoutDispatch: async () => true,
      writeAttempt: async () => true, reconcileLate: async () => true,
    }, { requestId: id(1), prompts: [{ provider: "offline", model: "offline-model-v1",
      promptVersion: "map-v1", promptDigest: await analystTextDigest(system) },
    { provider: "offline", model: "offline-model-v1",
      promptVersion: "reduce-v1", promptDigest: await analystTextDigest("Reduce only") }],
      nextAttemptId: () => id(2), perCallTimeoutMs: 20 })!;
    await repeated.provider.generate(request);
    await expect(repeated.provider.generate(request)).rejects.toThrow(
      "Invalid analyst attempt identity");
    expect(generate).toHaveBeenCalledTimes(2);
    expect(rows.size).toBe(1);
  });

  it("does not dispatch or record an attempt for an already aborted run", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, rows, reserveAttempt } = await fixture(generate);
    const controller = new AbortController();
    controller.abort();
    await expect(ledger.provider.generate(request, controller.signal)).rejects.toThrow();
    expect(generate).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
    expect(reserveAttempt).not.toHaveBeenCalled();
  });

  it("closes a reserved attempt when cancellation wins before transport", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, rows, reserveAttempt, closeWithoutDispatch,
      writeAttempt } = await fixture(generate);
    const controller = new AbortController();
    reserveAttempt.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    await expect(ledger.provider.generate(request, controller.signal))
      .rejects.toThrow("Analyst attempt cancelled before dispatch");
    expect(closeWithoutDispatch).toHaveBeenCalledExactlyOnceWith({
      requestId: id(1), attemptId: id(2) });
    expect(generate).not.toHaveBeenCalled();
    expect(writeAttempt).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
    expect(await ledger.flush()).toBe(true);
  });

  it("records no dispatch when abort wins the scheduled provider microtask", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, reserveAttempt, closeWithoutDispatch,
      writeAttempt, reconcileLate } = await fixture(generate);
    const controller = new AbortController();
    reserveAttempt.mockImplementationOnce(async () => {
      // First microtask precedes the ledger's post-reserve continuation. Its
      // second microtask follows that check but precedes provider.generate.
      queueMicrotask(() => queueMicrotask(() => controller.abort()));
      return true;
    });
    await expect(ledger.provider.generate(request, controller.signal)).rejects.toThrow();
    expect(generate).not.toHaveBeenCalled();
    expect(closeWithoutDispatch).toHaveBeenCalledExactlyOnceWith({
      requestId: id(1), attemptId: id(2) });
    expect(writeAttempt).not.toHaveBeenCalled();
    expect(reconcileLate).not.toHaveBeenCalled();
    expect(await ledger.flush()).toBe(true);
  });

  it("fails the ledger when a cancelled reservation cannot be closed", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, reserveAttempt, closeWithoutDispatch } = await fixture(generate);
    const controller = new AbortController();
    reserveAttempt.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    closeWithoutDispatch.mockResolvedValueOnce(false);
    await expect(ledger.provider.generate(request, controller.signal)).rejects.toThrow();
    expect(await ledger.flush()).toBe(false);
    expect(generate).not.toHaveBeenCalled();
  });

  it("fails closed when the restricted write fails", async () => {
    const generate = vi.fn(async () => response);
    const prompts = [{ provider: "offline", model: "offline-model-v1",
      promptVersion: "map-v1", promptDigest: await analystTextDigest(system) },
    { provider: "offline", model: "offline-model-v1",
      promptVersion: "reduce-v1", promptDigest: await analystTextDigest("Reduce only") }];
    const ledger = createAnalystAttemptLedger({ generate }, {
      reserveAttempt: async () => true,
      closeWithoutDispatch: async () => true,
      writeAttempt: async () => false, reconcileLate: async () => true,
    }, { requestId: id(1), prompts, nextAttemptId: () => id(2),
      perCallTimeoutMs: 20 })!;
    await expect(ledger.provider.generate(request)).rejects.toThrow(
      "Analyst attempt ledger unavailable");
    expect(await ledger.flush()).toBe(false);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("does not call a provider when the pending-attempt reservation fails", async () => {
    const generate = vi.fn(async () => response);
    const { ledger, reserveAttempt, rows } = await fixture(generate);
    reserveAttempt.mockResolvedValueOnce(false);
    await expect(ledger.provider.generate(request)).rejects.toThrow(
      "Analyst attempt ledger unavailable");
    expect(generate).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });
});
