import assert from "node:assert/strict";
import { test } from "node:test";
import { validateIt35Respondents, verifyIt35CookieOwnership } from
  "./it35-validate-fixture.mjs";

const id = (n) => `b9750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const rows = () => Array.from({ length: 200 }, (_, index) => ({
  answerId: id(1000 + index), cookie: `fictional-session=${index}`,
  guideQuestionId: id(2), respondentId: id(2000 + index),
  sessionId: id(3000 + index),
}));

test("requires 200 distinct fictional respondents, sessions, answers and cookies", () => {
  assert.equal(validateIt35Respondents(rows()).length, 200);
  for (const field of ["respondentId", "sessionId", "answerId", "cookie"]) {
    const reused = rows();
    reused[1] = { ...reused[1], [field]: reused[0][field] };
    assert.throws(() => validateIt35Respondents(reused), /reuses/);
  }
  assert.throws(() => validateIt35Respondents(rows().slice(1)), /200 valid/);
});

test("requires independent cookie identity and current answer ownership", async () => {
  const fixture = rows();
  const identity = (cookie) => {
    const slot = Number(cookie.split("=")[1]);
    return { authUserId: id(4000 + slot), respondentId: fixture[slot].respondentId };
  };
  const owner = { resolveCookie: async (cookie) => identity(cookie),
    ownsCurrentAnswer: async ({ authUserId, respondentId, sessionId,
      answerId, guideQuestionId }) => {
      const slot = Number(authUserId.slice(-12)) - 4000;
      const row = fixture[slot];
      return row?.respondentId === respondentId && row.sessionId === sessionId
        && row.answerId === answerId && row.guideQuestionId === guideQuestionId;
    } };
  assert.equal(await verifyIt35CookieOwnership(fixture, owner), true);
  const swapped = { ...owner, resolveCookie: async (cookie) => {
    const result = identity(cookie);
    return cookie.endsWith("=1") ? { ...result,
      respondentId: fixture[0].respondentId } : result;
  } };
  assert.equal(await verifyIt35CookieOwnership(fixture, swapped), false);
  const sharedAuth = { ...owner, resolveCookie: async (cookie) => {
    const result = identity(cookie);
    return cookie.endsWith("=1") ? { ...result,
      authUserId: id(4000) } : result;
  } };
  assert.equal(await verifyIt35CookieOwnership(fixture, sharedAuth), false);
  const staleAnswer = { ...owner, ownsCurrentAnswer: async ({ answerId }) =>
    answerId !== fixture[17].answerId };
  assert.equal(await verifyIt35CookieOwnership(fixture, staleAnswer), false);
  assert.equal(await verifyIt35CookieOwnership(fixture, {
    ...owner, resolveCookie: async () => null }), false);
});
