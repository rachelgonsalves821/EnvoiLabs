import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CheckoutReturnPage from
  "../app/(researcher)/app/studies/[studyId]/checkout-return/page";
import { currentReceiptView, readCurrentCheckoutReceipt } from
  "../app/(researcher)/app/studies/[studyId]/checkout-return/receipt";
import { checkoutReturnCopy } from
  "../app/(researcher)/app/studies/[studyId]/checkout-return/status-copy";

vi.mock("./auth/identity", () => ({ requireResearcher: vi.fn(async () => ({})) }));
vi.mock("./gate5/fictional-preview", () => ({ previewFictionalMoneyWithheld: vi.fn(() => false) }));

const studyId = "11111111-1111-4111-8111-111111111111";
const quoteId = "22222222-2222-4222-8222-222222222222";
const receipt = { studyId, quoteId, totalCents: 10_000, currency: "usd",
  paymentStatus: "checkout_created", simulationProvenance: "unverified" };
afterEach(() => { vi.unstubAllEnvs(); });

function response(body: unknown, status = 200, cacheControl = "private, no-store") {
  return new Response(JSON.stringify(body), { status,
    headers: { "content-type": "application/json", "cache-control": cacheControl } });
}

describe("Checkout return and reload", () => {
  it("labels only a current fictional paid receipt and never implies a provider redirect", () => {
    const fictional = { ...receipt, currency: "usd" as const,
      paymentStatus: "paid" as const,
      simulationProvenance: "fictional" as const };
    const shown = checkoutReturnCopy(true, "returned", fictional);
    expect(shown.heading).toBe("Fictional checkout receipt");
    expect(shown.introduction).not.toContain("TEST checkout");
    expect(shown.simulatedPaid).toBe("Payment simulated · No card charged");
    expect(checkoutReturnCopy(true, "returned", { ...fictional,
      paymentStatus: "checkout_created" }).simulatedPaid).toBeNull();
    expect(checkoutReturnCopy(true, "returned", { ...fictional,
      simulationProvenance: "unverified" }).sourceValid).toBe(false);
    expect(checkoutReturnCopy(false, "returned", null).introduction)
      .toContain("You returned from TEST checkout.");
  });
  it("renders a neutral loading page on the exact fictional preview deployment", async () => {
    for (const [key, value] of Object.entries({
      ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED: "true",
      ENVOI_GATE5_FICTIONAL_WALKTHROUGH: "true",
      ENVOI_GATE5_ISOLATION_APPROVED: "true",
      ENVOI_GATE2_TEST_CHECKOUT_ENABLED: "true",
      ENVOI_GATE5_FICTIONAL_PROJECT_REF: "qmbmyqistkgbkanizmaz",
      ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF: "production-project-ref",
      SUPABASE_URL: "https://qmbmyqistkgbkanizmaz.supabase.co",
      VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "prj_fixture",
      ENVOI_GATE5_APPROVED_VERCEL_PROJECT_ID: "prj_fixture",
      VERCEL_DEPLOYMENT_ID: "dpl_fixture",
      ENVOI_GATE5_APPROVED_DEPLOYMENT_ID: "dpl_fixture",
      VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
      ENVOI_GATE5_APPROVED_COMMIT_SHA: "a".repeat(40),
      VERCEL_URL: "labs.example.test", ENVOI_APP_ORIGIN: "https://labs.example.test",
      STRIPE_TEST_SECRET_KEY: "", STRIPE_TEST_WEBHOOK_SECRET: "",
    })) vi.stubEnv(key, value);
    const html = renderToStaticMarkup(await CheckoutReturnPage({
      params: Promise.resolve({ studyId }),
      searchParams: Promise.resolve({ checkout: "returned", quoteId }),
    }));
    expect(html).toContain("Fictional checkout receipt");
    expect(html).toContain("Reading the current private receipt");
    expect(html).not.toContain("You returned from TEST checkout");
    expect(html).not.toContain("Payment simulated · No card charged");
  });
  it("shows no prior amount or status while a new quote identity is loading", () => {
    const prior = { studyId, quoteId, state: "ready" as const,
      receipt: receipt as NonNullable<ReturnType<typeof currentReceiptView>["receipt"]> };
    expect(currentReceiptView(prior, studyId, quoteId)).toMatchObject({
      state: "ready", receipt });
    expect(currentReceiptView(prior, studyId, "33333333-3333-4333-8333-333333333333"))
      .toEqual({ state: "loading", receipt: null });
    expect(currentReceiptView(prior, "44444444-4444-4444-8444-444444444444", quoteId))
      .toEqual({ state: "loading", receipt: null });
  });
  it("does not expose the return page while TEST checkout is disabled", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "false");
    await expect(CheckoutReturnPage({ params: Promise.resolve({ studyId }),
      searchParams: Promise.resolve({ checkout: "returned", quoteId }) })).rejects.toThrow();
  });

  it("shows returned and cancelled links as unconfirmed until a fresh receipt arrives", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    for (const checkout of ["returned", "cancelled"] as const) {
      const html = renderToStaticMarkup(await CheckoutReturnPage({
        params: Promise.resolve({ studyId }), searchParams: Promise.resolve({ checkout, quoteId }),
      }));
      expect(html).toContain(checkout === "returned"
        ? "You returned from TEST checkout." : "You left TEST checkout.");
      expect(html).toContain("The return link does not confirm payment.");
      expect(html).toContain("Reading the current private receipt");
      expect(html).not.toContain("Recorded payment status: paid");
    }
  });

  it("rereads the private receipt after return and reload, without inferring payment from the redirect", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(response(receipt))
      .mockResolvedValueOnce(response({ ...receipt, paymentStatus: "paid" }));
    const first = await readCurrentCheckoutReceipt(studyId, quoteId, request);
    expect(first?.paymentStatus).toBe("checkout_created");
    const afterReload = await readCurrentCheckoutReceipt(studyId, quoteId, request);
    expect(afterReload?.paymentStatus).toBe("paid");
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith(`/api/researcher/studies/${studyId}/receipt`,
      expect.objectContaining({ cache: "no-store", credentials: "same-origin",
        redirect: "error" }));
  });

  it("withholds mismatched, unprivileged or cacheable receipts after either return URL", async () => {
    for (const result of [
      response({ ...receipt, studyId: quoteId }),
      response({ ...receipt, quoteId: studyId, paymentStatus: "paid" }),
      response({ ...receipt, paymentStatus: "settled" }),
      response(receipt, 403), response(receipt, 404),
      response(receipt, 200, "public, max-age=60"),
    ]) expect(await readCurrentCheckoutReceipt(studyId, quoteId,
      vi.fn().mockResolvedValue(result))).toBeNull();
  });

  it("does not open a return page without the frozen quote identity", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    await expect(CheckoutReturnPage({ params: Promise.resolve({ studyId }),
      searchParams: Promise.resolve({ checkout: "returned" }) })).rejects.toThrow();
  });
});
