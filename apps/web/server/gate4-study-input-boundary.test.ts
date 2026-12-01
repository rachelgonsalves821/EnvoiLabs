import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/route";

const calls = vi.hoisted(() => ({ researcher: vi.fn(), trusted: vi.fn(), create: vi.fn() }));

vi.mock("./auth/supabase", () => ({
  appOrigin: () => "https://labs.example.test",
  privateHeaders: { "Cache-Control": "private, no-store" },
  trustedClient: calls.trusted,
}));
vi.mock("./auth/identity", () => ({ getResearcher: calls.researcher }));
vi.mock("@envoi-labs/services/study-draft", () => ({
  createGate1Study: calls.create,
  createMarketplaceStudy: calls.create,
}));

const origin = "https://labs.example.test";
const oversized = JSON.stringify({ title: "x".repeat(128 * 1024) });
beforeEach(() => vi.clearAllMocks());

function request(withLength: boolean) {
  return new NextRequest(`${origin}/api/researcher/studies`, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      ...(withLength ? { "content-length": String(Buffer.byteLength(oversized)) } : {}),
    },
    body: oversized,
  });
}

// Default-off acceptance fixture for the Gate 5-owned route/body cap.
// It is intentionally red on joined source 30e7fe2, which parses before auth.
it.skipIf(process.env.GATE4_STUDY_BODY_NEGATIVE !== "1")(
  "rejects an oversized declared study body before identity and database access", async () => {
    const oversizedRequest = request(true);
    expect(oversizedRequest.headers.get("content-length"))
      .toBe(String(Buffer.byteLength(oversized)));
    const response = await POST(oversizedRequest);
    expect([400, 413]).toContain(response.status);
    expect(calls.researcher).not.toHaveBeenCalled();
    expect(calls.trusted).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
  },
);

it.skipIf(process.env.GATE4_STUDY_BODY_NEGATIVE !== "1")(
  "rejects an oversized unannounced study body before identity and database access", async () => {
    const oversizedRequest = request(false);
    expect(oversizedRequest.headers.has("content-length")).toBe(false);
    const response = await POST(oversizedRequest);
    expect([400, 413]).toContain(response.status);
    expect(calls.researcher).not.toHaveBeenCalled();
    expect(calls.trusted).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
  },
);
