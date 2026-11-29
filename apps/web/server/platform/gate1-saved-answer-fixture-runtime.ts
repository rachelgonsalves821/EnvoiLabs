import { Inngest } from "inngest";
import { createLocalGate1Redactor } from "./gate1-local-redactor-adapter.mjs";
import { runConfiguredGate1AnswerJob } from "../respondent/gate1-worker.mjs";
import { trustedClient } from "../auth/supabase";
import { createGate3QualifiedAnswerAuthority } from "./gate3-qualified-answer-authority";
import { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-runtime";
import { qualifiedAnswerEvent } from "./gate3-probe-wake";

/** This capability exists only for a disposable loopback fixture. */
export function gate1SavedAnswerFixtureConfig(env: NodeJS.ProcessEnv) {
  if (!gate3ProbeFixtureConfig(env) || !env.ENVOI_GATE1_REDACTION_EXECUTABLE)
    return null;
  try {
    const redactor = createLocalGate1Redactor({
      executable: env.ENVOI_GATE1_REDACTION_EXECUTABLE,
      script: env.ENVOI_GATE1_REDACTION_SCRIPT,
      manifest: env.ENVOI_GATE1_REDACTION_MANIFEST,
      manifestSha256: env.ENVOI_GATE1_REDACTION_MANIFEST_SHA256,
      report: env.ENVOI_GATE1_REDACTION_REPORT,
      reportSha256: env.ENVOI_GATE1_REDACTION_REPORT_SHA256,
      policyDigest: env.ENVOI_GATE1_REDACTION_POLICY_DIGEST,
      contextModel: env.ENVOI_GATE1_REDACTION_CONTEXT_MODEL,
      casingModel: env.ENVOI_GATE1_REDACTION_CASING_MODEL,
      pythonPath: env.ENVOI_GATE1_REDACTION_PYTHONPATH,
    });
    return { redactor };
  } catch { return null; }
}

export async function processGate1SavedAnswerFixture(answerId: string, ports: {
  runJob: (id: string) => Promise<string>;
  checkCurrent: (id: string, signal: AbortSignal) => Promise<boolean>;
  sendQualified: (event: { id: string; name: string; data: { answerId: string } }) => Promise<unknown>;
}) {
  const status = await ports.runJob(answerId);
  if (status === "published" || status === "alreadyCompleted") {
    if (await ports.checkCurrent(answerId, new AbortController().signal)) {
      await ports.sendQualified({ id: `gate1-answer-qualified:${answerId}`,
        name: qualifiedAnswerEvent, data: { answerId } });
      return "sent" as const;
    }
    return "ineligible" as const;
  }
  if (status === "private" || status === "stale" || status === "idle")
    return "ineligible" as const;
  return "unavailable" as const;
}

export async function runGate1SavedAnswerFixture(answerId: string) {
  const fixture = gate1SavedAnswerFixtureConfig(process.env);
  if (!fixture) return "unavailable" as const;
  const service = trustedClient();
  if (!service) return "unavailable" as const;
  const client = new Inngest({ id: "envoi-labs", isDev: true });
  try {
    return await processGate1SavedAnswerFixture(answerId, {
      runJob: (id) => (runConfiguredGate1AnswerJob as unknown as (
        env: NodeJS.ProcessEnv, id: string, redactor: typeof fixture.redactor,
      ) => Promise<string>)(process.env, id, fixture.redactor),
      checkCurrent: createGate3QualifiedAnswerAuthority(service.rpc.bind(service)),
      sendQualified: (event) => client.send(event),
    });
  } catch { return "unavailable" as const; }
}
