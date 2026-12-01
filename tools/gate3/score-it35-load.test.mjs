import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { parseQueueReceipt, scoreIt35Load,
  verifyIt35Sidecar } from "./score-it35-load.mjs";

const sourceSha = "a".repeat(40);
const buildId = "fictional-local-build";
const uploads = () => Array.from({ length: 200 }, (_, index) => ({
  slot: index + 1, sourceSha, buildId, reservationStatus: 200,
  putStatus: 200, confirmStatus: 200, putDurationMs: 1999,
  finishedEpochMs: 10_000 + index, outcome: "confirmed",
}));
const queue = () => Array.from({ length: 16 }, (_, index) => ({
  observedEpochMs: index * 5000, pendingCount: index === 15 ? 0 : 200,
  oldestPendingAgeMs: index === 15 ? 0 : Math.min(index * 3000, 45_000),
  terminalCount: index === 15 ? 200 : 0,
}));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const uuid = (index) => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
function finalReceipt() {
  const uploadRows = uploads(); const queueRows = queue();
  const manifest = Array.from({ length: 200 }, (_, index) => ({
    answerId: uuid(index + 1), cookie: `fictional-cookie-${index}`,
    guideQuestionId: uuid(1000), respondentId: uuid(index + 201),
    sessionId: uuid(index + 401),
  }));
  const lockSha256 = "b".repeat(64);
  const rawFiles = {
    manifest: Buffer.from(JSON.stringify(manifest)),
    queue: Buffer.from(queueRows.map((row) => JSON.stringify(row)).join("\n") + "\n"),
    uploadLog: Buffer.from(uploadRows.map((row) => `${marker}${JSON.stringify(row)}`).join("\n") + "\n"),
    buildReceipt: Buffer.from(JSON.stringify({ sourceCommit: sourceSha,
      buildId, lockHash: lockSha256 })),
  };
  const sidecar = { manifestSha256: hash(rawFiles.manifest),
    queueSha256: hash(rawFiles.queue), uploadLogSha256: hash(rawFiles.uploadLog),
    buildReceiptSha256: hash(rawFiles.buildReceipt),
    projectId: "gate5-scope-1234abcd", sourceSha, lockSha256, buildId,
    firstSampleEpochMs: 0, finalSampleEpochMs: queueRows.at(-1).observedEpochMs,
    terminalPublishedCount: 200, terminalPrivateCount: 0,
    terminalOtherCount: 0, maxTerminalQueueAgeMs: 59_999 };
  return { rawFiles, sidecar, score: scoreIt35Load(uploadRows, queueRows), queueRows };
}
const marker = "ENVOI_IT35 ";

test("scores exactly 200 confirmed fictional uploads and a drained sampled queue", () => {
  assert.deepEqual(scoreIt35Load(uploads(), queue()), {
    sourceSha, buildId, requiredRespondents: 200, observedAttempts: 200,
    confirmed: 200, failures: 0, measuredUploads: 200, p95UploadMs: 1999,
    queueSamples: 16, maxOldestPendingAgeMs: 42_000,
    queueReceiptComplete: true, numericThresholdPass: true,
    gateQualified: false, evidence: "fictional-load-receipts-unverified",
  });
});

test("counts missing, failed and slow attempts in the 200-person denominator", () => {
  const missing = scoreIt35Load(uploads().slice(1), queue());
  assert.equal(missing.failures, 1);
  assert.equal(missing.numericThresholdPass, false);
  const failed = uploads();
  failed[0] = { ...failed[0], putStatus: 503, confirmStatus: 0,
    putDurationMs: null, outcome: "put_failed" };
  assert.deepEqual({ failures: scoreIt35Load(failed, queue()).failures,
    measured: scoreIt35Load(failed, queue()).measuredUploads },
  { failures: 1, measured: 199 });
  const slow = uploads();
  for (let index = 0; index < 11; index++) slow[index].putDurationMs = 2100;
  assert.equal(scoreIt35Load(slow, queue()).p95UploadMs, 2100);
  assert.equal(scoreIt35Load(slow, queue()).numericThresholdPass, false);
});

test("requires continuous queue receipts through one minute after the final upload", () => {
  assert.equal(scoreIt35Load(uploads(), queue().slice(0, -1)).numericThresholdPass, false);
  const gap = queue().filter((row) => row.observedEpochMs !== 25_000);
  assert.equal(scoreIt35Load(uploads(), gap).numericThresholdPass, false);
  const backlog = queue();
  backlog[14] = { ...backlog[14], oldestPendingAgeMs: 61_000 };
  assert.equal(scoreIt35Load(uploads(), backlog).numericThresholdPass, false);
  const duplicate = uploads();
  duplicate[1] = { ...duplicate[1], slot: 1 };
  assert.throws(() => scoreIt35Load(duplicate, queue()), /Invalid IT-3.5/);
});

test("reads the restricted sampler's JSONL without dropping failed or late samples", () => {
  const rows = queue();
  const lineReceipt = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  assert.deepEqual(parseQueueReceipt(lineReceipt), rows);
  assert.deepEqual(parseQueueReceipt(JSON.stringify(rows)), rows);
  assert.equal(scoreIt35Load(uploads(), parseQueueReceipt(lineReceipt))
    .numericThresholdPass, true);
  assert.equal(scoreIt35Load(uploads(), parseQueueReceipt(
    rows.slice(0, -1).map((row) => JSON.stringify(row)).join("\n")))
    .numericThresholdPass, false);
  assert.throws(() => parseQueueReceipt(`${lineReceipt}{broken}`));
});

test("binds the exact 200-row manifest, upload, queue and built source bytes", () => {
  const { rawFiles, sidecar, score, queueRows } = finalReceipt();
  assert.deepEqual(verifyIt35Sidecar(sidecar, rawFiles, score, queueRows), {
    sidecarConsistent: true, terminalPublishedCount: 200,
    terminalPrivateCount: 0, terminalOtherCount: 0,
    maxTerminalQueueAgeMs: 59_999, publishedProcessingComplete: true,
    completedQueueWithinMinute: true,
  });
  assert.equal(verifyIt35Sidecar(sidecar,
    { ...rawFiles, manifest: Buffer.concat([rawFiles.manifest, Buffer.from(" ")]) },
    score, queueRows), null);
  assert.equal(verifyIt35Sidecar({ ...sidecar, sourceSha: "c".repeat(40) },
    rawFiles, score, queueRows), null);
  assert.equal(verifyIt35Sidecar({ ...sidecar, terminalPublishedCount: 199 },
    rawFiles, score, queueRows), null);
});

test("separates private terminal work and between-sample queue delay from published completion", () => {
  const { rawFiles, sidecar, score, queueRows } = finalReceipt();
  const privateReceipt = verifyIt35Sidecar({ ...sidecar,
    terminalPublishedCount: 199, terminalPrivateCount: 1 },
  rawFiles, score, queueRows);
  assert.equal(privateReceipt?.publishedProcessingComplete, false);
  assert.equal(privateReceipt?.terminalPrivateCount, 1);
  const slowCompleted = verifyIt35Sidecar({ ...sidecar,
    maxTerminalQueueAgeMs: 60_001 }, rawFiles, score, queueRows);
  assert.equal(score.numericThresholdPass, true);
  assert.equal(slowCompleted?.completedQueueWithinMinute, false);
});
