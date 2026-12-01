import { BriefPatchSchema, ScopingTurnSchema, type Brief, type BriefPatch } from "@envoi-labs/contracts";

export type ScopingStage = "decision" | "hypotheses" | "who" | "exclusions"
  | "targetCompletes" | "stimulus" | "deadlineAt" | "complete";

export interface ScopingState {
  readonly stage: ScopingStage;
  readonly brief: Readonly<BriefPatch>;
}

export interface AcceptedScopingTurn {
  readonly state: ScopingState;
  readonly message: string;
  readonly quickReplies: readonly string[];
  /** Persist this patch with a new brief version before presenting the next turn. */
  readonly briefPatch: Readonly<BriefPatch>;
  readonly changeAnnouncement: string;
}

/** An interview can explain reasons and language, not estimate prevalence. */
export function sizingPushback(goal: string): string | null {
  if (!/(?:what\s+(?:percent|percentage|proportion)|how\s+many\s+(?:(?:people|customers|users)\s+(?:(?:would|will|might)\s+)?(?:pay|buy|use)\b|(?:would|will|might)\s+(?:pay|buy|use)\b)|market\s+size|size\s+the\s+market)/iu.test(goal)) return null;
  return "Interviews can show why people choose and what they struggle with, but they cannot estimate a market percentage. Which decision should these interviews help you make?";
}

const order: readonly ScopingStage[] = ["decision", "hypotheses", "who", "exclusions",
  "targetCompletes", "stimulus", "deadlineAt", "complete"];

const singleQuestion = (message: string): boolean =>
  message.trim().split(/\s+/u).length <= 80 && (message.match(/\?/gu) ?? []).length === 1;

export const behavioral = (text: string): boolean =>
  /\b(?:in|within|during|over)\s+the\s+(?:last|past|previous)\s+\d+\s+(?:day|week|month|year)s?\b/iu.test(text);

/** Structural boundary for a model-proposed turn. No model text is persisted until
 * the caller versions the returned patch; a failed write must discard the turn. */
export function acceptScopingTurn(state: ScopingState, proposed: unknown): AcceptedScopingTurn | null {
  const parsed = ScopingTurnSchema.safeParse(proposed);
  if (!parsed.success || state.stage === "complete") return null;
  const { message, quickReplies, briefPatch } = parsed.data;
  if (!singleQuestion(message) || !quickReplies.includes("Something else")) return null;
  if (!BriefPatchSchema.safeParse(state.brief).success) return null;
  const keys = Object.keys(briefPatch);
  const previousCriteria = state.brief.criteria ?? [];
  let announcement: string;

  switch (state.stage) {
    case "decision":
      if (keys.length !== 1 || keys[0] !== "decision" || !briefPatch.decision?.trim()) return null;
      announcement = "Added the decision to your brief.";
      break;
    case "hypotheses":
      if (keys.length !== 1 || keys[0] !== "hypotheses"
        || !briefPatch.hypotheses || briefPatch.hypotheses.length < 2
        || briefPatch.hypotheses.length > 3) return null;
      announcement = `Added ${briefPatch.hypotheses.length} hypotheses to your brief.`;
      break;
    case "who":
      if (keys.length !== 1 || keys[0] !== "criteria" || previousCriteria.length
        || !briefPatch.criteria?.length || briefPatch.criteria.some((c) => c.kind === "exclude" || !behavioral(c.text))
        || !briefPatch.criteria.some((c) => c.kind === "must")
        || !briefPatch.criteria.some((c) => c.kind === "nice")) return null;
      announcement = `Added ${briefPatch.criteria.length} participation criteria to your brief.`;
      break;
    case "exclusions": {
      if (keys.length !== 1 || keys[0] !== "criteria" || !briefPatch.criteria
        || !previousCriteria.length || briefPatch.criteria.length < previousCriteria.length
        || previousCriteria.some((c, i) => JSON.stringify(c) !== JSON.stringify(briefPatch.criteria?.[i]))
        || briefPatch.criteria.slice(previousCriteria.length).some((c) => c.kind !== "exclude" || !behavioral(c.text))) return null;
      announcement = briefPatch.criteria.length === previousCriteria.length
        ? "Confirmed there are no additional exclusions."
        : `Added ${briefPatch.criteria.length - previousCriteria.length} exclusions to your brief.`;
      break;
    }
    case "targetCompletes":
      if (keys.length !== 1 || keys[0] !== "targetCompletes"
        || !briefPatch.targetCompletes || briefPatch.targetCompletes < 10) return null;
      announcement = "Added the number of interviews to your brief.";
      break;
    case "stimulus":
      if (keys.length !== 1 || keys[0] !== "stimulus" || briefPatch.stimulus === undefined) return null;
      announcement = "Updated the study stimulus in your brief.";
      break;
    case "deadlineAt":
      if (keys.length !== 1 || keys[0] !== "deadlineAt" || !briefPatch.deadlineAt) return null;
      announcement = "Added the deadline to your brief.";
      break;
  }

  const next = order[order.indexOf(state.stage) + 1];
  if (!next) return null;
  return { state: { stage: next, brief: { ...state.brief, ...briefPatch } },
    message, quickReplies, briefPatch, changeAnnouncement: announcement };
}
