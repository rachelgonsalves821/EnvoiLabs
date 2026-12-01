import { execFileSync } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createServerClient } from "@supabase/ssr";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const purposes = ["recording", "retention", "transcription_vendor"];

export function isIt35ProjectId(value) {
  return typeof value === "string" && /^gate5-scope-[a-f0-9]{8}$/u.test(value);
}

export function isIt35ReadableSession(session) {
  return session?.state === "in_progress";
}

function sameSecret(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseIt35Cookie(header) {
  if (typeof header !== "string" || !header.trim() || header.length > 16_384
    || /[\r\n]/u.test(header)) return null;
  const values = new Map();
  try {
    for (const part of header.split(";")) {
      const equal = part.indexOf("=");
      if (equal < 1) return null;
      const name = part.slice(0, equal).trim();
      if (!/^[A-Za-z0-9_.-]+$/u.test(name) || values.has(name)) return null;
      values.set(name, decodeURIComponent(part.slice(equal + 1).trim()));
    }
  } catch { return null; }
  return [...values].map(([name, value]) => ({ name, value }));
}

function latestConsent(rows, purpose, studyId, specific) {
  const relevant = rows.filter((row) => row.purpose === purpose
    && (specific ? row.study_id === studyId : row.study_id === null));
  relevant.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
    || Number(b.recorded_sequence) - Number(a.recorded_sequence));
  return relevant[0]?.granted;
}

/** The proposed answer ID is unused before voice confirmation; the current
 * writable session/question and three voice-processing grants are the binding. */
export function currentIt35Ownership(snapshot, input, now = Date.now()) {
  const { respondent, session, invite, question, current, answers,
    answerIdRows, consents } = snapshot ?? {};
  if (![input?.authUserId, input?.respondentId, input?.sessionId,
    input?.answerId, input?.guideQuestionId].every((value) =>
      typeof value === "string" && uuid.test(value))) return false;
  if (respondent?.id !== input.respondentId ||
      respondent.auth_user_id !== input.authUserId ||
      respondent.status !== "active" || !respondent.age_attested_at ||
      session?.id !== input.sessionId || session.state !== "in_progress" ||
      invite?.id !== session.invite_id ||
      invite.state !== "accepted" ||
      !Number.isFinite(Date.parse(invite.expires_at)) ||
      Date.parse(invite.expires_at) <= now ||
      invite.study_id !== session.study_id ||
      question?.id !== input.guideQuestionId ||
      question.study_id !== session.study_id || question.position !== 1 ||
      current?.sessionId !== session.id ||
      current.nextQuestion?.id !== question.id ||
      !Array.isArray(answers) || answers.length !== 0 ||
      !Array.isArray(answerIdRows) || answerIdRows.length !== 0 ||
      !Array.isArray(consents)) return false;
  return purposes.every((purpose) => {
    const general = latestConsent(consents, purpose, session.study_id, false);
    const specific = latestConsent(consents, purpose, session.study_id, true);
    return general !== false && (specific ?? general) === true;
  });
}

function inspectIt35Project(env, repoRoot) {
  if (env.ENVOI_IT35_LOCAL !== "1" ||
      env.ENVOI_IT35_ORIGIN !== "http://127.0.0.1:3100" ||
      env.ENVOI_IT35_STORAGE_ORIGIN !== "http://127.0.0.1:54321" ||
      env.SUPABASE_URL !== "http://127.0.0.1:54321" ||
      env.VERCEL_ENV || env.OPENAI_API_KEY || env.GROQ_API_KEY ||
      env.STRIPE_SECRET_KEY || env.TREMENDOUS_API_KEY ||
      env.TREMENDOUS_TEST_API_KEY || !env.SUPABASE_PUBLISHABLE_KEY ||
      !env.SUPABASE_SERVICE_ROLE_KEY ||
      !isIt35ProjectId(env.ENVOI_IT35_PROJECT_ID)) return false;
  try {
    const project = realpathSync(env.ENVOI_IT35_PROJECT_DIR);
    const expected = realpathSync(join(repoRoot, ".gate5-auth"));
    const cli = realpathSync(env.ENVOI_IT35_SUPABASE_EXE);
    if (project !== expected || basename(project) !== ".gate5-auth" ||
        !cli.toLowerCase().endsWith("\\node_modules\\supabase\\bin\\supabase.exe"))
      return false;
    const config = readFileSync(join(project, "supabase", "config.toml"), "utf8");
    if (!config.split(/\r?\n/u).includes(`project_id = "${env.ENVOI_IT35_PROJECT_ID}"`))
      return false;
    if (execFileSync(cli, ["--version"], { encoding: "utf8", timeout: 5_000,
      windowsHide: true }).trim() !== "2.84.2") return false;
    const status = execFileSync(cli, ["status", "--workdir", project,
      "--output", "env"], { encoding: "utf8", timeout: 5_000,
      windowsHide: true });
    const values = new Map();
    for (const line of status.split(/\r?\n/u)) {
      const match = line.match(/^([A-Z_]+)=(.*)$/u);
      if (match) values.set(match[1], match[2].replace(/^"|"$/gu, ""));
    }
    return values.get("API_URL") === env.SUPABASE_URL &&
      sameSecret(values.get("SERVICE_ROLE_KEY") ?? values.get("SECRET_KEY"),
        env.SUPABASE_SERVICE_ROLE_KEY) &&
      sameSecret(values.get("PUBLISHABLE_KEY") ?? values.get("ANON_KEY"),
        env.SUPABASE_PUBLISHABLE_KEY);
  } catch { return false; }
}

