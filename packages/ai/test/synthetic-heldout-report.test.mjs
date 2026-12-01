import { expect, it } from "vitest";
import { digestAnalystManifest, scoreIndependentAnalystManifest,
  scoreIndependentAnalystStudy } from
  "../evals/independent-analyst-manifest.mjs";
import { frozenSyntheticManifestDigest, syntheticHeldoutSources } from
  "../evals/synthetic-heldout-sources.mjs";
import { syntheticHeldoutResults } from
  "../evals/synthetic-heldout-results.mjs";

it("scores a separately authored ten-study fictional corpus against the frozen rubric", () => {
  const { manifest, sourceRows, labelRows } = syntheticHeldoutSources();
  const results = syntheticHeldoutResults(sourceRows);
  expect(digestAnalystManifest(manifest)).toBe(frozenSyntheticManifestDigest);
  const score = scoreIndependentAnalystManifest(manifest, sourceRows,
    labelRows, results, frozenSyntheticManifestDigest);
  expect(score).toMatchObject({ sampleSize: 10,
    outcomes: { ready: 8, withheld: 1, error: 1 },
    passedStudies: 3, themes: 10, quotes: 16, exactQuotes: 12,
    countsWithinOne: 7, totalsMatched: 7,
    scoredRubricPass: false, rubricPassed: null, gateQualified: false });
  const perStudy = results.map((result, index) => scoreIndependentAnalystStudy(
    result.studyId, sourceRows[index].sources, labelRows[index].labels,
    result));
  expect(perStudy.map((item) => item.passed)).toEqual([
    true, true, false, false, false, false, false, false, false, true,
  ]);
  expect(perStudy.map((item) => [item.status, item.exactQuotes,
    item.countsWithinOne, item.totalsMatched])).toEqual([
    ["ready", 2, 1, 1], ["ready", 2, 1, 1],
    ["ready", 2, 0, 1], ["ready", 1, 1, 1],
    ["ready", 1, 1, 1], ["withheld", 0, 0, 0],
    ["error", 0, 0, 0], ["ready", 0, 1, 1],
    ["ready", 2, 1, 0], ["ready", 2, 1, 1],
  ]);
  // The final exact/count-correct report makes an unsupported "every" claim.
  // Structural scoring passes it, but independent semantic review must not.
  expect(results[9].report.summary.themes[0].claim).toContain("Every respondent");
  expect(labelRows[9].labels[0].handCount).toBeLessThan(10);
  expect(perStudy[9].passed).toBe(true);
});

it("refuses source rotation, changed frozen receipt and a private report field", () => {
  const { manifest, sourceRows, labelRows } = syntheticHeldoutSources();
  const results = syntheticHeldoutResults(sourceRows);
  const score = (sources, outputs, digest) => scoreIndependentAnalystManifest(
    manifest, sources, labelRows, outputs, digest);
  const rotated = structuredClone(sourceRows);
  rotated[0].sources[0].sourceVersion =
    "c8750000-0000-4000-8000-000000999998";
  expect(() => score(rotated, results, frozenSyntheticManifestDigest))
    .toThrow("Missing or changed independent study provenance");
  expect(() => score(sourceRows, results, "0".repeat(64)))
    .toThrow("Frozen independent manifest receipt required");
  const privateField = structuredClone(results);
  privateField[0].report.summary.privateRationale = "Fictional private sentinel";
  expect(() => score(sourceRows, privateField, frozenSyntheticManifestDigest))
    .toThrow("Invalid independently produced report");
});
