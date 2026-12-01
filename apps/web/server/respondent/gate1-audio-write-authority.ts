import { createClient } from "@supabase/supabase-js";
import type { requestSession } from "../auth/supabase";

type Client = NonNullable<ReturnType<typeof requestSession>["client"]>;
type Reservation = {
  supplied_session_id: string;
  supplied_question_id: string;
  supplied_audio_id: string;
};

const issuerRole = "gate1_audio_write_issuer";
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

export async function issueGate1AudioWriteTicket(
  scope: Reservation, owner: string, bytes: number, mime: string, sha256: string,
) {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publishableKey,
    SUPABASE_GATE1_AUDIO_WRITE_ISSUER_JWT: issuerToken } = process.env;
  if (!url || !publishableKey || !issuerToken || !hasIssuerRole(issuerToken)) {
    throw new Error("Gate 1 audio write issuer unavailable");
  }
  const issuer = createClient(url, publishableKey, {
    accessToken: async () => issuerToken,
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data, error } = await issuer.rpc("issue_gate1_audio_write_ticket", {
    ...scope, supplied_respondent_id: owner, supplied_bytes: bytes, supplied_mime: mime, supplied_sha256: sha256,
  });
  if (!error && data === null) return null;
  if (!error && typeof data === "string" && uuid.test(data)) return data;
  throw new Error("Gate 1 audio write ticket could not be issued");
}

function hasIssuerRole(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) return false;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
    return !!claims && typeof claims === "object" && "role" in claims && claims.role === issuerRole;
  } catch {
    return false;
  }
}

export async function hasGate1CommittedAudioReceipt(client: Client, scope: Reservation, sha256: string) {
  const { data, error } = await client.rpc("read_gate1_audio_write_receipt", {
    ...scope, supplied_sha256: sha256,
  });
  if (error?.code === "42501" || error?.code === "23514") return false;
  if (error || typeof data !== "boolean") throw new Error("Gate 1 audio write receipt unavailable");
  return data;
}
