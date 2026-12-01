import { expect, it } from "vitest";
import { readReportDisplay, exportCurrentReport } from "../src/report-reader.js";
import { syntheticHeldoutSources } from "../evals/synthetic-heldout-sources.mjs";
import { syntheticHeldoutResults } from "../evals/synthetic-heldout-results.mjs";

it("withholds a held-out wrong-total report when its own themes disagree", async () => {
  const { sourceRows } = syntheticHeldoutSources();
  const caseNine = structuredClone(syntheticHeldoutResults(sourceRows)[8].report);
  const first = caseNine.summary.themes[0];
  expect(first.total).toBe(11);
  caseNine.summary.themes.push({ ...first, claim: "Another invented theme",
    total: 10 });
  expect((await readReportDisplay({ readCurrent: async () => caseNine },
    caseNine.studyId)).kind).toBe("withheld");
  expect(await exportCurrentReport({ readCurrent: async () => caseNine },
    caseNine.studyId)).toBeNull();
  caseNine.summary.themes[0].total = 10;
  expect((await readReportDisplay({ readCurrent: async () => caseNine },
    caseNine.studyId)).kind).toBe("ready");
});
