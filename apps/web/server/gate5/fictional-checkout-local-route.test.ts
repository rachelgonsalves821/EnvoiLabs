import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/researcher/studies/[studyId]/checkout/route";
import { handleFictionalCheckout } from "./fictional-checkout-route";

const { provider } = vi.hoisted(() => ({ provider: vi.fn() }));
vi.mock("../platform/gate2-stripe-test", () =>
  ({ createStripeTestCheckoutProvider: provider }));

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("local fictional Checkout keeps direct Stripe unavailable", () => {
  it("rejects a foreign local project before reading a researcher session", async () => {
    vi.stubEnv("ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT", "1");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:55721");
    vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:55700");
    vi.stubEnv("ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID", "gate5-alt-deadbeef");
    vi.stubEnv("ENVOI_GATE5_MOUNTED_DB_CONTAINER", "supabase_db_gate5-alt-deadbeef");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "foreign-local-service-key");
    const studyId = "11111111-1111-4111-8111-111111111111";
    const response = await handleFictionalCheckout(new NextRequest(
      `http://127.0.0.1:55700/api/researcher/studies/${studyId}/fictional-checkout`, {
        method: "POST", body: "{}", headers: {
          origin: "http://127.0.0.1:55700", "content-type": "application/json",
        },
      }), { params: Promise.resolve({ studyId }) });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).not.toHaveProperty("checkoutUrl");
    expect(provider).not.toHaveBeenCalled();
  });

  it("returns private 404 before constructing a provider, even if TEST is on", async () => {
    vi.stubEnv("ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT", "1");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED", "false");
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    const studyId = "11111111-1111-4111-8111-111111111111";
    const response = await POST(new NextRequest(
      `http://127.0.0.1:55700/api/researcher/studies/${studyId}/checkout`, {
        method: "POST", body: "{}", headers: {
          origin: "http://127.0.0.1:55700", "content-type": "application/json",
        },
      }), { params: Promise.resolve({ studyId }) });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).not.toHaveProperty("checkoutUrl");
    expect(provider).not.toHaveBeenCalled();
  });
});
