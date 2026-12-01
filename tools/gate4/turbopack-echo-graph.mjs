import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

function chunkPath(path) {
  const normalized = path.replace(/^\/_next\//, "");
  if (!/^static\/chunks\/[A-Za-z0-9._-]+\.js$/.test(normalized)) {
    throw new Error(`Unexpected Turbopack chunk path: ${path}`);
  }
  return normalized;
}

// Evaluate only the top-level module registration in a VM with no browser, process,
// filesystem, or network globals. Module factories are inspected, never invoked.
function registeredModules(next, file) {
  const source = readFileSync(resolve(next, chunkPath(file)), "utf8");
  // Next's Turbopack runtime is initial JS, but is not a module-registration chunk.
  if (!source.startsWith("(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(")) return new Map();
  const registrations = [];
  runInNewContext(source,
    { globalThis: { TURBOPACK: registrations } }, { timeout: 1000 });
  if (registrations.length !== 1 || !Array.isArray(registrations[0]) ||
    registrations[0].length < 3) {
    throw new Error(`Unknown Turbopack module registration: ${file}`);
  }
  const modules = new Map();
  for (let index = 1; index < registrations[0].length;) {
    const ids = [];
    while (Number.isSafeInteger(registrations[0][index])) ids.push(registrations[0][index++]);
    const factory = registrations[0][index++];
    if (!ids.length || typeof factory !== "function" || ids.some((id) => modules.has(id))) {
      throw new Error(`Invalid Turbopack module registration: ${file}`);
    }
    for (const id of ids) modules.set(id, factory.toString());
  }
  return modules;
}

function oneClientModule(references, suffix) {
  const entries = Object.entries(references.clientModules ?? {})
    .filter(([key]) => key.replaceAll("\\", "/").endsWith(suffix));
  if (entries.length !== 1 || !Number.isSafeInteger(entries[0][1]?.id)) {
    throw new Error(`Expected one Turbopack client module: ${suffix}`);
  }
  return { key: entries[0][0], id: entries[0][1].id };
}

function oneFactory(next, files, id) {
  const found = files.flatMap((file) => {
    const factory = registeredModules(next, file).get(id);
    return factory ? [{ file, factory }] : [];
  });
  if (found.length !== 1) throw new Error(`Expected one Turbopack factory for module ${id}; found ${found.length}.`);
  return found[0];
}

function oneAsyncLoader(factory, name) {
  const ids = [...factory.matchAll(/\.A\((\d+)\)/g)].map((match) => Number(match[1]));
  if (ids.length !== 1 || !Number.isSafeInteger(ids[0])) {
    throw new Error(`${name} does not have one provable async loader.`);
  }
  return ids[0];
}

function loaderTarget(factory, name) {
  if (!/\.v\(/.test(factory)) throw new Error(`${name} is not a Turbopack async loader.`);
  const paths = [...factory.matchAll(/Promise\.all\((\[[^\]]+\])\.map\(/g)];
  const targets = [...factory.matchAll(/\.then\(\(\)=>\w+\((\d+)\)\)/g)];
  if (paths.length !== 1 || targets.length !== 1) {
    throw new Error(`${name} has an unknown Turbopack loader graph.`);
  }
  const files = JSON.parse(paths[0][1]);
  const targetId = Number(targets[0][1]);
  if (!Array.isArray(files) || files.length !== 1 || !Number.isSafeInteger(targetId)) {
    throw new Error(`${name} does not load one provable chunk and module.`);
  }
  return { file: chunkPath(files[0]), targetId };
}

export function inspectTurbopackEcho(next, routeManifest, references, route) {
  if (routeManifest.chunkLoadingGlobal !== "TURBOPACK" ||
    !Array.isArray(routeManifest.rootMainFiles) || !routeManifest.rootMainFiles.length ||
    !references.entryJSFiles || typeof references.entryJSFiles !== "object" ||
    !Object.keys(references.entryJSFiles).some((key) => key.endsWith(route))) {
    throw new Error("Interview Turbopack manifests are incomplete.");
  }
  const initialPaths = [...new Set([
    ...routeManifest.rootMainFiles,
    ...Object.values(references.entryJSFiles).flatMap((files) => {
      if (!Array.isArray(files)) throw new Error("Interview entry JavaScript is incomplete.");
      return files;
    }),
  ].map(chunkPath))];
  const view = oneClientModule(references, "/apps/web/app/(respondent)/r/interviews/[inviteId]/view.tsx");
  const echo = oneClientModule(references, "/packages/ui/src/echo.tsx");
  const viewFactory = oneFactory(next, initialPaths, view.id).factory;
  const echoFactory = oneFactory(next, initialPaths, echo.id).factory;
  if (!echoFactory.includes("createEchoRenderer")) {
    throw new Error("Echo wrapper does not identify the renderer import.");
  }
  const voiceLoader = oneAsyncLoader(viewFactory, "Interview view");
  const echoLoader = oneAsyncLoader(echoFactory, "Echo wrapper");
  const voiceGraph = loaderTarget(oneFactory(next, initialPaths, voiceLoader).factory, "VoiceAnswer");
  const echoGraph = loaderTarget(oneFactory(next, initialPaths, echoLoader).factory, "Echo WebGL");
  if (initialPaths.includes(voiceGraph.file) || initialPaths.includes(echoGraph.file) ||
    voiceGraph.file === echoGraph.file ||
    !registeredModules(next, voiceGraph.file).has(voiceGraph.targetId)) {
    throw new Error("Lazy VoiceAnswer or Echo shares initial JavaScript.");
  }
  const echoModules = registeredModules(next, echoGraph.file);
  const renderer = echoModules.get(echoGraph.targetId);
  if (echoModules.size !== 1 || !renderer ||
    !renderer.includes("createEchoRenderer") || !renderer.includes("createShader") ||
    !renderer.includes("compileShader")) {
    throw new Error("Echo chunk is shared or lacks the WebGL renderer.");
  }
  const echoImplementationInInitial = initialPaths.some((file) => {
    const body = readFileSync(resolve(next, file), "utf8");
    return body.includes("createShader") && body.includes("compileShader");
  });
  if (echoImplementationInInitial) throw new Error("WebGL shader implementation is initial JavaScript.");
  return { initialPaths, voicePath: voiceGraph.file, echoPath: echoGraph.file,
    viewModuleKey: view.key, echoModuleKey: echo.key,
    voiceModuleId: voiceGraph.targetId, echoModuleId: echoGraph.targetId,
    echoImplementationInInitial };
}
