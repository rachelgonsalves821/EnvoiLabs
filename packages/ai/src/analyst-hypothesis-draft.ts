import { BriefSchema, type Brief } from "@envoi-labs/contracts";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { ReportSnapshot, QuoteIdentity } from "./reviewed-report-bridge.js";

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
