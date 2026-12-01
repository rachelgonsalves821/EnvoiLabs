import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const body = JSON.stringify({ title: "x".repeat(128 * 1024) });
function request(length?: string) {
  return new NextRequest(`${origin}/api/researcher/studies`, {
    method: "POST", body,
    headers: { origin, "content-type": "application/json",
      ...(length === undefined ? {} : { "content-length": length }) },
  });
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("Gate 5 study creation input boundary", () => {
  for (const [name, length] of [
    ["declared", String(Buffer.byteLength(body))],
    ["undeclared", undefined],
    ["underdeclared", "128"],
  ] as const) {
    it(`rejects ${name} oversized JSON before identity and database access`, async () => {
      const response = await POST(request(length));
      expect(response.status).toBe(413);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ ok: false });
      expect(calls.researcher).not.toHaveBeenCalled();
      expect(calls.trusted).not.toHaveBeenCalled();
      expect(calls.create).not.toHaveBeenCalled();
    });
  }
});
