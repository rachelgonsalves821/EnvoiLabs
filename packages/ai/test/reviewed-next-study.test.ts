import { expect, it, vi } from "vitest";
import { prepareRestrictedNextStudy, type FrozenReviewedNextStudy,
  type RestrictedNextStudyPort } from "../src/reviewed-next-study.js";
import type { RestrictedReviewedTextProposal } from
  "../src/reviewed-analysis-text.js";

const id = (n: number) => `b9720000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const members = Array.from({ length: 10 }, (_, n) => ({
  transcriptId: id(100 + n), sourceVersion: id(200 + n),
  respondentId: id(300 + n) }));
const sources = members.slice(0, 6).map(({ transcriptId, sourceVersion }) => ({
  transcriptId, sourceVersion }));
const quote = (n: number) => ({ studyId, transcriptId: members[n]!.transcriptId,
  sourceVersion: members[n]!.sourceVersion, startChar: 0, endChar: 8,
  exactText: "fictional" });
const reviewed: RestrictedReviewedTextProposal = {
  scope: "restricted_reviewed_text_proposal", studyId, proposalId: id(2),
  decisionReceiptId: id(3), bindingDigest: "a".repeat(64),
  reviewDigest: "b".repeat(64), quoteId: id(4), sourceSetVersion: id(5),
  consentRevision: id(6), reviewerReceiptId: id(7), briefVersion: 1,
  guideDigest: "c".repeat(64), pricingConfigVersion: 3,
  executiveAnswer: { text: "Human reviewed fictional answer",
    qualificationReceiptId: id(14), authorizationReceiptId: id(15) },
  themes: [{ position: 1, claim: "Human reviewed fictional claim",
    claimQualificationReceiptId: id(8), confidence: "medium", count: 6,
    total: 10, supportingSources: sources,
    contradictingSources: members.slice(8).map(({ transcriptId, sourceVersion }) =>
      ({ transcriptId, sourceVersion })),
    supportingQuotes: [quote(0)], contradictingQuotes: [quote(8), quote(9)],
    authorizationReceiptId: id(9) }],
  hypotheses: [{ hypothesis: "Original fictional hypothesis",
    reviewedText: "Human reviewed fictional hypothesis",
    textQualificationReceiptId: id(10), themePositions: [1],
    score: { numerator: 4, denominator: 10 },
    interpretation: "more_supporting_evidence",
    authorizationReceiptId: id(11) }],
};
const frozen: FrozenReviewedNextStudy = { reviewed, members,
  approvedRespondentIds: members.map((item) => item.respondentId),
  currentStudyBriefVersion: 1,
  briefApprovalReceiptId: id(12), brief: {
    title: "Fictional follow-up", decision: "Which receipt works?",
    hypotheses: [reviewed.hypotheses[0]!.reviewedText], criteria: [],
    targetCompletes: 10, stimulus: null,
    deadlineAt: "2026-12-15T00:00:00.000Z" } };

function fixture() {
  let current: FrozenReviewedNextStudy | null = frozen;
  let quotedVersion = 3;
  const port: RestrictedNextStudyPort = {
    loadCurrentReviewed: vi.fn(async () => current),
    quoteReviewedBrief: vi.fn(async (input) => ({
      quoteId: id(13), studyId, pricingConfigVersion: quotedVersion,
      reviewedDigest: input.reviewedDigest,
      populationDigest: input.populationDigest,
      briefDigest: input.briefDigest, currency: "USD" as const,
      totalCents: 8_000, targetCompletes: 10, coreQuestionCount: 4 })),
  };
  return { port, setCurrent: (value: FrozenReviewedNextStudy | null) => {
    current = value; }, setPriceVersion: (value: number) => {
    quotedVersion = value; } };
}

it("prepares only an unpublished proposal from reviewed evidence and frozen quote", async () => {
  const { port } = fixture();
  const result = await prepareRestrictedNextStudy(port, studyId);
  expect(result?.scope).toBe("restricted_unpublished_next_study");
  expect(result?.brief.hypotheses).toEqual(["Human reviewed fictional hypothesis"]);
  expect(result?.quote.totalCents).toBe(8_000);
  expect(result).not.toHaveProperty("publicReport");
});

it("withholds changed source membership or human review during quote wait", async () => {
  const fixtureSource = fixture();
  const quoteSource = fixtureSource.port.quoteReviewedBrief;
  fixtureSource.port.quoteReviewedBrief = async (input) => {
    fixtureSource.setCurrent({ ...frozen,
      members: frozen.members.slice(1) });
    return quoteSource(input);
  };
  expect(await prepareRestrictedNextStudy(fixtureSource.port, studyId)).toBeNull();
  const fixtureReview = fixture();
  const quoteReview = fixtureReview.port.quoteReviewedBrief;
  fixtureReview.port.quoteReviewedBrief = async (input) => {
    fixtureReview.setCurrent({ ...frozen, reviewed: { ...reviewed,
      reviewDigest: "d".repeat(64) } });
    return quoteReview(input);
  };
  expect(await prepareRestrictedNextStudy(fixtureReview.port, studyId)).toBeNull();
});

it("withholds a stale original-study brief before requesting a price", async () => {
  const stale = fixture();
  stale.setCurrent({ ...frozen, currentStudyBriefVersion: 2 });
  expect(await prepareRestrictedNextStudy(stale.port, studyId)).toBeNull();
  expect(stale.port.quoteReviewedBrief).not.toHaveBeenCalled();
});

it("withholds a proposal with two versions of one transcript", async () => {
  const duplicateVersion = fixture();
  duplicateVersion.setCurrent({ ...frozen,
    members: [...frozen.members, { ...frozen.members[0]!, sourceVersion: id(99) }] });
  expect(await prepareRestrictedNextStudy(duplicateVersion.port, studyId)).toBeNull();
  expect(duplicateVersion.port.quoteReviewedBrief).not.toHaveBeenCalled();
});

it("withholds unsupported score, changed price and absent human approval", async () => {
  const badScore = fixture();
  badScore.setCurrent({ ...frozen, reviewed: { ...reviewed,
    hypotheses: [{ ...reviewed.hypotheses[0]!,
      score: { numerator: 9, denominator: 10 } }] } });
  expect(await prepareRestrictedNextStudy(badScore.port, studyId)).toBeNull();
  expect(badScore.port.quoteReviewedBrief).not.toHaveBeenCalled();
  const badPrice = fixture();
  badPrice.setPriceVersion(4);
  expect(await prepareRestrictedNextStudy(badPrice.port, studyId)).toBeNull();
  const noApproval = fixture();
  noApproval.setCurrent({ ...frozen, briefApprovalReceiptId: "" });
  expect(await prepareRestrictedNextStudy(noApproval.port, studyId)).toBeNull();
  expect(noApproval.port.quoteReviewedBrief).not.toHaveBeenCalled();
  const noExecutive = fixture();
  noExecutive.setCurrent({ ...frozen, reviewed: { ...reviewed,
    executiveAnswer: { ...reviewed.executiveAnswer,
      authorizationReceiptId: "" } } });
  expect(await prepareRestrictedNextStudy(noExecutive.port, studyId)).toBeNull();
  expect(noExecutive.port.quoteReviewedBrief).not.toHaveBeenCalled();
  const unquotedContrary = fixture();
  unquotedContrary.setCurrent({ ...frozen, reviewed: { ...reviewed,
    themes: [{ ...reviewed.themes[0]!, contradictingSources: [
      ...reviewed.themes[0]!.contradictingSources,
      { transcriptId: members[7]!.transcriptId,
        sourceVersion: members[7]!.sourceVersion } ] }] } });
  expect(await prepareRestrictedNextStudy(unquotedContrary.port, studyId)).toBeNull();
  expect(unquotedContrary.port.quoteReviewedBrief).not.toHaveBeenCalled();
});
