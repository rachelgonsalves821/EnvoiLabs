import { Inngest } from "inngest";
import type { ProbeRpc } from "@envoi-labs/services/probe-turn";
import { createLocalGate1Redactor } from "./gate1-local-redactor-adapter.mjs";
import { runConfiguredGate1AnswerJob } from "../respondent/gate1-worker.mjs";
import { createGate1QualifiedAnswerWake } from
  "../respondent/gate1-qualified-answer-wake.mjs";
import { createSavedGate1AnswerDispatcher } from
  "../respondent/gate1-saved-answer-dispatch";
import { trustedClient } from "../auth/supabase";
import { createGate3QualifiedAnswerAuthority } from
  "./gate3-qualified-answer-authority";
import { createGate1ProbeProcessingDeadlineReader } from
  "./gate1-probe-processing-deadline";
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

export function createGate1FixtureQualifiedWake(call: ProbeRpc,
  send: NonNullable<Parameters<typeof createGate1QualifiedAnswerWake>[0]["send"]>) {
  return createGate1QualifiedAnswerWake({ enabled: true,
    checkCurrent: createGate3QualifiedAnswerAuthority(call), send });
}

export async function runGate1SavedAnswerFixture(answerId: string) {
  const fixture = gate1SavedAnswerFixtureConfig(process.env);
  if (!fixture) return "unavailable" as const;
  const redactor = fixture.redactor;
  const service = trustedClient();
  if (!service) return "unavailable" as const;
  const call = service.rpc.bind(service) as unknown as ProbeRpc;
  const client = new Inngest({ id: "envoi-labs", isDev: true });
  const wake = createGate1FixtureQualifiedWake(
    call,
    async (event, signal) => {
      if (signal.aborted) throw new Error("fictional qualified wake cancelled");
      await client.send(event);
    });
  if (!wake) return "unavailable" as const;
  try {
    const dispatch = createSavedGate1AnswerDispatcher({ enabled: true,
      readCurrentDeadline: createGate1ProbeProcessingDeadlineReader(call),
      run: (id, deadline) => runConfiguredGate1AnswerJob(
        process.env, id, redactor, wake, deadline),
    });
    return await dispatch({ answerId });
  } catch { return "unavailable" as const; }
}
