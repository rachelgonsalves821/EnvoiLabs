import { describe, expect, it, vi } from "vitest";
import { publishReviewedFromQualified, type QuoteIdentity, type ReviewedDecision,
  type ReportSnapshot } from "../src/reviewed-report-bridge.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reportId = id(1);
const studyId = id(2);
const policy = { policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) };
const quote = (n: number): QuoteIdentity => ({ studyId, transcriptId: id(10 + n),
  sourceVersion: id(20 + n), startChar: 0,
  endChar: Array.from(`quote ${n}`).length, exactText: `quote ${n}` });
const q1 = quote(1);
const q2 = quote(2);
const content = { version: 2, executiveAnswer: "Qualified answer", hypotheses: [], themes: [
  { claim: "Qualified claim one", count: 1, total: 10,
    supportingQuotes: [q1], contradictingQuotes: [] },
  { claim: "Qualified claim two", count: 1, total: 10,
    supportingQuotes: [q2], contradictingQuotes: [] },
] };
const quoteMap = { "1": [q1], "2": [q2] };
const snapshot: ReportSnapshot = { reportId, studyId, findings: [
  { id: id(102), position: 2 }, { id: id(101), position: 1 },
], approvedRespondentIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => id(500 + n)),
sourceRespondents: [{ transcriptId: q1.transcriptId, sourceVersion: q1.sourceVersion,
  respondentId: id(501) }, { transcriptId: q2.transcriptId, sourceVersion: q2.sourceVersion,
  respondentId: id(502) }], reviewedSupport: [
    { position: 1, sources: [{ transcriptId: q1.transcriptId, sourceVersion: q1.sourceVersion }] },
    { position: 2, sources: [{ transcriptId: q2.transcriptId, sourceVersion: q2.sourceVersion }] },
  ] };
const review = (n: number, approvedQuote: QuoteIdentity, action: "accept" | "edit" = "accept"):
  ReviewedDecision => ({ proposalId: id(200 + n), causationId: id(300 + n),
    candidate: { ...approvedQuote, rationale: `private reason ${n}` },
    privateRationale: `private reason ${n}`, modelName: "fictional",
    modelVersion: "v1", promptVersion: "p1", actorId: "fictional reviewer",
    findingPosition: n, action, approvedQuote,
    ...(action === "edit" ? { editedQuoteText: approvedQuote.exactText } : {}),
  });
const reviews: ReviewedDecision[] = [review(1, q1), review(2, q2, "edit"), {
  ...review(3, quote(3)), findingPosition: 2, action: "drop", approvedQuote: null,
}];

function setup(current: ReportSnapshot | null = snapshot) {
  return { loadReport: vi.fn().mockResolvedValue(current),
    publishReviewedReport: vi.fn().mockResolvedValue(true) };
}

