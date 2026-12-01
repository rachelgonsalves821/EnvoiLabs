import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST as record } from "../../app/api/respondent/answers/record/route";
import { POST as reserve, PUT as write } from "../../app/api/respondent/answers/upload/route";

const { ENVOI_STORAGE_TEST_URL: url, ENVOI_STORAGE_TEST_DB: database,
  ENVOI_STORAGE_TEST_PUBLIC: publicKey, ENVOI_STORAGE_TEST_SERVICE: serviceKey,
  ENVOI_STORAGE_TEST_SIGNING_KEY: signingKey } = process.env;
const sessionId = "99700000-0000-4000-8000-000000000001";
const guideQuestionId = "99500000-0000-4000-8000-000000000001";
const ownerId = "90500000-0000-4000-8000-000000000001";
const secondQuestion = "99500000-0000-4000-8000-000000000002";
const origin = "http://127.0.0.1:55546";
const uploadPath = origin + "/api/respondent/answers/upload";
const mime = "audio/webm";
const body = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0, 0);

function issuerJwt(key: string) {
  const json = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const token = json({ alg: "HS256", typ: "JWT" }) + "." + json({
    role: "gate1_audio_write_issuer", exp: Math.floor(Date.now() / 1000) + 300,
  });
  return token + "." + createHmac("sha256", key).update(token).digest("base64url");
}

afterEach(() => vi.unstubAllEnvs());

