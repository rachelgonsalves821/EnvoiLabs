import { createGate1Study, createMarketplaceStudy } from "@envoi-labs/services/study-draft";
import type { NextRequest } from "next/server";
import { failure, input, reply } from "../../../../server/auth/http";
import { getResearcher } from "../../../../server/auth/identity";
import { trustedClient } from "../../../../server/auth/supabase";

export async function POST(request: NextRequest) {
  const parsed = await input(request, 64 * 1024);
  if (parsed.error !== undefined) return failure(parsed.error);
  const researcher = await getResearcher();
  if (!researcher) return failure(403);
  const database = trustedClient();
  if (!database) return failure(503);
  const create = process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED === "true"
    && process.env.VERCEL_ENV !== "production" ? createMarketplaceStudy : createGate1Study;
  const result = await create(database, researcher, request.headers.get("idempotency-key"), parsed.body);
  return result.status === 201 ? reply(201, result.study) : failure(result.status);
}
