import { analystTextDigest } from "./analyst-draft.js";
import { reviewedJson } from "./reviewed-json.js";
import type { AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { PrivateAnalysisQualification } from "./private-analysis-qualification.js";
import { qualifyPrivateAnalysisOutput } from "./private-analysis-qualification.js";
import type { VerifiedEvidence } from "./report-evidence.js";
import { preflightReviewedAnalysisDecision, type ReviewedAnalysisDecisionPort,
  type ReviewerItemAuthorization, type ReviewerItemRequest } from
  "./reviewed-analysis-decision.js";

/** Private publisher input only. A Gate 2 transaction must repeat the checks. */
export interface RestrictedReviewedTextProposal {
  readonly scope: "restricted_reviewed_text_proposal";
  readonly studyId: string;
  readonly proposalId: string;
  readonly decisionReceiptId: string;
  readonly bindingDigest: string;
  readonly reviewDigest: string;
  readonly quoteId: string;
  readonly sourceSetVersion: string;
  readonly consentRevision: string;
  readonly reviewerReceiptId: string;
  readonly briefVersion: number;
  readonly guideDigest: string;
  readonly pricingConfigVersion: number;
  readonly executiveAnswer: { readonly text: string;
    readonly qualificationReceiptId: string;
    readonly authorizationReceiptId: string };
  readonly themes: readonly { readonly position: number;
    readonly claim: string; readonly claimQualificationReceiptId: string;
    readonly confidence: "high" | "medium" | "low";
    readonly count: number; readonly total: number;
    readonly supportingSources: readonly { readonly transcriptId: string;
      readonly sourceVersion: string }[];
    readonly contradictingSources: readonly { readonly transcriptId: string;
      readonly sourceVersion: string }[];
    readonly supportingQuotes: readonly VerifiedEvidence[];
    readonly contradictingQuotes: readonly VerifiedEvidence[];
    readonly authorizationReceiptId: string }[];
  /** Restricted only; public hypotheses remain guarded by Gate 2. */
  readonly hypotheses: readonly { readonly hypothesis: string;
    readonly reviewedText: string;
    readonly textQualificationReceiptId: string;
    readonly themePositions: readonly number[];
    readonly score: { readonly numerator: number; readonly denominator: number };
    readonly interpretation: "more_supporting_evidence" |
      "more_contradicting_evidence" | "balanced_or_mixed";
    readonly authorizationReceiptId: string }[];
}

/** Assemble only persisted, independently authorized human decisions. */
export async function assembleReviewedAnalysisText(
  port: ReviewedAnalysisDecisionPort, studyId: string,
  draft: AnalystMapReduceDraft, screened: ScreenedAnalystEvidence,
  qualification: PrivateAnalysisQualification,
): Promise<RestrictedReviewedTextProposal | null> {
  try {
    const preflight = await preflightReviewedAnalysisDecision(port, studyId,
      draft, screened, qualification);
    if (!preflight) return null;
    const first = await port.loadCurrent(studyId);
    if (!first || first.snapshot.studyId !== studyId
      || reviewedJson(await qualifyPrivateAnalysisOutput(first.snapshot, draft, screened))
        !== reviewedJson(qualification)) return null;
    const { snapshot, review } = first;
    if (review.proposalId !== preflight.proposalId
      || review.decisionReceiptId !== preflight.decisionReceiptId
      || review.bindingDigest !== preflight.bindingDigest) return null;
    const receipts: ReviewerItemAuthorization[] = [];
    for (const [kind, position, decision] of [
      ["executive", 1, review.executiveAnswer] as const,
      ...review.themes.map((item, index) => ["theme", index + 1, item] as const),
      ...review.hypotheses.map((item, index) =>
        ["hypothesis", index + 1, item] as const),
    ]) {
      const request: ReviewerItemRequest = { studyId,
        proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId,
        kind, position, itemDigest: await analystTextDigest(reviewedJson(decision)),
        bindingDigest: qualification.bindingDigest };
      const receipt = await port.authorizeDecision(request);
      if (!receipt) return null;
      receipts.push(receipt);
    }
    if (await analystTextDigest(reviewedJson({ review, authorizations: receipts }))
      !== preflight.reviewDigest) return null;
    const second = await port.loadCurrent(studyId);
    if (!second || reviewedJson(second) !== reviewedJson(first)) return null;
    for (const receipt of receipts) {
      const request: ReviewerItemRequest = { studyId: receipt.studyId,
        proposalId: receipt.proposalId, decisionReceiptId: receipt.decisionReceiptId,
        kind: receipt.kind, position: receipt.position,
        itemDigest: receipt.itemDigest, bindingDigest: receipt.bindingDigest };
      if (reviewedJson(await port.authorizeDecision(request))
        !== reviewedJson(receipt)) return null;
    }
    const themes = review.themes.map((decision, index) => ({
      position: decision.position, claim: decision.claim,
      claimQualificationReceiptId: decision.claimQualificationReceiptId,
      confidence: decision.confidence, count: decision.count, total: decision.total,
      supportingSources: decision.supportingSources.map((source) => ({ ...source })),
      contradictingSources: decision.contradictingSources.map((source) => ({ ...source })),
      supportingQuotes: decision.supportingQuotes.map((quote) => ({ ...quote })),
      contradictingQuotes: decision.contradictingQuotes.map((quote) => ({ ...quote })),
      authorizationReceiptId: receipts[index + 1]!.authorizationReceiptId,
    }));
    const hypotheses = review.hypotheses.map((decision, index) => ({
      hypothesis: decision.hypothesis,
      reviewedText: decision.reviewedText,
      textQualificationReceiptId: decision.textQualificationReceiptId,
      themePositions: [...decision.themePositions], score: { ...decision.score },
      interpretation: decision.interpretation,
      authorizationReceiptId: receipts[review.themes.length + index + 1]!.authorizationReceiptId,
    }));
    return { scope: "restricted_reviewed_text_proposal", studyId,
      proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId,
      bindingDigest: preflight.bindingDigest, reviewDigest: preflight.reviewDigest,
      quoteId: snapshot.quoteId, sourceSetVersion: snapshot.sourceSetVersion,
      consentRevision: snapshot.consentRevision,
      reviewerReceiptId: snapshot.reviewerReceiptId,
      briefVersion: snapshot.briefVersion, guideDigest: snapshot.guideDigest,
      pricingConfigVersion: snapshot.pricingConfigVersion,
      executiveAnswer: { text: review.executiveAnswer.text,
        qualificationReceiptId: review.executiveAnswer.qualificationReceiptId,
        authorizationReceiptId: receipts[0]!.authorizationReceiptId },
      themes, hypotheses };
  } catch { return null; }
}
