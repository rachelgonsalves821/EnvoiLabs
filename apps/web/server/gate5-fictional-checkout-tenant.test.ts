import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/[studyId]/checkout/fictional/route";

const calls = vi.hoisted(() => ({
  getClaims: vi.fn(), trusted: vi.fn(), prepare: vi.fn(),
  checkoutDb: vi.fn(), fictionalProvider: vi.fn(), reconcile: vi.fn(),
  paidDb: vi.fn(),
}));
vi.mock("./auth/supabase", async (original) => ({
  ...await original<typeof import("./auth/supabase")>(),
  requestSession: () => ({ client: {
    auth: { getClaims: calls.getClaims },
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: {
        id: researcherId, organization_id: organizationA }, error: null }),
    }) }) }),
  }, commit: (response: Response) => response }),
  trustedClient: calls.trusted,
}));
vi.mock("./platform/gate2-checkout-db", () =>
  ({ createGate2CheckoutDatabase: calls.checkoutDb }));
vi.mock("./gate5/fictional-checkout-provider", () =>
  ({ fictionalCheckoutProvider: calls.fictionalProvider }));
vi.mock("./platform/gate2-paid-study-db", () =>
  ({ createGate2PaidStudyDatabase: calls.paidDb }));
vi.mock("@envoi-labs/services/checkout", () =>
  ({ prepareStudyCheckout: calls.prepare }));
vi.mock("@envoi-labs/services/paid-study", () =>
  ({ reconcilePaidStudyLaunch: calls.reconcile }));

const origin = "https://labs.example.test";
const researcherId = "11111111-1111-4111-8111-111111111111";
const organizationA = "22222222-2222-4222-8222-222222222222";
const studyB = "33333333-3333-4333-8333-333333333333";

function preview() {
  for (const [key, value] of Object.entries({
    ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED: "true",
    ENVOI_GATE5_FICTIONAL_WALKTHROUGH: "true",
    ENVOI_GATE5_ISOLATION_APPROVED: "true",
    ENVOI_GATE2_TEST_CHECKOUT_ENABLED: "true",
    ENVOI_GATE2_TEST_WEBHOOK_ENABLED: "false",
    ENVOI_GATE2_TEST_REFUND_ENABLED: "false",
    STRIPE_TEST_SECRET_KEY: "", STRIPE_TEST_WEBHOOK_SECRET: "",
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
}
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it("denies another tenant's study before fictional checkout or paid wave", async () => {
  preview();
  calls.getClaims.mockResolvedValue({ data: { claims: {
    sub: researcherId, aal: "aal2",
  } }, error: null });
  const filters: [string, string][] = [];
  const query = { eq: vi.fn((key: string, value: string) => {
    filters.push([key, value]);
    return query;
  }), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
  const from = vi.fn(() => ({ select: () => query }));
  const rpc = vi.fn();
  calls.trusted.mockReturnValue({ from, rpc });
  const response = await POST(new NextRequest(`${origin}/api/researcher/studies/${studyB}/checkout/fictional`, {
    method: "POST", body: "{}", headers: {
      origin, "content-type": "application/json",
    },
  }), { params: Promise.resolve({ studyId: studyB }) });
  expect([403, 404, 503]).toContain(response.status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ ok: false });
  expect(calls.getClaims).toHaveBeenCalledOnce();
  expect(from).toHaveBeenCalledExactlyOnceWith("studies");
  expect(filters).toEqual([["id", studyB], ["organization_id", organizationA]]);
  expect(query.maybeSingle).toHaveBeenCalledOnce();
  expect(calls.checkoutDb).toHaveBeenCalledOnce();
  expect(calls.prepare).not.toHaveBeenCalled();
  expect(calls.fictionalProvider).not.toHaveBeenCalled();
  expect(calls.paidDb).not.toHaveBeenCalled();
  expect(calls.reconcile).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