it.runIf(!!signingKey)("recovers the exact stored take through the real route handlers on a disposable stack", async () => {
  if (url !== "http://127.0.0.1:55541" || !database || !/^supabase_db_gate1-write-approval-\d{14}$/.test(database)
    || !publicKey || !serviceKey || !signingKey) throw new Error("Invalid disposable private-media target");
  const sql = (input: string) => execFileSync("docker", ["exec", "-i", database, "psql", "-U", "postgres",
    "-d", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], { input, encoding: "utf8", timeout: 10000 }).trim();
  vi.stubEnv("SUPABASE_URL", url);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", publicKey);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
  vi.stubEnv("SUPABASE_GATE1_AUDIO_WRITE_ISSUER_JWT", issuerJwt(signingKey));
  vi.stubEnv("ENVOI_APP_ORIGIN", origin);
  vi.stubEnv("ENVOI_GATE1_AUTHENTICATED_AUDIO_WRITE", "1");
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  expect(sql("select not rolcanlogin and not pg_has_role('authenticated', rolname, 'MEMBER')"
    + " and not pg_has_role('anon', rolname, 'MEMBER') and not pg_has_role('service_role', rolname, 'MEMBER')"
    + " from pg_roles where rolname = 'gate1_audio_write_issuer'")).toBe("t");
  const cookies = new Map<string, string>();
  const respondent = createServerClient(url, publicKey, {
    cookies: {
      getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
      setAll: (updates) => updates.forEach(({ name, value }) => cookies.set(name, value)),
    },
  });
  const email = "gate1-app-receipt@example.invalid";
  const password = randomBytes(24).toString("hex");
  const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
  const authId = created.data.user?.id;
  if (!authId || !/^[a-f0-9-]{36}$/.test(authId)) throw new Error("Could not create disposable respondent");
  sql("update public.respondents set auth_user_id = '" + authId + "' where id = '" + ownerId + "';"
    + " insert into public.guide_questions (id, study_id, position, text) select '" + secondQuestion
    + "', study_id, 2, 'Second fictional question' from public.sessions where id = '" + sessionId + "';"
    + " grant gate1_audio_write_issuer to authenticator;"
    + " update internal.gate1_audio_write_cutover set enabled = true, enabled_at = clock_timestamp();");
  expect((await respondent.auth.signInWithPassword({ email, password })).error).toBeNull();
  const headers = (type: string) => ({
    origin, "content-type": type, cookie: Array.from(cookies, ([name, value]) => name + "=" + value).join("; "),
  });
  async function begin(question: string) {
    const response = await reserve(new NextRequest(uploadPath, {
      method: "POST", headers: headers("application/json"),
      body: JSON.stringify({ sessionId, guideQuestionId: question, bytes: body.length, mime }),
    }));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(new URL(result.uploadUrl).origin).toBe(origin);
    expect(new URL(result.uploadUrl).searchParams.get("audioObjectId")).toBe(result.audioObjectId);
    return { path: sessionId + "/" + result.audioObjectId, id: result.audioObjectId, url: result.uploadUrl };
  }
  const put = (target: string, sample = body) => write(new NextRequest(target, {
    method: "PUT", headers: headers(mime), body: sample,
  }));
  const confirm = (id: string, question: string, answerId: string) =>
    record(new NextRequest(origin + "/api/respondent/answers/record", {
      method: "POST", headers: headers("application/json"),
      body: JSON.stringify({ kind: "voice", sessionId, guideQuestionId: question, audioObjectId: id,
        answerId, durationMs: 1200 }),
    }));
  const first = await begin(guideQuestionId);
  await put(first.url);
  const downloaded = await service.storage.from("gate1-interview-audio").download(first.path);
  if (downloaded.error) throw new Error("The first route request did not commit private bytes");
  const expected = createHash("sha256").update(body).digest("hex");
  expect(createHash("sha256").update(Buffer.from(await downloaded.data.arrayBuffer())).digest("hex")).toBe(expected);
  const retry = await put(first.url);
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ ok: true });
  expect(sql("select count(*) from internal.gate1_audio_write_tickets where audio_id = '" + first.id + "'")).toBe("1");
  const wrong = Uint8Array.from(body);
  wrong[wrong.length - 1] = 1;
  expect((await put(first.url, wrong)).status).toBe(403);
  const answer = randomUUID();
  const committed = await confirm(first.id, guideQuestionId, answer);
  expect(committed.status).toBe(200);
  expect((await committed.json()).answer.id).toBe(answer);
  expect((await confirm(first.id, guideQuestionId, answer)).status).toBe(200);
  expect((await confirm(first.id, guideQuestionId, randomUUID())).status).toBe(409);
  expect(sql("select count(*) from public.answers where id = '" + answer + "'")).toBe("1");
  console.log("same_origin_prior_commit_retry_and_confirm_once=passed");
  if (process.env.ENVOI_STORAGE_TEST_CONFIRMED_EXPIRY === "1") {
    sql("update internal.gate1_audio_uploads set expires_at = clock_timestamp() - interval '1 second' where id = '"
      + first.id + "'");
    const legacyScope = await respondent.rpc("read_gate1_audio_reservation", {
      supplied_session_id: sessionId, supplied_question_id: guideQuestionId, supplied_audio_id: first.id,
    });
    expect(legacyScope.error).toBeNull();
    const afterExpiry = await confirm(first.id, guideQuestionId, answer);
    expect(sql("select count(*) from public.answers where id = '" + answer + "'")).toBe("1");
    expect(afterExpiry.status, "a confirmed answer remains replayable after upload expiry with unchanged consent").toBe(200);
    expect((await afterExpiry.json()).answer.id).toBe(answer);
    expect((await confirm(first.id, guideQuestionId, randomUUID())).status).toBe(409);
    console.log("confirmed_current_answer_replayed_after_upload_expiry=passed");
  }

  const second = await begin(secondQuestion);
  expect((await put(second.url)).status).toBe(200);
  if (process.env.ENVOI_STORAGE_TEST_CONFIRMED_EXPIRY === "1") {
    sql("update internal.gate1_audio_uploads set expires_at = clock_timestamp() - interval '1 second' where id = '"
      + second.id + "'");
    const expiredReceipt = await respondent.rpc("read_gate1_audio_write_receipt", {
      supplied_session_id: sessionId, supplied_question_id: secondQuestion, supplied_audio_id: second.id,
      supplied_sha256: expected,
    });
    expect(expiredReceipt.error).toBeNull();
    expect(expiredReceipt.data).toBe(false);
    expect((await confirm(second.id, secondQuestion, randomUUID())).status).toBe(409);
    expect(sql("select count(*) from public.answers where session_id = '" + sessionId + "'")).toBe("1");
    console.log("expired_unconfirmed_write_remains_denied=passed");
    sql("update internal.gate1_audio_uploads set expires_at = clock_timestamp() + interval '1 hour' where id = '"
      + second.id + "'");
  }
  for (const allowRecording of [false, true]) {
    expect((await respondent.rpc("save_gate1_consent", {
      decisions: ["recording", "transcription_vendor", "retention", "researcher_access"]
        .map((purpose) => ({ purpose, granted: purpose !== "recording" || allowRecording, textVersion: "gate1-preview-v1" })),
    })).error).toBeNull();
    expect((await put(second.url)).status).toBe(403);
    expect((await confirm(second.id, secondQuestion, randomUUID())).status).toBe(409);
    expect((await confirm(first.id, guideQuestionId, answer)).status).toBe(409);
  }
  expect(sql("select count(*) from public.answers where session_id = '" + sessionId + "'")).toBe("1");
  console.log("same_origin_consent_withdrawal_and_regrant_denied_old_upload_and_confirm=passed");
}, 30000);
