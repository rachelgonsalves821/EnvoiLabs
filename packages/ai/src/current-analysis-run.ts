import type { LLMProvider } from "./index.js";
import { analystDeadline } from "./analyst-deadline.js";
import { analystTextDigest } from "./analyst-draft.js";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence,
  type AnalystMapReduceDraft, type AnalystMapReduceInput,
  type AnalystMapReduceSnapshot } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import { qualifyPrivateAnalysisOutput,
  type PrivateAnalysisQualification } from "./private-analysis-qualification.js";
import type { PrivateAnalysisAttestation } from "./private-analysis-attestation.js";

export interface FrozenQualifiedAnalysisSnapshot extends AnalystMapReduceSnapshot {
  /** Restricted approved-complete ownership, not returned to the model. */
  readonly approvedSessions: readonly { readonly respondentId: string;
    readonly sessionId: string }[];
  readonly guideDigest: string;
  readonly sources: readonly (AnalystMapReduceSnapshot["sources"][number] & {
    readonly respondentId: string;
    readonly sessionId: string;
    /** Independent Gate 1 publication receipt for this exact source. */
    readonly receipt: { readonly sourceVersion: string;
      readonly redactedTextDigest: string; readonly policyDigest: string;
      readonly qualificationDigest: string };
  })[];
  readonly sourceSetVersion: string;
  readonly quoteId: string;
  readonly consentRevision: string;
  readonly reviewerReceiptId: string;
  readonly briefVersion: number;
  readonly pricingConfigVersion: number;
}

