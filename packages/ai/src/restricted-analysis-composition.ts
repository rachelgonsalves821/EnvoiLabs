import type { LLMProvider } from "./index.js";
import type { AnalystMapReduceInput } from "./analyst-map-reduce.js";
import type { AnalystAttemptLedgerPort } from "./analyst-attempt-ledger.js";
import { runCurrentQualifiedAnalysisFromService,
  type AnalysisServiceIdentity, type RestrictedAnalysisService } from
  "./current-analysis-service-adapter.js";

/** The Platform server supplies these separately credentialed capabilities.
 * Keeping them separate prevents a model/provider object from acting as its
 * own current-source reader or exact-output validator. */
export interface RestrictedAnalysisComposition {
  readonly current: Pick<RestrictedAnalysisService,
    "readReviewedSnapshot" | "authorizeReviewedSnapshot" |
    "beginPrivateAnalysisRequest">;
  readonly attempts: AnalystAttemptLedgerPort & Pick<RestrictedAnalysisService,
    "readApprovedLedgerPolicy">;
  readonly validator: Pick<RestrictedAnalysisService,
    "qualifyText" | "attestExact">;
  readonly privateWriter: Pick<RestrictedAnalysisService,
    "writePrivateProposal" | "quarantineLatePrivateProposal">;
}

/** Server-only composition. The Gate 2 adapter owns all database RPCs and
 * credentials; this function returns no researcher-visible model content. */
export function runRestrictedAnalystService(
  ports: RestrictedAnalysisComposition, provider: LLMProvider,
  input: AnalystMapReduceInput, identity: AnalysisServiceIdentity,
): Promise<"stored" | "withheld"> {
  const service: RestrictedAnalysisService = {
    ...ports.current, ...ports.attempts,
    ...ports.validator, ...ports.privateWriter,
  };
  return runCurrentQualifiedAnalysisFromService(service, provider, input, identity);
}
