import { NextRequest } from "next/server";
import { QuoteV4Schema } from "@envoi-labs/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/[studyId]/checkout/route";
import { POST as fictionalPost } from
  "../app/api/researcher/studies/[studyId]/checkout/fictional/route";
import { POST as reconcilePost } from
  "../app/api/researcher/studies/[studyId]/checkout/reconcile/route";
import { POST as refundPost } from
  "../app/api/researcher/studies/[studyId]/refund/route";
import { POST as webhookPost } from "../app/api/webhooks/stripe-test/route";
import { POST as refundWebhookPost } from "../app/api/webhooks/stripe-test-refund/route";

const { getClaims, membership, prepare, makeDb, makeProvider, isolated,
  trusted, fictionalProvider, reconcile, paidDb, sessionRpc } = vi.hoisted(() => ({
  getClaims: vi.fn(), membership: vi.fn(), prepare: vi.fn(),
  makeDb: vi.fn(), makeProvider: vi.fn(), isolated: vi.fn(),
  trusted: vi.fn((): unknown => ({})), fictionalProvider: vi.fn(),
  reconcile: vi.fn(), paidDb: vi.fn(),
  sessionRpc: vi.fn(),
}));
vi.mock("./auth/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("./auth/supabase")>(),
  requestSession: () => ({ client: {
    auth: { getClaims }, from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: membership,
      eq: () => ({ maybeSingle: membership }),
    }) }) }),
    rpc: sessionRpc,
  }, commit: (response: Response) => response }),
  trustedClient: trusted,
}));
vi.mock("./platform/gate2-checkout-db", () => ({ createGate2CheckoutDatabase: makeDb }));
vi.mock("./platform/gate2-stripe-test", () => ({ createStripeTestCheckoutProvider: makeProvider }));
vi.mock("./gate5/fictional-checkout-provider", () =>
  ({ fictionalCheckoutProvider: fictionalProvider }));
vi.mock("./platform/gate2-paid-study-db", () =>
  ({ createGate2PaidStudyDatabase: paidDb }));
vi.mock("@envoi-labs/services/paid-study", () =>
  ({ reconcilePaidStudyLaunch: reconcile }));
vi.mock("./platform/gate2-test-provider-isolation", () =>
  ({ gate2TestProviderIsolated: isolated }));
vi.mock("@envoi-labs/services/checkout", () => ({ prepareStudyCheckout: prepare }));

const origin = "https://labs.example.test";
const studyId = "11111111-1111-4111-8111-111111111111";
const quoteId = "22222222-2222-4222-8222-222222222222";
function post(body: unknown = {}, requestOrigin = origin) {
  return POST(new NextRequest(`${origin}/api/researcher/studies/${studyId}/checkout`, {
    method: "POST", body: JSON.stringify(body),
    headers: { origin: requestOrigin, "content-type": "application/json" },
  }), { params: Promise.resolve({ studyId }) });
}
function postFictional(body: unknown = {}, requestOrigin = origin) {
  return fictionalPost(new NextRequest(`${origin}/api/researcher/studies/${studyId}/checkout/fictional`, {
    method: "POST", body: JSON.stringify(body),
    headers: { origin: requestOrigin, "content-type": "application/json" },
  }), { params: Promise.resolve({ studyId }) });
}

beforeEach(() => { isolated.mockReturnValue(true); trusted.mockReturnValue({}); });
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

function preview() {
  for (const [key, value] of Object.entries({
    ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED: "true",
    ENVOI_GATE5_FICTIONAL_WALKTHROUGH: "true",
    ENVOI_GATE5_ISOLATION_APPROVED: "true",
    ENVOI_GATE2_TEST_CHECKOUT_ENABLED: "true",
    ENVOI_GATE2_TEST_WEBHOOK_ENABLED: "false",
    ENVOI_GATE2_TEST_REFUND_ENABLED: "false",
    STRIPE_TEST_SECRET_KEY: "",
    STRIPE_TEST_WEBHOOK_SECRET: "",
    ENVOI_GATE5_FICTIONAL_PROJECT_REF: "qmbmyqistkgbkanizmaz",
    ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF: "production-project-ref",
    SUPABASE_URL: "https://qmbmyqistkgbkanizmaz.supabase.co",
    VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "prj_fixture",
    ENVOI_GATE5_APPROVED_VERCEL_PROJECT_ID: "prj_fixture",
    VERCEL_DEPLOYMENT_ID: "dpl_fixture",
    ENVOI_GATE5_APPROVED_DEPLOYMENT_ID: "dpl_fixture",
    VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
    ENVOI_GATE5_APPROVED_COMMIT_SHA: "a".repeat(40),
    VERCEL_URL: "labs.example.test", ENVOI_APP_ORIGIN: origin,
  })) vi.stubEnv(key, value);
  trusted.mockReturnValue({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { state: "brief_ready" }, error: null }),
    }) }) }) }),
  });
}

