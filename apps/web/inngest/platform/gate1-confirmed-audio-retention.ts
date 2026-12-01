import { cron, NonRetriableError, type Inngest } from "inngest";
import { runGate1ConfirmedAudioCleanup } from "../../server/platform/gate1-confirmed-audio-cleanup";

type ConfirmedCleanup = Parameters<typeof runGate1ConfirmedAudioCleanup>[0];
type RetentionEnv = Readonly<Record<string, string | undefined>>;

export function gate1ConfirmedAudioRetentionEnabled(env: RetentionEnv): boolean {
  if (env.ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_ENABLED !== "1") return false;
  if (env.VERCEL_ENV === "preview" && !env.INNGEST_DEV) {
    const project = env.ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_PREVIEW_PROJECT_REF;
    return Boolean(project && /^[a-z0-9]{20}$/.test(project) &&
      env.SUPABASE_URL === `https://${project}.supabase.co`);
  }
  return !env.VERCEL_ENV && env.NODE_ENV === "development" && env.INNGEST_DEV === "1";
}

export function gate1ConfirmedAudioRetentionFunction(
  client: Inngest,
  env: RetentionEnv,
  cleanup: () => ConfirmedCleanup,
) {
  if (!gate1ConfirmedAudioRetentionEnabled(env)) return null;

  return client.createFunction({
    id: "gate1-remove-retired-confirmed-audio",
    triggers: [cron("*/5 * * * *")],
    concurrency: { limit: 1 },
    retries: 2,
  }, async ({ event, step }) => {
    if (event.name !== "inngest/scheduled.timer") {
      throw new NonRetriableError("Gate 1 confirmed audio cleanup requires the scheduled trigger.");
    }
    return step.run("remove-retired-confirmed-audio", () => runGate1ConfirmedAudioCleanup(cleanup()));
  });
}
