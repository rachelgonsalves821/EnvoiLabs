import { describe, expect, it } from "vitest";
import { acceptScopingTurn, type ScopingState } from "../src/scoping-flow.js";

const reply = (briefPatch: object, message = "What would you like to learn?") => ({
  message, quickReplies: ["A recent decision", "Something else"], briefPatch,
});
const initial: ScopingState = { stage: "decision", brief: {} };
const who = [{ kind: "must" as const, text: "Ordered food in the last 30 days" },
  { kind: "nice" as const, text: "Compared apps in the last 30 days" }];

describe("offline scoping turn boundary", () => {
  it("builds one ordered patch and announcement per turn without completing a study", () => {
    let state = initial;
    const steps = [
      reply({ decision: "Which late-night fee should we test?" }),
      reply({ hypotheses: ["Fees matter", "Speed matters"] }),
      reply({ criteria: who }),
      reply({ criteria: [...who, { kind: "exclude", text: "Worked for a delivery app in the last 30 days" }] }),
      reply({ targetCompletes: 10 }), reply({ stimulus: null }),
      reply({ deadlineAt: "2027-01-10T00:00:00.000Z" }),
    ];
    for (const proposed of steps) {
      const accepted = acceptScopingTurn(state, proposed);
      expect(accepted?.changeAnnouncement).toMatch(/brief|exclusions/u);
      expect(accepted?.briefPatch).toEqual(proposed.briefPatch);
      state = accepted!.state;
    }
    expect(state.stage).toBe("complete");
    expect(state.brief.criteria).toHaveLength(3);
    expect(acceptScopingTurn(state, steps[0])).toBeNull();
  });

  it("rejects skipped, bundled, leading identity-only, and malformed model turns", () => {
    expect(acceptScopingTurn(initial, reply({ hypotheses: ["One", "Two"] }))).toBeNull();
    expect(acceptScopingTurn(initial, reply({ decision: "Test fees", targetCompletes: 10 }))).toBeNull();
    expect(acceptScopingTurn(initial, reply({ decision: "Test fees" }, "One? Two?"))).toBeNull();
    expect(acceptScopingTurn(initial, reply({ decision: "Test fees" }, `${"word ".repeat(81)}?`))).toBeNull();
    expect(acceptScopingTurn(initial, { ...reply({ decision: "Test fees" }), quickReplies: ["Yes", "No"] })).toBeNull();
    const criteriaState: ScopingState = { stage: "who", brief: { decision: "Test fees", hypotheses: ["Fees", "Speed"] } };
    expect(acceptScopingTurn(criteriaState, reply({ criteria: [
      { kind: "must", text: "Students" }, who[1],
    ] }))).toBeNull();
    expect(acceptScopingTurn(criteriaState, reply({ criteria: [who[0], { ...who[1], kind: "exclude" }] }))).toBeNull();
  });

  it("preserves existing criteria and refuses an exclusion rewrite", () => {
    const state: ScopingState = { stage: "exclusions", brief: { criteria: who } };
    expect(acceptScopingTurn(state, reply({ criteria: [{ ...who[0], text: "Changed" }, who[1]] }))).toBeNull();
    const accepted = acceptScopingTurn(state, reply({ criteria: who }));
    expect(accepted?.state.stage).toBe("targetCompletes");
    expect(accepted?.changeAnnouncement).toMatch(/no additional exclusions/u);
  });
});
