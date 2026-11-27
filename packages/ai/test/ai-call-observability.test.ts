import { describe, expect, it, vi } from "vitest";
import { observeAiCalls, type AiCallReceipt } from "../src/ai-call-observability.js";
import type { LLMRequest } from "../src/index.js";

const request: LLMRequest = { purpose: "ai_analysis", promptVersion: "secret-version",
  system: "Private Ada Example", messages: [{ role: "user", content: "private transcript" }] };
const response = { output: { rationale: "Private Ada Example" }, model: "private-model",
  inputTokens: 13, outputTokens: 7, latencyMs: 48, costMicros: 91 };
const id = (n: number) => `d7200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const operationId = id(1);
const nextAttempt = (ordinal: number) => ({ operationId, attemptId: id(ordinal + 1) });

describe("AI call receipts", () => {
  it("records each successful provider call with a fixed numeric-only shape", async () => {
    const receipts: AiCallReceipt[] = [];
    const provider = observeAiCalls({ generate: vi.fn().mockResolvedValue(response) },
      (receipt) => receipts.push(receipt), { nextAttempt, now: () => 100 });
    expect(await provider.generate(request)).toBe(response);
    expect(receipts).toEqual([{ operationId, attemptId: id(2),
      purpose: "ai_analysis", outcome: "success", elapsedMs: 0,
      providerLatencyMs: 48, inputTokens: 13, outputTokens: 7, costMicros: 91 }]);
    expect(JSON.stringify(receipts)).not.toMatch(/Private Ada|transcript|secret-version|private-model|rationale/);
  });

  it("records failure without error text, and does not let a broken sink change the call", async () => {
    const receipts: AiCallReceipt[] = [];
    const failed = observeAiCalls({ generate: vi.fn().mockRejectedValue(new Error("Private Ada")) },
      (receipt) => receipts.push(receipt), { nextAttempt, now: () => 12 });
    await expect(failed.generate({ ...request, purpose: "ai_followup" })).rejects.toThrow();
    expect(receipts).toEqual([{ operationId, attemptId: id(2),
      purpose: "ai_followup", outcome: "error", elapsedMs: 0,
      providerLatencyMs: null, inputTokens: null, outputTokens: null, costMicros: null }]);
    expect(JSON.stringify(receipts)).not.toContain("Private Ada");
    const healthy = observeAiCalls({ generate: vi.fn().mockResolvedValue(response) },
      () => { throw new Error("sink failed"); }, { nextAttempt });
    await expect(healthy.generate(request)).resolves.toBe(response);
  });

  it("records timeout once and discards late provider metadata", async () => {
    vi.useFakeTimers();
    try {
      const receipts: AiCallReceipt[] = [];
      let resolve!: (value: typeof response) => void;
      const pending = new Promise<typeof response>((done) => { resolve = done; });
      const provider = observeAiCalls({ generate: () => pending },
        (receipt) => receipts.push(receipt),
        { nextAttempt, timeoutMs: 20, now: () => Date.now() });
      const call = provider.generate(request);
      const rejected = expect(call).rejects.toThrow("AI call timed out");
      await vi.advanceTimersByTimeAsync(20);
      await rejected;
      resolve(response);
      await Promise.resolve();
      expect(receipts).toEqual([{ operationId, attemptId: id(2),
        purpose: "ai_analysis", outcome: "timeout", elapsedMs: 20,
        providerLatencyMs: null, inputTokens: null, outputTokens: null, costMicros: null }]);
    } finally { vi.useRealTimers(); }
  });

  it("bounds malformed or oversized metrics instead of storing them", async () => {
    const receipts: AiCallReceipt[] = [];
    const provider = observeAiCalls({ generate: vi.fn().mockResolvedValue({ ...response,
      costMicros: Number.MAX_SAFE_INTEGER, inputTokens: -1 }) },
    (receipt) => receipts.push(receipt), { nextAttempt, now: () => 0 });
    await provider.generate({ ...request, purpose: "private answer" });
    expect(receipts[0]).toEqual({ operationId, attemptId: id(2),
      purpose: "other", outcome: "invalid_metadata",
      elapsedMs: 0, providerLatencyMs: 48, inputTokens: null, outputTokens: 7,
      costMicros: null });
  });

  it("rejects missing or reused opaque attempt identity before provider dispatch", async () => {
    const generate = vi.fn().mockResolvedValue(response);
    const invalid = observeAiCalls({ generate }, () => undefined,
      { nextAttempt: () => ({ operationId, attemptId: "respondent name" }) });
    await expect(invalid.generate(request)).rejects.toThrow("Invalid AI call identity");
    expect(generate).not.toHaveBeenCalled();
    const repeated = observeAiCalls({ generate }, () => undefined,
      { nextAttempt: () => ({ operationId, attemptId: id(2) }) });
    await repeated.generate(request);
    await expect(repeated.generate(request)).rejects.toThrow("Invalid AI call identity");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("reconciles a late billed timeout once by attempt identity after a retry", async () => {
    vi.useFakeTimers();
    try {
      const receipts: AiCallReceipt[] = [];
      const finalCost = new Map<string, number | null>();
      let release!: (value: typeof response) => void;
      let calls = 0;
      const provider = observeAiCalls({ generate: () => {
        calls++;
        return calls === 1 ? new Promise<typeof response>((resolve) => { release = resolve; })
          : Promise.resolve({ ...response, costMicros: 5 });
      } }, (receipt) => { receipts.push(receipt);
        finalCost.set(receipt.attemptId, receipt.costMicros); },
      { nextAttempt, timeoutMs: 20, now: () => Date.now(),
        reconcileLate: (value) => finalCost.set(value.attemptId, value.costMicros) });
      const first = provider.generate(request);
      const rejected = expect(first).rejects.toThrow("AI call timed out");
      await vi.advanceTimersByTimeAsync(20);
      await rejected;
      expect(await provider.generate(request)).toMatchObject({ costMicros: 5 });
      release(response);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(receipts).toHaveLength(2);
      expect(receipts.map((item) => [item.attemptId, item.outcome, item.costMicros]))
        .toEqual([[id(2), "timeout", null], [id(3), "success", 5]]);
      expect([...finalCost.values()].reduce<number>((sum, cost) => sum + (cost ?? 0), 0))
        .toBe(96);
      expect(JSON.stringify(receipts)).not.toMatch(/Private Ada|transcript|rationale/);
    } finally { vi.useRealTimers(); }
  });
});
