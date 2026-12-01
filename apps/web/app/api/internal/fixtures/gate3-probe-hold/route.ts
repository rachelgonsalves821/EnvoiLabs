import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { armNextGate3ProbeHold, gate3ProbeHoldStatus,
  gate3ProbeRaceFixtureEnabled, releaseGate3ProbeHold,
} from "../../../../../server/platform/gate3-probe-race-fixture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function allowed(request: NextRequest) {
  if (!gate3ProbeRaceFixtureEnabled(process.env)) return false;
  const url = new URL(request.url);
  if (url.protocol !== "http:"
    || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return false;
  const expected = Buffer.from(process.env.ENVOI_GATE3_PROBE_RACE_SECRET ?? "");
  const supplied = Buffer.from(request.headers.get("x-envoi-fictional-race-secret") ?? "");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export async function POST(request: NextRequest) {
  if (!allowed(request)) return new Response(null, { status: 404, headers });
  let body: unknown;
  try { body = await request.json(); }
  catch { return new Response(null, { status: 400, headers }); }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return new Response(null, { status: 400, headers });
  const input = body as Record<string, unknown>;
  if (input.action === "arm" && (Object.keys(input).length === 1
    || Object.keys(input).length === 2
      && ["afterProvider", "afterSend"].includes(String(input.stage)))) {
    const token = armNextGate3ProbeHold(input.stage === "afterProvider"
      ? "afterProvider" : input.stage === "afterSend"
        ? "afterSend" : "beforeDispatch");
    return token ? Response.json({ token }, { headers })
      : new Response(null, { status: 409, headers });
  }
  if (input.action === "release" && Object.keys(input).length === 3
    && typeof input.token === "string" && uuid.test(input.token)
    && typeof input.answerId === "string" && uuid.test(input.answerId)) {
    return releaseGate3ProbeHold(input.token, input.answerId)
      ? Response.json({ status: "released" }, { headers })
      : new Response(null, { status: 409, headers });
  }
  return new Response(null, { status: 400, headers });
}

export function GET(request: NextRequest) {
  if (!allowed(request)) return new Response(null, { status: 404, headers });
  const token = new URL(request.url).searchParams.get("token");
  if (!token || !uuid.test(token)) return new Response(null, { status: 400, headers });
  const state = gate3ProbeHoldStatus(token);
  return state ? Response.json(state, { headers })
    : new Response(null, { status: 404, headers });
}
