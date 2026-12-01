import { describe, expect, it, vi } from "vitest";
import { createGate1ProbeProcessingDeadlineReader } from
  "./gate1-probe-processing-deadline";

const answerId = "a9700000-0000-4000-8000-000000000004";

describe("Gate 1 private processing deadline reader", () => {
  it("takes only a database-bound millisecond deadline", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: 1795980000000, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const read = createGate1ProbeProcessingDeadlineReader(call);
    expect(await read(answerId)).toBe(1795980000000);
    expect(await read(answerId)).toBeNull();
    expect(call).toHaveBeenCalledWith("read_gate1_probe_processing_deadline",
      { supplied_answer_id: answerId });
  });

  it("denies malformed data and fails closed on database errors", async () => {
    const call = vi.fn().mockResolvedValueOnce({ data: "1795980000000", error: null })
      .mockResolvedValueOnce({ data: 0, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "08006" } });
    const read = createGate1ProbeProcessingDeadlineReader(call);
    expect(await read(answerId)).toBeNull();
    expect(await read(answerId)).toBeNull();
    await expect(read(answerId)).rejects.toThrow("deadline unavailable");
  });
});
