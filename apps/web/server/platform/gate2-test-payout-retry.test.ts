import { describe, expect, it, vi } from "vitest";
import { createGate2TestPayoutRetryDatabase,
  runGate2TestPayoutRetry } from "./gate2-test-payout-retry";

const payoutId = "00000000-0000-4000-8000-000000000001";
const leaseId = "00000000-0000-4000-8000-000000000002";
const respondentId = "00000000-0000-4000-8000-000000000003";
const frozen = { id: payoutId, sessionId: null,
  respondentId, recipientId: payoutId, productId: "synthetic-visa",
  amountCents: 500, state: "pending", providerOrderId: null };

describe("TEST payout retry adapter", () => {
  it("remains off without constructing a provider or touching the database", async () => {
    const client = { rpc: vi.fn() };
    expect(await runGate2TestPayoutRetry({ enabled: false,
      client: client as never, apiKey: "", limit: 1 })).toBe(0);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("parses the frozen lease and finishes with its exact identity", async () => {
    const client = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: { leaseId,
        reservation: frozen }, error: null })
      .mockResolvedValueOnce({ data: true, error: null }) };
    const db = createGate2TestPayoutRetryDatabase(client as never);
    expect(await db.claimNextRetry()).toEqual({ leaseId, reservation: frozen });
    expect(await db.finishRetry(leaseId, payoutId, "unavailable")).toBe(true);
    expect(client.rpc).toHaveBeenNthCalledWith(1,
      "claim_gate2_test_payout_retry");
    expect(client.rpc).toHaveBeenNthCalledWith(2,
      "finish_gate2_test_payout_retry", {
        supplied_lease_id: leaseId, supplied_payout_id: payoutId,
        supplied_outcome: "unavailable",
      });
  });

  it("rejects a changed recipient before provider lookup", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { leaseId,
      reservation: { ...frozen, recipientId: respondentId } }, error: null }) };
    await expect(createGate2TestPayoutRetryDatabase(client as never)
      .claimNextRetry()).rejects.toThrow("Invalid frozen payout retry reservation");
  });
});
