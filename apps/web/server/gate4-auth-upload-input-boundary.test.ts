import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { respondentStart } from "./auth/respondent";
import { researcherStart } from "./auth/researcher";
import { startAudioUpload } from "./respondent/private-audio";

const calls = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("./auth/supabase", () => ({
  appOrigin: () => "https://labs.example.test",
  privateHeaders: { "Cache-Control": "private, no-store" },
  requestSession: calls.session,
}));

const origin = "https://labs.example.test";
const oversized = "x".repeat(128 * 1024);
const paths = [
  ["respondent sign-in", "/api/respondent/auth/start", respondentStart,
    { email: "respondent@example.test", ageAttested: true, padding: oversized }],
  ["researcher sign-in", "/api/researcher/auth/start", researcherStart,
    { email: "researcher@example.test", padding: oversized }],
  ["audio reservation", "/api/respondent/answers/upload", startAudioUpload,
    { sessionId: "11111111-1111-4111-8111-111111111111",
      guideQuestionId: "22222222-2222-4222-8222-222222222222",
      bytes: 1024, mime: "audio/webm", padding: oversized }],
] as const;

for (const [label, path, handler, payload] of paths) {
  const body = JSON.stringify(payload);
  for (const [lengthLabel, declared] of [
    ["declared", String(Buffer.byteLength(body))],
    ["undeclared", undefined],
    ["underdeclared", "128"],
  ] as const) {
    it.skipIf(process.env.GATE4_INGRESS_BODY_NEGATIVE !== "1")(
      `rejects ${lengthLabel} oversized ${label} body before session access`, async () => {
        calls.session.mockClear();
        const response = await handler(new NextRequest(origin + path, {
          method: "POST", body,
          headers: { origin, "content-type": "application/json",
            ...(declared === undefined ? {} : { "content-length": declared }) },
        }));
        expect(response.status).toBe(413);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(await response.json()).toEqual({ ok: false });
        expect(calls.session).not.toHaveBeenCalled();
      },
    );
  }
}
