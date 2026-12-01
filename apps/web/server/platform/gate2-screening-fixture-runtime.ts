import { runPendingQualifiedScreeningWakes } from
  "@envoi-labs/services/screening-wake";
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

/** This worker has no external model adapter or hosted registration path. */
export function gate2ScreeningFixtureConfig(env: NodeJS.ProcessEnv) {
  if (env.ENVOI_GATE2_SCREENING_FIXTURE_WORKER !== "1" ||
      env.ENVOI_TEST_LOCAL_SUPABASE !== "1" || env.INNGEST_DEV !== "1" ||
      !["development", "production"].includes(env.NODE_ENV ?? "") ||
      env.VERCEL_ENV || !serviceCredential(env.SUPABASE_SERVICE_ROLE_KEY) ||
      env.OPENAI_API_KEY?.trim() || env.GROQ_API_KEY?.trim()) return null;
  if (!exactOrigin(env.SUPABASE_URL, reviewedOrigins.database) ||
      !exactOrigin(env.ENVOI_APP_ORIGIN, reviewedOrigins.app) ||
      !exactOrigin(env.INNGEST_BASE_URL, reviewedOrigins.queue)) return null;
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
export async function runGate2ScreeningFixtureSweep() {
  if (!gate2ScreeningFixtureConfig(process.env)) return "disabled" as const;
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
