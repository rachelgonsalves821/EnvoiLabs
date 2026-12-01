import { analystTextDigest } from "./analyst-draft.js";
import { reviewedJson } from "./reviewed-json.js";
import { claimCountLanguageConsistent, isUniversalRespondentClaim } from
  "./report-claim-grounding.js";
import type { AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { VerifiedEvidence } from "./report-evidence.js";
import type { FrozenQualifiedAnalysisSnapshot } from "./current-analysis-run.js";
import { qualifyPrivateAnalysisOutput,
  type PrivateAnalysisQualification } from "./private-analysis-qualification.js";

export interface TrustedReviewedAnalysisDecision {
  readonly decisionReceiptId: string;
  readonly proposalId: string;
  readonly reviewerAuthUserId: string;
  readonly action: "approve";
  readonly studyId: string;
  readonly quoteId: string;
  readonly sourceSetVersion: string;
  readonly consentRevision: string;
  readonly reviewerReceiptId: string;
  readonly briefVersion: number;
  readonly guideDigest: string;
  readonly pricingConfigVersion: number;
  readonly bindingDigest: string;
  readonly draftDigest: string;
  readonly screenedDigest: string;
  readonly executiveAnswer: { readonly action: "accept" | "edit" | "drop";
    readonly text: string; readonly textDigest: string;
    readonly qualificationReceiptId: string };
  readonly themes: readonly { readonly position: number;
    readonly action: "accept" | "edit" | "drop";
    readonly claim: string; readonly confidence: "high" | "medium" | "low";
    readonly claimDigest: string;
    readonly claimQualificationReceiptId: string;
    readonly count: number; readonly total: number;
    /** Restricted, independently reviewed complete support, beyond ten public quotes. */
    readonly supportingSources: readonly { readonly transcriptId: string;
      readonly sourceVersion: string }[];
    readonly contradictingSources: readonly { readonly transcriptId: string;
      readonly sourceVersion: string }[];
    readonly supportingQuotes: readonly VerifiedEvidence[];
    readonly contradictingQuotes: readonly VerifiedEvidence[] }[];
  readonly hypotheses: readonly { readonly hypothesis: string;
    readonly action: "accept" | "edit" | "drop";
    readonly reviewedText: string;
    readonly reviewedTextDigest: string;
    readonly textQualificationReceiptId: string;
    readonly themePositions: readonly number[];
    readonly score: { readonly numerator: number; readonly denominator: number };
    readonly interpretation: "more_supporting_evidence" |
      "more_contradicting_evidence" | "balanced_or_mixed" }[];
}

export interface ReviewedAnalysisDecisionPort {
  /** Restricted DB read; model and caller must not supply the review receipt. */
  loadCurrent(studyId: string): Promise<{ readonly snapshot: FrozenQualifiedAnalysisSnapshot;
    readonly review: TrustedReviewedAnalysisDecision } | null>;
  /** Separate restricted authority, backed by persisted human review, never the model. */
  authorizeDecision(input: ReviewerItemRequest): Promise<ReviewerItemAuthorization | null>;
}

export interface ReviewerItemRequest {
  readonly studyId: string;
  readonly proposalId: string;
  readonly decisionReceiptId: string;
  readonly kind: "executive" | "theme" | "hypothesis";
  readonly position: number;
  readonly itemDigest: string;
  readonly bindingDigest: string;
}

export interface ReviewerItemAuthorization extends ReviewerItemRequest {
  readonly authorizationReceiptId: string;
  readonly reviewerAuthUserId: string;
  readonly action: "accept" | "edit";
  readonly quoteId: string;
  readonly sourceSetVersion: string;
  readonly consentRevision: string;
  readonly reviewerReceiptId: string;
  readonly briefVersion: number;
  readonly guideDigest: string;
  readonly pricingConfigVersion: number;
}

export interface ReviewedAnalysisPreflight {
  readonly scope: "restricted_review_preflight";
  readonly studyId: string;
  readonly proposalId: string;
  readonly decisionReceiptId: string;
  readonly bindingDigest: string;
  readonly reviewDigest: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;
const exact = (value: unknown, keys: readonly string[]): boolean =>
  !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const same = (left: unknown, right: unknown): boolean =>
  reviewedJson(left) === reviewedJson(right);
const quoteKey = (quote: VerifiedEvidence): string => JSON.stringify([
  quote.studyId, quote.transcriptId, quote.sourceVersion,
  quote.startChar, quote.endChar, quote.exactText, quote.confidence ]);
const quoteSet = (quotes: readonly VerifiedEvidence[]): string =>
  quotes.map(quoteKey).sort().join("\n");
/** The authorization position is the frozen brief hypothesis position. */
export const hasFrozenHypothesisPositions = (
  frozen: readonly string[],
  reviewed: readonly { readonly hypothesis: string }[],
): boolean => frozen.length === reviewed.length
  && reviewed.every((item, index) => item.hypothesis === frozen[index]);

/** Offline preflight only. The Platform publisher must repeat authorization and
 * review checks atomically; this result contains no publishable model text. */
export async function preflightReviewedAnalysisDecision(
  port: ReviewedAnalysisDecisionPort, studyId: string,
  draft: AnalystMapReduceDraft, screened: ScreenedAnalystEvidence,
  qualification: PrivateAnalysisQualification,
): Promise<ReviewedAnalysisPreflight | null> {
  try {
    const first = await port.loadCurrent(studyId);
    if (!first || first.snapshot.studyId !== studyId) return null;
    const { snapshot, review } = first;
    const currentQualification = await qualifyPrivateAnalysisOutput(snapshot, draft, screened);
    if (!currentQualification || !same(currentQualification, qualification)
      || !exact(review, ["decisionReceiptId", "proposalId", "reviewerAuthUserId",
        "action", "studyId", "quoteId", "sourceSetVersion", "consentRevision",
        "reviewerReceiptId", "briefVersion", "guideDigest", "pricingConfigVersion",
        "bindingDigest", "draftDigest", "screenedDigest", "executiveAnswer",
        "themes", "hypotheses"])
      || qualification.scope !== "private_evidence_only"
      || !uuid.test(review.decisionReceiptId) || !uuid.test(review.proposalId)
      || !uuid.test(review.reviewerAuthUserId) || review.action !== "approve"
      || review.studyId !== studyId || review.quoteId !== snapshot.quoteId
      || review.sourceSetVersion !== snapshot.sourceSetVersion
      || review.consentRevision !== snapshot.consentRevision
      || review.reviewerReceiptId !== snapshot.reviewerReceiptId
      || review.briefVersion !== snapshot.briefVersion
      || review.guideDigest !== snapshot.guideDigest
      || review.pricingConfigVersion !== snapshot.pricingConfigVersion
      || review.bindingDigest !== qualification.bindingDigest
      || review.draftDigest !== qualification.draftDigest
      || review.screenedDigest !== qualification.screenedDigest
      || !Array.isArray(review.themes) || !Array.isArray(review.hypotheses)) return null;
    const output = draft.output as { readonly executiveAnswer: string;
      readonly themes: readonly { readonly claim: string;
      readonly confidence: "high" | "medium" | "low" }[] };
    if (review.themes.length !== screened.themes.length
      || review.themes.length !== output.themes.length
      || !hasFrozenHypothesisPositions(snapshot.hypotheses,
        review.hypotheses)) return null;
    const owners = new Map(snapshot.sources.map((source) => [
      `${source.transcriptId}:${source.sourceVersion}`, source.respondentId ]));
    const authorizations: ReviewerItemAuthorization[] = [];
    const authorizationIds = new Set<string>();
    const authorize = async (kind: ReviewerItemRequest["kind"], position: number,
      action: "accept" | "edit", item: unknown): Promise<boolean> => {
      const request: ReviewerItemRequest = { studyId, proposalId: review.proposalId,
        decisionReceiptId: review.decisionReceiptId, kind, position,
        itemDigest: await analystTextDigest(reviewedJson(item)),
        bindingDigest: qualification.bindingDigest };
      const receipt = await port.authorizeDecision(request);
      if (!receipt || !exact(receipt, [...Object.keys(request),
        "authorizationReceiptId", "reviewerAuthUserId", "action", "quoteId",
        "sourceSetVersion", "consentRevision", "reviewerReceiptId",
        "briefVersion", "guideDigest", "pricingConfigVersion"])
        || !uuid.test(receipt.authorizationReceiptId)
        || authorizationIds.has(receipt.authorizationReceiptId.toLowerCase())
        || !Object.entries(request).every(([key, value]) =>
          receipt[key as keyof ReviewerItemAuthorization] === value)
        || receipt.reviewerAuthUserId !== review.reviewerAuthUserId
        || receipt.action !== action || receipt.quoteId !== snapshot.quoteId
        || receipt.sourceSetVersion !== snapshot.sourceSetVersion
        || receipt.consentRevision !== snapshot.consentRevision
        || receipt.reviewerReceiptId !== snapshot.reviewerReceiptId
        || receipt.briefVersion !== snapshot.briefVersion
        || receipt.guideDigest !== snapshot.guideDigest
        || receipt.pricingConfigVersion !== snapshot.pricingConfigVersion) return false;
      authorizationIds.add(receipt.authorizationReceiptId.toLowerCase());
      authorizations.push(receipt);
      return true;
    };
    const executive = review.executiveAnswer;
    if (!exact(executive, ["action", "text", "textDigest",
      "qualificationReceiptId"])
      || (executive.action !== "accept" && executive.action !== "edit")
      || !executive.text?.trim() || !digest.test(executive.textDigest)
      || executive.textDigest !== await analystTextDigest(executive.text)
      || !uuid.test(executive.qualificationReceiptId)
      || (executive.action === "accept" && executive.text !== output.executiveAnswer)
      // Executive text has no claim-to-source membership in this DTO.
      || isUniversalRespondentClaim(executive.text)
      || !await authorize("executive", 1, executive.action, executive)) return null;
    for (const [index, decision] of review.themes.entries()) {
      const evidence = screened.themes[index];
      const proposed = output.themes[index];
      if (!evidence || !proposed || !exact(decision, ["position", "action",
        "claim", "confidence", "claimDigest", "claimQualificationReceiptId",
        "count", "total", "supportingSources", "contradictingSources", "supportingQuotes",
        "contradictingQuotes"])
        || decision.position !== index + 1
        || !["accept", "edit"].includes(decision.action)
        || !decision.claim?.trim()
        || !digest.test(decision.claimDigest)
        || decision.claimDigest !== await analystTextDigest(decision.claim)
        || !uuid.test(decision.claimQualificationReceiptId)
        || (decision.action === "accept" && decision.claim !== proposed.claim)
        || decision.confidence !== proposed.confidence
        || decision.count !== (draft.output as { themes: { count: number }[] })
          .themes[index]?.count
        || decision.total !== snapshot.approvedSessions.length
        || !claimCountLanguageConsistent(decision.claim, decision.count,
          decision.total, Array.isArray(decision.contradictingSources)
            ? decision.contradictingSources.length : -1)
        || !Array.isArray(decision.supportingSources)
        || !Array.isArray(decision.contradictingSources)
        || decision.supportingSources.some((source: { transcriptId: string;
          sourceVersion: string }) => !exact(source,
          ["transcriptId", "sourceVersion"])
          || !uuid.test(source.transcriptId) || !uuid.test(source.sourceVersion))
        || decision.contradictingSources.some((source: { transcriptId: string;
          sourceVersion: string }) => !exact(source,
          ["transcriptId", "sourceVersion"])
          || !uuid.test(source.transcriptId) || !uuid.test(source.sourceVersion))
        || !decision.supportingQuotes.every((quote: VerifiedEvidence) => exact(quote,
          ["studyId", "transcriptId", "sourceVersion", "startChar", "endChar",
            "exactText", "confidence"]))
        || !decision.contradictingQuotes.every((quote: VerifiedEvidence) => exact(quote,
          ["studyId", "transcriptId", "sourceVersion", "startChar", "endChar",
            "exactText", "confidence"]))
        || quoteSet(decision.supportingQuotes) !== quoteSet(evidence.supportingQuotes)
        || quoteSet(decision.contradictingQuotes) !== quoteSet(evidence.contradictingQuotes))
        return null;
      const sourceKeys: string[] = decision.supportingSources.map((source: {
        transcriptId: string; sourceVersion: string }) =>
        `${source.transcriptId}:${source.sourceVersion}`);
      const supporting = new Set(sourceKeys.map((key: string) => owners.get(key)));
      const contraryKeys: string[] = decision.contradictingSources.map((source: {
        transcriptId: string; sourceVersion: string }) =>
        `${source.transcriptId}:${source.sourceVersion}`);
      if (supporting.has(undefined) || supporting.size !== decision.count
        || new Set(sourceKeys).size !== sourceKeys.length
        || new Set(contraryKeys).size !== contraryKeys.length
        || contraryKeys.some((key: string) => !owners.has(key))
        || decision.supportingQuotes.some((quote: VerifiedEvidence) => !sourceKeys.includes(
          `${quote.transcriptId}:${quote.sourceVersion}`))
        || decision.contradictingQuotes.some((quote: VerifiedEvidence) =>
          !contraryKeys.includes(`${quote.transcriptId}:${quote.sourceVersion}`))
        || !await authorize("theme", index + 1, decision.action, decision)) return null;
    }
    const positions = new Set(review.themes.map((item) => item.position));
    const reviewedHypotheses = new Set<string>();
    for (const [index, decision] of review.hypotheses.entries()) {
      if (!exact(decision, ["hypothesis", "action", "reviewedText",
        "reviewedTextDigest", "textQualificationReceiptId", "themePositions",
        "score", "interpretation"])
        || !exact(decision.score, ["numerator", "denominator"])
        || !snapshot.hypotheses.includes(decision.hypothesis)
        || reviewedHypotheses.has(decision.hypothesis)
        || !["accept", "edit"].includes(decision.action)
        || !decision.reviewedText?.trim()
        || !digest.test(decision.reviewedTextDigest)
        || decision.reviewedTextDigest !== await analystTextDigest(decision.reviewedText)
        || !uuid.test(decision.textQualificationReceiptId)
        || (decision.action === "accept"
          && decision.reviewedText !== decision.hypothesis)
        || !Array.isArray(decision.themePositions)
        || decision.themePositions.length === 0
        || new Set(decision.themePositions).size !== decision.themePositions.length
        || decision.themePositions.some((position: number) => !positions.has(position))) return null;
      reviewedHypotheses.add(decision.hypothesis);
      const supporting = new Set<string>();
      const contradicting = new Set<string>();
      for (const position of decision.themePositions) {
        const theme = review.themes[position - 1];
        if (!theme) return null;
        for (const source of theme.supportingSources) {
          const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
          if (!owner) return null;
          supporting.add(owner);
        }
        for (const source of theme.contradictingSources) {
          const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
          if (!owner) return null;
          contradicting.add(owner);
        }
      }
      const numerator = supporting.size - contradicting.size;
      const interpretation = numerator > 0 ? "more_supporting_evidence"
        : numerator < 0 ? "more_contradicting_evidence" : "balanced_or_mixed";
      if (decision.score.numerator !== numerator
        || decision.score.denominator !== snapshot.approvedSessions.length
        || decision.interpretation !== interpretation
        || !await authorize("hypothesis", index + 1, decision.action, decision)) return null;
    }
    const second = await port.loadCurrent(studyId);
    if (!second || !same(second, first)) return null;
    for (const receipt of authorizations) {
      const request: ReviewerItemRequest = { studyId: receipt.studyId,
        proposalId: receipt.proposalId, decisionReceiptId: receipt.decisionReceiptId,
        kind: receipt.kind, position: receipt.position,
        itemDigest: receipt.itemDigest, bindingDigest: receipt.bindingDigest };
      if (!same(await port.authorizeDecision(request), receipt)) return null;
    }
    return { scope: "restricted_review_preflight", studyId,
      proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId,
      bindingDigest: qualification.bindingDigest,
      reviewDigest: await analystTextDigest(reviewedJson({ review, authorizations })) };
  } catch { return null; }
}
