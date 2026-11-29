import { setTimeout } from "node:timers/promises";

export const gate1QualifiedAnswerEvent = "envoi/gate1.answer-qualified";
const answerUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const wakeBudgetMs = 500;

/**
 * Constructs the post-commit wake. The current-authority port must check the
 * downstream probe source, active consent, answer revision and deadline.
 */
export function createGate1QualifiedAnswerWake({ enabled, checkCurrent, send }) {
  if (enabled !== true || typeof checkCurrent !== "function" || typeof send !== "function") return null;

  return async (answerId, deadline) => {
    if (typeof answerId !== "string" || !answerUuid.test(answerId)) return "unavailable";
    if (deadline?.aborted) return "ineligible";
    const controller = new AbortController();
    const signal = deadline ? AbortSignal.any([controller.signal, deadline]) : controller.signal;
    async function notify() {
      if (await checkCurrent(answerId, signal) !== true || signal.aborted) return "ineligible";
      await send({
        id: `gate1-answer-qualified:${answerId}`,
        name: gate1QualifiedAnswerEvent,
        data: { answerId },
      }, signal);
      return "sent";
    }
    try {
      return await Promise.race([
        notify(),
        setTimeout(wakeBudgetMs, "unavailable", { signal }),
      ]);
    } catch {
      return deadline?.aborted ? "ineligible" : "unavailable";
    } finally {
      controller.abort();
    }
  };
}
