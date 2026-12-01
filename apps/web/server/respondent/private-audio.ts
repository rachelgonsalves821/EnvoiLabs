import { createHash } from "node:crypto";
import {
  RecordAnswerResponseSchema, StartAudioUploadRequestSchema, StartAudioUploadResponseSchema, type RecordAnswerRequest,
} from "@envoi-labs/contracts";
import type { NextRequest } from "next/server";
import { failure, input, reply } from "../auth/http";
import { appOrigin, requestSession, trustedClient } from "../auth/supabase";
import { hasGate1CommittedAudioReceipt, issueGate1AudioWriteTicket } from "./gate1-audio-write-authority";

export const audioBucket = "gate1-interview-audio";
export const maxAudioBytes = 20 * 1024 * 1024;
const supported = ["audio/webm", "audio/mp4", "audio/wav", "audio/ogg"] as const;
type AudioMime = typeof supported[number];
type Client = NonNullable<ReturnType<typeof requestSession>["client"]>;
type VoiceAnswer = Extract<RecordAnswerRequest, { kind: "voice" }>;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const writePath = "/api/respondent/answers/upload";

function authenticatedWriteEnabled() {
  return process.env.ENVOI_GATE1_AUTHENTICATED_AUDIO_WRITE === "1";
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuid.test(value);
}

export function baseAudioMime(value: unknown): AudioMime | undefined {
  if (typeof value !== "string") return undefined;
  return supported.find((kind) => kind === value.split(";")[0]?.trim().toLowerCase());
}

export function matchesAudioContainer(bytes: Buffer, mime: AudioMime) {
  switch (mime) {
    case "audio/webm": return bytes.subarray(0, 4).toString("hex") === "1a45dfa3";
    case "audio/mp4": return bytes.toString("ascii", 4, 8) === "ftyp";
    case "audio/wav": return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
    case "audio/ogg": return bytes.toString("ascii", 0, 4) === "OggS";
  }
}

function audioFailure(error: { code: string } | null) {
  if (error?.code === "42501") return failure(404);
  if (["23514", "23505"].includes(error?.code ?? "")) return failure(409);
  return failure(503);
}

export async function startAudioUpload(request: NextRequest) {
  const parsed = await input(request, 2 * 1024);
  if (parsed.error !== undefined) return failure(parsed.error);
  const audio = StartAudioUploadRequestSchema.safeParse(parsed.body);
  if (!audio.success || audio.data.bytes > maxAudioBytes) return failure(400);
  const mime = baseAudioMime(audio.data.mime);
  if (!mime) return failure(400);

  const session = requestSession(request);
  const sameOriginWrite = authenticatedWriteEnabled();
  const service = sameOriginWrite ? null : trustedClient();
  if (!session.client || (!sameOriginWrite && !service)) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims.sub) return failure(401);
  const { data, error } = await session.client.rpc("reserve_gate1_audio", {
    supplied_session_id: audio.data.sessionId, supplied_question_id: audio.data.guideQuestionId,
    supplied_bytes: audio.data.bytes, supplied_mime: mime,
  });
  if (error) return audioFailure(error);
  if (!validId(data?.audioObjectId)) return failure(503);
  let uploadUrl: string | undefined;
  if (service) {
    const signed = await service.storage.from(audioBucket).createSignedUploadUrl(
      `${audio.data.sessionId}/${data.audioObjectId}`, { upsert: false },
    );
    if (signed.error) return failure(503);
    uploadUrl = signed.data?.signedUrl;
  } else {
    const origin = appOrigin();
    if (!origin) return failure(503);
    const target = new URL(writePath, origin);
    target.search = new URLSearchParams({
      sessionId: audio.data.sessionId.toLowerCase(), guideQuestionId: audio.data.guideQuestionId,
      audioObjectId: data.audioObjectId.toLowerCase(),
    }).toString();
    uploadUrl = target.href;
  }
  const upload = StartAudioUploadResponseSchema.safeParse({ ...data, uploadUrl });
  if (!upload.success) return failure(503);
  return session.commit(reply(200, upload.data));
}

