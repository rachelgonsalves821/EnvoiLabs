import { expect, it } from "vitest";
import { currentFictionalReceipt, fictionalRefundLabel } from
  "../../app/(researcher)/app/studies/[studyId]/fictional-refund-label";

const studyId = "a9700000-0000-4000-8000-000000000001";
const receipt = { studyId, simulationProvenance: "fictional",
  refund: { status: "succeeded", simulationProvenance: "fictional",
    purchasedSlots: 12, fulfilledSlots: 11, unfilledSlots: 1,
    slotPriceCents: 1000, amountCents: 1000 } };

it("labels only the current fictional one-slot refund as a fictional $10 result", () => {
  expect(fictionalRefundLabel(receipt, studyId)).toBe(
    "Fictional refund recorded: $10.00 for 1 unfilled respondent slot.");
  expect(fictionalRefundLabel({ ...receipt, refund: { ...receipt.refund,
    purchasedSlots: 13, fulfilledSlots: 11, unfilledSlots: 2,
    amountCents: 2000 } }, studyId)).toBe(
    "Fictional refund recorded: $20.00 for 2 unfilled respondent slots.");
});

it("withholds the label without a matching current fictional settled receipt", () => {
  for (const value of [
    null,
    { ...receipt, studyId: "another-study" },
    { ...receipt, simulationProvenance: "unverified" },
    { ...receipt, refund: { ...receipt.refund, simulationProvenance: "unverified" } },
    { ...receipt, refund: { ...receipt.refund, status: "reserved" } },
    { ...receipt, refund: { ...receipt.refund, status: "pending" } },
    { ...receipt, refund: { ...receipt.refund, amountCents: 12000 } },
    { ...receipt, refund: null },
  ]) expect(fictionalRefundLabel(value, studyId)).toBeNull();
  expect(currentFictionalReceipt(receipt, studyId)).toBe(true);
  expect(currentFictionalReceipt({ ...receipt, simulationProvenance: "unverified" }, studyId))
    .toBe(false);
  expect(currentFictionalReceipt({ ...receipt, studyId: "another-study" }, studyId))
    .toBe(false);
  expect(currentFictionalReceipt(null, studyId)).toBe(false);
});
