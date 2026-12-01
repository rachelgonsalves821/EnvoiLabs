import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { failure, reply } from "../../../../../server/auth/http";
import { trustedClient } from "../../../../../server/auth/supabase";
import { issueGate2SandboxVisaBatch } from "../../../../../server/platform/gate2-visa-batch-issue";
import { issueGate2SandboxVisaReferral } from "../../../../../server/platform/gate2-visa-referral-issue";
import { fictionalWalkthroughEnabled } from "../../../../../server/gate5/fictional-preview";

export const runtime = "nodejs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function projectRef(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password ||
      url.port || url.pathname !== "/" || url.search || url.hash ||
      url.origin !== value.replace(/\/$/, "")) return null;
    return /^([a-z0-9-]{8,})\.supabase\.co$/.exec(url.hostname)?.[1] ?? null;
  } catch { return null; }
}

function isolatedPreviewDatabase() {
  const actual = projectRef(process.env.SUPABASE_URL);
  const declaredPreview = projectRef(process.env.ENVOI_GATE5_ISOLATED_DATABASE_URL);
  const production = projectRef(process.env.ENVOI_GATE5_PRODUCTION_DATABASE_URL);
  return !!actual && actual === declaredPreview && !!production && actual !== production &&
    process.env.ENVOI_GATE5_PREVIEW_PROJECT_REF === actual &&
    process.env.ENVOI_GATE5_PRODUCTION_PROJECT_REF === production &&
    process.env.ENVOI_GATE5_ISOLATION_APPROVED === "true";
}

function authorized(request: NextRequest, secret: string) {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ") || header.length > 263) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** Deliberate one-batch TEST invocation in the isolated fictional preview only. */
export async function POST(request: NextRequest) {
  if (process.env.ENVOI_GATE5_VISA_TEST_ENABLED !== "true") return failure(404);
  if (process.env.VERCEL_ENV !== "preview") return failure(404);
  if (!fictionalWalkthroughEnabled()) return failure(503);
  const secret = process.env.ENVOI_GATE5_VISA_TEST_SECRET;
  const apiKey = process.env.TREMENDOUS_TEST_API_KEY;
  if (!secret || secret.length < 32 || secret.length > 128 ||
    !apiKey?.startsWith("TEST_") ||
    !isolatedPreviewDatabase())
    return failure(503);
  if (!authorized(request, secret)) return failure(403);
  let body: unknown;
  try { body = await request.json(); } catch { return failure(400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return failure(400);
  const input = body as Record<string, unknown>;
  const fields = Object.keys(input).sort().join(",");
  const batch = fields === "requestId,respondentId";
  const referral = fields === "kind,vestingId" && input.kind === "referral";
  if (!batch && !referral) return failure(400);
  if (batch && (typeof input.respondentId !== "string" || !uuid.test(input.respondentId) ||
    typeof input.requestId !== "string" || !uuid.test(input.requestId))) return failure(400);
  if (referral && (typeof input.vestingId !== "string" || !uuid.test(input.vestingId)))
    return failure(400);
  // The operator must bind this deployment to one reviewed fictional intent.
  // A leaked route bearer cannot enumerate or nominate other vestings/batches.
  if (referral && input.vestingId !== process.env.ENVOI_GATE5_VISA_TEST_VESTING_ID)
    return failure(403);
  if (batch && (input.respondentId !== process.env.ENVOI_GATE5_VISA_TEST_RESPONDENT_ID ||
    input.requestId !== process.env.ENVOI_GATE5_VISA_TEST_REQUEST_ID))
    return failure(403);
  const client = trustedClient();
  if (!client) return failure(503);
  try {
    const status = referral
      ? await issueGate2SandboxVisaReferral({
        client, apiKey, vestingId: input.vestingId as string, annualCapCents: 200000,
      })
      : await issueGate2SandboxVisaBatch({
        client, apiKey, respondentId: input.respondentId as string,
        requestId: input.requestId as string, annualCapCents: 200000,
      });
    if (status === "unavailable") return reply(503, {
      status: "unavailable", mode: "tremendous_test_sandbox",
      notice: "TEST sandbox outcome unconfirmed. No delivery claimed. Retry only this pinned intent.",
      source: referral ? "referral_vesting" : "approved_answer_batch",
    });
    return reply(200, { status, mode: "tremendous_test_sandbox",
      notice: "TEST sandbox only. No real Visa issued.",
      source: referral ? "referral_vesting" : "approved_answer_batch" });
  } catch { return failure(503); }
}
