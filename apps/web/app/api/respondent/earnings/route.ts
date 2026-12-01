import type { NextRequest } from "next/server";
import { failure, reply } from "../../../../server/auth/http";
import { requestSession } from "../../../../server/auth/supabase";
import { previewFictionalMoneyWithheld } from "../../../../server/gate5/fictional-preview";
import { parseCurrentEarnings } from "../../../../server/respondent/earnings";

export async function GET(request: NextRequest) {
  if (process.env.ENVOI_GATE2_EARNINGS_ENABLED !== "true") return failure(404);
  const session = requestSession(request);
  if (!session.client) return failure(503);
  const identity = await session.client.auth.getClaims();
  if (identity.error || !identity.data?.claims?.sub)
    return session.commit(failure(403));
  if (previewFictionalMoneyWithheld()) return session.commit(failure(404));
  const { data, error } = await session.client.rpc("read_gate2_current_respondent_earnings");
  if (error) return session.commit(failure(503));
  if (data === null) return session.commit(failure(404));
  const earnings = parseCurrentEarnings(data);
  return session.commit(earnings === null ? failure(503) : reply(200, earnings));
}
