import { describe, expect, it, vi } from "vitest";
import type { LLMProvider, LLMResponse } from "../src/index.js";
import { createSavedProbeDispatchRunner, dispatchSavedProbeAnswer,
  type CommittedProbe, type ReadyProbeTurn,
  type SavedAnswerProbePort } from "../src/probe-integration.js";

const sourceVersion = "019ac928-4718-7b62-b72d-8c9fb79b337c";
const ready: ReadyProbeTurn = {
  turn: { sessionId: "session-1", questionId: "question-1", answerId: "answer-1",
    turnId: "turn-1", probesUsed: 0, maxProbes: 2, decisionDeadlineAtMs: 1000 },
  transcriptRevision: "redacted-revision-1", sourceVersion,
  serverUploadConfirmedAtMs: 100, browserUploadConfirmedAtMs: 50,
  transcriptReadyAtMs: 200,
  request: { purpose: "ai_followup", promptVersion: "fictional-v1", system: "fictional",
    messages: [{ role: "user", content: "Fictional redacted answer" }] },
};
const response = (output: unknown): LLMResponse => ({ output, model: "fake-only",
  inputTokens: 0, outputTokens: 0, latencyMs: 0, costMicros: 0 });

function fixture() {
  let current: ReadyProbeTurn | null = structuredClone(ready);
  let committed: CommittedProbe | null = null;
  let capturedTurn: string | null = "turn-1";
  const port: SavedAnswerProbePort = {
    beginCurrentTurn: vi.fn(async () => capturedTurn),
    readCommitted: vi.fn(async () => committed),
    readReadyTurn: vi.fn(async () => current),
    commitDecision: vi.fn(async (input) => {
      if (committed) return { status: "committed" as const, value: committed };
      const saved: CommittedProbe = { ...input,
        probeId: input.decision.action === "probe" ? "probe-1" : null };
      committed = saved;
      return { status: "committed" as const, value: saved };
    }),
    markShown: vi.fn(async () => "recorded" as const),
    recordTimeout: vi.fn(async () => ({ status: "stale" as const })),
  };
  const dispatch = (provider: LLMProvider, timeoutMs = 500) =>
    dispatchSavedProbeAnswer(port, provider, "session-1", "answer-1", timeoutMs, () => 300);
  return { port, dispatch, setCurrent: (value: ReadyProbeTurn | null) => { current = value; },
    setCapturedTurn: (value: string | null) => { capturedTurn = value; } };
}

