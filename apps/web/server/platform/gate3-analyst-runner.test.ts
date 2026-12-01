import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { LLMRequest, LLMResponse, RestrictedAnalysisComposition } from
  "@envoi-labs/ai";
import { createGate3AnalystRunner } from "./gate3-analyst-runner";

const id = (n: number) => `b9760000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const studyId = id(1);
const hypothesis = "A fictional receipt helps the decision.";
const redactedText = "Fictional 🍲 receipt helped.";
const exactText = "receipt helped";
const startChar = Array.from(redactedText.slice(0,
  redactedText.indexOf(exactText))).length;
const span = { startChar, endChar: startChar + Array.from(exactText).length, exactText };
const model = "offline-analyst-fixture-v1";
const input = { studyId, providerModel: model, timeoutMs: 41_000,
  mapPromptVersion: "fictional-map-v1", mapSystemPrompt: "Map exact fictional spans.",
  reducePromptVersion: "fictional-reduce-v1", reduceSystemPrompt: "Reduce verified codes." };
const identity = { studyId, quoteId: id(2), researcherAuthUserId: id(3),
  requestId: id(4) };

async function fixture() {
  const guideQuestions = Array.from({ length: 4 }, (_, n) => ({
    id: id(10 + n), text: `Fictional question ${n + 1}?` }));
  const approvedSessions = Array.from({ length: 10 }, (_, n) => ({
    respondentId: id(100 + n), sessionId: id(200 + n) }));
  const sources = approvedSessions.flatMap((owner, person) =>
    guideQuestions.map((question, position) => {
      const sourceVersion = id(1000 + person * 4 + position);
      return { studyId, transcriptId: id(2000 + person * 4 + position),
        sourceVersion, respondentId: owner.respondentId, sessionId: owner.sessionId,
        questionId: question.id, redactedText, policyDigest: "a".repeat(64),
        qualificationDigest: "b".repeat(64), receipt: { sourceVersion,
          redactedTextDigest: digest(redactedText), policyDigest: "a".repeat(64),
          qualificationDigest: "b".repeat(64) } };
    }));
  const frozen = { studyId, quoteId: identity.quoteId,
    sourceSetVersion: id(5), consentRevision: id(6), reviewerReceiptId: id(7),
    briefVersion: 1, pricingConfigVersion: 1, guideDigest: "c".repeat(64),
    approvedSessions, decisionQuestion: "Does the fictional receipt help?",
    hypotheses: [hypothesis], guideQuestions, sources };
  const quotes = sources.filter((source) => source.questionId === guideQuestions[0]!.id)
    .map((source) => ({ studyId, transcriptId: source.transcriptId,
      sourceVersion: source.sourceVersion, ...span,
      rationale: "Private fictional reason", confidence: 0.9 }));
  const reduced = { version: 2, executiveAnswer: "Private fictional summary",
    themes: [{ claim: "Fictional receipts helped", count: 10, total: 10,
      confidence: "high", supportingQuotes: quotes, contradictingQuotes: [] }],
    hypotheses: [{ hypothesis, result: "untested" }],
    followUpBrief: { title: "Fictional follow-up", decision: "Which receipt works?",
      hypotheses: [hypothesis], criteria: [], targetCompletes: 10,
      stimulus: null, deadlineAt: "2026-12-15T00:00:00.000Z" } };
  const generate = vi.fn(async (request: LLMRequest,
    signal?: AbortSignal): Promise<LLMResponse> => {
    if (signal?.aborted) throw new Error("Fictional cancelled provider");
    if (request.promptVersion === input.mapPromptVersion) {
      const row = JSON.parse(request.messages[0]!.content) as {
        transcriptId: string; sourceVersion: string };
      const source = sources.find((item) => item.transcriptId === row.transcriptId)!;
      return { output: { version: 1, transcriptId: row.transcriptId,
        sourceVersion: row.sourceVersion, questionId: source.questionId,
        codes: [{ label: exactText, hypothesis, ...span }] }, model,
      inputTokens: 1, outputTokens: 1, latencyMs: 1, costMicros: 0 };
    }
    return { output: reduced, model, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
  });
  const current = { readReviewedSnapshot: vi.fn(async (): Promise<unknown> => frozen),
    authorizeReviewedSnapshot: vi.fn(async () => true),
    beginPrivateAnalysisRequest: vi.fn(async () =>
      new Date(Date.now() + 41_000).toISOString()) };
  const attempts = { readApprovedLedgerPolicy: vi.fn(async () => ({
    provider: "offline-provider", model, perCallTimeoutMs: 4_000 })),
    reserveAttempt: vi.fn(async () => true),
    closeWithoutDispatch: vi.fn(async () => true),
    writeAttempt: vi.fn(async (row: Parameters<
      RestrictedAnalysisComposition["attempts"]["writeAttempt"]>[0]) =>
      row.requestId === identity.requestId),
    reconcileLate: vi.fn(async (value: Parameters<
      RestrictedAnalysisComposition["attempts"]["reconcileLate"]>[0]) =>
      value.operationId === identity.requestId) };
  const validator = { qualifyText: vi.fn(async () => true),
    attestExact: vi.fn(async () => id(8)) };
  const privateWriter = { writePrivateProposal: vi.fn(async (proposal: Parameters<
    RestrictedAnalysisComposition["privateWriter"]["writePrivateProposal"]>[0]) =>
      proposal.studyId === studyId),
    quarantineLatePrivateProposal: vi.fn(async () => true) };
  const ports = { current, attempts, validator, privateWriter } satisfies
    RestrictedAnalysisComposition;
  return { frozen, generate, ports, run: { identity, input },
    runner: createGate3AnalystRunner(ports, { generate }) };
}

it("stores a fictional 41-call run only through restricted capabilities", async () => {
  const { runner, run, generate, ports } = await fixture();
  expect(await runner.runSaved(run)).toBe("stored");
  expect(generate).toHaveBeenCalledTimes(41);
  expect(ports.attempts.reserveAttempt).toHaveBeenCalledTimes(41);
  expect(ports.attempts.writeAttempt).toHaveBeenCalledTimes(41);
  expect(ports.privateWriter.writePrivateProposal).toHaveBeenCalledTimes(1);
  const reserves = ports.attempts.reserveAttempt.mock.invocationCallOrder;
  const dispatches = generate.mock.invocationCallOrder;
  const terminals = ports.attempts.writeAttempt.mock.invocationCallOrder;
  for (let n = 0; n < 41; n++) {
    expect(reserves[n]).toBeLessThan(dispatches[n]!);
    expect(dispatches[n]).toBeLessThan(terminals[n]!);
  }
  expect(ports.current.beginPrivateAnalysisRequest.mock.invocationCallOrder[0])
    .toBeLessThan(reserves[0]!);
  const rows = ports.attempts.writeAttempt.mock.calls.map(([row]) => row);
  expect(new Set(rows.map((row) => row.attemptId)).size).toBe(41);
  expect(rows.every((row) => row.requestId === identity.requestId)).toBe(true);
  expect(JSON.stringify(rows)).not.toMatch(/Fictional 🍲|Private fictional|redactedText|rationale/);
  expect(ports.privateWriter.writePrivateProposal.mock.calls[0]![0])
    .toMatchObject({ ...identity, outputReceiptId: id(8) });
}, 20_000);

it("withholds malformed or stale sources and withdrawn consent before provider use", async () => {
  const malformed = await fixture();
  malformed.ports.current.readReviewedSnapshot.mockResolvedValueOnce(null);
  expect(await malformed.runner.runSaved(malformed.run)).toBe("withheld");
  expect(malformed.generate).not.toHaveBeenCalled();
  const stale = await fixture();
  stale.ports.current.readReviewedSnapshot.mockResolvedValueOnce(stale.frozen)
    .mockResolvedValue({ ...stale.frozen, sourceSetVersion: id(99) });
  expect(await stale.runner.runSaved(stale.run)).toBe("withheld");
  expect(stale.generate).not.toHaveBeenCalled();
  const withdrawn = await fixture();
  withdrawn.ports.current.readReviewedSnapshot.mockResolvedValueOnce(withdrawn.frozen)
    .mockResolvedValue(null);
  expect(await withdrawn.runner.runSaved(withdrawn.run)).toBe("withheld");
  expect(withdrawn.generate).not.toHaveBeenCalled();
});

it.each(["sourceSetVersion", "consentRevision"] as const)(
  "withholds a changed %s after a dispatched map and records its terminal receipt",
  async (field) => {
    const { frozen, generate, ports, run } = await fixture();
    const firstGenerate = generate.getMockImplementation()!;
    const provider = { generate: vi.fn(async (request: LLMRequest,
      signal?: AbortSignal) => {
      const result = await firstGenerate(request, signal);
      if (provider.generate.mock.calls.length === 1)
        ports.current.readReviewedSnapshot.mockResolvedValue({
          ...frozen, [field]: id(99) });
      return result;
    }) };
    const runner = createGate3AnalystRunner(ports, provider);
    expect(await runner.runSaved(run)).toBe("withheld");
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(ports.attempts.reserveAttempt).toHaveBeenCalledTimes(1);
    expect(ports.attempts.writeAttempt).toHaveBeenCalledTimes(1);
    expect(ports.attempts.writeAttempt.mock.calls[0]![0]).toMatchObject({
      requestId: identity.requestId, outcome: "success" });
    expect(ports.attempts.reconcileLate).not.toHaveBeenCalled();
    expect(ports.privateWriter.writePrivateProposal).not.toHaveBeenCalled();
  });

it("withholds a failed terminal receipt before private write", async () => {
  const terminal = await fixture();
  terminal.ports.attempts.writeAttempt.mockResolvedValueOnce(false);
  expect(await terminal.runner.runSaved(terminal.run)).toBe("withheld");
  expect(terminal.generate).toHaveBeenCalledTimes(1);
  expect(terminal.ports.privateWriter.writePrivateProposal).not.toHaveBeenCalled();
});

it("withholds a locked writer failure after all 41 fictional calls", async () => {
  const sink = await fixture();
  sink.ports.privateWriter.writePrivateProposal.mockResolvedValueOnce(false);
  expect(await sink.runner.runSaved(sink.run)).toBe("withheld");
  expect(sink.generate).toHaveBeenCalledTimes(41);
  expect(sink.ports.privateWriter.writePrivateProposal).toHaveBeenCalledTimes(1);
}, 20_000);

it("closes an attempt cancelled during reservation without dispatch", async () => {
  const { ports, run, generate } = await fixture();
  ports.current.beginPrivateAnalysisRequest.mockImplementation(async () =>
    new Date(Date.now() + 3_000).toISOString());
  ports.attempts.reserveAttempt.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    return true;
  });
  const runner = createGate3AnalystRunner(ports, { generate });
  expect(await runner.runSaved(run)).toBe("withheld");
  await vi.waitFor(() => expect(ports.attempts.closeWithoutDispatch)
    .toHaveBeenCalledTimes(1), { timeout: 5_000 });
  expect(ports.attempts.reserveAttempt).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
  expect(ports.attempts.writeAttempt).not.toHaveBeenCalled();
  expect(ports.privateWriter.writePrivateProposal).not.toHaveBeenCalled();
});

it("reconciles one late billed fake response after a timed-out dispatch", async () => {
  const { ports, run } = await fixture();
  ports.attempts.readApprovedLedgerPolicy.mockResolvedValue({
    provider: "offline-provider", model, perCallTimeoutMs: 20 });
  let settle!: (value: LLMResponse) => void;
  const pending = new Promise<LLMResponse>((resolve) => { settle = resolve; });
  const generate = vi.fn(async () => pending);
  const runner = createGate3AnalystRunner(ports, { generate });
  expect(await runner.runSaved(run)).toBe("withheld");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(ports.attempts.writeAttempt).toHaveBeenCalledTimes(1);
  const terminal = ports.attempts.writeAttempt.mock.calls[0]![0];
  expect(terminal).toMatchObject({ requestId: identity.requestId,
    outcome: "timeout", inputTokens: null, outputTokens: null,
    costMicros: null });
  settle({ output: {}, model, inputTokens: 3, outputTokens: 2,
    latencyMs: 50, costMicros: 7 });
  await vi.waitFor(() => expect(ports.attempts.reconcileLate)
    .toHaveBeenCalledTimes(1));
  expect(ports.attempts.reconcileLate.mock.calls[0]![0]).toMatchObject({
    operationId: identity.requestId, attemptId: terminal.attemptId,
    inputTokens: 3, outputTokens: 2, costMicros: 7 });
  expect(ports.attempts.reserveAttempt).toHaveBeenCalledTimes(1);
  expect(ports.attempts.writeAttempt).toHaveBeenCalledTimes(1);
  expect(ports.privateWriter.writePrivateProposal).not.toHaveBeenCalled();
});
