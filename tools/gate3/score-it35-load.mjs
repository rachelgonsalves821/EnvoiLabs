import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validateIt35Respondents } from "./it35-validate-fixture.mjs";

const marker = "ENVOI_IT35 ";
const exact = (value, fields) => value && typeof value === "object"
  && !Array.isArray(value)
  && Object.keys(value).sort().join() === [...fields].sort().join();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const uploadFields = ["slot", "sourceSha", "buildId", "reservationStatus",
  "putStatus", "confirmStatus", "putDurationMs", "finishedEpochMs", "outcome"];
const queueFields = ["observedEpochMs", "pendingCount", "oldestPendingAgeMs",
  "terminalCount"];
const sidecarFields = ["manifestSha256", "queueSha256", "uploadLogSha256",
  "buildReceiptSha256", "projectId", "sourceSha", "lockSha256", "buildId",
  "firstSampleEpochMs", "finalSampleEpochMs", "terminalPublishedCount",
  "terminalPrivateCount", "terminalOtherCount", "maxTerminalQueueAgeMs"];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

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

/** Verify Gate 2's restricted final sidecar against the exact files being scored.
 * This is a provenance check, not an authenticated or physical load receipt. */
export function verifyIt35Sidecar(sidecar, rawFiles, score, queueRows) {
  try {
    if (!exact(sidecar, sidecarFields)
      || !/^gate5-scope-[a-f0-9]{8}$/.test(sidecar.projectId)
      || ![sidecar.manifestSha256, sidecar.queueSha256,
        sidecar.uploadLogSha256, sidecar.buildReceiptSha256,
        sidecar.lockSha256].every((value) => /^[a-f0-9]{64}$/.test(value))
      || sidecar.sourceSha !== score.sourceSha
      || sidecar.buildId !== score.buildId
      || ![sidecar.firstSampleEpochMs, sidecar.finalSampleEpochMs,
        sidecar.maxTerminalQueueAgeMs].every(finite)
      || ![sidecar.terminalPublishedCount, sidecar.terminalPrivateCount,
        sidecar.terminalOtherCount].every((value) => Number.isSafeInteger(value)
          && value >= 0 && value <= 200)
      || !queueRows.length || !rawFiles) return null;
    const manifest = JSON.parse(rawFiles.manifest.toString("utf8"));
    validateIt35Respondents(manifest);
    const build = JSON.parse(rawFiles.buildReceipt.toString("utf8"));
    if (sidecar.manifestSha256 !== sha256(rawFiles.manifest)
      || sidecar.queueSha256 !== sha256(rawFiles.queue)
      || sidecar.uploadLogSha256 !== sha256(rawFiles.uploadLog)
      || sidecar.buildReceiptSha256 !== sha256(rawFiles.buildReceipt)
      || build.sourceCommit !== sidecar.sourceSha
      || build.buildId !== sidecar.buildId
      || build.lockHash?.toLowerCase() !== sidecar.lockSha256
      || sidecar.firstSampleEpochMs > queueRows[0].observedEpochMs
      || sidecar.finalSampleEpochMs !== queueRows.at(-1).observedEpochMs
      || sidecar.maxTerminalQueueAgeMs < 0
      || sidecar.terminalPublishedCount + sidecar.terminalPrivateCount
        + sidecar.terminalOtherCount !== queueRows.at(-1).terminalCount)
      return null;
    return { sidecarConsistent: true,
      terminalPublishedCount: sidecar.terminalPublishedCount,
      terminalPrivateCount: sidecar.terminalPrivateCount,
      terminalOtherCount: sidecar.terminalOtherCount,
      maxTerminalQueueAgeMs: sidecar.maxTerminalQueueAgeMs,
      publishedProcessingComplete: sidecar.terminalPublishedCount === 200
        && sidecar.terminalPrivateCount === 0
        && sidecar.terminalOtherCount === 0,
      completedQueueWithinMinute: sidecar.maxTerminalQueueAgeMs <= 60_000 };
  } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [uploadsFile, queueFile, manifestFile, sidecarFile,
    buildReceiptFile] = process.argv.slice(2);
  if (!uploadsFile || !queueFile) {
    console.error("Usage: node score-it35-load.mjs uploads.log queue.jsonl [manifest.json final.json build-receipt.json]");
    process.exitCode = 2;
  } else {
    try {
      const [log, queue] = await Promise.all([readFile(uploadsFile, "utf8"),
        readFile(queueFile, "utf8")]);
      const rows = log.split(/\r?\n/).filter((line) => line.includes(marker))
        .map((line) => JSON.parse(line.slice(line.indexOf(marker) + marker.length)));
      const queueRows = parseQueueReceipt(queue);
      const result = scoreIt35Load(rows, queueRows);
      let sidecar = null;
      if (manifestFile && sidecarFile && buildReceiptFile) {
        const [manifest, queueBytes, uploadLog, buildReceipt,
          sidecarBytes] = await Promise.all([readFile(manifestFile),
          readFile(queueFile), readFile(uploadsFile),
          readFile(buildReceiptFile), readFile(sidecarFile, "utf8")]);
        sidecar = verifyIt35Sidecar(JSON.parse(sidecarBytes),
          { manifest, queue: queueBytes, uploadLog, buildReceipt },
          result, queueRows);
      }
      console.log(JSON.stringify({ ...result,
        sidecarConsistent: sidecar?.sidecarConsistent === true,
        terminalPublishedCount: sidecar?.terminalPublishedCount ?? null,
        terminalPrivateCount: sidecar?.terminalPrivateCount ?? null,
        terminalOtherCount: sidecar?.terminalOtherCount ?? null,
        completedQueueWithinMinute: sidecar?.completedQueueWithinMinute ?? false,
        publishedProcessingComplete: sidecar?.publishedProcessingComplete ?? false,
        runReceiptReady: result.numericThresholdPass
          && sidecar?.sidecarConsistent === true
          && sidecar.completedQueueWithinMinute
          && sidecar.publishedProcessingComplete }, null, 2));
      if (!result.numericThresholdPass || !sidecar?.sidecarConsistent
        || !sidecar.completedQueueWithinMinute
        || !sidecar.publishedProcessingComplete) process.exitCode = 1;
    } catch {
      // Never print fixture paths, credentials, URLs, answers or raw queue rows.
      console.error("IT-3.5 receipts unavailable or invalid");
      process.exitCode = 2;
    }
  }
}
