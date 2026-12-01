import { afterEach, describe, expect, it, vi } from "vitest";
import { fictionalCheckoutAllowed, fictionalCheckoutMode,
  fictionalCheckoutRequested } from "./fictional-checkout-guard";
import { parseLocalFictionalCheckoutReceipt } from "./fictional-checkout-local";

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

  it("requires the generated alternate local project and its current service key", () => {
    const projectId = "gate5-alt-1234abcd";
    const local = { ...valid, VERCEL_ENV: undefined,
      ENVOI_GATE5_FICTIONAL_PROJECT_REF: undefined,
      VERCEL_PROJECT_ID: undefined, VERCEL_DEPLOYMENT_ID: undefined,
      VERCEL_GIT_COMMIT_SHA: undefined, VERCEL_URL: undefined,
      ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT: "1",
      ENVOI_TEST_LOCAL_SUPABASE: "1",
      ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID: projectId,
      ENVOI_GATE5_MOUNTED_DB_CONTAINER: `supabase_db_${projectId}`,
      ENVOI_APP_ORIGIN: "http://127.0.0.1:55700",
      SUPABASE_URL: "http://127.0.0.1:55721",
      SUPABASE_SERVICE_ROLE_KEY: "fictional-local-service-key" };
    const config = `project_id = "${projectId}"\n[api]\nport = 55721\n[db]\nport = 55722\n`;
    const receipt = parseLocalFictionalCheckoutReceipt(config,
      `API_URL="http://127.0.0.1:55721"\nSERVICE_ROLE_KEY="fictional-local-service-key"\n`,
      projectId);
    expect(receipt).toEqual({ projectId,
      apiUrl: "http://127.0.0.1:55721",
      serviceKey: "fictional-local-service-key" });
    expect(parseLocalFictionalCheckoutReceipt(config.replace("55722", "55723"),
      `API_URL="http://127.0.0.1:55721"\nSERVICE_ROLE_KEY="fictional-local-service-key"\n`,
      projectId)).toBeNull();
    const inspect = vi.fn(() => receipt);
    expect(fictionalCheckoutMode(local, inspect)).toBe("local");
    expect(fictionalCheckoutAllowed(local, inspect)).toBe(true);
    for (const change of [
      { ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT: undefined },
      { VERCEL_ENV: "preview" },
      { SUPABASE_PROJECT_REF: "qmbmyqistkgbkanizmaz" },
      { ENVOI_GATE5_FICTIONAL_PROJECT_REF: "qmbmyqistkgbkanizmaz" },
      { SUPABASE_URL: "http://127.0.0.1:54321" },
      { ENVOI_APP_ORIGIN: "http://127.0.0.1:3100" },
      { ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID: "gate5-alt-deadbeef" },
      { ENVOI_GATE5_MOUNTED_DB_CONTAINER: "supabase_db_gate5-alt-deadbeef" },
      { STRIPE_TEST_SECRET_KEY: "sk_test_forbidden" },
      { TREMENDOUS_API_KEY: "forbidden" },
      { OPENAI_API_KEY: "forbidden" },
    ]) {
      inspect.mockClear();
      expect(fictionalCheckoutMode({ ...local, ...change }, inspect)).toBeNull();
      expect(inspect).not.toHaveBeenCalled();
    }
    expect(fictionalCheckoutRequested({ ...local,
      ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED: "false" })).toBe(true);
    expect(fictionalCheckoutMode({ ...local,
      SUPABASE_SERVICE_ROLE_KEY: "foreign-local-key" }, inspect)).toBeNull();
  });
});
