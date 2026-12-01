import { acceptScopingTurn, type AcceptedScopingTurn, type ScopingState } from "./scoping-flow.js";

export interface VersionedScopingDraft {
  readonly draftId: string;
  readonly version: number;
  readonly state: ScopingState;
}

export interface ScopingDraftStore {
  /** Must atomically check tenant/AAL2 scope, expected version and turn ID under
   * the study lock. Exact duplicate returns the original receipt. */
  append(input: {
    readonly draftId: string; readonly researcherId: string;
    readonly expectedVersion: number; readonly turnId: string;
    readonly proposalBytes: string; readonly accepted: AcceptedScopingTurn;
  }): Promise<{ readonly kind: "stored" | "duplicate"; readonly draft: VersionedScopingDraft }
    | { readonly kind: "stale" | "denied" }>;
}

export type ScopingSaveResult = { readonly kind: "stored" | "duplicate";
  readonly draft: VersionedScopingDraft; readonly announcement: string }
  | { readonly kind: "invalid" | "stale" | "denied" };

export async function saveScopingTurn(store: ScopingDraftStore, current: VersionedScopingDraft,
  request: { readonly researcherId: string; readonly expectedVersion: number;
    readonly turnId: string; readonly proposed: unknown }): Promise<ScopingSaveResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(request.turnId)
    || !Number.isSafeInteger(request.expectedVersion) || request.expectedVersion < 0
    || request.expectedVersion !== current.version) return { kind: "stale" };
  const accepted = acceptScopingTurn(current.state, request.proposed);
  if (!accepted) return { kind: "invalid" };
  const proposalBytes = JSON.stringify(request.proposed);
  const result = await store.append({ draftId: current.draftId,
    researcherId: request.researcherId, expectedVersion: current.version,
    turnId: request.turnId, proposalBytes, accepted });
  if (!("draft" in result)) return result;
  if (result.draft.draftId !== current.draftId
    || result.draft.version !== current.version + 1
    || JSON.stringify(result.draft.state) !== JSON.stringify(accepted.state)) return { kind: "denied" };
  return { kind: result.kind, draft: result.draft, announcement: accepted.changeAnnouncement };
}
