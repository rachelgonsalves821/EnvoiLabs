import type { runConfiguredGate1AnswerJob } from "./gate1-worker.mjs";

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const maximumOpportunityMs = 6_000;

type WorkerStatus = Awaited<ReturnType<typeof runConfiguredGate1AnswerJob>>;
type RunSavedAnswer = (answerId: string, deadline: AbortSignal) => Promise<WorkerStatus>;

/** Accepts a saved answer ID and resolves its deadline from trusted server state. */
export function createSavedGate1AnswerDispatcher(options: {
  enabled?: boolean;
  readCurrentDeadline: (answerId: string) => Promise<number | null>;
  run: RunSavedAnswer;
  now?: () => number;
}) {
  return async (payload: unknown): Promise<"disabled" | "ineligible" | "unavailable" | WorkerStatus> => {
    if (options.enabled !== true) return "disabled";
    if (!payload || typeof payload !== "object" || !("answerId" in payload) ||
      Object.keys(payload).length !== 1 || !Object.hasOwn(payload, "answerId") ||
      typeof payload.answerId !== "string" || !uuid.test(payload.answerId)) return "ineligible";
    const now = options.now ?? Date.now;
    try {
      const { answerId } = payload;
      const deadline = await options.readCurrentDeadline(answerId);
      if (deadline === null || !Number.isSafeInteger(deadline)) return "ineligible";
      const remaining = deadline - now();
      if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > maximumOpportunityMs) {
        return "ineligible";
      }
      return await options.run(answerId, AbortSignal.timeout(remaining));
    } catch {
      return "unavailable";
    }
  };
}
