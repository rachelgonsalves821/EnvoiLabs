import { createHash } from "node:crypto";
import { verifyEvidence } from "../src/report-evidence.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => record(value)
  && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const digestAnalystManifest = (manifest) => hash(manifest);
const distinctIds = (rows, minimum, maximum = Infinity) => Array.isArray(rows)
  && rows.length >= minimum && rows.length <= maximum
  && rows.every((value) => typeof value === "string" && uuid.test(value))
  && new Set(rows.map((value) => value.toLowerCase())).size === rows.length;

function index(rows, name) {
  if (!Array.isArray(rows) || rows.length !== 10) throw new Error(`${name}: ten studies required`);
  const byId = new Map();
  for (const row of rows) {
    if (!record(row) || !uuid.test(row.studyId)
      || byId.has(row.studyId.toLowerCase())) throw new Error(`${name}: duplicate or missing study`);
    byId.set(row.studyId.toLowerCase(), row);
  }
  return byId;
}

/** Per-study scoring is exported for tiny edge-case tests, never acceptance. */
export function scoreIndependentAnalystStudy(studyId, sources, labels, result) {
  if (!uuid.test(studyId) || !Array.isArray(sources) || sources.length === 0
    || !sources.every((source) => exact(source,
      ["studyId", "transcriptId", "sourceVersion", "respondentId",
        "questionId", "redactedText"])
      && source.studyId === studyId && uuid.test(source.transcriptId)
      && uuid.test(source.sourceVersion) && uuid.test(source.respondentId)
      && uuid.test(source.questionId)
      && typeof source.redactedText === "string"
      && !!source.redactedText.trim())
    || new Set(sources.map((source) => source.transcriptId.toLowerCase())).size
      !== sources.length
    || !Array.isArray(labels) || labels.length === 0
    || !labels.every((label) => exact(label,
      ["position", "handCount", "handTotal", "supportingRespondentIds",
        "contradictingRespondentIds"])
      && Number.isSafeInteger(label.position) && label.position > 0
      && Number.isSafeInteger(label.handCount) && label.handCount > 0
      && Number.isSafeInteger(label.handTotal)
      && label.handTotal >= label.handCount
      && distinctIds(label.supportingRespondentIds, 1)
      && label.supportingRespondentIds.length === label.handCount
      && distinctIds(label.contradictingRespondentIds, 0))
    || new Set(labels.map((label) => label.position)).size !== labels.length
    || !exact(result, ["studyId", "status", "resultReceiptId",
      "providerReceiptId", "report"])
    || result.studyId !== studyId || !uuid.test(result.resultReceiptId)
    || !["ready", "withheld", "error"].includes(result.status))
    throw new Error("Invalid independent analyst study shape");
  if (result.status !== "ready") {
    if (result.report !== null || result.providerReceiptId !== null
      && !uuid.test(result.providerReceiptId))
      throw new Error("Invalid withheld/error result");
    return { status: result.status, themes: labels.length, quotes: 0,
      exactQuotes: 0, countsWithinOne: 0, totalsMatched: 0, passed: false };
  }
  if (!uuid.test(result.providerReceiptId)
    || !exact(result.report, ["reportId", "studyId", "summary"])
    || !uuid.test(result.report.reportId) || result.report.studyId !== studyId
    || !exact(result.report.summary, ["version", "executiveAnswer",
      "themes", "hypotheses"])
    || result.report.summary.version !== 2
    || typeof result.report.summary.executiveAnswer !== "string"
    || !result.report.summary.executiveAnswer.trim()
    || !Array.isArray(result.report.summary.hypotheses)
    || result.report.summary.hypotheses.length !== 0
    || !Array.isArray(result.report.summary.themes))
    throw new Error("Invalid independently produced report");
  const themes = result.report.summary.themes;
  let quotes = 0; let exactQuotes = 0; let countsWithinOne = 0;
  let totalsMatched = 0; let allDistinctQuotes = true;
  let everyThemeHasSupportingQuote = true;
  for (const label of labels) {
    const theme = themes[label.position - 1];
    if (!exact(theme, ["claim", "count", "total", "confidence",
      "supportingQuotes", "contradictingQuotes"])
      || typeof theme.claim !== "string" || !theme.claim.trim()
      || !["high", "medium", "low"].includes(theme.confidence)
      || !Number.isSafeInteger(theme.count)
      || !Number.isSafeInteger(theme.total)
      || !Array.isArray(theme.supportingQuotes)
      || !Array.isArray(theme.contradictingQuotes))
      throw new Error("Invalid report theme");
    if (theme.supportingQuotes.length === 0)
      everyThemeHasSupportingQuote = false;
    if (Math.abs(theme.count - label.handCount) <= 1) countsWithinOne++;
    if (theme.total === label.handTotal) totalsMatched++;
    const seenQuotes = new Set();
    let distinctQuotes = true;
    for (const [sideQuotes, members] of [
      [theme.supportingQuotes, label.supportingRespondentIds],
      [theme.contradictingQuotes, label.contradictingRespondentIds],
    ]) for (const quote of sideQuotes) {
      quotes++;
      if (!record(quote) || !exact(quote, ["studyId", "transcriptId",
        "sourceVersion", "startChar", "endChar", "exactText", "confidence"])) continue;
      const key = JSON.stringify([String(quote.transcriptId).toLowerCase(),
        String(quote.sourceVersion).toLowerCase(), quote.startChar, quote.endChar,
        quote.exactText]);
      if (seenQuotes.has(key)) distinctQuotes = false;
      seenQuotes.add(key);
      const source = sources.find((row) => row.transcriptId === quote.transcriptId
        && row.sourceVersion === quote.sourceVersion);
      const proposed = { ...quote, rationale: "evaluation-only" };
      if (source && members.some((id) => id.toLowerCase()
        === source.respondentId.toLowerCase())
        && verifyEvidence(studyId, [proposed], sources.map((source) => ({
        ...source, published: true, withdrawn: false })))[0]?.action === "accept")
        exactQuotes++;
    }
    if (!distinctQuotes) allDistinctQuotes = false;
  }
  return { status: "ready", themes: labels.length, quotes, exactQuotes,
    countsWithinOne, totalsMatched, passed: themes.length === labels.length
      && quotes > 0 && quotes === exactQuotes && allDistinctQuotes
      && everyThemeHasSupportingQuote
      && countsWithinOne === labels.length
      && totalsMatched === labels.length };
}

