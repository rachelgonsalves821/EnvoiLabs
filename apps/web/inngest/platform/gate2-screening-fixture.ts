import { cron, NonRetriableError, type Inngest } from "inngest";
import { runGate2ScreeningFixtureSweep } from
  "../../server/platform/gate2-screening-fixture-runtime";

/** Disposable polling only. The database leases and source/consent fences
 * decide whether any fictional answer can be interpreted. */
export function gate2ScreeningFixtureFunction(client: Inngest) {
  return client.createFunction({
    id: "gate2-review-qualified-screening-fixture",
    triggers: [cron("* * * * *")],
    concurrency: { limit: 1 }, retries: 1,
  }, ({ event, step }) => {
    if (event.name !== "inngest/scheduled.timer")
      throw new NonRetriableError("screening fixture requires scheduled trigger");
    return step.run("review-current-screening-answers", async () => {
      const result = await runGate2ScreeningFixtureSweep();
      if (result === "unavailable")
        throw new Error("fictional screening sweep unavailable");
      return result;
    });
  });
}