function previewQuote() {
  const example = (QuoteV4Schema.meta()?.examples as unknown[])[0] as
    Record<string, unknown>;
  const feasibility = example.feasibility as Record<string, unknown>;
  return QuoteV4Schema.parse({ ...example, id: quoteId, studyId,
    feasibility: { ...feasibility, studyId } });
}

describe("disabled test-mode researcher checkout route", () => {
  it("denies a wrong preview project before auth or either provider", async () => {
    preview();
    vi.stubEnv("SUPABASE_URL", "https://other.supabase.co");
    expect((await postFictional()).status).toBe(404);
    expect(getClaims).not.toHaveBeenCalled();
    expect(trusted).not.toHaveBeenCalled();
    expect(makeProvider).not.toHaveBeenCalled();
    expect(fictionalProvider).not.toHaveBeenCalled();
  });

  it("makes every real Stripe entrypoint unavailable even if its own flag is on", async () => {
    preview();
    vi.stubEnv("ENVOI_GATE2_TEST_REFUND_ENABLED", "true");
    vi.stubEnv("ENVOI_GATE2_TEST_WEBHOOK_ENABLED", "true");
    const request = new NextRequest(`${origin}/api/fictional`, { method: "POST" });
    const params = { params: Promise.resolve({ studyId }) };
    expect((await post()).status).toBe(404);
    expect((await reconcilePost(request, params)).status).toBe(404);
    expect((await refundPost(request, params)).status).toBe(404);
    expect((await webhookPost(request)).status).toBe(404);
    expect((await refundWebhookPost(request)).status).toBe(404);
    expect(makeProvider).not.toHaveBeenCalled();
    expect(trusted).not.toHaveBeenCalled();
  });

  it("keeps the direct Checkout route off when its TEST switch is off", async () => {
    preview();
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "false");
    expect((await post()).status).toBe(404);
    expect((await postFictional()).status).toBe(404);
    expect(getClaims).not.toHaveBeenCalled();
    expect(makeProvider).not.toHaveBeenCalled();
  });

  it("requires current MFA, membership, and exact fictional scope before preparing money", async () => {
    preview();
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: quoteId,
      aal: "aal1" } }, error: null });
    expect((await postFictional()).status).toBe(403);
    getClaims.mockResolvedValue({ data: { claims: { sub: quoteId,
      aal: "aal2" } }, error: null });
    membership.mockResolvedValueOnce({ data: null, error: null });
    expect((await postFictional()).status).toBe(403);
    membership.mockResolvedValue({ data: { id: quoteId,
      organization_id: studyId }, error: null });
    makeDb.mockReturnValue({ readApprovedScope: vi.fn()
      .mockResolvedValue({ coreQuestionCount: 4, targetRespondents: 10 }) });
    expect((await postFictional()).status).toBe(409);
    expect(prepare).not.toHaveBeenCalled();
    expect(fictionalProvider).not.toHaveBeenCalled();
    expect(makeProvider).not.toHaveBeenCalled();
  });

  it("launches only a marked fictional quote and returns a local labelled receipt", async () => {
    preview();
    getClaims.mockResolvedValue({ data: { claims: { sub: quoteId, aal: "aal2" } }, error: null });
    membership.mockResolvedValue({ data: { id: quoteId,
      organization_id: studyId }, error: null });
    const move = vi.fn().mockResolvedValue({ data: { id: studyId }, error: null });
    const client = { from: vi.fn(() => ({
      update: () => ({ eq: () => ({ eq: () => ({ eq: () => ({
        select: () => ({ maybeSingle: move }),
      }) }) }) }),
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () =>
        ({ data: { state: "brief_ready" }, error: null }) }) }) }),
    })), rpc: vi.fn().mockResolvedValue({ data: { created: 10 }, error: null }) };
    trusted.mockReturnValue(client);
    makeDb.mockReturnValue({ readQuote: vi.fn(), readApprovedScope: vi.fn()
      .mockResolvedValue({ coreQuestionCount: 5, targetRespondents: 10 }) });
    fictionalProvider.mockReturnValue({ simulationProvenance: "fictional" });
    paidDb.mockReturnValue({});
    prepare.mockResolvedValue({ status: "ready", quote: previewQuote() });
    reconcile.mockResolvedValue("launched");
    const response = await postFictional();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ quoteId,
      paymentLabel: "Payment simulated · No card charged",
      simulationProvenance: "fictional",
      checkoutUrl: `${origin}/app/studies/${studyId}/checkout-return?checkout=returned&quoteId=${quoteId}` });
    expect(makeProvider).not.toHaveBeenCalled();
    expect(reconcile).toHaveBeenCalledOnce();
  });

  it("recovers a lost response from the current private fictional receipt without a new event", async () => {
    preview();
    getClaims.mockResolvedValue({ data: { claims: { sub: quoteId, aal: "aal2" } }, error: null });
    membership.mockResolvedValue({ data: { id: quoteId,
      organization_id: studyId }, error: null });
    const wave = vi.fn().mockResolvedValue({ data: { created: 0 }, error: null });
    trusted.mockReturnValue({ rpc: wave, from: () => ({ select: () => ({ eq: () => ({
      eq: () => ({ maybeSingle: async () => ({
        data: { state: "fielding" }, error: null,
      }) }),
    }) }) }) });
    sessionRpc.mockResolvedValue({ data: { studyId, quoteId,
      totalCents: 10_000, paymentStatus: "paid",
      simulationProvenance: "fictional" }, error: null });
    makeDb.mockReturnValue({ readExistingQuote: vi.fn().mockResolvedValue(previewQuote()) });
    expect((await postFictional()).status).toBe(200);
    expect(wave).toHaveBeenCalledWith("create_gate2_paid_launch_wave", {
      supplied_study_id: studyId, supplied_quote_id: quoteId });
    expect(prepare).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
    wave.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    const unavailable = await postFictional();
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
    expect(await unavailable.json()).toEqual({ ok: false });
    sessionRpc.mockResolvedValueOnce({ data: { studyId,
      quoteId: "33333333-3333-4333-8333-333333333333",
      totalCents: 10_000, paymentStatus: "paid",
      simulationProvenance: "fictional" }, error: null });
    expect((await postFictional()).status).toBe(409);
    expect(wave).toHaveBeenCalledTimes(2);
    sessionRpc.mockResolvedValueOnce({ data: { studyId, quoteId,
      totalCents: 10_000, paymentStatus: "paid",
      simulationProvenance: "unverified" }, error: null });
    expect((await postFictional()).status).toBe(409);
    expect(wave).toHaveBeenCalledTimes(2);
    const retry = await postFictional();
    expect(retry.status).toBe(200);
    expect((await retry.json()).paymentLabel).toBe("Payment simulated · No card charged");
    expect(wave).toHaveBeenCalledTimes(3);
    expect(wave).toHaveBeenNthCalledWith(3, "create_gate2_paid_launch_wave", {
      supplied_study_id: studyId, supplied_quote_id: quoteId });
    expect(prepare).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
    expect(fictionalProvider).not.toHaveBeenCalled();
    expect(makeProvider).not.toHaveBeenCalled();
  });
  it("denies a flagged route outside the isolated provider project", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    isolated.mockReturnValue(false);
    expect((await post()).status).toBe(503);
    expect(getClaims).not.toHaveBeenCalled();
    expect(makeProvider).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });
  it("denies use until explicitly enabled and rejects cross-origin input", async () => {
    expect((await post()).status).toBe(404);
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    expect((await post({}, "https://other.example.test")).status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("requires MFA and researcher membership before provider setup", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    vi.stubEnv("STRIPE_TEST_SECRET_KEY", "sk_test_fixture");
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: quoteId, aal: "aal1" } }, error: null });
    expect((await post()).status).toBe(403);
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: quoteId, aal: "aal2" } }, error: null });
    membership.mockResolvedValueOnce({ data: null, error: null });
    expect((await post()).status).toBe(403);
    expect(makeProvider).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("returns only a private quote summary and exact test checkout URL", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    vi.stubEnv("STRIPE_TEST_SECRET_KEY", "sk_test_fixture");
    getClaims.mockResolvedValue({ data: { claims: { sub: quoteId, aal: "aal2" } }, error: null });
    membership.mockResolvedValue({ data: { id: quoteId, organization_id: studyId }, error: null });
    makeDb.mockReturnValue({});
    makeProvider.mockReturnValue({});
    const feasibility = { basis: "insufficient_history", fillHours: null };
    prepare.mockResolvedValue({ status: "ready", quote: {
      id: quoteId, totalCents: 10_000, currency: "usd", feasibility },
    checkout: { url: "https://checkout.stripe.com/c/pay/cs_test_fixture" } });
    const result = await post();
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ quoteId, totalCents: 10_000,
      currency: "usd", feasibility,
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_fixture" });
    expect(makeDb).toHaveBeenCalledWith({}, {
      id: quoteId, organizationId: studyId, authUserId: quoteId });
    expect(makeProvider).toHaveBeenCalledWith({ secretKey: "sk_test_fixture",
      successUrl: `${origin}/app/studies/${studyId}/checkout-return?checkout=returned`,
      cancelUrl: `${origin}/app/studies/${studyId}/checkout-return?checkout=cancelled` });
    expect(prepare).toHaveBeenCalledWith({}, {}, studyId);
    prepare.mockResolvedValueOnce({ status: "blocked" });
    expect((await post()).status).toBe(409);
    expect((await post({ quoteId })).status).toBe(400);
  });
});
