import { expect, it, vi } from "vitest";
import { analystTextDigest } from "../src/analyst-draft.js";
import { qualifiedAnalysisBindingKey, runCurrentQualifiedAnalysis,
  type FrozenQualifiedAnalysisSnapshot } from "../src/current-analysis-run.js";

const id = (n: number) => `b9710000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const guideQuestions = [2, 3, 4, 5].map((n) => ({ id: id(n), text: `Question ${n}?` }));
const approvedSessions = Array.from({ length: 10 }, (_, n) => ({
  respondentId: id(100 + n), sessionId: id(200 + n) }));
const redactedText = "Fictional 🍲 approved answer.";
const policyDigest = "a".repeat(64);
const qualificationDigest = "b".repeat(64);
const guideDigest = "c".repeat(64);
const input = { studyId, providerModel: "offline-only", timeoutMs: 10_000,
  mapPromptVersion: "map-v1", mapSystemPrompt: "Fictional map.",
  reducePromptVersion: "reduce-v1", reduceSystemPrompt: "Fictional reduce." };

it("requires exact frozen UI-approved decision and hypothesis bytes before model or save", async () => {
  const redactedTextDigest = await analystTextDigest(redactedText);
  const sources = approvedSessions.flatMap((owner, ownerIndex) =>
    guideQuestions.map((question, questionIndex) => {
      const n = ownerIndex * 4 + questionIndex;
      const sourceVersion = id(500 + n);
      return { studyId, transcriptId: id(400 + n), sourceVersion,
        respondentId: owner.respondentId, sessionId: owner.sessionId,
        questionId: question.id, redactedText, policyDigest, qualificationDigest,
        receipt: { sourceVersion, redactedTextDigest,
          policyDigest, qualificationDigest } };
    }));
  const approved: FrozenQualifiedAnalysisSnapshot = {
    studyId, quoteId: id(300), sourceSetVersion: id(301),
    consentRevision: id(302), reviewerReceiptId: id(303),
    briefVersion: 1, pricingConfigVersion: 1, guideDigest,
    decisionQuestion: "Which fictional receipt helps the purchase?",
    hypotheses: ["A clear receipt helps."], guideQuestions,
    approvedSessions, sources,
  };
  const originalKey = await qualifiedAnalysisBindingKey(approved, studyId);
  expect(originalKey).not.toBeNull();
  for (const changed of [
    { ...approved, decisionQuestion: `${approved.decisionQuestion} changed` },
    { ...approved, hypotheses: ["A different receipt helps."] },
  ]) expect(await qualifiedAnalysisBindingKey(changed, studyId)).not.toBe(originalKey);

  const generate = vi.fn(async () => { throw new Error("provider must remain offline"); });
  const writePrivateProposal = vi.fn(async () => true);
  for (const invalid of [
    { ...approved, decisionQuestion: "" },
    { ...approved, hypotheses: [] },
  ]) {
    const port = { readFrozenCurrent: vi.fn(async () => invalid),
      authorizeCurrent: vi.fn(async () => true),
      attestPrivateOutput: vi.fn(async () => null), writePrivateProposal };
    expect(await runCurrentQualifiedAnalysis(port, { generate }, input)).toBe("withheld");
    expect(port.authorizeCurrent).not.toHaveBeenCalled();
  }
  for (const changed of [
    { ...approved, decisionQuestion: `${approved.decisionQuestion} changed` },
    { ...approved, hypotheses: ["A different receipt helps."] },
  ]) {
    let reads = 0;
    const port = { readFrozenCurrent: vi.fn(async () => ++reads === 1 ? approved : changed),
      authorizeCurrent: vi.fn(async () => true),
      attestPrivateOutput: vi.fn(async () => null), writePrivateProposal };
    expect(await runCurrentQualifiedAnalysis(port, { generate }, input)).toBe("withheld");
    expect(port.authorizeCurrent).not.toHaveBeenCalled();
  }
  expect(generate).not.toHaveBeenCalled();
  expect(writePrivateProposal).not.toHaveBeenCalled();
});
