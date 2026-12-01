import { runPendingQualifiedScreeningWakes } from
  "@envoi-labs/services/screening-wake";
import { trustedClient } from "../auth/supabase";

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
const fictionalCriterion = "Worked as a hospital nurse in the past 12 months";
const fictionalAnswers = new Set([
  "I worked as a hospital nurse three months ago.",
]);

/** This worker has no external model adapter or hosted registration path. */
export function gate2ScreeningFixtureConfig(env: NodeJS.ProcessEnv) {
  if (env.ENVOI_GATE2_SCREENING_FIXTURE_WORKER !== "1" ||
      env.ENVOI_TEST_LOCAL_SUPABASE !== "1" || env.INNGEST_DEV !== "1" ||
      !["development", "production"].includes(env.NODE_ENV ?? "") ||
      env.VERCEL_ENV || !env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      env.OPENAI_API_KEY?.trim() || env.GROQ_API_KEY?.trim()) return null;
  try {
    const database = new URL(env.SUPABASE_URL ?? "");
    const app = new URL(env.ENVOI_APP_ORIGIN ?? "");
    const queue = env.INNGEST_BASE_URL ? new URL(env.INNGEST_BASE_URL) : null;
    if ([database, app, queue].some((url) => url &&
      (url.protocol !== "http:" || !loopback.has(url.hostname)))) return null;
  } catch { return null; }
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
