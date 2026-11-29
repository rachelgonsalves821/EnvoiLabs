import { describe, expect, it } from "vitest";
import { gate2TestProviderIsolated } from "./gate2-test-provider-isolation";

const local = { ENVOI_TEST_LOCAL_SUPABASE: "1",
  SUPABASE_URL: "http://127.0.0.1:54321",
  ENVOI_APP_ORIGIN: "http://127.0.0.1:3100" };
const preview = { VERCEL_ENV: "preview", SUPABASE_URL:
  "https://previewref1234.supabase.co",
  ENVOI_GATE2_TEST_PREVIEW_PROJECT_REF: "previewref1234",
  ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF: "productionref1234",
  ENVOI_GATE2_TEST_ISOLATION_APPROVED: "true" };

describe("TEST provider project isolation", () => {
  it("accepts only an explicit local loopback database and app", () => {
    expect(gate2TestProviderIsolated(local)).toBe(true);
    expect(gate2TestProviderIsolated({ ...local, ENVOI_TEST_LOCAL_SUPABASE: "0" }))
      .toBe(false);
    expect(gate2TestProviderIsolated({ ...local, SUPABASE_URL:
      "https://hosted.supabase.co" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...local, ENVOI_APP_ORIGIN:
      "https://preview.example.test" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...local, SUPABASE_URL:
      "http://127.0.0.1:54321/other" })).toBe(false);
  });

  it("requires an approved distinct preview project and rejects production", () => {
    expect(gate2TestProviderIsolated(preview)).toBe(true);
    expect(gate2TestProviderIsolated({ ...preview, VERCEL_ENV: "production" }))
      .toBe(false);
    expect(gate2TestProviderIsolated({ ...preview,
      ENVOI_GATE2_TEST_ISOLATION_APPROVED: "false" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...preview,
      ENVOI_GATE2_TEST_PREVIEW_PROJECT_REF: "wrongpreviewref" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...preview,
      ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF: "previewref1234" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...preview, SUPABASE_URL:
      "https://previewref1234.supabase.co.attacker.test" })).toBe(false);
    expect(gate2TestProviderIsolated({ ...preview, SUPABASE_URL:
      "https://previewref1234.supabase.co/path" })).toBe(false);
  });
});
