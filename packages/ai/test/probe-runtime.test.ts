import { describe, expect, it, vi } from "vitest";
import type { LLMProvider, LLMResponse } from "../src/index.js";
import { decideProbe, presentProbeIfCurrent, recordProbeAfterPaint, recordProbeRender,
  type ProbeAttempt } from "../src/probe-runtime.js";
import { summarizeProbeOutcomes } from "../src/probe-metrics.js";
import { observeAiCalls } from "../src/ai-call-observability.js";

const response = (output: unknown): LLMResponse => ({ output, model: "fictional-fixture",
  inputTokens: 0, outputTokens: 0, latencyMs: 0, costMicros: 0 });
const provider = (generate: LLMProvider["generate"]): LLMProvider => ({ generate });
const attempt: ProbeAttempt = { turnId: "answer-1", uploadConfirmedAtMs: 100,
  request: { purpose: "ai_followup", promptVersion: "v1", system: "neutral probe",
    messages: [{ role: "user", content: "Fictional answer" }] } };
const authorize = async () => true;

describe("probe runtime", () => {
  it("emits a numeric follow-up receipt only after current authorization", async () => {
    const receipts: unknown[] = [];
    const observed = observeAiCalls(provider(async () => response({ action: "next" })),
      (receipt) => receipts.push(receipt), { nextAttempt: (ordinal) => ({
        operationId: "d7200000-0000-4000-8000-000000000800",
        attemptId: `d7200000-0000-4000-8000-${String(800 + ordinal).padStart(12, "0")}` }) });
    const runtime = { provider: observed, currentTurnId: () => "answer-1",
      authorize: vi.fn(async () => false), timeoutMs: 50 };
    await decideProbe(attempt, runtime);
    expect(receipts).toEqual([]);
    runtime.authorize.mockResolvedValue(true);
    expect(await decideProbe(attempt, runtime)).toMatchObject({ action: "next",
      outcome: "no_probe" });
    expect(receipts).toEqual([expect.objectContaining({ purpose: "ai_followup",
      outcome: "success", inputTokens: 0, outputTokens: 0, costMicros: 0 })]);
    expect(JSON.stringify(receipts)).not.toContain("Fictional answer");
  });
  it("does not dispatch with a wrong purpose or denied current grant", async () => {
    const generate = vi.fn(async () => response({ action: "probe", text: "What happened?" }));
    const runtime = { provider: provider(generate), currentTurnId: () => "answer-1",
      authorize: vi.fn(async () => true), timeoutMs: 50 };
    expect(await decideProbe({ ...attempt, request: { ...attempt.request,
      purpose: "probe" } }, runtime)).toMatchObject({ action: "next", outcome: "error" });
    expect(runtime.authorize).not.toHaveBeenCalled();
    expect(await decideProbe(attempt, { ...runtime, authorize: async () => false }))
      .toMatchObject({ action: "next", outcome: "error" });
    expect(await decideProbe(attempt, { ...runtime,
      authorize: async () => "false" as unknown as boolean }))
      .toMatchObject({ action: "next", outcome: "error" });
    expect(await decideProbe(attempt, { ...runtime, authorize: async () => {
      throw new Error("consent read failed");
    } })).toMatchObject({ action: "next", outcome: "error" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("bounds a stalled authorization and ignores its late approval", async () => {
    let release: (allowed: boolean) => void = () => undefined;
    const authorization = new Promise<boolean>((resolve) => { release = resolve; });
    const generate = vi.fn(async () => response({ action: "probe", text: "What happened?" }));
    const pending = decideProbe(attempt, { provider: provider(generate),
      currentTurnId: () => "answer-1", authorize: () => authorization, timeoutMs: 1 });
    expect(await pending).toEqual({ action: "next", turnId: "answer-1", outcome: "timeout" });
    release(true);
    await Promise.resolve();
    expect(generate).not.toHaveBeenCalled();
  });

  it("labels a turn changed during denied authorization as superseded", async () => {
    let active = "answer-1";
    const generate = vi.fn(async () => response({ action: "probe", text: "What happened?" }));
    expect(await decideProbe(attempt, { provider: provider(generate),
      currentTurnId: () => active,
      authorize: async () => { active = "answer-2"; return false; },
      timeoutMs: 20 })).toEqual({ action: "next", turnId: "answer-1",
        outcome: "superseded" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("shares one deadline between authorization and model inference", async () => {
    vi.useFakeTimers();
    try {
      const generate = vi.fn(() => new Promise<LLMResponse>(() => undefined));
      const pending = decideProbe(attempt, { provider: provider(generate),
        currentTurnId: () => "answer-1",
        authorize: () => new Promise((resolve) => setTimeout(() => resolve(true), 5)),
        timeoutMs: 10 });
      await vi.advanceTimersByTimeAsync(5);
      expect(generate).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5);
      expect(await pending).toEqual({ action: "next", turnId: "answer-1", outcome: "timeout" });
    } finally { vi.useRealTimers(); }
  });

  it("aborts an in-flight fictional provider at the shared decision deadline", async () => {
    vi.useFakeTimers();
    try {
      let observedSignal: AbortSignal | undefined;
      const receipts: unknown[] = [];
      const generate = vi.fn((_request: ProbeAttempt["request"], signal?: AbortSignal) => {
        observedSignal = signal;
        return new Promise<LLMResponse>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("cancelled")),
            { once: true });
        });
      });
      const observed = observeAiCalls(provider(generate), (receipt) => receipts.push(receipt),
        { nextAttempt: () => ({ operationId: "d7200000-0000-4000-8000-000000000810",
          attemptId: "d7200000-0000-4000-8000-000000000811" }) });
      const pending = decideProbe(attempt, { provider: observed,
        currentTurnId: () => "answer-1", authorize, timeoutMs: 10 });
      await vi.advanceTimersByTimeAsync(0);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(observedSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toEqual({ action: "next", turnId: "answer-1",
        outcome: "timeout" });
      expect(observedSignal?.aborted).toBe(true);
      expect(receipts).toEqual([expect.objectContaining({ purpose: "ai_followup",
        outcome: "timeout", costMicros: null })]);
      expect(JSON.stringify(receipts)).not.toContain("Fictional answer");
    } finally { vi.useRealTimers(); }
  });

  it("renders a valid probe and measures confirmation through browser paint", async () => {
    const decision = await decideProbe(attempt, { provider: provider(async () => response({ action: "probe",
      text: "What happened next?" })), currentTurnId: () => "answer-1", authorize, timeoutMs: 50 });
    expect(decision).toMatchObject({ action: "probe", text: "What happened next?" });
    let frames = 0;
    const outcome = await recordProbeAfterPaint(decision, () => "answer-1", (callback) => {
      frames++; callback();
    }, () => 650);
    expect(frames).toBe(2);
    expect(outcome).toEqual({ outcome: "rendered", uploadConfirmedAtMs: 100, renderedAtMs: 650 });
  });

  it("measures a slow paint but never mounts after the eight-second advance window", async () => {
    const decision = { action: "probe" as const, turnId: attempt.turnId,
      text: "What changed?", uploadConfirmedAtMs: 100 };
    expect(await presentProbeIfCurrent(decision, () => attempt.turnId,
      vi.fn(), (callback) => callback(), () => 6200)).toEqual({ outcome: "rendered",
      uploadConfirmedAtMs: 100, renderedAtMs: 6200 });
    for (const renderedAtMs of [8100, 8101]) {
      const mount = vi.fn();
      const frame = vi.fn();
      expect(await presentProbeIfCurrent(decision, () => attempt.turnId,
        mount, frame, () => renderedAtMs)).toEqual({ outcome: "timeout", stage: "render" });
      expect(mount).not.toHaveBeenCalled();
      expect(frame).not.toHaveBeenCalled();
    }
  });

  it("times out an unpainted probe when browser frames stop", async () => {
    vi.useFakeTimers();
    try {
      const decision = { action: "probe" as const, turnId: "answer-1",
        text: "What happened?", uploadConfirmedAtMs: 100 };
      const pending = recordProbeAfterPaint(decision, () => "answer-1",
        () => undefined, () => 200, { timeoutMs: 1 });
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ outcome: "timeout", stage: "render" });
      expect(await recordProbeAfterPaint(decision, () => "answer-1",
        () => undefined, () => 8100)).toEqual({ outcome: "timeout", stage: "render" });
      expect(await recordProbeAfterPaint(decision, () => "answer-1",
        (frame) => frame(), (() => {
          let calls = 0;
          return () => ++calls === 1 ? 200 : 8101;
        })())).toEqual({ outcome: "timeout", stage: "render" });
    } finally { vi.useRealTimers(); }
  });

  it("classifies decision timeouts and contains browser-frame failures", async () => {
    const decision = { action: "probe" as const, turnId: "answer-1",
      text: "What happened?", uploadConfirmedAtMs: 100 };
    expect(recordProbeRender({ action: "next", turnId: "answer-1", outcome: "timeout" },
      "answer-1", 200)).toEqual({ outcome: "timeout", stage: "decision" });
    expect(await recordProbeAfterPaint(decision, () => "answer-1", () => {
      throw Error("frame unavailable");
    }, () => 200)).toEqual({ outcome: "error" });
    let frames = 0;
    expect(await recordProbeAfterPaint(decision, () => "answer-1", (callback) => {
      if (++frames === 2) throw Error("second frame unavailable");
      callback();
    }, () => 200)).toEqual({ outcome: "error" });
  });

  it("advances without a probe on intentional next, provider error, timeout or invalid output", async () => {
    const currentTurnId = () => "answer-1";
    const next = await decideProbe(attempt, { provider: provider(async () => response({ action: "next" })),
      currentTurnId, authorize, timeoutMs: 50 });
    const error = await decideProbe(attempt, { provider: provider(async () => { throw Error("offline"); }),
      currentTurnId, authorize, timeoutMs: 50 });
    const timeout = await decideProbe(attempt, { provider: provider(() => new Promise(() => undefined)),
      currentTurnId, authorize, timeoutMs: 1 });
    const invalid = await decideProbe(attempt, { provider: provider(async () => response({ action: "probe",
      text: "Tell me more" })), currentTurnId, authorize, timeoutMs: 50 });
    const leading = await decideProbe(attempt, { provider: provider(async () => response({ action: "probe",
      text: "Don't you think checkout was bad?" })), currentTurnId, authorize, timeoutMs: 50 });
    expect([next, error, timeout, invalid, leading]).toEqual([
      { action: "next", turnId: "answer-1", outcome: "no_probe" },
      { action: "next", turnId: "answer-1", outcome: "error" },
      { action: "next", turnId: "answer-1", outcome: "timeout" },
      { action: "next", turnId: "answer-1", outcome: "error" },
      { action: "next", turnId: "answer-1", outcome: "error" },
    ]);
    expect(summarizeProbeOutcomes([next, error, timeout, invalid, leading].map((item) =>
      recordProbeRender(item, currentTurnId(), 0)))).toMatchObject({
      total: 5, rendered: 0, noProbe: 1, errors: 3, timeouts: 1, renderedP95Ms: null,
    });
  });

  it("discards a provider result that arrives after the next question", async () => {
    let active = "answer-1";
    let resolve: (value: LLMResponse) => void = () => undefined;
    const pending = decideProbe(attempt, { provider: provider(() => new Promise((done) => { resolve = done; })),
      currentTurnId: () => active, authorize, timeoutMs: 100 });
    active = "answer-2";
    resolve(response({ action: "probe", text: "What happened?" }));
    expect(await pending).toEqual({ action: "next", turnId: "answer-1", outcome: "superseded" });
  });

  it("discards a valid decision if the question changes before browser paint", async () => {
    let active = "answer-1";
    const decision = await decideProbe(attempt, { provider: provider(async () => response({ action: "probe",
      text: "How did that feel?" })), currentTurnId: () => active, authorize, timeoutMs: 50 });
    active = "answer-2";
    expect(recordProbeRender(decision, active, 400)).toEqual({ outcome: "superseded" });
    expect(await recordProbeAfterPaint(decision, () => active, (callback) => callback(), () => 400))
      .toEqual({ outcome: "superseded" });
    let mounts = 0;
    expect(await presentProbeIfCurrent(decision, () => active, () => { mounts++; },
      (callback) => callback(), () => 400)).toEqual({ outcome: "superseded" });
    expect(mounts).toBe(0);
  });

  it("mounts only for the current turn and records a failed mount as an error", async () => {
    const decision = await decideProbe(attempt, { provider: provider(async () => response({ action: "probe",
      text: "What happened next?" })), currentTurnId: () => "answer-1", authorize, timeoutMs: 50 });
    const mounted: string[] = [];
    expect(await presentProbeIfCurrent(decision, () => "answer-1", (text) => { mounted.push(text); },
      (callback) => callback(), () => 350)).toMatchObject({ outcome: "rendered", renderedAtMs: 350 });
    expect(mounted).toEqual(["What happened next?"]);
    expect(await presentProbeIfCurrent(decision, () => "answer-1", () => { throw Error("DOM failed"); },
      (callback) => callback(), () => 350)).toEqual({ outcome: "error" });
  });
});
