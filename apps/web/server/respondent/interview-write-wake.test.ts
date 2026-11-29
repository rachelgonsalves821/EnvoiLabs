import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ rpc: vi.fn(), confirmVoice: vi.fn() }));
vi.mock("../auth/supabase", () => ({
  appOrigin: () => "http://localhost",
  privateHeaders: { "Cache-Control": "private, no-store" },
  requestSession: () => ({ client: {
    auth: { getClaims: async () => ({ data: { claims: { sub:
      "90300000-0000-4000-8000-000000000001" } }, error: null }) },
    rpc: fixture.rpc,
  }, commit: (response: Response) => response }),
}));
vi.mock("./private-audio", () => ({
  confirmVoiceAnswer: fixture.confirmVoice,
}));

import { createRecordAnswerHandler } from "./interview-write";

const answerId = "a9720000-0000-4000-8000-000000000005";
const sessionId = "a9720000-0000-4000-8000-000000000004";
const guideQuestionId = "a9720000-0000-4000-8000-000000000006";
const response = { answer: { id: answerId, sessionId, guideQuestionId,
  createdAt: "2026-11-29T18:00:00.000Z", updatedAt: "2026-11-29T18:00:00.000Z",
  kind: "text", probeId: null, durationMs: null, sequence: 1 } };
const request = () => new Request("http://localhost/api/respondent/answers/record", {
  method: "POST", headers: { "content-type": "application/json",
    origin: "http://localhost" },
  body: JSON.stringify({ kind: "text", sessionId, guideQuestionId, answerId,
    text: "Fictional lunch answer." }),
}) as NextRequest;
const voiceRequest = () => new Request("http://localhost/api/respondent/answers/record", {
  method: "POST", headers: { "content-type": "application/json",
    origin: "http://localhost" },
  body: JSON.stringify({ kind: "voice", sessionId, guideQuestionId, answerId,
    audioObjectId: "a9720000-0000-4000-8000-000000000007", durationMs: 900 }),
}) as NextRequest;

afterEach(() => { vi.unstubAllEnvs(); fixture.rpc.mockReset();
  fixture.confirmVoice.mockReset(); });

describe("saved-answer queue boundary", () => {
  it("fails before saving when the local fixture has no queue", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    expect((await createRecordAnswerHandler()(request())).status).toBe(503);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("returns a retryable response after a saved answer when enqueue fails", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    fixture.rpc.mockResolvedValue({ data: response, error: null });
    const send = vi.fn().mockRejectedValueOnce(new Error("fictional queue outage"))
      .mockResolvedValueOnce(undefined);
    const record = createRecordAnswerHandler(send);
    expect((await record(request())).status).toBe(503);
    expect((await record(request())).status).toBe(200);
    expect(fixture.rpc).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
  });

  it("retries one confirmed voice answer ID after a queue outage", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    fixture.confirmVoice.mockResolvedValue(Response.json({ answer: {
      ...response.answer, kind: "voice", durationMs: 900,
    } }));
    const send = vi.fn().mockRejectedValueOnce(new Error("fictional queue outage"))
      .mockResolvedValueOnce(undefined);
    const record = createRecordAnswerHandler(send);
    expect((await record(voiceRequest())).status).toBe(503);
    expect((await record(voiceRequest())).status).toBe(200);
    expect(fixture.confirmVoice).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });
});
