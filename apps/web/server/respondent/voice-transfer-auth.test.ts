import { afterEach, describe, expect, it, vi } from "vitest";
import { stageVoiceTake, type VoiceTransfer } from "../../app/(respondent)/r/interviews/[inviteId]/voice-transfer";

const origin = "https://preview.example";
const reservationPath = "/api/respondent/answers/upload";
const sessionId = "11111111-1111-4111-8111-111111111111";
const guideQuestionId = "22222222-2222-4222-8222-222222222222";
const audioObjectId = "33333333-3333-4333-8333-333333333333";
const answerId = "44444444-4444-4444-8444-444444444444";
const blob = new Blob([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3)], { type: "audio/webm" });

function arrangement(uploadUrl: string, status = 200) {
  const transfer: VoiceTransfer = { answerId };
  vi.stubGlobal("window", { location: { origin } });
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ audioObjectId, uploadUrl, expiresAt: new Date(Date.now() + 60000).toISOString() }))
    .mockResolvedValueOnce(new Response(null, { status }));
  vi.stubGlobal("fetch", request);
  return {
    request,
    transfer,
    input: {
      take: { answerId, blob, localUrl: "blob:synthetic", mime: blob.type, durationMs: 1000 },
      transfer, scope: { sessionId, guideQuestionId }, signal: new AbortController().signal,
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("respondent audio transfer credentials", () => {
  it.each([
    [origin + reservationPath, "same-origin"],
    ["https://storage.example" + reservationPath, "omit"],
    [origin + "/other-upload", "omit"],
  ])("sends the expected credentials to %s", async (url, credentials) => {
    const { request, input } = arrangement(url);
    await expect(stageVoiceTake(input)).resolves.toBe(200);
    expect(request).toHaveBeenNthCalledWith(2, new URL(url), expect.objectContaining({
      method: "PUT", credentials, redirect: "error", body: blob,
    }));
  });

  it("leaves an outstanding reservation unuploaded when the consent check denies the write", async () => {
    const { input, transfer, request } = arrangement(origin + reservationPath, 403);
    await expect(stageVoiceTake(input)).resolves.toBe(403);
    expect(request).toHaveBeenCalledTimes(2);
    expect(transfer.reservation?.uploaded).toBe(false);
  });

  it("waits for success from the same-origin endpoint after an upload conflict", async () => {
    const { input, transfer, request } = arrangement(origin + reservationPath, 409);
    await expect(stageVoiceTake(input)).resolves.toBe(409);
    expect(transfer.reservation?.uploaded).toBe(false);
    request.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(stageVoiceTake(input)).resolves.toBe(200);
    expect(transfer.reservation?.uploaded).toBe(true);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("preserves duplicate recovery for an existing provider upload URL", async () => {
    const { input, transfer } = arrangement("https://storage.example" + reservationPath, 409);
    await expect(stageVoiceTake(input)).resolves.toBe(200);
    expect(transfer.reservation?.uploaded).toBe(true);
  });
});
