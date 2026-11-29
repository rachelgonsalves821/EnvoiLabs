import { test } from "node:test";
import assert from "node:assert/strict";
import { bindFictionalCausalRespondent } from "./bind-gate3-causal-auth.mjs";

const respondentId = "90500000-0000-4000-8000-000000000060";
const oldUserId = "90300000-0000-4000-8000-000000000060";
const newUserId = "a9740000-0000-4000-8000-000000000099";
const email = "gate3-causal-respondent60@example.test";
const local = { ENVOI_GATE3_CAUSAL_AUTH_SETUP: "1",
  ENVOI_TEST_LOCAL_SUPABASE: "1", ENVOI_GATE3_PROBE_FIXTURE_REPLAY: "1",
  SUPABASE_URL: "http://127.0.0.1:54321",
  ENVOI_APP_ORIGIN: "http://127.0.0.1:3100",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-local-key" };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status,
  headers: { "Content-Type": "application/json" } });

test("refuses hosted or unarmed causal Auth setup before any request", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error("unexpected request"); };
  for (const env of [
    { ...local, ENVOI_GATE3_CAUSAL_AUTH_SETUP: "0" },
    { ...local, VERCEL_ENV: "preview" },
    { ...local, SUPABASE_URL: "https://project.supabase.co" },
    { ...local, ENVOI_APP_ORIGIN: "https://preview.example.test" },
  ]) await assert.rejects(bindFictionalCausalRespondent(env, fetchImpl));
  assert.equal(calls, 0);
});

test("registers one local Auth account then rebinds only seeded respondent 60", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url: String(url), ...options });
    if (requests.length === 1) return response([{ id: respondentId,
      auth_user_id: oldUserId }]);
    if (requests.length === 2) return response({ id: newUserId }, 201);
    if (requests.length === 3) return response([{ id: respondentId,
      auth_user_id: newUserId }]);
    throw new Error("unexpected request");
  };
  assert.deepEqual(await bindFictionalCausalRespondent(local, fetchImpl), {
    respondentId, authUserId: newUserId, email });
  assert.equal(requests.length, 3);
  assert.match(requests[0].url, /respondents\?id=eq\.90500000.*select=id%2Cauth_user_id/);
  assert.match(requests[1].url, /\/auth\/v1\/admin\/users$/);
  assert.deepEqual(JSON.parse(requests[1].body), { email, email_confirm: true });
  assert.equal(requests[2].method, "PATCH");
  assert.match(requests[2].url, /auth_user_id=eq\.90300000/);
  assert.deepEqual(JSON.parse(requests[2].body), { auth_user_id: newUserId });
  assert.equal(requests[2].headers.Prefer, "return=representation");
});

test("does not create another Auth user when the seeded binding changed", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1;
    return response([{ id: respondentId, auth_user_id: newUserId }]); };
  await assert.rejects(bindFictionalCausalRespondent(local, fetchImpl),
    /Reset the disposable database/);
  assert.equal(calls, 1);
});

test("does not report success when the new Auth user was not bound", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1;
    if (calls === 1) return response([{ id: respondentId, auth_user_id: oldUserId }]);
    if (calls === 2) return response({ id: newUserId }, 201);
    return response([]);
  };
  await assert.rejects(bindFictionalCausalRespondent(local, fetchImpl),
    /binding was not confirmed/);
  assert.equal(calls, 3);
});
