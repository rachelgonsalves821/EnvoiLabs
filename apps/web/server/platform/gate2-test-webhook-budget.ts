type BudgetProvider = "stripe" | "tremendous";
type BudgetRpc = {
  rpc(name: "reserve_gate2_test_webhook_provider_reads", args: { supplied_provider: BudgetProvider;
    supplied_reads: number }): PromiseLike<{ data: unknown; error: unknown }>;
};

// These are worst-case GET counts for the three signed TEST webhook routes.
// A failed reservation must never construct a provider adapter.
export async function reserveGate2TestWebhookReads(
  client: BudgetRpc, provider: BudgetProvider, reads: 3 | 6,
): Promise<boolean> {
  if (provider === "tremendous" && reads !== 3) return false;
  try {
    const { data, error } = await client.rpc(
      "reserve_gate2_test_webhook_provider_reads",
      { supplied_provider: provider, supplied_reads: reads },
    );
    return !error && data === true;
  } catch { return false; }
}
