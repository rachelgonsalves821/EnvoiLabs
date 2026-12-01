import { describe, expect, it, vi } from "vitest";
import { runGate1AnswerJob } from "@envoi-labs/ai";
import { createGate1DatabasePorts } from "./gate1-worker.mjs";
import { createGate1QualifiedAnswerWake } from "./gate1-qualified-answer-wake.mjs";

const answerId = "00000000-0000-4000-8000-000000000001";
const leaseId = "00000000-0000-4000-8000-000000000002";
const objectId = "00000000-0000-4000-8000-000000000003";
const lease = { supplied_answer_id: answerId, supplied_lease_id: leaseId };
const policyDigest = "a".repeat(64);
const qualificationDigest = "b".repeat(64);
const audio = {
  storagePath: `${answerId}/${objectId}`, mime: "audio/webm", bytes: 3, durationMs: 1250,
  sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
};

function database(claim, status = "private") {
  const rpc = vi.fn(async (name) => ({
    error: null,
    data: name === "claim_gate1_answer_job" ? claim :
      name === "complete_gate1_answer_job" ? { status, transcriptId: objectId } : true,
  }));
  const download = vi.fn().mockResolvedValue({ error: null, data: new Blob(["abc"]) });
  const from = vi.fn(() => ({ download }));
  return { rpc, storage: { from }, download };
}

describe("trusted Gate 1 worker", () => {
  it("reads a scoped recording and completes with provider metadata and no publication flag", async () => {
    const db = database({ answerId, leaseId, kind: "voice", audio });
    const transcribe = vi.fn().mockResolvedValue({ text: "restricted synthetic text", provider: "fixture",
      model: "fixture", latencyMs: 10, costMicros: 2 });
    const createTranscriber = vi.fn(() => ({ transcribe }));
    const ports = createGate1DatabasePorts(db, { answerId, createTranscriber });
    await expect(runGate1AnswerJob(ports)).resolves.toBe("private");
    expect(db.storage.from).toHaveBeenCalledWith("gate1-interview-audio");
    expect(db.download).toHaveBeenCalledWith(audio.storagePath);
    expect(createTranscriber).toHaveBeenCalledWith(1250);
    expect(db.rpc).toHaveBeenCalledWith("complete_gate1_answer_job", {
      ...lease, supplied_raw_text: "restricted synthetic text", supplied_provider: "fixture",
      supplied_model: "fixture", supplied_latency_ms: 10, supplied_cost_micros: 2,
    });
  });

  it("completes a typed answer without passing raw text back through the RPC", async () => {
    const db = database({ answerId, leaseId, kind: "text", rawText: "private typed fixture" });
    const createTranscriber = vi.fn();
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, { answerId, createTranscriber }))).resolves.toBe("private");
    expect(db.download).not.toHaveBeenCalled();
    expect(createTranscriber).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledWith("complete_gate1_answer_job", lease);
  });

  it("supplies both verified digests alongside the redacted output", async () => {
    const claim = { answerId, leaseId, kind: "text", rawText: "private typed fixture" };
    const options = { answerId, createTranscriber: vi.fn(), redact: vi.fn(async () => "Redacted output") };
    const db = database(claim);
    await runGate1AnswerJob(createGate1DatabasePorts(db, { ...options, policyDigest, qualificationDigest }));
    expect(db.rpc).toHaveBeenCalledWith("complete_gate1_answer_job", {
      ...lease, supplied_redacted_text: "Redacted output", supplied_redaction_passed: true,
      supplied_policy_digest: policyDigest, supplied_qualification_digest: qualificationDigest,
    });
  });

  it.each([{}, { policyDigest }, { qualificationDigest }])(
    "completes privately without sending a redacted body for an incomplete receipt %o",
    async (digests) => {
      const db = database({ answerId, leaseId, kind: "text", rawText: "private typed fixture" });
      const ports = createGate1DatabasePorts(db, {
        answerId, createTranscriber: vi.fn(), redact: async () => "Redacted output", ...digests,
      });
      await expect(runGate1AnswerJob(ports)).resolves.toBe("private");
      expect(db.rpc).toHaveBeenCalledWith("complete_gate1_answer_job", lease);
    },
  );

  it.each(["policyDigest", "qualificationDigest"])("rejects an invalid supplied %s", (field) => {
    const db = database(null);
    expect(() => createGate1DatabasePorts(db, { createTranscriber: vi.fn(), [field]: "invalid" })).toThrow(/digest/);
  });

  it("rejects an out-of-scope storage locator before reading any recording", async () => {
    const db = database({ answerId, leaseId, kind: "voice", audio: { ...audio, storagePath: "unscoped/file" } });
    const createTranscriber = vi.fn();
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, { answerId, createTranscriber }))).rejects.toThrow(/invalid claim/);
    expect(db.download).not.toHaveBeenCalled();
  });

  it("processes the next eligible answer when no answer ID is supplied", async () => {
    const db = database({ answerId, leaseId, kind: "text", rawText: "synthetic queued answer" });
    const createTranscriber = vi.fn();
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, { createTranscriber }))).resolves.toBe("private");
    expect(db.rpc).toHaveBeenCalledWith("claim_gate1_answer_job", { supplied_answer_id: null });
    expect(db.rpc).toHaveBeenCalledWith("complete_gate1_answer_job", lease);
    expect(createTranscriber).not.toHaveBeenCalled();
  });

  it("returns idle for an empty queue without reading audio or calling a provider", async () => {
    const db = database(null);
    const createTranscriber = vi.fn();
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, { createTranscriber }))).resolves.toBe("idle");
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.download).not.toHaveBeenCalled();
    expect(createTranscriber).not.toHaveBeenCalled();
  });
});

