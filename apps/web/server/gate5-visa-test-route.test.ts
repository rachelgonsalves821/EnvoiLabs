import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/internal/gate5/visa-test/route";

const { issue, issueReferral, client } = vi.hoisted(() =>
  ({ issue: vi.fn(), issueReferral: vi.fn(), client: { rpc: vi.fn() } }));
vi.mock("./auth/supabase", async (original) => ({
  ...await original<typeof import("./auth/supabase")>(), trustedClient: () => client,
}));
vi.mock("./platform/gate2-visa-batch-issue", () =>
  ({ issueGate2SandboxVisaBatch: issue }));
vi.mock("./platform/gate2-visa-referral-issue", () =>
  ({ issueGate2SandboxVisaReferral: issueReferral }));

const secret = "synthetic-gate5-visa-test-secret-32-chars";
const respondentId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const vestingId = "33333333-3333-4333-8333-333333333333";
function request(token = secret, body: unknown = { respondentId, requestId }) {
  return new NextRequest("https://preview.example.test/api/internal/gate5/visa-test", {
    method: "POST", headers: { authorization: `Bearer ${token}`,
      "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
function enabled() {
  vi.stubEnv("ENVOI_GATE5_VISA_TEST_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
  vi.stubEnv("ENVOI_GATE5_VISA_TEST_SECRET", secret);
  vi.stubEnv("ENVOI_GATE5_VISA_TEST_RESPONDENT_ID", respondentId);
  vi.stubEnv("ENVOI_GATE5_VISA_TEST_REQUEST_ID", requestId);
  vi.stubEnv("ENVOI_GATE5_VISA_TEST_VESTING_ID", vestingId);
  vi.stubEnv("TREMENDOUS_TEST_API_KEY", "TEST_fixture");
  vi.stubEnv("SUPABASE_URL", "https://fictional-preview.supabase.co");
  vi.stubEnv("ENVOI_GATE5_ISOLATED_DATABASE_URL", "https://fictional-preview.supabase.co");
  vi.stubEnv("ENVOI_GATE5_PRODUCTION_DATABASE_URL", "https://fictional-production.supabase.co");
  vi.stubEnv("ENVOI_GATE5_PREVIEW_PROJECT_REF", "fictional-preview");
  vi.stubEnv("ENVOI_GATE5_PRODUCTION_PROJECT_REF", "fictional-production");
  vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
  vi.stubEnv("VERCEL_ENV", "preview");
  issue.mockResolvedValue("ordered");
  issueReferral.mockResolvedValue("below_minimum");
}
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("default-off TEST Visa invocation", () => {
  it("never turns the alternate local fictional project into a TEST issuer", async () => {
    enabled();
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("ENVOI_GATE5_ALT_SCOPE", "1");
    vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
    vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:55700");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:55721");
    const batch = await POST(request());
    const referral = await POST(request(secret, { kind: "referral", vestingId }));
    expect(batch.status).toBe(404);
    expect(referral.status).toBe(404);
    expect(batch.headers.get("cache-control")).toBe("private, no-store");
    expect(referral.headers.get("cache-control")).toBe("private, no-store");
    expect(issue).not.toHaveBeenCalled();
    expect(issueReferral).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("does nothing when disabled or attached to production", async () => {
    expect((await POST(request())).status).toBe(404);
    expect((await POST(request(secret, { kind: "referral", vestingId }))).status)
      .toBe(404);
    enabled();
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_ENABLED", "false");
    expect((await POST(request())).status).toBe(404);
    expect((await POST(request(secret, { kind: "referral", vestingId }))).status)
      .toBe(404);
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_ENABLED", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await POST(request())).status).toBe(404);
    vi.stubEnv("VERCEL_ENV", "");
    expect((await POST(request())).status).toBe(404);
    expect(issue).not.toHaveBeenCalled();
    expect(issueReferral).not.toHaveBeenCalled();
  });
  it("requires TEST key, exact isolated database and bearer before any reservation", async () => {
    enabled();
    vi.stubEnv("TREMENDOUS_TEST_API_KEY", "LIVE_fixture");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("TREMENDOUS_TEST_API_KEY", "TEST_fixture");
    vi.stubEnv("ENVOI_GATE5_ISOLATED_DATABASE_URL", "https://other-preview.supabase.co");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("ENVOI_GATE5_ISOLATED_DATABASE_URL", "https://fictional-preview.supabase.co");
    vi.stubEnv("ENVOI_GATE5_PRODUCTION_DATABASE_URL", "https://fictional-preview.supabase.co");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("ENVOI_GATE5_PRODUCTION_DATABASE_URL", "https://fictional-production.supabase.co");
    vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "false");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "false");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    expect((await POST(request("wrong"))).status).toBe(403);
    expect((await POST(request("wrong", { kind: "referral", vestingId }))).status)
      .toBe(403);
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_VESTING_ID", "");
    expect((await POST(request(secret, { kind: "referral", vestingId }))).status)
      .toBe(403);
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_VESTING_ID", vestingId);
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_REQUEST_ID", "");
    expect((await POST(request())).status).toBe(403);
    vi.stubEnv("ENVOI_GATE5_VISA_TEST_REQUEST_ID", requestId);
    expect((await POST(request(secret, { respondentId,
      requestId: "44444444-4444-4444-8444-444444444444" }))).status)
      .toBe(403);
    expect((await POST(request(secret, { kind: "referral",
      vestingId: "55555555-5555-4555-8555-555555555555" }))).status)
      .toBe(403);
    expect(issue).not.toHaveBeenCalled();
    expect(issueReferral).not.toHaveBeenCalled();
  });
  it("accepts only two UUIDs and invokes one TEST batch", async () => {
    enabled();
    expect((await POST(request(secret, { respondentId, requestId, extra: true }))).status)
      .toBe(400);
    expect((await POST(request(secret, { respondentId: "bad", requestId }))).status)
      .toBe(400);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ordered",
      mode: "tremendous_test_sandbox", source: "approved_answer_batch",
      notice: "TEST sandbox only. No real Visa issued." });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(issue).toHaveBeenCalledExactlyOnceWith({ client,
      apiKey: "TEST_fixture", respondentId, requestId, annualCapCents: 200000 });
    expect(issueReferral).not.toHaveBeenCalled();
  });
  it("routes only one exact frozen referral vesting and does not call the batch", async () => {
    enabled();
    expect((await POST(request(secret, { kind: "referral", vestingId,
      respondentId }))).status).toBe(400);
    expect((await POST(request(secret, { kind: "referral", vestingId: "bad" }))).status)
      .toBe(400);
    const response = await POST(request(secret, { kind: "referral", vestingId }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "below_minimum",
      mode: "tremendous_test_sandbox", source: "referral_vesting",
      notice: "TEST sandbox only. No real Visa issued." });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(issueReferral).toHaveBeenCalledExactlyOnceWith({ client,
      apiKey: "TEST_fixture", vestingId, annualCapCents: 200000 });
    expect(issue).not.toHaveBeenCalled();
  });
  it("returns a retryable private failure for an unconfirmed issuer result", async () => {
    enabled();
    issue.mockResolvedValueOnce("unavailable").mockResolvedValueOnce("delivered");
    const first = await POST(request());
    expect(first.status).toBe(503);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(await first.json()).toMatchObject({ status: "unavailable",
      notice: "TEST sandbox outcome unconfirmed. No delivery claimed. Retry only this pinned intent." });
    const retry = await POST(request());
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ status: "delivered",
      notice: "TEST sandbox only. No real Visa issued." });
    expect(issue).toHaveBeenCalledTimes(2);
    expect(issue.mock.calls[0]?.[0]).toMatchObject({ respondentId, requestId });
    expect(issue.mock.calls[1]?.[0]).toMatchObject({ respondentId, requestId });
  });
  it("retries a pinned referral through one frozen TEST provider order", async () => {
    enabled();
    const payoutId = "66666666-6666-4666-8666-666666666666";
    const recipient = { name: "Fictional Referral", email: "referral@example.test",
      country: "US" };
    const key = `gate2-payout:${payoutId}`;
    const product = { id: "sandbox_visa", category: "visa_card",
      currency_codes: ["USD"], countries: [{ abbr: "US" }],
      skus: [{ min: 5, max: 500, currency_code: "USD" }] };
    const order = { id: "FICTIONAL-TEST-ORDER", external_id: key,
      created_at: "2026-11-27T12:00:00Z", status: "EXECUTED",
      rewards: [{ products: ["sandbox_visa"],
        value: { denomination: 5, currency_code: "USD" },
        recipient: { name: recipient.name, email: recipient.email },
        delivery: { method: "EMAIL", status: "SUCCEEDED" } }] };
    let created = false;
    client.rpc.mockImplementation(async (name: string) => ({ error: null,
      data: name === "reserve_gate2_sandbox_visa_referral_bonus"
        ? { status: "reserved", payoutId, vestingId, respondentId,
          recipientId: payoutId, productId: "sandbox_visa", amountCents: 500,
          payoutState: "pending", providerOrderId: null }
        : name === "read_gate2_sandbox_visa_recipient" ? recipient : true }));
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = url.includes("/products?") ? { products: [product] } :
        url.endsWith("/orders") && init?.method === "POST"
          ? (created = true, {}) : created ? { order } : {};
      const status = url.includes("/orders/") && !created ? 404 : 200;
      return new Response(JSON.stringify(body), { status,
        headers: { "content-type": "application/json" } });
    });
    const actual = await vi.importActual<typeof import("./platform/gate2-visa-referral-issue")>(
      "./platform/gate2-visa-referral-issue");
    issueReferral.mockImplementation((input) => actual.issueGate2SandboxVisaReferral({
      ...input, request: fetchMock as unknown as typeof fetch,
    }));
    const body = { kind: "referral", vestingId };
    const first = await POST(request(secret, body));
    const second = await POST(request(secret, body));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await first.json()).toMatchObject({ status: "delivered",
      notice: "TEST sandbox only. No real Visa issued." });
    expect(await second.json()).toMatchObject({ status: "delivered",
      notice: "TEST sandbox only. No real Visa issued." });
    expect(fetchMock.mock.calls.filter(([url, init]) =>
      url.endsWith("/orders") && init?.method === "POST")).toHaveLength(1);
    expect(client.rpc).toHaveBeenCalledWith(
      "reserve_gate2_sandbox_visa_referral_bonus",
      { requested_vesting_id: vestingId, annual_cap_cents: 200000 });
    expect(issue).not.toHaveBeenCalled();
  });
});
