import { BriefSchema, type Brief } from "@envoi-labs/contracts";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { ReportSnapshot, QuoteIdentity } from "./reviewed-report-bridge.js";
import { analystTextDigest } from "./analyst-draft.js";

export interface HypothesisEvidenceLink {
  readonly hypothesis: string;
  /** Reviewed theme positions whose accepted quote sides bear on this hypothesis. */
  readonly themePositions: readonly number[];
}

export interface PrivateHypothesisAssessment {
  readonly hypothesis: string;
  /** Signed respondent balance, not a percentage or a claim of statistical confidence. */
  readonly score: { readonly numerator: number; readonly denominator: number };
  readonly provisionalInterpretation: "more_supporting_evidence" |
    "more_contradicting_evidence" | "balanced_or_mixed" | "no_linked_evidence";
  readonly supportingRespondents: number;
  readonly contradictingRespondents: number;
  readonly mixedRespondents: number;
  readonly supportingQuotes: readonly QuoteIdentity[];
  readonly contradictingQuotes: readonly QuoteIdentity[];
}

export interface PrivateNextStudyDraft {
  readonly reviewRequired: true;
  readonly brief: Brief;
  readonly assessments: readonly PrivateHypothesisAssessment[];
  /** A price and public report shape require separate Platform contracts. */
}

export interface QualifiedHypothesisSnapshot extends ReportSnapshot {
  readonly policyDigest: string;
  readonly qualificationDigest: string;
}

export interface ReviewedHypothesisLinks {
  /** Immutable receipt from an independently authorized reviewer, never model output. */
  readonly reviewerReceiptId: string;
  readonly links: readonly HypothesisEvidenceLink[];
}

export interface PrivateNextStudyQuote {
  readonly reportId: string;
  readonly studyId: string;
  readonly reviewerReceiptId: string;
  readonly populationDigest: string;
  readonly briefDigest: string;
  readonly pricingConfigVersion: number;
  readonly currency: "USD";
  readonly targetCompletes: number;
  readonly coreQuestionCount: number;
  readonly totalCents: number;
}

export interface ReviewedHypothesisPort {
  /** Current qualified sources, approved membership and policy from the restricted reader. */
  loadCurrent(reportId: string): Promise<QualifiedHypothesisSnapshot | null>;
  /** Current independently reviewed links; no model-supplied decision is accepted. */
  loadReviewedLinks(reportId: string): Promise<ReviewedHypothesisLinks | null>;
  /** Platform freezes a versioned quote against this exact reviewed brief/population. */
  quoteReviewedBrief(input: { readonly reportId: string; readonly studyId: string;
    readonly reviewerReceiptId: string; readonly populationDigest: string;
    readonly briefDigest: string; readonly targetCompletes: number }):
    Promise<PrivateNextStudyQuote | null>;
}

export interface PricedPrivateNextStudyDraft extends PrivateNextStudyDraft {
  readonly quote: PrivateNextStudyQuote;
}

const hexDigest = /^[0-9a-f]{64}$/i;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function currentKey(snapshot: QualifiedHypothesisSnapshot, review: ReviewedHypothesisLinks): string {
  return JSON.stringify({ reportId: snapshot.reportId, studyId: snapshot.studyId,
    policyDigest: snapshot.policyDigest, qualificationDigest: snapshot.qualificationDigest,
    findings: [...snapshot.findings].sort((a, b) => a.position - b.position),
    approvedRespondentIds: [...snapshot.approvedRespondentIds].sort(),
    sourceRespondents: [...snapshot.sourceRespondents].sort((a, b) =>
      a.transcriptId.localeCompare(b.transcriptId)),
    reviewedSupport: [...snapshot.reviewedSupport].map((item) => ({ position: item.position,
      sources: [...item.sources].sort((a, b) => a.transcriptId.localeCompare(b.transcriptId)) }))
      .sort((a, b) => a.position - b.position),
    reviewerReceiptId: review.reviewerReceiptId,
    links: [...review.links].map((link) => ({ hypothesis: link.hypothesis,
      themePositions: [...link.themePositions].sort((a, b) => a - b) }))
      .sort((a, b) => a.hypothesis.localeCompare(b.hypothesis)) });
}

