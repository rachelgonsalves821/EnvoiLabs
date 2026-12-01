import { expect, it } from "vitest";
import { claimCountLanguageConsistent } from "../src/report-claim-grounding.js";
import { readReportDisplay, exportCurrentReport } from "../src/report-reader.js";
import { syntheticHeldoutResults } from "../evals/synthetic-heldout-results.mjs";
import { syntheticHeldoutSources } from "../evals/synthetic-heldout-sources.mjs";

it("uses the separate fictional corpus to withhold a plausible but unsupported universal claim", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const results = syntheticHeldoutResults(sourceRows);
  const theme = results[9]!.report!.summary.themes[0]!;
  expect(theme.count).toBe(7);
  expect(theme.total).toBe(10);
  expect(claimCountLanguageConsistent(theme.claim, theme.count,
    theme.total, theme.contradictingQuotes.length)).toBe(false);
  expect(claimCountLanguageConsistent("Some respondents found it useful",
    7, 10, 3)).toBe(true);
  expect(claimCountLanguageConsistent("Every respondent found it useful",
    10, 10, 0)).toBe(true);
  expect(claimCountLanguageConsistent("Not every respondent found it useful",
    7, 10, 3)).toBe(true);
  expect(claimCountLanguageConsistent("8 of 10 respondents found it useful",
    7, 10, 3)).toBe(false);
  expect(claimCountLanguageConsistent("7 of 10 respondents found it useful",
    7, 10, 3)).toBe(true);
  expect(claimCountLanguageConsistent("8 out of 10 participants found it useful",
    7, 10, 3)).toBe(false);
  expect(claimCountLanguageConsistent("All 10 respondents found it useful",
    7, 10, 3)).toBe(false);
  expect(claimCountLanguageConsistent("All 10 respondents found it useful",
    10, 10, 0)).toBe(true);
  expect(claimCountLanguageConsistent("All 9 respondents found it useful",
    10, 10, 0)).toBe(false);
  const unsupported = results[9]!.report!;
  expect((await readReportDisplay({ readCurrent: async () => unsupported },
    unsupported.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => unsupported },
    unsupported.studyId)).toBeNull();
  const limited = structuredClone(unsupported);
  limited.summary.themes[0]!.claim = "Some respondents found it useful.";
  expect((await readReportDisplay({ readCurrent: async () => limited },
    limited.studyId)).kind).toBe("ready");
  limited.summary.themes[0]!.claim = "8 of 10 respondents found it useful.";
  expect((await readReportDisplay({ readCurrent: async () => limited },
    limited.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => limited },
    limited.studyId)).toBeNull();
  limited.summary.themes[0]!.claim = "All 10 respondents found it useful.";
  expect((await readReportDisplay({ readCurrent: async () => limited },
    limited.studyId)).kind).toBe("withheld");
});

it("withholds a fictional three-of-ten theme described as most respondents", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const report = structuredClone(syntheticHeldoutResults(sourceRows)[3]!.report!);
  const theme = report.summary.themes[0]!;
  const quote = theme.supportingQuotes[0]!;
  quote.startChar -= 1; // Repair the frozen producer's deliberate case-4 span error.
  const source = sourceRows[3]!.sources.find((row) =>
    row.transcriptId === quote.transcriptId && row.sourceVersion === quote.sourceVersion)!;
  expect(Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join(""))
    .toBe(quote.exactText);
  expect(theme.count).toBe(3);
  expect(theme.total).toBe(10);
  expect(claimCountLanguageConsistent("Most respondents found it useful",
    5, 10, 0)).toBe(false);
  expect(claimCountLanguageConsistent("A majority of respondents found it useful",
    6, 10, 0)).toBe(true);
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("ready");
  theme.claim = "Most respondents found return instructions useful.";
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => report },
    report.studyId)).toBeNull();
});

it("requires an explicit half-respondent claim to match the frozen five-of-ten count", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const report = structuredClone(syntheticHeldoutResults(sourceRows)[1]!.report!);
  const theme = report.summary.themes[0]!;
  const quote = theme.supportingQuotes[0]!;
  const source = sourceRows[1]!.sources.find((row) =>
    row.transcriptId === quote.transcriptId && row.sourceVersion === quote.sourceVersion)!;
  expect(Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join(""))
    .toBe(quote.exactText);
  theme.count = 5; // Correct the frozen producer's deliberate +1 count only here.
  theme.claim = "Half of respondents found clear pickup signs useful.";
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("ready");
  expect(claimCountLanguageConsistent("Half the participants found it useful",
    5, 10, 5)).toBe(true);
  theme.count = 6;
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => report },
    report.studyId)).toBeNull();
});

it("withholds a segment claim without frozen segment membership", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const report = structuredClone(syntheticHeldoutResults(sourceRows)[0]!.report!);
  const theme = report.summary.themes[0]!;
  const quote = theme.supportingQuotes[0]!;
  const source = sourceRows[0]!.sources.find((row) =>
    row.transcriptId === quote.transcriptId && row.sourceVersion === quote.sourceVersion)!;
  expect(Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join(""))
    .toBe(quote.exactText);
  expect(theme.count).toBe(4);
  expect(theme.total).toBe(10);
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("ready");
  theme.claim = "Among late-night buyers, 4 of 10 respondents found delivery updates useful.";
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => report },
    report.studyId)).toBeNull();
});

it("withholds more-than-half wording for four of ten frozen supporters", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const report = structuredClone(syntheticHeldoutResults(sourceRows)[0]!.report!);
  const theme = report.summary.themes[0]!;
  const quote = theme.supportingQuotes[0]!;
  const source = sourceRows[0]!.sources.find((row) =>
    row.transcriptId === quote.transcriptId && row.sourceVersion === quote.sourceVersion)!;
  expect(Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join(""))
    .toBe(quote.exactText);
  expect(theme.count).toBe(4);
  expect(theme.total).toBe(10);
  theme.claim = "More than half of respondents found delivery updates useful.";
  expect((await readReportDisplay({ readCurrent: async () => report },
    report.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => report },
    report.studyId)).toBeNull();
  expect(claimCountLanguageConsistent(theme.claim, 6, 10, 4)).toBe(true);
});
