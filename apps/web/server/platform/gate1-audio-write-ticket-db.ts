import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../packages/db/src/database.generated";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const sha256 = /^[a-f0-9]{64}$/;
const mime = new Set(["audio/webm", "audio/mp4", "audio/wav", "audio/ogg"]);

export type Gate1AudioWriteTicketInput = {
  respondentId: string;
  sessionId: string;
  questionId: string;
  audioId: string;
  verifiedBytes: number;
  verifiedMime: string;
  verifiedSha256: string;
};

/** Inject only the separately provisioned server-side ticket issuer client. */
export function createGate1AudioWriteTicketDb(client: SupabaseClient<Database>) {
  return async (input: Gate1AudioWriteTicketInput): Promise<string | null> => {
    if (![input.respondentId, input.sessionId, input.questionId, input.audioId]
      .every((value) => uuid.test(value)) ||
      !Number.isSafeInteger(input.verifiedBytes) ||
      input.verifiedBytes < 1 || input.verifiedBytes > 20 * 1024 * 1024 ||
      !mime.has(input.verifiedMime) || !sha256.test(input.verifiedSha256))
      return null;
    const { data, error } = await client.rpc("issue_gate1_audio_write_ticket", {
      supplied_respondent_id: input.respondentId,
      supplied_session_id: input.sessionId,
      supplied_question_id: input.questionId,
      supplied_audio_id: input.audioId,
      supplied_bytes: input.verifiedBytes,
      supplied_mime: input.verifiedMime,
      supplied_sha256: input.verifiedSha256,
    });
    if (error) throw error;
    return typeof data === "string" && uuid.test(data) ? data : null;
  };
}
