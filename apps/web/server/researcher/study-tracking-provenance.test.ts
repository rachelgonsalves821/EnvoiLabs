import { afterEach, expect, it, vi } from "vitest";
import { cookies } from "next/headers";
import { sessionClient } from "../auth/supabase";
import { readCurrentFictionalPaymentProvenance } from "./study-tracking";

vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("../auth/supabase", () => ({ sessionClient: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("uses the current private receipt marker rather than a preview flag", async () => {
  vi.mocked(cookies).mockResolvedValue({ getAll: () => [] } as never);
  const rpc = vi.fn();
  vi.mocked(sessionClient).mockReturnValue({ rpc } as never);
  const studyId = "11111111-1111-4111-8111-111111111111";
  rpc.mockResolvedValueOnce({ data: { simulationProvenance: "fictional" }, error: null });
  expect(await readCurrentFictionalPaymentProvenance(studyId)).toBe(true);
  expect(rpc).toHaveBeenCalledWith("read_gate2_current_researcher_receipt",
    { supplied_study_id: studyId });
  rpc.mockResolvedValueOnce({ data: { simulationProvenance: "unverified" }, error: null });
  expect(await readCurrentFictionalPaymentProvenance(studyId)).toBe(false);
  rpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await readCurrentFictionalPaymentProvenance(studyId)).toBe(false);
  rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
  expect(await readCurrentFictionalPaymentProvenance(studyId)).toBe(false);
});
