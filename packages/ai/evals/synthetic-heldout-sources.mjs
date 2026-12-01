import { createHash } from "node:crypto";

// Fictional cases are separate from the ten-study development pipeline fixture.
// The response patterns and hand counts are frozen before fake reports run.
const cases = Object.freeze([
  ["late delivery updates", "1111000000", 4],
  ["clear pickup signs", "1111100000", 5],
  ["receipt detail", "1111110000", 6],
  ["return instructions", "1110000000", 3],
  ["package sizing", "1111111000", 7],
  ["photo accuracy", "1111000000", 4],
  ["checkout pacing", "1111100000", 5],
  ["fee explanation", "1111110000", 6],
  ["arrival estimate", "1110000000", 3],
  ["order confirmation", "1111111000", 7],
]);
const id = (n) => `c8750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = (value) => createHash("sha256").update(JSON.stringify(value))
  .digest("hex");

export function syntheticHeldoutSources() {
  const manifest = { version: 2, corpusKind: "independent-heldout",
    corpusReceiptId: id(900001), frozenAt: "2026-12-01T00:00:00.000Z",
    model: "offline-sealed-v1", promptVersion: "report-v1", studies: [] };
  const sourceRows = []; const labelRows = [];
  for (const [index, [topic, pattern, handCount]] of cases.entries()) {
    const studyId = id(1000 + index);
    const approvedRespondentIds = Array.from({ length: 10 }, (_, respondent) =>
      id(10000 + index * 100 + respondent));
    const guideQuestionIds = Array.from({ length: 4 }, (_, question) =>
      id(20000 + index * 100 + question));
    const sources = approvedRespondentIds.flatMap((respondentId, respondent) =>
      guideQuestionIds.map((questionId, question) => {
        const sequence = index * 1000 + respondent * 10 + question;
        const view = pattern[respondent] === "1" ? "useful" : "difficult";
        return { studyId, transcriptId: id(100000 + sequence),
          sourceVersion: id(200000 + sequence), respondentId, questionId,
          redactedText: question === 0
            ? `Invented 🍲 ${topic}: I found it ${view}.`
            : `Invented 🍲 ${topic}: detail ${question} from respondent ${respondent}.` };
      }));
    const labels = [{ position: 1, handCount, handTotal: 10,
      supportingRespondentIds: approvedRespondentIds.slice(0, handCount),
      contradictingRespondentIds: approvedRespondentIds.slice(handCount) }];
    manifest.studies.push({ studyId, sourceDigest: hash(sources),
      labelDigest: hash(labels), sourceReceiptId: id(300000 + index),
      labelReceiptId: id(310000 + index), approvedRespondentCount: 10,
      approvedRespondentIds, guideQuestionIds });
    sourceRows.push({ studyId, sources });
    labelRows.push({ studyId, labels, reviewerReceiptId: id(320000 + index) });
  }
  return { manifest, sourceRows, labelRows };
}

// This checked-in digest detects accidental changes to the invented corpus.
export const frozenSyntheticManifestDigest =
  "e3aca762023bd8c11085883ab7faa699f738b1b9e8f4b8c7ee56771c8817e42c";
