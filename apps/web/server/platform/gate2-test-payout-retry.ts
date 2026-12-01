import type { SupabaseClient } from "@supabase/supabase-js";
import { retryExistingPayouts, type PayoutRetryDatabase,
  type PayoutRetryLease } from
  "@envoi-labs/services/payout";
import type { Database } from "../../../../packages/db/src/database.generated";
import { createGate2SandboxPayoutDatabase,
  readGate2SandboxPayoutRecipient } from "./gate2-sandbox-payout-db";
import { createTremendousSandboxPayoutProvider } from "./gate2-tremendous-sandbox";

const uuid = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function createGate2TestPayoutRetryDatabase(client: SupabaseClient<Database>):
  PayoutRetryDatabase {
  const existing = createGate2SandboxPayoutDatabase(client, 1);
  return {
    claimIssuer: existing.claimIssuer,
    claimProviderCreate: existing.claimProviderCreate,
    recordOrder: existing.recordOrder,
    async claimNextRetry() {
      const { data, error } = await client.rpc("claim_gate2_test_payout_retry");
      if (error) throw error;
      if (data === null) return null;
      if (!object(data) || !uuid(data.leaseId) || !object(data.reservation))
        throw new Error("Invalid payout retry lease");
      const saved = data.reservation;
      if (!uuid(saved.id) || !uuid(saved.respondentId) ||
          saved.recipientId !== saved.id ||
          typeof saved.productId !== "string" || !saved.productId ||
          !Number.isSafeInteger(saved.amountCents) ||
          (saved.amountCents as number) <= 0 ||
          !["pending", "ordered"].includes(String(saved.state)) ||
          !(saved.providerOrderId === null ||
            typeof saved.providerOrderId === "string"))
        throw new Error("Invalid frozen payout retry reservation");
      return { leaseId: data.leaseId,
        reservation: saved as PayoutRetryLease["reservation"] };
    },
    async finishRetry(leaseId, payoutId, outcome) {
      if (!uuid(leaseId) || !uuid(payoutId)) return false;
      const { data, error } = await client.rpc("finish_gate2_test_payout_retry", {
        supplied_lease_id: leaseId, supplied_payout_id: payoutId,
        supplied_outcome: outcome,
      });
      if (error) throw error;
      return data === true;
    },
  };
}

// This has no route or scheduler registration. A protected testflight must
// explicitly enable it with a TEST_ key; otherwise it never builds a provider.
export async function runGate2TestPayoutRetry(input: {
  enabled: boolean;
  client: SupabaseClient<Database>;
  apiKey: string;
  limit: number;
  request?: typeof fetch;
}) {
  if (!input.enabled) return 0;
  if (!input.apiKey.startsWith("TEST_"))
    throw new Error("Sandbox key required");
  const db = createGate2TestPayoutRetryDatabase(input.client);
  const provider = createTremendousSandboxPayoutProvider({
    apiKey: input.apiKey,
    ...(input.request ? { request: input.request } : {}),
    recipient: (payoutId) => readGate2SandboxPayoutRecipient(input.client, payoutId),
  });
  return retryExistingPayouts(db, provider, input.limit);
}
