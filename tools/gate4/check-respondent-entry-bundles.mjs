import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const homeRoute = "/(respondent)/r/page";
const interviewRoute = "/(respondent)/r/interviews/[inviteId]/page";

function routeModules(next, route) {
  const path = resolve(next, `server/app/${route.slice(1)}_client-reference-manifest.js`);
  const source = readFileSync(path, "utf8");
  const marker = `globalThis.__RSC_MANIFEST[${JSON.stringify(route)}]`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`Missing client manifest assignment for ${route}.`);
  const assignment = source.slice(start + marker.length).trim();
  if (!assignment.startsWith("=")) throw new Error(`Unknown client manifest assignment for ${route}.`);
  const manifest = JSON.parse(assignment.slice(1).trim().replace(/;$/, ""));
  if (!manifest.clientModules || typeof manifest.clientModules !== "object") {
    throw new Error(`Missing client modules for ${route}.`);
  }
  return manifest.clientModules;
}

export function decodeChunkFiles(chunks, suffix = "client module") {
  if (!Array.isArray(chunks) || chunks.length === 0
    || !chunks.every((chunk) => typeof chunk === "string")) {
    throw new Error(`Incomplete chunks for ${suffix}.`);
  }
  // Next 16 webpack emits [chunk id, relative file] pairs. Turbopack emits
  // absolute /_next/ URLs. Reject a mixed or unknown shape rather than count
  // only part of the route.
  if (chunks.every((chunk) => chunk.startsWith("/_next/static/chunks/"))) {
    return chunks.map((chunk) => chunk.slice("/_next/".length));
  }
  if (chunks.length % 2 === 0
    && chunks.every((chunk, index) => index % 2 === 0
      ? !chunk.includes("/") : chunk.startsWith("static/chunks/"))) {
    return chunks.filter((_, index) => index % 2 === 1);
  }
  throw new Error(`Unknown chunk layout for ${suffix}.`);
}

function moduleFiles(modules, suffix) {
  const entries = Object.entries(modules).filter(([key]) =>
    key.replaceAll("\\", "/").endsWith(suffix));
  if (entries.length !== 1) throw new Error(`Expected one ${suffix} client module; found ${entries.length}.`);
  return decodeChunkFiles(entries[0][1]?.chunks, suffix);
}

function measured(next, file) {
  const diskFile = file.replace(/%5B/gi, "[").replace(/%5D/gi, "]");
  if (!/^static\/chunks\/[a-zA-Z0-9._()/\[\]-]+\.js$/.test(diskFile)
    || diskFile.split("/").some((part) => part === ".." || part === ".")) {
    throw new Error(`Unexpected chunk path: ${file}`);
  }
  const bytes = readFileSync(resolve(next, diskFile));
  return { file, gzipBytes: gzipSync(bytes).length };
}

export function inspectRespondentEntryBundles(next) {
  const root = JSON.parse(readFileSync(resolve(next, "build-manifest.json"), "utf8"));
  if (!Array.isArray(root.rootMainFiles) || root.rootMainFiles.length === 0) {
    throw new Error("Missing root JavaScript files.");
  }
  const home = routeModules(next, homeRoute);
  const interview = routeModules(next, interviewRoute);
  const sharedLayout = moduleFiles(home, "/apps/web/app/(respondent)/r/respondent-worker.tsx");
  const homeAction = moduleFiles(home, "/apps/web/app/(respondent)/r/invite-actions.tsx");
  const homeEcho = moduleFiles(home, "/packages/ui/src/echo.tsx");
  const interviewView = moduleFiles(interview,
    "/apps/web/app/(respondent)/r/interviews/[inviteId]/view.tsx");
  const homeFiles = [...new Set([...root.rootMainFiles, ...sharedLayout, ...homeAction, ...homeEcho])];
  const interviewFiles = [...new Set([...root.rootMainFiles, ...sharedLayout, ...interviewView])];
  const homeSet = new Set(homeFiles);
  const interviewSet = new Set(interviewFiles);
  const result = (files) => files.map((file) => measured(next, file));
  const sum = (files) => files.reduce((total, item) => total + item.gzipBytes, 0);
  const homeMeasured = result(homeFiles);
  const interviewMeasured = result(interviewFiles);
  return {
    buildId: readFileSync(resolve(next, "BUILD_ID"), "utf8").trim(),
    marketplaceManifestAssociated: { gzipBytes: sum(homeMeasured), chunks: homeMeasured },
    interviewManifestAssociated: { gzipBytes: sum(interviewMeasured), chunks: interviewMeasured },
    sharedGzipBytes: sum(result(homeFiles.filter((file) => interviewSet.has(file)))),
    marketplaceOnlyGzipBytes: sum(result(homeFiles.filter((file) => !interviewSet.has(file)))),
    interviewOnlyGzipBytes: sum(result(interviewFiles.filter((file) => !homeSet.has(file)))),
    echoWrapperSharesHomeActionChunks: homeEcho.every((file) => homeAction.includes(file)),
    note: "Manifest-associated gzip bytes are build diagnostics, not browser-requested transfer or LCP. Source identity requires a separate clean-build receipt. Echo may be absent from the signed-in render even when its wrapper shares the home chunk.",
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--build-dir"
      || !isAbsolute(process.argv[3])) {
      throw new Error("Usage: node check-respondent-entry-bundles.mjs --build-dir <absolute .next>");
    }
    console.log(JSON.stringify(inspectRespondentEntryBundles(resolve(process.argv[3])), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Entry inspection failed.");
    process.exitCode = 1;
  }
}
