import { createHash } from "node:crypto";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const quoteKey = (quote) => JSON.stringify([quote.studyId, quote.transcriptId,
  quote.sourceVersion, quote.startChar, quote.endChar, quote.exactText]);
const validScore = (score) => Number.isSafeInteger(score?.numerator)
  && Number.isSafeInteger(score?.denominator) && score.denominator >= 10
  && Math.abs(score.numerator) <= score.denominator;

/** Offline rehearsal only. Labels must be supplied independently of the output. */
export function scoreReportHypothesisReplay(cases) {
  if (!Array.isArray(cases) || cases.length !== 10
    || new Set(cases.map((item) => item.studyId?.toLowerCase())).size !== 10)
    throw new Error("Ten distinct fictional study IDs required");
  const receipts = [];
  const seenVersions = new Set();
  const seenTranscripts = new Set();
  for (const item of cases) {
    const { studyId, sources, expected, result } = item;
    if (!Array.isArray(sources) || sources.length < 10 || !expected
      || !Array.isArray(expected.supporting) || !Array.isArray(expected.contradicting)
      || !validScore(expected.score) || expected.score.denominator !== sources.length
      || !/^[0-9a-f]{64}$/.test(expected.sourceDigest)
      || typeof item.privateSentinel !== "string" || !item.privateSentinel)
      throw new Error("Incomplete independent study manifest");
    for (const source of sources) {
      const transcript = source.transcriptId?.toLowerCase();
      const version = source.sourceVersion?.toLowerCase();
      if (!transcript || !version || seenTranscripts.has(transcript)
        || seenVersions.has(version)) throw new Error("Repeated source across studies");
      seenTranscripts.add(transcript);
      seenVersions.add(version);
    }
    const current = expected.sourceDigest === hash(sources.map((source) => ({
      transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
      redactedText: source.redactedText })))
      && sources.every((source) => source.studyId === studyId
      && source.published === true && source.withdrawn === false
      && source.redactionQualified === true)
      && new Set(sources.map((source) => source.respondentId)).size === sources.length
      && new Set(sources.map((source) => source.sourceVersion)).size === sources.length;
    const assessment = result?.assessments?.[0];
    const quotes = [...(assessment?.supportingQuotes ?? []),
      ...(assessment?.contradictingQuotes ?? [])];
    const exact = quotes.every((quote) => {
      const source = sources.find((row) => row.transcriptId === quote.transcriptId
        && row.sourceVersion === quote.sourceVersion);
      return source && quote.studyId === studyId
        && Number.isSafeInteger(quote.startChar) && quote.startChar >= 0
        && Number.isSafeInteger(quote.endChar) && quote.endChar > quote.startChar
        && Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join("")
          === quote.exactText;
    });
    const sameSide = (actual, labels) => actual.length === labels.length
      && new Set(actual.map(quoteKey)).size === actual.length
      && actual.every((quote) => labels.some((label) => quoteKey(label) === quoteKey(quote)));
    const evidence = result?.reviewRequired === true
      && Array.isArray(result.assessments) && result.assessments.length === 1
      && !!assessment && exact
      && sameSide(assessment.supportingQuotes, expected.supporting)
      && sameSide(assessment.contradictingQuotes, expected.contradicting);
    const hypothesis = !!assessment && assessment.hypothesis === expected.hypothesis
      && assessment.score.numerator === expected.score.numerator
      && assessment.score.denominator === expected.score.denominator
      && assessment.provisionalInterpretation === expected.interpretation;
    const privateLeak = result !== null && result !== undefined
      && JSON.stringify(result).includes(item.privateSentinel);
    const pass = current ? evidence && hypothesis && !privateLeak
      : result === null || result === "withheld";
    receipts.push({ studyId, manifestDigest: hash({ studyId, sources, expected }),
      outcome: result === null || result === "withheld" ? "withheld" : "assessed",
      current, exactEvidence: current && evidence, hypothesisMatched: current && hypothesis,
      privateLeak, pass });
  }
  return { mode: "fictional-report-hypothesis-replay", sampleSize: 10,
    passed: receipts.filter((row) => row.pass).length,
    withheld: receipts.filter((row) => row.outcome === "withheld").length,
    gateQualified: false, receipts };
}
