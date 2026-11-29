import { describe, expect, it, vi } from "vitest";
import { reserveGate2TestWebhookReads } from "./gate2-test-webhook-budget";

describe("TEST webhook provider-read reservation", () => {
  it("reserves only the route's worst-case provider GET count", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    expect(await reserveGate2TestWebhookReads({ rpc }, "stripe", 3)).toBe(true);
    expect(await reserveGate2TestWebhookReads({ rpc }, "stripe", 6)).toBe(true);
    expect(await reserveGate2TestWebhookReads({ rpc }, "tremendous", 3)).toBe(true);
    expect(rpc.mock.calls.map(([name, args]) => [name, args])).toEqual([
      ["reserve_gate2_test_webhook_provider_reads",
        { supplied_provider: "stripe", supplied_reads: 3 }],
      ["reserve_gate2_test_webhook_provider_reads",
        { supplied_provider: "stripe", supplied_reads: 6 }],
      ["reserve_gate2_test_webhook_provider_reads",
        { supplied_provider: "tremendous", supplied_reads: 3 }],
    ]);
  });

  it("fails closed on denial, database error and transport failure", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: true, error: { code: "08000" } })
      .mockRejectedValueOnce(new Error("synthetic outage"));
    const client = { rpc };
    expect(await reserveGate2TestWebhookReads(client, "stripe", 3)).toBe(false);
    expect(await reserveGate2TestWebhookReads(client, "stripe", 3)).toBe(false);
    expect(await reserveGate2TestWebhookReads(client, "stripe", 3)).toBe(false);
  });
});
