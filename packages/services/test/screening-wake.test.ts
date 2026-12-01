import { describe, expect, it, vi } from "vitest";
import { runPendingQualifiedScreeningWakes,
  runQualifiedScreeningDecisionWake } from "../src/screening-wake.js";

const id = "a9f30000-0000-4000-8000-000000000004";
const claim = {
  answerId: id, leaseId: "a9f30000-0000-4000-8000-000000000005",
  promptDigest: "a".repeat(64), promptVersion: "screening-v1",
  providerModel: "synthetic-model",
  ruleId: "a9f30000-0000-4000-8000-000000000003", ruleVersion: 1,
  sourceVersion: "a9f30000-0000-4000-8000-000000000099",
  status: "claimed", studyId: "90600000-0000-4000-8000-000000000001",
};

function setup(value: unknown = claim) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "claim_gate2_qualified_screening_wake")
      return { data: value, error: null };
    if (name === "finish_gate2_qualified_screening_wake")
      return { data: { status: "decided" }, error: null };
    throw new Error("Unexpected RPC " + name);
  });
  const model = { interpret: vi.fn(), evidenceSupports: vi.fn() };
  const decide = vi.fn().mockResolvedValue({ answerId: id });
  return { rpc, model, decide };
}

describe("qualified screening wake boundary", () => {
  it("does nothing with the default-off switch or a malformed answer identity", async () => {
    const { rpc, model, decide } = setup();
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: false, decide })).toBe("disabled");
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, "raw answer",
      { enabled: true, decide })).toBe("stale");
    expect(rpc).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("pins the claimed source version and closes the same lease", async () => {
    const { rpc, model, decide } = setup();
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true, decide })).toBe("decided");
    expect(decide).toHaveBeenCalledOnce();
    expect(decide.mock.calls[0]?.[2]).toEqual({
      studyId: claim.studyId, answerId: id, ruleId: claim.ruleId,
      ruleVersion: 1, providerModel: claim.providerModel,
      promptVersion: claim.promptVersion, promptDigest: claim.promptDigest,
      expectedSourceVersion: claim.sourceVersion,
    });
    expect(rpc).toHaveBeenCalledWith("finish_gate2_qualified_screening_wake", {
      supplied_answer_id: id, supplied_lease_id: claim.leaseId,
    });
  });

  it.each([
    { ...claim, answerText: "private sentinel" },
    { ...claim, answerId: "a9f30000-0000-4000-8000-000000000006" },
    { ...claim, sourceVersion: "unversioned" },
  ])("never sends a malformed or private claim to the model", async (value) => {
    const { rpc, model, decide } = setup(value);
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true, decide })).toBe("unavailable");
    expect(decide).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("keeps a denied or busy claim away from model input", async () => {
    for (const status of ["stale", "retry", "decided", "exhausted"] as const) {
      const { rpc, model, decide } = setup({ status });
      expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
        { enabled: true, decide })).toBe(status);
      expect(decide).not.toHaveBeenCalled();
    }
  });

  it("withholds model input when consent or source rotates after claim", async () => {
    let claims = 0;
    const rpc = vi.fn(async (name: string) => {
      if (name === "claim_gate2_qualified_screening_wake")
        return { data: ++claims === 1 ? claim : { status: "stale" }, error: null };
      if (name === "get_gate2_current_qualified_screening_decision" ||
          name === "get_gate2_screening_decision" ||
          name === "current_gate2_screening_model_source")
        return { data: null, error: null };
      if (name === "get_gate2_screening_rule") return { data: {
        id: claim.ruleId, studyId: claim.studyId,
        criterionId: "a9f30000-0000-4000-8000-000000000001",
        version: 1, criterionKind: "must",
        criterionText: "Worked as a hospital nurse in the past 12 months",
        timeframeText: "past 12 months",
        question: "Have you worked as a hospital nurse in the past 12 months?",
        approvedAt: "2026-11-25T00:00:00+00:00",
      }, error: null };
      if (name === "finish_gate2_qualified_screening_wake")
        return { data: { status: "stale" }, error: null };
      throw new Error("Unexpected RPC " + name);
    });
    const model = { interpret: vi.fn(), evidenceSupports: vi.fn() };
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true })).toBe("stale");
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true })).toBe("stale");
    expect(model.interpret).not.toHaveBeenCalled();
    expect(model.evidenceSupports).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith("commit_gate2_qualified_screening_decision",
      expect.anything());
  });

  it("cannot report decided when qualification or commit fails", async () => {
    const { rpc, model, decide } = setup();
    decide.mockResolvedValue(null);
    rpc.mockImplementation(async (name: string) =>
      name === "claim_gate2_qualified_screening_wake"
        ? { data: claim, error: null }
        : { data: { status: "retry" }, error: null });
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true, decide })).toBe("retry");
    expect(rpc).toHaveBeenCalledWith("finish_gate2_qualified_screening_wake",
      { supplied_answer_id: id, supplied_lease_id: claim.leaseId });
  });

  it("reports the stored decision after the model response is lost", async () => {
    const { rpc, model, decide } = setup();
    decide.mockResolvedValue(null);
    expect(await runQualifiedScreeningDecisionWake({ rpc }, model, id,
      { enabled: true, decide })).toBe("decided");
    expect(rpc).toHaveBeenCalledWith("finish_gate2_qualified_screening_wake",
      { supplied_answer_id: id, supplied_lease_id: claim.leaseId });
    expect(decide).toHaveBeenCalledOnce();
  });

  it("polls ID-only current work only when enabled", async () => {
    const { model, decide } = setup();
    const rpc = vi.fn(async (name: string) => {
      if (name === "list_gate2_pending_screening_wakes")
        return { data: [{ answerId: id }], error: null };
      if (name === "claim_gate2_qualified_screening_wake")
        return { data: claim, error: null };
      if (name === "finish_gate2_qualified_screening_wake")
        return { data: { status: "decided" }, error: null };
      throw new Error("Unexpected RPC " + name);
    });
    expect(await runPendingQualifiedScreeningWakes({ rpc }, model,
      { enabled: false, decide })).toEqual({ status: "disabled" });
    expect(rpc).not.toHaveBeenCalled();
    expect(await runPendingQualifiedScreeningWakes({ rpc }, model,
      { enabled: true, limit: 1, decide })).toEqual({
        status: "processed", results: [{ answerId: id, status: "decided" }] });
    expect(rpc).toHaveBeenCalledWith("list_gate2_pending_screening_wakes",
      { supplied_limit: 1 });
    expect(decide).toHaveBeenCalledOnce();
  });

  it.each([
    { rows: [{ answerId: id, answerText: "private sentinel" }] },
    { rows: [{ answerId: id }, { answerId: id }] },
    { rows: [{ answerId: "not a UUID" }] },
  ])("rejects malformed poll responses before any model or claim", async ({ rows }) => {
    const { model, decide } = setup();
    const rpc = vi.fn(async () => ({ data: rows, error: null }));
    expect(await runPendingQualifiedScreeningWakes({ rpc }, model,
      { enabled: true, limit: 2, decide })).toEqual({
        status: "unavailable" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(decide).not.toHaveBeenCalled();
  });
});
