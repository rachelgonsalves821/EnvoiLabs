import { expect, it } from "vitest";
import { scoreIndependentAnalystStudy, scoreIndependentAnalystManifest } from
  "../evals/independent-analyst-manifest.mjs";

const id = (n) => `b9740000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const source = { studyId, transcriptId: id(2), sourceVersion: id(3),
  redactedText: "Fictional 🍲 receipt helped." };
const quote = { studyId, transcriptId: source.transcriptId,
  sourceVersion: source.sourceVersion, startChar: 12, endChar: 26,
  exactText: "receipt helped", confidence: 0.9 };
const label = { position: 1, handCount: 1, handTotal: 1 };
const ready = { studyId, status: "ready", resultReceiptId: id(4),
  providerReceiptId: id(5), report: { reportId: id(6), studyId,
    summary: { version: 2, executiveAnswer: "Fictional answer",
      themes: [{ claim: "Human reviewed fictional claim", count: 1,
        total: 1, confidence: "high", supportingQuotes: [quote],
        contradictingQuotes: [] }], hypotheses: [] } } };

it("scores a tiny exact Unicode source and rejects shifted, stale and false counts", () => {
  // The one-row unit case is never a ten-study acceptance run.
  const good = scoreIndependentAnalystStudy(studyId, [source], [label], ready);
  expect(good).toMatchObject({ quotes: 1, exactQuotes: 1,
    countsWithinOne: 1, totalsMatched: 1, passed: true });
  const changed = (replacement) => ({ ...ready, report: { ...ready.report,
    summary: { ...ready.report.summary, themes: [{
      ...ready.report.summary.themes[0], ...replacement }] } } });
  expect(scoreIndependentAnalystStudy(studyId, [source], [label], changed({
    supportingQuotes: [{ ...quote, startChar: 13 }] })).passed).toBe(false);
  expect(scoreIndependentAnalystStudy(studyId, [source], [label], changed({
    supportingQuotes: [{ ...quote, sourceVersion: id(99) }] })).passed).toBe(false);
  expect(scoreIndependentAnalystStudy(studyId, [source], [label], changed({
    count: 3 })).passed).toBe(false);
  const sameQuoteBothSides = changed({ contradictingQuotes: [quote] });
  expect(scoreIndependentAnalystStudy(studyId, [source], [label],
    sameQuoteBothSides)).toMatchObject({ quotes: 2, exactQuotes: 2, passed: false });
  const distinctSource = { ...source, transcriptId: id(20), sourceVersion: id(21),
    redactedText: "Fictional 🍲 receipt confused." };
  const contrary = { ...quote, transcriptId: distinctSource.transcriptId,
    sourceVersion: distinctSource.sourceVersion, exactText: "receipt confused",
    endChar: quote.startChar + Array.from("receipt confused").length };
  expect(scoreIndependentAnalystStudy(studyId, [source, distinctSource],
    [{ ...label, handTotal: 2 }],
    changed({ total: 2, contradictingQuotes: [contrary] }))).toMatchObject({
    quotes: 2, exactQuotes: 2, passed: true });
});

it("keeps withheld and error studies as failed scored outcomes", () => {
  for (const status of ["withheld", "error"]) {
    const scored = scoreIndependentAnalystStudy(studyId, [source], [label], {
      studyId, status, resultReceiptId: id(4), providerReceiptId: null,
      report: null });
    expect(scored).toMatchObject({ status, themes: 1, quotes: 0,
      passed: false });
  }
});

it("refuses development metadata, an empty corpus and absent provenance", () => {
  expect(() => scoreIndependentAnalystManifest({
    version: 1, corpusKind: "development-fixture", corpusReceiptId: id(7),
    frozenAt: "2026-11-27T12:00:00.000Z", model: "fictional-model",
    promptVersion: "fixture-v1", studies: [] }, [], [], []))
    .toThrow("Independent corpus provenance required");
  expect(() => scoreIndependentAnalystManifest({
    version: 1, corpusKind: "independent-heldout", corpusReceiptId: id(7),
    frozenAt: "2026-11-27T12:00:00.000Z", model: "pinned-v1",
    promptVersion: "analyst-v1", studies: [] }, [], [], []))
    .toThrow("ten studies required");
  expect(() => scoreIndependentAnalystStudy(studyId, [source], [label], {
    ...ready, resultReceiptId: "" })).toThrow("Invalid independent analyst study shape");
});
