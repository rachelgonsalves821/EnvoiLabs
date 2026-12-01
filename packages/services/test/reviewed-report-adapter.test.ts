import { describe, expect, it, vi } from "vitest";
import { PublishedThemeSetV2Schema } from "@envoi-labs/contracts";
import { loadCurrentQualifiedReport, loadQualifiedReport, loadReviewedSupportSnapshot,
  publishReviewedReport, recordWithheldProposal,
  type ReviewedEvidenceDecision } from "../src/reviewed-report-adapter.js";

const content = PublishedThemeSetV2Schema.parse({ version: 2,
  executiveAnswer: "One soup order", hypotheses: [], themes: [{
    claim: "One diner ordered soup", count: 1, total: 1, confidence: "medium",
    supportingQuotes: [{ studyId: "90600000-0000-4000-8000-000000000001",
      transcriptId: "a9700000-0000-4000-8000-000000000005",
      sourceVersion: "a9700000-0000-4000-8000-000000000010",
      startChar: 4, endChar: 16, exactText: "ordered soup", confidence: 0.9 }], contradictingQuotes: [],
  }] });
const policy = { policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) };
const quote = { studyId: "90600000-0000-4000-8000-000000000001",
  transcriptId: "a9700000-0000-4000-8000-000000000005",
  sourceVersion: "a9700000-0000-4000-8000-000000000010",
  startChar: 4, endChar: 16, exactText: "ordered soup" };
const reviews: ReviewedEvidenceDecision[] = [{
  proposalId: "a9700000-0000-4000-8000-000000000033",
  candidate: { ...quote, rationale: "private" }, privateRationale: "private",
  modelName: "synthetic", modelVersion: "v1", promptVersion: "p1",
  actorId: "reviewer", causationId: "a9700000-0000-4000-8000-000000000034",
  findingPosition: 1, action: "accept", approvedQuote: quote,
}];

