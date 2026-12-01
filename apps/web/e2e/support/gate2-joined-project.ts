import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type FixtureEnv = NodeJS.ProcessEnv;

function portIn(config: string, section: string): number | null {
  const lines = config.split(/\r?\n/u);
  let current = "";
  for (const line of lines) {
    const heading = /^\s*\[([^\]]+)\]\s*$/u.exec(line);
    if (heading) current = heading[1] ?? "";
    else if (current === section) {
      const match = /^\s*port\s*=\s*(\d+)\s*$/u.exec(line);
      if (match) return Number(match[1]);
    }
  }
  return null;
}

/** Check the generated disposable project receipt before any fixture write. */
export function assertJoinedReviewedProject(
  origin: string, env: FixtureEnv,
  readConfig: () => string = () => readFileSync(resolve(process.cwd(),
    ".gate5-auth", "supabase", "config.toml"), "utf8"),
) {
  if (env.ENVOI_GATE5_JOINED_REPORT_FIXTURE !== "1" ||
      env.ENVOI_TEST_LOCAL_SUPABASE !== "1" || env.VERCEL_ENV ||
      env.OPENAI_API_KEY || env.GROQ_API_KEY || env.STRIPE_SECRET_KEY ||
      env.TREMENDOUS_API_KEY || origin !== "http://127.0.0.1:3100") {
    throw new Error("The joined reviewed fixture requires its disposable local project.");
  }
  const provider = new URL(env.SUPABASE_URL ?? "");
  if (provider.protocol !== "http:" || provider.hostname !== "127.0.0.1" ||
      provider.origin !== env.SUPABASE_URL ||
      !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("The joined reviewed fixture requires an exact loopback provider.");
  }
  const apiPort = Number(provider.port);
  if (apiPort === 54321) return; // Existing fixed-port local Auth mode.
  const container = env.ENVOI_GATE5_MOUNTED_DB_CONTAINER ?? "";
  if (!/^supabase_db_gate5-auth-[a-f0-9]{8}$/u.test(container) ||
      !Number.isInteger(apiPort) || apiPort < 55000 || apiPort > 55990) {
    throw new Error("The alternate joined project has no owned database receipt.");
  }
  const projectId = container.slice("supabase_db_".length);
  let config: string;
  try { config = readConfig(); }
  catch { throw new Error("The alternate joined project receipt is absent."); }
  if (!config.split(/\r?\n/u).some((line) =>
      line === `project_id = "${projectId}"`) ||
      portIn(config, "api") !== apiPort ||
      portIn(config, "db") !== apiPort + 1) {
    throw new Error("The alternate joined project receipt does not match its URL and database.");
  }
}
