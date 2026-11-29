import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const respondentId = "90500000-0000-4000-8000-000000000060";
const seededUserId = "90300000-0000-4000-8000-000000000060";
const email = "gate3-causal-respondent60@example.test";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function loopback(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.username || url.password
    || url.search || url.hash || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    throw new Error("Causal Auth setup requires loopback HTTP only.");
  return url;
}

function configuration(env) {
  if (env.ENVOI_GATE3_CAUSAL_AUTH_SETUP !== "1"
    || env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
    || env.ENVOI_GATE3_PROBE_FIXTURE_REPLAY !== "1"
    || env.VERCEL_ENV || !env.SUPABASE_SERVICE_ROLE_KEY?.trim())
    throw new Error("Causal Auth setup is disabled.");
  const database = loopback(env.SUPABASE_URL ?? "");
  loopback(env.ENVOI_APP_ORIGIN ?? "");
  return { database, key: env.SUPABASE_SERVICE_ROLE_KEY };
}

async function json(response, label) {
  if (!response.ok) throw new Error(`${label} failed in the disposable project.`);
  try { return await response.json(); }
  catch { throw new Error(`${label} returned invalid JSON.`); }
}

/** Run after the one-shot SQL seed, before starting the fictional browser case. */
export async function bindFictionalCausalRespondent(env, fetchImpl = fetch) {
  const { database, key } = configuration(env);
  const headers = { apikey: key, Authorization: `Bearer ${key}`,
    Accept: "application/json" };
  const respondentUrl = new URL("/rest/v1/respondents", database);
  respondentUrl.searchParams.set("id", `eq.${respondentId}`);
  respondentUrl.searchParams.set("select", "id,auth_user_id");
  const existing = await json(await fetchImpl(respondentUrl, { headers }),
    "Fictional respondent read");
  if (!Array.isArray(existing) || existing.length !== 1
    || existing[0]?.id !== respondentId
    || existing[0]?.auth_user_id !== seededUserId)
    throw new Error("Reset the disposable database before causal Auth setup.");

  // Let GoTrue create a complete Auth user and email identity. SQL inserts into
  // auth.identities alone did not make the base-seeded account sign-in capable.
  const account = await json(await fetchImpl(new URL("/auth/v1/admin/users", database), {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true }),
  }), "Fictional Auth registration");
  const newUserId = account?.id ?? account?.user?.id;
  if (typeof newUserId !== "string" || !uuid.test(newUserId)
    || newUserId === seededUserId)
    throw new Error("Fictional Auth registration returned an invalid user.");

  respondentUrl.searchParams.set("auth_user_id", `eq.${seededUserId}`);
  const rebound = await json(await fetchImpl(respondentUrl, {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json",
      Prefer: "return=representation" },
    body: JSON.stringify({ auth_user_id: newUserId }),
  }), "Fictional respondent binding");
  if (!Array.isArray(rebound) || rebound.length !== 1
    || rebound[0]?.id !== respondentId
    || rebound[0]?.auth_user_id !== newUserId)
    throw new Error("Fictional respondent binding was not confirmed; reset the disposable database.");
  return { respondentId, authUserId: newUserId, email };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await bindFictionalCausalRespondent(process.env);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Causal Auth setup failed."}\n`);
    process.exitCode = 1;
  }
}
