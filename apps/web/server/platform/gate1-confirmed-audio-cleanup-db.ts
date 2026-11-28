import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";

type Claim = { audio_object_id: string; lease_id: string; storage_path: string };

/** Restricted database half of Gate 1's Storage deletion worker. */
export function createGate1ConfirmedAudioCleanupDb(client: SupabaseClient<Database>) {
  return {
    claim(limit: number) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
        throw new Error("Invalid confirmed audio cleanup batch size");
      return client.rpc("claim_gate1_confirmed_audio_cleanup", {
        supplied_limit: limit });
    },
    finish(claim: Claim) {
      return client.rpc("finish_gate1_confirmed_audio_cleanup", {
        supplied_audio_object_id: claim.audio_object_id,
        supplied_lease_id: claim.lease_id,
        supplied_storage_path: claim.storage_path,
      });
    },
  };
}
