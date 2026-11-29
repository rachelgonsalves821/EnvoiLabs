import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { trusted } = vi.hoisted(() => ({ trusted: vi.fn() }));
vi.mock("./auth/supabase", () => ({
  appOrigin: () => null,
  privateHeaders: { "Cache-Control": "private, no-store" },
  trustedClient: trusted,
}));

import { POST } from "../app/api/webhooks/tremendous-test/route";

const request = () => new Request("http://127.0.0.1:3100/api/webhooks/tremendous-test", {
  method: "POST", body: "{}",
}) as NextRequest;

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); trusted.mockReset(); });

describe("TEST Tremendous webhook isolation before provider reconciliation", () => {
  it("denies default-off, production and wrong preview without a trusted client or fetch", async () => {
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected provider request"));
    expect((await POST(request())).status).toBe(404);
    vi.stubEnv("ENVOI_GATE2_TEST_WEBHOOK_ENABLED", "true");
    vi.stubEnv("TREMENDOUS_TEST_WEBHOOK_SECRET", "synthetic-secret");
    vi.stubEnv("TREMENDOUS_TEST_API_KEY", "TEST_synthetic");
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("SUPABASE_URL", "https://otherref1234.supabase.co");
    vi.stubEnv("ENVOI_GATE2_TEST_PREVIEW_PROJECT_REF", "previewref1234");
    vi.stubEnv("ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF", "productionref1234");
    vi.stubEnv("ENVOI_GATE2_TEST_ISOLATION_APPROVED", "true");
    expect((await POST(request())).status).toBe(503);
    expect(trusted).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("allows isolated local parsing but rejects an unsigned hint before database access", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_WEBHOOK_ENABLED", "true");
    vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:3100");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("TREMENDOUS_TEST_WEBHOOK_SECRET", "synthetic-secret");
    vi.stubEnv("TREMENDOUS_TEST_API_KEY", "TEST_synthetic");
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected provider request"));
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("VERCEL_ENV", undefined);
    expect((await POST(request())).status).toBe(400);
    expect(trusted).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
