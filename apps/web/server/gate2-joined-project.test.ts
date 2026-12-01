import { describe, expect, it } from "vitest";
import { assertJoinedReviewedProject } from "../e2e/support/gate2-joined-project";

const projectId = "gate5-alt-1234abcd";
const container = `supabase_db_${projectId}`;
const config = `project_id = "${projectId}"\n[api]\nport = 55721\n[db]\nport = 55722\n`;
const origin = "http://127.0.0.1:55700";
const alternate = {
  NODE_ENV: "test" as const,
  ENVOI_GATE5_JOINED_REPORT_FIXTURE: "1",
  ENVOI_GATE5_ALT_SCOPE: "1",
  ENVOI_TEST_LOCAL_SUPABASE: "1",
  SUPABASE_URL: "http://127.0.0.1:55721",
  SUPABASE_SERVICE_ROLE_KEY: "fictional-local-key",
  ENVOI_GATE5_MOUNTED_DB_CONTAINER: container,
};

describe("joined reviewed disposable project receipt", () => {
  it("keeps the historical fixed-port local mode", () => {
    expect(() => assertJoinedReviewedProject("http://127.0.0.1:3100", {
      ...alternate, SUPABASE_URL: "http://127.0.0.1:54321",
      ENVOI_GATE5_ALT_SCOPE: undefined,
      ENVOI_GATE5_MOUNTED_DB_CONTAINER: undefined,
    }, () => { throw new Error("No receipt needed in fixed mode"); })).not.toThrow();
  });

  it("admits an exact alternate project URL, ID and port receipt", () => {
    expect(() => assertJoinedReviewedProject(origin, alternate, () => config)).not.toThrow();
  });

  it.each([
    [{ SUPABASE_URL: "http://127.0.0.1:55725" }, config],
    [{ ENVOI_GATE5_MOUNTED_DB_CONTAINER: "supabase_db_gate5-alt-deadbeef" }, config],
    [{ ENVOI_GATE5_MOUNTED_DB_CONTAINER: undefined }, config],
    [{ SUPABASE_URL: "http://localhost:55721" }, config],
    [{ SUPABASE_URL: "http://127.0.0.1:55821" }, config],
    [{ ENVOI_GATE5_JOINED_REPORT_FIXTURE: undefined }, config],
    [{ ENVOI_GATE5_ALT_SCOPE: undefined }, config],
    [{ ENVOI_GATE5_ALT_SCOPE: "yes" }, config],
    [{ VERCEL_ENV: "preview" }, config],
    [{ OPENAI_API_KEY: "present" }, config],
    [{ SUPABASE_SERVICE_ROLE_KEY: undefined }, config],
    [{}, `project_id = "${projectId}"\n[api]\nport = 55721\n[db]\nport = 55723\n`],
  ] as const)("denies a mismatched or inherited project before fixture writes", (change, receipt) => {
    expect(() => assertJoinedReviewedProject(origin,
      { ...alternate, ...change }, () => receipt)).toThrow();
  });

  it("denies a missing generated project receipt", () => {
    expect(() => assertJoinedReviewedProject(origin, alternate, () => {
      throw new Error("absent");
    })).toThrow(/receipt is absent/u);
  });
});
