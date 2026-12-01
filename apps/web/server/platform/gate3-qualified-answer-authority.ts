import { readReadyProbeAnswer, type ProbeRpc } from
  "@envoi-labs/services/probe-turn";

// Gate 1's post-publication hook calls this only after its own qualified
// commit. The targeted service RPC proves that the original consent receipt,
// current source, browser upload receipt, active answer and six-second window
// all still agree. The eventual worker repeats those checks under its locks.
export function createGate3QualifiedAnswerAuthority(call: ProbeRpc) {
  return async (answerId: string, signal: AbortSignal): Promise<boolean> => {
    if (signal.aborted) return false;
    const candidate = await readReadyProbeAnswer(call, answerId);
    return !signal.aborted && candidate !== null;
  };
}
