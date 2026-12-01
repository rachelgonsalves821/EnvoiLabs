import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/internal/fixtures/gate3-probe-hold/route";
import { awaitGate3ProbeAfterProvider, awaitGate3ProbeAfterReceipt,
  awaitGate3ProbeAfterSend, awaitGate3ProbeBeforeDispatch,
  noteGate3ProbeWorkerOutcome,
  gate3ProbeHoldStatus } from "./gate3-probe-race-fixture";

const answerId = "a9720000-0000-4000-8000-000000000005";
const otherAnswerId = "a9720000-0000-4000-8000-000000000006";
const secret = "fictional_local_race_secret_32_chars_only";
const path = "http://127.0.0.1:3100/api/internal/fixtures/gate3-probe-hold";

function localFixture() {
  vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "1");
  vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
  vi.stubEnv("INNGEST_DEV", "1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fictional-only");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("ENVOI_APP_ORIGIN", "http://127.0.0.1:3100");
  vi.stubEnv("INNGEST_BASE_URL", "");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("ENVOI_GATE3_PROBE_RACE_FIXTURE", "1");
  vi.stubEnv("ENVOI_GATE3_PROBE_RACE_SECRET", secret);
}

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request(path, { method: "POST", headers: {
    "content-type": "application/json", "x-envoi-fictional-race-secret": secret,
    ...headers }, body: JSON.stringify(body) }) as NextRequest;
}

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("fictional post-receipt probe hold", () => {
  it("is absent without the explicit local gate and secret", async () => {
    expect((await POST(request({ action: "arm" }))).status).toBe(404);
    localFixture();
    expect((await POST(request({ action: "arm" }, {
      "x-envoi-fictional-race-secret": "wrong" }))).status).toBe(404);
    expect((await POST(new Request(path.replace("127.0.0.1", "example.test"), {
      method: "POST", headers: { "content-type": "application/json",
        "x-envoi-fictional-race-secret": secret },
      body: JSON.stringify({ action: "arm" }),
    }) as NextRequest)).status).toBe(404);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await POST(request({ action: "arm" }))).status).toBe(404);
  });

  it("binds one answer ID and holds both receipt and worker until release", async () => {
    localFixture();
    const armed = await POST(request({ action: "arm" }));
    expect(armed.status).toBe(200);
    const { token } = await armed.json() as { token: string };
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "armed",
      stage: "beforeDispatch", answerId: null });
    const receipt = awaitGate3ProbeAfterReceipt(answerId);
    const worker = awaitGate3ProbeBeforeDispatch(answerId);
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "held",
      stage: "beforeDispatch", answerId });
    expect((await GET(new Request(`${path}?token=${token}`, { headers: {
      "x-envoi-fictional-race-secret": secret },
    }) as NextRequest)).status).toBe(200);
    await expect(awaitGate3ProbeBeforeDispatch(otherAnswerId)).resolves.toBeUndefined();
    expect((await POST(request({ action: "release", token,
      answerId: otherAnswerId }))).status).toBe(409);
    expect((await POST(request({ action: "release", token, answerId }))).status).toBe(200);
    await expect(receipt).resolves.toBeUndefined();
    await expect(worker).resolves.toBeUndefined();
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "released",
      stage: "beforeDispatch", answerId });
  });

  it("holds a returned fictional provider result before its decision save", async () => {
    localFixture();
    const armed = await POST(request({ action: "arm", stage: "afterProvider" }));
    const { token } = await armed.json() as { token: string };
    await expect(awaitGate3ProbeBeforeDispatch(answerId)).resolves.toBeUndefined();
    const pending = awaitGate3ProbeAfterProvider(answerId);
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "held",
      stage: "afterProvider", answerId });
    expect((await POST(request({ action: "release", token, answerId }))).status).toBe(200);
    await expect(pending).resolves.toBeUndefined();
  });

  it("records queue acceptance and worker completion before a late send returns", async () => {
    localFixture();
    const armed = await POST(request({ action: "arm", stage: "afterSend" }));
    expect(armed.status).toBe(200);
    const { token } = await armed.json() as { token: string };
    noteGate3ProbeWorkerOutcome(otherAnswerId, "stale");
    noteGate3ProbeWorkerOutcome(answerId, "committed");
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "armed",
      stage: "afterSend", answerId: null, workerOutcomes: [],
      workerCompletions: 0 });
    const lateSend = awaitGate3ProbeAfterSend(answerId);
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "held",
      stage: "afterSend", answerId, workerOutcomes: ["committed"],
      workerCompletions: 1 });
    expect((await POST(request({ action: "release", token, answerId }))).status)
      .toBe(200);
    await expect(lateSend).resolves.toBeUndefined();
  });


  it("fails closed after a bounded abandoned hold", async () => {
    localFixture();
    vi.useFakeTimers();
    const armed = await POST(request({ action: "arm" }));
    const { token } = await armed.json() as { token: string };
    const pending = awaitGate3ProbeAfterReceipt(answerId);
    const denial = expect(pending).rejects.toThrow("Fictional probe hold expired");
    await vi.advanceTimersByTimeAsync(9_000);
    await denial;
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "expired",
      stage: "beforeDispatch", answerId });
    await expect(awaitGate3ProbeBeforeDispatch(answerId))
      .rejects.toThrow("Fictional probe hold expired");
  });

  it("refuses the first answer if an armed hold expires before arrival", async () => {
    localFixture();
    vi.useFakeTimers();
    const armed = await POST(request({ action: "arm" }));
    const { token } = await armed.json() as { token: string };
    await vi.advanceTimersByTimeAsync(9_000);
    expect(gate3ProbeHoldStatus(token)).toEqual({ state: "expired",
      stage: "beforeDispatch", answerId: null });
    await expect(awaitGate3ProbeBeforeDispatch(answerId))
      .rejects.toThrow("Fictional probe hold expired");
    expect((await POST(request({ action: "release", token, answerId }))).status)
      .toBe(409);
  });
});
