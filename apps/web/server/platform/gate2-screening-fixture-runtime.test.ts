import { afterEach, describe, expect, it, vi } from "vitest";
import { gate2ScreeningFixtureConfig, parseGate2ScreeningProjectReceipt,
  runGate2ScreeningFixtureSweep } from
  "./gate2-screening-fixture-runtime";

const { trustedClient, runPending } = vi.hoisted(() => ({
  trustedClient: vi.fn(), runPending: vi.fn(),
}));
vi.mock("../auth/supabase", () => ({ trustedClient }));
vi.mock("@envoi-labs/services/screening-wake", () => ({
  runPendingQualifiedScreeningWakes: runPending,
}));

const local: NodeJS.ProcessEnv = { ENVOI_GATE2_SCREENING_FIXTURE_WORKER: "1",
  ENVOI_TEST_LOCAL_SUPABASE: "1", INNGEST_DEV: "1",
  NODE_ENV: "production",
  ENVOI_GATE2_SCREENING_PROJECT_ID: "gate5-scope-12345678",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_fictionalfixturekey123456",
  SUPABASE_URL: "http://127.0.0.1:54321",
  ENVOI_APP_ORIGIN: "http://127.0.0.1:3100",
  INNGEST_BASE_URL: "http://127.0.0.1:8288" };
