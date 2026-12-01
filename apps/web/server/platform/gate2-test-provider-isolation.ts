const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

function exactUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash
      || url.pathname !== "/" || url.origin !== value.replace(/\/$/, ""))
      return null;
    return url;
  } catch { return null; }
}

function projectRef(value: string | undefined) {
  const url = exactUrl(value);
  if (!url || url.protocol !== "https:" || url.port) return null;
  return /^([a-z0-9-]{8,})\.supabase\.co$/.exec(url.hostname)?.[1] ?? null;
}

/** A TEST provider hint may reach service-role reconciliation only here. */
export function gate2TestProviderIsolated(
  env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL_ENV === "production") return false;
  if (env.VERCEL_ENV === "preview") {
    const actual = projectRef(env.SUPABASE_URL);
    const preview = env.ENVOI_GATE2_TEST_PREVIEW_PROJECT_REF;
    const production = env.ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF;
    return env.ENVOI_GATE2_TEST_ISOLATION_APPROVED === "true"
      && actual !== null && preview === actual
      && typeof production === "string" && /^[a-z0-9-]{8,}$/.test(production)
      && preview !== production;
  }
  if (env.VERCEL_ENV !== undefined || env.ENVOI_TEST_LOCAL_SUPABASE !== "1")
    return false;
  const database = exactUrl(env.SUPABASE_URL);
  const app = exactUrl(env.ENVOI_APP_ORIGIN);
  return database?.protocol === "http:" && localHosts.has(database.hostname)
    && !!database.port && app?.protocol === "http:"
    && localHosts.has(app.hostname) && !!app.port;
}
