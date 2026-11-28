import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";
import { createGate1ConfirmedAudioCleanupDb } from
  "./gate1-confirmed-audio-cleanup-db";

describe("confirmed audio cleanup database adapter", () => {
  it("passes a bounded batch and exact current object lease to restricted RPCs", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const port = createGate1ConfirmedAudioCleanupDb(
      { rpc } as unknown as SupabaseClient<Database>);
    await port.claim(50);
    await port.finish({
      audio_object_id: "a9b00000-0000-4000-8000-000000000021",
      lease_id: "a9b00000-0000-4000-8000-000000000099",
      storage_path: "a9b00000-0000-4000-8000-000000000011/a9b00000-0000-4000-8000-000000000021",
    });
    expect(rpc.mock.calls).toEqual([
      ["claim_gate1_confirmed_audio_cleanup", { supplied_limit: 50 }],
      ["finish_gate1_confirmed_audio_cleanup", {
        supplied_audio_object_id: "a9b00000-0000-4000-8000-000000000021",
        supplied_lease_id: "a9b00000-0000-4000-8000-000000000099",
        supplied_storage_path: "a9b00000-0000-4000-8000-000000000011/a9b00000-0000-4000-8000-000000000021",
      }],
    ]);
    expect(() => port.claim(51)).toThrow("Invalid confirmed audio cleanup batch size");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
