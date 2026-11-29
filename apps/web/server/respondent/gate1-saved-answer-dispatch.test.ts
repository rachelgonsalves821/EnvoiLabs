import { runGate1AnswerJob } from "@envoi-labs/ai";
import { describe, expect, it, vi } from "vitest";
import { createSavedGate1AnswerDispatcher } from "./gate1-saved-answer-dispatch";

const answerId = "a0000000-0000-4000-8000-000000000001";
const leaseId = "a0000000-0000-4000-8000-000000000002";
const now = Date.parse("2026-11-26T22:00:00.000Z");

describe("trusted saved-answer dispatcher", () => {
  it("runs one targeted typed job before the trusted deadline", async () => {
    const complete = vi.fn(async () => "published" as const);
    const readRecording = vi.fn();
    const retry = vi.fn();
    const dispatch = createSavedGate1AnswerDispatcher({
      enabled: true, readCurrentDeadline: async () => now + 1_000, now: () => now,
      run: (id, deadline) => runGate1AnswerJob({
        claim: async () => ({ kind: "text", answerId: id, leaseId,
          rawText: "Synthetic private answer" }),
        validate: async () => true, readRecording, transcriber: null,
        redact: async () => "Synthetic [redacted] answer", complete, retry,
      }, deadline),
    });
    await expect(dispatch({ answerId })).resolves.toBe("published");
    expect(complete).toHaveBeenCalledExactlyOnceWith(
      { answerId, leaseId }, { transcription: null,
        redactedText: "Synthetic [redacted] answer" },
    );
    expect(readRecording).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  });

  it("stays off by default and rejects surplus source fields", async () => {
    const readCurrentDeadline = vi.fn();
    const run = vi.fn();
    await expect(createSavedGate1AnswerDispatcher({ readCurrentDeadline, run })({ answerId }))
      .resolves.toBe("disabled");
    await expect(createSavedGate1AnswerDispatcher({ enabled: true, readCurrentDeadline, run })({
      answerId, rawText: "Synthetic private answer",
    })).resolves.toBe("ineligible");
    expect(readCurrentDeadline).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([null, now, now + 6_001])("rejects an invalid trusted deadline", async (deadline) => {
    const run = vi.fn();
    const dispatch = createSavedGate1AnswerDispatcher({
      enabled: true, readCurrentDeadline: async () => deadline, run, now: () => now,
    });
    await expect(dispatch({ answerId })).resolves.toBe("ineligible");
    expect(run).not.toHaveBeenCalled();
  });
});
