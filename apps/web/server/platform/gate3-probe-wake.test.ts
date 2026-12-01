import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { gate3ProbeWakeFunction, runGate3ProbeWakeUntilQualified,
  runGate3ProbeWakeWithRetry,
} from "../../inngest/platform/gate3-probe-wake";
import { runGate1SavedAnswerEvent } from
  "../../inngest/platform/gate1-saved-answer";
import { createSavedGate1AnswerDispatcher } from
  "../respondent/gate1-saved-answer-dispatch";
import { gate1SavedAnswerEvent } from "./gate1-saved-answer-wake";
import { dispatchGate3ProbeWake, qualifiedAnswerEvent,
  scheduleUploadReceiptWake, uploadReceiptEvent, uploadReceiptWakeEvent,
  uploadReceiptWorkerEvents } from "./gate3-probe-wake";

const answerId = "a9720000-0000-4000-8000-000000000005";
const candidate = { answerId,
  sessionId: "a9720000-0000-4000-8000-000000000004",
  authUserId: "90300000-0000-4000-8000-000000000001" };
const request = { purpose: "ai_followup", promptVersion: "fixture-1",
  system: "Synthetic only", messages: [{ role: "user" as const, content: "Fixture" }] };

describe("default-off targeted probe wake", () => {
  it("recovers when the first saved-answer worker ran before the clock receipt", async () => {
    let opportunityExists = false;
    let qualified = false;
    const runCurrent = createSavedGate1AnswerDispatcher({ enabled: true,
      now: () => 1_000,
      readCurrentDeadline: async () => opportunityExists ? 2_000 : null,
      run: async () => { qualified = true; return "published" as const; },
    });
    const first = gate1SavedAnswerEvent(answerId)!;
    expect(await runGate1SavedAnswerEvent(first,
      (id) => runCurrent({ answerId: id }))).toBe("ineligible");
    expect(qualified).toBe(false);
    opportunityExists = true;
    const events = uploadReceiptWorkerEvents(answerId)!;
    expect(await runGate1SavedAnswerEvent(events[0],
      (id) => runCurrent({ answerId: id }))).toBe("published");
    expect(qualified).toBe(true);
    expect(events[0].id).not.toBe(first.id);
    expect(events[1].name).toBe(uploadReceiptEvent);
  });
  it("retries unavailable worker results but closes stale turns", async () => {
    const event = { name: uploadReceiptEvent, data: { answerId } };
    await expect(runGate3ProbeWakeWithRetry(event,
      async () => "unavailable")).rejects.toThrow("probe dispatch unavailable");
    expect(await runGate3ProbeWakeWithRetry(event, async () => "stale"))
      .toBe("stale");
    expect(await runGate3ProbeWakeWithRetry(event, async () => "committed"))
      .toBe("committed");
  });
  it("rechecks an early receipt until qualification without rereading source in the event", async () => {
    const execute = vi.fn().mockResolvedValueOnce("stale")
      .mockResolvedValueOnce("stale").mockResolvedValueOnce("committed");
    const sleep = vi.fn().mockResolvedValue(undefined);
    expect(await runGate3ProbeWakeUntilQualified({ name: uploadReceiptEvent },
      execute, sleep)).toBe("committed");
    expect(execute.mock.calls.map(([index]) => index)).toEqual([0, 1, 2]);
    expect(sleep.mock.calls.map(([index]) => index)).toEqual([0, 1]);
    expect(await runGate3ProbeWakeUntilQualified({ name: qualifiedAnswerEvent },
      async () => "stale", sleep)).toBe("stale");
    expect(sleep).toHaveBeenCalledTimes(2);
  });
  it("bounds stale receipt rechecks and never treats denial as a model decision", async () => {
    const execute = vi.fn().mockResolvedValue("stale");
    const sleep = vi.fn().mockResolvedValue(undefined);
    expect(await runGate3ProbeWakeUntilQualified({ name: uploadReceiptEvent },
      execute, sleep)).toBe("stale");
    expect(execute).toHaveBeenCalledTimes(21);
    expect(sleep).toHaveBeenCalledTimes(20);
  });
  it("registers distinct event names without a live model caller", async () => {
    const worker = gate3ProbeWakeFunction(new Inngest({ id: "fixture" }),
      async () => "stale");
    expect(worker.opts.triggers).toEqual([
      { event: qualifiedAnswerEvent }, { event: uploadReceiptEvent }]);
    expect(worker.opts.concurrency).toEqual({ limit: 8 });
    expect(worker.opts.retries).toBe(1);
    expect(uploadReceiptWakeEvent(answerId)).toEqual({
      id: `gate3-probe-upload-receipted:${answerId}`,
      name: uploadReceiptEvent, data: { answerId } });
    expect(uploadReceiptWakeEvent("bad")).toBeNull();
    expect(uploadReceiptWorkerEvents(answerId)).toEqual([
      { id: `gate1-answer-clock-receipted:${answerId}`,
        name: "envoi/gate1.answer-saved", data: { answerId } },
      uploadReceiptWakeEvent(answerId),
    ]);
    expect(uploadReceiptWorkerEvents("bad")).toBeNull();
    expect(uploadReceiptWorkerEvents(answerId)?.[0].id)
      .not.toBe(`gate1-answer-saved:${answerId}`);
    expect(`gate1-answer-qualified:${answerId}`)
      .not.toBe(uploadReceiptWakeEvent(answerId)?.id);
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await scheduleUploadReceiptWake(answerId, send)).toBe("sent");
    expect(send).toHaveBeenCalledWith(uploadReceiptWakeEvent(answerId),
      expect.any(AbortSignal));
    expect(await scheduleUploadReceiptWake("bad", send)).toBe("ineligible");
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRejectedValue(new Error("synthetic transport failure"));
    expect(await scheduleUploadReceiptWake(answerId, send)).toBe("unavailable");
    const hung = vi.fn(() => new Promise<never>(() => undefined));
    expect(await scheduleUploadReceiptWake(answerId, hung, 1)).toBe("unavailable");
  });

  it("reuses one event identity when an enqueue completes after the route timed out", async () => {
    let finishFirst: (() => void) | undefined;
    const lateSend = vi.fn((event: NonNullable<ReturnType<typeof uploadReceiptWakeEvent>>,
      signal: AbortSignal) => new Promise<void>((resolve) => {
      expect(event.id).toBe(`gate3-probe-upload-receipted:${answerId}`);
      expect(signal).toBeInstanceOf(AbortSignal);
      finishFirst = resolve;
    }));
    expect(await scheduleUploadReceiptWake(answerId, lateSend, 1)).toBe("unavailable");
    // The transport does not promise cancellation. The first send may land
    // after its HTTP caller has already received 503.
    finishFirst?.();
    await Promise.resolve();
    const retrySend = vi.fn(async (event: NonNullable<ReturnType<typeof uploadReceiptWakeEvent>>,
      signal: AbortSignal) => {
      expect(event.id).toBe(`gate3-probe-upload-receipted:${answerId}`);
      expect(signal).toBeInstanceOf(AbortSignal);
    });
    expect(await scheduleUploadReceiptWake(answerId, retrySend)).toBe("sent");
    expect(lateSend.mock.calls[0]?.[0]).toEqual(retrySend.mock.calls[0]?.[0]);
    expect(retrySend.mock.calls[0]?.[0].id)
      .toBe(`gate3-probe-upload-receipted:${answerId}`);
  });

  it("rejects disabled, unknown or source-bearing events before any database or runner call", async () => {
    const call = vi.fn();
    const buildRequest = vi.fn(() => request);
    const runSaved = vi.fn();
    const options = { enabled: false, call, buildRequest, runSaved };
    expect(await dispatchGate3ProbeWake({ name: qualifiedAnswerEvent,
      data: { answerId } }, options)).toBe("disabled");
    for (const event of [
      { name: "other", data: { answerId } },
      { name: qualifiedAnswerEvent, data: { answerId, sourceText: "private" } },
      { name: uploadReceiptEvent, data: { answerId: "bad" } },
    ]) expect(await dispatchGate3ProbeWake(event, { ...options, enabled: true }))
      .toBe("ineligible");
    expect(call).not.toHaveBeenCalled();
    expect(buildRequest).not.toHaveBeenCalled();
    expect(runSaved).not.toHaveBeenCalled();
  });

  it("lets either event target the same authorized answer after receipt and qualification", async () => {
    const call = vi.fn().mockImplementation(async (name: string) => ({ error: null,
      data: name === "read_gate3_probe_ready_answer" ? candidate
        : "a9720000-0000-4000-8000-000000000006" }));
    const buildRequest = vi.fn(() => request);
    const runSaved = vi.fn(async (selected: typeof candidate,
      port: { beginCurrentTurn: (id: string) => Promise<string | null> }) => {
      expect(selected).toEqual(candidate);
      expect(await port.beginCurrentTurn(answerId))
        .toBe("a9720000-0000-4000-8000-000000000006");
      return { status: "committed" as const };
    });
    const options = { enabled: true, call, buildRequest, runSaved };
    for (const name of [qualifiedAnswerEvent, uploadReceiptEvent])
      expect(await dispatchGate3ProbeWake({ name, data: { answerId } }, options))
        .toBe("committed");
    expect(runSaved).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledWith("begin_gate3_probe_turn_with_clock", {
      supplied_answer_id: answerId, supplied_auth_user_id: candidate.authUserId });
    expect(buildRequest).not.toHaveBeenCalled();
    call.mockResolvedValue({ data: null, error: null });
    expect(await dispatchGate3ProbeWake({ name: uploadReceiptEvent,
      data: { answerId } }, options)).toBe("stale");
    expect(runSaved).toHaveBeenCalledTimes(2);
  });
});
