const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function currentFictionalReceipt(value: unknown, studyId: string): boolean {
  return record(value) && value.studyId === studyId
    && value.simulationProvenance === "fictional";
}

/** A current receipt can describe fictional settlement without implying a Stripe refund. */
export function fictionalRefundLabel(value: unknown, studyId: string): string | null {
  if (!currentFictionalReceipt(value, studyId) || !record(value)
    || !record(value.refund)) return null;
  const refund = value.refund;
  if (refund.simulationProvenance !== "fictional" || refund.status !== "succeeded"
    || !Number.isSafeInteger(refund.purchasedSlots)
    || !Number.isSafeInteger(refund.fulfilledSlots)
    || !Number.isSafeInteger(refund.unfilledSlots)
    || !Number.isSafeInteger(refund.slotPriceCents)
    || !Number.isSafeInteger(refund.amountCents)
    || (refund.purchasedSlots as number) < 10
    || (refund.fulfilledSlots as number) < 0
    || (refund.unfilledSlots as number) < 1
    || (refund.slotPriceCents as number) < 1
    || (refund.amountCents as number) < 1
    || refund.purchasedSlots !== (refund.fulfilledSlots as number) + (refund.unfilledSlots as number)
    || refund.amountCents !== (refund.unfilledSlots as number) * (refund.slotPriceCents as number))
    return null;
  const slots = refund.unfilledSlots as number;
  return `Fictional refund recorded: $${((refund.amountCents as number) / 100).toFixed(2)} ` +
    `for ${slots} unfilled respondent ${slots === 1 ? "slot" : "slots"}.`;
}
