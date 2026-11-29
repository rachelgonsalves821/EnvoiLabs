import type { ProbeRpc } from "@envoi-labs/services/probe-turn";

/** Supplies Gate 1's saved-answer dispatcher with the captured server clock.
 * It never returns private source or accepts a deadline from the event. */
export function createGate1ProbeProcessingDeadlineReader(call: ProbeRpc) {
  return async (answerId: string): Promise<number | null> => {
    const { data, error } = await call("read_gate1_probe_processing_deadline",
      { supplied_answer_id: answerId });
    if (error) throw new Error("Gate 1 probe processing deadline unavailable.");
    return typeof data === "number" && Number.isSafeInteger(data) && data > 0
      ? data : null;
  };
}
