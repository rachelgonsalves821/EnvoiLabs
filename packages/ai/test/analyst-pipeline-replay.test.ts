import { expect, it, vi } from "vitest";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence,
  type AnalystMapReduceSnapshot } from "../src/analyst-map-reduce.js";
import { draftHypothesisAssessment } from "../src/analyst-hypothesis-draft.js";

const id = (n: number) => `b9710000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const hypothesis = "A clear receipt helps a fictional buyer decide.";
const questionId = id(2);
const phrase = (n: number) => n < 7 ? "clear receipt helped" : "receipt was confusing";
const sources = Array.from({ length: 10 }, (_, n) => ({ studyId,
  transcriptId: id(100 + n), sourceVersion: id(200 + n), questionId,
  redactedText: `Fictional 🍲 buyer ${n + 1}: ${phrase(n)}.`,
  policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) }));
const snapshot: AnalystMapReduceSnapshot = { studyId,
  decisionQuestion: "Would a clear receipt help the fictional purchase?",
  hypotheses: [hypothesis],
  guideQuestions: [2, 3, 4, 5].map((n) => ({ id: id(n), text: `Question ${n}?` })),
  sources };
const prompt = { studyId, providerModel: "offline-fixture-v1", timeoutMs: 10_000,
  mapPromptVersion: "heldout-map-v1", mapSystemPrompt: "Map exact fictional spans v1.",
  reducePromptVersion: "heldout-reduce-v1", reduceSystemPrompt: "Reduce fictional codes v1." };
const span = (source: typeof sources[number]) => {
  const exactText = phrase(sources.indexOf(source));
  const startChar = Array.from(source.redactedText.slice(0,
    source.redactedText.indexOf(exactText))).length;
  return { startChar, endChar: startChar + Array.from(exactText).length, exactText };
};
const quote = (source: typeof sources[number]) => ({ studyId,
  transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
  ...span(source), rationale: "Private invented rationale", confidence: 0.9 });
const brief = { title: "Fictional receipt follow-up", decision: "Which receipt format helps?",
  hypotheses: ["A concise receipt helps."], criteria: [], targetCompletes: 10,
  stimulus: null, deadlineAt: "2026-12-15T00:00:00.000Z" };
const reduce = { version: 2, executiveAnswer: "Private invented draft.",
  themes: [{ claim: "Seven fictional buyers wanted clarity", count: 7, total: 10,
    confidence: "high", supportingQuotes: sources.slice(0, 7).map(quote),
    contradictingQuotes: sources.slice(7).map(quote) }],
  hypotheses: [{ hypothesis, result: "untested" }], followUpBrief: brief };

it("replays ten distinct fictional answers through private evidence and score, then rejects stale input", async () => {
  let current = snapshot;
  const port = { readCurrent: vi.fn(async () => current),
    authorize: vi.fn(async ({ purpose }: { purpose: string }) => purpose === "ai_analysis") };
  const generate = vi.fn(async (request: { promptVersion: string;
    messages: readonly { content: string }[] }) => {
    let output: unknown;
    if (request.promptVersion === prompt.mapPromptVersion) {
      const input = JSON.parse(request.messages[0]!.content) as { transcriptId: string };
      const source = sources.find((item) => item.transcriptId === input.transcriptId)!;
      output = { version: 1, transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, questionId,
        codes: [{ label: "receipt decision", hypothesis, ...span(source) }] };
    } else {
      const input = JSON.parse(request.messages[0]!.content) as { maps: unknown[] };
      expect(input.maps).toHaveLength(10);
      output = reduce;
    }
    return { output, model: prompt.providerModel, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
  });
  const draft = await runAnalystMapReduceDraft(port, { generate }, prompt);
  expect(draft).not.toBeNull();
  expect(generate).toHaveBeenCalledTimes(11);
  const screened = await screenAnalystMapReduceV2Evidence(port, draft!);
  expect(screened?.themes[0]?.supportingQuotes).toHaveLength(7);
  expect(screened?.themes[0]?.contradictingQuotes).toHaveLength(3);
  expect(screened?.decisions).toHaveLength(10);
  const restricted = { reportId: id(500), studyId, findings: [], reviewedSupport: [],
    approvedRespondentIds: sources.map((_, n) => id(300 + n)),
    sourceRespondents: sources.map((source, n) => ({ transcriptId: source.transcriptId,
      sourceVersion: source.sourceVersion, respondentId: id(300 + n) })) };
  const assessment = draftHypothesisAssessment(screened!, restricted,
    [hypothesis], [{ hypothesis, themePositions: [1] }], draft!.output.followUpBrief);
  expect(assessment?.assessments[0]).toMatchObject({ score: { numerator: 4,
    denominator: 10 }, supportingRespondents: 7, contradictingRespondents: 3 });
  expect(assessment?.reviewRequired).toBe(true);
  expect(JSON.stringify(assessment)).not.toContain("Private invented rationale");
  expect(JSON.stringify(assessment)).not.toContain("Private invented draft");
  // A categorical model verdict is permitted only as private draft input. It
  // cannot supply a reviewed link, alter the evidence balance, or be returned.
  const asserted = { ...draft!, output: { ...reduce,
    hypotheses: [{ hypothesis, result: "supported" as const }] } };
  const assertedScreen = await screenAnalystMapReduceV2Evidence(port, asserted);
  expect(assertedScreen).not.toBeNull();
  expect(draftHypothesisAssessment(assertedScreen!, restricted, [hypothesis], [], brief))
    .toBeNull();
  const fromAsserted = draftHypothesisAssessment(assertedScreen!, restricted,
    [hypothesis], [{ hypothesis, themePositions: [1] }], brief);
  expect(fromAsserted?.assessments[0]?.score).toEqual({ numerator: 4, denominator: 10 });
  expect(fromAsserted?.assessments[0]).not.toHaveProperty("result");
  expect(JSON.stringify(fromAsserted)).not.toContain("supported");
  const alteredQuote = { ...draft!, output: { ...reduce, themes: [{ ...reduce.themes[0]!,
    supportingQuotes: [{ ...reduce.themes[0]!.supportingQuotes[0]!,
      exactText: "invented quote" }, ...reduce.themes[0]!.supportingQuotes.slice(1)] }] } };
  expect(await screenAnalystMapReduceV2Evidence(port, alteredQuote)).toBeNull();
  current = { ...snapshot, sources: snapshot.sources.map((source, n) => n === 0
    ? { ...source, sourceVersion: id(999) } : source) };
  expect(await screenAnalystMapReduceV2Evidence(port, draft!)).toBeNull();
});
