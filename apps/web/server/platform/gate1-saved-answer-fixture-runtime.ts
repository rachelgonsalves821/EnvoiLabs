import { createLocalGate1Redactor } from "./gate1-local-redactor-adapter.mjs";
import { runConfiguredGate1AnswerJob } from "../respondent/gate1-worker.mjs";
import { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-runtime";

/** This capability exists only for a disposable loopback fixture. */
export function gate1SavedAnswerFixtureConfig(env: NodeJS.ProcessEnv) {
  if (!gate3ProbeFixtureConfig(env) || !env.ENVOI_GATE1_REDACTION_EXECUTABLE)
    return null;
  // This rehearsal is typed-answer only; even an accidental voice job may not
  // reach a transcription provider through the configured Gate 1 worker.
  if (env.OPENAI_API_KEY?.trim() || env.GROQ_API_KEY?.trim()) return null;
  try {
    const redactor = createLocalGate1Redactor({
      executable: env.ENVOI_GATE1_REDACTION_EXECUTABLE,
      script: env.ENVOI_GATE1_REDACTION_SCRIPT ?? "",
      manifest: env.ENVOI_GATE1_REDACTION_MANIFEST ?? "",
      manifestSha256: env.ENVOI_GATE1_REDACTION_MANIFEST_SHA256 ?? "",
      report: env.ENVOI_GATE1_REDACTION_REPORT ?? "",
      reportSha256: env.ENVOI_GATE1_REDACTION_REPORT_SHA256 ?? "",
      policyDigest: env.ENVOI_GATE1_REDACTION_POLICY_DIGEST ?? "",
      contextModel: env.ENVOI_GATE1_REDACTION_CONTEXT_MODEL ?? "",
      casingModel: env.ENVOI_GATE1_REDACTION_CASING_MODEL ?? "",
      ...(env.ENVOI_GATE1_REDACTION_PYTHONPATH
        ? { pythonPath: env.ENVOI_GATE1_REDACTION_PYTHONPATH } : {}),
    });
    return { redactor };
  } catch { return null; }
}

export async function processGate1SavedAnswerFixture(answerId: string, ports: {
  runJob: (id: string) => Promise<string>;
}) {
  const status = await ports.runJob(answerId);
  if (["published", "alreadyCompleted", "private", "stale", "idle"].includes(status))
    return status;
  return "unavailable" as const;
}

export async function runGate1SavedAnswerFixture(answerId: string) {
  const fixture = gate1SavedAnswerFixtureConfig(process.env);
  if (!fixture) return "unavailable" as const;
  const redactor = fixture.redactor;
  try {
    return await processGate1SavedAnswerFixture(answerId, {
      runJob: (id) => (runConfiguredGate1AnswerJob as unknown as (
        env: NodeJS.ProcessEnv, id: string, redactor: typeof redactor,
      ) => Promise<string>)(process.env, id, redactor),
    });
  } catch { return "unavailable" as const; }
}