describe("reviewed report database adapter", () => {
  it("sends qualified content and private decisions through the single transaction, including exact replay", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await publishReviewedReport(db, "report-id", content, ["finding-id"], policy, reviews))
        .toBe(true);
    }
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc.mock.calls[0]).toEqual(db.rpc.mock.calls[1]);
    expect(db.rpc).toHaveBeenCalledWith("publish_gate3_reviewed_report", expect.objectContaining({
      supplied_claims: { "finding-id": "One diner ordered soup" },
      supplied_quotes: { "1": [quote] }, supplied_reviews: reviews,
      supplied_positions: { "finding-id": 1 },
    }));
  });

  it("rejects an incomplete finding map before writing and propagates database errors", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: false, error: null }) };
    expect(await publishReviewedReport(db, "report-id", content, [], policy, reviews)).toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(await publishReviewedReport(db, "report-id", content, ["finding-id"], policy, reviews))
      .toBe(false);
    db.rpc.mockResolvedValue({ data: null, error: new Error("transaction failed") });
    await expect(publishReviewedReport(db, "report-id", content, ["finding-id"], policy, reviews))
      .rejects.toThrow("transaction failed");
  });

  it("rejects the same exact quote on opposing evidence sides before the RPC", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    const opposed = { ...content, themes: [{ ...content.themes[0]!,
      contradictingQuotes: [...content.themes[0]!.supportingQuotes] }] };
    expect(PublishedThemeSetV2Schema.safeParse(opposed).success).toBe(true);
    expect(await publishReviewedReport(db, "report-id", opposed,
      ["finding-id"], policy, reviews)).toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
    const upperCaseIdentity = { ...content.themes[0]!.supportingQuotes[0]!,
      transcriptId: quote.transcriptId.toUpperCase(),
      sourceVersion: quote.sourceVersion.toUpperCase() };
    const mixedCase = { ...content, themes: [{ ...content.themes[0]!,
      contradictingQuotes: [upperCaseIdentity] }] };
    expect(PublishedThemeSetV2Schema.safeParse(mixedCase).success).toBe(true);
    expect(await publishReviewedReport(db, "report-id", mixedCase,
      ["finding-id"], policy, reviews)).toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("records a withheld proposal without creating a public report", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    const withheld = { studyId: quote.studyId, reportId: null, proposalId: reviews[0]!.proposalId,
      candidate: reviews[0]!.candidate, modelName: "synthetic", modelVersion: "v1",
      promptVersion: "p1", privateRationale: "private", actorId: "reviewer",
      causationId: reviews[0]!.causationId, reason: "source withdrawn" };
    expect(await recordWithheldProposal(db, withheld)).toBe(true);
    expect(db.rpc).toHaveBeenCalledWith("record_gate3_withheld_proposal",
      expect.objectContaining({ supplied_report_id: null, supplied_reason: "source withdrawn" }));
  });

  it("reads the current scoped projection for each report/export request", async () => {
    const reportId = "a9700000-0000-4000-8000-000000000006";
    const payload = { report: { id: reportId, studyId: quote.studyId, summary: content },
      findings: [] };
    const db = { rpc: vi.fn().mockResolvedValueOnce({ data: payload, error: null })
      .mockResolvedValueOnce({ data: null, error: null }) };
    expect(await loadQualifiedReport(db, quote.studyId, reportId)).toEqual(payload);
    expect(await loadQualifiedReport(db, quote.studyId, reportId)).toBeNull();
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc).toHaveBeenCalledWith("read_gate3_qualified_report", {
      supplied_study_id: quote.studyId, supplied_report_id: reportId });
  });

  it("asks for the newest qualified version on every display and export read", async () => {
    const reportId = "a9700000-0000-4000-8000-000000000030";
    const payload = { report: { id: reportId, studyId: quote.studyId, summary: content } };
    const db = { rpc: vi.fn().mockResolvedValueOnce({ data: payload, error: null })
      .mockResolvedValueOnce({ data: null, error: null }) };
    expect(await loadCurrentQualifiedReport(db, quote.studyId)).toEqual({
      reportId, studyId: quote.studyId, summary: content,
    });
    expect(await loadCurrentQualifiedReport(db, quote.studyId)).toBeNull();
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc).toHaveBeenCalledWith("read_gate3_current_qualified_report", {
      supplied_study_id: quote.studyId,
    });
  });

  it("withholds schema-valid model hypothesis verdicts from either report RPC", async () => {
    const reportId = "a9700000-0000-4000-8000-000000000030";
    const unreviewed = { ...content, hypotheses: [{
      hypothesis: "Fees matter more for small orders.", result: "supported" as const,
    }] };
    expect(PublishedThemeSetV2Schema.safeParse(unreviewed).success).toBe(true);
    const payload = { report: { id: reportId, studyId: quote.studyId,
      summary: unreviewed } };
    const db = { rpc: vi.fn().mockResolvedValue({ data: payload, error: null }) };
    expect(await loadCurrentQualifiedReport(db, quote.studyId)).toBeNull();
    expect(await loadQualifiedReport(db, quote.studyId, reportId)).toBeNull();
    expect(db.rpc).toHaveBeenCalledTimes(2);
  });

  it("withholds authored percentages below 30 from publish and fresh JSON reads", async () => {
    const reportId = "a9700000-0000-4000-8000-000000000030";
    const db = { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) };
    for (const unsafe of [
      { ...content, executiveAnswer: "70% ordered soup" },
      { ...content, themes: [{ ...content.themes[0]!, claim: "70 percent ordered soup" }] },
      { ...content, executiveAnswer: "70 pct. ordered soup" },
    ]) {
      const payload = { report: { id: reportId, studyId: quote.studyId, summary: unsafe } };
      db.rpc.mockResolvedValue({ data: payload, error: null });
      expect(await publishReviewedReport(db, reportId, unsafe,
        ["a9700000-0000-4000-8000-000000000007"], policy, reviews)).toBe(false);
      expect(await loadCurrentQualifiedReport(db, quote.studyId)).toBeNull();
      expect(await loadQualifiedReport(db, quote.studyId, reportId)).toBeNull();
    }
    expect(db.rpc).toHaveBeenCalledTimes(6);
    const safe = { ...content, executiveAnswer: "One of ten ordered soup for $2",
      themes: [{ ...content.themes[0]!, supportingQuotes: [
        { ...content.themes[0]!.supportingQuotes[0]!, exactText: "70% quoted by a respondent" },
      ] }] };
    db.rpc.mockResolvedValue({ data: { report: { id: reportId,
      studyId: quote.studyId, summary: safe } }, error: null });
    expect(await loadCurrentQualifiedReport(db, quote.studyId)).not.toBeNull();
    const larger = { ...content, executiveAnswer: "70% ordered soup",
      themes: [{ ...content.themes[0]!, total: 30 }] };
    db.rpc.mockResolvedValue({ data: { report: { id: reportId,
      studyId: quote.studyId, summary: larger } }, error: null });
    expect(await loadCurrentQualifiedReport(db, quote.studyId)).not.toBeNull();
  });

  it("reads only a complete private reviewer-support identity snapshot", async () => {
    const reportId = "a9700000-0000-4000-8000-000000000006";
    const respondentId = "90500000-0000-4000-8000-000000000001";
    const snapshot = { reportId, studyId: quote.studyId,
      findings: [{ id: "a9700000-0000-4000-8000-000000000007", position: 1 }],
      approvedRespondentIds: [respondentId],
      sourceRespondents: [{ transcriptId: quote.transcriptId,
        sourceVersion: quote.sourceVersion, respondentId }],
      reviewedSupport: [{ position: 1, sources: [{ transcriptId: quote.transcriptId,
        sourceVersion: quote.sourceVersion }] }] };
    const db = { rpc: vi.fn().mockResolvedValueOnce({ data: snapshot, error: null })
      .mockResolvedValueOnce({ data: { ...snapshot, sourceRespondents: [
        { ...snapshot.sourceRespondents[0], sourceVersion: "invalid" }] }, error: null }) };
    expect(await loadReviewedSupportSnapshot(db, reportId)).toEqual(snapshot);
    expect(await loadReviewedSupportSnapshot(db, reportId)).toBeNull();
    expect(db.rpc).toHaveBeenCalledWith("read_gate3_reviewed_support_snapshot", {
      supplied_report_id: reportId });
  });
});
