import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { createIt35LocalAuthority, currentIt35Ownership, isIt35ProjectId,
  isIt35ReadableSession,
  parseIt35Cookie } from "../../apps/web/e2e/support/it35-local-authority.mjs";

const authUserId = "11111111-1111-4111-8111-111111111111";
const respondentId = "22222222-2222-4222-8222-222222222222";
const sessionId = "33333333-3333-4333-8333-333333333333";
const answerId = "44444444-4444-4444-8444-444444444444";
const guideQuestionId = "55555555-5555-4555-8555-555555555555";
const inviteId = "66666666-6666-4666-8666-666666666666";
const studyId = "77777777-7777-4777-8777-777777777777";
const input = { authUserId, respondentId, sessionId, answerId,
  guideQuestionId };
const consent = (purpose, granted = true, consentStudyId = null,
  sequence = 1) => ({ purpose, granted, study_id: consentStudyId,
  created_at: `2026-11-30T00:00:${String(sequence).padStart(2, "0")}Z`,
  recorded_sequence: sequence });
function snapshot() {
  return {
    respondent: { id: respondentId, auth_user_id: authUserId,
      status: "active", age_attested_at: "2026-11-30T00:00:00Z" },
    session: { id: sessionId, invite_id: inviteId, study_id: studyId,
      state: "in_progress" },
    invite: { id: inviteId, respondent_id: respondentId, study_id: studyId,
      state: "accepted", expires_at: "2026-12-31T00:00:00Z" },
    question: { id: guideQuestionId, study_id: studyId, position: 1 },
    current: { sessionId, nextQuestion: { id: guideQuestionId } },
    answers: [], answerIdRows: [],
    consents: [consent("recording"), consent("retention"),
      consent("transcription_vendor")],
  };
}

test("default-off and malformed/duplicate cookie input refuse before Auth", () => {
  assert.equal(isIt35ProjectId("gate5-scope-12345678"), true);
  assert.equal(isIt35ProjectId("gate5-it35-12345678"), false);
  assert.equal(isIt35ProjectId("gate5-scope-1234567G"), false);
  assert.equal(createIt35LocalAuthority({}), null);
  assert.equal(createIt35LocalAuthority({ ENVOI_IT35_LOCAL: "1",
    ENVOI_IT35_ORIGIN: "http://127.0.0.1:3100",
    ENVOI_IT35_STORAGE_ORIGIN: "http://127.0.0.1:54321",
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_PUBLISHABLE_KEY: "invented", SUPABASE_SERVICE_ROLE_KEY: "invented",
    ENVOI_IT35_PROJECT_ID: "gate5-scope-12345678",
    ENVOI_IT35_PROJECT_DIR: "/absent/project",
    ENVOI_IT35_SUPABASE_EXE: "/absent/cli" }), null);
  assert.equal(parseIt35Cookie(""), null);
  assert.equal(parseIt35Cookie("sb-token=a; sb-token=b"), null);
  assert.equal(parseIt35Cookie("sb-token=a\r\nCookie: b"), null);
  assert.deepEqual(parseIt35Cookie("sb-token=base64%3Aabc; age=1"), [
    { name: "sb-token", value: "base64:abc" },
    { name: "age", value: "1" },
  ]);
});

test("unprovisioned verifier emits only a false boolean and refuses", () => {
  const trial = spawnSync(process.execPath,
    ["apps/web/e2e/support/it35-verify-local.mjs"], {
      encoding: "utf8", env: { ENVOI_IT35_LOCAL: "0" },
    });
  assert.equal(trial.status, 1);
  assert.equal(trial.stdout, "IT35_AUTHORITY_VERIFIED:false\n");
  assert.equal(trial.stderr, "");
});

test("current first-question voice slot and three grants permit one unused answer ID", () => {
  assert.equal(currentIt35Ownership(snapshot(), input,
    Date.parse("2026-11-30T00:00:00Z")), true);
});

test("swapped identity, study/question and consumed answer ID refuse", () => {
  const swapped = snapshot();
  swapped.respondent.auth_user_id = "88888888-8888-4888-8888-888888888888";
  assert.equal(currentIt35Ownership(swapped, input), false);
  const otherStudy = snapshot();
  otherStudy.question.study_id = "88888888-8888-4888-8888-888888888888";
  assert.equal(currentIt35Ownership(otherStudy, input), false);
  const staleQuestion = snapshot();
  staleQuestion.current.nextQuestion.id = "88888888-8888-4888-8888-888888888888";
  assert.equal(currentIt35Ownership(staleQuestion, input), false);
  const used = snapshot();
  used.answerIdRows = [{ id: answerId }];
  assert.equal(currentIt35Ownership(used, input), false);
  const prior = snapshot();
  prior.answers = [{ id: "99999999-9999-4999-8999-999999999999" }];
  assert.equal(currentIt35Ownership(prior, input), false);
});

test("expired offer, stale session and latest consent withdrawal refuse", () => {
  assert.equal(isIt35ReadableSession({ state: "started" }), false);
  assert.equal(isIt35ReadableSession({ state: "in_progress" }), true);
  const expired = snapshot();
  expired.invite.expires_at = "2026-11-29T00:00:00Z";
  assert.equal(currentIt35Ownership(expired, input), false);
  const stale = snapshot();
  stale.session.state = "submitted";
  assert.equal(currentIt35Ownership(stale, input), false);
  const withdrawn = snapshot();
  withdrawn.consents.push(consent("recording", false, studyId, 2));
  assert.equal(currentIt35Ownership(withdrawn, input), false);
  const generalWithdrawn = snapshot();
  generalWithdrawn.consents.push(consent("retention", false, null, 2));
  assert.equal(currentIt35Ownership(generalWithdrawn, input), false);
});
