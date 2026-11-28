import { analystTextDigest } from "./analyst-draft.js";
import { screenAnalystMapReduceV2Evidence,
  type AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import type { VerifiedEvidence } from "./report-evidence.js";
import { qualifiedAnalysisBindingKey,
  type FrozenQualifiedAnalysisSnapshot } from "./current-analysis-run.js";

/** Structural, source-bound qualification for restricted storage only. A human
 * must still review whether each private claim is semantically supported. */
export interface PrivateAnalysisQualification {
  readonly scope: "private_evidence_only";
  readonly studyId: string;
  readonly quoteId: string;
  readonly reviewerReceiptId: string;
  readonly bindingDigest: string;
  readonly draftDigest: string;
  readonly screenedDigest: string;
  /** Exact UTF-8 JSON bytes to send to the separate restricted validator. */
  readonly draftJson: string;
  readonly screenedJson: string;
}

const ownKeys = (value: unknown, expected: readonly string[]): boolean =>
  !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === [...expected].sort().join(",");
const draftKeys = ["output", "model", "promptVersion", "promptDigest", "studyId",
  "decisionQuestionDigest", "sources", "inputTokens", "outputTokens", "latencyMs",
  "costMicros", "mapPromptVersion", "mapPromptDigest", "mapCount", "briefDigest",
  "mapEvidence"] as const;
const sourceKeys = ["transcriptId", "sourceVersion", "questionId", "redactedDigest",
  "policyDigest", "qualificationDigest"] as const;
const codeKeys = ["transcriptId", "sourceVersion", "questionId", "startChar",
  "endChar", "exactText"] as const;
const quoteKeys = ["studyId", "transcriptId", "sourceVersion", "startChar",
  "endChar", "exactText", "confidence"] as const;

export async function qualifyPrivateAnalysisOutput(
  snapshot: FrozenQualifiedAnalysisSnapshot, draft: AnalystMapReduceDraft,
  screened: ScreenedAnalystEvidence,
): Promise<PrivateAnalysisQualification | null> {
  try {
    const bindingKey = await qualifiedAnalysisBindingKey(snapshot, snapshot.studyId);
    if (!bindingKey || !ownKeys(draft, draftKeys) || draft.studyId !== snapshot.studyId
      || [draft.inputTokens, draft.outputTokens, draft.latencyMs, draft.costMicros]
        .some((value) => !Number.isSafeInteger(value) || value < 0)
      || !Array.isArray(draft.sources) || draft.sources.length !== snapshot.sources.length
      || !draft.sources.every((source) => ownKeys(source, sourceKeys))
      || !Array.isArray(draft.mapEvidence)
      || !draft.mapEvidence.every((code) => ownKeys(code, codeKeys))
      || !ownKeys(screened, ["themes", "decisions"])
      || !Array.isArray(screened.themes) || !Array.isArray(screened.decisions)
      || screened.themes.length === 0 || screened.decisions.length === 0
      || screened.decisions.some((decision) => !ownKeys(decision,
        ["themePosition", "side", "candidateIndex", "action"])
        || decision.action !== "accept")
      || screened.themes.some((theme) => !ownKeys(theme,
        ["position", "supportingQuotes", "contradictingQuotes"])
        || !theme.supportingQuotes.every((quote: VerifiedEvidence) => ownKeys(quote, quoteKeys))
        || !theme.contradictingQuotes.every((quote: VerifiedEvidence) => ownKeys(quote, quoteKeys))))
      return null;
    const redone = await screenAnalystMapReduceV2Evidence({
      readCurrent: async () => snapshot,
      authorize: async () => true,
    }, draft);
    if (!redone || JSON.stringify(redone) !== JSON.stringify(screened)) return null;
    const owners = new Map(snapshot.sources.map((source) =>
      [`${source.transcriptId}:${source.sourceVersion}`, source.respondentId]));
    const output = draft.output as { themes: readonly { count: number; total: number }[] };
    if (output.themes.length !== screened.themes.length) return null;
    for (const [index, theme] of screened.themes.entries()) {
      if (theme.position !== index + 1) return null;
      const supporters = new Set(theme.supportingQuotes.map((quote: VerifiedEvidence) =>
        owners.get(`${quote.transcriptId}:${quote.sourceVersion}`)));
      // The public evidence cap is ten representative quotes. Larger counts
      // stay private until an independent reviewer supplies full membership.
      const count = output.themes[index]?.count;
      if (supporters.has(undefined) || !Number.isSafeInteger(count)
        || (count! <= 10 ? supporters.size !== count
          : supporters.size !== 10 || count! > snapshot.approvedSessions.length)
        || output.themes[index]?.total !== snapshot.approvedSessions.length) return null;
    }
    const draftJson = JSON.stringify(draft);
    const screenedJson = JSON.stringify(screened);
    if (new TextEncoder().encode(draftJson).length > 1048576
      || new TextEncoder().encode(screenedJson).length > 1048576) return null;
    return { scope: "private_evidence_only", studyId: snapshot.studyId,
      quoteId: snapshot.quoteId, reviewerReceiptId: snapshot.reviewerReceiptId,
      bindingDigest: await analystTextDigest(bindingKey),
      draftDigest: await analystTextDigest(draftJson),
      screenedDigest: await analystTextDigest(screenedJson), draftJson, screenedJson };
  } catch { return null; }
}