export interface CurrentAnalysisPort {
  /** Restricted Gate 2 reader; all sources must be currently qualified and redacted. */
  readFrozenCurrent(studyId: string): Promise<FrozenQualifiedAnalysisSnapshot | null>;
  /** Current purpose grant, provider policy and exact frozen version binding. */
  authorizeCurrent(input: { readonly studyId: string; readonly purpose: "ai_analysis";
    readonly providerModel: string; readonly promptVersion: string;
    readonly promptDigest: string; readonly bindingDigest: string }): Promise<boolean>;
  /** Separate validator-role receipt after exact current-source qualification. */
  attestPrivateOutput(input: { readonly studyId: string; readonly quoteId: string;
    readonly reviewerReceiptId: string; readonly draft: AnalystMapReduceDraft;
    readonly screened: ScreenedAnalystEvidence;
    readonly qualification: PrivateAnalysisQualification }):
    Promise<PrivateAnalysisAttestation | null>;
  /** Atomic compare-and-store of a restricted proposal, never a public report. */
  writePrivateProposal(input: { readonly studyId: string; readonly bindingDigest: string;
    readonly bindingKey: string; readonly snapshot: FrozenQualifiedAnalysisSnapshot;
    /** Gate 2 must reject expiry under its final transaction lock. */
    readonly deadlineAtEpochMs: number;
    readonly draft: AnalystMapReduceDraft;
    readonly screened: ScreenedAnalystEvidence;
    readonly qualification: PrivateAnalysisQualification;
    readonly attestation: PrivateAnalysisAttestation },
    signal?: AbortSignal): Promise<boolean>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/i;

export async function qualifiedAnalysisBindingKey(value: FrozenQualifiedAnalysisSnapshot | null,
  studyId: string): Promise<string | null> {
  if (!value || value.studyId !== studyId || !uuid.test(value.sourceSetVersion)
    || !uuid.test(value.quoteId)
    || !uuid.test(value.consentRevision) || !uuid.test(value.reviewerReceiptId)
    || !Number.isSafeInteger(value.briefVersion) || value.briefVersion < 1
    || !Number.isSafeInteger(value.pricingConfigVersion) || value.pricingConfigVersion < 1
    || !digest.test(value.guideDigest)
    || !Array.isArray(value.guideQuestions) || value.guideQuestions.length < 4
    || value.guideQuestions.length > 10
    || value.guideQuestions.some((question) => !uuid.test(question.id)
      || !question.text?.trim())
    || new Set(value.guideQuestions.map((question) => question.id)).size
      !== value.guideQuestions.length
    || !Array.isArray(value.approvedSessions) || value.approvedSessions.length < 10
    || value.approvedSessions.some((entry) => !uuid.test(entry.respondentId)
      || !uuid.test(entry.sessionId))
    || new Set(value.approvedSessions.map((entry) => entry.respondentId)).size
      !== value.approvedSessions.length
    || new Set(value.approvedSessions.map((entry) => entry.sessionId)).size
      !== value.approvedSessions.length
    || !Array.isArray(value.sources)
    || value.sources.some((source) => !source || typeof source.redactedText !== "string")
    || value.sources.length !== value.approvedSessions.length * value.guideQuestions.length)
    return null;
  const approved = new Set(value.approvedSessions.map((entry) =>
    `${entry.respondentId}:${entry.sessionId}`));
  const questions = new Set(value.guideQuestions.map((question) => question.id));
  const slots = new Set<string>();
  const transcripts = new Set<string>();
  const versions = new Set<string>();
  const textDigests = await Promise.all(value.sources.map((source) =>
    analystTextDigest(source.redactedText)));
  for (const [index, source] of value.sources.entries()) {
    if (!source || source.studyId !== studyId
      || !uuid.test(source.transcriptId) || !uuid.test(source.sourceVersion)
      || !source.redactedText?.trim()
      || !approved.has(`${source.respondentId}:${source.sessionId}`)
      || !questions.has(source.questionId)
      || !digest.test(source.policyDigest) || !digest.test(source.qualificationDigest)
      || !source.receipt || source.receipt.sourceVersion !== source.sourceVersion
      || source.receipt.policyDigest !== source.policyDigest
      || source.receipt.qualificationDigest !== source.qualificationDigest
      || !digest.test(source.receipt.redactedTextDigest)
      || source.receipt.redactedTextDigest !== textDigests[index])
      return null;
    const slot = `${source.respondentId}:${source.sessionId}:${source.questionId}`;
    if (slots.has(slot) || transcripts.has(source.transcriptId)
      || versions.has(source.sourceVersion)) return null;
    slots.add(slot);
    transcripts.add(source.transcriptId);
    versions.add(source.sourceVersion);
  }
  return JSON.stringify({ studyId, quoteId: value.quoteId,
    sourceSetVersion: value.sourceSetVersion,
    consentRevision: value.consentRevision, reviewerReceiptId: value.reviewerReceiptId,
    briefVersion: value.briefVersion, pricingConfigVersion: value.pricingConfigVersion,
    guideDigest: value.guideDigest,
    approvedSessions: [...value.approvedSessions].sort((a, b) =>
      a.respondentId.localeCompare(b.respondentId)),
    decisionQuestion: value.decisionQuestion, hypotheses: value.hypotheses,
    guideQuestions: value.guideQuestions,
    sources: [...value.sources].map((source) => ({ studyId: source.studyId,
      transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
      respondentId: source.respondentId, sessionId: source.sessionId,
      questionId: source.questionId, redactedText: source.redactedText,
      policyDigest: source.policyDigest,
      qualificationDigest: source.qualificationDigest,
      receipt: source.receipt }))
      .sort((a, b) => a.transcriptId.localeCompare(b.transcriptId)) });
}

/** Injected private orchestration. The Platform sink must atomically compare the
 * binding against current DB source, consent, review and price versions. */
export async function runCurrentQualifiedAnalysis(port: CurrentAnalysisPort,
  provider: LLMProvider, input: AnalystMapReduceInput): Promise<"stored" | "withheld"> {
  const deadline = analystDeadline(input.timeoutMs);
  if (!deadline) return "withheld";
  try {
    const first = await deadline.run(() => port.readFrozenCurrent(input.studyId));
    const key = await deadline.run(() => qualifiedAnalysisBindingKey(first, input.studyId));
    if (!first || !key) return "withheld";
    const bindingDigest = await deadline.run(() => analystTextDigest(key));
    const stillCurrent = async () => {
      const current = await deadline.run(() => port.readFrozenCurrent(input.studyId));
      return await deadline.run(() => qualifiedAnalysisBindingKey(current, input.studyId)) === key;
    };
    const adapter = {
      readCurrent: async (studyId: string) => {
        const current = await deadline.run(() => port.readFrozenCurrent(studyId));
        return await deadline.run(() => qualifiedAnalysisBindingKey(current, input.studyId)) === key
          ? current : null;
      },
      authorize: async (request: { purpose: "ai_analysis"; providerModel: string;
        promptVersion: string; promptDigest: string }) =>
        request.purpose === "ai_analysis" && await stillCurrent()
          && await deadline.run(() => port.authorizeCurrent({ studyId: input.studyId,
            purpose: "ai_analysis", providerModel: request.providerModel,
            promptVersion: request.promptVersion, promptDigest: request.promptDigest,
            bindingDigest })) === true,
    };
    const draft = await deadline.run(() => runAnalystMapReduceDraft(adapter, provider,
      input, deadline));
    if (!draft || !await stillCurrent()) return "withheld";
    const screened = await deadline.run(() => screenAnalystMapReduceV2Evidence(adapter, draft));
    if (!screened || screened.themes.length === 0 || screened.decisions.length === 0
      || screened.decisions.some((decision) => decision.action !== "accept")
      || !await stillCurrent() || deadline.expired()) return "withheld";
    const qualification = await deadline.run(() =>
      qualifyPrivateAnalysisOutput(first, draft, screened));
    if (!qualification || qualification.bindingDigest !== bindingDigest
      || !await stillCurrent() || deadline.expired()) return "withheld";
    const attestation = await deadline.run(() => port.attestPrivateOutput({
      studyId: input.studyId, quoteId: first.quoteId,
      reviewerReceiptId: first.reviewerReceiptId, draft, screened,
      qualification }));
    if (!attestation || attestation.scope !== "restricted_private_output"
      || !uuid.test(attestation.receiptId)
      || attestation.bindingDigest !== bindingDigest
      || attestation.draftDigest !== qualification.draftDigest
      || attestation.screenedDigest !== qualification.screenedDigest
      || !await stillCurrent() || deadline.expired()) return "withheld";
    const stored = await deadline.run((signal) => port.writePrivateProposal({
      studyId: input.studyId, bindingDigest, bindingKey: key, snapshot: first,
      deadlineAtEpochMs: deadline.expiresAtEpochMs,
      draft, screened, qualification, attestation }, signal));
    return stored === true && !deadline.expired() ? "stored" : "withheld";
  } catch { return "withheld"; }
  finally { deadline.cancel(); }
}
