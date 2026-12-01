import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/[studyId]/checkout/fictional/route";

const calls = vi.hoisted(() => ({
  allowed: vi.fn(), session: vi.fn(), trusted: vi.fn(), checkoutDb: vi.fn(),
  provider: vi.fn(), prepare: vi.fn(), reconcile: vi.fn(), paidDb: vi.fn(),
}));
vi.mock("./gate5/fictional-checkout-guard", () =>
  ({ fictionalCheckoutMode: calls.allowed }));
vi.mock("./auth/supabase", async (original) => ({
  ...await original<typeof import("./auth/supabase")>(),
  requestSession: calls.session, trustedClient: calls.trusted,
}));
vi.mock("./platform/gate2-checkout-db", () =>
  ({ createGate2CheckoutDatabase: calls.checkoutDb }));
vi.mock("./gate5/fictional-checkout-provider", () =>
  ({ fictionalCheckoutProvider: calls.provider }));
vi.mock("./platform/gate2-paid-study-db", () =>
  ({ createGate2PaidStudyDatabase: calls.paidDb }));
vi.mock("@envoi-labs/services/checkout", () =>
  ({ prepareStudyCheckout: calls.prepare }));
vi.mock("@envoi-labs/services/paid-study", () =>
  ({ reconcilePaidStudyLaunch: calls.reconcile }));

const origin = "https://labs.example.test";
const studyId = "11111111-1111-4111-8111-111111111111";
const body = JSON.stringify({ padding: "x".repeat(128 * 1024) });
function request(length?: string) {
  return POST(new NextRequest(`${origin}/api/researcher/studies/${studyId}/checkout/fictional`, {
    method: "POST", body,
    headers: { origin, "content-type": "application/json",
      ...(length === undefined ? {} : { "content-length": length }) },
  }), { params: Promise.resolve({ studyId }) });
}

beforeEach(() => {
  vi.stubEnv("ENVOI_APP_ORIGIN", origin);
  calls.allowed.mockReturnValue("preview");
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("Gate 5 fictional Checkout request cap", () => {
  for (const [name, length] of [
    ["declared", String(Buffer.byteLength(body))],
    ["undeclared", undefined],
    ["underdeclared", "128"],
  ] as const) {
    it(`rejects ${name} oversized JSON before identity and money effects`, async () => {
      const response = await request(length);
      expect(response.status).toBe(413);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ ok: false });
      expect(calls.allowed).toHaveBeenCalledOnce();
      expect(calls.session).not.toHaveBeenCalled();
      expect(calls.trusted).not.toHaveBeenCalled();
      expect(calls.checkoutDb).not.toHaveBeenCalled();
      expect(calls.provider).not.toHaveBeenCalled();
      expect(calls.prepare).not.toHaveBeenCalled();
      expect(calls.paidDb).not.toHaveBeenCalled();
      expect(calls.reconcile).not.toHaveBeenCalled();
    });
  }
});