/** A private reviewer/quote preparation seam, not a public hypothesis publisher. */
export async function prepareReviewedHypothesisProposal(port: ReviewedHypothesisPort,
  reportId: string, screened: ScreenedAnalystEvidence, hypotheses: readonly string[],
  proposedBrief: unknown): Promise<PricedPrivateNextStudyDraft | null> {
  try {
    const [current, reviewed] = await Promise.all([
      port.loadCurrent(reportId), port.loadReviewedLinks(reportId) ]);
    if (!current || !reviewed || current.reportId !== reportId
      || !uuid.test(current.studyId) || !uuid.test(reviewed.reviewerReceiptId)
      || !hexDigest.test(current.policyDigest)
      || !hexDigest.test(current.qualificationDigest)) return null;
    const frozen = structuredClone(screened);
    const assessment = draftHypothesisAssessment(frozen, current, hypotheses,
      reviewed.links, proposedBrief);
    if (!assessment || assessment.assessments.some((item) =>
      item.supportingRespondents + item.contradictingRespondents === 0)) return null;
    for (const link of reviewed.links) for (const position of link.themePositions) {
      const theme = frozen.themes.find((item) => item.position === position);
      const support = current.reviewedSupport.find((item) => item.position === position);
      if (!theme || !support || !theme.supportingQuotes.every((quote) =>
        support.sources.some((source) => source.transcriptId === quote.transcriptId
          && source.sourceVersion === quote.sourceVersion))) return null;
    }
    // The reviewed manifest can contain supporters beyond the ten public quote
    // slots. Score distinct current respondent owners from that full manifest.
    const owners = new Map(current.sourceRespondents.map((source) => [
      `${source.transcriptId}:${source.sourceVersion}`, source.respondentId ]));
    const assessments = assessment.assessments.map((item) => {
      const link = reviewed.links.find((entry) => entry.hypothesis === item.hypothesis)!;
      const supporting = new Set<string>();
      for (const position of link.themePositions) {
        const manifest = current.reviewedSupport.find((entry) => entry.position === position)!;
        for (const source of manifest.sources) {
          const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
          if (!owner) return null;
          supporting.add(owner);
        }
      }
      const contradicting = new Set<string>();
      for (const quote of item.contradictingQuotes) {
        const owner = owners.get(`${quote.transcriptId}:${quote.sourceVersion}`);
        if (!owner) return null;
        contradicting.add(owner);
      }
      const numerator = supporting.size - contradicting.size;
      return { ...item, score: { numerator, denominator: current.approvedRespondentIds.length },
        supportingRespondents: supporting.size,
        contradictingRespondents: contradicting.size,
        mixedRespondents: [...supporting].filter((id) => contradicting.has(id)).length,
        provisionalInterpretation: numerator > 0 ? "more_supporting_evidence" as const
          : numerator < 0 ? "more_contradicting_evidence" as const
            : "balanced_or_mixed" as const };
    });
    if (assessments.some((item) => !item)) return null;
    const key = currentKey(current, reviewed);
    const populationDigest = await analystTextDigest(key);
    const briefDigest = await analystTextDigest(JSON.stringify(assessment.brief));
    const quote = await port.quoteReviewedBrief({ reportId, studyId: current.studyId,
      reviewerReceiptId: reviewed.reviewerReceiptId, populationDigest, briefDigest,
      targetCompletes: assessment.brief.targetCompletes });
    const [latest, latestReview] = await Promise.all([
      port.loadCurrent(reportId), port.loadReviewedLinks(reportId) ]);
    if (!latest || !latestReview || currentKey(latest, latestReview) !== key
      || !quote || quote.reportId !== reportId || quote.studyId !== current.studyId
      || quote.reviewerReceiptId !== reviewed.reviewerReceiptId
      || quote.populationDigest !== populationDigest || quote.briefDigest !== briefDigest
      || quote.targetCompletes !== assessment.brief.targetCompletes
      || quote.currency !== "USD"
      || !Number.isSafeInteger(quote.pricingConfigVersion) || quote.pricingConfigVersion < 1
      || !Number.isSafeInteger(quote.coreQuestionCount) || quote.coreQuestionCount < 4
      || quote.coreQuestionCount > 10
      || !Number.isSafeInteger(quote.totalCents) || quote.totalCents <= 0)
      return null;
    return { ...assessment, assessments: assessments as PrivateHypothesisAssessment[],
      quote: Object.freeze({ ...quote }) };
  } catch { return null; }
}

