/** Keep the initial hidden tab idle until its visible transition requests a fresh session. */
export function shouldStartSession(visibility: DocumentVisibilityState) {
  return visibility === "visible";
}

/** A held response cannot reopen a prompt after a visibility change or retry. */
export function canApplySessionStart(signal: AbortSignal, visibility: DocumentVisibilityState,
  startedGeneration: number, currentGeneration: number) {
  return !signal.aborted && visibility === "visible" &&
    startedGeneration === currentGeneration;
}
