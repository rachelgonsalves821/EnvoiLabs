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
});
