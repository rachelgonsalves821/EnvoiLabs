import { describe, expect, it, vi } from "vitest";
import { createScopingHttpPort, ScopingBrowserController,
  readScopingDraft, type ScopingBrowserPort } from "../src/scoping-browser-port.js";
import { sizingPushback } from "../src/scoping-flow.js";
import { type VersionedScopingDraft } from "../src/scoping-draft-service.js";

const draftId = "11111111-1111-4111-8111-111111111111";
const turnId = "22222222-2222-4222-8222-222222222222";
const first: VersionedScopingDraft = { draftId, version: 0,
  state: { stage: "decision", brief: {} } };
const second: VersionedScopingDraft = { draftId, version: 1,
  state: { stage: "hypotheses", brief: { decision: "Which fee should we test?" } } };

describe("versioned scoping browser boundary", () => {
  it("does not advance a prompt until the saved receipt arrives; failed save remains visible", async () => {
    let finish!: (value: Awaited<ReturnType<ScopingBrowserPort["save"]>>) => void;
    const port: ScopingBrowserPort = { load: async () => first,
      save: () => new Promise((resolve) => { finish = resolve; }) };
    const controller = new ScopingBrowserController(port);
    expect(await controller.resume(draftId)).toBe(true);
    const pending = controller.submit("Which fee?", turnId);
    expect(controller.getState()).toEqual({ draft: first, status: "saving" });
    expect(await controller.submit("Different", turnId)).toBeNull();
    finish({ kind: "unavailable" });
    expect(await pending).toBeNull();
    expect(controller.getState()).toEqual({ draft: first, status: "unavailable" });
  });

  it("resumes the latest saved version after reload and rejects stale or malformed receipts", async () => {
    const port: ScopingBrowserPort = { load: async () => second,
      save: async () => ({ kind: "stale" }) };
    const controller = new ScopingBrowserController(port);
    expect(await controller.resume(draftId)).toBe(true);
    expect(controller.getState().draft).toEqual(second);
    expect(await controller.submit("Fees matter\nSpeed matters", turnId)).toBeNull();
    expect(controller.getState()).toEqual({ draft: second, status: "stale" });
    port.save = async () => ({ kind: "stored", draft: { ...second, version: 3 },
      announcement: "Added hypotheses" });
    expect(await controller.submit("Fees matter\nSpeed matters", turnId)).toBeNull();
    expect(controller.getState().draft).toEqual(second);
  });

  it("accepts an exact duplicate receipt once and keeps sizing pushback at the same version", async () => {
    const port: ScopingBrowserPort = { load: async () => first,
      save: async () => ({ kind: "duplicate", draft: second, announcement: "Added decision" }) };
    const controller = new ScopingBrowserController(port);
    await controller.resume(draftId);
    expect(sizingPushback("What percent would pay?")).toMatch(/cannot estimate/u);
    expect(controller.getState().draft?.version).toBe(0);
    expect(await controller.submit("Which fee?", turnId)).toBe("Added decision");
    expect(controller.getState().draft).toEqual(second);
  });

  it("recovers a committed turn after a lost response by retrying the same ID", async () => {
    let calls = 0;
    const port: ScopingBrowserPort = { load: async () => first,
      save: async ({ turnId: received }) => {
        expect(received).toBe(turnId);
        return ++calls === 1 ? { kind: "unavailable" } :
          { kind: "duplicate", draft: second, announcement: "Added decision" };
      } };
    const controller = new ScopingBrowserController(port);
    await controller.resume(draftId);
    expect(await controller.submit("Which fee?", turnId)).toBeNull();
    expect(controller.getState().draft).toEqual(first);
    expect(await controller.submit("Which fee?", turnId)).toBe("Added decision");
    expect(controller.getState().draft).toEqual(second);
  });

  it("posts only answer, version and turn identity with private no-store reads", async () => {
    const fetcher = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "POST") return new Response(JSON.stringify({ kind: "stored",
        draft: second, announcement: "Added decision" }), {
        headers: { "cache-control": "private, no-store" },
      });
      return new Response(JSON.stringify(first), { headers: { "cache-control": "private, no-store" } });
    });
    const port = createScopingHttpPort("https://local.example", fetcher as typeof fetch);
    expect(await port.load(draftId)).toEqual(first);
    expect((await port.save({ draftId, expectedVersion: 0, turnId,
      answer: "Which fee?" })).kind).toBe("stored");
    const request = fetcher.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({ expectedVersion: 0, turnId,
      answer: "Which fee?" });
    expect(String(request.body)).not.toMatch(/briefPatch|price|researcherId/u);
    expect(request.cache).toBe("no-store");
  });

  it("withholds unsafe cache headers and changed-duplicate server denial", async () => {
    const fetcher = vi.fn(async (_url: URL, init?: RequestInit) => init?.method === "POST"
      ? new Response(null, { status: 403 })
      : new Response(JSON.stringify(first), { headers: { "cache-control": "public" } }));
    const port = createScopingHttpPort("https://local.example", fetcher as typeof fetch);
    expect(await port.load(draftId)).toBeNull();
    expect(await port.save({ draftId, expectedVersion: 0, turnId,
      answer: "Changed bytes" })).toEqual({ kind: "denied" });
  });

  it("refuses extra draft fields, missing brief and a different draft identity", () => {
    expect(readScopingDraft({ ...first, privateModelText: "fictional secret" }, draftId)).toBeNull();
    expect(readScopingDraft({ ...first, state: { stage: "decision" } }, draftId)).toBeNull();
    expect(readScopingDraft(first, turnId)).toBeNull();
  });

  it("ignores an older reload response after a later current read", async () => {
    let release!: (draft: VersionedScopingDraft) => void;
    let loads = 0;
    const port: ScopingBrowserPort = { load: async () => ++loads === 1
      ? new Promise((resolve) => { release = resolve; }) : second,
    save: async () => ({ kind: "denied" }) };
    const controller = new ScopingBrowserController(port);
    const older = controller.resume(draftId);
    expect(await controller.resume(draftId)).toBe(true);
    release(first);
    expect(await older).toBe(false);
    expect(controller.getState().draft).toEqual(second);
  });

  it("ignores a pending reload that finishes after a save begins", async () => {
    let release!: (draft: VersionedScopingDraft) => void;
    let loads = 0;
    const port: ScopingBrowserPort = { load: async () => ++loads === 1
      ? first : new Promise((resolve) => { release = resolve; }),
    save: async () => ({ kind: "stored", draft: second, announcement: "Added decision" }) };
    const controller = new ScopingBrowserController(port);
    await controller.resume(draftId);
    const pendingRead = controller.resume(draftId);
    expect(await controller.submit("Which fee?", turnId)).toBe("Added decision");
    release(first);
    expect(await pendingRead).toBe(false);
    expect(controller.getState().draft).toEqual(second);
  });

  it("withholds a port response for a different draft on resume", async () => {
    const port: ScopingBrowserPort = { load: async () => ({ ...first, draftId: turnId }),
      save: async () => ({ kind: "denied" }) };
    const controller = new ScopingBrowserController(port);
    expect(await controller.resume(draftId)).toBe(false);
    expect(controller.getState()).toEqual({ draft: null, status: "unavailable" });
  });
});
