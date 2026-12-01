import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { analystTextDigest } from "../src/analyst-draft.js";
import { reviewedJson } from "../src/reviewed-json.js";
import { runAnalystMapReduceDraft, screenAnalystMapReduceV2Evidence } from
  "../src/analyst-map-reduce.js";
import { qualifyPrivateAnalysisOutput } from "../src/private-analysis-qualification.js";
import { assembleReviewedAnalysisText } from "../src/reviewed-analysis-text.js";
import { assembleReviewedReportFromService,
  type RestrictedReviewedReportService } from
  "../src/reviewed-report-service-adapter.js";
import { qualifiedAnalysisBindingKey, type FrozenQualifiedAnalysisSnapshot } from
  "../src/current-analysis-run.js";
import type { TrustedReviewedAnalysisDecision } from
  "../src/reviewed-analysis-decision.js";
import type { LLMResponse } from "../src/index.js";

const id = (n: number) => `b9720000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const hypothesis = "A receipt helps a fictional buyer decide.";
const guideQuestions = [2, 3, 4, 5].map((n) => ({ id: id(n), text: `Question ${n}?` }));
const phrase = (respondent: number) => respondent < 12
  ? "clear receipt helped" : "receipt was confusing";
const span = (text: string, exactText: string) => {
  const startChar = Array.from(text.slice(0, text.indexOf(exactText))).length;
  return { startChar, endChar: startChar + Array.from(exactText).length, exactText };
};

it("requires full reviewed 12-person support behind ten exact representative quotes", async () => {
  const approvedSessions = Array.from({ length: 14 }, (_, n) => ({
    respondentId: id(100 + n), sessionId: id(200 + n) }));
  const sources = await Promise.all(approvedSessions.flatMap((session, respondent) =>
    guideQuestions.map(async (question, position) => {
      const redactedText = `Fictional 🍲 buyer ${respondent + 1}: ${phrase(respondent)}.`;
      const sourceVersion = id(500 + respondent * 4 + position);
      return { studyId, transcriptId: id(300 + respondent * 4 + position),
        sourceVersion, questionId: question.id, redactedText,
        policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64),
        respondentId: session.respondentId, sessionId: session.sessionId,
        receipt: { sourceVersion, redactedTextDigest: await analystTextDigest(redactedText),
          policyDigest: "a".repeat(64), qualificationDigest: "b".repeat(64) } };
    })));
  const frozen: FrozenQualifiedAnalysisSnapshot = { studyId,
    decisionQuestion: "Does a receipt help a fictional purchase?",
    hypotheses: [hypothesis], guideQuestions, sources, approvedSessions,
    guideDigest: "c".repeat(64), sourceSetVersion: id(800), quoteId: id(801),
    consentRevision: id(802), reviewerReceiptId: id(803), briefVersion: 1,
    pricingConfigVersion: 101 };
  const quote = (source: typeof sources[number]) => {
    const respondent = approvedSessions.findIndex((session) =>
      session.respondentId === source.respondentId);
    return { studyId, transcriptId: source.transcriptId,
      sourceVersion: source.sourceVersion, ...span(source.redactedText, phrase(respondent)),
      rationale: "Private invented rationale", confidence: 0.9 };
  };
  const lead = approvedSessions.map((session) => sources.find((source) =>
    source.respondentId === session.respondentId && source.questionId === guideQuestions[0]!.id)!);
  const candidateClaim = "Model candidate: twelve fictional buyers favored clarity";
  const reduced = { version: 2, executiveAnswer: "Private invented summary.",
    themes: [{ claim: candidateClaim, count: 12, total: 14, confidence: "high",
      supportingQuotes: lead.slice(0, 10).map(quote),
      contradictingQuotes: lead.slice(12).map(quote) }],
    hypotheses: [{ hypothesis, result: "untested" }],
    followUpBrief: { title: "Fictional receipt follow-up", decision: "Which format helps?",
      hypotheses: [hypothesis], criteria: [], targetCompletes: 14,
      stimulus: null, deadlineAt: "2026-12-15T00:00:00.000Z" } };
  const input = { studyId, providerModel: "offline-fixture-v1", timeoutMs: 60_000,
    mapPromptVersion: "map-v1", mapSystemPrompt: "Map fictional spans.",
    reducePromptVersion: "reduce-v1", reduceSystemPrompt: "Reduce fictional codes." };
  const current = frozen;
  const port = { readCurrent: vi.fn(async () => current), authorize: vi.fn(async () => true) };
  const generate = vi.fn(async (request: { promptVersion: string;
    messages: readonly { content: string }[] }): Promise<LLMResponse> => {
    if (request.promptVersion === input.reducePromptVersion) return { output: reduced,
      model: input.providerModel, inputTokens: 1, outputTokens: 1,
      latencyMs: 1, costMicros: 0 };
    const payload = JSON.parse(request.messages[0]!.content) as {
      transcriptId: string; sourceVersion: string; guideQuestion: { id: string };
      redactedText: string };
    const source = sources.find((item) => item.transcriptId === payload.transcriptId)!;
    const respondent = approvedSessions.findIndex((session) =>
      session.respondentId === source.respondentId);
    return { output: { version: 1, transcriptId: payload.transcriptId,
      sourceVersion: payload.sourceVersion, questionId: payload.guideQuestion.id,
      codes: [{ label: "invented label", hypothesis,
        ...span(payload.redactedText, phrase(respondent)) }] },
    model: input.providerModel, inputTokens: 1, outputTokens: 1,
    latencyMs: 1, costMicros: 0 };
  });
  const draft = await runAnalystMapReduceDraft(port, { generate }, input);
  expect(draft).not.toBeNull();
  expect(generate).toHaveBeenCalledTimes(57);
  const screened = await screenAnalystMapReduceV2Evidence(port, draft!);
  expect(screened?.themes[0]).toMatchObject({ supportingQuotes: expect.any(Array),
    contradictingQuotes: expect.any(Array) });
  expect(screened?.themes[0]?.supportingQuotes).toHaveLength(10);
  expect(screened?.themes[0]?.contradictingQuotes).toHaveLength(2);
  const qualification = await qualifyPrivateAnalysisOutput(frozen, draft!, screened!);
  expect(qualification?.scope).toBe("private_evidence_only");
  const reviewedClaim = "Reviewer edit: twelve of fourteen fictional buyers favored clarity";
  const review: TrustedReviewedAnalysisDecision = { decisionReceiptId: id(900),
    proposalId: id(901), reviewerAuthUserId: id(902), action: "approve", studyId,
    quoteId: frozen.quoteId, sourceSetVersion: frozen.sourceSetVersion,
    consentRevision: frozen.consentRevision, reviewerReceiptId: frozen.reviewerReceiptId,
    briefVersion: frozen.briefVersion, guideDigest: frozen.guideDigest,
    pricingConfigVersion: frozen.pricingConfigVersion,
    bindingDigest: qualification!.bindingDigest,
    draftDigest: qualification!.draftDigest,
    screenedDigest: qualification!.screenedDigest,
    executiveAnswer: { action: "accept", text: reduced.executiveAnswer,
      textDigest: await analystTextDigest(reduced.executiveAnswer),
      qualificationReceiptId: id(909) },
    themes: [{ position: 1, action: "edit", claim: reviewedClaim,
      confidence: "high", claimDigest: await analystTextDigest(reviewedClaim),
      claimQualificationReceiptId: id(903), count: 12, total: 14,
      supportingSources: lead.slice(0, 12).map((source) => ({
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion })),
      contradictingSources: lead.slice(12).map((source) => ({
        transcriptId: source.transcriptId, sourceVersion: source.sourceVersion })),
      supportingQuotes: screened!.themes[0]!.supportingQuotes,
      contradictingQuotes: screened!.themes[0]!.contradictingQuotes }],
    hypotheses: [{ hypothesis, action: "accept", reviewedText: hypothesis,
      reviewedTextDigest: await analystTextDigest(hypothesis),
      textQualificationReceiptId: id(904), themePositions: [1],
      score: { numerator: 10, denominator: 14 },
      interpretation: "more_supporting_evidence" }],
  };
  let reviewedCurrent = { snapshot: frozen, review };
  const trusted = { loadCurrent: vi.fn(async () => reviewedCurrent),
    authorizeDecision: vi.fn(async (request: { kind: "executive" | "theme" | "hypothesis";
      position: number; studyId: string; proposalId: string;
      decisionReceiptId: string; itemDigest: string; bindingDigest: string }) => ({
      ...request, authorizationReceiptId: request.kind === "executive" ? id(908)
        : request.kind === "theme" ? id(905) : id(906),
      reviewerAuthUserId: review.reviewerAuthUserId,
      action: request.kind === "executive"
        ? reviewedCurrent.review.executiveAnswer.action === "edit" ? "edit" : "accept"
        : request.kind === "theme" ? "edit" : "accept",
      quoteId: frozen.quoteId, sourceSetVersion: frozen.sourceSetVersion,
      consentRevision: frozen.consentRevision,
      reviewerReceiptId: frozen.reviewerReceiptId,
      briefVersion: frozen.briefVersion, guideDigest: frozen.guideDigest,
      pricingConfigVersion: frozen.pricingConfigVersion })) };
  const assemble = () => assembleReviewedAnalysisText(trusted, studyId,
    draft!, screened!, qualification!);
  const assembled = await assemble();
  expect(assembled).toMatchObject({ scope: "restricted_reviewed_text_proposal",
    executiveAnswer: { text: reduced.executiveAnswer,
      authorizationReceiptId: id(908) },
    themes: [{ claim: reviewedClaim, count: 12, total: 14,
      supportingQuotes: expect.any(Array), supportingSources: expect.any(Array),
      contradictingQuotes: expect.any(Array) }],
    hypotheses: [{ score: { numerator: 10, denominator: 14 } }] });
  expect(assembled?.themes[0]?.supportingQuotes).toHaveLength(10);
  expect(assembled?.themes[0]?.supportingSources).toHaveLength(12);
  expect(assembled?.themes[0]?.claim).not.toBe(candidateClaim);
  // An item revoked after preflight and the first assembly read cannot leave
  // a restricted proposal with a stale human authorization.
  const originalAuthorize = trusted.authorizeDecision.getMockImplementation()!;
  let authorizationReads = 0;
  trusted.authorizeDecision.mockImplementation(async (request) => {
    authorizationReads++;
    return authorizationReads === 10 ? null as never : originalAuthorize(request);
  });
  expect(await assemble()).toBeNull();
  expect(authorizationReads).toBe(10);
  authorizationReads = 0;
  trusted.authorizeDecision.mockImplementation(async (request) => {
    authorizationReads++;
    const receipt = await originalAuthorize(request);
    return authorizationReads === 10 ? { ...receipt,
      itemDigest: "f".repeat(64) } : receipt;
  });
  expect(await assemble()).toBeNull();
  expect(authorizationReads).toBe(10);
  trusted.authorizeDecision.mockImplementation(originalAuthorize);
  type AuthorizationRequest = Parameters<
    RestrictedReviewedReportService["authorizeHumanDecision"]>[0];
  const itemRequest = (request: AuthorizationRequest) => ({
    studyId: request.studyId, proposalId: request.proposalId,
    decisionReceiptId: request.decisionReceiptId, kind: request.kind,
    position: request.position, itemDigest: request.itemDigest,
    bindingDigest: request.bindingDigest });
  const authorizeHumanDecision = vi.fn(async (request: AuthorizationRequest) =>
    trusted.authorizeDecision(itemRequest(request)));
  const qualifyReviewedText = vi.fn(async (request: Parameters<
    RestrictedReviewedReportService["qualifyReviewedText"]>[0]) =>
    !request.text.includes("Unsupported invented claim"));
  const readHumanItemBytes = vi.fn(async (request: Parameters<
    RestrictedReviewedReportService["readHumanItemBytes"]>[0]) => {
    const item = request.kind === "executive"
      ? reviewedCurrent.review.executiveAnswer
      : request.kind === "theme"
        ? reviewedCurrent.review.themes[request.position - 1]
        : reviewedCurrent.review.hypotheses[request.position - 1];
    return item ? reviewedJson(item) : null;
  });
  const service: RestrictedReviewedReportService = {
    readReviewedSnapshot: vi.fn(async () => structuredClone(reviewedCurrent.snapshot)),
    readHumanReview: vi.fn(async () => structuredClone(reviewedCurrent.review)),
    readHumanItemBytes, qualifyReviewedText, authorizeHumanDecision,
  };
  const identity = { studyId, quoteId: frozen.quoteId,
    researcherAuthUserId: id(920), providerModel: input.providerModel,
    promptVersion: input.mapPromptVersion,
    promptDigest: await analystTextDigest(input.mapSystemPrompt),
    proposalId: review.proposalId,
    decisionReceiptId: review.decisionReceiptId,
    reviewerAuthUserId: review.reviewerAuthUserId };
  const serviceAssemble = () => assembleReviewedReportFromService(service, identity,
    draft!, screened!, qualification!);
  expect(await serviceAssemble()).toMatchObject({ scope: "restricted_reviewed_text_proposal",
    themes: [{ claim: reviewedClaim, count: 12, total: 14 }] });
  // Raw media has reached its ordinary retirement deadline, while the trusted
  // reader still returns the exact current, qualified redacted-source receipt.
  const retiredAudio = { storageBytesPresent: false, deleteAfterPassed: true };
  vi.mocked(service.readReviewedSnapshot).mockImplementation(async () => {
    if (!retiredAudio.deleteAfterPassed || retiredAudio.storageBytesPresent)
      throw new Error("Fictional media-retirement fixture not reached");
    return structuredClone(reviewedCurrent.snapshot);
  });
  expect(frozen.sources[0]!.receipt).toMatchObject({
    sourceVersion: frozen.sources[0]!.sourceVersion,
    redactedTextDigest: await analystTextDigest(frozen.sources[0]!.redactedText) });
  const afterRetirement = await serviceAssemble();
  expect(afterRetirement?.themes[0]?.supportingQuotes)
    .toEqual(screened!.themes[0]!.supportingQuotes);
  expect(afterRetirement?.themes[0]?.contradictingQuotes)
    .toEqual(screened!.themes[0]!.contradictingQuotes);
  expect(afterRetirement?.themes[0]?.supportingSources).toHaveLength(12);
  expect(JSON.stringify(afterRetirement)).not.toContain("Private invented rationale");
  expect(readHumanItemBytes).toHaveBeenCalledWith(expect.objectContaining({
    kind: "executive", position: 1, proposalId: review.proposalId,
    decisionReceiptId: review.decisionReceiptId,
    itemDigest: await analystTextDigest(reviewedJson(review.executiveAnswer)),
  }));
  const executiveBytes = reviewedJson(review.executiveAnswer);
  readHumanItemBytes.mockResolvedValueOnce(
    executiveBytes.replace('"text":"Private invented summary."',
      '"text":"Private fictional sentinel","text":"Private invented summary."'));
  expect(await serviceAssemble()).toBeNull();
  readHumanItemBytes.mockResolvedValueOnce(reviewedJson({
    ...review.executiveAnswer, text: "Stale fictional executive text" }));
  expect(await serviceAssemble()).toBeNull();
  expect(vi.mocked(service.readHumanReview)).toHaveBeenCalledWith({
    studyId, quoteId: frozen.quoteId, researcherAuthUserId: identity.researcherAuthUserId,
    proposalId: review.proposalId, decisionReceiptId: review.decisionReceiptId });
  expect(qualifyReviewedText).toHaveBeenCalledTimes(24);
  expect(qualifyReviewedText.mock.calls.some(([request]) =>
    request.kind === "executive" && request.position === 1
    && request.text === reduced.executiveAnswer)).toBe(true);
  const crossLanguage = JSON.parse(readFileSync(new URL(
    "../evals/reviewed-executive-cross-language.json", import.meta.url),
  "utf8")) as { item: TrustedReviewedAnalysisDecision["executiveAnswer"];
    canonicalBytes: string };
  reviewedCurrent = { snapshot: frozen, review: { ...review,
    executiveAnswer: crossLanguage.item } };
  readHumanItemBytes.mockResolvedValueOnce(crossLanguage.canonicalBytes);
  expect(await serviceAssemble()).toMatchObject({
    executiveAnswer: { text: crossLanguage.item.text } });
  for (const alternate of [
    crossLanguage.canonicalBytes.replace("é", "\\u00e9"),
    crossLanguage.canonicalBytes.replace("🍲", "\\ud83c\\udf72"),
    crossLanguage.canonicalBytes.replace('"text":"Café 🍲',
      '"text":"Private fictional sentinel","text":"Café 🍲'),
  ]) {
    readHumanItemBytes.mockResolvedValueOnce(alternate);
    expect(await serviceAssemble()).toBeNull();
  }
  reviewedCurrent = { snapshot: frozen, review };
  // A separate AAL2 human drop records a private audit item with empty text.
  // Neither that item nor a malformed drop carrying model prose can become an
  // accept/edit authorization or fall back to the model's executive answer.
  for (const text of ["", reduced.executiveAnswer]) {
    const qualifiedBeforeDrop = qualifyReviewedText.mock.calls.length;
    const authorizedBeforeDrop = authorizeHumanDecision.mock.calls.length;
    const bytesBeforeDrop = readHumanItemBytes.mock.calls.length;
    vi.mocked(service.readHumanReview).mockResolvedValueOnce({ ...review,
      executiveAnswer: { action: "drop", text, textDigest: "",
        qualificationReceiptId: "" } });
    expect(await serviceAssemble()).toBeNull();
    expect(qualifyReviewedText).toHaveBeenCalledTimes(qualifiedBeforeDrop);
    expect(authorizeHumanDecision).toHaveBeenCalledTimes(authorizedBeforeDrop);
    expect(readHumanItemBytes).toHaveBeenCalledTimes(bytesBeforeDrop);
  }
  reviewedCurrent = { snapshot: frozen, review: { ...review,
    executiveAnswer: { action: "drop", text: "", textDigest: "",
      qualificationReceiptId: "" } } };
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  // A recorded drop of either public item vetoes the complete report before
  // any text qualification, item-byte read or authority call. A dropped item
  // cannot simply disappear from the count or be replaced with model prose.
  for (const droppedReview of [
    { ...review, themes: [{ ...review.themes[0]!, action: "drop",
      claim: candidateClaim }] },
    { ...review, hypotheses: [{ ...review.hypotheses[0]!, action: "drop",
      reviewedText: hypothesis }] },
    { ...review, themes: [] },
    { ...review, hypotheses: [] },
  ]) {
    const qualifiedBeforeDrop = qualifyReviewedText.mock.calls.length;
    const authorizedBeforeDrop = authorizeHumanDecision.mock.calls.length;
    const bytesBeforeDrop = readHumanItemBytes.mock.calls.length;
    vi.mocked(service.readHumanReview).mockResolvedValueOnce(droppedReview);
    expect(await serviceAssemble()).toBeNull();
    expect(qualifyReviewedText).toHaveBeenCalledTimes(qualifiedBeforeDrop);
    expect(authorizeHumanDecision).toHaveBeenCalledTimes(authorizedBeforeDrop);
    expect(readHumanItemBytes).toHaveBeenCalledTimes(bytesBeforeDrop);
  }
  for (const droppedReview of [
    { ...review, themes: [{ ...review.themes[0]!, action: "drop" as const }] },
    { ...review, hypotheses: [{ ...review.hypotheses[0]!, action: "drop" as const }] },
  ]) {
    reviewedCurrent = { snapshot: frozen, review: droppedReview };
    expect(await assemble()).toBeNull();
  }
  reviewedCurrent = { snapshot: frozen, review };
  // The legacy fictional SQL quote-decision array is not a human review of
  // executive/theme/hypothesis text and must not enter this service adapter.
  const qualifiedBeforeLegacy = qualifyReviewedText.mock.calls.length;
  const authorizedBeforeLegacy = authorizeHumanDecision.mock.calls.length;
  vi.mocked(service.readHumanReview).mockResolvedValueOnce([{
    proposalId: review.proposalId, actorId: "synthetic-reviewer",
    action: "accept", approvedQuote: screened!.themes[0]!.supportingQuotes[0],
  }]);
  expect(await serviceAssemble()).toBeNull();
  expect(qualifyReviewedText).toHaveBeenCalledTimes(qualifiedBeforeLegacy);
  expect(authorizeHumanDecision).toHaveBeenCalledTimes(authorizedBeforeLegacy);
  vi.mocked(service.readHumanReview).mockResolvedValueOnce({
    ...review, executiveAnswer: undefined });
  expect(await serviceAssemble()).toBeNull();
  vi.mocked(service.readHumanReview).mockResolvedValueOnce(null);
  expect(await serviceAssemble()).toBeNull();
  // A service-supplied receipt for another reviewer cannot stand in for the
  // persisted AAL2 human item's own identity, even with the same item digest.
  authorizeHumanDecision.mockImplementationOnce(async (request) => ({
    ...await trusted.authorizeDecision(itemRequest(request)),
    reviewerAuthUserId: id(999),
  }));
  expect(await serviceAssemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, claim: "Unsupported invented claim",
    claimDigest: await analystTextDigest("Unsupported invented claim") }] } };
  expect(await serviceAssemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review };
  authorizeHumanDecision.mockResolvedValueOnce(null as never);
  expect(await serviceAssemble()).toBeNull();
  authorizeHumanDecision.mockImplementationOnce(async (request) => {
    const authorized = await trusted.authorizeDecision(itemRequest(request));
    return { ...authorized, authorizationReceiptId: id(905) };
  }).mockImplementationOnce(async (request) => {
    const authorized = await trusted.authorizeDecision(itemRequest(request));
    return { ...authorized, authorizationReceiptId: id(905) };
  });
  expect(await serviceAssemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, supportingSources: lead.slice(0, 11).map((source) => ({
      transcriptId: source.transcriptId, sourceVersion: source.sourceVersion })) }] } };
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, supportingSources: [
      ...review.themes[0]!.supportingSources.slice(0, 11),
      review.themes[0]!.supportingSources[0]!] }] } };
  expect(await assemble()).toBeNull();
  reviewedCurrent = { snapshot: frozen, review: { ...review, themes: [{
    ...review.themes[0]!, supportingQuotes: review.themes[0]!.supportingQuotes.map(
      (item, index) => index === 0 ? { ...item, exactText: "invented wrong span" } : item) }] } };
  expect(await assemble()).toBeNull();
  const rotated = (index: number) => ({ ...frozen, sources: frozen.sources.map(
    (source, position) => position === index ? { ...source,
      sourceVersion: id(907), receipt: { ...source.receipt, sourceVersion: id(907) } }
      : source) });
  const originalSnapshotReader = vi.mocked(service.readReviewedSnapshot)
    .getMockImplementation()!;
  let postReviewReads = 0;
  reviewedCurrent = { snapshot: frozen, review };
  vi.mocked(service.readReviewedSnapshot).mockImplementation(async () =>
    structuredClone(++postReviewReads === 4 ? rotated(40) : frozen));
  expect(await serviceAssemble()).toBeNull();
  expect(postReviewReads).toBe(4);
  vi.mocked(service.readReviewedSnapshot).mockImplementation(originalSnapshotReader);
  reviewedCurrent = { snapshot: rotated(0), review };
  expect(await assemble()).toBeNull();
  expect(await serviceAssemble()).toBeNull();
  // Respondent eleven supports the claim but is not among the ten public quotes.
  // A coherent current version change must still invalidate the reviewed text.
  reviewedCurrent = { snapshot: rotated(40), review };
  expect(await assemble()).toBeNull();
  expect(await serviceAssemble()).toBeNull();
  reviewedCurrent = { snapshot: { ...frozen, consentRevision: id(908) }, review };
  expect(await assemble()).toBeNull();
  expect(await serviceAssemble()).toBeNull();
  const policyRotated = { ...frozen, sources: frozen.sources.map((source) => ({
    ...source, policyDigest: "d".repeat(64), receipt: { ...source.receipt,
      policyDigest: "d".repeat(64) } })) };
  expect(await qualifiedAnalysisBindingKey(policyRotated, studyId)).not.toBeNull();
  let reads = 0;
  trusted.loadCurrent.mockImplementation(async () => ({
    snapshot: ++reads === 4 ? policyRotated : frozen, review }));
  expect(await assemble()).toBeNull();
  expect(reads).toBe(4);
  reviewedCurrent = { snapshot: policyRotated, review };
  expect(await serviceAssemble()).toBeNull();
}, 60_000);
