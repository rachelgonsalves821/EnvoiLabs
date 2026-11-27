import { expect, it, vi } from "vitest";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence,
  type AnalystMapReduceSnapshot } from "../src/analyst-map-reduce.js";
import { draftHypothesisAssessment, prepareReviewedHypothesisProposal,
  type QualifiedHypothesisSnapshot } from "../src/analyst-hypothesis-draft.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const questionId = id(2);
const texts = Array.from({ length: 10 }, (_, index) => {
  const number = index + 1;
  return `Synthetic 😀 buyer ${number}: ${number <= 6 ? "quick checkout" :
    number <= 8 ? "slow checkout" : "receipt needed"}${number <= 2 ?
    "; no receipt needed" : ""}.`;
});
const sources = texts.map((redactedText, index) => ({ studyId,
  transcriptId: id(100 + index), sourceVersion: id(200 + index), questionId,
  redactedText, policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) }));
const snapshot: AnalystMapReduceSnapshot = { studyId,
  decisionQuestion: "What helped fictional buyers decide?",
  hypotheses: ["Quick checkout matters.", "Receipts influence trust."],
  guideQuestions: [2, 3, 4, 5].map((n) => ({ id: id(n), text: `Fictional question ${n}?` })),
  sources };
const input = { studyId, providerModel: "fictional-only", timeoutMs: 10_000,
  mapPromptVersion: "cohort-map-v1", mapSystemPrompt: "Map fictional exact spans.",
  reducePromptVersion: "cohort-reduce-v1", reduceSystemPrompt: "Reduce fictional codes." };

function span(source: typeof sources[number], exactText: string) {
  const index = source.redactedText.indexOf(exactText);
  if (index < 0) throw new Error("Fictional quote absent");
  const startChar = Array.from(source.redactedText.slice(0, index)).length;
  return { startChar, endChar: startChar + Array.from(exactText).length, exactText };
}

function quote(source: typeof sources[number], exactText: string) {
  return { studyId, transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
    ...span(source, exactText), rationale: "Private fictional rationale", confidence: 0.9 };
}

const privateOutput = { version: 2, executiveAnswer: "Several fictional buyers valued speed; a few wanted a receipt.",
  themes: [
    { claim: "Six buyers valued quick checkout", count: 6, total: 10, confidence: "high",
      supportingQuotes: sources.slice(0, 6).map((source) => quote(source, "quick checkout")),
      contradictingQuotes: sources.slice(6, 8).map((source) => quote(source, "slow checkout")) },
    { claim: "Two buyers wanted a receipt", count: 2, total: 10, confidence: "low",
      supportingQuotes: sources.slice(8).map((source) => quote(source, "receipt needed")),
      contradictingQuotes: sources.slice(0, 2).map((source) => quote(source, "no receipt needed")) },
  ],
  hypotheses: [{ hypothesis: "Quick checkout matters.", result: "untested" },
    { hypothesis: "Receipts influence trust.", result: "untested" }],
  followUpBrief: { title: "Private fictional next study", decision: "Which receipt helps?",
    hypotheses: ["A short receipt helps."], criteria: [], targetCompletes: 10,
    stimulus: null, deadlineAt: "2026-12-01T00:00:00.000Z" } } as const;
const response = (output: unknown) => ({ output, model: "fictional-only",
  inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 });

