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