/** Private analyst aid. Caller must supply the current restricted reviewed population and
 * previously screened map/reduce evidence; this never publishes model text or a price. */
export function draftHypothesisAssessment(screened: ScreenedAnalystEvidence,
  snapshot: ReportSnapshot, hypotheses: readonly string[], links: readonly HypothesisEvidenceLink[],
  proposedBrief: unknown): PrivateNextStudyDraft | null {
  const parsed = BriefSchema.safeParse(proposedBrief);
  if (!parsed.success || parsed.data.targetCompletes < 10
    || !Array.isArray(hypotheses) || hypotheses.length === 0
    || new Set(hypotheses).size !== hypotheses.length
    || hypotheses.some((value) => !value.trim())
    || links.length !== hypotheses.length
    || new Set(links.map((link) => link.hypothesis)).size !== hypotheses.length
    || snapshot.approvedRespondentIds.length < 10
    || new Set(snapshot.approvedRespondentIds).size !== snapshot.approvedRespondentIds.length
    || snapshot.sourceRespondents.length === 0) return null;
  const approved = new Set(snapshot.approvedRespondentIds);
  const owners = new Map<string, string>();
  for (const source of snapshot.sourceRespondents) {
    const key = `${source.transcriptId}:${source.sourceVersion}`;
    if (owners.has(key) || !approved.has(source.respondentId)) return null;
    owners.set(key, source.respondentId);
  }
  const assessments: PrivateHypothesisAssessment[] = [];
  for (const hypothesis of hypotheses) {
    const link = links.find((item) => item.hypothesis === hypothesis);
    if (!link || link.themePositions.length === 0
      || new Set(link.themePositions).size !== link.themePositions.length) return null;
    const themes = link.themePositions.map((position) =>
      screened.themes.find((theme) => theme.position === position));
    if (themes.some((theme) => !theme)) return null;
    const supportingQuotes = themes.flatMap((theme) => theme!.supportingQuotes);
    const contradictingQuotes = themes.flatMap((theme) => theme!.contradictingQuotes);
    const respondents = (quotes: typeof supportingQuotes) => {
      const ids = new Set<string>();
      for (const quote of quotes) {
        if (quote.studyId !== snapshot.studyId) return null;
        const owner = owners.get(`${quote.transcriptId}:${quote.sourceVersion}`);
        if (!owner) return null;
        ids.add(owner);
      }
      return ids;
    };
    const supporting = respondents(supportingQuotes);
    const contradicting = respondents(contradictingQuotes);
    if (!supporting || !contradicting) return null;
    const total = approved.size;
    const numerator = supporting.size - contradicting.size;
    const mixedRespondents = [...supporting].filter((id) => contradicting.has(id)).length;
    const provisionalInterpretation = supporting.size + contradicting.size === 0
      ? "no_linked_evidence" : numerator > 0 ? "more_supporting_evidence"
        : numerator < 0 ? "more_contradicting_evidence" : "balanced_or_mixed";
    const publicIdentity = (quote: typeof supportingQuotes[number]): QuoteIdentity => ({
      studyId: quote.studyId, transcriptId: quote.transcriptId,
      sourceVersion: quote.sourceVersion, startChar: quote.startChar,
      endChar: quote.endChar, exactText: quote.exactText,
    });
    assessments.push({ hypothesis, score: { numerator, denominator: total },
      provisionalInterpretation, supportingRespondents: supporting.size,
      contradictingRespondents: contradicting.size, mixedRespondents,
      supportingQuotes: supportingQuotes.map(publicIdentity),
      contradictingQuotes: contradictingQuotes.map(publicIdentity) });
  }
  return { reviewRequired: true, brief: parsed.data, assessments };
}
