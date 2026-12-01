import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const marker = "ENVOI_IT35 ";
const exact = (value, fields) => value && typeof value === "object"
  && !Array.isArray(value)
  && Object.keys(value).sort().join() === [...fields].sort().join();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const uploadFields = ["slot", "sourceSha", "buildId", "reservationStatus",
  "putStatus", "confirmStatus", "putDurationMs", "finishedEpochMs", "outcome"];
const queueFields = ["observedEpochMs", "pendingCount", "oldestPendingAgeMs",
  "terminalCount"];

/** Accept the restricted sampler's JSONL or a preassembled JSON array. */
export function parseQueueReceipt(content) {
  const body = content.trim();
  if (!body) throw new Error("Missing IT-3.5 queue samples");
  if (body.startsWith("[")) {
    const rows = JSON.parse(body);
    if (!Array.isArray(rows)) throw new Error("Invalid IT-3.5 queue samples");
    return rows;
  }
  return body.split(/\r?\n/).map((line) => JSON.parse(line));
}

/** Numeric rehearsal scorer; external fixture provenance is still required. */
export function scoreIt35Load(uploadRows, queueRows) {
  if (!Array.isArray(uploadRows) || !Array.isArray(queueRows))
    throw new Error("IT-3.5 receipts must be arrays");
  const slots = new Set(); const measured = [];
  let confirmed = 0; let firstFinish = Infinity; let lastFinish = -Infinity;
  let sourceSha; let buildId;
  for (const row of uploadRows) {
    if (!exact(row, uploadFields) || !Number.isSafeInteger(row.slot)
      || row.slot < 1 || row.slot > 200 || slots.has(row.slot)
      || !/^[0-9a-f]{40}$/i.test(row.sourceSha) || !row.buildId?.trim()
      || ![row.reservationStatus, row.putStatus, row.confirmStatus].every((status) =>
        Number.isSafeInteger(status) && status >= 0 && status < 600)
      || (row.putDurationMs !== null && (!finite(row.putDurationMs)
        || row.putDurationMs < 0))
      || !finite(row.finishedEpochMs)
      || !["confirmed", "reserve_failed", "invalid_reservation", "put_failed",
        "confirm_failed", "transport_error"].includes(row.outcome))
      throw new Error("Invalid IT-3.5 upload receipt");
    if (sourceSha !== undefined && (sourceSha !== row.sourceSha || buildId !== row.buildId))
      throw new Error("Mixed IT-3.5 build receipts");
    sourceSha = row.sourceSha; buildId = row.buildId; slots.add(row.slot);
    firstFinish = Math.min(firstFinish, row.finishedEpochMs);
    lastFinish = Math.max(lastFinish, row.finishedEpochMs);
    if (row.putStatus === 200 && row.putDurationMs !== null)
      measured.push(row.putDurationMs);
    if (row.outcome === "confirmed" && row.reservationStatus === 200
      && row.putStatus === 200 && row.confirmStatus === 200
      && row.putDurationMs !== null) confirmed++;
  }
  measured.sort((a, b) => a - b);
  const p95UploadMs = measured.length
    ? measured[Math.ceil(measured.length * 0.95) - 1] : null;
  let queueValid = queueRows.length >= 2;
  let maxOldestPendingAgeMs = 0;
  let prior = null;
  for (const row of queueRows) {
    if (!exact(row, queueFields) || !finite(row.observedEpochMs)
      || !Number.isSafeInteger(row.pendingCount) || row.pendingCount < 0
      || !finite(row.oldestPendingAgeMs) || row.oldestPendingAgeMs < 0
      || !Number.isSafeInteger(row.terminalCount) || row.terminalCount < 0
      || row.terminalCount > 200) throw new Error("Invalid IT-3.5 queue receipt");
    if (prior && (row.observedEpochMs <= prior.observedEpochMs
      || row.observedEpochMs - prior.observedEpochMs > 5000
      || row.terminalCount < prior.terminalCount)) queueValid = false;
    if (row.pendingCount === 0 && row.oldestPendingAgeMs !== 0) queueValid = false;
    prior = row;
    maxOldestPendingAgeMs = Math.max(maxOldestPendingAgeMs,
      row.oldestPendingAgeMs);
  }
  if (!uploadRows.length || queueRows[0]?.observedEpochMs > firstFinish
    || prior?.observedEpochMs < lastFinish + 60_000
    || prior?.pendingCount !== 0 || prior?.terminalCount !== 200)
    queueValid = false;
  const failures = 200 - confirmed;
  const numericThresholdPass = slots.size === 200 && confirmed === 200
    && measured.length === 200 && p95UploadMs !== null && p95UploadMs < 2000
    && queueValid && maxOldestPendingAgeMs <= 60_000;
  return { sourceSha: sourceSha ?? null, buildId: buildId ?? null,
    requiredRespondents: 200, observedAttempts: uploadRows.length,
    confirmed, failures, measuredUploads: measured.length, p95UploadMs,
    queueSamples: queueRows.length, maxOldestPendingAgeMs,
    queueReceiptComplete: queueValid, numericThresholdPass,
    gateQualified: false, evidence: "fictional-load-receipts-unverified" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [uploadsFile, queueFile] = process.argv.slice(2);
  if (!uploadsFile || !queueFile) {
    console.error("Usage: node score-it35-load.mjs uploads.log queue.json");
    process.exitCode = 2;
  } else {
    try {
      const [log, queue] = await Promise.all([readFile(uploadsFile, "utf8"),
        readFile(queueFile, "utf8")]);
      const rows = log.split(/\r?\n/).filter((line) => line.includes(marker))
        .map((line) => JSON.parse(line.slice(line.indexOf(marker) + marker.length)));
      const result = scoreIt35Load(rows, parseQueueReceipt(queue));
      console.log(JSON.stringify(result, null, 2));
      if (!result.numericThresholdPass) process.exitCode = 1;
    } catch {
      // Never print fixture paths, credentials, URLs, answers or raw queue rows.
      console.error("IT-3.5 receipts unavailable or invalid");
      process.exitCode = 2;
    }
  }
}
