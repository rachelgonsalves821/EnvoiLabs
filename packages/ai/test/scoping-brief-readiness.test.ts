import { describe, expect, it } from "vitest";
import { assessScopingBriefStructure } from "../src/scoping-brief-readiness.js";
import { type ScopingState } from "../src/scoping-flow.js";

const ready: ScopingState = { stage: "complete", brief: {
  title: "Late-night orders", decision: "Which fee should we test?",
  hypotheses: ["Fees deter small orders", "Speed matters more"],
  criteria: [
    { kind: "must", text: "Ordered food in the last 30 days" },
    { kind: "nice", text: "Compared delivery apps in the last 30 days" },
    { kind: "exclude", text: "Worked for a delivery app in the last 30 days" },
  ], targetCompletes: 10, stimulus: null, deadlineAt: "2027-02-01T00:00:00.000Z",
} };
const guide = { coreQuestions: [
  "When did you last order food?", "What happened before you chose an app?",
  "What did you compare?", "How did you decide on the fee?",
  "What happened when the order arrived?", "What would you change about that experience?",
] };

describe("scoping brief structural preflight", () => {
  it("returns a review-required brief only with a complete versioned scope and guide", () => {
    expect(assessScopingBriefStructure(ready, guide, Date.parse("2027-01-01T00:00:00Z")))
      .toMatchObject({ humanReviewRequired: true, brief: { targetCompletes: 10 } });
  });

  it("withholds missing title or guide, identity-only criteria, and duplicate evidence", () => {
    const now = Date.parse("2027-01-01T00:00:00Z");
    expect(assessScopingBriefStructure({ ...ready,
      brief: { ...ready.brief, title: undefined } }, guide, now)).toBeNull();
    expect(assessScopingBriefStructure(ready, { coreQuestions: guide.coreQuestions.slice(0, 4) }, now)).toBeNull();
    expect(assessScopingBriefStructure({ ...ready, brief: { ...ready.brief,
      criteria: [{ kind: "must", text: "Students" }, ready.brief.criteria![1]] } }, guide, now)).toBeNull();
    expect(assessScopingBriefStructure({ ...ready, brief: { ...ready.brief,
      hypotheses: ["Same", "same"] } }, guide, now)).toBeNull();
    expect(assessScopingBriefStructure(ready, { coreQuestions: [
      ...guide.coreQuestions.slice(0, 5), guide.coreQuestions[0],
    ] }, now)).toBeNull();
  });

  it("withholds pre-complete, undersized and expired briefs before any quote", () => {
    const now = Date.parse("2027-01-01T00:00:00Z");
    expect(assessScopingBriefStructure({ ...ready, stage: "deadlineAt" }, guide, now)).toBeNull();
    expect(assessScopingBriefStructure({ ...ready, brief: { ...ready.brief,
      targetCompletes: 9 } }, guide, now)).toBeNull();
    expect(assessScopingBriefStructure(ready, guide, Date.parse("2027-03-01T00:00:00Z"))).toBeNull();
  });
});
