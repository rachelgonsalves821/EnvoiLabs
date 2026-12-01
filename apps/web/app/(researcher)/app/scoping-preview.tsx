"use client";

import { saveScopingTurn, sizingPushback, type ScopingDraftStore,
  type VersionedScopingDraft } from "@envoi-labs/ai";
import { useRef, useState, type FormEvent } from "react";

const prompts = {
  decision: "What decision are you trying to make?",
  hypotheses: "What two or three explanations would you like to test? Enter one per line.",
  who: "Who should we hear from? Enter a must-have behavior and a nice-to-have behavior, each with a recent time window, on separate lines.",
  exclusions: "Who should we exclude? Enter a recent behavior, or leave this blank.",
  targetCompletes: "How many completed interviews do you need? At least ten.",
  stimulus: "Is there a concept or price you want people to react to? Leave blank if none.",
  deadlineAt: "What is the deadline? Enter a date and time with timezone, for example 2027-01-10T00:00:00Z.",
  complete: "The scoping answers are ready for review. This local preview has not saved or launched a study.",
} as const;

function patchFor(stage: VersionedScopingDraft["state"]["stage"], answer: string,
  existing: VersionedScopingDraft["state"]["brief"]): object | null {
  const lines = answer.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  switch (stage) {
    case "decision": return answer.trim() ? { decision: answer.trim() } : null;
    case "hypotheses": return { hypotheses: lines };
    case "who": return lines.length === 2 ? { criteria: [
      { kind: "must", text: lines[0] }, { kind: "nice", text: lines[1] },
    ] } : null;
    case "exclusions": return { criteria: [...(existing.criteria ?? []),
      ...lines.map((text) => ({ kind: "exclude", text }))] };
    case "targetCompletes": return { targetCompletes: Number(answer) };
    case "stimulus": return { stimulus: answer.trim() || null };
    case "deadlineAt": return { deadlineAt: answer.trim() };
    case "complete": return null;
  }
}

/** Local-only rehearsal. The Platform compare-and-append RPC is required before
 * this can become an actual versioned study brief. */
export function ScopingPreview() {
  const [draft, setDraft] = useState<VersionedScopingDraft>({ draftId: "local-preview",
    version: 0, state: { stage: "decision", brief: {} } });
  const [answer, setAnswer] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [error, setError] = useState("");
  const receipts = useRef(new Map<string, { bytes: string; draft: VersionedScopingDraft }>());
  const current = useRef(draft);
  const store: ScopingDraftStore = { async append(input) {
    const prior = receipts.current.get(input.turnId);
    if (prior) return prior.bytes === input.proposalBytes
      ? { kind: "duplicate", draft: prior.draft } : { kind: "denied" };
    if (input.expectedVersion !== current.current.version) return { kind: "stale" };
    const next = { draftId: input.draftId, version: input.expectedVersion + 1,
      state: input.accepted.state };
    receipts.current.set(input.turnId, { bytes: input.proposalBytes, draft: next });
    current.current = next;
    return { kind: "stored", draft: next };
  } };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sizing = sizingPushback(answer);
    if (sizing) {
      setMessages((before) => [...before, sizing]);
      setAnswer("");
      return;
    }
    const briefPatch = patchFor(draft.state.stage, answer, draft.state.brief);
    if (!briefPatch) { setError("Add the requested detail to continue."); return; }
    const proposed = { message: prompts[draft.state.stage],
      quickReplies: ["Help me phrase this", "Something else"], briefPatch };
    const result = await saveScopingTurn(store, draft, { researcherId: "local-preview",
      expectedVersion: draft.version, turnId: crypto.randomUUID(), proposed });
    if (result.kind !== "stored") { setError("Check this answer and try again."); return; }
    setDraft(result.draft);
    setMessages((before) => [...before, result.announcement]);
    setError("");
    setAnswer("");
  }

  return <section aria-label="Fictional scoping preview" style={{ display: "grid", gap: 24,
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))" }}>
    <div>
      <h2>Scoping preview</h2>
      <p>This local draft stays in this tab. It is not saved, priced or launched.</p>
      <p aria-live="polite">{prompts[draft.state.stage]}</p>
      {draft.state.stage !== "complete" && <form onSubmit={submit}>
        <label htmlFor="scoping-answer">Your answer</label>
        <textarea id="scoping-answer" value={answer} onChange={(event) => setAnswer(event.target.value)}
          rows={4} style={{ display: "block", width: "100%" }} />
        {error && <p role="alert">{error}</p>}
        <button type="submit">Continue</button>
      </form>}
      <ol aria-label="Brief changes" aria-live="polite">{messages.map((message, index) =>
        <li key={index}>{message}</li>)}</ol>
    </div>
    <aside aria-label="Live draft brief">
      <h2>Draft brief · version {draft.version}</h2>
      {(["decision", "hypotheses", "criteria", "targetCompletes", "stimulus", "deadlineAt"] as const)
        .map((field) => <p key={field}><strong>{field}:</strong> {draft.state.brief[field] === undefined
          ? "To be discussed" : JSON.stringify(draft.state.brief[field])}</p>)}
    </aside>
  </section>;
}
