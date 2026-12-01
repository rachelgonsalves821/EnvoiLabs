// Proposed TEST incident thresholds; this pure helper has no telemetry sink.
const allowed = new Set([
  "pendingAgeMs", "observedOrderAgeMs", "unavailableStreak",
  "providerAuthoritative",
]);
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0;

export function decidePayoutAlert(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      Object.keys(snapshot).some((key) => !allowed.has(key)) ||
      !nonnegative(snapshot.pendingAgeMs) ||
      !nonnegative(snapshot.unavailableStreak) ||
      (snapshot.observedOrderAgeMs !== null &&
        !nonnegative(snapshot.observedOrderAgeMs)) ||
      typeof snapshot.providerAuthoritative !== "boolean") {
    throw new TypeError("Expected content-free payout aggregate");
  }

  if (snapshot.observedOrderAgeMs !== null &&
      snapshot.observedOrderAgeMs >= 60 * 60_000 &&
      !snapshot.providerAuthoritative) {
    return { severity: "page", code: "order_unreconciled" };
  }
  if (snapshot.unavailableStreak >= 3) {
    return { severity: "warn", code: "reconcile_unavailable" };
  }
  if (snapshot.pendingAgeMs > 15 * 60_000) {
    return { severity: "warn", code: "pending_age" };
  }
  return { severity: "none", code: "none" };
}
