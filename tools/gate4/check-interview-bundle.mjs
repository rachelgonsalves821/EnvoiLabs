import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { inspectTurbopackEcho } from "./turbopack-echo-graph.mjs";

const route = "/(respondent)/r/interviews/[inviteId]/page";

function json(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function clientReferences(path) {
  const source = readFileSync(path, "utf8");
  const marker = `globalThis.__RSC_MANIFEST[${JSON.stringify(route)}]`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error("Interview client reference manifest has an unknown format.");
  const assignment = source.slice(start + marker.length).trim();
  if (!assignment.startsWith("=")) throw new Error("Interview client reference manifest has an unknown assignment.");
  const value = assignment.slice(1).trim().replace(/;$/, "");
  return JSON.parse(value);
}

function size(next, file) {
  const diskFile = file.replace(/%5B/gi, "[").replace(/%5D/gi, "]");
  if (!/^static\/chunks\/[a-zA-Z0-9._()/\[\]-]+\.js$/.test(diskFile)
    || diskFile.split("/").some((part) => part === ".." || part === ".")) {
    throw new Error(`Unexpected JavaScript chunk path: ${file}`);
  }
  const bytes = readFileSync(resolve(next, diskFile));
  return { file, rawBytes: bytes.length, gzipBytes: gzipSync(bytes).length };
}

function moduleEntry(loadable, name) {
  const pattern = new RegExp(`(?:^|[\\/])${name}(?:\\.[jt]sx?)?(?:$|[\\s?#])`);
  const entries = Object.entries(loadable).filter(([key]) => pattern.test(key));
  if (entries.length !== 1) {
    throw new Error(`Expected one ${name} entry in the route loadable manifest; found ${entries.length}.`);
  }
  const [key, value] = entries[0];
  if (!value || !Array.isArray(value.files) || value.files.length === 0) {
    throw new Error(`${name} has no JavaScript files in the route loadable manifest.`);
  }
  return { key, files: [...new Set(value.files)] };
}

export function inspectBundle(next) {
  const routeManifest = json(resolve(next, "build-manifest.json"));
  const references = clientReferences(resolve(next, `server/app/${route.slice(1)}_client-reference-manifest.js`));
  if (routeManifest.chunkLoadingGlobal === "TURBOPACK") {
    const graph = inspectTurbopackEcho(next, routeManifest, references, route);
    const initial = graph.initialPaths.map((file) => size(next, file));
    const sharedLazyVoice = [size(next, graph.voicePath)];
    const excludedLazyEcho = [size(next, graph.echoPath)];
    const observedGzipBytes = [...initial, ...sharedLazyVoice]
      .reduce((sum, file) => sum + file.gzipBytes, 0);
    return {
      route, voiceModuleKey: `${graph.viewModuleKey} -> ${graph.voiceModuleId}`,
      echoModuleKey: `${graph.echoModuleKey} -> ${graph.echoModuleId}`,
      budgetGzipBytes: 200_000, observedGzipBytes,
      withinBuildBudget: observedGzipBytes < 200_000,
      echoSeparated: true, echoSharedPaths: [],
      echoImplementationInInitial: graph.echoImplementationInInitial,
      initial, sharedLazyVoice, otherDynamic: sharedLazyVoice, excludedLazyEcho,
      note: "Turbopack module graph proves the named WebGL renderer is the only module in its lazy chunk. Build gzip estimate includes initial and lazy VoiceAnswer JavaScript; browser-requested JS, exact Echo request, and LCP remain required for acceptance.",
    };
  }
  const loadable = json(resolve(next, "react-loadable-manifest.json"));
  if (!Array.isArray(routeManifest.rootMainFiles) || routeManifest.rootMainFiles.length === 0
    || !loadable || typeof loadable !== "object" || Array.isArray(loadable)
    || Object.values(loadable).some((item) => !item || !Array.isArray(item.files))) {
    throw new Error("Interview build or loadable manifest is incomplete.");
  }
  const modules = references.clientModules;
  if (!modules || typeof modules !== "object") throw new Error("Interview client modules are missing.");
  const entryFiles = (name) => {
    const keys = Object.entries(modules).filter(([key]) => key.replaceAll("\\", "/").endsWith(name));
    if (keys.length !== 1) throw new Error(`Expected one ${name} client entry; found ${keys.length}.`);
    const chunks = keys[0][1]?.chunks;
    if (!Array.isArray(chunks) || chunks.length < 2 || chunks.length % 2 !== 0
      || chunks.some((value) => typeof value !== "string")) {
      throw new Error(`${name} has incomplete client chunks.`);
    }
    return chunks.filter((_, index) => index % 2 === 1);
  };

  const initialPaths = [...new Set([
    ...(routeManifest.rootMainFiles ?? []),
    ...entryFiles("/apps/web/app/(respondent)/r/respondent-worker.tsx"),
    ...entryFiles("/apps/web/app/(respondent)/r/interviews/[inviteId]/view.tsx"),
  ])];
  if (initialPaths.length === 0) throw new Error("Interview initial JavaScript is missing.");
  const voiceEntry = moduleEntry(loadable, "voice-answer");
  const echoEntry = moduleEntry(loadable, "echo-webgl");
  const voicePaths = voiceEntry.files.filter((file) => !initialPaths.includes(file));
  if (voicePaths.length === 0) throw new Error("VoiceAnswer has no separate lazy JavaScript.");
  const allDynamicPaths = [...new Set(Object.values(loadable).flatMap((item) => item.files ?? []))]
    .filter((file) => !initialPaths.includes(file));
  const usedByOtherModules = new Set(Object.entries(loadable)
    .filter(([key]) => key !== echoEntry.key).flatMap(([, item]) => item.files ?? []));
  const exclusiveEchoPaths = echoEntry.files.filter((file) =>
    !initialPaths.includes(file) && !usedByOtherModules.has(file));
  const otherDynamicPaths = allDynamicPaths.filter((file) => !exclusiveEchoPaths.includes(file));
  const echoSharedPaths = echoEntry.files.filter((file) => !exclusiveEchoPaths.includes(file));
  const echoSeparated = exclusiveEchoPaths.length > 0 && echoSharedPaths.length === 0;
  const initial = initialPaths.map((file) => size(next, file));
  const echo = exclusiveEchoPaths.map((file) => size(next, file));
  const otherDynamic = otherDynamicPaths.map((file) => size(next, file));
  const sharedLazyVoice = voicePaths.map((file) => size(next, file));
  const observedGzipBytes = [...initial, ...otherDynamic].reduce((sum, file) => sum + file.gzipBytes, 0);
  // Diagnostic only: the small Echo React wrapper may be eager while WebGL stays lazy.
  const echoImplementationInInitial = initialPaths.some((file) => {
    const body = readFileSync(resolve(next, file.replace(/%5B/gi, "[").replace(/%5D/gi, "]")), "utf8");
    return body.includes("createShader") && body.includes("compileShader");
  });
  return {
    route, voiceModuleKey: voiceEntry.key, echoModuleKey: echoEntry.key,
    budgetGzipBytes: 200_000, observedGzipBytes,
    withinBuildBudget: observedGzipBytes < 200_000,
    echoSeparated, echoSharedPaths, echoImplementationInInitial,
    initial, sharedLazyVoice, otherDynamic, excludedLazyEcho: echo,
    note: "Build-artifact estimate counts voice and other shared lazy chunks. Only manifest-exclusive WebGL Echo chunks are excluded; the CSS/React Echo wrapper may be initial. The shader marker is diagnostic, not proof of absence. Verify browser-requested JS, lazy timing, and LCP before acceptance.",
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 6 || args[0] !== "--build-dir" || args[2] !== "--source-sha"
      || args[4] !== "--build-id" || !isAbsolute(args[1] ?? "")
      || !/^[0-9a-f]{40}$/.test(args[3] ?? "") || !args[5]) {
      throw new Error("Usage: node check-interview-bundle.mjs --build-dir <absolute .next> --source-sha <40-char SHA> --build-id <BUILD_ID>");
    }
    const next = resolve(args[1]);
    if (!existsSync(next)) throw new Error("No production build output. Run the web production build first.");
    const buildId = readFileSync(resolve(next, "BUILD_ID"), "utf8").trim();
    if (buildId !== args[5]) throw new Error("BUILD_ID changed after source/build pinning.");
    const result = { sourceSha: args[3], buildId, ...inspectBundle(next) };
    console.log(JSON.stringify(result, null, 2));
    if (!result.withinBuildBudget || !result.echoSeparated || result.echoImplementationInInitial) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Bundle inspection failed.");
    process.exitCode = 2;
  }
}
