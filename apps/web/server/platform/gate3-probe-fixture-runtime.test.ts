import { decideProbe, type LLMProvider } from "@envoi-labs/ai";
import { Inngest } from "inngest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gate3ProbeTerminalFunction } from
  "../../inngest/platform/gate3-probe-terminal";
import { createFictionalProbeDiagnosticRpc, fictionalProbeProvider,
  gate3ProbeFixtureConfig, runGate3ProbeFixtureEvent,
  runGate3ProbeFixtureTerminalSweep } from "./gate3-probe-fixture-runtime";
import { uploadReceiptEvent } from "./gate3-probe-wake";
import { armNextGate3ProbeHold, gate3ProbeHoldStatus,
  releaseGate3ProbeHold } from "./gate3-probe-race-fixture";

const answerId = "a9720000-0000-4000-8000-000000000005";
const sessionId = "a9720000-0000-4000-8000-000000000004";
const authUserId = "90300000-0000-4000-8000-000000000001";

function localFixture() {
  vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "1");
  vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
  vi.stubEnv("INNGEST_DEV", "1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fictional-only");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:3100");
  vi.stubEnv("INNGEST_BASE_URL", "");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", "");
}

afterEach(() => vi.unstubAllEnvs());

describe("local-only probe fixture assembly", () => {
  it("reports only safe RPC stage and presence, never source or error text", async () => {
    const reports: unknown[][] = [];
    const call = createFictionalProbeDiagnosticRpc(async () => ({
      data: { sourceText: "PRIVATE FICTIONAL SENTINEL" }, error: null,
    }), (...items) => { reports.push(items); });
    expect((await call("read_gate3_ready_probe_turn", {
      supplied_answer_id: "PRIVATE ARG SENTINEL",
    })).data).toEqual({ sourceText: "PRIVATE FICTIONAL SENTINEL" });
    expect(reports).toHaveLength(1);
    expect(reports[0]?.slice(0, 2)).toEqual([
      "read_gate3_ready_probe_turn", "value",
    ]);
    expect(JSON.stringify(reports)).not.toContain("PRIVATE");
    const unknown = createFictionalProbeDiagnosticRpc(async () => ({
      data: null, error: new Error("PRIVATE ERROR SENTINEL"),
    }), (...items) => { reports.push(items); });
    await unknown("private_unknown_rpc", {});
    expect(reports[1]?.slice(0, 2)).toEqual(["other_rpc", "error"]);
    expect(JSON.stringify(reports)).not.toContain("PRIVATE");
  });
  it("bounds deadline headroom and allowlists the commit result without private data", async () => {
    const reports: unknown[][] = [];
    const deadline = Date.now() + 900;
    const rpc = createFictionalProbeDiagnosticRpc(async (name) => ({
      data: name === "read_gate3_ready_probe_turn"
        ? { decisionDeadlineAtMs: deadline,
          sourceText: "PRIVATE READY SENTINEL" }
        : { status: "stale", reason: "PRIVATE COMMIT SENTINEL" },
      error: null,
    }), (...items) => { reports.push(items); });
    await rpc("read_gate3_ready_probe_turn", {});
    await rpc("commit_gate3_probe_decision", {});
    expect(reports[1]?.[3]).toMatchObject({
      commitStatus: "stale",
      deadlineStartMs: expect.any(Number),
      deadlineEndMs: expect.any(Number),
    });
    expect(JSON.stringify(reports)).not.toContain("PRIVATE");

    const complete: unknown[][] = [];
    const exact = createFictionalProbeDiagnosticRpc(async (name) => ({
      data: name === "read_gate3_ready_probe_turn"
        ? { sessionId: "PRIVATE SESSION", questionId: "PRIVATE QUESTION",
          answerId: "PRIVATE ANSWER", turnId: "PRIVATE TURN",
          sourceVersion: "PRIVATE VERSION", transcriptRevision: "PRIVATE REVISION",
          browserUploadConfirmedAtMs: 123.456, probesUsed: 0, maxProbes: 1,
          decisionDeadlineAtMs: Date.now() + 900,
          sourceText: "PRIVATE SOURCE" }
        : { status: "stale", reason: "PRIVATE REASON" }, error: null,
    }), (...items) => { complete.push(items); });
    await exact("read_gate3_ready_probe_turn", {});
    await exact("commit_gate3_probe_decision", {
      supplied_session_id: "PRIVATE SESSION",
      supplied_question_id: "PRIVATE QUESTION",
      supplied_answer_id: "PRIVATE ANSWER",
      supplied_turn_id: "PRIVATE TURN",
      supplied_source_version: "PRIVATE VERSION",
      supplied_transcript_revision: "PRIVATE REVISION",
      supplied_decision: { action: "probe", turnId: "PRIVATE TURN",
        text: "PRIVATE TEXT?", uploadConfirmedAtMs: 123.456 },
    });
    expect(complete[1]?.[3]).toMatchObject({ identityMatches: true,
      clockMatches: true, shapeValid: true, capAvailable: true });
    expect(JSON.stringify(complete)).not.toContain("PRIVATE");

    const malicious: unknown[][] = [];
    const unexpected = createFictionalProbeDiagnosticRpc(async () => ({
      data: { status: "PRIVATE STATUS SENTINEL" }, error: null,
    }), (...items) => { malicious.push(items); });
    await unexpected("commit_gate3_probe_decision", {});
    expect(malicious[0]?.[3]).toMatchObject({ commitStatus: "other",
      deadlineStartMs: null, deadlineEndMs: null });
    expect(JSON.stringify(malicious)).not.toContain("PRIVATE");
  });
  it("rejects preview, production and partial flag combinations", () => {
    localFixture();
    expect(gate3ProbeFixtureConfig(process.env)).not.toBeNull();
    // The disposable browser runner uses `next start`, which has production
    // NODE_ENV even though both the app and provider remain loopback-only.
    vi.stubEnv("NODE_ENV", "production");
    expect(gate3ProbeFixtureConfig(process.env)).not.toBeNull();
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("INNGEST_BASE_URL", "https://api.inngest.com");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("INNGEST_BASE_URL", "");
    vi.stubEnv("ENVOI_APP_ORIGIN", "https://preview.example.test");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:3100");
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "0");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "1");
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_OUTCOME", "unsupported");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
  });

  it("records fictional no-probe, provider error and deadline timeout", async () => {
    localFixture();
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const attempt = { turnId, uploadConfirmedAtMs: 1200,
      request: { purpose: "ai_followup", promptVersion: "fictional-v1",
        system: "Synthetic only", messages: [{ role: "user" as const,
          content: "Fictional answer" }] } };
    const runtime = { currentTurnId: () => turnId, authorize: async () => true,
      timeoutMs: 10 };
    expect(await decideProbe(attempt, { ...runtime,
      provider: fictionalProbeProvider("no_probe") })).toEqual({
      action: "next", turnId, outcome: "no_probe" });
    expect(await decideProbe(attempt, { ...runtime,
      provider: fictionalProbeProvider("error") })).toEqual({
      action: "next", turnId, outcome: "error" });
    vi.useFakeTimers();
    try {
      const pending = decideProbe(attempt, { ...runtime,
        provider: fictionalProbeProvider("timeout") });
      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toEqual({ action: "next", turnId, outcome: "timeout" });
    } finally { vi.useRealTimers(); }
  });

  it("does not call a provider on denied or stale saved answers", async () => {
    localFixture();
    const generate = vi.fn();
    const provider = { generate } as unknown as LLMProvider;
    const call = vi.fn(async (name: string, _args: Record<string, unknown>):
      Promise<{ data: unknown; error: unknown }> => ({ data:
      name === "record_gate3_probe_timeout_for_answer"
        ? { status: "stale" } : null, error: null }));
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, provider)).toBe("stale");
    expect(call).toHaveBeenCalledWith("read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
    expect(generate).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({ data: { answerId, sessionId, authUserId }, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, provider)).toBe("stale");
    expect(generate).not.toHaveBeenCalled();
  });

  it("resolves an expired ID-only wake without obtaining model-ready source", async () => {
    localFixture();
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const value = { sessionId,
      questionId: "a9720000-0000-4000-8000-000000000008",
      answerId, turnId, sourceVersion:
        "a9720000-0000-4000-8000-000000000009",
      transcriptRevision: "qualified-fixture-revision",
      decision: { action: "next", turnId, outcome: "timeout" },
      probeId: null };
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "read_gate3_probe_ready_answer")
        return { data: null, error: null };
      if (name === "record_gate3_probe_timeout_for_answer") {
        expect(args).toEqual({ supplied_answer_id: answerId });
        return { data: { status: "committed", value }, error: null };
      }
      return { data: null, error: new Error("no private source read") };
    });
    const generate = vi.fn();
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, { generate } as unknown as LLMProvider))
      .toBe("committed");
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      "read_gate3_probe_ready_answer", "record_gate3_probe_timeout_for_answer",
    ]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("rechecks a held qualified event after its answer becomes stale", async () => {
    localFixture();
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_FIXTURE", "1");
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_SECRET",
      "fictional_local_race_secret_32_chars_only");
    const token = armNextGate3ProbeHold("beforeDispatch")!;
    const generate = vi.fn();
    const provider = { generate } as unknown as LLMProvider;
    const call = vi.fn(async (name: string) => ({ data:
      name === "record_gate3_probe_timeout_for_answer"
        ? { status: "stale" } : null, error: null }));
    const pending = runGate3ProbeFixtureEvent({
      name: "envoi/gate1.answer-qualified", data: { answerId },
    }, call, provider);
    await vi.waitFor(() => expect(gate3ProbeHoldStatus(token)).toEqual({
      state: "held", stage: "beforeDispatch", answerId }));
    expect(call).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(releaseGate3ProbeHold(token, answerId)).toBe(true);
    expect(await pending).toBe("stale");
    expect(call).toHaveBeenCalledWith("read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
    expect(generate).not.toHaveBeenCalled();
  });

  it("commits one fictional turn and replays it without a second provider call", async () => {
    localFixture();
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_FIXTURE", "1");
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_SECRET",
      "fictional_local_race_secret_32_chars_only");
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const questionId = "a9720000-0000-4000-8000-000000000008";
    const sourceVersion = "a9720000-0000-4000-8000-000000000009";
    const now = Date.now();
    const ready = { sessionId, questionId, answerId, turnId, sourceVersion,
      transcriptRevision: "qualified-fixture-revision",
      sourceText: "I looked for a meal after work.",
      questionText: "Why did you look for a meal?", probesUsed: 0, maxProbes: 1,
      decisionDeadlineAtMs: now + 5500, serverUploadConfirmedAtMs: now - 1000,
      transcriptReadyAtMs: now - 500, browserUploadConfirmedAtMs: 1200 };
    const generate = vi.fn(async () => ({ output: { action: "probe",
      text: "What stood out most?" }, model: "fictional", inputTokens: 0,
    outputTokens: 0, latencyMs: 0, costMicros: 0 }));
    let committed: unknown = null;
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "read_gate3_probe_ready_answer")
        return { data: { answerId, sessionId, authUserId }, error: null };
      if (name === "begin_gate3_probe_turn_with_clock") return { data: turnId, error: null };
      if (name === "read_gate3_committed_probe") return { data: committed, error: null };
      if (name === "read_gate3_ready_probe_turn") return { data: ready, error: null };
      if (name === "commit_gate3_probe_decision") {
        committed = { sessionId, questionId, answerId, turnId, sourceVersion,
          transcriptRevision: ready.transcriptRevision,
          decision: args.supplied_decision,
          probeId: "a9720000-0000-4000-8000-000000000010" };
        return { data: { status: "committed", value: committed }, error: null };
      }
      return { data: null, error: new Error("unexpected fictional RPC") };
    });
    const event = { name: uploadReceiptEvent, data: { answerId } };
    const provider = { generate } as LLMProvider;
    const token = armNextGate3ProbeHold("afterProvider");
    expect(token).toEqual(expect.any(String));
    const pending = runGate3ProbeFixtureEvent(event, call, provider);
    await vi.waitFor(() => expect(gate3ProbeHoldStatus(token!)).toEqual({
      state: "held", stage: "afterProvider", answerId }));
    expect(call.mock.calls.filter(([name]) => name === "commit_gate3_probe_decision"))
      .toHaveLength(0);
    expect(releaseGate3ProbeHold(token!, answerId)).toBe(true);
    expect(await pending).toBe("committed");
    expect(await runGate3ProbeFixtureEvent(event, call, provider)).toBe("committed");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.filter(([name]) => name === "commit_gate3_probe_decision"))
      .toHaveLength(1);
  });

  it("withholds a fictional provider result invalidated before the locked save", async () => {
    localFixture();
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_FIXTURE", "1");
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_SECRET",
      "fictional_local_race_secret_32_chars_only");
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const sourceVersion = "a9720000-0000-4000-8000-000000000009";
    const ready = { sessionId, questionId: "a9720000-0000-4000-8000-000000000008",
      answerId, turnId, sourceVersion, transcriptRevision: "original-source",
      sourceText: "Fictional current answer", questionText: "Why?",
      probesUsed: 0, maxProbes: 1, decisionDeadlineAtMs: Date.now() + 5_000,
      serverUploadConfirmedAtMs: Date.now() - 1_000,
      transcriptReadyAtMs: Date.now() - 500, browserUploadConfirmedAtMs: 1_200 };
    let sourceRotated = false;
    const call = vi.fn(async (name: string) => {
      if (name === "read_gate3_probe_ready_answer")
        return { data: { answerId, sessionId, authUserId }, error: null };
      if (name === "begin_gate3_probe_turn_with_clock")
        return { data: turnId, error: null };
      if (name === "read_gate3_committed_probe") return { data: null, error: null };
      if (name === "read_gate3_ready_probe_turn") return { data: ready, error: null };
      if (name === "commit_gate3_probe_decision") return {
        data: { status: sourceRotated ? "stale" : "committed" }, error: null };
      if (name === "record_gate3_probe_timeout") return {
        data: { status: "stale" }, error: null };
      if (name === "record_gate3_probe_timeout_for_answer") return {
        data: { status: "stale" }, error: null };
      return { data: null, error: new Error("unexpected fictional RPC") };
    });
    const generate = vi.fn(async () => ({ output: { action: "probe",
      text: "What stood out most?" }, model: "fictional", inputTokens: 0,
    outputTokens: 0, latencyMs: 0, costMicros: 0 }));
    const token = armNextGate3ProbeHold("afterProvider")!;
    const pending = runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, { generate } as LLMProvider);
    await vi.waitFor(() => expect(gate3ProbeHoldStatus(token)).toEqual({
      state: "held", stage: "afterProvider", answerId }));
    expect(generate).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.filter(([name]) => name === "commit_gate3_probe_decision"))
      .toHaveLength(0);
    sourceRotated = true;
    expect(releaseGate3ProbeHold(token, answerId)).toBe(true);
    expect(await pending).toBe("stale");
    expect(call.mock.calls.filter(([name]) => name === "commit_gate3_probe_decision"))
      .toHaveLength(1);
    expect(call.mock.calls.filter(([name]) => name === "record_gate3_probe_timeout"))
      .toHaveLength(1);
    expect(call.mock.calls.filter(([name]) => name === "record_gate3_probe_timeout_for_answer"))
      .toHaveLength(1);
  });

  it("closes only a server-qualified stale worker timeout for the same answer", async () => {
    localFixture();
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const questionId = "a9720000-0000-4000-8000-000000000008";
    const sourceVersion = "a9720000-0000-4000-8000-000000000009";
    const ready = { sessionId, questionId, answerId, turnId, sourceVersion,
      transcriptRevision: "qualified-fixture-revision",
      sourceText: "Fictional answer", questionText: "Why?",
      probesUsed: 0, maxProbes: 1,
      decisionDeadlineAtMs: Date.now() + 5_000,
      serverUploadConfirmedAtMs: Date.now() - 1_000,
      transcriptReadyAtMs: Date.now() - 500, browserUploadConfirmedAtMs: 1_200 };
    const generate = vi.fn(async () => ({ output: { action: "probe",
      text: "What stood out most?" }, model: "fictional", inputTokens: 0,
    outputTokens: 0, latencyMs: 0, costMicros: 0 }));
    for (const status of ["not_due", "stale", "committed"] as const) {
      const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === "read_gate3_probe_ready_answer")
          return { data: { answerId, sessionId, authUserId }, error: null };
        if (name === "begin_gate3_probe_turn_with_clock")
          return { data: turnId, error: null };
        if (name === "read_gate3_committed_probe")
          return { data: null, error: null };
        if (name === "read_gate3_ready_probe_turn")
          return { data: ready, error: null };
        if (name === "commit_gate3_probe_decision")
          return { data: { status: "stale" }, error: null };
        if (name === "record_gate3_probe_timeout") {
          expect(args).toEqual({ supplied_answer_id: answerId,
            supplied_auth_user_id: authUserId });
          return { data: status === "committed" ? { status, value: {
            sessionId, questionId, answerId, turnId, sourceVersion,
            transcriptRevision: ready.transcriptRevision,
            decision: { action: "next", turnId, outcome: "timeout" },
            probeId: null } } : { status }, error: null };
        }
        if (name === "record_gate3_probe_timeout_for_answer")
          return { data: { status }, error: null };
        return { data: null, error: new Error("unexpected fictional RPC") };
      });
      expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
        data: { answerId } }, call, { generate } as LLMProvider))
        .toBe(status === "committed" ? "committed" : "stale");
      expect(call.mock.calls.filter(([name]) => name === "record_gate3_probe_timeout"))
        .toHaveLength(1);
    }
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("uses the locked ID-only timeout when the final ready read disappears before commit", async () => {
    localFixture();
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const questionId = "a9720000-0000-4000-8000-000000000008";
    const sourceVersion = "a9720000-0000-4000-8000-000000000009";
    const ready = { sessionId, questionId, answerId, turnId, sourceVersion,
      transcriptRevision: "qualified-fixture-revision",
      sourceText: "Fictional answer", questionText: "Why?",
      probesUsed: 0, maxProbes: 1,
      decisionDeadlineAtMs: Date.now() + 5_000,
      serverUploadConfirmedAtMs: Date.now() - 1_000,
      transcriptReadyAtMs: Date.now() - 500, browserUploadConfirmedAtMs: 1_200 };
    const timeout = { sessionId, questionId, answerId, turnId, sourceVersion,
      transcriptRevision: ready.transcriptRevision,
      decision: { action: "next", turnId, outcome: "timeout" }, probeId: null };
    let readyReads = 0;
    const call = vi.fn(async (name: string) => {
      if (name === "read_gate3_probe_ready_answer")
        return { data: { answerId, sessionId, authUserId }, error: null };
      if (name === "begin_gate3_probe_turn_with_clock")
        return { data: turnId, error: null };
      if (name === "read_gate3_committed_probe") return { data: null, error: null };
      if (name === "read_gate3_ready_probe_turn")
        return { data: ++readyReads <= 3 ? ready : null, error: null };
      if (name === "record_gate3_probe_timeout")
        return { data: { status: "not_due" }, error: null };
      if (name === "record_gate3_probe_timeout_for_answer")
        return { data: { status: "committed", value: timeout }, error: null };
      return { data: null, error: new Error("unexpected fictional RPC") };
    });
    const generate = vi.fn(async () => ({ output: { action: "probe",
      text: "What stood out most?" }, model: "fictional", inputTokens: 0,
    outputTokens: 0, latencyMs: 0, costMicros: 0 }));
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, { generate } as LLMProvider)).toBe("committed");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(readyReads).toBe(4);
    expect(call.mock.calls.some(([name]) => name === "commit_gate3_probe_decision"))
      .toBe(false);
    expect(call.mock.calls.filter(([name]) => name === "record_gate3_probe_timeout_for_answer"))
      .toHaveLength(1);
  });

  it("registers a local timer and persists decision and render timeouts without a model", async () => {
    localFixture();
    const timer = gate3ProbeTerminalFunction(new Inngest({ id: "fictional-probe" }));
    expect(timer.opts.triggers).toEqual([{ cron: "* * * * *" }]);
    expect(timer.opts.concurrency).toEqual({ limit: 1 });
    const turnId = "a9720000-0000-4000-8000-000000000006";
    const value = { sessionId, questionId: "a9720000-0000-4000-8000-000000000008",
      answerId, turnId, transcriptRevision: "qualified-fixture-revision",
      sourceVersion: "a9720000-0000-4000-8000-000000000009",
      decision: { action: "next", turnId, outcome: "timeout" }, probeId: null };
    const call = vi.fn(async (name: string) => ({ error: null, data:
      name === "list_gate3_probe_due" ? [{ answerId, authUserId }]
        : name === "record_gate3_probe_timeout" ? { status: "committed", value }
          : name === "list_gate3_probe_render_due" ? [{ turnId, authUserId }]
            : name === "record_gate3_probe_render_terminal"
              ? { status: "resolved", turnId, outcome: "timeout" } : null }));
    const result = await runGate3ProbeFixtureTerminalSweep(call);
    expect(result).toMatchObject({ timeouts: { scanned: 1, timedOut: 1,
      unavailable: 0 }, renders: { scanned: 1, timedOut: 1,
      unavailable: 0 } });
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      "list_gate3_probe_due", "record_gate3_probe_timeout",
      "list_gate3_probe_render_due", "record_gate3_probe_render_terminal",
    ]);
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "0");
    expect(await runGate3ProbeFixtureTerminalSweep(call)).toBe("disabled");
    expect(call).toHaveBeenCalledTimes(4);
  });
});
