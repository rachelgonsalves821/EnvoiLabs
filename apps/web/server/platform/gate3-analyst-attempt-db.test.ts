import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";
import { createGate3AnalystAttemptDb } from "./gate3-analyst-attempt-db";

const requestId = "a9990000-0000-4000-8000-000000000005";
const attemptId = "a9990000-0000-4000-8000-000000000101";
const tuple = { providerModel: "fixture-model", promptVersion: "map-v1",
  promptDigest: "d".repeat(64) };
const row = { requestId, operationId: requestId, attemptId,
  purpose: "ai_analysis" as const, provider: "fixture-provider",
  model: "fixture-model", promptVersion: "map-v1",
  promptDigest: "d".repeat(64), outcome: "timeout" as const,
  elapsedMs: 25, providerLatencyMs: null, inputTokens: null,
  outputTokens: null, costMicros: null };

function mockDb(data: unknown, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { port: createGate3AnalystAttemptDb(
    { rpc } as unknown as SupabaseClient<Database>), rpc };
}

describe("restricted analyst attempt adapter", () => {
  it("accepts only the current bounded policy result", async () => {
    const { port, rpc } = mockDb({ provider: "fixture-provider",
      model: "fixture-model", perCallTimeoutMs: 1000 });
    expect(await port.readApprovedLedgerPolicy({ requestId,
      bindingDigest: "a".repeat(64), map: tuple,
      reduce: { ...tuple, promptVersion: "reduce-v1",
        promptDigest: "e".repeat(64) } })).toEqual({
      provider: "fixture-provider", model: "fixture-model",
      perCallTimeoutMs: 1000 });
    expect(rpc).toHaveBeenCalledWith("read_gate3_analysis_attempt_policy",
      expect.objectContaining({ supplied_request_id: requestId,
        supplied_binding_digest: "a".repeat(64) }));
    expect(await port.readApprovedLedgerPolicy({ requestId,
      bindingDigest: "a".repeat(64), map: tuple,
      reduce: tuple })).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("reserves before a numeric timeout receipt and reconciles the same ID", async () => {
    const { port, rpc } = mockDb(true);
    expect(await port.reserveAttempt(row)).toBe(true);
    expect(await port.writeAttempt(row)).toBe(true);
    expect(await port.reconcileLate({ operationId: requestId, attemptId,
      providerLatencyMs: 26, inputTokens: 12, outputTokens: 3,
      costMicros: 91 })).toBe(true);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "reserve_gate3_analysis_attempt", "write_gate3_analysis_attempt",
      "reconcile_gate3_analysis_attempt"]);
    expect(rpc.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
      supplied_cost_micros: null, supplied_attempt_id: attemptId }));
  });

  it("closes only a reservation aborted before transport", async () => {
    const { port, rpc } = mockDb(true);
    expect(await port.reserveAttempt({ requestId, attemptId,
      purpose: "ai_analysis", provider: "fixture-provider",
      model: "fixture-model", promptVersion: "map-v1",
      promptDigest: "d".repeat(64) })).toBe(true);
    expect(await port.closeWithoutDispatch({ requestId, attemptId })).toBe(true);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "reserve_gate3_analysis_attempt",
      "close_gate3_analysis_attempt_without_dispatch"]);
  });

  it("keeps unknown dispatch and cost visible only as private numeric counts", async () => {
    const { port, rpc } = mockDb({ reservedCount: 0,
      unknownDispatchCount: 1, terminalCount: 1, noDispatchCount: 0,
      knownCostMicros: 91, costUnknownCount: 1, totalCostMicros: null });
    expect(await port.readAttemptSummary(requestId)).toEqual({
      reservedCount: 0, unknownDispatchCount: 1, terminalCount: 1,
      noDispatchCount: 0, knownCostMicros: 91, costUnknownCount: 1,
      totalCostMicros: null });
    expect(rpc).toHaveBeenCalledWith("read_gate3_analysis_attempt_summary",
      { supplied_request_id: requestId });
  });

  it("withholds mismatched operation, invalid metrics and database errors", async () => {
    const { port, rpc } = mockDb(true);
    expect(await port.writeAttempt({ ...row,
      operationId: "a9990000-0000-4000-8000-000000000006" })).toBe(false);
    expect(await port.writeAttempt({ ...row, costMicros: -1 })).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    const failing = mockDb(null, new Error("database unavailable"));
    await expect(failing.port.reserveAttempt(row)).rejects.toThrow(
      "database unavailable");
  });
});