describe("saved-answer probe dispatch with a fake provider", () => {
  it("runs a checked ID-only wake through the saved turn and denies a late same-question replacement", async () => {
    const { port, setCurrent } = fixture();
    const candidate = { sessionId: "019ac928-4718-7b62-b72d-8c9fb79b3301",
      answerId: "019ac928-4718-7b62-b72d-8c9fb79b3302",
      authUserId: "019ac928-4718-7b62-b72d-8c9fb79b3303" };
    setCurrent({ ...ready, turn: { ...ready.turn, sessionId: candidate.sessionId,
      answerId: candidate.answerId } });
    const generate = vi.fn(async () => response({ action: "probe",
      text: "What mattered next?" }));
    const runSaved = createSavedProbeDispatchRunner({ generate }, () => 300);
    expect(await runSaved(candidate, port)).toMatchObject({ status: "committed",
      value: { answerId: candidate.answerId, sessionId: candidate.sessionId,
        sourceVersion, decision: { action: "probe" } } });
    expect(await runSaved(candidate, port)).toMatchObject({ status: "committed" });
    expect(generate).toHaveBeenCalledTimes(1);
    const stale = fixture();
    vi.mocked(stale.port.beginCurrentTurn).mockResolvedValueOnce(null);
    expect(await runSaved(candidate, stale.port)).toEqual({ status: "stale" });
    stale.setCurrent({ ...ready, turn: { ...ready.turn,
      sessionId: candidate.sessionId, answerId: "019ac928-4718-7b62-b72d-8c9fb79b3304",
      questionId: ready.turn.questionId } });
    expect(await runSaved(candidate, stale.port)).toEqual({ status: "stale" });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(stale.port.commitDecision).not.toHaveBeenCalled();
    expect(await runSaved({ ...candidate, sourceText: "private" } as typeof candidate,
      stale.port)).toEqual({ status: "stale" });
    expect(() => createSavedProbeDispatchRunner({ generate }, () => 300, 6000))
      .toThrow("invalid bounded probe decision budget");
  });

  it("starts from the captured turn, commits once, and replays a duplicate without a second model call", async () => {
    const { port, dispatch } = fixture();
    const generate = vi.fn(async () => response({ action: "probe", text: "What mattered next?" }));
    const model: LLMProvider = { generate };
    const first = await dispatch(model);
    expect(first).toMatchObject({ status: "committed", value: { answerId: "answer-1",
      sourceVersion, transcriptRevision: "redacted-revision-1",
      decision: { action: "probe", text: "What mattered next?" } } });
    expect(await dispatch(model)).toEqual(first);
    expect(port.beginCurrentTurn).toHaveBeenCalledWith("answer-1");
    expect(port.commitDecision).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("returns the same first-writer decision to competing saved-answer workers", async () => {
    const { port, dispatch } = fixture();
    const generate = vi.fn(async () => response({ action: "probe", text: "What mattered?" }));
    const [first, second] = await Promise.all([
      dispatch({ generate }), dispatch({ generate }),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ status: "committed", value: { probeId: "probe-1" } });
    expect(port.beginCurrentTurn).toHaveBeenCalledTimes(2);
    expect(port.commitDecision).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["provider declined", async () => response({ action: "next" }), "no_probe"],
    ["provider failed", async () => { throw new Error("fictional outage"); }, "error"],
    ["provider timed out", () => new Promise<LLMResponse>(() => undefined), "timeout"],
  ] as const)("commits one static-guide fallback when %s", async (_case, generate, outcome) => {
    const { port, dispatch } = fixture();
    const result = await dispatch({ generate }, outcome === "timeout" ? 1 : 500);
    expect(result).toMatchObject({ status: "committed", value: { probeId: null,
      decision: { action: "next", outcome } } });
    expect(port.commitDecision).toHaveBeenCalledTimes(1);
    expect(port.commitDecision).toHaveBeenCalledWith(expect.objectContaining({
      answerId: "answer-1", sourceVersion, transcriptRevision: "redacted-revision-1" }));
  });

  it("keeps the committed timeout fallback when a provider resolves after the next question", async () => {
    const { port, dispatch } = fixture();
    let resolveProvider: (value: LLMResponse) => void = () => undefined;
    const generate = vi.fn(() => new Promise<LLMResponse>((resolve) => {
      resolveProvider = resolve;
    }));
    vi.useFakeTimers();
    try {
      const pending = dispatch({ generate }, 1);
      await vi.advanceTimersByTimeAsync(1);
      const first = await pending;
      expect(first).toMatchObject({ status: "committed", value: {
        decision: { action: "next", outcome: "timeout" }, probeId: null } });
      resolveProvider(response({ action: "probe", text: "Late private question?" }));
      await Promise.resolve();
      expect(await dispatch({ generate })).toEqual(first);
      expect(port.commitDecision).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("records the locked timeout when the final ready read expires before commit", async () => {
    const { port } = fixture();
    let clock = 300;
    vi.mocked(port.readReadyTurn).mockImplementation(async () =>
      clock < ready.turn.decisionDeadlineAtMs ? ready : null);
    vi.mocked(port.recordTimeout).mockResolvedValue({ status: "committed", value: {
      sessionId: ready.turn.sessionId, questionId: ready.turn.questionId,
      answerId: ready.turn.answerId, turnId: ready.turn.turnId,
      transcriptRevision: ready.transcriptRevision, sourceVersion: ready.sourceVersion,
      probeId: null, decision: { action: "next", turnId: ready.turn.turnId,
        outcome: "timeout" },
    } });
    const generate = vi.fn(async () => {
      clock = ready.turn.decisionDeadlineAtMs + 1;
      return response({ action: "probe", text: "Too late to publish?" });
    });
    expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
      500, () => clock)).toMatchObject({ status: "committed", value: {
        probeId: null, decision: { action: "next", outcome: "timeout" },
      } });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(port.commitDecision).not.toHaveBeenCalled();
    expect(port.recordTimeout).toHaveBeenCalledExactlyOnceWith("answer-1");
  });

  it.each(["not_due", "unavailable"] as const)(
    "never publishes late model text when the locked timeout returns %s", async (terminal) => {
      const { port } = fixture();
      let clock = 300;
      vi.mocked(port.readReadyTurn).mockImplementation(async () =>
        clock < ready.turn.decisionDeadlineAtMs ? ready : null);
      vi.mocked(port.recordTimeout).mockResolvedValue({ status: terminal });
      const generate = vi.fn(async () => {
        clock = ready.turn.decisionDeadlineAtMs + 1;
        return response({ action: "probe", text: "Late model text?" });
      });
      expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
        500, () => clock)).toEqual({ status: terminal === "unavailable" ? "unavailable" : "stale" });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(port.recordTimeout).toHaveBeenCalledExactlyOnceWith("answer-1");
      expect(port.commitDecision).not.toHaveBeenCalled();
    });

  it.each(["not_due", "unavailable"] as const)(
    "does not dispatch a model when preflight readiness is gone and timeout is %s",
    async (terminal) => {
      const { port } = fixture();
      vi.mocked(port.readReadyTurn).mockResolvedValue(null);
      vi.mocked(port.recordTimeout).mockResolvedValue({ status: terminal });
      const generate = vi.fn(async () => response({ action: "probe",
        text: "Should not run?" }));
      expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
        500, () => 1001)).toEqual({ status: terminal === "unavailable" ? "unavailable" : "stale" });
      expect(port.recordTimeout).toHaveBeenCalledExactlyOnceWith("answer-1");
      expect(generate).not.toHaveBeenCalled();
      expect(port.commitDecision).not.toHaveBeenCalled();
    });

  it("does not accept a terminal receipt for rotated authority, another answer or turn", async () => {
    const { port } = fixture();
    vi.mocked(port.readReadyTurn).mockResolvedValue(null);
    const generate = vi.fn(async () => response({ action: "probe", text: "Never sent?" }));
    vi.mocked(port.recordTimeout).mockResolvedValueOnce({ status: "stale" });
    expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
      500, () => 1001)).toEqual({ status: "stale" });
    vi.mocked(port.recordTimeout).mockResolvedValueOnce({ status: "committed", value: {
      sessionId: ready.turn.sessionId, questionId: ready.turn.questionId,
      answerId: "answer-2", turnId: ready.turn.turnId,
      transcriptRevision: ready.transcriptRevision, sourceVersion: ready.sourceVersion,
      probeId: null, decision: { action: "next", turnId: ready.turn.turnId,
        outcome: "timeout" },
    } });
    expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
      500, () => 1001)).toEqual({ status: "stale" });
    vi.mocked(port.recordTimeout).mockResolvedValueOnce({ status: "committed", value: {
      sessionId: ready.turn.sessionId, questionId: ready.turn.questionId,
      answerId: ready.turn.answerId, turnId: "turn-2",
      transcriptRevision: ready.transcriptRevision, sourceVersion: ready.sourceVersion,
      probeId: null, decision: { action: "next", turnId: "turn-2",
        outcome: "timeout" },
    } });
    expect(await dispatchSavedProbeAnswer(port, { generate }, "session-1", "answer-1",
      500, () => 1001)).toEqual({ status: "stale" });
    expect(generate).not.toHaveBeenCalled();
    expect(port.commitDecision).not.toHaveBeenCalled();
  });

  it("does not dispatch when the captured receipt or current source is missing", async () => {
    const { port, dispatch, setCapturedTurn, setCurrent } = fixture();
    const generate = vi.fn(async () => response({ action: "probe", text: "What changed?" }));
    setCapturedTurn(null);
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    expect(port.readReadyTurn).not.toHaveBeenCalled();
    setCapturedTurn("turn-1");
    setCurrent(null);
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    expect(generate).not.toHaveBeenCalled();
    expect(port.commitDecision).not.toHaveBeenCalled();
  });

  it("never calls the provider for an old turn rejected by a later mismatched upload receipt", async () => {
    const { port, dispatch } = fixture();
    const generate = vi.fn(async () => response({ action: "probe", text: "Stale question?" }));
    // Gate 2's current predicate must reject this legacy turn after the page
    // records a different immutable upload time. Exercise both possible
    // rejection points without pretending this fake is a database receipt.
    vi.mocked(port.beginCurrentTurn).mockResolvedValueOnce(null);
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    vi.mocked(port.readReadyTurn).mockResolvedValueOnce(null);
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    expect(generate).not.toHaveBeenCalled();
    expect(port.commitDecision).not.toHaveBeenCalled();
  });

  it("suppresses an old same-slot turn and lets the replacement answer dispatch", async () => {
    const replacement: ReadyProbeTurn = { ...ready,
      turn: { ...ready.turn, answerId: "answer-2", turnId: "turn-2",
        questionId: ready.turn.questionId },
      transcriptRevision: "redacted-revision-2",
      sourceVersion: "019ac928-4718-7b62-b72d-8c9fb79b3380" };
    const before = fixture();
    before.setCurrent(replacement);
    const noProvider = vi.fn(async () => response({ action: "probe", text: "Old?" }));
    expect(await before.dispatch({ generate: noProvider })).toEqual({ status: "stale" });
    expect(noProvider).not.toHaveBeenCalled();
    expect(before.port.commitDecision).not.toHaveBeenCalled();

    const during = fixture();
    const generate = vi.fn(async () => {
      during.setCurrent(replacement);
      during.setCapturedTurn("turn-2");
      return response({ action: "probe", text: "Old result?" });
    });
    expect(await during.dispatch({ generate })).toEqual({ status: "stale" });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(during.port.commitDecision).not.toHaveBeenCalled();
    const replacementResult = await dispatchSavedProbeAnswer(during.port,
      { generate: vi.fn(async () => response({ action: "probe",
        text: "Current replacement?" })) }, "session-1", "answer-2", 500, () => 300);
    expect(replacementResult).toMatchObject({ status: "committed", value: {
      answerId: "answer-2", turnId: "turn-2",
      sourceVersion: replacement.sourceVersion } });
    expect(during.port.commitDecision).toHaveBeenCalledTimes(1);
  });

  it("rechecks consent and source after the saved-turn preflight, before model dispatch", async () => {
    const { port, dispatch } = fixture();
    vi.mocked(port.readReadyTurn).mockResolvedValueOnce(ready).mockResolvedValueOnce(null);
    const generate = vi.fn(async () => response({ action: "probe", text: "What changed?" }));
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    expect(generate).not.toHaveBeenCalled();
    expect(port.commitDecision).not.toHaveBeenCalled();
  });

  it("suppresses a provider result after consent withdrawal or a new source revision", async () => {
    for (const changed of [null, { ...ready, transcriptRevision: "redacted-revision-2" }]) {
      const { port, dispatch, setCurrent } = fixture();
      const generate = vi.fn(async () => {
        setCurrent(changed);
        return response({ action: "probe", text: "Late result?" });
      });
      expect(await dispatch({ generate })).toEqual({ status: "stale" });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(port.commitDecision).not.toHaveBeenCalled();
    }
  });

  it("rejects a turn bound to another answer before calling the provider", async () => {
    const { port, dispatch } = fixture();
    vi.mocked(port.readReadyTurn).mockResolvedValueOnce({ ...ready,
      turn: { ...ready.turn, answerId: "answer-2" } });
    const generate = vi.fn(async () => response({ action: "probe", text: "Wrong answer?" }));
    expect(await dispatch({ generate })).toEqual({ status: "stale" });
    expect(generate).not.toHaveBeenCalled();
  });
});
