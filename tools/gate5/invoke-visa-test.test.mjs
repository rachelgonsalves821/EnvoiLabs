import assert from "node:assert/strict";
import test from "node:test";
import { invokeVisaTest, parsePinnedIntent } from "./invoke-visa-test.mjs";

const respondentId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const vestingId = "33333333-3333-4333-8333-333333333333";
const secret = "synthetic-gate5-visa-test-secret-32-chars";
const env = { ENVOI_GATE5_VISA_TEST_OPERATOR_ENABLED: "true",
  ENVOI_GATE5_VISA_TEST_ENABLED: "true",
  ENVOI_GATE5_VISA_TEST_ISSUER_ORIGIN: "test_provider",
  ENVOI_GATE5_ISOLATION_APPROVED: "true",
  ENVOI_GATE5_VISA_TEST_ORIGIN: "https://fictional-preview.vercel.app",
  ENVOI_GATE5_APPROVED_PREVIEW_ORIGIN: "https://fictional-preview.vercel.app",
  ENVOI_GATE5_PREVIEW_PROJECT_REF: "fictional-preview",
  ENVOI_GATE5_PRODUCTION_PROJECT_REF: "fictional-production",
  ENVOI_GATE5_VISA_TEST_SECRET: secret,
  ENVOI_GATE5_VISA_TEST_RESPONDENT_ID: respondentId,
  ENVOI_GATE5_VISA_TEST_REQUEST_ID: requestId,
  ENVOI_GATE5_VISA_TEST_VESTING_ID: vestingId };
const intent = parsePinnedIntent(["batch", respondentId, requestId]);

test("defaults off and refuses changed preview or intent before network", async () => {
  let calls = 0;
  const request = async () => { calls++; throw new Error("unexpected network"); };
  assert.deepEqual(await invokeVisaTest({ intent, env, request }),
    { status: "disabled", networkCalls: 0 });
  await assert.rejects(invokeVisaTest({ execute: true, intent,
    env: { ...env, ENVOI_GATE5_VISA_TEST_OPERATOR_ENABLED: "false" }, request }));
  await assert.rejects(invokeVisaTest({ execute: true, intent,
    env: { ...env, ENVOI_GATE5_VISA_TEST_ISSUER_ORIGIN: "fictional" }, request }));
  await assert.rejects(invokeVisaTest({ execute: true, intent,
    env: { ...env, ENVOI_GATE5_VISA_TEST_ISSUER_ORIGIN: undefined }, request }));
  await assert.rejects(invokeVisaTest({ execute: true, intent,
    env: { ...env, ENVOI_GATE5_APPROVED_PREVIEW_ORIGIN:
      "https://other-preview.vercel.app" }, request }));
  await assert.rejects(invokeVisaTest({ execute: true,
    intent: { ...intent, requestId: vestingId }, env, request }));
  assert.throws(() => parsePinnedIntent(["batch", respondentId, "bad"]));
  assert.equal(calls, 0);
});

test("one explicit call stays pending, another uses the same pinned intent", async () => {
  const bodies = [];
  let creates = 0;
  const request = async (url, options) => {
    assert.equal(url, "https://fictional-preview.vercel.app/api/internal/gate5/visa-test");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.authorization, `Bearer ${secret}`);
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    bodies.push(options.body);
    if (bodies.length === 1) {
      creates++;
      return new Response(JSON.stringify({ status: "unavailable",
        mode: "tremendous_test_sandbox", source: "approved_answer_batch",
        notice: "TEST sandbox outcome unconfirmed. No delivery claimed. Retry only this pinned intent." }), {
        status: 503, headers: { "cache-control": "private, no-store" },
      });
    }
    return new Response(JSON.stringify({ status: "delivered",
      mode: "tremendous_test_sandbox", source: "approved_answer_batch",
      notice: "TEST sandbox only. No real Visa issued." }), {
      status: 200, headers: { "cache-control": "private, no-store" },
    });
  };
  assert.deepEqual(await invokeVisaTest({ execute: true, intent, env, request }),
    { status: "pending", retrySameIntent: true });
  assert.deepEqual(await invokeVisaTest({ execute: true, intent, env, request }),
    { status: "delivered", notice: "TEST sandbox only. No real Visa issued." });
  assert.deepEqual(bodies, [JSON.stringify(intent), JSON.stringify(intent)]);
  assert.equal(creates, 1); // The fictional transport has no second create.
});

test("rejects an unlabelled retryable response from the caller boundary", async () => {
  const request = async () => new Response(JSON.stringify({ status: "unavailable" }), {
    status: 503, headers: { "cache-control": "private, no-store" },
  });
  await assert.rejects(invokeVisaTest({ execute: true, intent, env, request }),
    /unverified/);
});
