import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/respondent/earnings/route";

const { getClaims, rpc } = vi.hoisted(() => ({ getClaims: vi.fn(), rpc: vi.fn() }));
vi.mock("./auth/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("./auth/supabase")>(),
  requestSession: () => ({ client: { auth: { getClaims }, rpc },
    commit: (response: Response) => response }),
}));

function get() {
  return GET(new NextRequest("https://labs.example.test/api/respondent/earnings"));
}
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("current respondent earnings", () => {
  it("is disabled by default and requires a signed-in respondent", async () => {
    expect((await get()).status).toBe(404);
    vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
    getClaims.mockResolvedValue({ data: { claims: {} }, error: null });
    expect((await get()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads a private current snapshot and fails closed on denied or failed reads", async () => {
    vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: "respondent" } }, error: null });
    const earnings = { currency: "usd", earnedCents: 300, deliveredCents: 0,
      containsFictionalMoney: true,
      sessions: [{ sessionId: "session", studyId: "study", earnedCents: 300,
        payoutStatus: "pending", simulationProvenance: "fictional" }],
      referral: { verifiedProfiles: 4, vestedBonusCents: 0,
        payoutStatus: "not_vested", payoutId: null, deliveredAt: null,
        simulationProvenance: "unverified" } };
    rpc.mockResolvedValueOnce({ data: earnings, error: null });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(earnings);
    expect(rpc).toHaveBeenCalledWith("read_gate2_current_respondent_earnings");
    rpc.mockResolvedValueOnce({ data: { ...earnings,
      containsFictionalMoney: false }, error: null });
    expect((await get()).status).toBe(503);
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await get()).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    expect((await get()).status).toBe(503);
  });

  it("withholds persisted fictional amounts after the preview flag turns off", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
    vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: "fictional-respondent" } }, error: null });
    const synthetic = { currency: "usd", earnedCents: 1500, deliveredCents: 1500,
      containsFictionalMoney: true, sessions: [{ sessionId: "session",
        studyId: "study", earnedCents: 1500, payoutStatus: "delivered",
        simulationProvenance: "fictional",
        payoutId: "22222222-2222-4222-8222-222222222222",
        deliveredAt: "2026-11-26T07:00:00Z" }],
      referral: { verifiedProfiles: 0, vestedBonusCents: 0,
        payoutStatus: "not_vested", payoutId: null, deliveredAt: null,
        simulationProvenance: "unverified" } };
    rpc.mockResolvedValue({ data: synthetic, error: null });
    expect((await get()).status).toBe(200);
    rpc.mockClear();

    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "false");
    const response = await get();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("preserves mixed row provenance without inventing a mock label for unverified money", async () => {
    vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: "respondent" } }, error: null });
    const mixed = { currency: "usd", earnedCents: 200, deliveredCents: 0,
      containsFictionalMoney: true,
      sessions: [
        { sessionId: "one", studyId: "study-one", earnedCents: 100,
          payoutStatus: "pending", simulationProvenance: "fictional" },
        { sessionId: "two", studyId: "study-two", earnedCents: 100,
          payoutStatus: "pending", simulationProvenance: "unverified" },
      ], referral: { verifiedProfiles: 0, vestedBonusCents: 0,
        payoutStatus: "not_vested", payoutId: null, deliveredAt: null,
        simulationProvenance: "unverified" } };
    rpc.mockResolvedValueOnce({ data: mixed, error: null });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(mixed);
  });
});
