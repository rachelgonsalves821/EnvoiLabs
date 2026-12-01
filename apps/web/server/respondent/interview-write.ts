import {
  RecordAnswerRequestSchema, RecordAnswerResponseSchema, SubmitSessionRequestSchema, SubmitSessionResponseSchema,
} from "@envoi-labs/contracts";
import type { NextRequest } from "next/server";
import { failure, input, reply } from "../auth/http";
import { requestSession } from "../auth/supabase";
import { scheduleGate1SavedAnswer, type gate1SavedAnswerEvent } from
  "../platform/gate1-saved-answer-wake";
import { confirmVoiceAnswer } from "./private-audio";

type ScheduleSavedAnswer = (event: NonNullable<ReturnType<typeof gate1SavedAnswerEvent>>,
  signal: AbortSignal) => Promise<unknown>;

function writeFailure(error: { code: string } | null) {
  if (error?.code === "42501") return failure(404);
  if (error?.code === "23514" || error?.code === "23505") return failure(409);
  return failure(503);
}

export function createRecordAnswerHandler(schedule?: ScheduleSavedAnswer) {
return async function recordAnswer(request: NextRequest) {
  const parsed = await input(request);
  if (parsed.error !== undefined) return failure(parsed.error);
  const answer = RecordAnswerRequestSchema.safeParse(parsed.body);
  if (!answer.success) return failure(400);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims.sub) return failure(401);
  const wakeEnabled = process.env.ENVOI_GATE3_PROBE_DISPATCH_ENABLED === "true";
  // Fail before saving if this local fixture cannot schedule its immediate job.
  if (wakeEnabled && !schedule) return session.commit(failure(503));
  if (answer.data.kind === "voice") {
    const response = await confirmVoiceAnswer(session.client, answer.data);
    if (response.status !== 200 || !wakeEnabled) return session.commit(response);
    return session.commit(await scheduleGate1SavedAnswer(answer.data.answerId, schedule!) === "sent"
      ? response : failure(503));
  }
  const { data, error } = await session.client.rpc("record_gate1_text_answer", {
    supplied_session_id: answer.data.sessionId,
    supplied_question_id: answer.data.guideQuestionId,
    supplied_answer_id: answer.data.answerId,
    supplied_text: answer.data.text,
    ...(answer.data.replaceAnswerId ? { supplied_replace_answer_id: answer.data.replaceAnswerId } : {}),
  });
  const result = RecordAnswerResponseSchema.safeParse(data);
  if (error || !result.success) return writeFailure(error);
  if (result.data.answer.id !== answer.data.answerId) return failure(503);
  if (wakeEnabled && await scheduleGate1SavedAnswer(answer.data.answerId, schedule!) !== "sent")
    return session.commit(failure(503));
  return session.commit(reply(200, result.data));
};
}

export const recordAnswer = createRecordAnswerHandler();

export async function submitInterview(request: NextRequest) {
  const parsed = await input(request);
  if (parsed.error !== undefined) return failure(parsed.error);
  const selection = SubmitSessionRequestSchema.safeParse(parsed.body);
  if (!selection.success) return failure(400);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims.sub) return failure(401);
  const { data, error } = await session.client.rpc("submit_gate1_session", {
    supplied_session_id: selection.data.sessionId,
  });
  const result = SubmitSessionResponseSchema.safeParse(data);
  if (error || !result.success) return writeFailure(error);
  return session.commit(reply(200, result.data));
}
