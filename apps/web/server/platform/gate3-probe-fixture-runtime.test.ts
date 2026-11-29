import type { LLMProvider } from "@envoi-labs/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gate3ProbeFixtureConfig, runGate3ProbeFixtureEvent } from "./gate3-probe-fixture-runtime";
import { uploadReceiptEvent } from "./gate3-probe-wake";

const answerId = "a9720000-0000-4000-8000-000000000005";
const sessionId = "a9720000-0000-4000-8000-000000000004";
const authUserId = "90300000-0000-4000-8000-000000000001";

function localFixture() {
  vi.stubEnv("ENVOI_GATE3_PROBE_DISPATCH_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "1");
  vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
  vi.stubEnv("INNGEST_DEV", "1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fictional-only");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL_ENV", "");
}

afterEach(() => vi.unstubAllEnvs());

describe("local-only probe fixture assembly", () => {
  it("rejects preview, production and partial flag combinations", () => {
    localFixture();
    expect(gate3ProbeFixtureConfig(process.env)).not.toBeNull();
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("ENVOI_GATE3_PROBE_FIXTURE_REPLAY", "0");
    expect(gate3ProbeFixtureConfig(process.env)).toBeNull();
  });

  it("does not call a provider on denied or stale saved answers", async () => {
    localFixture();
    const generate = vi.fn();
    const provider = { generate } as unknown as LLMProvider;
    const call = vi.fn().mockResolvedValue({ data: null, error: null });
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, provider)).toBe("stale");
    expect(call).toHaveBeenCalledWith("read_gate3_probe_ready_answer",
      { supplied_answer_id: answerId });
    expect(generate).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({ data: { answerId, sessionId, authUserId }, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    expect(await runGate3ProbeFixtureEvent({ name: uploadReceiptEvent,
      data: { answerId } }, call, provider)).toBe("stale");
    expect(generate).not.toHaveBeenCalled();
  });
});
