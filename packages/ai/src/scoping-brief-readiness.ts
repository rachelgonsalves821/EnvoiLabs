import { BriefSchema, GuideDraftSchema, type Brief, type GuideDraft } from "@envoi-labs/contracts";
import { behavioral, type ScopingState } from "./scoping-flow.js";

export interface ScopingBriefStructure {
  readonly brief: Brief;
  readonly guide: GuideDraft;
  /** Structural checks cannot authorize screening, pricing or launch. */
  readonly humanReviewRequired: true;
}

/** Only a structural preflight before the independent researcher guide review. */
export function assessScopingBriefStructure(state: ScopingState,
  guide: unknown, nowEpochMs: number): ScopingBriefStructure | null {
  if (state.stage !== "complete" || !Number.isFinite(nowEpochMs)) return null;
  const parsedBrief = BriefSchema.safeParse(state.brief);
  const parsedGuide = GuideDraftSchema.safeParse(guide);
  if (!parsedBrief.success || !parsedGuide.success) return null;
  const brief = parsedBrief.data;
  const questions = parsedGuide.data.coreQuestions;
  const unique = (values: readonly string[]) =>
    new Set(values.map((value) => value.trim().toLocaleLowerCase())).size === values.length;
  if (brief.hypotheses.length < 2 || brief.hypotheses.length > 3
    || !unique(brief.hypotheses)
    || brief.targetCompletes < 10
    || Date.parse(brief.deadlineAt) <= nowEpochMs
    || !brief.criteria.some((item) => item.kind === "must")
    || !brief.criteria.some((item) => item.kind === "nice")
    || brief.criteria.some((item) => !behavioral(item.text))
    || !unique(brief.criteria.map((item) => item.text))
    || !unique(questions)
    || questions.some((question) => !question.endsWith("?"))) return null;
  return { brief, guide: parsedGuide.data, humanReviewRequired: true };
}