const verifiedProject = () => ({ projectId: "gate5-scope-12345678",
  apiUrl: "http://127.0.0.1:54321",
  serviceKey: "sb_secret_fictionalfixturekey123456" });

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("default-off fictional qualified screening worker", () => {
  it("parses only the generated project and its actual status receipt", () => {
    const config = 'project_id = "gate5-scope-12345678"\n';
    const status = 'API_URL="http://127.0.0.1:54321"\n' +
      'SERVICE_ROLE_KEY="sb_secret_fictionalfixturekey123456"\n';
    expect(parseGate2ScreeningProjectReceipt(config, status,
      "gate5-scope-12345678")).toEqual(verifiedProject());
    expect(parseGate2ScreeningProjectReceipt(config, status,
      "gate5-scope-87654321")).toBeNull();
    expect(parseGate2ScreeningProjectReceipt(config.replace("12345678", "87654321"),
      status, "gate5-scope-12345678")).toBeNull();
    expect(parseGate2ScreeningProjectReceipt(config,
      'API_URL="http://127.0.0.1:54321"\n',
      "gate5-scope-12345678")).toBeNull();
  });

  it("registers only for a disposable loopback project without provider keys", () => {
    expect(gate2ScreeningFixtureConfig({ NODE_ENV: "test" })).toBeNull();
    expect(gate2ScreeningFixtureConfig(local)).toBeNull();
    expect(gate2ScreeningFixtureConfig(local, verifiedProject)?.client)
      .toEqual({ isDev: true });
    const jwt = (role: string) => ["e30", Buffer.from(JSON.stringify({ role,
      exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"),
    "c2ln"].join(".");
    expect(gate2ScreeningFixtureConfig({ ...local,
      SUPABASE_SERVICE_ROLE_KEY: jwt("service_role") }, verifiedProject)).toBeNull();
    expect(gate2ScreeningFixtureConfig({ ...local,
      SUPABASE_SERVICE_ROLE_KEY: jwt("anon") }, verifiedProject)).toBeNull();
    for (const changed of [
      { VERCEL_ENV: "preview" }, { OPENAI_API_KEY: "provider-key" },
      { GROQ_API_KEY: "provider-key" },
      { SUPABASE_URL: "https://hosted.example.test" },
      { ENVOI_APP_ORIGIN: "https://preview.example.test" },
      { INNGEST_BASE_URL: "https://queue.example.test" },
      { SUPABASE_URL: "http://127.0.0.1:54322" },
      { SUPABASE_URL: "http://127.0.0.1:54321/other" },
      { ENVOI_APP_ORIGIN: "http://127.0.0.1:3101" },
      { INNGEST_BASE_URL: "http://127.0.0.1:8289" },
      { INNGEST_BASE_URL: undefined },
      { SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_not-service" },
      { SUPABASE_SERVICE_ROLE_KEY: "fictional-key" },
      { ENVOI_TEST_LOCAL_SUPABASE: "0" },
    ]) expect(gate2ScreeningFixtureConfig({ ...local, ...changed },
      verifiedProject)).toBeNull();
    expect(gate2ScreeningFixtureConfig(local, () => null)).toBeNull();
  });

  it("refuses a mismatched project or credential before constructing a service client", async () => {
    for (const changed of [
      { SUPABASE_URL: "http://127.0.0.1:54322" },
      { ENVOI_APP_ORIGIN: "http://127.0.0.1:3101" },
      { INNGEST_BASE_URL: undefined },
      { SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_wrongkey" },
      { SUPABASE_SERVICE_ROLE_KEY: "sb_secret_wellformedforeignkey123456" },
      { ENVOI_GATE2_SCREENING_PROJECT_ID: "gate5-scope-87654321" },
    ]) {
      for (const [key, value] of Object.entries({ ...local, ...changed }))
        vi.stubEnv(key, value);
      expect(await runGate2ScreeningFixtureSweep(verifiedProject)).toBe("disabled");
      expect(trustedClient).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    }
  });

  it("never opens a database or model while disabled", async () => {
    expect(await runGate2ScreeningFixtureSweep(verifiedProject)).toBe("disabled");
    expect(trustedClient).not.toHaveBeenCalled();
    expect(runPending).not.toHaveBeenCalled();
    for (const [key, value] of Object.entries(local)) vi.stubEnv(key, value);
    expect(await runGate2ScreeningFixtureSweep()).toBe("disabled");
    expect(trustedClient).not.toHaveBeenCalled();
  });

  it("summarizes only results and fails closed on unavailable work", async () => {
    for (const [key, value] of Object.entries(local)) vi.stubEnv(key, value);
    trustedClient.mockReturnValue({ rpc: vi.fn() });
    runPending.mockResolvedValueOnce({ status: "processed", results: [
      { answerId: "private-id", status: "decided" },
      { answerId: "other-private-id", status: "stale" },
    ] });
    expect(await runGate2ScreeningFixtureSweep(verifiedProject)).toEqual({
      processed: 2, decided: 1, stale: 1, retry: 0, exhausted: 0,
    });
    expect(runPending).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ interpret: expect.any(Function),
        evidenceSupports: expect.any(Function) }),
      { enabled: true, limit: 10 });
    const model = runPending.mock.calls[0]?.[1] as {
      interpret(source: { criterionText: string; answerText: string }): Promise<unknown>;
      evidenceSupports(source: { criterionText: string; answerText: string;
        result: string; span: { startChar: number; endChar: number } }):
        Promise<boolean>;
    };
    const answerText = "I worked as a hospital nurse three months ago.";
    const criterionText = "Worked as a hospital nurse in the past 12 months";
    const span = { startChar: 0, endChar: Array.from(answerText).length };
    expect(await model.interpret({ criterionText, answerText }))
      .toEqual({ result: "supported", span });
    expect(await model.evidenceSupports({ criterionText, answerText,
      result: "supported", span })).toBe(true);
    expect(await model.interpret({ criterionText,
      answerText: "Fictional answer without evidence" }))
      .toEqual({ result: "unclear", span: null });
    expect(await model.interpret({ criterionText,
      answerText: "I worked as a hospital nurse last year." }))
      .toEqual({ result: "unclear", span: null });
    runPending.mockResolvedValueOnce({ status: "processed", results: [
      { answerId: "private-id", status: "unavailable" },
    ] });
    expect(await runGate2ScreeningFixtureSweep(verifiedProject)).toBe("unavailable");
  });
});
