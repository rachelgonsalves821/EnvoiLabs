import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audioBucket, confirmVoiceAnswer, maxAudioBytes, startAudioUpload, writeReservedAudio } from "./private-audio";

const auth = vi.hoisted(() => ({ requestSession: vi.fn(), trustedClient: vi.fn() }));
const authority = vi.hoisted(() => ({ issueGate1AudioWriteTicket: vi.fn() }));
vi.mock("../auth/supabase", async (importOriginal) => ({ ...await importOriginal<typeof import("../auth/supabase")>(), ...auth }));
vi.mock("./gate1-audio-write-authority", async (importOriginal) => ({
  ...await importOriginal<typeof import("./gate1-audio-write-authority")>(), ...authority,
}));

const origin = "https://preview.example";
const path = "/api/respondent/answers/upload";
const sessionId = "11111111-1111-4111-8111-111111111111";
const guideQuestionId = "22222222-2222-4222-8222-222222222222";
const audioObjectId = "33333333-3333-4333-8333-333333333333";
const ownerId = "44444444-4444-4444-8444-444444444444";
const ticketId = "55555555-5555-4555-8555-555555555555";
const mime = "audio/webm";
const sample = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00);
const reservation = { data: { bytes: sample.length, mime, ownerId }, error: null };
const start = { data: { audioObjectId, expiresAt: "2026-11-30T00:00:00.000Z" }, error: null };
const pathIds = { sessionId, guideQuestionId, audioObjectId };
const scope = { supplied_session_id: sessionId, supplied_question_id: guideQuestionId, supplied_audio_id: audioObjectId };
const objectPath = sessionId + "/" + audioObjectId;
const digest = createHash("sha256").update(sample).digest("hex");

function fixture() {
  const rpc = vi.fn().mockImplementation(async (name: string) =>
    name === "read_gate1_audio_write_receipt" ? { data: false, error: null } : reservation);
  const upload = vi.fn().mockResolvedValue({ data: { path: sessionId + "/" + audioObjectId }, error: null });
  const download = vi.fn().mockResolvedValue({ data: new Blob([sample], { type: mime }), error: null });
  const storage = vi.fn().mockReturnValue({ upload, download });
  const serviceRpc = vi.fn().mockResolvedValue({ data: null, error: null });
  const getClaims = vi.fn().mockResolvedValue({ data: { claims: { sub: ownerId } }, error: null });
  const client = { auth: { getClaims }, rpc, storage: { from: vi.fn() } };
  authority.issueGate1AudioWriteTicket.mockResolvedValue(ticketId);
  auth.trustedClient.mockReturnValue({ rpc: serviceRpc, storage: { from: storage } });
  auth.requestSession.mockReturnValue({
    client,
    commit: (response: Response) => response,
  });
  return { client, download, getClaims, rpc, serviceRpc, storage, upload };
}

function grantReceipt(ports: ReturnType<typeof fixture>) {
  ports.rpc.mockImplementation(async (name: string) => name === "read_gate1_audio_write_receipt"
    ? { data: true, error: null } : reservation);
}

function put(body = sample, headers: Record<string, string> = {}, params = new URLSearchParams(pathIds)) {
  return new NextRequest(origin + path + "?" + params.toString(), {
    method: "PUT", body, headers: { origin, "content-type": mime, ...headers },
  });
}

