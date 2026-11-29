import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function percentile(sorted, fraction) {
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function validTiming(run) {
  const navigation = run.navigation;
  const session = run.sessionStart;
  return Number.isFinite(run.fcpMs) && run.fcpMs >= 0 &&
    Number.isFinite(navigation?.responseStartMs) && navigation.responseStartMs >= 0 &&
    Number.isFinite(navigation?.responseEndMs) &&
    navigation.responseEndMs >= navigation.responseStartMs &&
    Number.isFinite(navigation?.domContentLoadedMs) &&
    navigation.domContentLoadedMs >= navigation.responseEndMs &&
    Number.isFinite(session?.startMs) && session.startMs >= 0 &&
    Number.isFinite(session?.responseEndMs) &&
    session.responseEndMs >= session.startMs &&
    Number.isFinite(session?.durationMs) && session.durationMs >= 0;
}

export function summarizeInterviewRuns(report, minimumPerMode = 20) {
  if (!/^[a-f\d]{40}$/i.test(report?.revision ?? "") || !Array.isArray(report.runs) ||
      report.runs.length === 0 ||
      !Number.isSafeInteger(minimumPerMode) || minimumPerMode < 1) {
    throw new Error("A pinned revision, run array, and positive sample requirement are required.");
  }
  const groups = new Map();
  const warnings = [];
  const noEchoExclusion = report.noEchoExclusion === true;
  const echoPath = typeof report.echoChunk === "string" &&
    /^static\/chunks\/[\w.-]+\.js$/.test(report.echoChunk)
    ? `/_next/${report.echoChunk}` : null;
  if (noEchoExclusion && report.echoChunk != null) {
    throw new Error("Zero-exclusion reports cannot name an Echo chunk.");
  }
  if (noEchoExclusion) warnings.push("Echo exclusivity unverified; zero bytes excluded from requested JavaScript.");
  else if (!echoPath) warnings.push("Echo chunk identity missing; byte exclusion is unverified.");
  for (const run of report.runs) {
    const mode = run.mode ?? "unspecified";
    if (!Number.isFinite(run.lcpMs) || run.lcpMs < 0 ||
        !Number.isSafeInteger(run.jsEncodedBodyBytes) || run.jsEncodedBodyBytes <= 0 ||
        !Array.isArray(run.js) || !["voice", "typed", "unspecified"].includes(mode)) {
      throw new Error("Run has missing or invalid LCP, JavaScript bytes, resources, or mode.");
    }
    const paths = new Set();
    let sum = 0;
    for (const resource of run.js) {
      if (typeof resource.path !== "string" || paths.has(resource.path) ||
          !Number.isSafeInteger(resource.encodedBodyBytes) || resource.encodedBodyBytes < 0 ||
          (resource.responseEndMs !== undefined &&
            (!Number.isFinite(resource.startMs) || resource.startMs < 0 ||
             !Number.isFinite(resource.responseEndMs) || resource.responseEndMs < resource.startMs))) {
        throw new Error("JavaScript resources need unique paths and nonnegative encoded sizes.");
      }
      paths.add(resource.path);
      sum += resource.encodedBodyBytes;
      if (resource.encodedBodyBytes === 0) warnings.push(`${mode} run ${run.run}: zero-byte resource timing`);
    }
    if (sum !== run.jsEncodedBodyBytes) throw new Error("JavaScript resource sizes do not match the run total.");
    if (noEchoExclusion && (run.echoRequested !== null || run.echoEncodedBodyBytes !== null)) {
      throw new Error("Zero-exclusion runs must leave Echo attribution unknown.");
    }
    const echoBytes = noEchoExclusion ? 0 : run.echoRequested ? run.echoEncodedBodyBytes : 0;
    if (!Number.isSafeInteger(echoBytes) || echoBytes < 0 || echoBytes > sum ||
        (run.echoRequested && echoBytes === 0)) {
      throw new Error("Echo exclusion lacks a valid observed byte count.");
    }
    if (echoPath && !noEchoExclusion) {
      const observedEcho = run.js.find((resource) => resource.path === echoPath);
      if (run.echoRequested !== Boolean(observedEcho) ||
          (observedEcho && echoBytes !== observedEcho.encodedBodyBytes)) {
        throw new Error("Echo exclusion does not match the named browser resource.");
      }
    }
    if (run.questionDomReadyMs !== undefined &&
        (!Number.isFinite(run.questionDomReadyMs) || run.questionDomReadyMs < 0)) {
      throw new Error("First-question DOM timing is invalid.");
    }
    if (run.questionDomReadyMs !== undefined && run.lcpMs < run.questionDomReadyMs) {
      warnings.push(`${mode} run ${run.run}: LCP precedes the usable first question`);
    }
    if (!groups.has(mode)) groups.set(mode, []);
    const hasTiming = run.navigation !== undefined || run.fcpMs !== undefined ||
      run.sessionStart !== undefined;
    if (hasTiming && !validTiming(run)) throw new Error("Startup timing is incomplete or invalid.");
    groups.get(mode).push({ lcpMs: run.lcpMs, nonEchoJsBytes: sum - echoBytes,
      js: run.js,
      echoRequested: run.echoRequested === true,
      questionDomReadyMs: run.questionDomReadyMs ?? null,
      startup: hasTiming ? { navigation: run.navigation, fcpMs: run.fcpMs,
        sessionStart: run.sessionStart } : null });
  }
  const modes = {};
  for (const [mode, runs] of groups) {
    const lcps = runs.map((run) => run.lcpMs).sort((a, b) => a - b);
    const js = runs.map((run) => run.nonEchoJsBytes).sort((a, b) => a - b);
    modes[mode] = {
      count: runs.length, enoughSamples: runs.length >= minimumPerMode,
      lcpMedianMs: median(lcps), lcpP75Ms: percentile(lcps, 0.75),
      lcpP95Ms: percentile(lcps, 0.95), lcpAbove2500Count: lcps.filter((ms) => ms >= 2500).length,
      nonEchoJsMedianBytes: median(js), nonEchoJsMaxBytes: js.at(-1),
      fullRequestedJsMedianBytes: median(runs.map((run) => run.js.reduce((sum, resource) =>
        sum + resource.encodedBodyBytes, 0)).sort((a, b) => a - b)),
      fullRequestedJsMaxBytes: Math.max(...runs.map((run) => run.js.reduce((sum, resource) =>
        sum + resource.encodedBodyBytes, 0))),
      echoRequestCount: noEchoExclusion ? null : runs.filter((run) => run.echoRequested).length,
    };
    if (runs.every((run) => run.questionDomReadyMs !== null)) {
      const question = runs.map((run) => run.questionDomReadyMs).sort((a, b) => a - b);
      modes[mode].questionDomReadyMedianMs = median(question);
      modes[mode].questionDomReadyP75Ms = percentile(question, 0.75);
    } else if (runs.some((run) => run.questionDomReadyMs !== null)) {
      warnings.push(`${mode}: mixed reports with and without first-question timing`);
    }
    if (runs.every((run) => run.startup)) {
      const sortedTiming = (value) => runs.map(value).sort((a, b) => a - b);
      const sessionRequest = sortedTiming((run) => run.startup.sessionStart.startMs);
      const sessionResponse = sortedTiming((run) => run.startup.sessionStart.responseEndMs);
      modes[mode].startup = {
        responseStartMedianMs: median(sortedTiming((run) => run.startup.navigation.responseStartMs)),
        responseEndMedianMs: median(sortedTiming((run) => run.startup.navigation.responseEndMs)),
        fcpMedianMs: median(sortedTiming((run) => run.startup.fcpMs)),
        sessionRequestStartMedianMs: median(sessionRequest),
        sessionResponseEndMedianMs: median(sessionResponse),
        sessionRequestStartP75Ms: percentile(sessionRequest, 0.75),
      };
      const gaps = runs.map((run) => {
        if (!run.js.every((resource) =>
          Number.isFinite(resource.startMs) && Number.isFinite(resource.responseEndMs))) return null;
        const ends = run.js.filter((resource) => resource.path !== echoPath &&
          resource.responseEndMs <= run.startup.sessionStart.startMs)
          .map((resource) => resource.responseEndMs);
        if (ends.length === 0) return null;
        return run.startup.sessionStart.startMs - Math.max(...ends);
      });
      if (gaps.every((gap) => gap !== null)) {
        const sortedGaps = gaps.sort((a, b) => a - b);
        modes[mode].startup.jsToSessionGapMedianMs = median(sortedGaps);
        modes[mode].startup.jsToSessionGapP75Ms = percentile(sortedGaps, 0.75);
      } else if (gaps.some((gap) => gap !== null)) {
        warnings.push(`${mode}: incomplete JavaScript-to-session timing`);
      }
    } else if (runs.some((run) => run.startup)) {
      warnings.push(`${mode}: mixed reports with and without startup timing`);
    }
    if (runs.length < minimumPerMode) warnings.push(`${mode}: ${runs.length}/${minimumPerMode} samples`);
  }
  if (!report.buildId) warnings.push("Production build ID was not recorded.");
  if (!report.finalWebglEcho) warnings.push("Final WebGL Echo was not identified in this report.");
  if (!report.profile || !report.browserVersion) warnings.push("Browser or device profile metadata is missing.");
  return { revision: report.revision, buildId: report.buildId ?? null,
    profile: report.profile ?? null, browserVersion: report.browserVersion ?? null,
    minimumPerMode, noEchoExclusion, modes, warnings,
    note: "Diagnostic summary only. Integrated Gate 4 acceptance needs the agreed device, percentile, final WebGL split, raw traces, and coordinator review.",
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    if (process.argv.length !== 3) throw new Error("Usage: node summarize-interview-runs.mjs metrics.json");
    const report = JSON.parse(readFileSync(resolve(process.argv[2]), "utf8"));
    console.log(JSON.stringify(summarizeInterviewRuns(report), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid performance report.");
    process.exitCode = 2;
  }
}
