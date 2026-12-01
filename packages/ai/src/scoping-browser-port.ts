import { BriefPatchSchema } from "@envoi-labs/contracts";
import { type ScopingStage } from "./scoping-flow.js";
import { type VersionedScopingDraft } from "./scoping-draft-service.js";

export interface ScopingBrowserPort {
  load(draftId: string): Promise<VersionedScopingDraft | null>;
  save(input: { readonly draftId: string; readonly expectedVersion: number;
    readonly turnId: string; readonly answer: string }): Promise<{
      readonly kind: "stored" | "duplicate"; readonly draft: VersionedScopingDraft;
      readonly announcement: string;
    } | { readonly kind: "stale" | "denied" | "unavailable" }>;
}

const stages: readonly ScopingStage[] = ["decision", "hypotheses", "who", "exclusions",
  "targetCompletes", "stimulus", "deadlineAt", "complete"];
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, names: readonly string[]): boolean =>
  Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const validId = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id);

export function readScopingDraft(raw: unknown, draftId: string): VersionedScopingDraft | null {
  if (!object(raw) || !exact(raw, ["draftId", "version", "state"])
    || raw.draftId !== draftId || !Number.isSafeInteger(raw.version)
    || (raw.version as number) < 0 || !object(raw.state)
    || !exact(raw.state, ["stage", "brief"])
    || !stages.includes(raw.state.stage as ScopingStage)
    || !BriefPatchSchema.safeParse(raw.state.brief).success) return null;
  return raw as unknown as VersionedScopingDraft;
}

const privateNoStore = (response: Response): boolean => {
  const cache = response.headers.get("cache-control")?.toLowerCase() ?? "";
  return cache.includes("private") && cache.includes("no-store");
};

/** The browser submits only the user's answer, never a model patch or price. */
export function createScopingHttpPort(origin: string,
  fetcher: typeof fetch = fetch): ScopingBrowserPort {
  const root = new URL(origin);
  const endpoint = (draftId: string, suffix = "") =>
    new URL(`/api/researcher/scoping/${encodeURIComponent(draftId)}${suffix}`, root);
  return {
    async load(draftId) {
      if (!validId(draftId)) return null;
      try {
        const response = await fetcher(endpoint(draftId), { cache: "no-store", credentials: "same-origin" });
        if (response.url && new URL(response.url).origin !== root.origin) return null;
        if (!response.ok || !privateNoStore(response)) return null;
        return readScopingDraft(await response.json(), draftId);
      } catch { return null; }
    },
    async save(input) {
      if (!validId(input.draftId) || !validId(input.turnId)
        || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0
        || !input.answer.trim()) return { kind: "denied" };
      try {
        const response = await fetcher(endpoint(input.draftId, "/turn"), {
          method: "POST", cache: "no-store", credentials: "same-origin",
          headers: { "content-type": "application/json", "idempotency-key": input.turnId },
          body: JSON.stringify({ expectedVersion: input.expectedVersion,
            turnId: input.turnId, answer: input.answer }),
        });
        if (response.url && new URL(response.url).origin !== root.origin) return { kind: "denied" };
        if (response.status === 409) return { kind: "stale" };
        if (response.status === 403 || response.status === 404) return { kind: "denied" };
        if (!response.ok || !privateNoStore(response)) return { kind: "unavailable" };
        const raw: unknown = await response.json();
        if (!object(raw) || !exact(raw, ["kind", "draft", "announcement"])
          || (raw.kind !== "stored" && raw.kind !== "duplicate")
          || typeof raw.announcement !== "string" || !raw.announcement.trim()) return { kind: "unavailable" };
        const draft = readScopingDraft(raw.draft, input.draftId);
        return draft ? { kind: raw.kind, draft, announcement: raw.announcement }
          : { kind: "unavailable" };
      } catch { return { kind: "unavailable" }; }
    },
  };
}

export class ScopingBrowserController {
  private current: VersionedScopingDraft | null = null;
  private busy = false;
  private readEpoch = 0;
  private status: "idle" | "saving" | "stale" | "unavailable" = "idle";

  constructor(private readonly port: ScopingBrowserPort) {}

  getState() { return { draft: this.current, status: this.status } as const; }

  async resume(draftId: string): Promise<boolean> {
    if (this.busy) return false;
    const epoch = ++this.readEpoch;
    const loaded = await this.port.load(draftId);
    if (epoch !== this.readEpoch || this.busy) return false;
    if (!loaded || loaded.draftId !== draftId) {
      this.current = null; this.status = "unavailable"; return false;
    }
    this.current = loaded;
    this.status = "idle";
    return true;
  }

  async submit(answer: string, turnId: string): Promise<string | null> {
    const before = this.current;
    if (this.busy || this.status === "stale" || !before || !validId(turnId) || !answer.trim()
      || before.state.stage === "complete") return null;
    this.busy = true;
    ++this.readEpoch;
    this.status = "saving";
    try {
      const result = await this.port.save({ draftId: before.draftId,
        expectedVersion: before.version, turnId, answer });
      if (result.kind === "stale") { this.status = "stale"; return null; }
      if (!("draft" in result)) {
        this.status = "unavailable"; return null;
      }
      const next = stages.indexOf(before.state.stage) + 1;
      if (result.draft.draftId !== before.draftId
        || result.draft.version !== before.version + 1
        || result.draft.state.stage !== stages[next]) {
        this.status = "unavailable"; return null;
      }
      this.current = result.draft;
      this.status = "idle";
      return result.announcement;
    } finally { this.busy = false; }
  }
}