function post() {
  return new NextRequest(origin + path, {
    method: "POST",
    body: JSON.stringify({ sessionId, guideQuestionId, bytes: sample.length, mime }),
    headers: { origin, "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ENVOI_APP_ORIGIN", origin);
  vi.stubEnv("ENVOI_GATE1_AUTHENTICATED_AUDIO_WRITE", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("consent-checked Gate 1 audio upload", () => {
  it("reserves a same-origin write URL without issuing a provider bearer", async () => {
    const ports = fixture();
    ports.rpc.mockResolvedValueOnce(start);
    const response = await startAudioUpload(post());
    expect(response.status).toBe(200);
    const result = await response.json();
    const target = new URL(result.uploadUrl);
    expect(target.origin + target.pathname).toBe(origin + path);
    expect(Object.fromEntries(target.searchParams)).toEqual(pathIds);
    expect(auth.trustedClient).not.toHaveBeenCalled();
  });

  it("uses the existing signed reservation when the feature is off", async () => {
    vi.stubEnv("ENVOI_GATE1_AUTHENTICATED_AUDIO_WRITE", "0");
    const ports = fixture();
    ports.rpc.mockResolvedValueOnce(start);
    const signedUrl = "https://storage.example/upload?token=test-fixture";
    const createSignedUploadUrl = vi.fn().mockResolvedValue({ data: { signedUrl }, error: null });
    auth.trustedClient.mockReturnValue({ storage: { from: () => ({ createSignedUploadUrl }) } });
    const response = await startAudioUpload(post());
    expect(response.status).toBe(200);
    expect((await response.json()).uploadUrl).toBe(signedUrl);
    expect(createSignedUploadUrl).toHaveBeenCalledExactlyOnceWith(sessionId + "/" + audioObjectId, { upsert: false });
    expect((await writeReservedAudio(put())).status).toBe(404);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("authenticates before authorizing exact bytes for a trusted no-upsert write", async () => {
    const ports = fixture();
    const response = await writeReservedAudio(put());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(ports.rpc).toHaveBeenCalledTimes(2);
    expect(ports.rpc).toHaveBeenNthCalledWith(2, "read_gate1_audio_reservation", scope);
    expect(authority.issueGate1AudioWriteTicket).toHaveBeenCalledExactlyOnceWith(scope, ownerId, sample.length, mime, digest);
    expect(ports.rpc.mock.invocationCallOrder[1]).toBeLessThan(authority.issueGate1AudioWriteTicket.mock.invocationCallOrder[0]!);
    expect(ports.storage).toHaveBeenCalledExactlyOnceWith(audioBucket);
    expect(ports.upload).toHaveBeenCalledExactlyOnceWith(objectPath, Buffer.from(sample), {
      contentType: mime, upsert: false, metadata: { gate1WriteTicket: ticketId, gate1Sha256: digest },
    });
    expect(ports.client.storage.from).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ ok: true });
  });

  it("denies an outstanding reservation after withdrawal before reading the request body", async () => {
    const ports = fixture();
    ports.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514" } });
    const request = put();
    expect((await writeReservedAudio(request)).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("denies withdrawal during the body read at the second authorization check", async () => {
    const ports = fixture();
    ports.rpc.mockResolvedValueOnce(reservation).mockResolvedValueOnce({ data: null, error: { code: "23514" } });
    expect((await writeReservedAudio(put())).status).toBe(403);
    expect(ports.rpc).toHaveBeenCalledTimes(2);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("preserves final Storage denial and returns a separate response for an existing immutable object", async () => {
    const ports = fixture();
    ports.upload.mockResolvedValueOnce({ data: null, error: { status: 403, statusCode: "AccessDenied" } })
      .mockResolvedValueOnce({ data: null, error: { status: 409, statusCode: "ResourceAlreadyExists" } })
      .mockResolvedValueOnce({ data: null, error: { status: 400, statusCode: "409", message: "The resource already exists" } })
      .mockResolvedValueOnce({ data: null, error: { status: 400, statusCode: "409", message: "Unrelated conflict" } });
    expect((await writeReservedAudio(put())).status).toBe(403);
    expect((await writeReservedAudio(put())).status).toBe(409);
    expect((await writeReservedAudio(put())).status).toBe(409);
    expect((await writeReservedAudio(put())).status).toBe(503);
    expect(ports.download).not.toHaveBeenCalled();
  });

  it("recovers a prior committed write when the issuer returns no second ticket", async () => {
    const ports = fixture();
    grantReceipt(ports);
    authority.issueGate1AudioWriteTicket.mockResolvedValue(null);
    expect((await writeReservedAudio(put())).status).toBe(200);
    expect(ports.rpc).toHaveBeenNthCalledWith(3, "read_gate1_audio_write_receipt", { ...scope, supplied_sha256: digest });
    expect(ports.rpc).toHaveBeenNthCalledWith(4, "read_gate1_audio_write_receipt", { ...scope, supplied_sha256: digest });
    expect(ports.download).toHaveBeenCalledExactlyOnceWith(objectPath);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("recovers a lost upload acknowledgement only after receipt and exact byte readback", async () => {
    const ports = fixture();
    grantReceipt(ports);
    ports.upload.mockRejectedValueOnce(new Error("synthetic response interruption"));
    expect((await writeReservedAudio(put())).status).toBe(200);
    expect(ports.download).toHaveBeenCalledExactlyOnceWith(objectPath);
  });

  it("denies a null ticket with no committed receipt without downloading", async () => {
    const ports = fixture();
    authority.issueGate1AudioWriteTicket.mockResolvedValue(null);
    expect((await writeReservedAudio(put())).status).toBe(403);
    expect(ports.download).not.toHaveBeenCalled();
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("keeps a duplicate conflict when the saved file has different bytes", async () => {
    const ports = fixture();
    grantReceipt(ports);
    ports.upload.mockResolvedValue({ data: null, error: { statusCode: "ResourceAlreadyExists" } });
    const changed = Uint8Array.from(sample);
    changed[changed.length - 1] = 1;
    ports.download.mockResolvedValue({ data: new Blob([changed], { type: mime }), error: null });
    expect((await writeReservedAudio(put())).status).toBe(409);
    expect(ports.download).toHaveBeenCalledExactlyOnceWith(objectPath);
  });

  it("denies a recovered acknowledgement if consent changed during readback", async () => {
    const ports = fixture();
    authority.issueGate1AudioWriteTicket.mockResolvedValue(null);
    ports.rpc.mockResolvedValueOnce(reservation).mockResolvedValueOnce(reservation)
      .mockResolvedValueOnce({ data: true, error: null });
    expect((await writeReservedAudio(put())).status).toBe(403);
    expect(ports.download).toHaveBeenCalledExactlyOnceWith(objectPath);
  });

  it("requires a current receipt for the downloaded digest before attempting confirmation", async () => {
    const ports = fixture();
    const actor = ports.client as unknown as Parameters<typeof confirmVoiceAnswer>[0];
    const response = await confirmVoiceAnswer(actor, {
      kind: "voice", ...pathIds, answerId: ticketId, durationMs: 1000,
    });
    expect(response.status).toBe(409);
    expect(ports.rpc).toHaveBeenCalledWith("read_gate1_audio_write_receipt", { ...scope, supplied_sha256: digest });
    expect(ports.serviceRpc).not.toHaveBeenCalled();
  });

  it("rejects another origin and repeated reservation parameters before loading the session", async () => {
    const ports = fixture();
    expect((await writeReservedAudio(put(sample, { origin: "https://other.example" }))).status).toBe(403);
    const repeated = new URLSearchParams(pathIds);
    repeated.append("audioObjectId", ownerId);
    expect((await writeReservedAudio(put(sample, {}, repeated))).status).toBe(400);
    expect(ports.getClaims).not.toHaveBeenCalled();
  });

  it("requires a session and conceals an unrelated reservation before accepting bytes", async () => {
    const ports = fixture();
    ports.getClaims.mockResolvedValueOnce({ data: null, error: null });
    const anon = put();
    expect((await writeReservedAudio(anon)).status).toBe(401);
    expect(anon.bodyUsed).toBe(false);
    ports.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect((await writeReservedAudio(put())).status).toBe(404);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("rejects the wrong MIME, a false size, truncated or excess bytes, and invalid container magic", async () => {
    const ports = fixture();
    expect((await writeReservedAudio(put(sample, { "content-type": "audio/wav" }))).status).toBe(415);
    expect((await writeReservedAudio(put(sample, { "content-length": "100" }))).status).toBe(400);
    expect((await writeReservedAudio(put(sample.slice(0, -1)))).status).toBe(400);
    expect((await writeReservedAudio(put(Uint8Array.of(...sample, 0)))).status).toBe(400);
    expect((await writeReservedAudio(put(new Uint8Array(sample.length)))).status).toBe(400);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it("accepts the existing 20 MiB application limit for a valid authorized recording", async () => {
    const ports = fixture();
    ports.rpc.mockResolvedValue({ data: { ...reservation.data, bytes: maxAudioBytes }, error: null });
    const body = new Uint8Array(maxAudioBytes);
    body.set(sample);
    expect((await writeReservedAudio(put(body))).status).toBe(200);
    expect(ports.upload.mock.calls[0]?.[1].byteLength).toBe(maxAudioBytes);
  });
});
