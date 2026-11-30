import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { inspectBundle } from "./check-interview-bundle.mjs";

const route = "/(respondent)/r/interviews/[inviteId]/page";
const temporary = [];
afterEach(() => {
  for (const path of temporary.splice(0)) {
    assert.ok(path.startsWith(resolve(tmpdir(), "envoi-gate4-echo-")));
    rmSync(path, { recursive: true, force: true });
  }
});

function fixture({ sharedEcho = false, eagerEcho = false, wrongTarget = false,
  extraAsync = false, missingEntry = false } = {}) {
  const next = mkdtempSync(join(tmpdir(), "envoi-gate4-echo-"));
  temporary.push(next);
  const put = (path, content) => {
    const file = resolve(next, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const chunk = (...modules) => `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push([undefined,${modules.join(",")}]);`;
  put("build-manifest.json", JSON.stringify({ chunkLoadingGlobal: "TURBOPACK",
    rootMainFiles: ["static/chunks/runtime.js"] }));
  put(`server/app/${route.slice(1)}_client-reference-manifest.js`,
    `globalThis.__RSC_MANIFEST[${JSON.stringify(route)}] = ${JSON.stringify({
      clientModules: {
        "[project]/apps/web/app/(respondent)/r/interviews/[inviteId]/view.tsx": { id: 10 },
        "[project]/packages/ui/src/echo.tsx": { id: 20 },
      },
      entryJSFiles: missingEntry ? {} : {
        "[project]/apps/web/app/(respondent)/r/interviews/[inviteId]/page":
          ["static/chunks/page.js"],
      },
    })};`);
  put("static/chunks/runtime.js", chunk("1,e=>{}"));
  put("static/chunks/page.js", chunk(
    "10,e=>{e.A(11).then(e=>e.VoiceAnswer)}",
    `20,e=>{e.A(22).then(({createEchoRenderer})=>createEchoRenderer)${extraAsync ? ";e.A(23)" : ""}}`,
    "11,e=>{e.v(t=>Promise.all([\"static/chunks/voice.js\"].map(t=>e.l(t))).then(()=>t(30)))}",
    `22,e=>{e.v(t=>Promise.all([\"static/chunks/echo.js\"].map(t=>e.l(t))).then(()=>t(${wrongTarget ? 99 : 40})))}`,
  ) + (eagerEcho ? "/* createShader compileShader */" : ""));
  put("static/chunks/voice.js", chunk("30,e=>{e.s([\"VoiceAnswer\",0,()=>{}])}"));
  put("static/chunks/echo.js", chunk(
    "40,e=>{e.s([\"createEchoRenderer\",0,()=>{}]);const shader=\"createShader compileShader\"}",
    ...(sharedEcho ? ["41,e=>{e.s([\"unrelated\",0,()=>{}])}"] : []),
  ));
  return next;
}

test("follows the client module through one loader to one exclusive WebGL renderer", () => {
  const result = inspectBundle(fixture());
  assert.equal(result.echoSeparated, true);
  assert.deepEqual(result.excludedLazyEcho.map((item) => item.file), ["static/chunks/echo.js"]);
  assert.deepEqual(result.sharedLazyVoice.map((item) => item.file), ["static/chunks/voice.js"]);
  assert.ok(result.initial.some((item) => item.file === "static/chunks/page.js"));
  assert.equal(result.echoImplementationInInitial, false);
  assert.equal(result.observedGzipBytes,
    [...result.initial, ...result.sharedLazyVoice].reduce((sum, item) => sum + item.gzipBytes, 0));
});

test("refuses a shared renderer chunk or eager shader implementation", () => {
  assert.throws(() => inspectBundle(fixture({ sharedEcho: true })), /shared or lacks/);
  assert.throws(() => inspectBundle(fixture({ eagerEcho: true })), /initial JavaScript/);
});

test("refuses incomplete module, loader, or entry ownership", () => {
  assert.throws(() => inspectBundle(fixture({ wrongTarget: true })), /shared or lacks/);
  assert.throws(() => inspectBundle(fixture({ extraAsync: true })), /one provable async loader/);
  assert.throws(() => inspectBundle(fixture({ missingEntry: true })), /manifests are incomplete/);
});
