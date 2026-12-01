import { cron, NonRetriableError, type Inngest } from "inngest";
import { runGate3ProbeFixtureTerminalSweep } from
  "../../server/platform/gate3-probe-fixture-runtime";

// Registration is local-fixture-only. The session-locked DB RPCs decide the
// terminal outcome; these worker counts are never published as metrics.
export function gate3ProbeTerminalFunction(client: Inngest) {
  return client.createFunction({
    id: "gate3-close-fictional-probe-opportunities",
    triggers: [cron("* * * * *")],
    concurrency: { limit: 1 }, retries: 1,
  }, ({ event, step }) => {
    if (event.name !== "inngest/scheduled.timer")
      throw new NonRetriableError("probe terminal sweep requires the scheduled trigger");
    return step.run("close-current-probe-opportunities", async () => {
      const result = await runGate3ProbeFixtureTerminalSweep();
      if (result === "unavailable") throw new Error("probe terminal sweep unavailable");
      return result;
    });
  });
}
