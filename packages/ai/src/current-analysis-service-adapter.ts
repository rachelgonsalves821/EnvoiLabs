import type { LLMProvider } from "./index.js";
import { analystTextDigest } from "./analyst-draft.js";
import type { AnalystMapReduceInput, AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import { qualifiedAnalysisBindingKey, runCurrentQualifiedAnalysis,
  type FrozenQualifiedAnalysisSnapshot, type CurrentAnalysisPort } from
  "./current-analysis-run.js";
import { createFrozenQualifiedAnalysisReader,
  type RestrictedQualifiedAnalysisReader } from "./qualified-analysis-reader.js";
import { attestQualifiedPrivateAnalysisOutput,
  type PrivateAnalysisAttestationPort } from "./private-analysis-attestation.js";
import { createAnalystAttemptLedger,
  type AnalystAttemptLedgerPort } from "./analyst-attempt-ledger.js";

export interface AnalysisServiceIdentity {
  /** All four values are derived by the trusted server, never model output. */
  readonly studyId: string;
  readonly quoteId: string;
  readonly researcherAuthUserId: string;
  readonly requestId: string;
}

type PromptTuple = { readonly providerModel: string;
  readonly promptVersion: string; readonly promptDigest: string };

export interface RestrictedAnalysisService extends RestrictedQualifiedAnalysisReader,
  Pick<PrivateAnalysisAttestationPort, "qualifyText" | "attestExact">,
  AnalystAttemptLedgerPort {
  authorizeReviewedSnapshot(input: AnalysisServiceIdentity & PromptTuple & {
    readonly snapshot: FrozenQualifiedAnalysisSnapshot }): Promise<boolean>;
  /** Gate 2's begin_gate3_private_analysis_request returns its DB deadline. */
  beginPrivateAnalysisRequest(input: AnalysisServiceIdentity & {
    readonly map: PromptTuple; readonly snapshot: FrozenQualifiedAnalysisSnapshot;
    readonly bindingKey: string; readonly bindingDigest: string }):
    Promise<string | null>;
  /** Restricted current model/provider policy, after the DB request begins. */
  readApprovedLedgerPolicy(input: AnalysisServiceIdentity & {
    readonly map: PromptTuple; readonly reduce: PromptTuple;
    readonly bindingDigest: string }): Promise<{ readonly provider: string;
      readonly model: string; readonly perCallTimeoutMs: number } | null>;
  /** Maps to Gate 2's locked write_gate3_private_analysis_proposal RPC. */
  writePrivateProposal(input: AnalysisServiceIdentity & {
    readonly map: PromptTuple; readonly reduce: PromptTuple;
    readonly snapshot: FrozenQualifiedAnalysisSnapshot;
    readonly bindingKey: string; readonly bindingDigest: string;
    readonly deadlineAtEpochMs: number;
    readonly draft: AnalystMapReduceDraft;
    readonly screened: ScreenedAnalystEvidence;
    readonly draftJson: string; readonly screenedJson: string;
    readonly outputReceiptId: string }, signal?: AbortSignal): Promise<boolean>;
  /** Defense in depth if an ignored-abort writer reports a late commit. */
  quarantineLatePrivateProposal(input: AnalysisServiceIdentity & {
    readonly reviewerReceiptId: string; readonly bindingDigest: string;
    readonly outputReceiptId: string }): Promise<boolean>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Injectable service caller. It never publishes model output. Gate 2 must
 * provide service-role reads and a separately credentialed validator receipt. */
export async function runCurrentQualifiedAnalysisFromService(
  service: RestrictedAnalysisService, provider: LLMProvider,
  input: AnalystMapReduceInput, identity: AnalysisServiceIdentity,
): Promise<"stored" | "withheld"> {
  if (identity.studyId !== input.studyId
    || !Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 1
    || input.timeoutMs > 300_000
    || ![identity.studyId, identity.quoteId, identity.researcherAuthUserId,
      identity.requestId].every((value) => uuid.test(value))) return "withheld";
  try {
    const map: PromptTuple = { providerModel: input.providerModel,
      promptVersion: input.mapPromptVersion,
      promptDigest: await analystTextDigest(input.mapSystemPrompt) };
    const reduce: PromptTuple = { providerModel: input.providerModel,
      promptVersion: input.reducePromptVersion,
      promptDigest: await analystTextDigest(input.reduceSystemPrompt) };
    const reader = createFrozenQualifiedAnalysisReader(service, { ...identity,
      ...map });
    const readFrozenCurrent = reader.readFrozenCurrent;
    const first = await readFrozenCurrent(identity.studyId);
    const bindingKey = await qualifiedAnalysisBindingKey(first, identity.studyId);
    if (!first || !bindingKey || first.quoteId !== identity.quoteId
      || await service.authorizeReviewedSnapshot({ ...identity, ...map,
        snapshot: first }) !== true) return "withheld";
    const bindingDigest = await analystTextDigest(bindingKey);
    const dbDeadline = await service.beginPrivateAnalysisRequest({ ...identity,
      map, snapshot: first, bindingKey, bindingDigest });
    const dbDeadlineAtEpochMs = typeof dbDeadline === "string"
      ? Date.parse(dbDeadline) : Number.NaN;
    const remainingMs = Math.min(input.timeoutMs,
      Math.floor(dbDeadlineAtEpochMs - Date.now()), 41_000);
    if (!Number.isSafeInteger(dbDeadlineAtEpochMs) || remainingMs < 1)
      return "withheld";
    const policy = await service.readApprovedLedgerPolicy({ ...identity,
      map, reduce, bindingDigest });
    if (!policy || policy.model !== input.providerModel
      || !Number.isSafeInteger(policy.perCallTimeoutMs)
      || policy.perCallTimeoutMs < 1) return "withheld";
    const ledger = createAnalystAttemptLedger(provider, service, {
      requestId: identity.requestId,
      prompts: [map, reduce].map((tuple) => ({ provider: policy.provider,
        model: policy.model, promptVersion: tuple.promptVersion,
        promptDigest: tuple.promptDigest })),
      nextAttemptId: () => crypto.randomUUID(),
      perCallTimeoutMs: Math.min(policy.perCallTimeoutMs, remainingMs),
    });
    if (!ledger) return "withheld";
    const port: CurrentAnalysisPort = {
      readFrozenCurrent,
      authorizeCurrent: async (request) => {
        const tuple = [map, reduce].find((item) => item.providerModel === request.providerModel
          && item.promptVersion === request.promptVersion
          && item.promptDigest === request.promptDigest);
        if (request.purpose !== "ai_analysis" || !tuple
          || request.studyId !== identity.studyId) return false;
        const current = await readFrozenCurrent(identity.studyId);
        const key = await qualifiedAnalysisBindingKey(current, identity.studyId);
        return !!current && !!key
          && await analystTextDigest(key) === request.bindingDigest
          && await service.authorizeReviewedSnapshot({ ...identity, ...tuple,
            snapshot: current }) === true;
      },
      attestPrivateOutput: (request) => attestQualifiedPrivateAnalysisOutput({
        readCurrent: readFrozenCurrent,
        qualifyText: (input) => service.qualifyText(input),
        attestExact: (input) => service.attestExact(input),
      }, request),
      writePrivateProposal: async (request, signal) => {
        const current = await readFrozenCurrent(identity.studyId);
        const key = await qualifiedAnalysisBindingKey(current, identity.studyId);
        if (!current || !key || key !== request.bindingKey
          || request.snapshot.quoteId !== identity.quoteId
          || request.snapshot.reviewerReceiptId !== current.reviewerReceiptId
          || request.bindingDigest !== await analystTextDigest(key)
          || request.attestation.scope !== "restricted_private_output"
          || !uuid.test(request.attestation.receiptId)
          || request.attestation.bindingDigest !== request.bindingDigest
          || request.attestation.draftDigest !== request.qualification.draftDigest
          || request.attestation.screenedDigest !== request.qualification.screenedDigest)
          return false;
        if (signal?.aborted || Date.now() >= dbDeadlineAtEpochMs
          || Date.now() >= request.deadlineAtEpochMs)
          return false;
        const stored = await service.writePrivateProposal({ ...identity, map, reduce,
          snapshot: current, bindingKey: key,
          bindingDigest: request.bindingDigest,
          deadlineAtEpochMs: Math.min(dbDeadlineAtEpochMs,
            request.deadlineAtEpochMs),
          draft: request.draft, screened: request.screened,
          draftJson: request.qualification.draftJson,
          screenedJson: request.qualification.screenedJson,
          outputReceiptId: request.attestation.receiptId }, signal) === true;
        if (stored && (signal?.aborted || Date.now() >= dbDeadlineAtEpochMs
          || Date.now() >= request.deadlineAtEpochMs)) {
          try { await service.quarantineLatePrivateProposal({ ...identity,
            reviewerReceiptId: current.reviewerReceiptId,
            bindingDigest: request.bindingDigest,
            outputReceiptId: request.attestation.receiptId }); }
          catch { /* Gate 2 must quarantine durably under its own lock. */ }
          return false;
        }
        return stored;
      },
    };
    const result = await runCurrentQualifiedAnalysis(port, ledger.provider,
      { ...input, timeoutMs: remainingMs });
    return await ledger.flush() ? result : "withheld";
  } catch { return "withheld"; }
}
