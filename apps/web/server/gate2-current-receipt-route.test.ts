import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/researcher/studies/[studyId]/receipt/route";

const { getClaims, rpc } = vi.hoisted(() => ({ getClaims: vi.fn(), rpc: vi.fn() }));
vi.mock("./auth/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("./auth/supabase")>(),
  requestSession: () => ({ client: { auth: { getClaims }, rpc },
    commit: (response: Response) => response }),
}));

const studyId = "11111111-1111-4111-8111-111111111111";
function get(id = studyId) {
  return GET(new NextRequest(`https://labs.example.test/api/researcher/studies/${id}/receipt`),
    { params: Promise.resolve({ studyId: id }) });
}
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("current researcher money receipt", () => {
  it("is disabled by default and checks MFA before a database read", async () => {
    expect((await get()).status).toBe(404);
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: studyId, aal: "aal1" } }, error: null });
    expect((await get()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns a private current snapshot and hides a foreign or missing study", async () => {
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: studyId, aal: "aal2" } }, error: null });
    expect((await get("bad-id")).status).toBe(404);
    const receipt = { studyId, quoteId: studyId, paymentStatus: "paid",
      totalCents: 10000, simulationProvenance: "fictional",
      refund: { status: "reserved", amountCents: 2000,
        simulationProvenance: "fictional" } };
    rpc.mockResolvedValueOnce({ data: receipt, error: null });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(receipt);
    expect(rpc).toHaveBeenCalledWith("read_gate2_current_researcher_receipt",
      { supplied_study_id: studyId });
    rpc.mockResolvedValueOnce({ data: { ...receipt,
      refund: { ...receipt.refund, simulationProvenance: "unverified" } }, error: null });
    expect((await get()).status).toBe(503);
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await get()).status).toBe(404);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    expect((await get()).status).toBe(503);
  });

  it("withholds a persisted fictional paid/refund receipt after preview mode turns off", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
    vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
    getClaims.mockResolvedValue({ data: { claims: { sub: studyId, aal: "aal2" } }, error: null });
    rpc.mockResolvedValue({ data: { studyId, paymentStatus: "paid", totalCents: 10000,
      simulationProvenance: "fictional",
      refund: { status: "reserved", amountCents: 2000,
        simulationProvenance: "fictional" } }, error: null });
    expect((await get()).status).toBe(200);
    rpc.mockClear();

    vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "false");
    const response = await get();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
  });
});
