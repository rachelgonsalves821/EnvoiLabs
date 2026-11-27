import { qualifiedAnalysisBindingKey,
  type FrozenQualifiedAnalysisSnapshot } from "./current-analysis-run.js";

export interface ExpectedQualifiedAnalysisReader {
  readonly studyId: string;
  readonly quoteId: string;
  readonly reviewerReceiptId?: string;
  readonly sourceSetVersion?: string;
  readonly consentRevision?: string;
  readonly briefVersion?: number;
  readonly guideDigest?: string;
  readonly pricingConfigVersion?: number;
  readonly policyDigest?: string;
  readonly qualificationDigest?: string;
}

export interface RestrictedQualifiedAnalysisReader {
  /** Platform service wraps read_gate3_analyst_snapshot with server-derived IDs. */
  readReviewedSnapshot(input: { readonly studyId: string; readonly quoteId: string;
    readonly researcherAuthUserId: string; readonly providerModel: string;
    readonly promptVersion: string; readonly promptDigest: string }): Promise<unknown>;
}

export interface QualifiedAnalysisReaderIdentity extends ExpectedQualifiedAnalysisReader {
  readonly researcherAuthUserId: string;
  readonly providerModel: string;
  readonly promptVersion: string;
  readonly promptDigest: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  record(value) && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const nonblank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const positiveVersion = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

/** Strictly parse the service-role reviewed reader's JSON. The database must
 * independently attest current consent, source qualification and reviewer. */
export async function parseFrozenQualifiedAnalysisSnapshot(raw: unknown,
  expected: ExpectedQualifiedAnalysisReader): Promise<FrozenQualifiedAnalysisSnapshot | null> {
  try {
    if (!uuid.test(expected.studyId) || !uuid.test(expected.quoteId)
      || !exact(raw, ["studyId", "quoteId", "sourceSetVersion",
        "consentRevision", "reviewerReceiptId", "briefVersion",
        "pricingConfigVersion", "guideDigest", "approvedSessions",
        "decisionQuestion", "hypotheses", "guideQuestions", "sources"])
      || raw.studyId !== expected.studyId || raw.quoteId !== expected.quoteId
      || !uuid.test(String(raw.sourceSetVersion))
      || !uuid.test(String(raw.consentRevision))
      || !uuid.test(String(raw.reviewerReceiptId))
      || !positiveVersion(raw.briefVersion)
      || !positiveVersion(raw.pricingConfigVersion)
      || !digest.test(String(raw.guideDigest))
      || !nonblank(raw.decisionQuestion)
      || !Array.isArray(raw.hypotheses) || raw.hypotheses.length === 0
      || !raw.hypotheses.every(nonblank)
      || !Array.isArray(raw.guideQuestions)
      || !raw.guideQuestions.every((item: unknown) => exact(item, ["id", "text"])
        && uuid.test(String(item.id)) && nonblank(item.text))
      || !Array.isArray(raw.approvedSessions)
      || !raw.approvedSessions.every((item: unknown) => exact(item,
        ["respondentId", "sessionId"])
        && uuid.test(String(item.respondentId)) && uuid.test(String(item.sessionId)))
      || !Array.isArray(raw.sources)
      || !raw.sources.every((item: unknown) => exact(item, ["studyId",
        "transcriptId", "sourceVersion", "respondentId", "sessionId",
        "questionId", "redactedText", "policyDigest", "qualificationDigest",
        "receipt"])
        && item.studyId === expected.studyId
        && [item.transcriptId, item.sourceVersion, item.respondentId,
          item.sessionId, item.questionId].every((id) => uuid.test(String(id)))
        && nonblank(item.redactedText)
        && digest.test(String(item.policyDigest))
        && digest.test(String(item.qualificationDigest))
        && exact(item.receipt, ["sourceVersion", "redactedTextDigest",
          "policyDigest", "qualificationDigest"])
        && item.receipt.sourceVersion === item.sourceVersion
        && item.receipt.policyDigest === item.policyDigest
        && item.receipt.qualificationDigest === item.qualificationDigest
        && digest.test(String(item.receipt.redactedTextDigest)))
      || (expected.reviewerReceiptId !== undefined
        && raw.reviewerReceiptId !== expected.reviewerReceiptId)
      || (expected.sourceSetVersion !== undefined
        && raw.sourceSetVersion !== expected.sourceSetVersion)
      || (expected.consentRevision !== undefined
        && raw.consentRevision !== expected.consentRevision)
      || (expected.briefVersion !== undefined
        && raw.briefVersion !== expected.briefVersion)
      || (expected.guideDigest !== undefined
        && raw.guideDigest !== expected.guideDigest)
      || (expected.pricingConfigVersion !== undefined
        && raw.pricingConfigVersion !== expected.pricingConfigVersion)) return null;
    const first = raw.sources[0] as { policyDigest: string;
      qualificationDigest: string } | undefined;
    if (!first || raw.sources.some((source: { policyDigest: string;
      qualificationDigest: string }) => source.policyDigest !== first.policyDigest
      || source.qualificationDigest !== first.qualificationDigest)
      || (expected.policyDigest !== undefined
        && first.policyDigest !== expected.policyDigest)
      || (expected.qualificationDigest !== undefined
        && first.qualificationDigest !== expected.qualificationDigest)) return null;
    const snapshot = raw as unknown as FrozenQualifiedAnalysisSnapshot;
    return await qualifiedAnalysisBindingKey(snapshot, expected.studyId)
      ? snapshot : null;
  } catch { return null; }
}

/** Bind the six restricted RPC inputs once, then re-read on every AI check. */
export function createFrozenQualifiedAnalysisReader(reader: RestrictedQualifiedAnalysisReader,
  identity: QualifiedAnalysisReaderIdentity): { readFrozenCurrent(studyId: string):
    Promise<FrozenQualifiedAnalysisSnapshot | null> } {
  return { readFrozenCurrent: async (studyId) => {
    if (studyId !== identity.studyId || !uuid.test(identity.researcherAuthUserId)
      || !nonblank(identity.providerModel) || !nonblank(identity.promptVersion)
      || !digest.test(identity.promptDigest)) return null;
    try {
      const raw = await reader.readReviewedSnapshot({ studyId,
        quoteId: identity.quoteId,
        researcherAuthUserId: identity.researcherAuthUserId,
        providerModel: identity.providerModel,
        promptVersion: identity.promptVersion,
        promptDigest: identity.promptDigest });
      return await parseFrozenQualifiedAnalysisSnapshot(raw, identity);
    } catch { return null; }
  } };
}
