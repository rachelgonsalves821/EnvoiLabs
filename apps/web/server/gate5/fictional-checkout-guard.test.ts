import { afterEach, describe, expect, it, vi } from "vitest";
import { fictionalCheckoutAllowed, fictionalCheckoutRequested } from "./fictional-checkout-guard";

const valid = {
  NODE_ENV: "test" as const,
  ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED: "true",
  ENVOI_GATE5_FICTIONAL_WALKTHROUGH: "true",
  ENVOI_GATE5_ISOLATION_APPROVED: "true",
  ENVOI_GATE2_TEST_CHECKOUT_ENABLED: "true",
  ENVOI_GATE5_FICTIONAL_PROJECT_REF: "qmbmyqistkgbkanizmaz",
  ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF: "production-project-ref",
  SUPABASE_URL: "https://qmbmyqistkgbkanizmaz.supabase.co",
  VERCEL_ENV: "preview",
  VERCEL_PROJECT_ID: "prj_fixture",
  ENVOI_GATE5_APPROVED_VERCEL_PROJECT_ID: "prj_fixture",
  VERCEL_DEPLOYMENT_ID: "dpl_fixture",
  ENVOI_GATE5_APPROVED_DEPLOYMENT_ID: "dpl_fixture",
  VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
  ENVOI_GATE5_APPROVED_COMMIT_SHA: "a".repeat(40),
  VERCEL_URL: "fictional-preview.example.test",
  ENVOI_APP_ORIGIN: "https://fictional-preview.example.test",
};

afterEach(() => vi.unstubAllEnvs());
describe("fictional Checkout deployment boundary", () => {
  it("is off by default and pins the exact preview project and deployment", () => {
    expect(fictionalCheckoutRequested({} as NodeJS.ProcessEnv)).toBe(false);
    expect(fictionalCheckoutAllowed({} as NodeJS.ProcessEnv)).toBe(false);
    expect(fictionalCheckoutAllowed(valid)).toBe(true);
    for (const [field, value] of [
      ["VERCEL_ENV", "production"],
      ["SUPABASE_URL", "https://other.supabase.co"],
      ["ENVOI_GATE5_FICTIONAL_PROJECT_REF", "other"],
      ["ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF", "qmbmyqistkgbkanizmaz"],
      ["VERCEL_PROJECT_ID", "prj_other"],
      ["VERCEL_DEPLOYMENT_ID", "dpl_other"],
      ["VERCEL_GIT_COMMIT_SHA", "b".repeat(40)],
      ["ENVOI_APP_ORIGIN", "https://other.example.test"],
      ["ENVOI_GATE2_TEST_WEBHOOK_ENABLED", "true"],
      ["ENVOI_GATE2_TEST_REFUND_ENABLED", "true"],
      ["STRIPE_TEST_SECRET_KEY", "sk_test_forbidden"],
    ] as const) expect(fictionalCheckoutAllowed({ ...valid, [field]: value })).toBe(false);
  });
});