describe("PR #138 reviewed report bridge", () => {
  it("binds qualified themes to current positional finding IDs and private decisions", async () => {
    const ports = setup();
    expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap, policy, reviews))
      .toBe(true);
    expect(ports.publishReviewedReport).toHaveBeenCalledWith(reportId, content,
      [id(101), id(102)], policy, reviews);
    expect(JSON.stringify(content)).not.toContain("private reason");
  });

  it("withholds mismatched or untrusted report/finding position maps", async () => {
    for (const current of [null, { ...snapshot, reportId: id(999) },
      { ...snapshot, findings: [{ id: id(101), position: 1 }, { id: id(102), position: 3 }] },
      { ...snapshot, findings: [{ id: id(101), position: 1 }, { id: id(101), position: 2 }] },
      { ...snapshot, approvedRespondentIds: snapshot.approvedRespondentIds.slice(1) },
      { ...snapshot, sourceRespondents: [{ ...snapshot.sourceRespondents[0]!,
        sourceVersion: id(999) }, snapshot.sourceRespondents[1]!] },
      { ...snapshot, reviewedSupport: [] }]) {
      const ports = setup(current);
      expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap, policy, reviews))
        .toBe(false);
      expect(ports.publishReviewedReport).not.toHaveBeenCalled();
    }
  });

  it("rejects swapped, extra, cross-study or private public quote membership", async () => {
    const cases = [
      { map: { "1": [q2], "2": [q1] }, result: content },
      { map: { "1": [q1, q1], "2": [q2] }, result: content },
      { map: { "1": [{ ...q1, rationale: "private" }], "2": [q2] }, result: content },
      { map: { "1": [q1], "unexpected": [q2] }, result: content },
      { map: quoteMap, result: { ...content, themes: [{ ...content.themes[0]!,
        supportingQuotes: [{ ...q1, studyId: id(999) }] }, content.themes[1]!] } },
      { map: quoteMap, result: { ...content, themes: [{ ...content.themes[0]!,
        supportingQuotes: [{ ...q1, rationale: "private" }] }, content.themes[1]!] } },
      { map: quoteMap, result: { ...content, themes: [{ ...content.themes[0]!,
        supportingQuotes: [{ ...q1, exactText: "a longer invented quote" }] }, content.themes[1]!] } },
      { map: quoteMap, result: { ...content, themes: [{ ...content.themes[0]!,
        total: 9 }, content.themes[1]!] } },
    ];
    for (const item of cases) {
      const ports = setup();
      expect(await publishReviewedFromQualified(ports, reportId, item.result, item.map,
        policy, reviews)).toBe(false);
      expect(ports.publishReviewedReport).not.toHaveBeenCalled();
    }
  });

  it("rejects missing, replayed or unqualified private decisions", async () => {
    const cases: readonly ReviewedDecision[][] = [
      reviews.slice(1),
      [reviews[0]!, { ...reviews[1]!, proposalId: reviews[0]!.proposalId }],
      [reviews[0]!, { ...reviews[1]!, causationId: reviews[0]!.causationId }],
      [{ ...reviews[0]!, privateRationale: "different" }, reviews[1]!],
      [{ ...reviews[0]!, approvedQuote: q2 }, reviews[1]!],
      [{ ...reviews[0]!, approvedQuote: { ...q1, rationale: "private" } }, reviews[1]!],
      [{ ...reviews[0]!, candidate: { ...q1, studyId: id(999), rationale: "private reason 1" } },
        reviews[1]!],
      [reviews[0]!, { ...reviews[1]!, editedQuoteText: "unverified edit" }],
    ];
    for (const entries of cases) {
      const ports = setup();
      expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap,
        policy, entries)).toBe(false);
      expect(ports.publishReviewedReport).not.toHaveBeenCalled();
    }
  });

  it("rejects a 7 of 10 theme supported by only six distinct qualified respondents", async () => {
    const supporting = [1, 2, 3, 4, 5, 6].map(quote);
    const current = { reportId, studyId, findings: [{ id: id(101), position: 1 }],
      approvedRespondentIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => id(500 + n)),
      sourceRespondents: supporting.map((item, index) => ({ transcriptId: item.transcriptId,
        respondentId: id(501 + index), sourceVersion: item.sourceVersion })),
      reviewedSupport: [{ position: 1, sources: supporting.map((item) => ({
        transcriptId: item.transcriptId, sourceVersion: item.sourceVersion })) }] };
    const ports = setup(current);
    const inflated = { version: 2, themes: [{ claim: "Seven respondents agreed",
      count: 7, total: 10, supportingQuotes: supporting, contradictingQuotes: [] }] };
    expect(await publishReviewedFromQualified(ports, reportId, inflated,
      { "1": supporting }, policy,
      supporting.map((item, index) => ({ ...review(index + 1, item), findingPosition: 1 }))))
      .toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
  });

  it("does not count two transcripts from one respondent as two supporters", async () => {
    const supporting = [1, 2, 3, 4, 5, 6].map(quote);
    const current = { reportId, studyId, findings: [{ id: id(101), position: 1 }],
      approvedRespondentIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => id(500 + n)),
      sourceRespondents: supporting.map((item, index) => ({ transcriptId: item.transcriptId,
        respondentId: id(index === 5 ? 505 : 501 + index), sourceVersion: item.sourceVersion })),
      reviewedSupport: [{ position: 1, sources: supporting.map((item) => ({
        transcriptId: item.transcriptId, sourceVersion: item.sourceVersion })) }] };
    const ports = setup(current);
    const inflated = { version: 2, themes: [{ claim: "Six respondents agreed",
      count: 6, total: 10, supportingQuotes: supporting, contradictingQuotes: [] }] };
    expect(await publishReviewedFromQualified(ports, reportId, inflated,
      { "1": supporting }, policy,
      supporting.map((item, index) => ({ ...review(index + 1, item), findingPosition: 1 }))))
      .toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
  });

  it("uses a reviewed private membership for counts above ten representative quotes", async () => {
    const members = Array.from({ length: 12 }, (_, index) => quote(index + 1));
    const shown = members.slice(0, 10);
    const current = { reportId, studyId, findings: [{ id: id(101), position: 1 }],
      approvedRespondentIds: members.map((_, index) => id(501 + index)),
      sourceRespondents: members.map((item, index) => ({ transcriptId: item.transcriptId,
        respondentId: id(501 + index), sourceVersion: item.sourceVersion })),
      reviewedSupport: [{ position: 1, sources: members.map((item) => ({
        transcriptId: item.transcriptId, sourceVersion: item.sourceVersion })) }] };
    const ports = setup(current);
    const content = { themes: [{ claim: "Twelve fictional supporters", count: 12, total: 12,
      supportingQuotes: shown, contradictingQuotes: [] }] };
    const decisions = shown.map((item, index) => ({ ...review(index + 1, item),
      findingPosition: 1 }));
    expect(await publishReviewedFromQualified(ports, reportId, content,
      { "1": shown }, policy, decisions)).toBe(true);
    expect(ports.publishReviewedReport).toHaveBeenCalledTimes(1);
    ports.publishReviewedReport.mockClear();
    expect(await publishReviewedFromQualified({ ...ports,
      loadReport: async () => ({ ...current, reviewedSupport: [] }) }, reportId,
    content, { "1": shown }, policy, decisions)).toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
  });

  it("keeps low-confidence contradictions out of the supporting respondent count", async () => {
    const current = { ...snapshot, findings: [{ id: id(101), position: 1 }],
      reviewedSupport: [snapshot.reviewedSupport[0]!] };
    const ports = setup(current);
    const content = { themes: [{ claim: "One fictional buyer preferred a receipt",
      count: 1, total: 10, confidence: "low", supportingQuotes: [q1],
      contradictingQuotes: [q2] }] };
    expect(await publishReviewedFromQualified(ports, reportId, content,
      { "1": [q1, q2] }, policy,
      [review(1, q1), { ...review(2, q2), findingPosition: 1 }])).toBe(true);
    expect(ports.publishReviewedReport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["source version", { ...snapshot, sourceRespondents: [
      { ...snapshot.sourceRespondents[0]!, sourceVersion: id(999) },
      snapshot.sourceRespondents[1]!] }],
    ["reviewer support", { ...snapshot, reviewedSupport: [
      { position: 1, sources: [{ transcriptId: q2.transcriptId,
        sourceVersion: q2.sourceVersion }] }, snapshot.reviewedSupport[1]!] }],
    ["approved population", { ...snapshot, approvedRespondentIds: [
      ...snapshot.approvedRespondentIds.slice(0, 9), id(999)] }],
  ] as const)("rechecks %s before calling the restricted publisher", async (_reason, changed) => {
    const ports = setup();
    ports.loadReport.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(changed);
    expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap,
      policy, reviews)).toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
    expect(ports.loadReport).toHaveBeenCalledTimes(2);
  });

  it("compares an immutable preflight fingerprint when the reader reuses one mutable object", async () => {
    const mutable = structuredClone(snapshot);
    const ports = setup();
    let reads = 0;
    ports.loadReport.mockImplementation(async () => {
      if (++reads === 2) Object.assign(mutable.sourceRespondents[0]!, { sourceVersion: id(999) });
      return mutable;
    });
    expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap,
      policy, reviews)).toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
  });

  it("withholds publication if the final current read fails", async () => {
    const ports = setup();
    ports.loadReport.mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce(new Error("fictional current read unavailable"));
    expect(await publishReviewedFromQualified(ports, reportId, content, quoteMap,
      policy, reviews)).toBe(false);
    expect(ports.publishReviewedReport).not.toHaveBeenCalled();
  });
});
