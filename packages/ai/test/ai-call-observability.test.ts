import { describe, expect, it, vi } from "vitest";
import { observeAiCalls, type AiCallReceipt } from "../src/ai-call-observability.js";
import type { LLMRequest } from "../src/index.js";

const request: LLMRequest = { purpose: "ai_analysis", promptVersion: "secret-version",
  system: "Private Ada Example", messages: [{ role: "user", content: "private transcript" }] };
const response = { output: { rationale: "Private Ada Example" }, model: "private-model",
  inputTokens: 13, outputTokens: 7, latencyMs: 48, costMicros: 91 };

describe("AI call receipts", () => {
  it("records each successful provider call with a fixed numeric-only shape", async () => {
    const receipts: AiCallReceipt[] = [];
    const provider = observeAiCalls({ generate: vi.fn().mockResolvedValue(response) },
      (receipt) => receipts.push(receipt), { now: () => 100 });
    expect(await provider.generate(request)).toBe(response);
    expect(receipts).toEqual([{ purpose: "ai_analysis", outcome: "success", elapsedMs: 0,
      providerLatencyMs: 48, inputTokens: 13, outputTokens: 7, costMicros: 91 }]);
    expect(JSON.stringify(receipts)).not.toMatch(/Private Ada|transcript|secret-version|private-model|rationale/);
  });

  it("records failure without error text, and does not let a broken sink change the call", async () => {
    const receipts: AiCallReceipt[] = [];
    const failed = observeAiCalls({ generate: vi.fn().mockRejectedValue(new Error("Private Ada")) },
      (receipt) => receipts.push(receipt), { now: () => 12 });
    await expect(failed.generate({ ...request, purpose: "ai_followup" })).rejects.toThrow();
    expect(receipts).toEqual([{ purpose: "ai_followup", outcome: "error", elapsedMs: 0,
      providerLatencyMs: null, inputTokens: null, outputTokens: null, costMicros: null }]);
    expect(JSON.stringify(receipts)).not.toContain("Private Ada");
    const healthy = observeAiCalls({ generate: vi.fn().mockResolvedValue(response) },
      () => { throw new Error("sink failed"); });
    await expect(healthy.generate(request)).resolves.toBe(response);
  });

  it("records timeout once and discards late provider metadata", async () => {
    vi.useFakeTimers();
    try {
      const receipts: AiCallReceipt[] = [];
      let resolve!: (value: typeof response) => void;
      const pending = new Promise<typeof response>((done) => { resolve = done; });
      const provider = observeAiCalls({ generate: () => pending },
        (receipt) => receipts.push(receipt), { timeoutMs: 20, now: () => Date.now() });
      const call = provider.generate(request);
      const rejected = expect(call).rejects.toThrow("AI call timed out");
      await vi.advanceTimersByTimeAsync(20);
      await rejected;
      resolve(response);
      await Promise.resolve();
      expect(receipts).toEqual([{ purpose: "ai_analysis", outcome: "timeout", elapsedMs: 20,
        providerLatencyMs: null, inputTokens: null, outputTokens: null, costMicros: null }]);
    } finally { vi.useRealTimers(); }
  });

  it("bounds malformed or oversized metrics instead of storing them", async () => {
    const receipts: AiCallReceipt[] = [];
    const provider = observeAiCalls({ generate: vi.fn().mockResolvedValue({ ...response,
      costMicros: Number.MAX_SAFE_INTEGER, inputTokens: -1 }) },
    (receipt) => receipts.push(receipt), { now: () => 0 });
    await provider.generate({ ...request, purpose: "private answer" });
    expect(receipts[0]).toEqual({ purpose: "other", outcome: "invalid_metadata",
      elapsedMs: 0, providerLatencyMs: 48, inputTokens: null, outputTokens: 7,
      costMicros: null });
  });
});
