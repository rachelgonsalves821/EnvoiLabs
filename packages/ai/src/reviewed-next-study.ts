import { BriefSchema, type Brief } from "@envoi-labs/contracts";
import { analystTextDigest } from "./analyst-draft.js";
import type { RestrictedReviewedTextProposal } from "./reviewed-analysis-text.js";

export interface FrozenReviewedNextStudy {
  readonly reviewed: RestrictedReviewedTextProposal;
  /** Gate 2's currently qualified source ownership, not model output. */
  readonly members: readonly { readonly transcriptId: string;
    readonly sourceVersion: string; readonly respondentId: string }[];
  readonly approvedRespondentIds: readonly string[];
  /** The current original-study brief version, read independently of review. */
  readonly currentStudyBriefVersion: number;
  /** Separately persisted human approval of this follow-up brief. */
  readonly brief: Brief;
  readonly briefApprovalReceiptId: string;
}

export interface ReviewedNextStudyQuote {
  readonly quoteId: string;
  readonly studyId: string;
  readonly pricingConfigVersion: number;
  readonly briefDigest: string;
  readonly reviewedDigest: string;
  readonly populationDigest: string;
  readonly currency: "USD";
  readonly totalCents: number;
  readonly targetCompletes: number;
  readonly coreQuestionCount: number;
}

export interface RestrictedNextStudyPort {
  /** Must use the actual independently authorized reviewed-text assembly. */
  loadCurrentReviewed(studyId: string): Promise<FrozenReviewedNextStudy | null>;
  /** Gate 2's frozen paid-quote/pricing authority, never a client price. */
  quoteReviewedBrief(input: { readonly studyId: string;
    readonly reviewedDigest: string; readonly populationDigest: string;
    readonly briefDigest: string; readonly briefApprovalReceiptId: string;
    readonly pricingConfigVersion: number }): Promise<ReviewedNextStudyQuote | null>;
}

