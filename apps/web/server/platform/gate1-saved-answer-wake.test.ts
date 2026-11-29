import { describe, expect, it, vi } from "vitest";
import { gate1SavedAnswerEvent, scheduleGate1SavedAnswer } from
  "./gate1-saved-answer-wake";
import { processGate1SavedAnswerFixture } from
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

  it("replays a completed job through current authority without processing twice", async () => {
    const runJob = vi.fn().mockResolvedValueOnce("published")
      .mockResolvedValueOnce("alreadyCompleted");
    const checkCurrent = vi.fn().mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const sendQualified = vi.fn().mockResolvedValue(undefined);
    const ports = { runJob, checkCurrent, sendQualified };
    expect(await processGate1SavedAnswerFixture(answerId, ports)).toBe("sent");
    expect(await processGate1SavedAnswerFixture(answerId, ports)).toBe("ineligible");
    expect(sendQualified).toHaveBeenCalledTimes(1);
    expect(sendQualified).toHaveBeenCalledWith({
      id: `gate1-answer-qualified:${answerId}`,
      name: "envoi/gate1.answer-qualified", data: { answerId },
    });
  });

  it("keeps stale/private source and a failed qualified send out of the probe", async () => {
    const sendQualified = vi.fn().mockRejectedValue(new Error("fictional send outage"));
    const checkCurrent = vi.fn().mockResolvedValue(true);
    expect(await processGate1SavedAnswerFixture(answerId, {
      runJob: async () => "stale", checkCurrent, sendQualified,
    })).toBe("ineligible");
    expect(checkCurrent).not.toHaveBeenCalled();
    await expect(processGate1SavedAnswerFixture(answerId, {
      runJob: async () => "alreadyCompleted", checkCurrent, sendQualified,
    })).rejects.toThrow("fictional send outage");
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
});
