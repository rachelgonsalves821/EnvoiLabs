/** A fictional queue/model may run only against a disposable loopback stack. */
export function gate3ProbeFixtureConfig(env: NodeJS.ProcessEnv) {
  if (env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME
    && !["probe", "no_probe", "error", "timeout"].includes(
      env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME)) return null;
  if (env.ENVOI_GATE3_PROBE_DISPATCH_ENABLED !== "true"
    || env.ENVOI_GATE3_PROBE_FIXTURE_REPLAY !== "1"
    || env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
    || !["development", "production"].includes(env.NODE_ENV ?? "") || env.VERCEL_ENV
    || env.INNGEST_DEV !== "1" || !env.SUPABASE_SERVICE_ROLE_KEY?.trim())
    return null;
  try {
    const url = new URL(env.SUPABASE_URL ?? "");
    const app = new URL(env.ENVOI_APP_ORIGIN ?? "");
    const queue = env.INNGEST_BASE_URL ? new URL(env.INNGEST_BASE_URL) : null;
    if (url.protocol !== "http:"
      || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      || app.protocol !== "http:"
      || !["127.0.0.1", "localhost", "[::1]"].includes(app.hostname)
      || (queue && (queue.protocol !== "http:"
        || !["127.0.0.1", "localhost", "[::1]"].includes(queue.hostname)))) return null;
  } catch { return null; }
  return { client: { isDev: true } } as const;
}
