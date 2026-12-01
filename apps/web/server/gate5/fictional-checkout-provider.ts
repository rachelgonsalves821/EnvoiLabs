import { QuoteV4Schema, type QuoteV4 } from "@envoi-labs/contracts";
import type { CheckoutProvider, CheckoutSession } from "@envoi-labs/services/checkout";
import type { PaidCheckoutProvider } from "@envoi-labs/services/paid-study";

const prefix = "cs_test_fictional_";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const checkoutId = (quoteId: string) => `${prefix}${quoteId}`;
const quoteIdOf = (id: string) => {
  const value = id.startsWith(prefix) ? id.slice(prefix.length) : "";
  if (!uuid.test(value) || checkoutId(value) !== id) throw new Error("Unknown fictional checkout");
  return value;
};

/** Its Stripe-shaped URL is consumed only by the core identity validator, never returned to a browser. */
export function fictionalCheckoutProvider(studyId: string,
  readQuote: (quoteId: string) => Promise<unknown>): CheckoutProvider & PaidCheckoutProvider {
  const getQuote = async (id: string) => {
    const parsed = QuoteV4Schema.safeParse(await readQuote(quoteIdOf(id)));
    if (!parsed.success || parsed.data.studyId !== studyId ||
      checkoutId(parsed.data.id) !== id) throw new Error("Fictional checkout quote changed");
    return parsed.data;
  };
  const session = (quote: QuoteV4): CheckoutSession => ({
    id: checkoutId(quote.id), studyId: quote.studyId, quoteId: quote.id,
    pricingConfigVersion: quote.pricingConfigVersion, amountCents: quote.totalCents,
    currency: quote.currency, status: "open",
    url: `https://checkout.stripe.com/c/pay/${checkoutId(quote.id)}`,
    simulationProvenance: "fictional",
  });
  return {
    simulationProvenance: "fictional",
    async create(_key, quote) { return session(quote); },
    async get(id) { return session(await getQuote(id)); },
    async getCheckout(id) {
      const quote = await getQuote(id);
      return { id, eventId: `fictional-paid:${id}`, studyId,
        quoteId: quote.id, pricingConfigVersion: quote.pricingConfigVersion,
        amountCents: quote.totalCents, currency: quote.currency, status: "paid",
        refundedCents: 0, observedAt: new Date().toISOString(),
        simulationProvenance: "fictional" };
    },
  };
}
