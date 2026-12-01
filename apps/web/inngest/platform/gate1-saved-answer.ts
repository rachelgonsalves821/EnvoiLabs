import type { Inngest } from "inngest";
import { savedAnswerEvent } from "../../server/platform/gate1-saved-answer-wake";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function runGate1SavedAnswerEvent(event: { name: string; data: unknown },
  run: (answerId: string) => Promise<string>) {
  if (event.name !== savedAnswerEvent || !event.data || typeof event.data !== "object"
    || Array.isArray(event.data) || Object.keys(event.data).length !== 1
    || !("answerId" in event.data) || typeof event.data.answerId !== "string"
    || !uuid.test(event.data.answerId)) return "ineligible" as const;
  const status = await run(event.data.answerId);
  if (status === "unavailable" || status === "retry")
    throw new Error("fictional answer processing unavailable");
  return status;
}

export function gate1SavedAnswerFunction(client: Inngest,
  run: (answerId: string) => Promise<string>) {
  return client.createFunction({
    id: "gate1-process-saved-answer-fixture",
    triggers: [{ event: savedAnswerEvent }],
    concurrency: { limit: 4 }, retries: 1,
  }, ({ event, step }) => step.run("process-current-answer",
    () => runGate1SavedAnswerEvent(event, run)));
}
