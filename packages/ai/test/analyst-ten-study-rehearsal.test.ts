import { expect, it, vi } from "vitest";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence } from
  "../src/analyst-map-reduce.js";
import { draftHypothesisAssessment } from "../src/analyst-hypothesis-draft.js";

const id = (n: number) => `d7300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const topics = ["receipt clarity", "checkout speed", "delivery tracking",
  "order timing", "package size", "pickup directions", "item photos",
  "return steps", "fee explanation", "arrival updates"] as const;
const handCounts = [2, 3, 4, 5, 6, 7, 8, 2, 4, 6] as const;
const model = "fictional-replay-v1";
const mapVersion = "analyst-map-v1";
const reduceVersion = "analyst-reduce-v3";
const digest = "a".repeat(64);

const cases = Object.freeze(topics.map((topic, index) => {
  const studyId = id(1000 + index);
  const questionId = id(2000 + index);
  const sources = Object.freeze(Array.from({ length: 10 }, (_, sourceIndex) => {
    const phrase = sourceIndex < handCounts[index]! ? `valued ${topic}` :
      `preferred another option over ${topic}`;
    return Object.freeze({ studyId, transcriptId: id(10_000 + index * 10 + sourceIndex),
      sourceVersion: id(20_000 + index * 10 + sourceIndex), questionId,
      redactedText: `Invented 🧪 answer ${sourceIndex + 1}: ${phrase}.`,
      policyDigest: digest, qualificationDigest: "b".repeat(64), phrase });
  }));
  return Object.freeze({ studyId, questionId, topic, handCount: handCounts[index]!,
    expectedClaim: `Some respondents valued ${topic}.`, sources });
}));

function exactSpan(text: string, phrase: string) {
  const offset = text.indexOf(phrase);
  if (offset < 0) throw new Error("Invented fixture span missing");
  const startChar = Array.from(text.slice(0, offset)).length;
  return { startChar, endChar: startChar + Array.from(phrase).length, exactText: phrase };
}

it("rehearses ten frozen fictional studies through map, reduce, screen and private proposal", async () => {
  const ids = cases.flatMap((item) => [item.studyId, ...item.sources.flatMap((source) =>
    [source.transcriptId, source.sourceVersion])]);
  expect(new Set(ids).size).toBe(ids.length);
  const rows: { studyId: string; themeCoverage: number; exactQuotes: number;
    proposedQuotes: number; countError: number; unsupportedClaims: number;
    proposalGrounded: boolean }[] = [];
  for (const item of cases) {
    const hypothesis = `Would ${item.topic} help the next decision?`;
    const guideQuestions = [0, 1, 2, 3].map((n) => ({ id: n === 0 ? item.questionId
      : id(30_000 + topics.indexOf(item.topic) * 4 + n),
    text: `Invented question ${n + 1}?` }));
    const snapshot = { studyId: item.studyId,
      decisionQuestion: `What mattered about ${item.topic}?`, hypotheses: [hypothesis],
      guideQuestions, sources: item.sources.map((source) => ({ studyId: source.studyId,
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
        questionId: source.questionId, redactedText: source.redactedText,
        policyDigest: source.policyDigest,
        qualificationDigest: source.qualificationDigest })) };
    const port = { readCurrent: vi.fn(async () => snapshot),
      authorize: vi.fn(async () => true) };
    const quote = (source: typeof item.sources[number]) => ({ studyId: item.studyId,
      transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
      ...exactSpan(source.redactedText, source.phrase),
      rationale: "Invented private rationale", confidence: 0.9 });
    const output = { version: 2, executiveAnswer: item.expectedClaim,
      themes: [{ claim: item.expectedClaim, count: item.handCount, total: 10,
        confidence: item.handCount >= 6 ? "high" : item.handCount >= 3 ? "medium" : "low",
        supportingQuotes: item.sources.slice(0, item.handCount).map(quote),
        contradictingQuotes: item.sources.slice(item.handCount).map(quote) }],
      hypotheses: [{ hypothesis, result: "untested" }],
      followUpBrief: { title: `Invented ${item.topic} follow-up`,
        decision: `Which ${item.topic} option helps?`, hypotheses: [hypothesis],
        criteria: [], targetCompletes: 10, stimulus: null,
        deadlineAt: "2026-12-15T00:00:00.000Z" } };
    const generate = vi.fn(async (request: { promptVersion: string;
      messages: readonly { content: string }[] }) => {
      if (request.promptVersion === mapVersion) {
        const payload = JSON.parse(request.messages[0]!.content) as { transcriptId: string };
        const source = item.sources.find((row) => row.transcriptId === payload.transcriptId)!;
        return { output: { version: 1, transcriptId: source.transcriptId,
          sourceVersion: source.sourceVersion, questionId: item.questionId,
          codes: [{ label: source.phrase, hypothesis,
            ...exactSpan(source.redactedText, source.phrase) }] },
        model, inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 };
      }
      return { output, model, inputTokens: 1, outputTokens: 1,
        latencyMs: 1, costMicros: 0 };
    });
    const draft = await runAnalystMapReduceDraft(port, { generate }, { studyId: item.studyId,
      providerModel: model, timeoutMs: 10_000, mapPromptVersion: mapVersion,
      mapSystemPrompt: "Frozen invented map prompt.", reducePromptVersion: reduceVersion,
      reduceSystemPrompt: "Frozen invented reduce prompt." });
    expect(draft).not.toBeNull();
    expect(generate).toHaveBeenCalledTimes(11);
    const screened = await screenAnalystMapReduceV2Evidence(port, draft!);
    expect(screened).not.toBeNull();
    if (item === cases[0]) {
      // Exact quotes alone cannot establish that a free-form model claim is
      // supported. The independent hand label must still reject this claim.
      const unsupported = { ...output, themes: [{ ...output.themes[0]!,
        claim: "Invented unsupported claim about moon prices" }] };
      expect(await screenAnalystMapReduceV2Evidence(port,
        { ...draft!, output: unsupported })).not.toBeNull();
      expect(unsupported.themes[0]!.claim === item.expectedClaim).toBe(false);
    }
    const allQuotes = [...screened!.themes[0]!.supportingQuotes,
      ...screened!.themes[0]!.contradictingQuotes];
    const exactQuotes = allQuotes.filter((evidence) => {
      const source = item.sources.find((row) => row.transcriptId === evidence.transcriptId
        && row.sourceVersion === evidence.sourceVersion);
      return source && Array.from(source.redactedText)
        .slice(evidence.startChar, evidence.endChar).join("") === evidence.exactText;
    }).length;
    const reviewedSnapshot = { reportId: id(40_000 + topics.indexOf(item.topic)),
      studyId: item.studyId, findings: [], reviewedSupport: [],
      approvedRespondentIds: item.sources.map((_, n) => id(50_000 +
        topics.indexOf(item.topic) * 10 + n)),
      sourceRespondents: item.sources.map((source, n) => ({
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
        respondentId: id(50_000 + topics.indexOf(item.topic) * 10 + n) })) };
    const proposed = draftHypothesisAssessment(screened!, reviewedSnapshot,
      [hypothesis], [{ hypothesis, themePositions: [1] }], output.followUpBrief);
    rows.push({ studyId: item.studyId,
      themeCoverage: draft!.output.themes[0]?.claim === item.expectedClaim ? 1 : 0,
      exactQuotes, proposedQuotes: output.themes[0]!.supportingQuotes.length
        + output.themes[0]!.contradictingQuotes.length,
      countError: Math.abs(output.themes[0]!.count - item.handCount),
      unsupportedClaims: draft!.output.themes[0]?.claim === item.expectedClaim ? 0 : 1,
      proposalGrounded: !!proposed && proposed.brief.decision.includes(item.topic)
        && proposed.assessments[0]?.supportingRespondents === item.handCount });
    expect(JSON.stringify(screened)).not.toContain("Invented private rationale");
  }
  expect(rows).toHaveLength(10);
  expect(rows.every((row) => row.themeCoverage === 1 && row.exactQuotes === row.proposedQuotes
    && row.proposedQuotes === 10 && row.countError <= 1
    && row.unsupportedClaims === 0 && row.proposalGrounded)).toBe(true);
});
