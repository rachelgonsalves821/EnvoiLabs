import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../app/api/researcher/studies/[studyId]/scope/route";

const { getClaims, rpc } = vi.hoisted(() => ({
  getClaims: vi.fn(), rpc: vi.fn(),
}));
vi.mock("./auth/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("./auth/supabase")>(),
  requestSession: () => ({ client: { auth: { getClaims }, rpc },
    commit: (response: Response) => response }),
}));

const origin = "https://labs.example.test";
const studyId = "11111111-1111-4111-8111-111111111111";
const guideDigest = "a".repeat(64);
const criteriaDigest = "b".repeat(64);
const deadlineAt = "2026-12-05T18:00:00.000Z";
const body = { briefVersion: 1, guideDigest, criteriaDigest, deadlineAt };
const params = { params: Promise.resolve({ studyId }) };
function post(value: unknown = body, requestOrigin = origin) {
  return POST(new NextRequest(`${origin}/api/researcher/studies/${studyId}/scope`, {
    method: "POST", body: JSON.stringify(value),
    headers: { origin: requestOrigin, "content-type": "application/json" },
  }), params);
}
function get() {
  return GET(new NextRequest(`${origin}/api/researcher/studies/${studyId}/scope`), params);
}

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("researcher marketplace scope confirmation", () => {
  it("stays off by default and rejects cross-origin writes", async () => {
    expect((await post()).status).toBe(404);
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    expect((await post(body, "https://other.example.test")).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires MFA and rejects stale or invalid confirmation", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: studyId, aal: "aal1" } }, error: null });
    expect((await post()).status).toBe(403);
    expect((await post({ ...body, guideDigest: "invalid" })).status).toBe(400);
    getClaims.mockResolvedValue({ data: { claims: { sub: studyId, aal: "aal2" } }, error: null });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await post()).status).toBe(409);
    expect(rpc).toHaveBeenCalledWith("approve_gate2_marketplace_scope", {
      supplied_study_id: studyId, supplied_brief_version: 1,
      supplied_guide_digest: guideDigest,
      supplied_criteria_digest: criteriaDigest,
      supplied_deadline_at: deadlineAt,
    });
  });

  it("returns a private current draft and confirmed scope", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_APP_ORIGIN", origin);
    getClaims.mockResolvedValue({ data: { claims: { sub: studyId, aal: "aal2" } }, error: null });
    const scope = { studyId, state: "draft", briefVersion: 1, guideDigest,
      criteriaDigest,
      targetCompletes: 10, coreQuestionCount: 4, lengthMinutes: 15,
      coreQuestions: ["First?", "Second?", "Third?", "Fourth?"],
      decision: "Which option reduces hesitation?",
      hypotheses: ["A clear first choice reduces hesitation."],
      criteria: [{ kind: "must", text: "Currently a student",
        attributeKey: "student", operator: "eq", value: true }],
      deadlineAt: null };
    rpc.mockResolvedValueOnce({ data: scope, error: null });
    const current = await get();
    expect(current.status).toBe(200);
    expect(current.headers.get("cache-control")).toBe("private, no-store");
    expect(await current.json()).toEqual(scope);
    rpc.mockResolvedValueOnce({ data: { ...scope, hypotheses: [] }, error: null });
    expect((await get()).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: true, error: null });
    const approved = await post();
    expect(approved.status).toBe(200);
    expect(approved.headers.get("cache-control")).toBe("private, no-store");
    expect(await approved.json()).toEqual({ studyId, state: "brief_ready" });

    rpc.mockResolvedValueOnce({ data: { ...scope, state: "brief_ready",
      lengthMinutes: 10, deadlineAt: "2026-12-05T13:00:00-05:00" },
    error: null });
    const reread = await get();
    expect(reread.status).toBe(200);
    expect(reread.headers.get("cache-control")).toBe("private, no-store");
    expect(await reread.json()).toEqual({ ...scope, state: "brief_ready",
      lengthMinutes: 10, deadlineAt });

    rpc.mockResolvedValueOnce({ data: { ...scope, state: "brief_ready",
      lengthMinutes: 10, deadlineAt: "2026-12-05T18:00:00+00:00" },
    error: null });
    const postgresUtc = await get();
    expect(postgresUtc.status).toBe(200);
    expect((await postgresUtc.json()).deadlineAt).toBe(deadlineAt);

    rpc.mockResolvedValueOnce({ data: { ...scope, state: "brief_ready",
      deadlineAt: "not a PostgreSQL timestamp" }, error: null });
    expect((await get()).status).toBe(404);
  });
});