async function readExactAudio(body: ReadableStream<Uint8Array>, size: number) {
  const reader = body.getReader();
  const result = Buffer.alloc(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === size ? result : null;
      if (value.byteLength > size - offset) {
        void reader.cancel().catch(() => {});
        return null;
      }
      result.set(value, offset);
      offset += value.byteLength;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function writeReservedAudio(request: NextRequest) {
  if (!authenticatedWriteEnabled()) return failure(404);
  const origin = appOrigin();
  if (!origin) return failure(503);
  if (request.headers.get("origin") !== origin) return failure(403);

  const query = request.nextUrl.searchParams;
  const sessionId = query.get("sessionId");
  const questionId = query.get("guideQuestionId");
  const objectId = query.get("audioObjectId");
  if (query.size !== 3 || !validId(sessionId) || !validId(questionId) || !validId(objectId) ||
    sessionId !== sessionId.toLowerCase() || objectId !== objectId.toLowerCase()) return failure(400);
  const requestMime = baseAudioMime(request.headers.get("content-type"));
  if (!requestMime) return failure(415);

  const session = requestSession(request);
  const client = session.client;
  if (!client) return failure(503);
  const respond = (status: number) => session.commit(status === 200 ? reply() : failure(status));
  const args = { supplied_session_id: sessionId, supplied_question_id: questionId, supplied_audio_id: objectId };
  try {
    const identity = await client.auth.getClaims();
    if (identity.error || !identity.data?.claims.sub) return respond(401);
    const reservation = await client.rpc("read_gate1_audio_reservation", args);
    if (reservation.error) return respond(writeAuthorizationFailure(reservation.error.code));

    const size = reservation.data?.bytes;
    const mime = baseAudioMime(reservation.data?.mime);
    const owner = reservation.data?.ownerId;
    if (!Number.isSafeInteger(size) || typeof size !== "number" || size <= 0 || size > maxAudioBytes ||
      !validId(owner) || !mime) return respond(503);
    if (requestMime !== mime) return respond(415);
    const length = request.headers.get("content-length");
    if (!request.body || (length !== null && (!/^\d+$/.test(length) || Number(length) !== size))) return respond(400);
    const bytes = await readExactAudio(request.body, size);
    if (!bytes || !matchesAudioContainer(bytes, mime)) return respond(400);

    const current = await client.rpc("read_gate1_audio_reservation", args);
    if (current.error) return respond(writeAuthorizationFailure(current.error.code));
    if (current.data?.ownerId !== owner || current.data?.bytes !== size || baseAudioMime(current.data?.mime) !== mime) {
      return respond(403);
    }
    if (request.signal.aborted) return respond(400);
    const service = trustedClient();
    if (!service) return respond(503);
    const bucket = service.storage.from(audioBucket);
    const path = `${sessionId}/${objectId}`;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const recoverCommittedUpload = async () => {
      if (!await hasGate1CommittedAudioReceipt(client, args, sha256)) return false;
      const file = await bucket.download(path);
      if (file.error || !file.data || file.data.size !== size || baseAudioMime(file.data.type) !== mime) return false;
      const stored = Buffer.from(await file.data.arrayBuffer());
      return createHash("sha256").update(stored).digest("hex") === sha256
        && await hasGate1CommittedAudioReceipt(client, args, sha256);
    };
    const ticket = await issueGate1AudioWriteTicket(args, owner, size, mime, sha256);
    if (ticket === null) return respond(await recoverCommittedUpload() ? 200 : 403);
    if (request.signal.aborted) return respond(400);
    const stored = await bucket.upload(path, bytes, {
      contentType: mime, upsert: false, metadata: { gate1WriteTicket: ticket, gate1Sha256: sha256 },
    }).catch(() => null);
    if (!stored) return respond(await recoverCommittedUpload() ? 200 : 503);
    if (!stored.error && stored.data) return respond(200);
    const errorCode = stored.error?.statusCode;
    if (errorCode === "ResourceAlreadyExists" || errorCode === "KeyAlreadyExists" ||
      (errorCode === "409" && stored.error?.message === "The resource already exists")) {
      return respond(await recoverCommittedUpload() ? 200 : 409);
    }
    if (errorCode === "AccessDenied" || ["401", "403", "404"].some((code) => (
      code === errorCode || code === String(stored.error?.status)
    ))) return respond(403);
    return respond(await recoverCommittedUpload() ? 200 : 503);
  } catch {
    return respond(503);
  }
}

function writeAuthorizationFailure(code: string) {
  if (code === "42501") return 404;
  if (code === "23514") return 403;
  return 503;
}

export async function confirmVoiceAnswer(client: Client, answer: VoiceAnswer) {
  if (answer.durationMs > 180_000) return failure(400);
  const service = trustedClient();
  if (!service) return failure(503);
  const scope = {
    supplied_session_id: answer.sessionId, supplied_question_id: answer.guideQuestionId,
    supplied_audio_id: answer.audioObjectId,
  };
  const reservation = await client.rpc("read_gate1_audio_reservation", scope);
  if (reservation.error) return audioFailure(reservation.error);
  const size = reservation.data?.bytes;
  const owner = reservation.data?.ownerId;
  const mime = baseAudioMime(reservation.data?.mime);
  if (typeof size !== "number" || size <= 0 || size > maxAudioBytes || typeof owner !== "string" ||
      !uuid.test(owner) || !mime) return failure(503);
  const file = await service.storage.from(audioBucket).download(`${answer.sessionId}/${answer.audioObjectId}`);
  if (file.error || !file.data || file.data.size !== size || baseAudioMime(file.data.type) !== mime) {
    return failure(409);
  }
  const bytes = Buffer.from(await file.data.arrayBuffer());
  if (!matchesAudioContainer(bytes, mime)) return failure(409);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (authenticatedWriteEnabled()) {
    try {
      if (!await hasGate1CommittedAudioReceipt(client, scope, sha)) return failure(409);
    } catch {
      return failure(503);
    }
  }
  const { data, error } = await service.rpc("confirm_gate1_voice_answer", {
    supplied_owner_id: owner, supplied_session_id: answer.sessionId, supplied_question_id: answer.guideQuestionId,
    supplied_audio_id: answer.audioObjectId, supplied_answer_id: answer.answerId,
    supplied_duration_ms: answer.durationMs, supplied_sha256: "\\x" + sha,
    ...(answer.replaceAnswerId ? { supplied_replace_answer_id: answer.replaceAnswerId } : {}),
  });
  const outcome = RecordAnswerResponseSchema.safeParse(data);
  if (error || !outcome.success) return audioFailure(error);
  return reply(200, outcome.data);
}