async function one(query) {
  const { data, error } = await query.maybeSingle();
  return error ? null : data;
}

/** Only a fresh loopback project can construct the trusted clients. */
export function createIt35LocalAuthority(env = process.env) {
  const repoRoot = resolve(import.meta.dirname, "../../../..");
  if (!inspectIt35Project(env, repoRoot)) return null;
  const sessions = new Map();
  return {
    async resolveCookie(cookie) {
      const cookies = parseIt35Cookie(cookie);
      if (!cookies) return null;
      try {
        let refreshed = false;
        const client = createServerClient(env.SUPABASE_URL,
          env.SUPABASE_PUBLISHABLE_KEY, { cookies: {
            getAll: () => cookies,
            setAll: () => {
              refreshed = true;
              throw new Error("IT-3.5 cookie refresh refused");
            },
          } });
        const { data, error } = await client.auth.getUser();
        const authUserId = data?.user?.id;
        if (refreshed || error || !uuid.test(authUserId ?? "")) return null;
        const respondent = await one(client.from("respondents")
          .select("id,status,auth_user_id,age_attested_at")
          .eq("auth_user_id", authUserId));
        if (respondent?.status !== "active" || !respondent.age_attested_at)
          return null;
        sessions.set(authUserId, client);
        return { authUserId, respondentId: respondent.id };
      } catch { return null; }
    },
    async ownsCurrentAnswer(input) {
      if (!input || ![input.authUserId, input.respondentId,
        input.sessionId, input.answerId, input.guideQuestionId].every((value) =>
          typeof value === "string" && uuid.test(value))) return false;
      try {
        const client = sessions.get(input.authUserId);
        if (!client) return false;
        const identity = await client.auth.getUser();
        if (identity.error || identity.data?.user?.id !== input.authUserId)
          return false;
        const respondent = await one(client.from("respondents")
          .select("id,status,auth_user_id,age_attested_at")
          .eq("id", input.respondentId).eq("auth_user_id", input.authUserId));
        const session = await one(client.from("sessions")
          .select("id,invite_id,study_id,state").eq("id", input.sessionId));
        // start_gate1_session can advance a started session, so refuse first.
        if (!isIt35ReadableSession(session)) return false;
        const invite = session && await one(client.from("invites")
          .select("id,study_id,state,expires_at")
          .eq("id", session.invite_id));
        const question = session && await one(client.from("guide_questions")
          .select("id,study_id,position").eq("id", input.guideQuestionId));
        const existing = await client.from("answers").select("id")
          .eq("session_id", input.sessionId).limit(1);
        const proposed = await client.from("answers").select("id")
          .eq("id", input.answerId).limit(1);
        const grants = await client.from("consents")
          .select("purpose,study_id,granted,created_at,recorded_sequence")
          .eq("respondent_id", input.respondentId).in("purpose", purposes);
        if (existing.error || proposed.error || grants.error) return false;
        const current = invite && await client.rpc("start_gate1_session", {
          supplied_invite_id: invite.id,
        });
        if (!current || current.error) return false;
        return currentIt35Ownership({ respondent, session, invite,
          question, answers: existing.data, answerIdRows: proposed.data,
          consents: grants.data, current: current.data }, input);
      } catch { return false; }
    },
  };
}