export interface RestrictedNextStudyProposal {
  readonly scope: "restricted_unpublished_next_study";
  readonly studyId: string;
  readonly proposalId: string;
  readonly sourceSetVersion: string;
  readonly consentRevision: string;
  readonly decisionReceiptId: string;
  readonly briefApprovalReceiptId: string;
  readonly currentStudyBriefVersion: number;
  readonly reviewedDigest: string;
  readonly populationDigest: string;
  readonly briefDigest: string;
  readonly brief: Brief;
  readonly quote: ReviewedNextStudyQuote;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;

async function key(value: FrozenReviewedNextStudy, studyId: string): Promise<{
  reviewedDigest: string; populationDigest: string; briefDigest: string;
  entire: string } | null> {
  const { reviewed, members, approvedRespondentIds, currentStudyBriefVersion, brief,
    briefApprovalReceiptId } = value;
  if (reviewed.scope !== "restricted_reviewed_text_proposal"
    || reviewed.studyId !== studyId || !uuid.test(briefApprovalReceiptId)
    || !uuid.test(reviewed.proposalId) || !uuid.test(reviewed.decisionReceiptId)
    || !uuid.test(reviewed.sourceSetVersion) || !uuid.test(reviewed.consentRevision)
    || !digest.test(reviewed.bindingDigest) || !digest.test(reviewed.reviewDigest)
    || !Number.isSafeInteger(currentStudyBriefVersion)
    || currentStudyBriefVersion < 1
    || reviewed.briefVersion !== currentStudyBriefVersion
    || !reviewed.executiveAnswer?.text?.trim()
    || !uuid.test(reviewed.executiveAnswer.authorizationReceiptId)
    || !uuid.test(reviewed.executiveAnswer.qualificationReceiptId)
    || !BriefSchema.safeParse(brief).success || brief.targetCompletes < 10
    || reviewed.hypotheses.length === 0 || reviewed.themes.length === 0
    || brief.hypotheses.length !== reviewed.hypotheses.length
    || brief.hypotheses.some((item, i) => item !== reviewed.hypotheses[i]?.reviewedText)
    || approvedRespondentIds.length < 10
    || new Set(approvedRespondentIds).size !== approvedRespondentIds.length
    || members.length === 0) return null;
  const owners = new Map<string, string>();
  const transcriptIds = new Set<string>();
  for (const member of members) {
    const source = `${member.transcriptId}:${member.sourceVersion}`;
    if (!uuid.test(member.transcriptId) || !uuid.test(member.sourceVersion)
      || !uuid.test(member.respondentId) || owners.has(source)
      || transcriptIds.has(member.transcriptId.toLowerCase())
      || !approvedRespondentIds.includes(member.respondentId)) return null;
    owners.set(source, member.respondentId);
    transcriptIds.add(member.transcriptId.toLowerCase());
  }
  for (const theme of reviewed.themes) {
    const support = new Set<string>();
    const supportKeys = new Set(theme.supportingSources.map((source) =>
      `${source.transcriptId}:${source.sourceVersion}`));
    const contraryKeys = new Set(theme.contradictingSources?.map((source) =>
      `${source.transcriptId}:${source.sourceVersion}`));
    for (const source of theme.supportingSources) {
      const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
      if (!owner || support.has(owner)) return null;
      support.add(owner);
    }
    if (theme.count !== support.size || theme.total !== approvedRespondentIds.length
      || !uuid.test(theme.authorizationReceiptId)
      || theme.supportingQuotes.some((quote) => quote.studyId !== studyId
        || !supportKeys.has(`${quote.transcriptId}:${quote.sourceVersion}`))
      || !theme.contradictingSources
      || contraryKeys.size !== theme.contradictingSources.length
      || theme.contradictingSources.some((source) =>
        !owners.has(`${source.transcriptId}:${source.sourceVersion}`))
      || theme.contradictingQuotes.some((quote) => quote.studyId !== studyId
        || !contraryKeys.has(`${quote.transcriptId}:${quote.sourceVersion}`))) return null;
  }
  for (const hypothesis of reviewed.hypotheses) {
    if (!uuid.test(hypothesis.authorizationReceiptId)
      || !uuid.test(hypothesis.textQualificationReceiptId)
      || !Number.isSafeInteger(hypothesis.score.numerator)
      || hypothesis.score.denominator !== approvedRespondentIds.length
      || hypothesis.themePositions.length === 0
      || hypothesis.themePositions.some((position) =>
        !reviewed.themes.some((theme) => theme.position === position))) return null;
    const support = new Set<string>();
    const contradictions = new Set<string>();
    for (const position of hypothesis.themePositions) {
      const theme = reviewed.themes.find((item) => item.position === position)!;
      for (const source of theme.supportingSources) {
        const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
        if (!owner) return null;
        support.add(owner);
      }
      for (const source of theme.contradictingSources) {
        const owner = owners.get(`${source.transcriptId}:${source.sourceVersion}`);
        if (!owner) return null;
        contradictions.add(owner);
      }
    }
    if (hypothesis.score.numerator !== support.size - contradictions.size) return null;
  }
  const populationDigest = await analystTextDigest(JSON.stringify({
    approvedRespondentIds: [...approvedRespondentIds].sort(),
    members: [...members].sort((a, b) => a.transcriptId.localeCompare(b.transcriptId)) }));
  const reviewedDigest = await analystTextDigest(JSON.stringify(reviewed));
  const briefDigest = await analystTextDigest(JSON.stringify(brief));
  return { populationDigest, reviewedDigest, briefDigest,
    entire: JSON.stringify({ reviewedDigest, populationDigest, briefDigest,
      briefApprovalReceiptId, currentStudyBriefVersion }) };
}

/** Restricted output only. The locked Gate 2 sink must recheck every receipt. */
export async function prepareRestrictedNextStudy(port: RestrictedNextStudyPort,
  studyId: string): Promise<RestrictedNextStudyProposal | null> {
  if (!uuid.test(studyId)) return null;
  try {
    const first = await port.loadCurrentReviewed(studyId);
    if (!first) return null;
    const binding = await key(first, studyId);
    if (!binding) return null;
    const quote = await port.quoteReviewedBrief({ studyId, ...binding,
      briefApprovalReceiptId: first.briefApprovalReceiptId,
      pricingConfigVersion: first.reviewed.pricingConfigVersion });
    const latest = await port.loadCurrentReviewed(studyId);
    const latestBinding = latest && await key(latest, studyId);
    if (!quote || !latest || !latestBinding
      || latestBinding.entire !== binding.entire
      || quote.studyId !== studyId || !uuid.test(quote.quoteId)
      || quote.reviewedDigest !== binding.reviewedDigest
      || quote.populationDigest !== binding.populationDigest
      || quote.briefDigest !== binding.briefDigest
      || quote.pricingConfigVersion !== first.reviewed.pricingConfigVersion
      || quote.currency !== "USD"
      || quote.targetCompletes !== first.brief.targetCompletes
      || !Number.isSafeInteger(quote.coreQuestionCount)
      || quote.coreQuestionCount < 4 || quote.coreQuestionCount > 10
      || !Number.isSafeInteger(quote.totalCents) || quote.totalCents <= 0)
      return null;
    return { scope: "restricted_unpublished_next_study", studyId,
      proposalId: first.reviewed.proposalId,
      sourceSetVersion: first.reviewed.sourceSetVersion,
      consentRevision: first.reviewed.consentRevision,
      decisionReceiptId: first.reviewed.decisionReceiptId,
      briefApprovalReceiptId: first.briefApprovalReceiptId,
      currentStudyBriefVersion: first.currentStudyBriefVersion,
      reviewedDigest: binding.reviewedDigest,
      populationDigest: binding.populationDigest,
      briefDigest: binding.briefDigest, brief: structuredClone(first.brief),
      quote: { ...quote } };
  } catch { return null; }
}
