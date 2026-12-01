import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digestAnalystManifest, scoreIndependentAnalystStudy,
  scoreIndependentAnalystManifest } from
  "../evals/independent-analyst-manifest.mjs";

const id = (n) => `b9740000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const source = { studyId, transcriptId: id(2), sourceVersion: id(3),
  respondentId: id(10), questionId: id(11),
  redactedText: "Fictional 🍲 receipt helped." };
const quote = { studyId, transcriptId: source.transcriptId,
  sourceVersion: source.sourceVersion, startChar: 12, endChar: 26,
  exactText: "receipt helped", confidence: 0.9 };
const label = { position: 1, handCount: 1, handTotal: 1,
  supportingRespondentIds: [source.respondentId], contradictingRespondentIds: [] };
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
    sameQuoteBothSides)).toMatchObject({ quotes: 2, exactQuotes: 1, passed: false });
  const distinctSource = { ...source, transcriptId: id(20), sourceVersion: id(21),
    respondentId: id(22), questionId: id(23),
    redactedText: "Fictional 🍲 receipt confused." };
  const contrary = { ...quote, transcriptId: distinctSource.transcriptId,
    sourceVersion: distinctSource.sourceVersion, exactText: "receipt confused",
    endChar: quote.startChar + Array.from("receipt confused").length };
  expect(scoreIndependentAnalystStudy(studyId, [source, distinctSource],
    [{ ...label, handTotal: 2,
      contradictingRespondentIds: [distinctSource.respondentId] }],
    changed({ total: 2, contradictingQuotes: [contrary] }))).toMatchObject({
    quotes: 2, exactQuotes: 2, passed: true });
  expect(scoreIndependentAnalystStudy(studyId, [source, distinctSource],
    [{ ...label, handTotal: 2,
      contradictingRespondentIds: [distinctSource.respondentId] }],
    changed({ total: 2, supportingQuotes: [contrary],
      contradictingQuotes: [] }))).toMatchObject({ exactQuotes: 0, passed: false });
});

it("does not let a quoted theme cover an unquoted second theme", () => {
  const second = { ...ready, report: { ...ready.report,
    summary: { ...ready.report.summary, themes: [
      ready.report.summary.themes[0],
      { ...ready.report.summary.themes[0],
        claim: "Second fictional claim without evidence",
        supportingQuotes: [], contradictingQuotes: [] },
    ] } } };
  const scored = scoreIndependentAnalystStudy(studyId, [source],
    [label, { ...label, position: 2 }], second);
  expect(scored).toMatchObject({ themes: 2, quotes: 1, exactQuotes: 1,
    countsWithinOne: 2, totalsMatched: 2, passed: false });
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
    version: 2, corpusKind: "independent-heldout", corpusReceiptId: id(7),
    frozenAt: "2026-11-27T12:00:00.000Z", model: "pinned-v1",
    promptVersion: "analyst-v1", studies: [] }, [], [], []))
    .toThrow("ten studies required");
  expect(() => scoreIndependentAnalystStudy(studyId, [source], [label], {
    ...ready, resultReceiptId: "" })).toThrow("Invalid independent analyst study shape");
});

const hash = (value) => createHash("sha256").update(JSON.stringify(value))
  .digest("hex");
function inventedTenStudyFiles() {
  const manifest = { version: 2, corpusKind: "independent-heldout",
    corpusReceiptId: id(900000), frozenAt: "2026-11-30T12:00:00.000Z",
    model: "pinned-unit-provider", promptVersion: "map-v1", studies: [] };
  const sourceRows = []; const labelRows = []; const resultRows = [];
  for (let study = 1; study <= 10; study++) {
    const currentStudyId = id(1000 + study);
    const approvedRespondentIds = Array.from({ length: 10 }, (_, n) =>
      id(10000 + study * 100 + n));
    const guideQuestionIds = Array.from({ length: 4 }, (_, n) =>
      id(20000 + study * 100 + n));
    const sources = approvedRespondentIds.flatMap((respondentId, respondent) =>
      guideQuestionIds.map((questionId, question) => {
        const sequence = study * 1000 + respondent * 10 + question;
        return { studyId: currentStudyId,
          transcriptId: id(100000 + sequence), sourceVersion: id(200000 + sequence),
          respondentId, questionId,
          redactedText: `Fictional 🍲 respondent ${respondent}: receipt ${respondent < 6
            ? "helped" : "confused"}.` };
      }));
    const labels = [{ position: 1, handCount: 6, handTotal: 10,
      supportingRespondentIds: approvedRespondentIds.slice(0, 6),
      contradictingRespondentIds: approvedRespondentIds.slice(6) }];
    const exactQuote = (row) => {
      const exactText = row.redactedText.includes("receipt helped")
        ? "receipt helped" : "receipt confused";
      const startChar = Array.from(row.redactedText.slice(0,
        row.redactedText.indexOf(exactText))).length;
      return { studyId: currentStudyId, transcriptId: row.transcriptId,
        sourceVersion: row.sourceVersion, startChar,
        endChar: startChar + Array.from(exactText).length,
        exactText, confidence: 0.9 };
    };
    const summary = { version: 2, executiveAnswer: "Private fictional answer",
      themes: [{ claim: "Invented reviewed finding", count: 6, total: 10,
        confidence: "medium", supportingQuotes: [exactQuote(sources[0])],
        contradictingQuotes: [exactQuote(sources[36])] }], hypotheses: [] };
    manifest.studies.push({ studyId: currentStudyId,
      sourceDigest: hash(sources), labelDigest: hash(labels),
      sourceReceiptId: id(300000 + study), labelReceiptId: id(310000 + study),
      approvedRespondentCount: 10, approvedRespondentIds, guideQuestionIds });
    sourceRows.push({ studyId: currentStudyId, sources });
    labelRows.push({ studyId: currentStudyId, labels,
      reviewerReceiptId: id(320000 + study) });
    resultRows.push({ studyId: currentStudyId, status: "ready",
      resultReceiptId: id(330000 + study),
      providerReceiptId: id(340000 + study),
      report: { reportId: id(350000 + study), studyId: currentStudyId, summary } });
  }
  return { manifest, sourceRows, labelRows, resultRows };
}

it("scores ten invented studies only with a frozen complete source grid and side-labeled quotes", () => {
  const files = inventedTenStudyFiles();
  const score = (current) => scoreIndependentAnalystManifest(current.manifest,
    current.sourceRows, current.labelRows, current.resultRows,
    digestAnalystManifest(current.manifest));
  expect(score(files)).toMatchObject({ sampleSize: 10, passedStudies: 10,
    quotes: 20, exactQuotes: 20, scoredRubricPass: true,
    rubricPassed: null, gateQualified: false });
  const missingQuestion = structuredClone(files);
  missingQuestion.sourceRows[0].sources.splice(1, 1);
  missingQuestion.manifest.studies[0].sourceDigest =
    hash(missingQuestion.sourceRows[0].sources);
  expect(() => score(missingQuestion)).toThrow("Incomplete source population");
  const duplicatePair = structuredClone(files);
  duplicatePair.sourceRows[0].sources[1].questionId =
    duplicatePair.sourceRows[0].sources[0].questionId;
  duplicatePair.manifest.studies[0].sourceDigest =
    hash(duplicatePair.sourceRows[0].sources);
  expect(() => score(duplicatePair)).toThrow("Incomplete source population");
  const staleFrozen = structuredClone(files);
  staleFrozen.manifest.studies[0].approvedRespondentIds[0] = id(999999);
  expect(() => score(staleFrozen)).toThrow("Incomplete source population");
  const changedCount = structuredClone(files);
  changedCount.labelRows[0].labels[0].supportingRespondentIds.pop();
  changedCount.manifest.studies[0].labelDigest =
    hash(changedCount.labelRows[0].labels);
  expect(() => score(changedCount)).toThrow("Invalid independent analyst study shape");
  const wrongSide = structuredClone(files);
  const contrarySource = wrongSide.sourceRows[0].sources[24];
  const wrongQuote = wrongSide.resultRows[0].report.summary.themes[0]
    .supportingQuotes[0];
  wrongQuote.transcriptId = contrarySource.transcriptId;
  wrongQuote.sourceVersion = contrarySource.sourceVersion;
  wrongQuote.exactText = "receipt confused";
  wrongQuote.endChar = wrongQuote.startChar + Array.from(wrongQuote.exactText).length;
  expect(score(wrongSide)).toMatchObject({ passedStudies: 9,
    scoredRubricPass: false, gateQualified: false });
  const withheld = structuredClone(files);
  withheld.resultRows[0].status = "withheld";
  withheld.resultRows[0].providerReceiptId = null;
  withheld.resultRows[0].report = null;
  expect(score(withheld)).toMatchObject({ outcomes: { withheld: 1, ready: 9 },
    passedStudies: 9, scoredRubricPass: false, gateQualified: false });
  expect(() => scoreIndependentAnalystManifest(files.manifest, files.sourceRows,
    files.labelRows, files.resultRows, "0".repeat(64)))
    .toThrow("Frozen independent manifest receipt required");
});

it("prints only aggregate rehearsal counts from ten invented private files", () => {
  const files = inventedTenStudyFiles();
  const directory = mkdtempSync(join(tmpdir(), "envoi-analyst-manifest-"));
  try {
    const paths = ["manifest", "sources", "labels", "results"].map(
      (name) => join(directory, `${name}.json`));
    for (const [index, value] of [files.manifest, files.sourceRows,
      files.labelRows, files.resultRows].entries())
      writeFileSync(paths[index], JSON.stringify(value));
    const script = fileURLToPath(new URL(
      "../evals/run-independent-analyst-manifest.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script, ...paths,
      digestAnalystManifest(files.manifest)], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ sampleSize: 10,
      scoredRubricPass: true, rubricPassed: null, gateQualified: false });
    expect(run.stdout).not.toContain("Fictional");
    expect(run.stdout).not.toContain(files.manifest.studies[0].studyId);
    expect(run.stdout).not.toContain(files.sourceRows[0].sources[0].redactedText);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
