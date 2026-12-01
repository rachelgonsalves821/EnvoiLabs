import assert from "node:assert/strict";
import { test } from "node:test";
import { decidePayoutAlert } from "./payout-alert-decision.mjs";

const sample = (changes = {}) => ({ pendingAgeMs: 0,
  observedOrderAgeMs: null, unavailableStreak: 0,
  providerAuthoritative: false, ...changes });

test("proposed TEST alert thresholds use only aggregate state", () => {
  assert.deepEqual(decidePayoutAlert(sample()),
    { severity: "none", code: "none" });
  assert.deepEqual(decidePayoutAlert(sample({ unavailableStreak: 3 })),
    { severity: "warn", code: "reconcile_unavailable" });
  assert.deepEqual(decidePayoutAlert(sample({ unavailableStreak: 2,
    pendingAgeMs: 15 * 60_000 })), { severity: "none", code: "none" });
  assert.deepEqual(decidePayoutAlert(sample({ pendingAgeMs: 15 * 60_000 + 1 })),
    { severity: "warn", code: "pending_age" });
  assert.deepEqual(decidePayoutAlert(sample({ observedOrderAgeMs: 60 * 60_000 - 1 })),
    { severity: "none", code: "none" });
  assert.deepEqual(decidePayoutAlert(sample({ observedOrderAgeMs: 60 * 60_000 })),
    { severity: "page", code: "order_unreconciled" });
  assert.deepEqual(decidePayoutAlert(sample({ observedOrderAgeMs: 60 * 60_000,
    providerAuthoritative: true })), { severity: "none", code: "none" });
  assert.deepEqual(decidePayoutAlert(sample({ observedOrderAgeMs: 60 * 60_000,
    unavailableStreak: 3 })), { severity: "page", code: "order_unreconciled" });
});

test("private payloads and malformed counts fail closed", () => {
  for (const extra of [{ recipientEmail: "fictional@example.test" },
    { providerPayload: { token: "private" } }, { payoutId: "private" },
    { unavailableStreak: -1 }, { pendingAgeMs: Number.NaN },
    { observedOrderAgeMs: undefined }]) {
    assert.throws(() => decidePayoutAlert(sample(extra)), TypeError);
  }
});
