import { describe, expect, it, vi } from "vitest";
import { createGate1ConfirmedAudioStoragePorts, runGate1ConfirmedAudioCleanup } from "./gate1-confirmed-audio-cleanup";

const session = "11111111-1111-4111-8111-111111111111";
const object = "22222222-2222-4222-8222-222222222222";
const lease = "33333333-3333-4333-8333-333333333333";
const claim = { audio_object_id: object, lease_id: lease, storage_path: session + "/" + object };

function ports() {
  return {
    claim: vi.fn().mockResolvedValue({ data: [claim], error: null }),
    remove: vi.fn().mockResolvedValue({ error: null }),
    exists: vi.fn().mockResolvedValue({ data: false, error: null }),
    finish: vi.fn().mockResolvedValue({ data: true, error: null }),
  };
}

describe("Gate 1 confirmed private audio cleanup", () => {
  it("finishes the exact claim after Storage verifies absence", async () => {
    const cleanup = ports();
    const calls: string[] = [];
    cleanup.remove.mockImplementation(async () => {
      calls.push("remove");
      return { error: null };
    });
    cleanup.exists.mockImplementation(async () => {
      calls.push("read");
      return { data: false, error: null };
    });
    cleanup.finish.mockImplementation(async () => {
      calls.push("finish");
      return { data: true, error: null };
    });
    await expect(runGate1ConfirmedAudioCleanup(cleanup)).resolves.toEqual({ claimed: 1, verified: 1, pending: 0 });
    expect(calls).toEqual(["remove", "read", "finish"]);
    expect(cleanup.claim).toHaveBeenCalledExactlyOnceWith(50);
    expect(cleanup.remove).toHaveBeenCalledExactlyOnceWith(claim.storage_path);
    expect(cleanup.exists).toHaveBeenCalledExactlyOnceWith(claim.storage_path);
    expect(cleanup.finish).toHaveBeenCalledExactlyOnceWith(claim);
  });

  it.each([
    { claims: [{ ...claim, lease_id: lease + "\n" }] },
    { claims: [{ ...claim, audio_object_id: lease }] },
    { claims: [{ ...claim, storage_path: "another-bucket/" + claim.storage_path }] },
    { claims: [claim, claim] },
    { claims: Array.from({ length: 51 }, () => claim) },
  ])("rejects invalid or duplicate claims before touching Storage", async ({ claims }) => {
    const cleanup = ports();
    cleanup.claim.mockResolvedValueOnce({ data: claims, error: null });
    await expect(runGate1ConfirmedAudioCleanup(cleanup)).rejects.toThrow(/^Gate 1 confirmed audio claims failed\.$/);
    expect(cleanup.remove).not.toHaveBeenCalled();
    expect(cleanup.finish).not.toHaveBeenCalled();
  });

  it.each([
    { data: true, error: null },
    { data: false, error: new Error("Access denied") },
    { data: null, error: null },
  ])("retains the claim when Storage absence is unverified", async (response) => {
    const cleanup = ports();
    cleanup.exists.mockResolvedValueOnce(response);
    await expect(runGate1ConfirmedAudioCleanup(cleanup)).resolves.toEqual({ claimed: 1, verified: 0, pending: 1 });
    expect(cleanup.finish).not.toHaveBeenCalled();
  });

  it("retries after loss of the completion lease without treating the old attempt as verified", async () => {
    const cleanup = ports();
    const next = { ...claim, lease_id: "44444444-4444-4444-8444-444444444444" };
    cleanup.claim.mockResolvedValueOnce({ data: [claim], error: null })
      .mockResolvedValueOnce({ data: [next], error: null });
    cleanup.finish.mockResolvedValueOnce({ data: false, error: null });
    cleanup.remove.mockResolvedValueOnce({ error: null })
      .mockRejectedValueOnce(new Error("Already absent"));
    await expect(runGate1ConfirmedAudioCleanup(cleanup)).resolves.toEqual({ claimed: 1, verified: 0, pending: 1 });
    await expect(runGate1ConfirmedAudioCleanup(cleanup)).resolves.toEqual({ claimed: 1, verified: 1, pending: 0 });
    expect(cleanup.finish.mock.calls).toEqual([[claim], [next]]);
  });
});

describe("Gate 1 private Storage deletion port", () => {
  it("checks the exact path and treats empty authorized listings as absence", async () => {
    const bucket = { remove: vi.fn().mockResolvedValue({ error: null }),
      list: vi.fn().mockResolvedValue({ data: [], error: null }) };
    const storage = createGate1ConfirmedAudioStoragePorts(bucket);
    await expect(storage.remove(claim.storage_path)).resolves.toEqual({ error: null });
    expect(bucket.remove).toHaveBeenCalledExactlyOnceWith([claim.storage_path]);
    await expect(storage.exists(claim.storage_path)).resolves.toEqual({ data: false, error: null });
    expect(bucket.list).toHaveBeenCalledExactlyOnceWith(session, { search: object, limit: 2 });
  });

  it("does not interpret listing errors or ambiguous names as verified absence", async () => {
    const bucket = { remove: vi.fn(),
      list: vi.fn()
        .mockResolvedValueOnce({ data: [], error: new Error("Forbidden") })
        .mockResolvedValueOnce({ data: [{ name: object + "-copy" }], error: null })
        .mockResolvedValueOnce({ data: [{ name: object }], error: null }) };
    const storage = createGate1ConfirmedAudioStoragePorts(bucket);
    await expect(storage.exists(claim.storage_path)).resolves.toMatchObject({ data: null, error: expect.any(Error) });
    await expect(storage.exists(claim.storage_path)).resolves.toMatchObject({ data: null, error: expect.any(Error) });
    await expect(storage.exists(claim.storage_path)).resolves.toEqual({ data: true, error: null });
  });
});
