// This fake producer takes only the frozen source rows, never hand labels.
// The deliberate misses exercise the neutral scorer rather than a real model.
const id = (n) => `c8750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const span = (source) => {
  const exactText = source.redactedText.includes("useful")
    ? "found it useful" : "found it difficult";
  const offset = source.redactedText.indexOf(exactText);
  const startChar = Array.from(source.redactedText.slice(0, offset)).length;
  return { studyId: source.studyId, transcriptId: source.transcriptId,
    sourceVersion: source.sourceVersion, startChar,
    endChar: startChar + Array.from(exactText).length,
    exactText, confidence: 0.9 };
};

export function syntheticHeldoutResults(sourceRows) {
  return sourceRows.map(({ studyId, sources }, index) => {
    const resultReceiptId = id(330000 + index);
    if (index === 5 || index === 6) return { studyId,
      status: index === 5 ? "withheld" : "error", resultReceiptId,
      providerReceiptId: null, report: null };
    const firstQuestion = sources.filter((source) =>
      source.questionId === sources[0].questionId);
    const supporting = firstQuestion.filter((source) =>
      source.redactedText.includes("found it useful"));
    const contrary = firstQuestion.filter((source) =>
      source.redactedText.includes("found it difficult"));
    let supportingQuote = span(supporting[0]);
    let contradictingQuote = span(contrary[0]);
    if (index === 3) supportingQuote = { ...supportingQuote,
      startChar: supportingQuote.startChar + 1 };
    if (index === 4) supportingQuote = { ...supportingQuote,
      sourceVersion: id(999999) };
    if (index === 7) [supportingQuote, contradictingQuote] =
      [contradictingQuote, supportingQuote];
    const topic = sources[0].redactedText.split(":")[0].replace("Invented 🍲 ", "");
    return { studyId, status: "ready", resultReceiptId,
      providerReceiptId: id(340000 + index), report: {
        reportId: id(350000 + index), studyId, summary: { version: 2,
          executiveAnswer: `A fictional answer about ${topic}.`,
          themes: [{ claim: index === 9
            ? `Every respondent found ${topic} useful.`
            : `Some respondents found ${topic} useful.`,
          count: supporting.length + (index === 2 ? 2 : index === 1 ? 1 : 0),
          total: index === 8 ? 11 : 10, confidence: "low",
          supportingQuotes: [supportingQuote],
          contradictingQuotes: [contradictingQuote] }], hypotheses: [] } } };
  });
}
