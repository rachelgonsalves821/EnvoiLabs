import { analystTextDigest } from "./analyst-draft.js";
import { exactReviewedItemBytes, reviewedJson } from "./reviewed-json.js";
import type { AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { PrivateAnalysisQualification } from "./private-analysis-qualification.js";
import { createFrozenQualifiedAnalysisReader,
  type QualifiedAnalysisReaderIdentity,
  type RestrictedQualifiedAnalysisReader } from "./qualified-analysis-reader.js";
import type { ReviewerItemAuthorization, ReviewerItemRequest,
  ReviewedAnalysisDecisionPort, TrustedReviewedAnalysisDecision } from
  "./reviewed-analysis-decision.js";
import { assembleReviewedAnalysisText,
  type RestrictedReviewedTextProposal } from "./reviewed-analysis-text.js";

export interface ReviewedReportServiceIdentity extends QualifiedAnalysisReaderIdentity {
  readonly proposalId: string;
  readonly decisionReceiptId: string;
  readonly reviewerAuthUserId: string;
}

export interface RestrictedReviewedReportService extends RestrictedQualifiedAnalysisReader {
  /** Restricted persisted human review, independent of the model draft. */
  readHumanReview(input: Pick<ReviewedReportServiceIdentity, "studyId" | "quoteId" |
    "researcherAuthUserId" | "proposalId" | "decisionReceiptId">): Promise<unknown>;
  /** Exact persisted UTF-8 item bytes, not reserialized service JSON. */
  readHumanItemBytes(input: {
    readonly studyId: string; readonly quoteId: string;
    readonly researcherAuthUserId: string; readonly reviewerAuthUserId: string;
    readonly proposalId: string; readonly decisionReceiptId: string;
    readonly kind: "executive" | "theme" | "hypothesis";
    readonly position: number; readonly itemDigest: string;
    readonly bindingDigest: string;
  }): Promise<string | null>;
  /** Separate trusted source-bound qualification, including human edited text. */
  qualifyReviewedText(input: {
    readonly studyId: string; readonly proposalId: string;
    readonly decisionReceiptId: string; readonly reviewerAuthUserId: string;
    readonly quoteId: string; readonly sourceSetVersion: string;
    readonly consentRevision: string; readonly bindingDigest: string;
    readonly kind: "executive" | "theme" | "hypothesis";
    readonly position: number;
    readonly itemDigest: string; readonly text: string;
    readonly textDigest: string; readonly qualificationReceiptId: string;
  }): Promise<boolean>;
  /** Separately persisted and authorized human item receipt. */
  authorizeHumanDecision(input: ReviewerItemRequest & {
    readonly quoteId: string; readonly researcherAuthUserId: string;
    readonly reviewerAuthUserId: string }): Promise<unknown>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const bounded = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 2000;

/** Service-only, fail-closed assembly. The result is not a public report. */
export async function assembleReviewedReportFromService(
  service: RestrictedReviewedReportService, identity: ReviewedReportServiceIdentity,
  draft: AnalystMapReduceDraft, screened: ScreenedAnalystEvidence,
  qualification: PrivateAnalysisQualification,
): Promise<RestrictedReviewedTextProposal | null> {
  if (![identity.studyId, identity.quoteId, identity.researcherAuthUserId,
    identity.proposalId, identity.decisionReceiptId,
    identity.reviewerAuthUserId].every((value) => uuid.test(value))) return null;
  const reader = createFrozenQualifiedAnalysisReader(service, identity);
  const port: ReviewedAnalysisDecisionPort = {
    loadCurrent: async (studyId) => {
      const snapshot = await reader.readFrozenCurrent(studyId);
      if (!snapshot) return null;
      const raw = await service.readHumanReview({ studyId,
        quoteId: identity.quoteId, researcherAuthUserId: identity.researcherAuthUserId,
        proposalId: identity.proposalId, decisionReceiptId: identity.decisionReceiptId });
      if (!object(raw) || raw.studyId !== studyId
        || raw.quoteId !== snapshot.quoteId
        || raw.proposalId !== identity.proposalId
        || raw.decisionReceiptId !== identity.decisionReceiptId
        || raw.reviewerAuthUserId !== identity.reviewerAuthUserId
        || raw.sourceSetVersion !== snapshot.sourceSetVersion
        || raw.consentRevision !== snapshot.consentRevision
        || raw.reviewerReceiptId !== snapshot.reviewerReceiptId
        || raw.briefVersion !== snapshot.briefVersion
        || raw.guideDigest !== snapshot.guideDigest
        || raw.pricingConfigVersion !== snapshot.pricingConfigVersion
        || !digest.test(String(raw.bindingDigest))
        || !object(raw.executiveAnswer)
        || !["accept", "edit"].includes(String(raw.executiveAnswer.action))
        || !Array.isArray(raw.themes) || raw.themes.length < 1
        || raw.themes.length > 20
        || !Array.isArray(raw.hypotheses)
        || raw.hypotheses.length !== snapshot.hypotheses.length
        || raw.themes.some((item) => !object(item)
          || !["accept", "edit"].includes(String(item.action)))
        || raw.hypotheses.some((item) => !object(item)
          || !["accept", "edit"].includes(String(item.action)))) return null;
      const review = structuredClone(raw) as unknown as TrustedReviewedAnalysisDecision;
      const qualifiedItems = [
        { kind: "executive" as const, position: 1,
          decision: review.executiveAnswer,
          text: review.executiveAnswer.text,
          textDigest: review.executiveAnswer.textDigest,
          qualificationReceiptId: review.executiveAnswer.qualificationReceiptId },
        ...review.themes.map((decision, index) => ({
          kind: "theme" as const, position: index + 1, decision,
          text: decision.claim, textDigest: decision.claimDigest,
          qualificationReceiptId: decision.claimQualificationReceiptId })),
        ...review.hypotheses.map((decision, index) => ({
          kind: "hypothesis" as const, position: index + 1, decision,
          text: decision.reviewedText, textDigest: decision.reviewedTextDigest,
          qualificationReceiptId: decision.textQualificationReceiptId })),
      ];
      for (const { kind, position, decision, text, textDigest,
        qualificationReceiptId } of qualifiedItems) {
          const itemDigest = await analystTextDigest(reviewedJson(decision));
          if (!bounded(text) || !digest.test(textDigest)
            || !uuid.test(qualificationReceiptId)
            || textDigest !== await analystTextDigest(text)
            || !exactReviewedItemBytes(await service.readHumanItemBytes({
              studyId, quoteId: snapshot.quoteId,
              researcherAuthUserId: identity.researcherAuthUserId,
              reviewerAuthUserId: identity.reviewerAuthUserId,
              proposalId: identity.proposalId,
              decisionReceiptId: identity.decisionReceiptId,
              kind, position, itemDigest,
              bindingDigest: review.bindingDigest,
            }), decision)
            || await service.qualifyReviewedText({ studyId,
              proposalId: identity.proposalId,
              decisionReceiptId: identity.decisionReceiptId,
              reviewerAuthUserId: identity.reviewerAuthUserId,
              quoteId: snapshot.quoteId,
              sourceSetVersion: snapshot.sourceSetVersion,
              consentRevision: snapshot.consentRevision,
              bindingDigest: review.bindingDigest, kind, position,
              itemDigest,
              text, textDigest, qualificationReceiptId }) !== true) return null;
      }
      return { snapshot, review };
    },
    authorizeDecision: async (request) => {
      if (request.studyId !== identity.studyId
        || request.proposalId !== identity.proposalId
        || request.decisionReceiptId !== identity.decisionReceiptId) return null;
      const raw = await service.authorizeHumanDecision({ ...request,
        quoteId: identity.quoteId,
        researcherAuthUserId: identity.researcherAuthUserId,
        reviewerAuthUserId: identity.reviewerAuthUserId });
      return object(raw) ? structuredClone(raw) as unknown as ReviewerItemAuthorization : null;
    },
  };
  try {
    return await assembleReviewedAnalysisText(port, identity.studyId,
      draft, screened, qualification);
  } catch { return null; }
}
