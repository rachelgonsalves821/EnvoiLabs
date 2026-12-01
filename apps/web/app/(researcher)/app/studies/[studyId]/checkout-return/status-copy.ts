import type { CheckoutReceipt } from "./receipt";

export function checkoutReturnCopy(fictionalFlow: boolean,
  returnKind: "returned" | "cancelled", receipt: CheckoutReceipt | null) {
  if (fictionalFlow) return {
    heading: "Fictional checkout receipt",
    introduction: "This link does not confirm a payment. Read the current private receipt below.",
    simulatedPaid: receipt?.simulationProvenance === "fictional" &&
      receipt.paymentStatus === "paid" ? "Payment simulated · No card charged" : null,
    sourceValid: receipt?.simulationProvenance === "fictional",
  };
  return {
    heading: "TEST checkout status",
    introduction: `${returnKind === "cancelled" ? "You left" : "You returned from"} TEST checkout. The return link does not confirm payment.`,
    simulatedPaid: null,
    sourceValid: true,
  };
}
