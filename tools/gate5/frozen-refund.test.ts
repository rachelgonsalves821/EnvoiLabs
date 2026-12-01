import { describe, expect, it } from "vitest";
import { priceMarketplaceStudy, unfilledSlotRefund } from
  "../../packages/core/src/index.js";

describe("fictional ten-slot refund direction", () => {
  it("uses ten frozen purchased slots and rejects a changed quote total", () => {
    const quoted = priceMarketplaceStudy({ coreQuestionCount: 5,
      respondentCount: 10, unitPriceCents: 200,
      rewardPerQuestionCents: 100 });
    expect(quoted.totalCents).toBe(10_000);

    // Two purchased slots remain unfilled after the reviewed deadline snapshot.
    const frozen = { coreQuestionCount: 5, respondentCount: 10,
      unitPriceCents: 200, totalCents: quoted.totalCents,
      pricingConfigVersion: 101 } as const;
    expect(unfilledSlotRefund(frozen, 8, 0)).toEqual({
      missingSlots: 2, newRefundSlots: 2, refundCents: 2_000,
      pricingConfigVersion: 101,
    });
    expect(unfilledSlotRefund(frozen, 8, 1)).toMatchObject({
      newRefundSlots: 1, refundCents: 1_000,
    });
    expect(unfilledSlotRefund(frozen, 8, 2).refundCents).toBe(0);
    expect(() => unfilledSlotRefund({ ...frozen, totalCents: 11_000 },
      8, 0)).toThrow(RangeError);
  });
});
