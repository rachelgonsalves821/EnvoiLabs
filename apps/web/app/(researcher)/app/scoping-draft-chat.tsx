"use client";

import { createScopingHttpPort, ScopingBrowserController, sizingPushback,
  type ScopingStage } from "@envoi-labs/ai";
import { useEffect, useRef, useState, type FormEvent } from "react";

const questions: Record<ScopingStage, string> = {
  decision: "What decision are you trying to make?",
  hypotheses: "What two or three explanations would you like to test?",
  who: "What recent behaviors must participants have, and which are preferred?",
  exclusions: "Which recent behaviors should exclude someone?",
  targetCompletes: "How many completed interviews do you need?",
  stimulus: "What concept or price, if any, should participants see?",
  deadlineAt: "When do you need the results?",
  complete: "Scoping answers saved. The title and interview guide still need review before a quote.",
};

/** The API flag remains off until Gate 2 supplies its authenticated draft RPC. */
export function ScopingDraftChat() {
  const controller = useRef<ScopingBrowserController | null>(null);
  const pendingTurn = useRef<{ answer: string; turnId: string } | null>(null);
  const [view, setView] = useState<ReturnType<ScopingBrowserController["getState"]> | null>(null);
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const draftId = new URLSearchParams(window.location.search).get("scopingDraft");
    if (!draftId) { setNotice("Open a saved scoping draft to continue."); return; }
    const next = new ScopingBrowserController(createScopingHttpPort(window.location.origin));
    controller.current = next;
    let active = true;
    void next.resume(draftId).then((ok) => {
      if (!active) return;
      setView(next.getState());
      if (!ok) setNotice("This draft could not be loaded. Check access or try again.");
    });
    return () => { active = false; controller.current = null; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = controller.current;
    if (!current || !view?.draft || current.getState().status === "saving") return;
    const sizing = sizingPushback(answer);
    if (sizing) { setNotice(sizing); return; }
    if (pendingTurn.current?.answer !== answer) pendingTurn.current = {
      answer, turnId: crypto.randomUUID(),
    };
    const request = current.submit(answer, pendingTurn.current.turnId);
    setView(current.getState());
    const announcement = await request;
    setView(current.getState());
    if (!announcement) {
      if (current.getState().status === "stale") pendingTurn.current = null;
      setNotice(current.getState().status === "stale"
        ? "This draft changed elsewhere. Reload it before continuing."
        : "Your answer was not saved. Try again; the draft has not advanced.");
      return;
    }
    setAnswer("");
    pendingTurn.current = null;
    setNotice(announcement);
  }

  const draft = view?.draft;
  return <section aria-label="Scoping conversation">
    <h2>Shape your study</h2>
    {draft ? <>
      <p aria-live="polite">{questions[draft.state.stage]}</p>
      {draft.state.stage !== "complete" && <form onSubmit={submit}>
        <label htmlFor="scoping-draft-answer">Your answer</label>
        <textarea id="scoping-draft-answer" value={answer}
          onChange={(event) => setAnswer(event.target.value)} rows={4} />
        <button type="submit" disabled={view?.status === "saving" || view?.status === "stale"}>
          {view?.status === "saving" ? "Saving…" : "Save answer"}
        </button>
      </form>}
      <aside aria-label="Saved draft brief">
        <h3>Brief · version {draft.version}</h3>
        {(["decision", "hypotheses", "criteria", "targetCompletes", "stimulus", "deadlineAt"] as const)
          .map((field) => <p key={field}><strong>{field}:</strong> {draft.state.brief[field] === undefined
            ? "To be discussed" : JSON.stringify(draft.state.brief[field])}</p>)}
      </aside>
    </> : <p>Loading saved draft…</p>}
    {notice && <p role="status" aria-live="polite">{notice}</p>}
  </section>;
}
