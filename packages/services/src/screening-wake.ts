import { decideQualifiedScreeningAnswer } from "./qualified-screening-decision.js";

type Database = Parameters<typeof decideQualifiedScreeningAnswer>[0];
type Model = Parameters<typeof decideQualifiedScreeningAnswer>[1];
type Request = Parameters<typeof decideQualifiedScreeningAnswer>[2];
type Decide = typeof decideQualifiedScreeningAnswer;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const claimKeys = ["answerId", "leaseId", "promptDigest", "promptVersion",
  "providerModel", "ruleId", "ruleVersion", "sourceVersion", "status", "studyId"];

function claimed(value: unknown, answerId: string):
  { leaseId: string; request: Request } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== claimKeys.join(",") ||
      row.status !== "claimed" || row.answerId !== answerId ||
      !uuid.test(String(row.leaseId)) || !uuid.test(String(row.studyId)) ||
      !uuid.test(String(row.ruleId)) || !uuid.test(String(row.sourceVersion)) ||
      !Number.isSafeInteger(row.ruleVersion) || Number(row.ruleVersion) < 1 ||
      typeof row.providerModel !== "string" || !row.providerModel.trim() ||
      typeof row.promptVersion !== "string" || !row.promptVersion.trim() ||
      !digest.test(String(row.promptDigest))) return null;
  return { leaseId: row.leaseId as string, request: {
    studyId: row.studyId as string, answerId, ruleId: row.ruleId as string,
    ruleVersion: row.ruleVersion as number,
    providerModel: row.providerModel, promptVersion: row.promptVersion,
    promptDigest: row.promptDigest as string,
    expectedSourceVersion: row.sourceVersion as string,
  } };
}

/** Called only by a trusted, default-off worker with a database-owned answer
 * identity. Neither an event nor a browser response carries answer text. The
 * lease and final decision are rechecked by the restricted database RPCs. */
export async function runQualifiedScreeningDecisionWake(db: Database,
  model: Model, answerId: string,
  options: { enabled: boolean; decide?: Decide } = { enabled: false }):
  Promise<"disabled" | "stale" | "retry" | "decided" |
    "exhausted" | "unavailable"> {
  if (!options.enabled) return "disabled";
  if (!uuid.test(answerId)) return "stale";
  try {
    const claimedResult = await db.rpc("claim_gate2_qualified_screening_wake", {
      supplied_answer_id: answerId });
    if (claimedResult.error) return "unavailable";
    const value = claimedResult.data;
    if (value && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).length === 1 && "status" in value &&
        (value.status === "stale" || value.status === "retry" ||
          value.status === "decided" || value.status === "exhausted"))
      return value.status;
    const claim = claimed(value, answerId);
    if (!claim) return "unavailable";
    const decision = await (options.decide ?? decideQualifiedScreeningAnswer)(
      db, model, claim.request);
    const finish = await db.rpc("finish_gate2_qualified_screening_wake", {
      supplied_answer_id: answerId, supplied_lease_id: claim.leaseId,
      supplied_decided: decision?.answerId === answerId,
    });
    if (finish.error || !finish.data || typeof finish.data !== "object" ||
        Array.isArray(finish.data) || Object.keys(finish.data).length !== 1 ||
        !("status" in finish.data)) return "unavailable";
    return finish.data.status === "decided" || finish.data.status === "retry" ||
      finish.data.status === "stale" || finish.data.status === "exhausted"
      ? finish.data.status : "unavailable";
  } catch { return "unavailable"; }
}
