import { timingSafeEqual } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const apiOrigin = "http://127.0.0.1:55721";
export const localFictionalCheckoutOrigin = "http://127.0.0.1:55700";

export type LocalProjectReceipt = {
  projectId: string; apiUrl: string; serviceKey: string;
};
export type LocalProjectInspector = (env: NodeJS.ProcessEnv) =>
  LocalProjectReceipt | null;

function sectionPort(config: string, section: string) {
  let active = "";
  for (const line of config.split(/\r?\n/u)) {
    const heading = /^\s*\[([^\]]+)\]\s*$/u.exec(line);
    if (heading) active = heading[1] ?? "";
    else if (active === section) {
      const port = /^\s*port\s*=\s*(\d+)\s*$/u.exec(line);
      if (port?.[1]) return Number(port[1]);
    }
  }
  return null;
}

export function parseLocalFictionalCheckoutReceipt(config: string,
  status: string, expectedId: string): LocalProjectReceipt | null {
  if (!/^gate5-alt-[a-f0-9]{8}$/u.test(expectedId) ||
    !config.split(/\r?\n/u).some((line) => line ===
      `project_id = "${expectedId}"`) ||
    sectionPort(config, "api") !== 55721 ||
    sectionPort(config, "db") !== 55722) return null;
  const values = new Map<string, string>();
  for (const line of status.split(/\r?\n/u)) {
    const match = /^([A-Z_]+)=(.*)$/u.exec(line);
    if (match?.[1] && match[2] !== undefined)
      values.set(match[1], match[2].replace(/^"|"$/gu, ""));
  }
  const serviceKey = values.get("SERVICE_ROLE_KEY") ?? values.get("SECRET_KEY");
  const apiUrl = values.get("API_URL");
  return apiUrl === apiOrigin && serviceKey
    ? { projectId: expectedId, apiUrl, serviceKey } : null;
}

export const inspectLocalFictionalCheckoutProject: LocalProjectInspector = (env) => {
  const projectDir = env.ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_DIR;
  const projectId = env.ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID;
  const cli = env.ENVOI_GATE5_LOCAL_CHECKOUT_SUPABASE_EXE;
  if (!projectDir || !projectId || !cli ||
    !/^gate5-alt-[a-f0-9]{8}$/u.test(projectId)) return null;
  try {
    const actualDir = realpathSync(projectDir);
    const expectedDir = realpathSync(resolve(process.cwd(), "..", "..",
      ".gate5-alt-auth"));
    if (actualDir !== expectedDir || basename(actualDir) !== ".gate5-alt-auth")
      return null;
    const executable = realpathSync(cli).replaceAll("\\", "/").toLowerCase();
    if (!/\/node_modules\/supabase\/bin\/supabase(?:\.exe)?$/u.test(executable))
      return null;
    const version = execFileSync(cli, ["--version"], {
      encoding: "utf8", timeout: 5_000, windowsHide: true,
    }).trim();
    if (version !== "2.84.2") return null;
    const config = readFileSync(join(actualDir, "supabase", "config.toml"), "utf8");
    const status = execFileSync(cli,
      ["status", "--workdir", actualDir, "--output", "env"],
      { encoding: "utf8", timeout: 5_000, windowsHide: true });
    return parseLocalFictionalCheckoutReceipt(config, status, projectId);
  } catch { return null; }
};

function exactSecret(actual: string, expected: string) {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The local branch is an owned disposable project, never a hosted fallback. */
export function localFictionalCheckoutAllowed(env: NodeJS.ProcessEnv,
  inspect: LocalProjectInspector = inspectLocalFictionalCheckoutProject) {
  if (env.ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT !== "1" ||
    env.ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED !== "true" ||
    env.ENVOI_GATE5_FICTIONAL_WALKTHROUGH !== "true" ||
    env.ENVOI_GATE5_ISOLATION_APPROVED !== "true" ||
    env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true" ||
    env.ENVOI_TEST_LOCAL_SUPABASE !== "1" || env.VERCEL_ENV ||
    env.SUPABASE_PROJECT_REF || env.ENVOI_GATE5_FICTIONAL_PROJECT_REF ||
    env.ENVOI_GATE2_TEST_WEBHOOK_ENABLED === "true" ||
    env.ENVOI_GATE2_TEST_REFUND_ENABLED === "true" ||
    env.STRIPE_SECRET_KEY || env.STRIPE_TEST_SECRET_KEY ||
    env.STRIPE_TEST_WEBHOOK_SECRET || env.TREMENDOUS_API_KEY ||
    env.OPENAI_API_KEY || env.GROQ_API_KEY ||
    env.SUPABASE_URL !== apiOrigin ||
    env.ENVOI_APP_ORIGIN !== localFictionalCheckoutOrigin ||
    !/^gate5-alt-[a-f0-9]{8}$/u.test(env.ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID ?? "") ||
    env.ENVOI_GATE5_MOUNTED_DB_CONTAINER !==
      `supabase_db_${env.ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID}` ||
    !env.SUPABASE_SERVICE_ROLE_KEY) return false;
  const receipt = inspect(env);
  return !!receipt && receipt.projectId === env.ENVOI_GATE5_LOCAL_CHECKOUT_PROJECT_ID &&
    receipt.apiUrl === apiOrigin &&
    exactSecret(receipt.serviceKey, env.SUPABASE_SERVICE_ROLE_KEY);
}
