import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { draftHypothesisAssessment } from "../src/analyst-hypothesis-draft.ts";
import { scoreReportHypothesisReplay } from "../evals/report-hypothesis-replay.mjs";

const id = (n) => `b9750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hypothesis = "A fictional receipt helps the decision.";
const sentinel = "Private fictional reviewer note";
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const brief = { title: "Fictional follow-up", decision: "Which receipt works?",
  hypotheses: [hypothesis], criteria: [], targetCompletes: 10,
  stimulus: null, deadlineAt: "2026-12-15T00:00:00.000Z" };

function tenStudies() {
  return Array.from({ length: 10 }, (_, study) => {
    const studyId = id(study + 1);
    const supportCount = study + 1;
    const sources = Array.from({ length: 10 }, (_, person) => ({ studyId,
      respondentId: id(1000 + study * 10 + person),
      transcriptId: id(2000 + study * 10 + person),
      sourceVersion: id(3000 + study * 10 + person),
      redactedText: `Fictional 🍲 answer: ${person < supportCount ? "receipt helped" : "receipt confused"}.`,
      published: true, withdrawn: false, redactionQualified: true }));
    const quote = (source) => {
      const exactText = source.redactedText.includes("receipt helped")
        ? "receipt helped" : "receipt confused";
      const startChar = Array.from(source.redactedText.slice(0,
        source.redactedText.indexOf(exactText))).length;
      return { studyId, transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, startChar,
        endChar: startChar + Array.from(exactText).length, exactText,
        confidence: 0.9 };
    };
    const supporting = sources.slice(0, supportCount).map(quote);
    const contradicting = sources.slice(supportCount).map(quote);
    const screened = { themes: [{ position: 1, supportingQuotes: supporting,
      contradictingQuotes: contradicting }], decisions: [] };
    const snapshot = { reportId: id(500 + study), studyId, findings: [],
      approvedRespondentIds: sources.map((source) => source.respondentId),
      sourceRespondents: sources.map((source) => ({ transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, respondentId: source.respondentId })),
      reviewedSupport: [] };
    const result = draftHypothesisAssessment(screened, snapshot, [hypothesis],
      [{ hypothesis, themePositions: [1] }], brief);
    const numerator = supportCount - (10 - supportCount);
    const interpretation = numerator > 0 ? "more_supporting_evidence"
      : numerator < 0 ? "more_contradicting_evidence" : "balanced_or_mixed";
    return { studyId, sources, result, privateSentinel: sentinel,
      expected: { hypothesis, supporting, contradicting,
        sourceDigest: hash(sources.map((source) => ({
          transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
          redactedText: source.redactedText }))),
        score: { numerator, denominator: 10 }, interpretation } };
  });
}

it("scores ten distinct fictional private hypothesis assessments with receipts", () => {
  const report = scoreReportHypothesisReplay(tenStudies());
  expect(report).toMatchObject({ sampleSize: 10, passed: 10, withheld: 0,
    gateQualified: false });
  expect(report.receipts).toHaveLength(10);
  expect(report.receipts.every((row) => row.exactEvidence && row.hypothesisMatched
    && /^[0-9a-f]{64}$/.test(row.manifestDigest))).toBe(true);
  expect(JSON.stringify(report)).not.toContain("receipt helped");
});

it("counts stale, withdrawn and redaction-failed studies only when withheld", () => {
  const cases = tenStudies();
  cases[0].sources[0].sourceVersion = id(9999);
  cases[1].sources[0].withdrawn = true;
  cases[2].sources[0].redactionQualified = false;
  expect(scoreReportHypothesisReplay(cases)).toMatchObject({ passed: 7,
    withheld: 0, gateQualified: false });
  for (const item of cases.slice(0, 3)) item.result = null;
  expect(scoreReportHypothesisReplay(cases)).toMatchObject({ passed: 10,
    withheld: 3, gateQualified: false });
});

it("detects a wrong hypothesis balance, wrong evidence side, span and private text", () => {
  const cases = tenStudies();
  cases[0].result.assessments[0].score.numerator = 9;
  cases[1].result.assessments[0].supportingQuotes[0].startChar++;
  cases[2].result.assessments[0].supportingQuotes[0] =
    cases[2].result.assessments[0].contradictingQuotes[0];
  cases[3].result.privateNote = sentinel;
  const report = scoreReportHypothesisReplay(cases);
  expect(report.passed).toBe(6);
  expect(report.receipts[0].hypothesisMatched).toBe(false);
  expect(report.receipts[1].exactEvidence).toBe(false);
  expect(report.receipts[2].exactEvidence).toBe(false);
  expect(report.receipts[3].privateLeak).toBe(true);
});
