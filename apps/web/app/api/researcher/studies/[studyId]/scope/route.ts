import { ApproveMarketplaceScopeRequestSchema,
  MarketplaceScopeDraftSchema } from "@envoi-labs/contracts";
import type { NextRequest } from "next/server";
import { failure, input, reply } from "../../../../../../server/auth/http";
import { requestSession } from "../../../../../../server/auth/supabase";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export async function GET(request: NextRequest,
  { params }: { params: Promise<{ studyId: string }> }) {
  if (process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true") return failure(404);
  const { studyId } = await params;
  if (!uuid.test(studyId)) return failure(404);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims.sub ||
    identity.data.claims.aal !== "aal2") return session.commit(failure(403));
  const { data, error } = await session.client.rpc(
    "read_gate2_marketplace_scope_draft", { supplied_study_id: studyId });
  if (error) return session.commit(failure(error.code === "42501" ? 403 : 503));
  const scope = MarketplaceScopeDraftSchema.safeParse(data);
  return session.commit(scope.success && scope.data.studyId === studyId
    ? reply(200, scope.data) : failure(404));
}

export async function POST(request: NextRequest,
  { params }: { params: Promise<{ studyId: string }> }) {
  if (process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true") return failure(404);
  const parsed = await input(request);
  if (parsed.error !== undefined) return failure(parsed.error);
  const body = ApproveMarketplaceScopeRequestSchema.safeParse(parsed.body);
  if (!body.success) return failure(400);
  const { studyId } = await params;
  if (!uuid.test(studyId)) return failure(404);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims.sub ||
    identity.data.claims.aal !== "aal2") return session.commit(failure(403));
  const { data, error } = await session.client.rpc("approve_gate2_marketplace_scope", {
    supplied_study_id: studyId,
    supplied_brief_version: body.data.briefVersion,
    supplied_guide_digest: body.data.guideDigest,
    supplied_criteria_digest: body.data.criteriaDigest,
    supplied_deadline_at: body.data.deadlineAt,
  });
  if (error) return session.commit(failure(error.code === "42501" ? 403 : 503));
  return session.commit(data === true
    ? reply(200, { studyId, state: "brief_ready" }) : failure(409));
}