it("maps ten fictional approved answers and screens supported, contradicted and low-confidence themes", async () => {
  let current: AnalystMapReduceSnapshot = snapshot;
  const port = { readCurrent: vi.fn(async () => current),
    authorize: vi.fn(async (request: { purpose: string }) => request.purpose === "ai_analysis") };
  const generate = vi.fn(async (request: { promptVersion: string;
    messages: readonly { content: string }[] }) => {
    if (request.promptVersion === input.mapPromptVersion) {
      const payload = JSON.parse(request.messages[0]!.content) as { transcriptId: string;
        sourceVersion: string; guideQuestion: { id: string }; redactedText: string };
      const source = sources.find((item) => item.transcriptId === payload.transcriptId);
      expect(source).toBeDefined();
      expect(payload).toMatchObject({ sourceVersion: source!.sourceVersion,
        guideQuestion: { id: questionId }, redactedText: source!.redactedText });
      const phrases = ["quick checkout", "slow checkout", "no receipt needed",
        "receipt needed"].filter((phrase) => source!.redactedText.includes(phrase)
          && !(phrase === "receipt needed" && source!.redactedText.includes("no receipt needed")));
      return response({ version: 1, transcriptId: source!.transcriptId,
        sourceVersion: source!.sourceVersion, questionId, codes: phrases.map((phrase) => ({
          label: phrase, hypothesis: null, ...span(source!, phrase) })) });
    }
    const reduced = JSON.parse(request.messages[0]!.content) as { maps: unknown[] };
    expect(reduced.maps).toHaveLength(10);
    expect(request.messages[0]!.content).not.toContain("Synthetic 😀 buyer");
    return response(privateOutput);
  });
  const draft = await runAnalystMapReduceDraft(port, { generate }, input);
  expect(generate).toHaveBeenCalledTimes(11);
  expect(draft).not.toBeNull();
  expect(draft).toMatchObject({ mapCount: 10, studyId, inputTokens: 11, outputTokens: 11 });
  expect(generate).toHaveBeenCalledTimes(11);
  const screened = await screenAnalystMapReduceV2Evidence(port, draft!);
  expect(screened?.themes.map((theme) => ({ position: theme.position,
    supporting: theme.supportingQuotes.length, contradicting: theme.contradictingQuotes.length })))
    .toEqual([{ position: 1, supporting: 6, contradicting: 2 },
      { position: 2, supporting: 2, contradicting: 2 }]);
  expect(screened?.decisions).toHaveLength(12);
  expect(screened?.decisions.every((decision) => decision.action === "accept")).toBe(true);
  expect(screened?.themes[0]?.supportingQuotes.map((item) => item.transcriptId))
    .toEqual(sources.slice(0, 6).map((item) => item.transcriptId));
  expect(screened?.themes[0]?.contradictingQuotes.map((item) => item.transcriptId))
    .toEqual(sources.slice(6, 8).map((item) => item.transcriptId));
  expect(screened?.themes[1]?.supportingQuotes.map((item) => item.transcriptId))
    .toEqual(sources.slice(8).map((item) => item.transcriptId));
  expect(screened?.themes[1]?.contradictingQuotes.map((item) => item.transcriptId))
    .toEqual(sources.slice(0, 2).map((item) => item.transcriptId));
  for (const theme of screened!.themes) for (const evidence of [
    ...theme.supportingQuotes, ...theme.contradictingQuotes]) {
    const source = sources.find((item) => item.transcriptId === evidence.transcriptId)!;
    expect(evidence.sourceVersion).toBe(source.sourceVersion);
    expect(Array.from(source.redactedText).slice(evidence.startChar, evidence.endChar).join(""))
      .toBe(evidence.exactText);
  }
  expect(JSON.stringify(screened)).not.toContain("Private fictional rationale");
  expect(JSON.stringify(screened)).not.toContain("Private fictional next study");

  // Independent labeled fixture oracle: the public denominator is ten, while
  // count is the number of distinct supporting respondents, not quote rows.
  const countMatchesLabels = (themes: readonly { count: number; total: number }[]) =>
    themes.every((theme, index) => theme.total === sources.length
      && theme.count === new Set(screened!.themes[index]!.supportingQuotes
        .map((item) => item.transcriptId)).size);
  expect(countMatchesLabels(privateOutput.themes)).toBe(true);
  expect(countMatchesLabels([{ ...privateOutput.themes[0], count: 7 },
    privateOutput.themes[1]])).toBe(false);
  expect(privateOutput.themes[1]).toMatchObject({ count: 2, total: 10, confidence: "low" });
  const restricted = { reportId: id(800), studyId, findings: [],
    approvedRespondentIds: sources.map((_, index) => id(400 + index)),
    sourceRespondents: sources.map((source, index) => ({ transcriptId: source.transcriptId,
      sourceVersion: source.sourceVersion, respondentId: id(400 + index) })),
    reviewedSupport: [] };
  const links = [{ hypothesis: snapshot.hypotheses[0]!, themePositions: [1] },
    { hypothesis: snapshot.hypotheses[1]!, themePositions: [2] }];
  const assessment = draftHypothesisAssessment(screened!, restricted,
    snapshot.hypotheses, links, privateOutput.followUpBrief);
  expect(assessment?.reviewRequired).toBe(true);
  expect(assessment?.assessments.map(({ score, provisionalInterpretation,
    supportingRespondents, contradictingRespondents, mixedRespondents }) => ({
    score, provisionalInterpretation, supportingRespondents,
    contradictingRespondents, mixedRespondents }))).toEqual([
    { score: { numerator: 4, denominator: 10 },
      provisionalInterpretation: "more_supporting_evidence", supportingRespondents: 6,
      contradictingRespondents: 2, mixedRespondents: 0 },
    { score: { numerator: 0, denominator: 10 },
      provisionalInterpretation: "balanced_or_mixed", supportingRespondents: 2,
      contradictingRespondents: 2, mixedRespondents: 0 },
  ]);
  expect(JSON.stringify(assessment)).not.toContain("Private fictional rationale");
  const reviewedSnapshot: QualifiedHypothesisSnapshot = { ...restricted,
    policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64),
    reviewedSupport: screened!.themes.map((theme) => ({ position: theme.position,
      sources: theme.supportingQuotes.map((quote) => ({ transcriptId: quote.transcriptId,
        sourceVersion: quote.sourceVersion })) })) };
  let liveSnapshot = reviewedSnapshot;
  let liveReview = { reviewerReceiptId: id(801), links };
  const quoteReviewedBrief = vi.fn(async (request: { reportId: string; studyId: string;
    reviewerReceiptId: string; populationDigest: string; briefDigest: string;
    targetCompletes: number }) => ({ ...request, pricingConfigVersion: 101,
    currency: "USD" as const, coreQuestionCount: 5, totalCents: 10_000 }));
  const reviewPort = { loadCurrent: vi.fn(async () => liveSnapshot),
    loadReviewedLinks: vi.fn(async () => liveReview), quoteReviewedBrief };
  const priced = await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief);
  expect(priced?.assessments.map((item) => item.score)).toEqual([
    { numerator: 4, denominator: 10 }, { numerator: 0, denominator: 10 }]);
  expect(priced?.quote).toMatchObject({ pricingConfigVersion: 101,
    targetCompletes: 10, coreQuestionCount: 5, totalCents: 10_000 });
  expect(JSON.stringify(priced)).not.toContain("Private fictional rationale");
  liveSnapshot = { ...reviewedSnapshot, reviewedSupport: reviewedSnapshot.reviewedSupport
    .map((entry, index) => index === 0 ? { ...entry,
      sources: [...entry.sources, { transcriptId: sources[8]!.transcriptId,
        sourceVersion: sources[8]!.sourceVersion }] } : entry) };
  expect((await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief))?.assessments[0])
    .toMatchObject({ score: { numerator: 5, denominator: 10 },
      supportingRespondents: 7, contradictingRespondents: 2 });
  liveSnapshot = reviewedSnapshot;
  expect(await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief)).not.toBeNull();
  liveReview = { ...liveReview, links: [{ ...links[0]!, themePositions: [99] }, links[1]!] };
  expect(await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief)).toBeNull();
  liveReview = { reviewerReceiptId: id(801), links };
  liveSnapshot = { ...reviewedSnapshot, reviewedSupport: reviewedSnapshot.reviewedSupport.map(
    (entry, index) => index === 0 ? { ...entry, sources: entry.sources.slice(1) } : entry) };
  expect(await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief)).toBeNull();
  liveSnapshot = reviewedSnapshot;
  quoteReviewedBrief.mockImplementationOnce(async (request) => {
    liveSnapshot = { ...reviewedSnapshot, sourceRespondents: reviewedSnapshot.sourceRespondents
      .map((row, index) => index === 0 ? { ...row, sourceVersion: id(999) } : row) };
    return { ...request, pricingConfigVersion: 101, currency: "USD" as const,
      coreQuestionCount: 5, totalCents: 10_000 };
  });
  expect(await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief)).toBeNull();
  liveSnapshot = reviewedSnapshot;
  quoteReviewedBrief.mockImplementationOnce(async (request) => ({ ...request,
    reviewerReceiptId: id(999), pricingConfigVersion: 101, currency: "USD" as const,
    coreQuestionCount: 5, totalCents: 10_000 }));
  expect(await prepareReviewedHypothesisProposal(reviewPort, id(800), screened!,
    snapshot.hypotheses, privateOutput.followUpBrief)).toBeNull();
  expect(draftHypothesisAssessment(screened!, { ...restricted,
    sourceRespondents: restricted.sourceRespondents.map((row, index) => index === 0
      ? { ...row, sourceVersion: id(999) } : row) }, snapshot.hypotheses, links,
  privateOutput.followUpBrief)).toBeNull();
  expect(draftHypothesisAssessment(screened!, { ...restricted,
    sourceRespondents: restricted.sourceRespondents.map((row, index) => index === 1
      ? { ...row, respondentId: restricted.approvedRespondentIds[0]! } : row) },
  snapshot.hypotheses, links, privateOutput.followUpBrief)?.assessments[0]
    ?.supportingRespondents).toBe(5);
  const weakened = { themes: [{ ...screened!.themes[1]!,
    contradictingQuotes: [...screened!.themes[1]!.contradictingQuotes,
      screened!.themes[0]!.supportingQuotes[2]!] }], decisions: screened!.decisions };
  expect(draftHypothesisAssessment(weakened, restricted,
    [snapshot.hypotheses[1]!], [links[1]!], privateOutput.followUpBrief)
    ?.assessments[0]).toMatchObject({ score: { numerator: -1, denominator: 10 },
      provisionalInterpretation: "more_contradicting_evidence",
      supportingRespondents: 2, contradictingRespondents: 3 });
  const wrongStudy = { ...screened!, themes: screened!.themes.map((theme, index) => index === 0
    ? { ...theme, supportingQuotes: [{ ...theme.supportingQuotes[0]!, studyId: id(999) },
      ...theme.supportingQuotes.slice(1)] } : theme) };
  expect(draftHypothesisAssessment(wrongStudy, restricted,
    snapshot.hypotheses, links, privateOutput.followUpBrief)).toBeNull();
  const wrongSource = { ...screened!, themes: screened!.themes.map((theme, index) => index === 0
    ? { ...theme, supportingQuotes: [{ ...theme.supportingQuotes[0]!,
      transcriptId: id(999) }, ...theme.supportingQuotes.slice(1)] } : theme) };
  expect(draftHypothesisAssessment(wrongSource, restricted,
    snapshot.hypotheses, links, privateOutput.followUpBrief)).toBeNull();
  expect(draftHypothesisAssessment(screened!, restricted,
    snapshot.hypotheses, [{ ...links[0]!, themePositions: [99] }, links[1]!],
  privateOutput.followUpBrief)).toBeNull();
  expect(draftHypothesisAssessment(screened!, restricted,
    snapshot.hypotheses, links, { ...privateOutput.followUpBrief, targetCompletes: 9 }))
    .toBeNull();
  // The Platform qualified publisher and reviewed membership reader are not
  // present in this checkout. Do not hand-build a public result to simulate them.

  current = { ...snapshot, sources: snapshot.sources.map((source, index) => index === 0
    ? { ...source, sourceVersion: id(999) } : source) };
  expect(await screenAnalystMapReduceV2Evidence(port, draft!)).toBeNull();
  current = { ...snapshot, sources: snapshot.sources.map((source, index) => index === 0
    ? { ...source, redactedText: source.redactedText.replace("quick checkout", "slow checkout") }
    : source) };
  expect(await screenAnalystMapReduceV2Evidence(port, draft!)).toBeNull();
});
