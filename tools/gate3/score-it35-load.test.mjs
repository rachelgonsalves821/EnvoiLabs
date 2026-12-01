import assert from "node:assert/strict";
import { test } from "node:test";
import { parseQueueReceipt, scoreIt35Load } from "./score-it35-load.mjs";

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
