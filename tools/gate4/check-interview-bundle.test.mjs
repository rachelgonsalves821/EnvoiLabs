import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { inspectBundle } from "./check-interview-bundle.mjs";

const route = "/(respondent)/r/interviews/[inviteId]/page";
const temporary = [];

afterEach(() => {
  for (const path of temporary.splice(0)) {
    const absolute = resolve(path);
    assert.ok(absolute.startsWith(resolve(tmpdir(), "envoi-gate4-")));
    rmSync(absolute, { recursive: true, force: true });
  }
});

function fixture({ echoInEntry = false, sharedEcho = false, missingEcho = false,
  missingVoice = false, echoInInitial = false, echoSharesVoice = false } = {}) {
  const next = mkdtempSync(join(tmpdir(), "envoi-gate4-"));
  temporary.push(next);
  const put = (path, body) => {
    const target = resolve(next, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  };
  put("build-manifest.json", JSON.stringify({ rootMainFiles: ["static/chunks/runtime.js"] }));
  put("react-loadable-manifest.json", JSON.stringify({
    ...(!missingVoice && { "apps/web/interviews/answer-composer.tsx -> ./voice-answer": {
      id: 75233, files: ["static/chunks/voice.js"] } }),
    ...(!missingEcho && { "packages/ui/src/echo.tsx -> ./echo-webgl": {
      id: 98234, files: [echoInInitial ? "static/chunks/page.js" : "static/chunks/echo.js",
        ...(echoSharesVoice ? ["static/chunks/voice.js"] : [])] } }),
    "apps/web/charts/chart.tsx": { id: 54321, files: sharedEcho
      ? ["static/chunks/chart.js", "static/chunks/echo.js"] : ["static/chunks/chart.js"] },
  }));
  put(`server/app/${route.slice(1)}_client-reference-manifest.js`,
    `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\n` +
    `globalThis.__RSC_MANIFEST[${JSON.stringify(route)}]=${JSON.stringify({ clientModules: {
      "[project]\\apps\\web\\app\\(respondent)\\r\\respondent-worker.tsx": { chunks: ["1", "static/chunks/shared.js"] },
      "[project]\\apps\\web\\app\\(respondent)\\r\\interviews\\[inviteId]\\view.tsx": { chunks: ["2", "static/chunks/page.js"] },
    } })};\n`);
  put("static/chunks/runtime.js", "runtime");
  put("static/chunks/shared.js", "shared");
  put("static/chunks/page.js", (echoInEntry ? "createShader compileShader" : "interview"));
  put("static/chunks/voice.js", "lazy VoiceAnswer, which imports Echo");
  put("static/chunks/echo.js", "lazy Echo implementation");
  put("static/chunks/chart.js", "unrelated dynamic chart implementation");
  return next;
}

test("counts initial and shared lazy voice JS while excluding only a proven Echo chunk", () => {
  const result = inspectBundle(fixture());
  assert.deepEqual(result.initial.map((item) => item.file), [
    "static/chunks/runtime.js", "static/chunks/shared.js", "static/chunks/page.js",
  ]);
  assert.deepEqual(result.excludedLazyEcho.map((item) => item.file), ["static/chunks/echo.js"]);
  assert.deepEqual(result.sharedLazyVoice.map((item) => item.file), ["static/chunks/voice.js"]);
  assert.deepEqual(result.otherDynamic.map((item) => item.file),
    ["static/chunks/voice.js", "static/chunks/chart.js"]);
  assert.match(result.voiceModuleKey, /voice-answer/);
  assert.match(result.echoModuleKey, /echo-webgl/);
  assert.equal(result.echoSeparated, true);
  assert.equal(result.observedGzipBytes,
    [...result.initial, ...result.otherDynamic].reduce((sum, item) => sum + item.gzipBytes, 0));
  assert.equal(result.echoImplementationInInitial, false);
});

test("detects WebGL shader implementation in entry JavaScript", () => {
  assert.equal(inspectBundle(fixture({ echoInEntry: true })).echoImplementationInInitial, true);
});

test("allows an eager Echo wrapper while WebGL shader code remains exclusive", () => {
  const next = fixture();
  writeFileSync(resolve(next, "static/chunks/shared.js"),
    "ev-echo Preparing a follow-up Payout createEchoRenderer");
  const result = inspectBundle(next);
  assert.equal(result.echoImplementationInInitial, false);
  assert.equal(result.echoSeparated, true);
});

test("counts an Echo chunk shared with another dynamic module instead of excluding it", () => {
  const result = inspectBundle(fixture({ sharedEcho: true }));
  assert.equal(result.echoSeparated, false);
  assert.deepEqual(result.excludedLazyEcho, []);
  assert.ok(result.otherDynamic.some((item) => item.file === "static/chunks/echo.js"));
});

test("counts a shared lazy voice file even when the Echo entry also references it", () => {
  const result = inspectBundle(fixture({ echoSharesVoice: true }));
  assert.equal(result.echoSeparated, false);
  assert.deepEqual(result.excludedLazyEcho.map((item) => item.file), ["static/chunks/echo.js"]);
  assert.ok(result.otherDynamic.some((item) => item.file === "static/chunks/voice.js"));
  assert.deepEqual(result.echoSharedPaths, ["static/chunks/voice.js"]);
});

test("counts an Echo module file in the initial route and refuses separation", () => {
  const result = inspectBundle(fixture({ echoInInitial: true }));
  assert.equal(result.echoSeparated, false);
  assert.deepEqual(result.excludedLazyEcho, []);
});

test("requires both module entries and the root build manifest", () => {
  assert.throws(() => inspectBundle(fixture({ missingVoice: true })), /voice-answer entry/);
  assert.throws(() => inspectBundle(fixture({ missingEcho: true })), /echo-webgl entry/);
  const next = fixture();
  rmSync(resolve(next, "build-manifest.json"));
  assert.throws(() => inspectBundle(next), /ENOENT/);
  const noLoadable = fixture();
  rmSync(resolve(noLoadable, "react-loadable-manifest.json"));
  assert.throws(() => inspectBundle(noLoadable), /ENOENT/);
  const incomplete = fixture();
  writeFileSync(resolve(incomplete, "build-manifest.json"), "{}");
  assert.throws(() => inspectBundle(incomplete), /manifest is incomplete/);
  const noReferences = fixture();
  rmSync(resolve(noReferences,
    `server/app/${route.slice(1)}_client-reference-manifest.js`));
  assert.throws(() => inspectBundle(noReferences), /ENOENT/);
});

test("CLI requires an exact build ID and refuses a missing route manifest", () => {
  const next = fixture();
  writeFileSync(resolve(next, "BUILD_ID"), "synthetic-build\n");
  const args = ["./tools/gate4/check-interview-bundle.mjs", "--build-dir", next,
    "--source-sha", "a".repeat(40), "--build-id"];
  const mismatch = spawnSync(process.execPath, [...args, "other-build"], { encoding: "utf8" });
  assert.equal(mismatch.status, 2);
  assert.match(mismatch.stderr, /BUILD_ID changed/);
  const success = spawnSync(process.execPath, [...args, "synthetic-build"], { encoding: "utf8" });
  assert.equal(success.status, 0);
  rmSync(resolve(next, "react-loadable-manifest.json"));
  const absent = spawnSync(process.execPath, [...args, "synthetic-build"], { encoding: "utf8" });
  assert.equal(absent.status, 2);
  assert.match(absent.stderr, /ENOENT/);
});
