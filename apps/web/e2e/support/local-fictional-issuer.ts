import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function literal(value: unknown) {
  if (typeof value !== "string" || value.length > 256 || /[\x00-\x1f]/u.test(value))
    throw new Error("Invalid disposable issuer argument");
  return `'${value.replaceAll("'", "''")}'`;
}

function id(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value))
    throw new Error("Invalid disposable issuer UUID");
  return `${literal(value)}::uuid`;
}

/** A narrow local test port. No hosted issuer credential or provider request is created. */
export function localFictionalIssuerClient(): SupabaseClient<Database> {
  const container = process.env.ENVOI_GATE5_MOUNTED_DB_CONTAINER;
  if (process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
      process.env.ENVOI_GATE5_DISTINCT_ISSUER !== "1" ||
      process.env.SUPABASE_URL !== "http://127.0.0.1:54321" ||
      !container || !/^supabase_db_gate5-(?:auth|scope)-[a-f0-9]{8}$/u.test(container))
    throw new Error("Distinct fictional issuer requires a disposable pinned migration database");
  const projectId = container.slice("supabase_db_".length);
  let config: string;
  try {
    config = readFileSync(resolve(process.cwd(), ".gate5-auth", "supabase", "config.toml"), "utf8");
  } catch {
    throw new Error("Disposable issuer project receipt is absent");
  }
  if (!config.split(/\r?\n/u).some((line) => line === `project_id = "${projectId}"`))
    throw new Error("Disposable issuer project receipt does not match its named database");

  const rpc = async (name: string, args: Record<string, unknown>) => {
    let call: string;
    if (name === "claim_gate2_payout_issuer") {
      if (args.supplied_origin !== "fictional") throw new Error("Only fictional origin is allowed");
      call = `public.claim_gate2_payout_issuer(${id(args.supplied_payout_id)}, 'fictional')`;
    } else if (name === "claim_gate2_sandbox_payout_create") {
      call = `public.claim_gate2_sandbox_payout_create(${id(args.supplied_payout_id)})`;
    } else if (name === "mark_gate2_fictional_referral") {
      call = `public.mark_gate2_fictional_referral(${id(args.supplied_vesting_id)})`;
    } else if (name === "record_gate2_fictional_sandbox_visa_observation") {
      const amount = args.requested_amount_cents;
      if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 || amount > 200000)
        throw new Error("Invalid disposable issuer amount");
      call = `public.record_gate2_fictional_sandbox_visa_observation(` +
        `${id(args.requested_payout_id)}, ${id(args.requested_recipient_id)}, ` +
        `${literal(args.requested_product_id)}, ${literal(args.requested_event_id)}, ` +
        `${literal(args.requested_order_id)}, ${literal(args.requested_kind)}, ` +
        `${amount}::integer, ${literal(args.requested_observed_at)}::timestamptz)`;
    } else throw new Error("Unexpected disposable issuer RPC");

    const sql = `begin; set local role gate2_fictional_issuer; ` +
      `select 'FICTIONAL_ISSUER:' || ${call}::text; commit;`;
    try {
      const output = execFileSync("docker", ["exec", "-i", container, "psql", "-U",
        "postgres", "-d", "postgres", "-At", "-q", "-v", "ON_ERROR_STOP=1"],
      { input: sql, encoding: "utf8", timeout: 15000 });
      const match = /^FICTIONAL_ISSUER:(true|false)$/u.exec(output.trim());
      if (!match) throw new Error("Disposable issuer returned no boolean receipt");
      return { data: match[1] === "true", error: null };
    } catch {
      return { data: null, error: { message: "Disposable fictional issuer RPC failed" } };
    }
  };
  return { rpc } as unknown as SupabaseClient<Database>;
}

export async function markLocalFictionalReferral(vestingId: string) {
  const issuer = localFictionalIssuerClient() as unknown as {
    rpc(name: string, args: Record<string, unknown>): Promise<{
      data: boolean | null; error: { message: string } | null }>;
  };
  return issuer.rpc("mark_gate2_fictional_referral", { supplied_vesting_id: vestingId });
}