/** A neutral scorer. Syntactic receipts do not prove independent provenance. */
export function scoreIndependentAnalystManifest(manifest, sourceRows, labelRows,
  resultRows, frozenManifestDigest) {
  if (!exact(manifest, ["version", "corpusKind", "corpusReceiptId",
    "frozenAt", "model", "promptVersion", "studies"])
    || manifest.version !== 2 || manifest.corpusKind !== "independent-heldout"
    || !uuid.test(manifest.corpusReceiptId)
    || typeof manifest.frozenAt !== "string"
    || !Number.isFinite(Date.parse(manifest.frozenAt))
    || typeof manifest.model !== "string" || !manifest.model.trim()
    || typeof manifest.promptVersion !== "string" || !manifest.promptVersion.trim()
    || /fictional|synthetic|fixture|development/i.test(`${manifest.model} ${manifest.promptVersion}`))
    throw new Error("Independent corpus provenance required");
  const studies = index(manifest.studies, "manifest");
  if (!digest.test(frozenManifestDigest)
    || digestAnalystManifest(manifest) !== frozenManifestDigest)
    throw new Error("Frozen independent manifest receipt required");
  const sources = index(sourceRows, "sources");
  const labels = index(labelRows, "labels");
  const results = index(resultRows, "results");
  const seenSources = new Set(); const seenVersions = new Set();
  const seenReceipts = new Set();
  const outcomes = { ready: 0, withheld: 0, error: 0 };
  let themes = 0; let quotes = 0; let exactQuotes = 0;
  let countsWithinOne = 0; let totalsMatched = 0; let passedStudies = 0;
  for (const [id, entry] of studies) {
    const source = sources.get(id); const label = labels.get(id);
    const result = results.get(id);
    if (!exact(entry, ["studyId", "sourceDigest", "labelDigest",
      "sourceReceiptId", "labelReceiptId", "approvedRespondentCount",
      "approvedRespondentIds", "guideQuestionIds"])
      || !source || !label || !result
      || !uuid.test(entry.sourceReceiptId) || !uuid.test(entry.labelReceiptId)
      || !Number.isSafeInteger(entry.approvedRespondentCount)
      || entry.approvedRespondentCount < 10
      || !distinctIds(entry.approvedRespondentIds, 10)
      || entry.approvedRespondentIds.length !== entry.approvedRespondentCount
      || !distinctIds(entry.guideQuestionIds, 4, 10)
      || !digest.test(entry.sourceDigest) || !digest.test(entry.labelDigest)
      || !exact(source, ["studyId", "sources"])
      || !exact(label, ["studyId", "labels", "reviewerReceiptId"])
      || !uuid.test(label.reviewerReceiptId)
      || entry.sourceDigest !== hash(source.sources)
      || entry.labelDigest !== hash(label.labels)
      || label.labels.some((item) => item.handTotal
        !== entry.approvedRespondentCount))
      throw new Error("Missing or changed independent study provenance");
    const approved = new Set(entry.approvedRespondentIds.map((id) => id.toLowerCase()));
    const questions = new Set(entry.guideQuestionIds.map((id) => id.toLowerCase()));
    const expectedPairs = approved.size * questions.size;
    const pairs = new Set();
    if (source.sources.length !== expectedPairs) throw new Error("Incomplete source population");
    for (const row of source.sources) {
      const respondent = String(row.respondentId).toLowerCase();
      const question = String(row.questionId).toLowerCase();
      const pair = `${respondent}:${question}`;
      if (!approved.has(respondent) || !questions.has(question) || pairs.has(pair))
        throw new Error("Incomplete source population");
      pairs.add(pair);
    }
    if (label.labels.some((item) => !item.supportingRespondentIds.every((id) =>
      approved.has(id.toLowerCase())) || !item.contradictingRespondentIds.every(
      (id) => approved.has(id.toLowerCase()))))
      throw new Error("Unapproved independent label member");
    for (const receipt of [entry.sourceReceiptId, entry.labelReceiptId,
      label.reviewerReceiptId, result.resultReceiptId,
      result.providerReceiptId].filter(Boolean)) {
      if (seenReceipts.has(receipt))
        throw new Error("Repeated independent receipt");
      seenReceipts.add(receipt);
    }
    for (const row of source.sources) {
      const transcript = String(row.transcriptId).toLowerCase();
      const version = String(row.sourceVersion).toLowerCase();
      if (seenSources.has(transcript) || seenVersions.has(version))
        throw new Error("Repeated source across independent studies");
      seenSources.add(transcript); seenVersions.add(version);
    }
    const scored = scoreIndependentAnalystStudy(entry.studyId, source.sources,
      label.labels, result);
    outcomes[scored.status]++;
    themes += scored.themes; quotes += scored.quotes;
    exactQuotes += scored.exactQuotes;
    countsWithinOne += scored.countsWithinOne;
    totalsMatched += scored.totalsMatched;
    if (scored.passed) passedStudies++;
  }
  return { mode: "independent-analyst-manifest-scoring", sampleSize: 10,
    frozenManifestDigest,
    outcomes, passedStudies, themes, quotes, exactQuotes, countsWithinOne,
    totalsMatched, scoredRubricPass: passedStudies === 10
      && quotes > 0 && exactQuotes === quotes && countsWithinOne === themes
      && totalsMatched === themes, rubricPassed: null, gateQualified: false,
    evidence: "receipt-shapes-unverified" };
}
