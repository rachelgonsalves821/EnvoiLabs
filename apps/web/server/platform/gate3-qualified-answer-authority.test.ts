import { describe, expect, it, vi } from "vitest";
import { createGate3QualifiedAnswerAuthority } from
  "./gate3-qualified-answer-authority";

const answerId = "a9720000-0000-4000-8000-000000000005";
const candidate = { answerId,
  sessionId: "a9720000-0000-4000-8000-000000000004",
  authUserId: "90300000-0000-4000-8000-000000000001" };

describe("Gate 1 qualified-answer wake authority", () => {
  it("allows only the exact currently ready ID and never reads source text", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: candidate, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const current = createGate3QualifiedAnswerAuthority(call);
    expect(await current(answerId, new AbortController().signal)).toBe(true);
    expect(await current(answerId, new AbortController().signal)).toBe(false);
    expect(call).toHaveBeenNthCalledWith(1, "read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("suppresses aborted checks and lets a database outage fail the wake", async () => {
    const call = vi.fn().mockResolvedValue({ data: null,
      error: new Error("fictional database outage") });
    const current = createGate3QualifiedAnswerAuthority(call);
    const cancelled = new AbortController();
    cancelled.abort();
    expect(await current(answerId, cancelled.signal)).toBe(false);
    expect(call).not.toHaveBeenCalled();
    await expect(current(answerId, new AbortController().signal))
      .rejects.toThrow("fictional database outage");
    expect(call).toHaveBeenCalledTimes(1);
  });
});
