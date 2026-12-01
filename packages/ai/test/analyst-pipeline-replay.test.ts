import { expect, it, vi } from "vitest";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence,
  type AnalystMapReduceSnapshot } from "../src/analyst-map-reduce.js";
import { draftHypothesisAssessment } from "../src/analyst-hypothesis-draft.js";
import { qualifiedAnalysisBindingKey, runCurrentQualifiedAnalysis,
  type FrozenQualifiedAnalysisSnapshot } from
  "../src/current-analysis-run.js";
import { analystTextDigest } from "../src/analyst-draft.js";
import { qualifyPrivateAnalysisOutput } from "../src/private-analysis-qualification.js";
import { preflightReviewedAnalysisDecision,
  type TrustedReviewedAnalysisDecision } from "../src/reviewed-analysis-decision.js";
import { assembleReviewedAnalysisText } from "../src/reviewed-analysis-text.js";
import { createFrozenQualifiedAnalysisReader,
  parseFrozenQualifiedAnalysisSnapshot } from "../src/qualified-analysis-reader.js";
import { attestQualifiedPrivateAnalysisOutput } from
  "../src/private-analysis-attestation.js";
import { runCurrentQualifiedAnalysisFromService,
  type RestrictedAnalysisService } from "../src/current-analysis-service-adapter.js";
import { runRestrictedAnalystService,
  type RestrictedAnalysisComposition } from "../src/restricted-analysis-composition.js";
import type { CurrentAnalysisPort, LLMResponse } from "../src/index.js";

