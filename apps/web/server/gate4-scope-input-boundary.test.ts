import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/researcher/studies/[studyId]/scope/route";

const calls = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("./auth/supabase", () => ({
  appOrigin: () => "https://labs.example.test",
  privateHeaders: { "Cache-Control": "private, no-store" },
  requestSession: calls.session,
}));

const origin = "https://labs.example.test";
const studyId = "11111111-1111-4111-8111-111111111111";
const oversized = JSON.stringify({ briefVersion: 1, padding: "x".repeat(128 * 1024) });
const context = { params: Promise.resolve({ studyId }) };

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

for (const [name, declared] of [
  ["declared", String(Buffer.byteLength(oversized))],
  ["undeclared", undefined],
  ["underdeclared", "128"],
] as const) {
  it.skipIf(process.env.GATE4_SCOPE_BODY_NEGATIVE !== "1")(
    `rejects ${name} oversized scope approval before session or RPC access`, async () => {
      vi.stubEnv("ENVOI_GATE2_TEST_CHECKOUT_ENABLED", "true");
      const request = new NextRequest(`${origin}/api/researcher/studies/${studyId}/scope`, {
        method: "POST", body: oversized,
        headers: { origin, "content-type": "application/json",
          ...(declared === undefined ? {} : { "content-length": declared }) },
      });
      const response = await POST(request, context);
      expect(response.status).toBe(413);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ ok: false });
      expect(calls.session).not.toHaveBeenCalled();
    },
  );
}
