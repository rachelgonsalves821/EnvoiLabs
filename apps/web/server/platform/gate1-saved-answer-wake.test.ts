import { describe, expect, it, vi } from "vitest";
vi.mock("./gate3-probe-fixture-runtime", () => ({
  gate3ProbeFixtureConfig: () => ({ client: { isDev: true } }),
}));
import { gate1SavedAnswerEvent, scheduleGate1SavedAnswer } from
  "./gate1-saved-answer-wake";
import { gate1SavedAnswerFixtureConfig, processGate1SavedAnswerFixture } from
  "./gate1-saved-answer-fixture-runtime";
import { runGate1SavedAnswerEvent } from
  "../../inngest/platform/gate1-saved-answer";

const answerId = "a9720000-0000-4000-8000-000000000005";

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

  it("never sends a qualified event from a duplicate completion", async () => {
    const runJob = vi.fn().mockResolvedValueOnce("published")
      .mockResolvedValueOnce("alreadyCompleted");
    const ports = { runJob };
    expect(await processGate1SavedAnswerFixture(answerId, ports)).toBe("published");
    expect(await processGate1SavedAnswerFixture(answerId, ports)).toBe("alreadyCompleted");
    expect(runJob).toHaveBeenCalledTimes(2);
  });

  it("keeps stale and private source terminal", async () => {
    expect(await processGate1SavedAnswerFixture(answerId, {
      runJob: async () => "stale",
    })).toBe("stale");
    expect(await processGate1SavedAnswerFixture(answerId, {
      runJob: async () => "private",
    })).toBe("private");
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
  });

  it("does not construct a fictional processor with live transcriber keys", () => {
    const base = { NODE_ENV: "development",
      ENVOI_GATE1_REDACTION_EXECUTABLE: "C:/fictional/redactor",
      OPENAI_API_KEY: "provider-secret" } as NodeJS.ProcessEnv;
    expect(gate1SavedAnswerFixtureConfig(base)).toBeNull();
    delete base.OPENAI_API_KEY;
    base.GROQ_API_KEY = "provider-secret";
    expect(gate1SavedAnswerFixtureConfig(base)).toBeNull();
  });
});
