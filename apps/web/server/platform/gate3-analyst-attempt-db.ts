import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const metric = (value: number | null) => value === null ||
  (Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000);

type Tuple = { providerModel: string; promptVersion: string; promptDigest: string };
type Identity = { requestId: string; bindingDigest: string;
  map: Tuple; reduce: Tuple };
export type AnalystAttempt = {
  requestId: string; operationId: string; attemptId: string;
  purpose: "ai_analysis"; provider: string; model: string;
  promptVersion: string; promptDigest: string;
  outcome: "success" | "invalid_metadata" | "error" | "timeout";
  elapsedMs: number; providerLatencyMs: number | null;
  inputTokens: number | null; outputTokens: number | null;
  costMicros: number | null;
};
export type LateAnalystCost = Pick<AnalystAttempt, "operationId" | "attemptId" |
  "providerLatencyMs" | "inputTokens" | "outputTokens" | "costMicros">;
export type AnalystAttemptSummary = {
  reservedCount: number; unknownDispatchCount: number; terminalCount: number;
  noDispatchCount: number; knownCostMicros: number;
  costUnknownCount: number; totalCostMicros: number | null;
};

/** Restricted server-side RPC adapter. It never receives source or model text. */
export function createGate3AnalystAttemptDb(client: SupabaseClient<Database>) {
  return {
    async readAttemptSummary(requestId: string): Promise<AnalystAttemptSummary | null> {
      if (!uuid.test(requestId)) return null;
      const { data, error } = await client.rpc(
        "read_gate3_analysis_attempt_summary", { supplied_request_id: requestId });
      if (error) throw error;
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      const value = data as Record<string, unknown>;
      const counts = [value.reservedCount, value.unknownDispatchCount,
        value.terminalCount, value.noDispatchCount, value.knownCostMicros,
        value.costUnknownCount];
      if (!counts.every((item) => typeof item === "number" && metric(item))
        || (value.totalCostMicros !== null &&
          (typeof value.totalCostMicros !== "number" ||
            !metric(value.totalCostMicros)))) return null;
      return value as AnalystAttemptSummary;
    },
    async readApprovedLedgerPolicy(input: Identity): Promise<{
      provider: string; model: string; perCallTimeoutMs: number } | null> {
      if (!uuid.test(input.requestId) || !digest.test(input.bindingDigest)
        || input.map.providerModel !== input.reduce.providerModel
        || input.map.promptVersion === input.reduce.promptVersion
        || !digest.test(input.map.promptDigest)
        || !digest.test(input.reduce.promptDigest)) return null;
      const { data, error } = await client.rpc("read_gate3_analysis_attempt_policy", {
        supplied_request_id: input.requestId,
        supplied_model: input.map.providerModel,
        supplied_map_prompt_version: input.map.promptVersion,
        supplied_map_prompt_digest: input.map.promptDigest,
        supplied_reduce_prompt_version: input.reduce.promptVersion,
        supplied_reduce_prompt_digest: input.reduce.promptDigest,
        supplied_binding_digest: input.bindingDigest,
      });
      if (error) throw error;
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      const row = data as Record<string, unknown>;
      if (typeof row.provider !== "string" || !row.provider ||
        row.model !== input.map.providerModel ||
        !Number.isSafeInteger(row.perCallTimeoutMs) ||
        (row.perCallTimeoutMs as number) < 1 ||
        (row.perCallTimeoutMs as number) > 300_000) return null;
      return { provider: row.provider, model: row.model,
        perCallTimeoutMs: row.perCallTimeoutMs as number };
    },
    async reserveAttempt(input: Pick<AnalystAttempt, "requestId" | "attemptId" |
      "purpose" | "provider" | "model" | "promptVersion" | "promptDigest">) {
      if (!uuid.test(input.requestId) || !uuid.test(input.attemptId)
        || input.purpose !== "ai_analysis" || !digest.test(input.promptDigest))
        return false;
      const { data, error } = await client.rpc("reserve_gate3_analysis_attempt", {
        supplied_request_id: input.requestId,
        supplied_attempt_id: input.attemptId, supplied_purpose: input.purpose,
        supplied_provider: input.provider, supplied_model: input.model,
        supplied_prompt_version: input.promptVersion,
        supplied_prompt_digest: input.promptDigest,
      });
      if (error) throw error;
      return data === true;
    },
    async writeAttempt(input: AnalystAttempt) {
      if (input.operationId !== input.requestId || !uuid.test(input.attemptId)
        || !metric(input.elapsedMs) || input.elapsedMs === null
        || ![input.providerLatencyMs, input.inputTokens, input.outputTokens,
          input.costMicros].every(metric)) return false;
      const { data, error } = await client.rpc("write_gate3_analysis_attempt", {
        supplied_request_id: input.requestId,
        supplied_attempt_id: input.attemptId, supplied_purpose: input.purpose,
        supplied_provider: input.provider, supplied_model: input.model,
        supplied_prompt_version: input.promptVersion,
        supplied_prompt_digest: input.promptDigest,
        supplied_outcome: input.outcome, supplied_elapsed_ms: input.elapsedMs,
        // Supabase's generated RPC argument types omit SQL nullable annotations.
        supplied_provider_latency_ms: input.providerLatencyMs as number,
        supplied_input_tokens: input.inputTokens as number,
        supplied_output_tokens: input.outputTokens as number,
        supplied_cost_micros: input.costMicros as number,
      });
      if (error) throw error;
      return data === true;
    },
    async reconcileLate(input: LateAnalystCost) {
      if (!uuid.test(input.operationId) || !uuid.test(input.attemptId)
        || ![input.providerLatencyMs, input.inputTokens, input.outputTokens,
          input.costMicros].every(metric)) return false;
      const { data, error } = await client.rpc("reconcile_gate3_analysis_attempt", {
        supplied_request_id: input.operationId,
        supplied_attempt_id: input.attemptId,
        supplied_provider_latency_ms: input.providerLatencyMs as number,
        supplied_input_tokens: input.inputTokens as number,
        supplied_output_tokens: input.outputTokens as number,
        supplied_cost_micros: input.costMicros as number,
      });
      if (error) throw error;
      return data === true;
    },
    async closeWithoutDispatch(input: { requestId: string; attemptId: string }) {
      if (!uuid.test(input.requestId) || !uuid.test(input.attemptId)) return false;
      const { data, error } = await client.rpc(
        "close_gate3_analysis_attempt_without_dispatch", {
          supplied_request_id: input.requestId,
          supplied_attempt_id: input.attemptId });
      if (error) throw error;
      return data === true;
    },
  };
}
