import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeInterviewRuns } from "./summarize-interview-runs.mjs";

const revision = "a".repeat(40);
const resource = (encodedBodyBytes, path = "/_next/static/chunks/entry.js") =>
  ({ path, encodedBodyBytes });
const run = (index, lcpMs, mode = "voice") => ({
  mode, run: index, lcpMs, jsEncodedBodyBytes: 199_000,
  echoRequested: true, echoEncodedBodyBytes: 500,
  js: [resource(198_500), resource(500, "/_next/static/chunks/echo.js")],
});
const report = (runs) => ({ revision, buildId: "build-1", finalWebglEcho: true,
  echoChunk: "static/chunks/echo.js",
  profile: "synthetic device", browserVersion: "test browser", runs });

test("summarizes LCP percentiles and excludes only observed Echo bytes", () => {
  const runs = Array.from({ length: 20 }, (_, index) => run(index + 1, 2000 + index * 50));
  const result = summarizeInterviewRuns(report(runs));
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.modes.voice, {
    count: 20, enoughSamples: true, lcpMedianMs: 2475, lcpP75Ms: 2700,
    lcpP95Ms: 2900, lcpAbove2500Count: 10,
    nonEchoJsMedianBytes: 198_500, nonEchoJsMaxBytes: 198_500,
    fullRequestedJsMedianBytes: 199_000, fullRequestedJsMaxBytes: 199_000,
    echoRequestCount: 20,
  });
  assert.match(result.note, /Diagnostic summary only/);
});

test("keeps modes separate and marks a local three-run baseline incomplete", () => {
  const result = summarizeInterviewRuns({ ...report([
    run(1, 3560), run(2, 2708), run(3, 2552),
    { ...run(1, 2400, "typed"), echoRequested: false, echoEncodedBodyBytes: null,
      jsEncodedBodyBytes: 198_500, js: [resource(198_500)] },
  ]), buildId: null, finalWebglEcho: false });
  assert.equal(result.modes.voice.lcpMedianMs, 2708);
  assert.equal(result.modes.voice.lcpAbove2500Count, 3);
  assert.equal(result.modes.typed.echoRequestCount, 0);
  assert.equal(result.modes.typed.nonEchoJsMaxBytes, 198_500);
  assert.equal(result.modes.voice.enoughSamples, false);
  assert.ok(result.warnings.some((warning) => warning.includes("3/20")));
  assert.ok(result.warnings.some((warning) => warning.includes("WebGL")));
});

test("rejects missing transfer accounting rather than presenting a budget result", () => {
  assert.throws(() => summarizeInterviewRuns(report([{ ...run(1, 2200), jsEncodedBodyBytes: 200_000 }])),
    /do not match/);
  assert.throws(() => summarizeInterviewRuns(report([{ ...run(1, 2200), echoEncodedBodyBytes: null }])),
    /Echo exclusion/);
  assert.throws(() => summarizeInterviewRuns(report([])), /pinned revision/);
  assert.throws(() => summarizeInterviewRuns({ ...report([run(1, 2200)]),
    echoChunk: "static/chunks/unrelated.js" }), /named browser resource/);
  assert.throws(() => summarizeInterviewRuns(report([{ ...run(1, 2200),
    js: [resource(198_500), resource(600, "/_next/static/chunks/echo.js")],
    jsEncodedBodyBytes: 199_100 }])), /named browser resource/);
  assert.ok(summarizeInterviewRuns({ ...report([run(1, 2200)]), echoChunk: null })
    .warnings.some((warning) => warning.includes("identity missing")));
});

test("separates session startup timing from LCP across 20 cold runs", () => {
  const runs = Array.from({ length: 20 }, (_, index) => ({
    ...run(index + 1, 2200, "typed"),
    navigation: { responseStartMs: 100, responseEndMs: 200, domContentLoadedMs: 400 },
    fcpMs: 500,
    sessionStart: { startMs: 1000 + index * 10,
      responseEndMs: 1200 + index * 10, durationMs: 200 },
  }));
  const result = summarizeInterviewRuns(report(runs));
  assert.deepEqual(result.modes.typed.startup, {
    responseStartMedianMs: 100, responseEndMedianMs: 200, fcpMedianMs: 500,
    sessionRequestStartMedianMs: 1095, sessionResponseEndMedianMs: 1295,
    sessionRequestStartP75Ms: 1140,
  });
  assert.throws(() => summarizeInterviewRuns(report([
    { ...runs[0], sessionStart: null },
  ])), /Startup timing/);
});

test("measures the gap after initial JavaScript completes without counting lazy Echo", () => {
  const runs = [1, 2, 3].map((index) => ({
    ...run(index, 2300),
    navigation: { responseStartMs: 100, responseEndMs: 200, domContentLoadedMs: 400 },
    fcpMs: 500,
    sessionStart: { startMs: 1000 + index * 100, responseEndMs: 1300 + index * 100,
      durationMs: 300 },
    js: [
      { ...resource(198_500), startMs: 300, responseEndMs: 800 },
      { ...resource(500, "/_next/static/chunks/echo.js"),
        startMs: 1700, responseEndMs: 1750 },
    ],
  }));
  const result = summarizeInterviewRuns(report(runs), 3);
  assert.equal(result.modes.voice.startup.jsToSessionGapMedianMs, 400);
  assert.equal(result.modes.voice.startup.jsToSessionGapP75Ms, 500);
  assert.throws(() => summarizeInterviewRuns(report([{ ...runs[0],
    js: [{ ...runs[0].js[0], responseEndMs: 200 }, runs[0].js[1]] }])),
  /JavaScript resources/);
});

test("flags an opening-heading LCP before the usable question appears", () => {
  const result = summarizeInterviewRuns(report([
    { ...run(1, 2100), questionDomReadyMs: 2300 },
    { ...run(2, 2400), questionDomReadyMs: 2200 },
  ]), 2);
  assert.equal(result.modes.voice.questionDomReadyMedianMs, 2250);
  assert.equal(result.modes.voice.questionDomReadyP75Ms, 2300);
  assert.ok(result.warnings.some((warning) => warning.includes("LCP precedes")));
  assert.throws(() => summarizeInterviewRuns(report([
    { ...run(1, 2100), questionDomReadyMs: null },
  ])), /First-question DOM timing/);
});

test("zero-exclusion mode counts every requested byte and cannot attribute Echo", () => {
  const runs = [
    { ...run(1, 2300), echoRequested: null, echoEncodedBodyBytes: null },
    { ...run(1, 2600, "typed"), echoRequested: null, echoEncodedBodyBytes: null },
  ];
  const result = summarizeInterviewRuns({ ...report(runs), echoChunk: null,
    noEchoExclusion: true }, 1);
  assert.equal(result.noEchoExclusion, true);
  assert.equal(result.modes.voice.fullRequestedJsMaxBytes, 199_000);
  assert.equal(result.modes.voice.nonEchoJsMaxBytes, 199_000);
  assert.equal(result.modes.typed.echoRequestCount, null);
  assert.ok(result.warnings.some((warning) => warning.includes("zero bytes excluded")));
  assert.throws(() => summarizeInterviewRuns({ ...report(runs), noEchoExclusion: true }),
    /cannot name an Echo chunk/);
  assert.throws(() => summarizeInterviewRuns({ ...report([
    { ...runs[0], echoRequested: true, echoEncodedBodyBytes: 500 },
  ]), echoChunk: null, noEchoExclusion: true }), /attribution unknown/);
});
