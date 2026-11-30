import { afterEach, describe, expect, it, vi } from "vitest";
import { gate1SavedAnswerEvent, scheduleGate1SavedAnswer } from
  "./gate1-saved-answer-wake";
import { createGate1FixtureQualifiedWake,
  gate1SavedAnswerFixtureConfig } from "./gate1-saved-answer-fixture-runtime";
import { runGate1SavedAnswerEvent } from
  "../../inngest/platform/gate1-saved-answer";
import { fictionalProbeProvider, runGate3ProbeFixtureEvent } from
  "./gate3-probe-fixture-runtime";

const answerId = "a9720000-0000-4000-8000-000000000005";

afterEach(() => vi.unstubAllEnvs());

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

describe("default-off saved-answer processing wake", () => {
  it("reuses one ID after a failed enqueue and never sends private answer text", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("fictional queue outage"))
      .mockResolvedValueOnce(undefined);
    expect(await scheduleGate1SavedAnswer(answerId, send)).toBe("unavailable");
    expect(await scheduleGate1SavedAnswer(answerId, send)).toBe("sent");
    expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
    expect(send.mock.calls[0]?.[0]).toEqual({
      id: `gate1-answer-saved:${answerId}`,
      name: "envoi/gate1.answer-saved", data: { answerId },
    });
    expect(gate1SavedAnswerEvent("wrong")).toBeNull();
  });

  it("reuses one ID if the first send resolves after its HTTP budget", async () => {
    let finish: (() => void) | undefined;
    const late = vi.fn((_event: NonNullable<ReturnType<typeof gate1SavedAnswerEvent>>,
      _signal: AbortSignal) => new Promise<void>((resolve) => { finish = resolve; }));
    expect(await scheduleGate1SavedAnswer(answerId, late, 1)).toBe("unavailable");
    finish?.();
    await Promise.resolve();
    const retry = vi.fn(async (_event: NonNullable<ReturnType<typeof gate1SavedAnswerEvent>>,
      _signal: AbortSignal) => undefined);
    expect(await scheduleGate1SavedAnswer(answerId, retry)).toBe("sent");
    expect(late.mock.calls[0]?.[0]).toEqual(retry.mock.calls[0]?.[0]);
    expect(retry.mock.calls[0]?.[0]).toEqual({ id: `gate1-answer-saved:${answerId}`,
      name: "envoi/gate1.answer-saved", data: { answerId } });

    // The delayed qualified wake can still reach Inngest after the HTTP
    // budget. Its consumer must re-read current authority before a provider.
    localFixture();
    const provider = fictionalProbeProvider("probe");
    const generate = vi.spyOn(provider, "generate");
    const call = vi.fn().mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { status: "stale" }, error: null });
    const qualified = { name: "envoi/gate1.answer-qualified", data: { answerId } };
    expect(await runGate3ProbeFixtureEvent(qualified, call, provider)).toBe("stale");
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenNthCalledWith(1, "read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
    expect(call).toHaveBeenNthCalledWith(2, "record_gate3_probe_timeout_for_answer",
      { supplied_answer_id: answerId });
    expect(generate).not.toHaveBeenCalled();
  });

  it("rejects malformed events and retries an unavailable targeted job", async () => {
    const run = vi.fn().mockResolvedValue("unavailable");
    expect(await runGate1SavedAnswerEvent({ name: "other", data: { answerId } },
      run)).toBe("ineligible");
    expect(await runGate1SavedAnswerEvent({ name: "envoi/gate1.answer-saved",
      data: { answerId, privateText: "hidden" } }, run)).toBe("ineligible");
    expect(run).not.toHaveBeenCalled();
    await expect(runGate1SavedAnswerEvent({ name: "envoi/gate1.answer-saved",
      data: { answerId } }, run)).rejects.toThrow("fictional answer processing unavailable");
    run.mockResolvedValue("retry");
    await expect(runGate1SavedAnswerEvent({ name: "envoi/gate1.answer-saved",
      data: { answerId } }, run)).rejects.toThrow("fictional answer processing unavailable");
  });

  it("does not construct a fictional processor with live transcriber keys", () => {
    localFixture();
    vi.stubEnv("ENVOI_GATE1_REDACTION_EXECUTABLE", "C:/fictional/redactor");
    vi.stubEnv("OPENAI_API_KEY", "provider-secret");
    expect(gate1SavedAnswerFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "provider-secret");
    expect(gate1SavedAnswerFixtureConfig(process.env)).toBeNull();
  });

  it("uses Gate 1's reviewed post-commit wake with current ID-only authority", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: { answerId,
      sessionId: "a9720000-0000-4000-8000-000000000004",
      authUserId: "90300000-0000-4000-8000-000000000001" }, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const send = vi.fn().mockResolvedValue(undefined);
    const wake = createGate1FixtureQualifiedWake(call, send);
    expect(wake).not.toBeNull();
    expect(await wake!(answerId)).toBe("sent");
    expect(await wake!(answerId)).toBe("ineligible");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual({
      id: `gate1-answer-qualified:${answerId}`,
      name: "envoi/gate1.answer-qualified", data: { answerId },
    });
    expect(call).toHaveBeenCalledWith("read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
  });

  it("reports a lost qualified send and withholds after current authority changes", async () => {
    const ready = { answerId,
      sessionId: "a9720000-0000-4000-8000-000000000004",
      authUserId: "90300000-0000-4000-8000-000000000001" };
    const call = vi.fn().mockResolvedValueOnce({ data: ready, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const send = vi.fn().mockRejectedValue(new Error("fictional send outage"));
    const wake = createGate1FixtureQualifiedWake(call, send);
    expect(await wake!(answerId)).toBe("unavailable");
    expect(await wake!(answerId)).toBe("ineligible");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
