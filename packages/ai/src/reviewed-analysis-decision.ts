import { analystTextDigest } from "./analyst-draft.js";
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
  readonly themes: readonly { readonly position: number;
    readonly action: "accept" | "edit" | "drop";
    readonly claim: string; readonly confidence: "high" | "medium" | "low";
    readonly claimDigest: string;
    readonly claimQualificationReceiptId: string;
    readonly count: number; readonly total: number;
    readonly supportingQuotes: readonly VerifiedEvidence[];
    readonly contradictingQuotes: readonly VerifiedEvidence[] }[];
  readonly hypotheses: readonly { readonly hypothesis: string;
    readonly action: "accept" | "edit" | "drop";
    readonly themePositions: readonly number[];
    readonly score: { readonly numerator: number; readonly denominator: number };
    readonly interpretation: "more_supporting_evidence" |
      "more_contradicting_evidence" | "balanced_or_mixed" }[];
}

export interface ReviewedAnalysisDecisionPort {
  /** Restricted DB read; model and caller must not supply the review receipt. */
  loadCurrent(studyId: string): Promise<{ readonly snapshot: FrozenQualifiedAnalysisSnapshot;
    readonly review: TrustedReviewedAnalysisDecision } | null>;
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
  JSON.stringify(left) === JSON.stringify(right);
const quoteKey = (quote: VerifiedEvidence): string => JSON.stringify([
  quote.studyId, quote.transcriptId, quote.sourceVersion,
  quote.startChar, quote.endChar, quote.exactText, quote.confidence ]);
const quoteSet = (quotes: readonly VerifiedEvidence[]): string =>
  quotes.map(quoteKey).sort().join("\n");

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
        "bindingDigest", "draftDigest", "screenedDigest", "themes", "hypotheses"])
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
    const output = draft.output as { readonly themes: readonly { readonly claim: string;
      readonly confidence: "high" | "medium" | "low" }[] };
    if (review.themes.length !== screened.themes.length
      || review.themes.length !== output.themes.length
      || review.hypotheses.length !== snapshot.hypotheses.length) return null;
    const owners = new Map(snapshot.sources.map((source) => [
      `${source.transcriptId}:${source.sourceVersion}`, source.respondentId ]));
    for (const [index, decision] of review.themes.entries()) {
      const evidence = screened.themes[index];
      const proposed = output.themes[index];
      if (!evidence || !proposed || !exact(decision, ["position", "action",
        "claim", "confidence", "claimDigest", "claimQualificationReceiptId",
        "count", "total", "supportingQuotes", "contradictingQuotes"])
        || decision.position !== index + 1
        || !["accept", "edit"].includes(decision.action)
        || !decision.claim?.trim()
        || !digest.test(decision.claimDigest)
        || decision.claimDigest !== await analystTextDigest(decision.claim)
        || !uuid.test(decision.claimQualificationReceiptId)
        || (decision.action === "accept" && decision.claim !== proposed.claim)
        || decision.confidence !== proposed.confidence
        || decision.total !== snapshot.approvedSessions.length
        || !decision.supportingQuotes.every((quote: VerifiedEvidence) => exact(quote,
          ["studyId", "transcriptId", "sourceVersion", "startChar", "endChar",
            "exactText", "confidence"]))
        || !decision.contradictingQuotes.every((quote: VerifiedEvidence) => exact(quote,
          ["studyId", "transcriptId", "sourceVersion", "startChar", "endChar",
            "exactText", "confidence"]))
        || quoteSet(decision.supportingQuotes) !== quoteSet(evidence.supportingQuotes)
        || quoteSet(decision.contradictingQuotes) !== quoteSet(evidence.contradictingQuotes))
        return null;
      const supporting = new Set(decision.supportingQuotes.map((quote: VerifiedEvidence) =>
        owners.get(`${quote.transcriptId}:${quote.sourceVersion}`)));
      if (supporting.has(undefined) || supporting.size !== decision.count) return null;
    }
    const positions = new Set(review.themes.map((item) => item.position));
    const reviewedHypotheses = new Set<string>();
    for (const decision of review.hypotheses) {
      if (!exact(decision, ["hypothesis", "action", "themePositions", "score",
        "interpretation"]) || !exact(decision.score, ["numerator", "denominator"])
        || !snapshot.hypotheses.includes(decision.hypothesis)
        || reviewedHypotheses.has(decision.hypothesis)
        || !["accept", "edit"].includes(decision.action)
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
        for (const quote of theme.supportingQuotes) {
          const owner = owners.get(`${quote.transcriptId}:${quote.sourceVersion}`);
          if (!owner) return null;
          supporting.add(owner);
        }
        for (const quote of theme.contradictingQuotes) {
          const owner = owners.get(`${quote.transcriptId}:${quote.sourceVersion}`);
          if (!owner) return null;
          contradicting.add(owner);
        }
      }
      const numerator = supporting.size - contradicting.size;
      const interpretation = numerator > 0 ? "more_supporting_evidence"
        : numerator < 0 ? "more_contradicting_evidence" : "balanced_or_mixed";
      if (decision.score.numerator !== numerator
        || decision.score.denominator !== snapshot.approvedSessions.length
        || decision.interpretation !== interpretation) return null;
    }
    const second = await port.loadCurrent(studyId);
    if (!second || !same(second, first)) return null;
    return { scope: "restricted_review_preflight", studyId,
      proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId,
      bindingDigest: qualification.bindingDigest,
      reviewDigest: await analystTextDigest(JSON.stringify(review)) };
  } catch { return null; }
}
