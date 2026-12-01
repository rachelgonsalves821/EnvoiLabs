import type { Inngest } from "inngest";
import { qualifiedAnswerEvent, uploadReceiptEvent,
} from "../../server/platform/gate3-probe-wake";

// Register only from an explicitly enabled combined Gate 1/3 caller. A
// qualified event and receipt event use different stable delivery IDs, so the
// early event cannot deduplicate the later, eligible wake.
export function gate3ProbeWakeFunction(client: Inngest,
  run: (event: { name: string; data: unknown }) => Promise<string>) {
  return client.createFunction({
    id: "gate3-dispatch-qualified-probe-answer",
    triggers: [{ event: qualifiedAnswerEvent }, { event: uploadReceiptEvent }],
    concurrency: { limit: 8 }, retries: 1,
  }, ({ event, step }) => runGate3ProbeWakeUntilQualified(event,
    (attempt) => step.run(`dispatch-current-answer-${attempt}`,
      () => runGate3ProbeWakeWithRetry(event, run)),
    (attempt) => step.sleep(`await-current-qualification-${attempt}`, "250ms")));
}

/** The upload receipt may arrive before Gate 1's qualified commit. Retry only
 * this ID-only event for at most five seconds; each attempt re-enters the
 * restricted current selector, and a stale/denied answer never reaches a model. */
export async function runGate3ProbeWakeUntilQualified(event: { name: string },
  execute: (attempt: number) => Promise<string>,
  sleep: (attempt: number) => Promise<void>) {
  for (let attempt = 0; attempt <= 20; attempt++) {
    const status = await execute(attempt);
    if (status !== "stale" || event.name !== uploadReceiptEvent || attempt === 20)
      return status;
    await sleep(attempt);
  }
  return "stale";
}

export async function runGate3ProbeWakeWithRetry(event: { name: string; data: unknown },
  run: (event: { name: string; data: unknown }) => Promise<string>) {
  const status = await run(event);
  // A transient database/worker outage must use the bounded Inngest retry.
  // A stale or denied turn is terminal and cannot trigger a provider call.
  if (status === "unavailable") throw new Error("probe dispatch unavailable");
  return status;
}
