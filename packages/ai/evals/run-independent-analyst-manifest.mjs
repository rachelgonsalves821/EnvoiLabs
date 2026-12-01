import { readFile } from "node:fs/promises";
import { scoreIndependentAnalystManifest } from "./independent-analyst-manifest.mjs";

const [manifestFile, sourcesFile, labelsFile, resultsFile,
  frozenManifestDigest] = process.argv.slice(2);
if (process.argv.length !== 7 || !/^[a-f0-9]{64}$/.test(frozenManifestDigest ?? "")) {
  console.error("Usage: node run-independent-analyst-manifest.mjs manifest.json sources.json labels.json results.json frozen-manifest-sha256");
  process.exit(2);
}
try {
  const [manifest, sources, labels, results] = await Promise.all([
    manifestFile, sourcesFile, labelsFile, resultsFile].map(
    async (file) => JSON.parse(await readFile(file, "utf8"))));
  const report = scoreIndependentAnalystManifest(manifest, sources, labels,
    results, frozenManifestDigest);
  console.log(JSON.stringify(report, null, 2));
  if (!report.scoredRubricPass) process.exitCode = 1;
} catch {
  // Never print source text, private labels, file paths or provider output.
  console.error("Independent analyst manifest unavailable or invalid");
  process.exitCode = 2;
}