describe("qualified-answer wake", () => {
  const claimed = { answerId, leaseId, kind: "text", rawText: "synthetic private answer" };
  const redactor = { redact: async () => "Synthetic redacted answer", policyDigest, qualificationDigest };

  it("is disabled unless explicitly enabled with both trusted ports", () => {
    const checkCurrent = vi.fn();
    const send = vi.fn();
    expect(createGate1QualifiedAnswerWake({ checkCurrent, send })).toBeNull();
    expect(createGate1QualifiedAnswerWake({ enabled: true, send })).toBeNull();
    expect(checkCurrent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("rechecks downstream authority after the committed completion and sends only the answer ID", async () => {
    const db = database(claimed, "published");
    const checkCurrent = vi.fn(async () => {
      expect(db.rpc.mock.calls.at(-1)[0]).toBe("complete_gate1_answer_job");
      return true;
    });
    const send = vi.fn();
    const wakeQualifiedAnswer = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent, send });
    const status = await runGate1AnswerJob(createGate1DatabasePorts(db, {
      answerId, createTranscriber: vi.fn(), ...redactor, wakeQualifiedAnswer,
    }));
    expect(status).toBe("published");
    expect(checkCurrent).toHaveBeenCalledWith(answerId, expect.any(AbortSignal));
    expect(send).toHaveBeenCalledExactlyOnceWith({
      id: `gate1-answer-qualified:${answerId}`,
      name: "envoi/gate1.answer-qualified",
      data: { answerId },
    }, expect.any(AbortSignal));
  });

  it.each(["private", "stale", "alreadyCompleted"])("does not wake for a %s completion", async (status) => {
    const db = database(claimed, status);
    const wakeQualifiedAnswer = vi.fn();
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, {
      answerId, createTranscriber: vi.fn(), ...redactor, wakeQualifiedAnswer,
    }))).resolves.toBe(status);
    expect(wakeQualifiedAnswer).not.toHaveBeenCalled();
  });

  it("emits once when duplicate workers receive a first commit and an already-completed receipt", async () => {
    const db = database(claimed, "published");
    const normalRpc = db.rpc.getMockImplementation();
    let completionCount = 0;
    db.rpc.mockImplementation(async (name, args) => {
      if (name === "complete_gate1_answer_job" && ++completionCount > 1) {
        return { error: null, data: { status: "alreadyCompleted", transcriptId: objectId } };
      }
      return normalRpc(name, args);
    });
    const send = vi.fn();
    const checkCurrent = vi.fn(async () => true);
    const wakeQualifiedAnswer = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent, send });
    const options = { answerId, createTranscriber: vi.fn(), ...redactor, wakeQualifiedAnswer };
    const first = runGate1AnswerJob(createGate1DatabasePorts(db, options));
    const duplicate = runGate1AnswerJob(createGate1DatabasePorts(db, options));
    await expect(Promise.all([first, duplicate])).resolves.toEqual(["published", "alreadyCompleted"]);
    expect(checkCurrent).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      id: `gate1-answer-qualified:${answerId}`,
      name: "envoi/gate1.answer-qualified",
      data: { answerId },
    }, expect.any(AbortSignal));
  });

  it("withholds the wake when consent changes after the completion commits", async () => {
    const db = database(claimed, "published");
    const normalRpc = db.rpc.getMockImplementation();
    let consentActive = true;
    db.rpc.mockImplementation(async (name, args) => {
      const result = await normalRpc(name, args);
      if (name === "complete_gate1_answer_job") consentActive = false;
      return result;
    });
    const send = vi.fn();
    const checkCurrent = vi.fn(async () => consentActive);
    const wakeQualifiedAnswer = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent, send });
    await expect(runGate1AnswerJob(createGate1DatabasePorts(db, {
      answerId, createTranscriber: vi.fn(), ...redactor, wakeQualifiedAnswer,
    }))).resolves.toBe("published");
    expect(checkCurrent).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(db.rpc.mock.calls.some(([name]) => name === "retry_gate1_answer_job")).toBe(false);
  });

  it("does not wake without the qualified redaction receipt", async () => {
    const db = database(claimed, "published");
    const wakeQualifiedAnswer = vi.fn();
    await runGate1AnswerJob(createGate1DatabasePorts(db, {
      answerId, createTranscriber: vi.fn(), redact: redactor.redact, policyDigest, wakeQualifiedAnswer,
    }));
    expect(wakeQualifiedAnswer).not.toHaveBeenCalled();
  });

  it.each([false, null, { eligible: true }])("does not send after a non-authorizing recheck", async (outcome) => {
    const send = vi.fn();
    const wake = createGate1QualifiedAnswerWake({
      enabled: true, checkCurrent: async () => outcome, send,
    });
    await expect(wake(answerId)).resolves.toBe("ineligible");
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects a malformed answer ID before checking authority or sending", async () => {
    const checkCurrent = vi.fn();
    const send = vi.fn();
    const wake = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent, send });
    await expect(wake("synthetic answer body")).resolves.toBe("unavailable");
    expect(checkCurrent).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("aborts a slow eligibility check and rejects its late result", async () => {
    const send = vi.fn();
    let signal;
    let release;
    const wake = createGate1QualifiedAnswerWake({
      enabled: true, send,
      checkCurrent: (_answer, pendingSignal) => {
        signal = pendingSignal;
        return new Promise((resolve) => { release = resolve; });
      },
    });
    await expect(wake(answerId)).resolves.toBe("unavailable");
    expect(signal.aborted).toBe(true);
    release(true);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
  });

  it("bounds a delivery attempt even when the transport never settles", async () => {
    const send = vi.fn(() => new Promise(() => {}));
    const wake = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent: async () => true, send });
    await expect(wake(answerId)).resolves.toBe("unavailable");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].aborted).toBe(true);
  });

  it("honors an earlier caller deadline during the downstream authority check", async () => {
    const deadline = new AbortController();
    const send = vi.fn();
    const checkCurrent = vi.fn(async (_answer, signal) => {
      deadline.abort();
      expect(signal.aborted).toBe(true);
      return true;
    });
    const wake = createGate1QualifiedAnswerWake({ enabled: true, checkCurrent, send });
    await expect(wake(answerId, deadline.signal)).resolves.toBe("ineligible");
    expect(checkCurrent).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not restart processing after a committed transcript when delivery fails", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const db = database(claimed, "published");
      const wakeQualifiedAnswer = createGate1QualifiedAnswerWake({
        enabled: true, checkCurrent: async () => true,
        send: async () => { throw new Error("synthetic test credential marker"); },
      });
      await expect(runGate1AnswerJob(createGate1DatabasePorts(db, {
        answerId, createTranscriber: vi.fn(), ...redactor, wakeQualifiedAnswer,
      }))).resolves.toBe("published");
      expect(db.rpc.mock.calls.some(([name]) => name === "retry_gate1_answer_job")).toBe(false);
      expect(log).toHaveBeenCalledExactlyOnceWith("Gate 1 qualified answer wake unavailable.");
    } finally {
      log.mockRestore();
    }
  });
});
