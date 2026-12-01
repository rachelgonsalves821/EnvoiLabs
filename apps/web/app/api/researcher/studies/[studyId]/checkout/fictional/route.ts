import type { NextRequest } from "next/server";
import { handleFictionalCheckout } from
  "../../../../../../../server/gate5/fictional-checkout-route";

export async function POST(request: NextRequest,
  context: { params: Promise<{ studyId: string }> }) {
  return handleFictionalCheckout(request, context);
}