const id = (n: number) => `b9710000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const hypothesis = "A clear receipt helps a fictional buyer decide.";
const questionId = id(2);
const phrase = (n: number) => n < 7 ? "clear receipt helped" : "receipt was confusing";
const sources = Array.from({ length: 10 }, (_, n) => ({ studyId,
  transcriptId: id(100 + n), sourceVersion: id(200 + n), questionId,
  redactedText: `Fictional 🍲 buyer ${n + 1}: ${phrase(n)}.`,
  policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) }));
const snapshot: AnalystMapReduceSnapshot = { studyId,
  decisionQuestion: "Would a clear receipt help the fictional purchase?",
  hypotheses: [hypothesis],
  guideQuestions: [2, 3, 4, 5].map((n) => ({ id: id(n), text: `Question ${n}?` })),
  sources };
// Leave room for forty maps and one reduce under parallel package-test load;
// the timeout negatives below override this fictional success-path budget.
const prompt = { studyId, providerModel: "offline-fixture-v1", timeoutMs: 30_000,
  mapPromptVersion: "heldout-map-v1", mapSystemPrompt: "Map exact fictional spans v1.",
  reducePromptVersion: "heldout-reduce-v1", reduceSystemPrompt: "Reduce fictional codes v1." };
const span = (source: typeof sources[number]) => {
  const exactText = phrase(sources.indexOf(source));
  const startChar = Array.from(source.redactedText.slice(0,
    source.redactedText.indexOf(exactText))).length;
  return { startChar, endChar: startChar + Array.from(exactText).length, exactText };
};
const quote = (source: typeof sources[number]) => ({ studyId,
  transcriptId: source.transcriptId, sourceVersion: source.sourceVersion,
  ...span(source), rationale: "Private invented rationale", confidence: 0.9 });
const brief = { title: "Fictional receipt follow-up", decision: "Which receipt format helps?",
  hypotheses: ["A concise receipt helps."], criteria: [], targetCompletes: 10,
  stimulus: null, deadlineAt: "2026-12-15T00:00:00.000Z" };
const reduce = { version: 2, executiveAnswer: "Private invented draft.",
  themes: [{ claim: "Seven fictional buyers wanted clarity", count: 7, total: 10,
    confidence: "high", supportingQuotes: sources.slice(0, 7).map(quote),
    contradictingQuotes: sources.slice(7).map(quote) }],
  hypotheses: [{ hypothesis, result: "untested" }], followUpBrief: brief };

it("stores only a complete current-qualified private proposal and withholds stale or timed-out runs", async () => {
  const approvedSessions = sources.map((_, n) => ({ respondentId: id(300 + n),
    sessionId: id(500 + n) }));
  const qualifiedSources = await Promise.all(sources.flatMap((source, n) =>
    snapshot.guideQuestions.map(async (question, position) => {
      const sourceVersion = position === 0 ? source.sourceVersion : id(2_000 + n * 4 + position);
      return { ...source, questionId: question.id,
        transcriptId: position === 0 ? source.transcriptId : id(1_000 + n * 4 + position),
        sourceVersion, respondentId: approvedSessions[n]!.respondentId,
        sessionId: approvedSessions[n]!.sessionId,
        receipt: { sourceVersion, redactedTextDigest:
          await analystTextDigest(source.redactedText),
        policyDigest: source.policyDigest,
        qualificationDigest: source.qualificationDigest } };
    })));
  const frozen: FrozenQualifiedAnalysisSnapshot = { ...snapshot,
    sources: qualifiedSources, approvedSessions, guideDigest: "c".repeat(64),
    quoteId: id(399), sourceSetVersion: id(400), consentRevision: id(401),
    reviewerReceiptId: id(402), briefVersion: 1, pricingConfigVersion: 101 };
  const expected = { studyId, quoteId: frozen.quoteId,
    researcherAuthUserId: id(800), providerModel: prompt.providerModel,
    promptVersion: prompt.mapPromptVersion,
    promptDigest: await analystTextDigest(prompt.mapSystemPrompt) };
  const reader = { readReviewedSnapshot: vi.fn(async () =>
    JSON.parse(JSON.stringify(frozen)) as unknown) };
  const typedReader = createFrozenQualifiedAnalysisReader(reader, expected);
  expect(await typedReader.readFrozenCurrent(studyId)).toEqual(frozen);
  expect(reader.readReviewedSnapshot).toHaveBeenCalledWith(expected);
  expect(await typedReader.readFrozenCurrent(id(801))).toBeNull();
  expect(reader.readReviewedSnapshot).toHaveBeenCalledTimes(1);
  const parsed = (raw: unknown) => parseFrozenQualifiedAnalysisSnapshot(raw, expected);
  for (const bad of [
    { ...frozen, surprise: "private" },
    { ...frozen, quoteId: id(802) },
    { ...frozen, approvedSessions: frozen.approvedSessions.slice(1) },
    { ...frozen, guideDigest: undefined },
    { ...frozen, sourceSetVersion: undefined },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, respondentId: undefined } : source) },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, surprise: "raw" } : source) },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, receipt: { ...source.receipt, redactedTextDigest: "0".repeat(64) } }
      : source) },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, policyDigest: "0".repeat(64),
        receipt: { ...source.receipt, policyDigest: "0".repeat(64) } } : source) },
  ]) expect(await parsed(bad)).toBeNull();
  expect(await parseFrozenQualifiedAnalysisSnapshot(frozen,
    { ...expected, reviewerReceiptId: id(803) })).toBeNull();
  expect(await parseFrozenQualifiedAnalysisSnapshot(frozen,
    { ...expected, consentRevision: id(804) })).toBeNull();
  expect(await parseFrozenQualifiedAnalysisSnapshot(frozen,
    { ...expected, guideDigest: "0".repeat(64) })).toBeNull();
  let current = frozen;
  const authorizeCurrent = vi.fn(async (request: { promptVersion: string }) =>
    request.promptVersion.length > 0);
  const attestPrivateOutput = vi.fn(async ({ qualification }:
    Parameters<CurrentAnalysisPort["attestPrivateOutput"]>[0]) => ({
    scope: "restricted_private_output" as const, receiptId: id(720),
    bindingDigest: qualification.bindingDigest,
    draftDigest: qualification.draftDigest,
    screenedDigest: qualification.screenedDigest }));
  const writePrivateProposal = vi.fn(async (input:
    Parameters<CurrentAnalysisPort["writePrivateProposal"]>[0]) => !!input.studyId);
  const port = { readFrozenCurrent: vi.fn(async () => current),
    authorizeCurrent, attestPrivateOutput, writePrivateProposal };
  const generate = vi.fn(async (request: { promptVersion: string;
    messages: readonly { content: string }[] },
    signal?: AbortSignal): Promise<LLMResponse> => {
    if (signal?.aborted) throw new Error("cancelled fictional analysis");
    if (request.promptVersion === prompt.mapPromptVersion) {
      const payload = JSON.parse(request.messages[0]!.content) as { transcriptId: string };
      const source = qualifiedSources.find((item) => item.transcriptId === payload.transcriptId)!;
      const original = sources.find((item) => item.redactedText === source.redactedText)!;
      return { output: { version: 1, transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, questionId: source.questionId,
        codes: [{ label: "fictional code", hypothesis, ...span(original) }] },
      model: prompt.providerModel, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
    }
    return { output: reduce, model: prompt.providerModel,
      inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 };
  });
  const normalGenerate = generate.getMockImplementation()!;
  let serviceRaw: unknown = JSON.parse(JSON.stringify(frozen));
  const serviceWrite = vi.fn(async () => true);
  const attemptRows: unknown[] = [];
  const service: RestrictedAnalysisService = {
    readReviewedSnapshot: vi.fn(async () => serviceRaw),
    authorizeReviewedSnapshot: vi.fn(async () => true),
    beginPrivateAnalysisRequest: vi.fn(async () =>
      new Date(Date.now() + 41_000).toISOString()),
    readApprovedLedgerPolicy: vi.fn(async () => ({ provider: "offline-provider",
      model: prompt.providerModel, perCallTimeoutMs: 4_000 })),
    reserveAttempt: vi.fn(async () => true),
    closeWithoutDispatch: vi.fn(async () => true),
    writeAttempt: vi.fn(async (row) => { attemptRows.push(row); return true; }),
    reconcileLate: vi.fn(async () => true),
    qualifyText: vi.fn(async () => true),
    attestExact: vi.fn(async () => id(720)),
    writePrivateProposal: serviceWrite,
    quarantineLatePrivateProposal: vi.fn(async () => true),
  };
  const serviceIdentity = { studyId, quoteId: frozen.quoteId,
    researcherAuthUserId: id(800), requestId: id(805) };
  const composedPorts = {
    current: { readReviewedSnapshot: service.readReviewedSnapshot,
      authorizeReviewedSnapshot: service.authorizeReviewedSnapshot,
      beginPrivateAnalysisRequest: service.beginPrivateAnalysisRequest },
    attempts: { readApprovedLedgerPolicy: service.readApprovedLedgerPolicy,
      reserveAttempt: service.reserveAttempt,
      closeWithoutDispatch: service.closeWithoutDispatch,
      writeAttempt: service.writeAttempt, reconcileLate: service.reconcileLate },
    validator: { qualifyText: service.qualifyText,
      attestExact: service.attestExact },
    privateWriter: { writePrivateProposal: service.writePrivateProposal,
      quarantineLatePrivateProposal: service.quarantineLatePrivateProposal },
  } satisfies RestrictedAnalysisComposition;
  const runComposed = () => runRestrictedAnalystService(composedPorts,
    { generate }, prompt, serviceIdentity);
  expect(await runComposed()).toBe("stored");
  expect(serviceWrite).toHaveBeenCalledWith(expect.objectContaining({
    ...serviceIdentity, snapshot: frozen,
    outputReceiptId: id(720),
    map: { providerModel: prompt.providerModel,
      promptVersion: prompt.mapPromptVersion,
      promptDigest: await analystTextDigest(prompt.mapSystemPrompt) },
    reduce: { providerModel: prompt.providerModel,
      promptVersion: prompt.reducePromptVersion,
      promptDigest: await analystTextDigest(prompt.reduceSystemPrompt) },
    deadlineAtEpochMs: expect.any(Number) }), expect.any(AbortSignal));
  expect(service.beginPrivateAnalysisRequest).toHaveBeenCalledWith(
    expect.objectContaining({ ...serviceIdentity, snapshot: frozen,
      bindingKey: await qualifiedAnalysisBindingKey(frozen, studyId),
      bindingDigest: await analystTextDigest(
        (await qualifiedAnalysisBindingKey(frozen, studyId))!) }));
  expect(service.reserveAttempt).toHaveBeenCalledTimes(41);
  expect(service.writeAttempt).toHaveBeenCalledTimes(41);
  expect(generate).toHaveBeenCalledTimes(41);
  const reservations = vi.mocked(service.reserveAttempt).mock.invocationCallOrder;
  const dispatches = generate.mock.invocationCallOrder;
  const terminals = vi.mocked(service.writeAttempt).mock.invocationCallOrder;
  for (let index = 0; index < 41; index++) {
    expect(reservations[index]).toBeLessThan(dispatches[index]!);
    expect(dispatches[index]).toBeLessThan(terminals[index]!);
  }
  expect(new Set(attemptRows.map((row) => (row as { attemptId: string }).attemptId)).size)
    .toBe(41);
  expect(attemptRows.every((row) => (row as { requestId: string }).requestId
    === serviceIdentity.requestId)).toBe(true);
  expect(JSON.stringify(attemptRows)).not.toMatch(
    /Fictional 🍲|Private invented|fictional code|redactedText|rationale/);
  expect(vi.mocked(service.beginPrivateAnalysisRequest).mock.invocationCallOrder[0])
    .toBeLessThan(vi.mocked(service.reserveAttempt).mock.invocationCallOrder[0]!);
  generate.mockClear();
  serviceWrite.mockClear();
  vi.mocked(service.reserveAttempt).mockClear();
  vi.mocked(service.writeAttempt).mockClear();
  serviceWrite.mockResolvedValueOnce(false);
  expect(await runComposed()).toBe("withheld");
  expect(serviceWrite).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(41);
  expect(service.reserveAttempt).toHaveBeenCalledTimes(41);
  expect(service.writeAttempt).toHaveBeenCalledTimes(41);
  generate.mockClear();
  serviceWrite.mockClear();
  vi.mocked(service.writeAttempt).mockResolvedValueOnce(false);
  expect(await runComposed()).toBe("withheld");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(serviceWrite).not.toHaveBeenCalled();
  generate.mockClear();
  vi.mocked(service.beginPrivateAnalysisRequest).mockResolvedValueOnce(null);
  expect(await runCurrentQualifiedAnalysisFromService(service, { generate },
    prompt, serviceIdentity)).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  vi.mocked(service.reserveAttempt).mockResolvedValueOnce(false);
  expect(await runCurrentQualifiedAnalysisFromService(service, { generate },
    prompt, serviceIdentity)).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  expect(serviceWrite).not.toHaveBeenCalled();
  vi.mocked(service.readApprovedLedgerPolicy).mockResolvedValueOnce(null);
  expect(await runCurrentQualifiedAnalysisFromService(service, { generate },
    prompt, serviceIdentity)).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  vi.mocked(service.beginPrivateAnalysisRequest).mockResolvedValueOnce(
    new Date(Date.now() - 1).toISOString());
  expect(await runCurrentQualifiedAnalysisFromService(service, { generate },
    prompt, serviceIdentity)).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  let runSignal: AbortSignal | undefined;
  const abortGenerate = vi.fn(async (_request: unknown, signal?: AbortSignal) => {
    runSignal = signal;
    return await new Promise<LLMResponse>(() => undefined);
  });
  expect(await runCurrentQualifiedAnalysisFromService(service,
    { generate: abortGenerate }, { ...prompt, timeoutMs: 500 },
    serviceIdentity)).toBe("withheld");
  expect(abortGenerate).toHaveBeenCalledTimes(1);
  expect(runSignal?.aborted).toBe(true);
  expect(serviceWrite).not.toHaveBeenCalled();
  let writeStarted!: () => void;
  let releaseLateWrite!: (stored: boolean) => void;
  let quarantineStarted!: () => void;
  const beganWrite = new Promise<void>((resolve) => { writeStarted = resolve; });
  const heldWrite = new Promise<boolean>((resolve) => { releaseLateWrite = resolve; });
  const beganQuarantine = new Promise<void>((resolve) => {
    quarantineStarted = resolve; });
  serviceWrite.mockImplementationOnce(async () => {
    writeStarted();
    return await heldWrite; // Deliberately ignores the injected AbortSignal.
  });
  vi.mocked(service.quarantineLatePrivateProposal).mockImplementationOnce(async () => {
    quarantineStarted();
    return true;
  });
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const bounded = <T>(task: Promise<T>) => Promise.race([task,
    new Promise<never>((_resolve, reject) => {
      watchdog = realSetTimeout(() => reject(new Error(
        "Delayed writer or quarantine did not start")), 20_000);
    })]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const delayed = runCurrentQualifiedAnalysisFromService(service, { generate },
      { ...prompt, timeoutMs: 30_000 }, serviceIdentity);
    await bounded(Promise.race([beganWrite, delayed.then(() => {
      throw new Error("Analysis ended before the delayed writer started"); })]));
    expect(serviceWrite).toHaveBeenCalledTimes(1);
    if (watchdog) realClearTimeout(watchdog);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await delayed).toBe("withheld");
    releaseLateWrite(true);
    await bounded(beganQuarantine);
    expect(service.quarantineLatePrivateProposal)
      .toHaveBeenCalledWith(expect.objectContaining({ ...serviceIdentity,
        reviewerReceiptId: frozen.reviewerReceiptId,
        outputReceiptId: id(720) }));
  } finally {
    releaseLateWrite(false);
    if (watchdog) realClearTimeout(watchdog);
    vi.useRealTimers();
  }
  serviceWrite.mockClear();
  generate.mockClear();
  for (const bad of [
    { ...frozen, quoteId: id(806) },
    { ...frozen, guideDigest: undefined },
    { ...frozen, approvedSessions: frozen.approvedSessions.slice(1) },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, redactedText: "Unqualified invented source" } : source) },
    { ...frozen, sources: frozen.sources.map((source, index) => index === 0
      ? { ...source, policyDigest: "0".repeat(64) } : source) },
  ]) {
    serviceRaw = bad;
    expect(await runComposed()).toBe("withheld");
    expect(generate).not.toHaveBeenCalled();
    expect(serviceWrite).not.toHaveBeenCalled();
  }
  serviceRaw = frozen;
  vi.mocked(service.attestExact).mockImplementationOnce(async () => {
    serviceRaw = { ...frozen, consentRevision: id(807) };
    return id(720);
  });
  expect(await runComposed()).toBe("withheld");
  expect(serviceWrite).not.toHaveBeenCalled();
  serviceRaw = frozen;
  generate.mockClear();
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("stored");
  expect(generate).toHaveBeenCalledTimes(41);
  expect(writePrivateProposal).toHaveBeenCalledTimes(1);
  expect(writePrivateProposal.mock.calls[0]![0]).toMatchObject({ studyId,
    snapshot: frozen, screened: { themes: [{ position: 1 }] },
    attestation: { scope: "restricted_private_output", receiptId: id(720) } });
  expect(attestPrivateOutput).toHaveBeenCalledTimes(1);
  expect(writePrivateProposal.mock.calls[0]![0].bindingKey)
    .toBe(await qualifiedAnalysisBindingKey(frozen, studyId));
  expect(writePrivateProposal.mock.calls[0]![0].bindingDigest)
    .toBe(await analystTextDigest(writePrivateProposal.mock.calls[0]![0].bindingKey));
  expect(writePrivateProposal.mock.calls[0]![0].deadlineAtEpochMs)
    .toBeGreaterThan(Date.now() - 10_000);
  const stored = writePrivateProposal.mock.calls[0]![0];
  expect(stored.qualification).toMatchObject({ scope: "private_evidence_only",
    studyId, quoteId: frozen.quoteId, reviewerReceiptId: frozen.reviewerReceiptId,
    bindingDigest: stored.bindingDigest,
    draftDigest: await analystTextDigest(stored.qualification.draftJson),
    screenedDigest: await analystTextDigest(stored.qualification.screenedJson) });
  expect(JSON.parse(stored.qualification.draftJson)).toEqual(stored.draft);
  expect(JSON.parse(stored.qualification.screenedJson)).toEqual(stored.screened);
  expect(stored.qualification.draftJson).toContain("Private invented rationale");
  expect(stored.qualification.screenedJson).not.toContain("Private invented rationale");
  const qualify = (snapshotValue: FrozenQualifiedAnalysisSnapshot = frozen,
    draftValue = stored.draft, screenedValue = stored.screened) =>
    qualifyPrivateAnalysisOutput(snapshotValue, draftValue, screenedValue);
  const privateOutput = stored.draft.output as typeof reduce;
  expect(await qualify(frozen, { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme, count: 8 })) } })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme, claim: " " })) } })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme, total: 11 })) } })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme,
      supportingQuotes: [...theme.supportingQuotes.slice(0, 6),
        theme.supportingQuotes[0]!] })) } })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme,
      supportingQuotes: theme.supportingQuotes.map((quote, index) => index === 0
        ? { ...quote, exactText: "invented quote" } : quote) })) } })).toBeNull();
  expect(await qualify({ ...frozen, sources: frozen.sources.map((source, index) =>
    index === 0 ? { ...source, sourceVersion: id(999) } : source) })).toBeNull();
  expect(await qualify(frozen, stored.draft, { ...stored.screened,
    themes: stored.screened.themes.map((theme) => ({ ...theme,
      supportingQuotes: theme.supportingQuotes.map((quote, index) => index === 0
        ? { ...quote, rationale: "private marker" } : quote) })) })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft,
    output: { privateDraft: "malformed" } })).toBeNull();
  expect(await qualify(frozen, { ...stored.draft, costMicros: -1 })).toBeNull();
  expect((await qualify({ ...frozen, quoteId: id(398) }))?.bindingDigest)
    .not.toBe(stored.bindingDigest);
  expect((await qualify({ ...frozen, reviewerReceiptId: id(397) }))?.bindingDigest)
    .not.toBe(stored.bindingDigest);
  let validatorCurrent = frozen;
  const qualifyText = vi.fn(async ({ text }: { text: string }) =>
    !text.includes("Disallowed invented claim"));
  const attestExact = vi.fn(async () => id(720));
  const validatorPort = { readCurrent: vi.fn(async () => validatorCurrent),
    qualifyText, attestExact };
  const attestInput = { studyId, quoteId: frozen.quoteId,
    reviewerReceiptId: frozen.reviewerReceiptId,
    draft: stored.draft, screened: stored.screened,
    qualification: stored.qualification };
  const attest = (changed: typeof attestInput = attestInput) =>
    attestQualifiedPrivateAnalysisOutput(validatorPort, changed);
  expect(await attest()).toMatchObject({ scope: "restricted_private_output",
    receiptId: id(720), bindingDigest: stored.bindingDigest,
    draftDigest: stored.qualification.draftDigest });
  expect(attestExact).toHaveBeenCalledWith({ studyId,
    reviewerReceiptId: frozen.reviewerReceiptId,
    bindingDigest: stored.bindingDigest,
    draftJson: stored.qualification.draftJson,
    screenedJson: stored.qualification.screenedJson });
  attestExact.mockClear();
  const invalidQuoteDraft = { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme,
      supportingQuotes: theme.supportingQuotes.map((quote, index) => index === 0
        ? { ...quote, exactText: "Unsupported invented span" } : quote) })) } };
  expect(await attest({ ...attestInput, draft: invalidQuoteDraft })).toBeNull();
  expect(attestExact).not.toHaveBeenCalled();
  validatorCurrent = { ...frozen, guideDigest: "0".repeat(64) };
  expect(await attest()).toBeNull();
  validatorCurrent = { ...frozen, sources: frozen.sources.map((source, index) =>
    index === 0 ? { ...source, policyDigest: "0".repeat(64),
      receipt: { ...source.receipt, policyDigest: "0".repeat(64) } } : source) };
  expect(await attest()).toBeNull();
  validatorCurrent = { ...frozen, sources: frozen.sources.map((source, index) =>
    index === 0 ? { ...source, sourceVersion: id(721) } : source) };
  expect(await attest()).toBeNull();
  expect(attestExact).not.toHaveBeenCalled();
  validatorCurrent = frozen;
  const blockedDraft = { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme,
      claim: "Disallowed invented claim" })) } };
  const blockedQualification = await qualify(frozen, blockedDraft);
  expect(blockedQualification).not.toBeNull();
  expect(await attest({ ...attestInput, draft: blockedDraft,
    qualification: blockedQualification! })).toBeNull();
  expect(qualifyText.mock.calls.some(([request]) =>
    request.text === "Disallowed invented claim")).toBe(true);
  expect(attestExact).not.toHaveBeenCalled();
  const unquotedContrarySource = qualifiedSources.find((item) =>
    item.respondentId === approvedSessions[0]!.respondentId
    && item.questionId !== questionId)!;
  const review: TrustedReviewedAnalysisDecision = {
    decisionReceiptId: id(701), proposalId: id(702), reviewerAuthUserId: id(703),
    action: "approve", studyId, quoteId: frozen.quoteId,
    sourceSetVersion: frozen.sourceSetVersion,
    consentRevision: frozen.consentRevision,
    reviewerReceiptId: frozen.reviewerReceiptId,
    briefVersion: frozen.briefVersion, guideDigest: frozen.guideDigest,
    pricingConfigVersion: frozen.pricingConfigVersion,
    bindingDigest: stored.bindingDigest,
    draftDigest: stored.qualification.draftDigest,
    screenedDigest: stored.qualification.screenedDigest,
    executiveAnswer: { action: "accept", text: privateOutput.executiveAnswer,
      textDigest: await analystTextDigest(privateOutput.executiveAnswer),
      qualificationReceiptId: id(713) },
    themes: [{ position: 1, action: "accept", claim: privateOutput.themes[0]!.claim,
      confidence: "high", claimDigest: await analystTextDigest(privateOutput.themes[0]!.claim),
      claimQualificationReceiptId: id(709), count: 7, total: 10,
      supportingSources: sources.slice(0, 7).map((source) => ({
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion })),
      contradictingSources: [...sources.slice(7).map((source) => ({
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion })),
      // A fourth contrary respondent is in the reviewed source set but has no
      // representative quote in this theme.
      { transcriptId: unquotedContrarySource.transcriptId,
        sourceVersion: unquotedContrarySource.sourceVersion }],
      supportingQuotes: stored.screened.themes[0]!.supportingQuotes,
      contradictingQuotes: stored.screened.themes[0]!.contradictingQuotes }],
    hypotheses: [{ hypothesis, action: "accept", reviewedText: hypothesis,
      reviewedTextDigest: await analystTextDigest(hypothesis),
      textQualificationReceiptId: id(712), themePositions: [1],
      score: { numerator: 3, denominator: 10 },
      interpretation: "more_supporting_evidence" }],
  };
  let reviewedCurrent = { snapshot: frozen, review };
  const authorizeDecision = vi.fn(async (request: {
    kind: "executive" | "theme" | "hypothesis";
    position: number; itemDigest: string;
    studyId: string; proposalId: string; decisionReceiptId: string;
    bindingDigest: string }) => ({ ...request,
    authorizationReceiptId: request.kind === "executive" ? id(729)
      : request.kind === "theme" ? id(730) : id(731),
    reviewerAuthUserId: reviewedCurrent.review.reviewerAuthUserId,
    action: (request.kind === "executive"
      ? reviewedCurrent.review.executiveAnswer.action
      : request.kind === "theme"
        ? reviewedCurrent.review.themes[request.position - 1]!.action
        : reviewedCurrent.review.hypotheses[request.position - 1]!.action) as "accept" | "edit",
    quoteId: reviewedCurrent.review.quoteId,
    sourceSetVersion: reviewedCurrent.review.sourceSetVersion,
    consentRevision: reviewedCurrent.review.consentRevision,
    reviewerReceiptId: reviewedCurrent.review.reviewerReceiptId,
    briefVersion: reviewedCurrent.review.briefVersion,
    guideDigest: reviewedCurrent.review.guideDigest,
    pricingConfigVersion: reviewedCurrent.review.pricingConfigVersion }));
  const trusted = { loadCurrent: vi.fn(async () => reviewedCurrent), authorizeDecision };
  const preflight = () => preflightReviewedAnalysisDecision(trusted, studyId,
    stored.draft, stored.screened, stored.qualification);
  expect(await preflight()).toMatchObject({ scope: "restricted_review_preflight",
    studyId, proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId });
  expect(authorizeDecision.mock.calls.map(([request]) => request.kind))
    .toEqual(["executive", "theme", "hypothesis",
      "executive", "theme", "hypothesis"]);
  const assemble = () => assembleReviewedAnalysisText(trusted, studyId,
    stored.draft, stored.screened, stored.qualification);
  expect(await assemble()).toMatchObject({ scope: "restricted_reviewed_text_proposal",
    studyId, sourceSetVersion: frozen.sourceSetVersion,
    executiveAnswer: { text: privateOutput.executiveAnswer,
      authorizationReceiptId: id(729) },
    themes: [{ claim: review.themes[0]!.claim, count: 7, total: 10,
      supportingQuotes: review.themes[0]!.supportingQuotes,
      authorizationReceiptId: id(730) }],
    hypotheses: [{ hypothesis, reviewedText: hypothesis,
      score: { numerator: 3, denominator: 10 },
      authorizationReceiptId: id(731) }] });
  // Seven reviewed source rows can still represent only six people. The
  // independent reviewer receipt must bind the count to distinct owners.
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, supportingSources: [
      ...review.themes[0]!.supportingSources.slice(0, 6),
      { transcriptId: unquotedContrarySource.transcriptId,
        sourceVersion: unquotedContrarySource.sourceVersion },
    ] }] } };
  const priorAuthorizations = authorizeDecision.mock.calls.length;
  expect(await preflight()).toBeNull();
  expect(await assemble()).toBeNull();
  expect(authorizeDecision.mock.calls.slice(priorAuthorizations)
    .map(([request]) => request.kind)).toEqual(["executive", "executive"]);
  reviewedCurrent = { snapshot: frozen, review };
  // Without the unquoted fourth contrary source, the reviewed score is stale.
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, contradictingSources:
      review.themes[0]!.contradictingSources.slice(0, 3) }] } };
  expect(await preflight()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  const withoutExecutive = { ...review, executiveAnswer: undefined };
  reviewedCurrent = { snapshot: frozen,
    review: withoutExecutive as unknown as TrustedReviewedAnalysisDecision };
  expect(await preflight()).toBeNull();
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  // The model may produce a structurally valid but unsupported claim. Its
  // changed private draft cannot reuse the persisted human review receipt.
  const unsupportedDraft = { ...stored.draft, output: { ...privateOutput,
    themes: privateOutput.themes.map((theme) => ({ ...theme,
      claim: "Invented moon-price claim without source support" })) } };
  const unsupportedQualification = await qualify(frozen, unsupportedDraft);
  expect(unsupportedQualification).not.toBeNull();
  const beforeUnsupported = authorizeDecision.mock.calls.length;
  expect(await preflightReviewedAnalysisDecision(trusted, studyId,
    unsupportedDraft, stored.screened, unsupportedQualification!)).toBeNull();
  expect(authorizeDecision.mock.calls).toHaveLength(beforeUnsupported);
  authorizeDecision.mockResolvedValueOnce(null as never);
  expect(await preflight()).toBeNull();
  const currentAuthorization = authorizeDecision.getMockImplementation()!;
  authorizeDecision.mockImplementationOnce(currentAuthorization)
    .mockResolvedValueOnce(null as never);
  expect(await preflight()).toBeNull();
  authorizeDecision.mockImplementationOnce(currentAuthorization)
    .mockImplementationOnce(currentAuthorization)
    .mockResolvedValueOnce(null as never);
  expect(await preflight()).toBeNull();
  const editedClaim = "Reviewed fictional interpretation";
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, action: "edit", claim: editedClaim,
    claimDigest: await analystTextDigest(editedClaim) }] } };
  expect(await preflight()).toMatchObject({ scope: "restricted_review_preflight" });
  expect((await assemble())?.themes[0]?.claim).toBe(editedClaim);
  expect((await assemble())?.themes[0]?.claim).not.toBe(privateOutput.themes[0]!.claim);
  const editedHypothesis = "Reviewed fictional receipt hypothesis";
  reviewedCurrent = { snapshot: frozen, review: { ...review,
    hypotheses: [{ ...review.hypotheses[0]!, action: "edit",
      reviewedText: editedHypothesis,
      reviewedTextDigest: await analystTextDigest(editedHypothesis) }] } };
  expect((await assemble())?.hypotheses[0]?.reviewedText).toBe(editedHypothesis);
  const unsupportedExecutive = "Every respondent supported the fictional answer.";
  reviewedCurrent = { snapshot: frozen, review: { ...review,
    executiveAnswer: { ...review.executiveAnswer, action: "edit",
      text: unsupportedExecutive,
      textDigest: await analystTextDigest(unsupportedExecutive) } } };
  expect(await preflight()).toBeNull();
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  const staleAuthorization = { ...authorizeDecision.mock.calls[0]![0],
    authorizationReceiptId: id(730), reviewerAuthUserId: review.reviewerAuthUserId,
    action: "accept" as const, quoteId: review.quoteId,
    sourceSetVersion: id(732), consentRevision: review.consentRevision,
    reviewerReceiptId: review.reviewerReceiptId, briefVersion: review.briefVersion,
    guideDigest: review.guideDigest, pricingConfigVersion: review.pricingConfigVersion };
  authorizeDecision.mockResolvedValueOnce(staleAuthorization);
  expect(await preflight()).toBeNull();
  authorizeDecision.mockResolvedValueOnce(staleAuthorization);
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, action: "edit", claim: "Changed fictional bytes" }] } };
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  for (const changed of [
    { ...review, themes: [{ ...review.themes[0]!, count: 8 }] },
    { ...review, themes: [{ ...review.themes[0]!, action: "drop" as const }] },
    { ...review, themes: [{ ...review.themes[0]!, claim: "Unreviewed claim" }] },
    { ...review, themes: [{ ...review.themes[0]!, claimQualificationReceiptId: "missing" }] },
    { ...review, themes: [{ ...review.themes[0]!, supportingQuotes:
      review.themes[0]!.supportingQuotes.slice(1) }] },
    { ...review, hypotheses: [] },
    { ...review, hypotheses: [{ ...review.hypotheses[0]!,
      score: { numerator: 7, denominator: 10 } }] },
    { ...review, hypotheses: [{ ...review.hypotheses[0]!,
      reviewedText: "Unqualified changed bytes" }] },
    { ...review, hypotheses: [{ ...review.hypotheses[0]!,
      textQualificationReceiptId: "missing" }] },
    { ...review, consentRevision: id(704) },
    { ...review, reviewerReceiptId: id(705) },
    { ...review, quoteId: id(706) },
  ]) {
    reviewedCurrent = { snapshot: frozen, review: changed };
    expect(await preflight()).toBeNull();
    expect(await assemble()).toBeNull();
  }
  reviewedCurrent = { snapshot: { ...frozen, sources: frozen.sources.map((source, index) =>
    index === 0 ? { ...source, sourceVersion: id(707) } : source) }, review };
  expect(await preflight()).toBeNull();
  reviewedCurrent = { snapshot: { ...frozen, consentRevision: id(710) }, review };
  expect(await preflight()).toBeNull();
  reviewedCurrent = { snapshot: { ...frozen, reviewerReceiptId: id(711) }, review };
  expect(await preflight()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  trusted.loadCurrent.mockImplementationOnce(async () => ({ snapshot: frozen, review }))
    .mockImplementationOnce(async () => ({ snapshot: frozen,
      review: { ...review, decisionReceiptId: id(708) } }));
  expect(await preflight()).toBeNull();
  expect(JSON.stringify(writePrivateProposal.mock.calls[0]![0].screened))
    .not.toContain("Private invented rationale");
  writePrivateProposal.mockClear();
  attestPrivateOutput.mockResolvedValueOnce(null as never);
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
  expect(writePrivateProposal).not.toHaveBeenCalled();
  const missingBindings = [
    { ...frozen, sourceSetVersion: undefined },
    { ...frozen, quoteId: undefined },
    { ...frozen, consentRevision: undefined },
    { ...frozen, reviewerReceiptId: undefined },
    { ...frozen, briefVersion: undefined },
    { ...frozen, pricingConfigVersion: undefined },
    { ...frozen, approvedSessions: undefined },
    { ...frozen, guideDigest: undefined },
  ];
  for (const missing of missingBindings) {
    current = missing as unknown as FrozenQualifiedAnalysisSnapshot;
    generate.mockClear();
    expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
    expect(generate).not.toHaveBeenCalled();
    expect(writePrivateProposal).not.toHaveBeenCalled();
  }
  current = frozen;
  for (const incomplete of [
    { ...frozen, sources: qualifiedSources.filter((source) => source.questionId === questionId) },
    { ...frozen, approvedSessions: approvedSessions.slice(1) },
    { ...frozen, guideQuestions: [...frozen.guideQuestions, frozen.guideQuestions[0]!] },
    { ...frozen, sources: [...qualifiedSources.slice(0, -1), qualifiedSources[0]!] },
    { ...frozen, sources: qualifiedSources.map((source, n) => n === 0
      ? { ...source, questionId: id(999) } : source) },
    { ...frozen, sources: qualifiedSources.map((source, n) => n === 0
      ? { ...source, redactedText: "Changed after qualification" } : source) },
    { ...frozen, sources: qualifiedSources.map((source, n) => n === 0
      ? { ...source, sourceVersion: id(999) } : source) },
    { ...frozen, sources: qualifiedSources.map((source, n) => n === 0
      ? { ...source, policyDigest: "d".repeat(64) } : source) },
  ]) {
    current = incomplete;
    generate.mockClear();
    expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
    expect(generate).not.toHaveBeenCalled();
    expect(writePrivateProposal).not.toHaveBeenCalled();
  }
  current = frozen;
  expect(new Set(authorizeCurrent.mock.calls.map(([request]) => request.promptVersion)))
    .toEqual(new Set([prompt.mapPromptVersion, prompt.reducePromptVersion]));
  authorizeCurrent.mockResolvedValueOnce(false);
  generate.mockClear();
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  expect(writePrivateProposal).not.toHaveBeenCalled();
  generate.mockImplementationOnce(async (request) => {
    const reply = await (async () => {
      const payload = JSON.parse(request.messages[0]!.content) as { transcriptId: string };
      const source = qualifiedSources.find((item) => item.transcriptId === payload.transcriptId)!;
      const original = sources.find((item) => item.redactedText === source.redactedText)!;
      return { output: { version: 1, transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, questionId: source.questionId,
        codes: [{ label: "fictional code", hypothesis, ...span(original) }] },
      model: prompt.providerModel, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
    })();
    current = { ...frozen, consentRevision: id(999) };
    return reply;
  });
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
  expect(writePrivateProposal).not.toHaveBeenCalled();
  current = frozen;
  for (const changed of [
    { ...frozen, sourceSetVersion: id(998) },
    { ...frozen, quoteId: id(996) },
    { ...frozen, reviewerReceiptId: id(997) },
    { ...frozen, pricingConfigVersion: 102 },
    { ...frozen, guideQuestions: frozen.guideQuestions.map((question, n) => n === 0
      ? { ...question, text: "Revised fictional question?" } : question) },
    { ...frozen, approvedSessions: frozen.approvedSessions.slice(1),
      sources: frozen.sources.filter((source) => source.respondentId
        !== frozen.approvedSessions[0]!.respondentId) },
  ]) {
    generate.mockImplementationOnce(async (request) => {
      const reply = await normalGenerate(request);
      current = changed;
      return reply;
    });
    expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
    expect(writePrivateProposal).not.toHaveBeenCalled();
    current = frozen;
  }
  generate.mockImplementationOnce(async () => { throw new Error("invented provider failure"); });
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
  expect(writePrivateProposal).not.toHaveBeenCalled();
  generate.mockImplementationOnce(async (request) => ({ ...await normalGenerate(request),
    output: { version: 1, codes: [] } }));
  expect(await runCurrentQualifiedAnalysis(port, { generate }, prompt)).toBe("withheld");
  expect(writePrivateProposal).not.toHaveBeenCalled();
  let enteredProvider: () => void = () => undefined;
  let releaseProvider: (value: LLMResponse) => void = () => undefined;
  const providerEntered = new Promise<void>((resolve) => { enteredProvider = resolve; });
  let providerSignal: AbortSignal | undefined;
  generate.mockReset().mockImplementationOnce((request, signal) => {
    if (request.promptVersion !== prompt.mapPromptVersion)
      throw new Error("unexpected fictional reduce call");
    providerSignal = signal;
    enteredProvider();
    return new Promise<LLMResponse>((resolve) => { releaseProvider = resolve; });
  });
  writePrivateProposal.mockClear();
  vi.useFakeTimers();
  try {
    const pending = runCurrentQualifiedAnalysis(port, { generate },
      { ...prompt, timeoutMs: 1000 });
    await providerEntered;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe("withheld");
    expect(providerSignal?.aborted).toBe(true);
    releaseProvider({ output: { version: 1 }, model: prompt.providerModel,
      inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 });
    await Promise.resolve();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(writePrivateProposal).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
  generate.mockReset().mockImplementation(async (request, signal) => {
    if (generate.mock.calls.length === 20) await vi.advanceTimersByTimeAsync(1000);
    if (signal?.aborted) throw new Error("cancelled cumulative fictional map");
    return normalGenerate(request);
  });
  writePrivateProposal.mockClear();
  vi.useFakeTimers();
  try {
    expect(await runCurrentQualifiedAnalysis(port, { generate },
      { ...prompt, timeoutMs: 1000 })).toBe("withheld");
    expect(generate).toHaveBeenCalledTimes(20);
    expect(generate.mock.calls.every(([request]) =>
      request.promptVersion === prompt.mapPromptVersion)).toBe(true);
    expect(writePrivateProposal).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
  generate.mockReset().mockImplementation(normalGenerate);
  expect(await runCurrentQualifiedAnalysis(port, { generate },
    { ...prompt, timeoutMs: 300_001 })).toBe("withheld");
  expect(generate).not.toHaveBeenCalled();
  const providerEnteredAgain = new Promise<void>((resolve) => { enteredProvider = resolve; });
  generate.mockReset().mockImplementationOnce(() => {
    enteredProvider();
    return new Promise<LLMResponse>((resolve) => {
      releaseProvider = (value) => resolve(value);
    });
  });
  writePrivateProposal.mockClear();
  const pendingChanged = runCurrentQualifiedAnalysis(port, { generate }, prompt);
  await providerEnteredAgain;
  current = { ...frozen, consentRevision: id(995) };
  releaseProvider({ output: { version: 1 }, model: prompt.providerModel,
    inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 });
  expect(await pendingChanged).toBe("withheld");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(writePrivateProposal).not.toHaveBeenCalled();
  current = frozen;
  let enteredWrite: () => void = () => undefined;
  let releaseWrite: (saved: boolean) => void = () => undefined;
  const writeEntered = new Promise<void>((resolve) => { enteredWrite = resolve; });
  let writeSignal: AbortSignal | undefined;
  const delayedWrite = vi.fn((input: Parameters<
    CurrentAnalysisPort["writePrivateProposal"]>[0], signal?: AbortSignal) => {
    expect(input.deadlineAtEpochMs).toBeGreaterThan(Date.now());
    writeSignal = signal;
    enteredWrite();
    return new Promise<boolean>((resolve) => { releaseWrite = resolve; });
  });
  vi.useFakeTimers();
  try {
    const pendingWrite = runCurrentQualifiedAnalysis({ ...port,
      writePrivateProposal: delayedWrite }, { generate: normalGenerate },
    { ...prompt, timeoutMs: 1000 });
    await writeEntered;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pendingWrite).toBe("withheld");
    expect(writeSignal?.aborted).toBe(true);
    releaseWrite(true);
    await Promise.resolve();
    expect(delayedWrite).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
}, 60_000);

it("replays ten distinct fictional answers through private evidence and score, then rejects stale input", async () => {
  let current = snapshot;
  const port = { readCurrent: vi.fn(async () => current),
    authorize: vi.fn(async ({ purpose }: { purpose: string }) => purpose === "ai_analysis") };
  const generate = vi.fn(async (request: { promptVersion: string;
    messages: readonly { content: string }[] }) => {
    let output: unknown;
    if (request.promptVersion === prompt.mapPromptVersion) {
      const input = JSON.parse(request.messages[0]!.content) as { transcriptId: string };
      const source = sources.find((item) => item.transcriptId === input.transcriptId)!;
      output = { version: 1, transcriptId: source.transcriptId,
        sourceVersion: source.sourceVersion, questionId,
        codes: [{ label: "receipt decision", hypothesis, ...span(source) }] };
    } else {
      const input = JSON.parse(request.messages[0]!.content) as { maps: unknown[] };
      expect(input.maps).toHaveLength(10);
      output = reduce;
    }
    return { output, model: prompt.providerModel, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
  });
  const draft = await runAnalystMapReduceDraft(port, { generate }, prompt);
  expect(draft).not.toBeNull();
  expect(generate).toHaveBeenCalledTimes(11);
  const screened = await screenAnalystMapReduceV2Evidence(port, draft!);
  expect(screened?.themes[0]?.supportingQuotes).toHaveLength(7);
  expect(screened?.themes[0]?.contradictingQuotes).toHaveLength(3);
  const conflictingTotals = { ...draft!, output: { ...reduce, themes: [
    reduce.themes[0]!, { ...reduce.themes[0]!, total: 9 },
  ] } };
  expect(await screenAnalystMapReduceV2Evidence(port, conflictingTotals)).toBeNull();
  // A source-exact seven-of-ten draft cannot claim every respondent agreed.
  const universal = { ...draft!, output: { ...reduce, themes: [{
    ...reduce.themes[0]!, claim: "Every respondent wanted clarity",
  }] } };
  expect(await screenAnalystMapReduceV2Evidence(port, universal)).toBeNull();
  expect(screened?.decisions).toHaveLength(10);
  const restricted = { reportId: id(500), studyId, findings: [], reviewedSupport: [],
    approvedRespondentIds: sources.map((_, n) => id(300 + n)),
    sourceRespondents: sources.map((source, n) => ({ transcriptId: source.transcriptId,
      sourceVersion: source.sourceVersion, respondentId: id(300 + n) })) };
  const assessment = draftHypothesisAssessment(screened!, restricted,
    [hypothesis], [{ hypothesis, themePositions: [1] }],
    (draft!.output as typeof reduce).followUpBrief);
  expect(assessment?.assessments[0]).toMatchObject({ score: { numerator: 4,
    denominator: 10 }, supportingRespondents: 7, contradictingRespondents: 3 });
  expect(assessment?.reviewRequired).toBe(true);
  expect(JSON.stringify(assessment)).not.toContain("Private invented rationale");
  expect(JSON.stringify(assessment)).not.toContain("Private invented draft");
  // A categorical model verdict is permitted only as private draft input. It
  // cannot supply a reviewed link, alter the evidence balance, or be returned.
  const asserted = { ...draft!, output: { ...reduce,
    hypotheses: [{ hypothesis, result: "supported" as const }] } };
  const assertedScreen = await screenAnalystMapReduceV2Evidence(port, asserted);
  expect(assertedScreen).not.toBeNull();
  expect(draftHypothesisAssessment(assertedScreen!, restricted, [hypothesis], [], brief))
    .toBeNull();
  const fromAsserted = draftHypothesisAssessment(assertedScreen!, restricted,
    [hypothesis], [{ hypothesis, themePositions: [1] }], brief);
  expect(fromAsserted?.assessments[0]?.score).toEqual({ numerator: 4, denominator: 10 });
  expect(fromAsserted?.assessments[0]).not.toHaveProperty("result");
  expect(JSON.stringify(fromAsserted)).not.toContain("supported");
  const alteredQuote = { ...draft!, output: { ...reduce, themes: [{ ...reduce.themes[0]!,
    supportingQuotes: [{ ...reduce.themes[0]!.supportingQuotes[0]!,
      exactText: "invented quote" }, ...reduce.themes[0]!.supportingQuotes.slice(1)] }] } };
  expect(await screenAnalystMapReduceV2Evidence(port, alteredQuote)).toBeNull();
  current = { ...snapshot, sources: snapshot.sources.map((source, n) => n === 0
    ? { ...source, sourceVersion: id(999) } : source) };
  expect(await screenAnalystMapReduceV2Evidence(port, draft!)).toBeNull();
});
