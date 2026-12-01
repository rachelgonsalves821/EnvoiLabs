import type { NextRequest } from "next/server";
import { failure, reply } from "../../../../../../server/auth/http";
import { requestSession } from "../../../../../../server/auth/supabase";
import { previewFictionalMoneyWithheld } from "../../../../../../server/gate5/fictional-preview";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export async function GET(request: NextRequest,
  { params }: { params: Promise<{ studyId: string }> }) {
  if (process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true") return failure(404);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || identity.data?.claims?.aal !== "aal2" ||
    !identity.data.claims.sub) return session.commit(failure(403));
  if (previewFictionalMoneyWithheld()) return session.commit(failure(404));
  const { studyId } = await params;
  if (!uuid.test(studyId)) return session.commit(failure(404));
  const { data, error } = await session.client.rpc("read_gate2_current_researcher_receipt", {
    supplied_study_id: studyId,
  });
  if (error) return session.commit(failure(503));
  if (data === null) return session.commit(failure(404));
  if (typeof data !== "object" || Array.isArray(data) ||
    (data.simulationProvenance !== "fictional" &&
      data.simulationProvenance !== "unverified") ||
    (data.refund !== null && data.refund !== undefined &&
      (typeof data.refund !== "object" || Array.isArray(data.refund) ||
        data.refund.simulationProvenance !== data.simulationProvenance)))
    return session.commit(failure(503));
  return session.commit(reply(200, data));
}
