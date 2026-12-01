import "@envoi-labs/ui/styles.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireResearcher } from "../../../../../../server/auth/identity";
import { previewFictionalMoneyWithheld } from "../../../../../../server/gate5/fictional-preview";
import { fictionalCheckoutAllowed, fictionalCheckoutRequested } from
  "../../../../../../server/gate5/fictional-checkout-guard";
import { CheckoutReturnStatus } from "./status";

export const metadata: Metadata = { title: "Checkout status | Envoi Labs" };

export default async function CheckoutReturnPage({ params, searchParams }: {
  params: Promise<{ studyId: string }>;
  searchParams: Promise<{ checkout?: string; quoteId?: string }>;
}) {
  if (process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true") notFound();
  if (fictionalCheckoutRequested() && !fictionalCheckoutAllowed()) notFound();
  await requireResearcher();
  if (previewFictionalMoneyWithheld()) notFound();
  const { studyId } = await params;
  const { checkout, quoteId } = await searchParams;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  if (!uuid.test(studyId) || !quoteId || !uuid.test(quoteId)
    || (checkout !== "returned" && checkout !== "cancelled")) notFound();
  return <main id="checkout-status">
    <CheckoutReturnStatus studyId={studyId} quoteId={quoteId}
      returnKind={checkout} fictionalFlow={fictionalCheckoutAllowed()} />
  </main>;
}
