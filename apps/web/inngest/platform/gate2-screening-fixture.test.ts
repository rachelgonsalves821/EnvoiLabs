import type { Inngest } from "inngest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gate2ScreeningFixtureFunction } from "./gate2-screening-fixture";

const { sweep } = vi.hoisted(() => ({ sweep: vi.fn() }));
vi.mock("../../server/platform/gate2-screening-fixture-runtime", () => ({
  runGate2ScreeningFixtureSweep: sweep,
}));
afterEach(() => { vi.resetAllMocks(); });

type Handler = (input: { event: { name: string }; step: {
  run(name: string, execute: () => Promise<unknown>): Promise<unknown> } }) =>
  Promise<unknown>;

function fixture() {
  const createFunction = vi.fn((_options: unknown, handler: Handler) => handler);
  gate2ScreeningFixtureFunction({ createFunction } as unknown as Inngest);
  const [configuration, handler] = createFunction.mock.calls[0] as
    unknown as [{ id: string; triggers: unknown[]; retries: number }, Handler];
  const step = { run: vi.fn(async (_name: string,
    execute: () => Promise<unknown>) => execute()) };
  return { configuration, handler, step };
}

describe("local qualified screening timer registration", () => {
  it("registers one bounded scheduled sweep and returns counts only", async () => {
    const { configuration, handler, step } = fixture();
    expect(configuration.id).toBe("gate2-review-qualified-screening-fixture");
    expect(configuration.triggers).toHaveLength(1);
    expect(configuration.retries).toBe(1);
    sweep.mockResolvedValue({ processed: 1, decided: 1, stale: 0,
      retry: 0, exhausted: 0 });
    expect(await handler({ event: { name: "inngest/scheduled.timer" }, step }))
      .toEqual({ processed: 1, decided: 1, stale: 0,
        retry: 0, exhausted: 0 });
    expect(step.run).toHaveBeenCalledWith("review-current-screening-answers",
      expect.any(Function));
    expect(sweep).toHaveBeenCalledOnce();
  });

  it("rejects non-timer events and retries unavailable sweeps", async () => {
    const { handler, step } = fixture();
    expect(() => handler({ event: { name: "gate2/private-answer" }, step }))
      .toThrow("screening fixture requires scheduled trigger");
    expect(sweep).not.toHaveBeenCalled();
    sweep.mockResolvedValue("unavailable");
    await expect(handler({ event: { name: "inngest/scheduled.timer" }, step }))
      .rejects.toThrow("fictional screening sweep unavailable");
  });
});
