import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/[studyId]/checkout/route";

const { provider, prepare, isolated } = vi.hoisted(() => ({
  provider: vi.fn(), prepare: vi.fn(), isolated: vi.fn(),
}));
vi.mock("./platform/gate2-stripe-test", () =>
  ({ createStripeTestCheckoutProvider: provider }));
vi.mock("./platform/gate2-test-provider-isolation", () =>
  ({ gate2TestProviderIsolated: isolated }));
vi.mock("@envoi-labs/services/checkout", () =>
  ({ prepareStudyCheckout: prepare }));

const studyId = "11111111-1111-4111-8111-111111111111";
function request() {
  return POST(new NextRequest(`https://labs.example.test/api/researcher/studies/${studyId}/checkout`, {
    method: "POST", body: "{}", headers: {
      origin: "https://labs.example.test", "content-type": "application/json",
    },
  }), { params: Promise.resolve({ studyId }) });
}

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("Gate 5 fictional Preview cannot open the direct Stripe route", () => {
  it("stays private and disabled when fictional display is enabled but TEST Checkout is off", async () => {
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "false");
    vi.stubEnv("STRIPE_TEST_SECRET_KEY", "sk_test_fixture");
    isolated.mockReturnValue(true);
    const response = await request();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).not.toHaveProperty("checkoutUrl");
    expect(provider).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("refuses an enabled TEST Checkout route outside its isolated provider project", async () => {
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    isolated.mockReturnValue(false);
    const response = await request();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).not.toHaveProperty("checkoutUrl");
    expect(provider).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });
});
