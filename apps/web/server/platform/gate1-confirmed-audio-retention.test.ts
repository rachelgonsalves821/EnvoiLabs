import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import {
  gate1ConfirmedAudioRetentionEnabled,
  gate1ConfirmedAudioRetentionFunction,
} from "../../inngest/platform/gate1-confirmed-audio-retention";

const enabled = { ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_ENABLED: "1" };
const preview = {
  ...enabled,
  VERCEL_ENV: "preview",
  ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_PREVIEW_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
};

describe("Gate 1 confirmed audio retention schedule", () => {
  it("opts in on preview or local Inngest development only", () => {
    expect(gate1ConfirmedAudioRetentionEnabled(preview)).toBe(true);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...enabled, NODE_ENV: "development", INNGEST_DEV: "1" })).toBe(true);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, VERCEL_ENV: "production" })).toBe(false);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, INNGEST_DEV: "1" })).toBe(false);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_ENABLED: "true" })).toBe(false);
    expect(gate1ConfirmedAudioRetentionEnabled({ VERCEL_ENV: "preview" })).toBe(false);
  });

  it("requires the preview to use the exact separately approved Supabase project", () => {
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, SUPABASE_URL: "https://tsrqponmlkjihgfedcba.supabase.co" })).toBe(false);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, SUPABASE_URL: `${preview.SUPABASE_URL}/` })).toBe(false);
    expect(gate1ConfirmedAudioRetentionEnabled({ ...preview, ENVOI_GATE1_CONFIRMED_AUDIO_CLEANUP_PREVIEW_PROJECT_REF: undefined })).toBe(false);
  });

  it("does not register or initialize cleanup when disabled", () => {
    const client = new Inngest({ id: "retention-test", isDev: true });
    const register = vi.spyOn(client, "createFunction");
    const cleanup = vi.fn();
    expect(gate1ConfirmedAudioRetentionFunction(client, {}, cleanup)).toBeNull();
    expect(register).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("only runs from the scheduled timer and emits the worker's counts", async () => {
    const client = new Inngest({ id: "retention-test", isDev: true });
    const register = vi.spyOn(client, "createFunction");
    const claim = vi.fn().mockResolvedValue({ data: [], error: null });
    const cleanup = vi.fn(() => ({ claim, remove: vi.fn(), exists: vi.fn(), finish: vi.fn() }));
    expect(gate1ConfirmedAudioRetentionFunction(client, preview, cleanup)).not.toBeNull();
    const handler: unknown = register.mock.calls[0]?.[1];
    if (typeof handler !== "function") throw new Error("Missing retention schedule handler");
    const run = vi.fn((_name: string, operation: () => unknown) => operation());

    await expect(handler({ event: { name: "envoi/manual" }, step: { run } })).rejects.toThrow("scheduled trigger");
    expect(cleanup).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    await expect(handler({ event: { name: "inngest/scheduled.timer" }, step: { run } })).resolves.toEqual({
      claimed: 0, verified: 0, pending: 0,
    });
    expect(run).toHaveBeenCalledExactlyOnceWith("remove-retired-confirmed-audio", expect.any(Function));
    expect(claim).toHaveBeenCalledExactlyOnceWith(50);
  });
});
