export interface LLMRequest {
  readonly purpose: string;
  readonly promptVersion: string;
  readonly system: string;
  readonly messages: readonly { role: "user" | "assistant"; content: string }[];
}

export interface LLMResponse {
  readonly output: unknown;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
  readonly costMicros: number;
}

export interface LLMProvider {
  generate(request: LLMRequest, signal?: AbortSignal): Promise<LLMResponse>;
}

export interface TranscriptionRequest {
  readonly audio: Uint8Array<ArrayBuffer>;
  readonly mediaType: string;
  readonly signal?: AbortSignal;
  /** Recheck the caller's authorization before sending the audio again. */
  readonly authorizeAdditionalAttempt?: () => Promise<boolean>;
}

export interface Transcription {
  readonly text: string;
  readonly provider: string;
  readonly model: string;
  readonly latencyMs: number;
  readonly costMicros: number;
}

export interface Transcriber {
  transcribe(request: TranscriptionRequest): Promise<Transcription>;
}

export * from "./fixtures.js";
export * from "./scoping-flow.js";
export * from "./scoping-draft-service.js";
export * from "./scoping-browser-port.js";
export * from "./scoping-brief-readiness.js";
export * from "./gate1-answer-processor.js";
export * from "./providers.js";
export * from "./probe-metrics.js";
export * from "./probe-runtime.js";
export * from "./probe-state.js";
export * from "./probe-integration.js";
export * from "./probe-opportunity-coverage.js";
export * from "./probe-timing-acceptance.js";
export * from "./ai-call-observability.js";
export * from "./analyst-attempt-ledger.js";
export * from "./report-evidence.js";
export * from "./reviewed-report-bridge.js";
export * from "./report-reader.js";
export * from "./report-claim-grounding.js";
export * from "./report-quote-link.js";
export * from "./report-csv.js";
export * from "./report-ui.js";
export * from "./report-browser-port.js";
export * from "./analyst-draft.js";
export * from "./analyst-map-reduce.js";
export * from "./current-analysis-run.js";
export * from "./private-analysis-qualification.js";
export * from "./reviewed-analysis-decision.js";
export * from "./reviewed-analysis-text.js";
export * from "./reviewed-report-service-adapter.js";
export * from "./qualified-analysis-reader.js";
export * from "./private-analysis-attestation.js";
export * from "./current-analysis-service-adapter.js";
export * from "./restricted-analysis-composition.js";
export * from "./private-analysis-erasure.js";
export * from "./reviewed-next-study.js";
export * from "./analyst-evidence-screen.js";
export * from "./analyst-hypothesis-draft.js";
