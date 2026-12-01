import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";
import { createGate1AudioWriteTicketDb } from "./gate1-audio-write-ticket-db";

const valid = {
  respondentId: "90500000-0000-4000-8000-000000000001",
  sessionId: "a9930000-0000-4000-8000-000000000001",
  questionId: "a9910000-0000-4000-8000-000000000001",
  audioId: "a9940000-0000-4000-8000-000000000001",
  verifiedBytes: 100,
  verifiedMime: "audio/webm",
  verifiedSha256: "a".repeat(64),
};

describe("restricted Gate 1 final audio write ticket", () => {
  it("passes only the verified buffer identity to the separate issuer", async () => {
    const ticket = "a9950000-0000-4000-8000-000000000001";
    const rpc = vi.fn().mockResolvedValue({ data: ticket, error: null });
    const issue = createGate1AudioWriteTicketDb(
      { rpc } as unknown as SupabaseClient<Database>);
    expect(await issue(valid)).toBe(ticket);
    expect(rpc).toHaveBeenCalledWith("issue_gate1_audio_write_ticket", {
      supplied_respondent_id: valid.respondentId,
      supplied_session_id: valid.sessionId,
      supplied_question_id: valid.questionId,
      supplied_audio_id: valid.audioId,
      supplied_bytes: 100,
      supplied_mime: "audio/webm",
      supplied_sha256: "a".repeat(64),
    });
  });

  it("never calls the issuer for invalid scope, size, MIME or digest", async () => {
    const rpc = vi.fn();
    const issue = createGate1AudioWriteTicketDb(
      { rpc } as unknown as SupabaseClient<Database>);
    for (const input of [{ ...valid, respondentId: "other" },
      { ...valid, verifiedBytes: 0 },
      { ...valid, verifiedMime: "text/plain" },
      { ...valid, verifiedSha256: "not-a-digest" }])
      expect(await issue(input)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("withholds disabled or malformed database results", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: "wrong", error: null });
    const issue = createGate1AudioWriteTicketDb(
      { rpc } as unknown as SupabaseClient<Database>);
    expect(await issue(valid)).toBeNull();
    expect(await issue(valid)).toBeNull();
  });
});
