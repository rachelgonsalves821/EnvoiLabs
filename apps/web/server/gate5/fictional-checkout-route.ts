import { prepareStudyCheckout } from "@envoi-labs/services/checkout";
import { reconcilePaidStudyLaunch } from "@envoi-labs/services/paid-study";
import { QuoteV4Schema } from "@envoi-labs/contracts";
import type { NextRequest } from "next/server";
import { failure, input, reply } from "../auth/http";
import { appOrigin, requestSession, trustedClient } from "../auth/supabase";
import { createGate2CheckoutDatabase } from "../platform/gate2-checkout-db";
import { createGate2PaidStudyDatabase } from "../platform/gate2-paid-study-db";
import { fictionalCheckoutMode } from "./fictional-checkout-guard";
import { localFictionalCheckoutOrigin } from "./fictional-checkout-local";
import { fictionalCheckoutProvider } from "./fictional-checkout-provider";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function responseFor(origin: string, studyId: string, quote: {
  id: string; totalCents: number; currency: string; feasibility: unknown }) {
  const returnPath = `${origin}/app/studies/${encodeURIComponent(studyId)}/checkout-return`;
  return reply(200, { quoteId: quote.id, totalCents: quote.totalCents,
    currency: quote.currency, feasibility: quote.feasibility,
    simulationProvenance: "fictional",
    paymentLabel: "Payment simulated · No card charged",
    checkoutUrl: `${returnPath}?checkout=returned&quoteId=${quote.id}` });
}
function exactPreviewQuote(raw: unknown, studyId: string) {
  const parsed = QuoteV4Schema.safeParse(raw);
  if (!parsed.success || parsed.data.studyId !== studyId ||
    parsed.data.totalCents !== 10_000 || parsed.data.lineItems.length !== 1 ||
    parsed.data.lineItems[0]?.coreQuestionCount !== 5 ||
    parsed.data.lineItems[0]?.respondentCount !== 10 ||
    parsed.data.lineItems[0]?.unitPriceCents !== 200) return null;
  return parsed.data;
}

export async function handleFictionalCheckout(request: NextRequest,
  { params }: { params: Promise<{ studyId: string }> }) {
  const mode = fictionalCheckoutMode();
  if (!mode) return failure(404);
  const parsed = await input(request, 64 * 1024);
  if (parsed.error !== undefined) return failure(parsed.error);
  if (Object.keys(parsed.body).length !== 0) return failure(400);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  const authUserId = identity.data?.claims?.sub;
  if (identity.error || identity.data?.claims?.aal !== "aal2" || !authUserId)
    return session.commit(failure(403));
  const { studyId } = await params;
  if (!uuid.test(studyId)) return session.commit(failure(404));
  const { data: researcher, error } = await session.client.from("researchers")
    .select("id,organization_id").eq("auth_user_id", authUserId).maybeSingle();
  if (error) return session.commit(failure(503));
  if (!researcher) return session.commit(failure(403));
  const trusted = trustedClient();
  const origin = appOrigin();
  if (!trusted || !origin ||
    (mode === "preview" ? !origin.startsWith("https://") :
      origin !== localFictionalCheckoutOrigin)) return session.commit(failure(503));
  try {
    const db = createGate2CheckoutDatabase(trusted, {
      id: researcher.id, organizationId: researcher.organization_id, authUserId });
    const { data: currentStudy, error: studyError } = await trusted.from("studies")
      .select("state").eq("id", studyId)
      .eq("organization_id", researcher.organization_id).maybeSingle();
    if (studyError || !currentStudy) return session.commit(failure(503));
    if (currentStudy.state === "fielding") {
      const { data: receipt, error: receiptError } = await session.client.rpc(
        "read_gate2_current_researcher_receipt", { supplied_study_id: studyId });
      if (receiptError || !receipt || typeof receipt !== "object" ||
        Array.isArray(receipt) || receipt.studyId !== studyId ||
        receipt.simulationProvenance !== "fictional" ||
        receipt.paymentStatus !== "paid") return session.commit(failure(409));
      const quote = exactPreviewQuote(await db.readExistingQuote(studyId), studyId);
      if (!quote || quote.id !== receipt.quoteId ||
        quote.totalCents !== receipt.totalCents)
        return session.commit(failure(409));
      const { data: wave, error: waveError } = await trusted.rpc("create_gate2_paid_launch_wave", {
        supplied_study_id: studyId, supplied_quote_id: quote.id,
      });
      if (waveError || !wave || typeof wave !== "object" || Array.isArray(wave) ||
        !Number.isSafeInteger(wave.created) || (wave.created as number) < 0)
        return session.commit(failure(503));
      return session.commit(responseFor(origin, studyId, quote));
    }
    const scope = await db.readApprovedScope(studyId);
    if (!scope || scope.coreQuestionCount !== 5 || scope.targetRespondents !== 10)
      return session.commit(failure(409));
    const provider = fictionalCheckoutProvider(studyId,
      (quoteId) => db.readQuote(studyId, quoteId));
    const result = await prepareStudyCheckout(db, provider, studyId);
    if (result.status !== "ready")
      return session.commit(failure(result.status === "blocked" ? 409 : 503));
    if (!exactPreviewQuote(result.quote, studyId))
      return session.commit(failure(409));
    const { data: moved, error: moveError } = await trusted.from("studies")
      .update({ state: "awaiting_payment" }).eq("id", studyId)
      .eq("organization_id", researcher.organization_id)
      .eq("state", "brief_ready").select("id").maybeSingle();
    if (moveError) return session.commit(failure(503));
    if (!moved) {
      const { data: current, error: currentError } = await trusted.from("studies")
        .select("state").eq("id", studyId)
        .eq("organization_id", researcher.organization_id).maybeSingle();
      if (currentError || !current ||
        !["awaiting_payment", "fielding"].includes(current.state))
        return session.commit(failure(409));
    }
    const paid = await reconcilePaidStudyLaunch(createGate2PaidStudyDatabase(trusted),
      provider, studyId, result.quote.id);
    if (paid !== "launched") return session.commit(failure(paid === "unavailable" ? 503 : 409));
    const { data: wave, error: waveError } = await trusted.rpc("create_gate2_paid_launch_wave", {
      supplied_study_id: studyId, supplied_quote_id: result.quote.id,
    });
    if (waveError || !wave || typeof wave !== "object" || Array.isArray(wave) ||
      !Number.isSafeInteger(wave.created) || (wave.created as number) < 0)
      return session.commit(failure(503));
    return session.commit(responseFor(origin, studyId, result.quote));
  } catch { return session.commit(failure(503)); }
}
