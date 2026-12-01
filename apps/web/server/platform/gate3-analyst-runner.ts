import { runRestrictedAnalystService, type AnalysisServiceIdentity,
  type AnalystMapReduceInput, type LLMProvider,
  type RestrictedAnalysisComposition } from "@envoi-labs/ai";

/** Injected by Gate 2's separately authorized server adapters. This module
 * holds no credential, database client, scheduler or public report writer. */
export interface Gate3AnalystRunnerPorts {
  readonly current: RestrictedAnalysisComposition["current"];
  readonly attempts: RestrictedAnalysisComposition["attempts"];
  readonly validator: RestrictedAnalysisComposition["validator"];
  readonly privateWriter: RestrictedAnalysisComposition["privateWriter"];
}

export interface SavedQualifiedAnalysisRun {
  /** Gate 2 derives these IDs from the saved, authorized study run. */
  readonly identity: AnalysisServiceIdentity;
  /** Gate 2 binds these prompts/model to the approved policy and request. */
  readonly input: AnalystMapReduceInput;
}

/** Restricted model-to-private-save entry point. Its caller must supply the
 * current reader, approved attempt adapter, independent validator and locked
 * writer; a model draft cannot act as any of those authorities. */
export function createGate3AnalystRunner(ports: Gate3AnalystRunnerPorts,
  provider: LLMProvider): { runSaved(run: SavedQualifiedAnalysisRun):
    Promise<"stored" | "withheld"> } {
  return {
    runSaved: (run) => {
      // One run must not silently adopt a newer source/consent snapshot after
      // its request was issued for the first one. The database still performs
      // the authoritative current read and locked final comparison.
      let firstSnapshotJson: string | null = null;
      const current: RestrictedAnalysisComposition["current"] = {
        ...ports.current,
        readReviewedSnapshot: async (request) => {
          try {
            const raw = await ports.current.readReviewedSnapshot(request);
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
            const copy: unknown = structuredClone(raw);
            const bytes = JSON.stringify(copy);
            if (!bytes || (firstSnapshotJson && bytes !== firstSnapshotJson)) return null;
            firstSnapshotJson ??= bytes;
            return copy;
          } catch { return null; }
        },
      };
      const capabilities: RestrictedAnalysisComposition = {
        current, attempts: ports.attempts,
        validator: ports.validator, privateWriter: ports.privateWriter,
      };
      return runRestrictedAnalystService(capabilities, provider,
        run.input, run.identity);
    },
  };
}
