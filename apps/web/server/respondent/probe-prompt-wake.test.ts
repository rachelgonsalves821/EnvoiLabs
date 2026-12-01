import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../auth/supabase", () => ({
  appOrigin: () => "http://localhost",
  privateHeaders: { "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer" },
  requestSession: () => ({ client: { auth: { getClaims: async () => ({
    data: { claims: { sub: "90300000-0000-4000-8000-000000000001" } }, error: null,
  }) } }, commit: (response: Response) => response }),
  trustedClient: () => ({ rpc: fixture.rpc }),
}));

import { createRecordProbeUploadClockHandler } from "./probe-prompt";
import { sendUploadReceiptWorkerEvents } from
  "../platform/gate3-probe-wake";
import { armNextGate3ProbeHold, awaitGate3ProbeAfterSend,
  gate3ProbeHoldStatus, noteGate3ProbeWorkerOutcome,
  releaseGate3ProbeHold } from "../platform/gate3-probe-race-fixture";

const answerId = "a9720000-0000-4000-8000-000000000005";
const body = { answerId,
  browserClockOriginId: "a9720000-0000-4000-8000-000000000007",
  browserUploadConfirmedAtMs: 1200, browserUploadKind: "text_save_response" };
const request = () => new Request("http://localhost/api/respondent/probes/upload-clock", {
  method: "POST", headers: { "content-type": "application/json",
    origin: "http://localhost" },
  body: JSON.stringify(body),
}) as NextRequest;

afterEach(() => { vi.unstubAllEnvs(); fixture.rpc.mockReset(); });

describe("clock receipt to fictional probe wake", () => {
  it("sends both stable local worker identities after the durable receipt", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    fixture.rpc.mockResolvedValue({ data: "recorded", error: null });
    const batch = vi.fn(async (events: unknown) => {
      expect(events).toHaveLength(2);
      expect(fixture.rpc).toHaveBeenCalledTimes(batch.mock.calls.length);
      expect(fixture.rpc.mock.calls.at(-1)?.[0])
        .toBe("record_gate3_probe_upload_clock");
    });
    const handler = createRecordProbeUploadClockHandler((event) =>
      sendUploadReceiptWorkerEvents(event.data.answerId, batch));
    expect((await handler(request())).status).toBe(200);
    expect((await handler(request())).status).toBe(200);
    expect(batch).toHaveBeenCalledTimes(2);
    expect(batch.mock.calls[0]?.[0]).toEqual(batch.mock.calls[1]?.[0]);
    expect(batch.mock.calls[0]?.[0]).toEqual([
      { id: `gate1-answer-clock-receipted:${answerId}`,
        name: "envoi/gate1.answer-saved", data: { answerId } },
      { id: `gate3-probe-upload-receipted:${answerId}`,
        name: "envoi/gate3.probe-upload-receipted", data: { answerId } },
    ]);
  });
  it("retries one saved clock and event ID after enqueue failure, then closes a late retry", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    fixture.rpc.mockResolvedValueOnce({ data: "recorded", error: null })
      .mockResolvedValueOnce({ data: "recorded", error: null })
      .mockResolvedValueOnce({ data: "stale", error: null });
    const send = vi.fn().mockRejectedValueOnce(new Error("fictional queue outage"))
      .mockResolvedValueOnce(undefined);
    const handler = createRecordProbeUploadClockHandler(send);
    expect((await handler(request())).status).toBe(503);
    expect((await handler(request())).status).toBe(200);
    expect((await handler(request())).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
    expect(send.mock.calls[0]?.[0]).toEqual({
      id: `gate3-probe-upload-receipted:${answerId}`,
      name: "envoi/gate3.probe-upload-receipted", data: { answerId },
    });
    expect(fixture.rpc).toHaveBeenCalledTimes(3);
    expect(fixture.rpc.mock.calls.every((call) => call[0] ===
      "record_gate3_probe_upload_clock")).toBe(true);
  });

  it("does not record a clock when the scheduler is absent", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    expect((await createRecordProbeUploadClockHandler()(request())).status).toBe(503);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("waits after durable clock persistence before sending a fictional event", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    fixture.rpc.mockResolvedValue({ data: "recorded", error: null });
    let release!: () => void;
    const hold = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const send = vi.fn().mockResolvedValue(undefined);
    const pending = createRecordProbeUploadClockHandler(send, hold)(request());
    await vi.waitFor(() => expect(hold).toHaveBeenCalledWith(answerId));
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    release();
    expect((await pending).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("reports a late accepted send separately from the timed-out request", async () => {
    vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "1");
    vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
    vi.stubEnv("INNGEST_DEV", "1");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fictional-only");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:3100");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_FIXTURE", "1");
    vi.stubEnv("ENVOI_GATE3_PROBE_RACE_SECRET",
      "fictional_local_race_secret_32_chars_only");
    fixture.rpc.mockResolvedValue({ data: "recorded", error: null });
    const token = armNextGate3ProbeHold("afterSend")!;
    let finishSend!: () => void;
    const sendFinished = new Promise<void>((resolve) => { finishSend = resolve; });
    const send = vi.fn(async (event: { data: { answerId: string } }) => {
      await awaitGate3ProbeAfterSend(event.data.answerId);
      finishSend();
    });
    expect((await createRecordProbeUploadClockHandler(send)(request())).status)
      .toBe(503);
    expect(send).toHaveBeenCalledTimes(1);
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "held",
      stage: "afterSend", answerId, workerOutcomes: [], workerCompletions: 0 });
    noteGate3ProbeWorkerOutcome(answerId, "stale");
    expect(gate3ProbeHoldStatus(token)?.workerOutcomes).toEqual(["stale"]);
    expect(releaseGate3ProbeHold(token, answerId)).toBe(true);
    await sendFinished;
  });
});
