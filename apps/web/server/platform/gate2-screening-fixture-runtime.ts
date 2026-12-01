import { runPendingQualifiedScreeningWakes } from
  "@envoi-labs/services/screening-wake";
import { timingSafeEqual } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { trustedClient } from "../auth/supabase";

const reviewedOrigins = {
  database: "http://127.0.0.1:54321",
  app: "http://127.0.0.1:3100",
  queue: "http://127.0.0.1:8288",
} as const;
const fictionalCriterion = "Worked as a hospital nurse in the past 12 months";
const fictionalAnswers = new Set([
  "I worked as a hospital nurse three months ago.",
]);

function serviceCredential(value: string | undefined) {
  if (!value || value !== value.trim()) return false;
  if (/^sb_secret_[A-Za-z0-9_-]{16,}$/.test(value)) return true;
  const parts = value.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)))
    return false;
  const claimsPart = parts[1];
  if (!claimsPart) return false;
  try {
    const claims = JSON.parse(Buffer.from(claimsPart, "base64url").toString("utf8")) as
      Record<string, unknown>;
    return claims.role === "service_role" &&
      typeof claims.exp === "number" && claims.exp * 1000 > Date.now();
  } catch { return false; }
}

function exactOrigin(value: string | undefined, expected: string) {
  if (!value || value !== expected) return false;
  try {
    const parsed = new URL(value);
    return parsed.origin === expected && parsed.pathname === "/" &&
      !parsed.search && !parsed.hash;
  } catch { return false; }
}

type ProjectReceipt = { projectId: string; apiUrl: string; serviceKey: string };
type ProjectInspector = (env: NodeJS.ProcessEnv) => ProjectReceipt | null;

export function parseGate2ScreeningProjectReceipt(config: string,
  status: string, expectedId: string): ProjectReceipt | null {
  const projectLine = config.match(/^project_id = "([^"]+)"\r?$/mu);
  if (projectLine?.[1] !== expectedId ||
      !/^gate5-scope-[a-f0-9]{8}$/u.test(expectedId)) return null;
  const values = new Map<string, string>();
  for (const line of status.split(/\r?\n/u)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/u);
    if (match?.[1] && match[2] !== undefined)
      values.set(match[1], match[2].replace(/^"|"$/gu, ""));
  }
  const serviceKey = values.get("SERVICE_ROLE_KEY") ?? values.get("SECRET_KEY");
  const apiUrl = values.get("API_URL");
  return serviceKey && apiUrl ? { projectId: expectedId, apiUrl, serviceKey } : null;
}

function inspectLocalProject(env: NodeJS.ProcessEnv): ProjectReceipt | null {
  const projectDir = env.ENVOI_GATE2_SCREENING_PROJECT_DIR;
  const cli = env.ENVOI_GATE2_SCREENING_SUPABASE_EXE;
  const expectedId = env.ENVOI_GATE2_SCREENING_PROJECT_ID;
  if (!projectDir || !cli || !expectedId ||
      !/^gate5-scope-[a-f0-9]{8}$/u.test(expectedId)) return null;
  try {
    const resolved = realpathSync(projectDir);
    const appProject = realpathSync(resolve(process.cwd(), "..", "..", ".gate5-auth"));
    if (resolved !== appProject || basename(resolved) !== ".gate5-auth" ||
        !cli.toLowerCase().endsWith("\\node_modules\\supabase\\bin\\supabase.exe"))
      return null;
    const config = readFileSync(join(resolved, "supabase", "config.toml"), "utf8");
    const version = execFileSync(cli, ["--version"], {
      encoding: "utf8", timeout: 5_000, windowsHide: true,
    }).trim();
    if (version !== "2.84.2") return null;
    const output = execFileSync(cli,
      ["status", "--workdir", resolved, "--output", "env"],
      { encoding: "utf8", timeout: 5_000, windowsHide: true });
    return parseGate2ScreeningProjectReceipt(config, output, expectedId);
  } catch { return null; }
}

function exactSecret(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** This worker has no external model adapter or hosted registration path. */
export function gate2ScreeningFixtureConfig(env: NodeJS.ProcessEnv,
  inspect: ProjectInspector = inspectLocalProject) {
  if (env.ENVOI_GATE2_SCREENING_FIXTURE_WORKER !== "1" ||
      env.ENVOI_TEST_LOCAL_SUPABASE !== "1" || env.INNGEST_DEV !== "1" ||
      !["development", "production"].includes(env.NODE_ENV ?? "") ||
      env.VERCEL_ENV || !serviceCredential(env.SUPABASE_SERVICE_ROLE_KEY) ||
      env.OPENAI_API_KEY?.trim() || env.GROQ_API_KEY?.trim()) return null;
  if (!exactOrigin(env.SUPABASE_URL, reviewedOrigins.database) ||
      !exactOrigin(env.ENVOI_APP_ORIGIN, reviewedOrigins.app) ||
      !exactOrigin(env.INNGEST_BASE_URL, reviewedOrigins.queue)) return null;
  const project = inspect(env);
  if (!project || project.projectId !== env.ENVOI_GATE2_SCREENING_PROJECT_ID ||
      project.apiUrl !== reviewedOrigins.database ||
      !exactSecret(project.serviceKey, env.SUPABASE_SERVICE_ROLE_KEY!)) return null;
  return { client: { isDev: true } } as const;
}

const fictionalModel = {
  async interpret(source: { criterionText: string; answerText: string }) {
    if (source.criterionText !== fictionalCriterion ||
        !fictionalAnswers.has(source.answerText))
      return { result: "unclear" as const, span: null };
    return { result: "supported" as const,
      span: { startChar: 0, endChar: Array.from(source.answerText).length } };
  },
  async evidenceSupports(source: { criterionText: string; answerText: string;
    result: string; span: { startChar: number; endChar: number } }) {
    return source.criterionText === fictionalCriterion &&
      fictionalAnswers.has(source.answerText) && source.result === "supported" &&
      source.span.startChar === 0 &&
      source.span.endChar === Array.from(source.answerText).length;
  },
};

/** Returns counts only; neither source text nor answer IDs enter queue logs. */
export async function runGate2ScreeningFixtureSweep(
  inspect: ProjectInspector = inspectLocalProject) {
  if (!gate2ScreeningFixtureConfig(process.env, inspect)) return "disabled" as const;
  const client = trustedClient();
  if (!client) return "unavailable" as const;
  const result = await runPendingQualifiedScreeningWakes(client,
    fictionalModel, { enabled: true, limit: 10 });
  if (result.status !== "processed") return result.status;
  if (result.results.some(({ status }) => status === "unavailable"))
    return "unavailable" as const;
  return { processed: result.results.length,
    decided: result.results.filter(({ status }) => status === "decided").length,
    stale: result.results.filter(({ status }) => status === "stale").length,
    retry: result.results.filter(({ status }) => status === "retry").length,
    exhausted: result.results.filter(({ status }) => status === "exhausted").length };
}
