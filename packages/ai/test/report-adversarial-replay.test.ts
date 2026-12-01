import { expect, it } from "vitest";
import { prepareFindings, verifyEvidence, type ProposedEvidence,
  type RedactedSource } from "../src/report-evidence.js";
import { readReportDisplay } from "../src/report-reader.js";
import { preflightReviewedAnalysisDecision } from
  "../src/reviewed-analysis-decision.js";
import { prepareRestrictedNextStudy, type FrozenReviewedNextStudy } from
  "../src/reviewed-next-study.js";
import type { RestrictedReviewedTextProposal } from
  "../src/reviewed-analysis-text.js";

const id = (n: number) => `b9730000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const sentinel = "Fictional Private Name +1 555 000 1234";
const text = "Fictional 🍲 receipt helped.";
const exactText = "receipt helped";
const startChar = Array.from(text.slice(0, text.indexOf(exactText))).length;
const sources: RedactedSource[] = Array.from({ length: 10 }, (_, n) => ({
  studyId, transcriptId: id(100 + n), sourceVersion: id(200 + n),
  redactedText: text, published: true, withdrawn: false }));
const evidence: ProposedEvidence[] = sources.map((source) => ({
  studyId, transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
  startChar, endChar: startChar + Array.from(exactText).length, exactText,
  rationale: `Private rationale ${sentinel}`, confidence: 0.9 }));
const publicQuotes = evidence.map((item) => ({ studyId: item.studyId,
  transcriptId: item.transcriptId, sourceVersion: item.sourceVersion,
  startChar: item.startChar, endChar: item.endChar,
  exactText: item.exactText, confidence: item.confidence }));

it("scores exact spans, stale source denial and public private-text exclusion", async () => {
  const accepted = verifyEvidence(studyId, evidence, sources);
  const offset = verifyEvidence(studyId,
    evidence.map((item) => ({ ...item, startChar: item.startChar + 1 })), sources);
  const changed = verifyEvidence(studyId, evidence,
    sources.map((source) => ({ ...source, sourceVersion: id(500) })));
  const counts = { exactQuotes: accepted.filter((item) => item.action === "accept").length,
    candidateQuotes: evidence.length,
    badOffsetDenied: offset.filter((item) => item.action === "drop").length,
    staleSourceDenied: changed.filter((item) => item.action === "drop").length };
  expect(counts).toEqual({ exactQuotes: 10, candidateQuotes: 10,
    badOffsetDenied: 10, staleSourceDenied: 10 });

  const unqualified = prepareFindings(studyId, [{ claim: sentinel,
    supporting: evidence, contradicting: [] }], sources);
  expect(unqualified.findings).toHaveLength(0);
  const qualified = prepareFindings(studyId, [{ claim: sentinel,
    supporting: evidence, contradicting: [] }], sources,
  () => "Human reviewed fictional finding");
  expect(qualified.findings).toHaveLength(1);
  expect(JSON.stringify(qualified.findings)).not.toContain(sentinel);
  const report = { reportId: id(2), studyId,
    summary: { version: 2, executiveAnswer: "Human reviewed fictional answer",
      themes: [{ claim: qualified.findings[0]!.claim, count: 10, total: 10,
        confidence: "high", supportingQuotes: publicQuotes,
        contradictingQuotes: [] }], hypotheses: [] } };
  let current: unknown = report;
  const port = { readCurrent: async () => current };
  const ready = await readReportDisplay(port, studyId);
  expect(ready.kind).toBe("ready");
  expect(JSON.stringify(ready)).not.toContain(sentinel);
  current = { ...report, privateRationale: sentinel };
  expect((await readReportDisplay(port, studyId)).kind).toBe("withheld");
  current = null; // Current-source withdrawal invalidates a fresh read.
  expect((await readReportDisplay(port, studyId)).kind).toBe("withheld");
});

it("withholds absent independent review and scores current memberships before a quote", async () => {
  // No source/reviewer read means preflight cannot self-approve model prose.
  const noReview = await preflightReviewedAnalysisDecision({
    loadCurrent: async () => null, authorizeDecision: async () => null,
  }, studyId, {} as never, {} as never, {} as never);
  expect(noReview).toBeNull();

  const members = sources.map((source, n) => ({
    transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
    respondentId: id(300 + n) }));
  const reviewed: RestrictedReviewedTextProposal = {
    scope: "restricted_reviewed_text_proposal", studyId, proposalId: id(3),
    decisionReceiptId: id(4), bindingDigest: "a".repeat(64),
    reviewDigest: "b".repeat(64), quoteId: id(5), sourceSetVersion: id(6),
    consentRevision: id(7), reviewerReceiptId: id(8), briefVersion: 1,
    guideDigest: "c".repeat(64), pricingConfigVersion: 4,
    executiveAnswer: { text: "Human reviewed fictional answer",
      qualificationReceiptId: id(15), authorizationReceiptId: id(16) },
    themes: [{ position: 1, claim: "Human reviewed fictional finding",
      claimQualificationReceiptId: id(9), confidence: "medium", count: 6,
      total: 10, supportingSources: members.slice(0, 6).map((member) => ({
        transcriptId: member.transcriptId, sourceVersion: member.sourceVersion })),
      supportingQuotes: [publicQuotes[0]!],
      contradictingSources: [publicQuotes[8]!, publicQuotes[9]!].map((quote) => ({
        transcriptId: quote.transcriptId, sourceVersion: quote.sourceVersion })),
      contradictingQuotes: [publicQuotes[8]!, publicQuotes[9]!],
      authorizationReceiptId: id(10) }],
    hypotheses: [{ hypothesis: "Original fictional hypothesis",
      reviewedText: "Human reviewed fictional hypothesis",
      textQualificationReceiptId: id(11), themePositions: [1],
      score: { numerator: 4, denominator: 10 },
      interpretation: "more_supporting_evidence",
      authorizationReceiptId: id(12) }],
  };
  const frozen: FrozenReviewedNextStudy = { reviewed, members,
    approvedRespondentIds: members.map((member) => member.respondentId),
    currentStudyBriefVersion: 1,
    briefApprovalReceiptId: id(13), brief: {
      title: "Fictional follow-up", decision: "Which format works?",
      hypotheses: [reviewed.hypotheses[0]!.reviewedText], criteria: [],
      targetCompletes: 10, stimulus: null,
      deadlineAt: "2026-12-15T00:00:00.000Z" } };
  let current: FrozenReviewedNextStudy | null = frozen;
  let calls = 0;
  const port = { loadCurrentReviewed: async () => current,
    quoteReviewedBrief: async (input: { reviewedDigest: string;
      populationDigest: string; briefDigest: string }) => {
      calls++;
      return { quoteId: id(14), studyId, pricingConfigVersion: 4,
        reviewedDigest: input.reviewedDigest,
        populationDigest: input.populationDigest,
        briefDigest: input.briefDigest,
        currency: "USD" as const, totalCents: 8_000,
        targetCompletes: 10, coreQuestionCount: 4 };
    } };
  const positive = await prepareRestrictedNextStudy(port, studyId);
  expect(positive?.scope).toBe("restricted_unpublished_next_study");
  expect(positive?.quote.totalCents).toBe(8_000);
  expect(JSON.stringify(positive)).not.toContain(sentinel);
  current = { ...frozen, reviewed: { ...reviewed, hypotheses: [{
    ...reviewed.hypotheses[0]!, score: { numerator: 7, denominator: 10 } }] } };
  expect(await prepareRestrictedNextStudy(port, studyId)).toBeNull();
  expect(calls).toBe(1); // Unsupported score never reaches pricing authority.
  current = { ...frozen, members: members.slice(1) };
  expect(await prepareRestrictedNextStudy(port, studyId)).toBeNull();
  expect(calls).toBe(1); // Missing current source owner denies before quote.
  current = { ...frozen, reviewed: { ...reviewed, themes: [{
    ...reviewed.themes[0]!, count: 7 }] } };
  expect(await prepareRestrictedNextStudy(port, studyId)).toBeNull();
  expect(calls).toBe(1); // Seven claimed supporters backed by six owners.
  current = { ...frozen, members: members.map((member, n) => n === 1
    ? { ...member, respondentId: members[0]!.respondentId } : member) };
  expect(await prepareRestrictedNextStudy(port, studyId)).toBeNull();
  expect(calls).toBe(1); // Two source rows cannot count as two respondents.
});
