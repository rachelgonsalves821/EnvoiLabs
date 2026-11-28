import { describe, expect, it, vi } from "vitest";
import { retryExistingPayouts } from "../src/payout.js";

const reservation = {
  id: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  respondentId: "00000000-0000-4000-8000-000000000003",
  recipientId: "00000000-0000-4000-8000-000000000001",
  productId: "synthetic-visa", amountCents: 500,
  state: "pending" as const, providerOrderId: null,
};
const order = { id: "test-order", eventId: "test-event",
  recipientId: reservation.recipientId, productId: reservation.productId,
  amountCents: reservation.amountCents, status: "ordered" as const,
  observedAt: "2026-11-28T12:00:00.000Z" };

function setup() {
  const db = {
    claimNextRetry: vi.fn().mockResolvedValueOnce({ leaseId: "lease-1",
      reservation }).mockResolvedValue(null),
    finishRetry: vi.fn().mockResolvedValue(true),
    claimIssuer: vi.fn().mockResolvedValue(true),
    claimProviderCreate: vi.fn().mockResolvedValue(false),
    recordOrder: vi.fn().mockResolvedValue(undefined),
  };
  const provider = { getOrderByKey: vi.fn().mockResolvedValue(null),
    createOrder: vi.fn().mockResolvedValue(undefined) };
  return { db, provider };
}

describe("existing payout retry", () => {
  it("keeps an uncertain create pending without another provider order", async () => {
    const { db, provider } = setup();
    expect(await retryExistingPayouts(db, provider, 2)).toBe(1);
    expect(provider.getOrderByKey).toHaveBeenCalledWith(
      `gate2-payout:${reservation.id}`, { recipientId: reservation.recipientId,
        productId: reservation.productId, amountCents: reservation.amountCents });
    expect(provider.createOrder).not.toHaveBeenCalled();
    expect(db.claimProviderCreate).not.toHaveBeenCalled();
    expect(db.recordOrder).not.toHaveBeenCalled();
    expect(db.finishRetry).toHaveBeenCalledWith("lease-1", reservation.id,
      "unavailable");
  });

  it("recovers the same provider key and records only its observed state", async () => {
    const { db, provider } = setup();
    provider.getOrderByKey.mockResolvedValue(order);
    expect(await retryExistingPayouts(db, provider, 1)).toBe(1);
    expect(provider.createOrder).not.toHaveBeenCalled();
    expect(db.recordOrder).toHaveBeenCalledWith(reservation.id, order);
    expect(db.finishRetry).toHaveBeenCalledWith("lease-1", reservation.id,
      "ordered");
  });

  it("never turns provider outage into a delivered receipt", async () => {
    const { db, provider } = setup();
    provider.getOrderByKey.mockRejectedValue(new Error("outage"));
    expect(await retryExistingPayouts(db, provider, 1)).toBe(1);
    expect(db.recordOrder).not.toHaveBeenCalled();
    expect(db.finishRetry).toHaveBeenCalledWith("lease-1", reservation.id,
      "unavailable");
  });

  it("does not read or create for a terminal payout", async () => {
    const { db, provider } = setup();
    db.claimNextRetry.mockReset().mockResolvedValueOnce({ leaseId: "lease-1",
      reservation: { ...reservation, state: "delivered", providerOrderId: order.id } });
    expect(await retryExistingPayouts(db, provider, 1)).toBe(1);
    expect(provider.getOrderByKey).not.toHaveBeenCalled();
    expect(db.finishRetry).toHaveBeenCalledWith("lease-1", reservation.id,
      "delivered");
  });
});
