import http from "k6/http";
import { SharedArray } from "k6/data";

// Deliberately inert until a disposable local stack and 200 distinct,
// preauthorized fictional respondent sessions are supplied by the owner.
const origin = __ENV.ENVOI_IT35_ORIGIN;
const storageOrigin = __ENV.ENVOI_IT35_STORAGE_ORIGIN;
const sourceSha = __ENV.ENVOI_IT35_SOURCE_SHA;
const buildId = __ENV.ENVOI_IT35_BUILD_ID;
if (__ENV.ENVOI_IT35_LOCAL !== "1" || origin !== "http://127.0.0.1:3100"
  || storageOrigin !== "http://127.0.0.1:54321"
  || !/^[0-9a-f]{40}$/i.test(sourceSha ?? "") || !buildId?.trim()
  || !__ENV.ENVOI_IT35_RESPONDENTS) {
  throw new Error("IT-3.5 requires a pinned disposable loopback fixture.");
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const respondents = new SharedArray("fictional IT-3.5 respondents", () => {
  const rows = JSON.parse(open(__ENV.ENVOI_IT35_RESPONDENTS));
  if (!Array.isArray(rows) || rows.length !== 200
    || rows.some((row) => !row || Object.keys(row).sort().join() !==
      "answerId,cookie,guideQuestionId,respondentId,sessionId"
      || ![row.answerId, row.guideQuestionId, row.respondentId,
        row.sessionId].every((value) =>
        typeof value === "string" && uuid.test(value))
      || typeof row.cookie !== "string" || !row.cookie.trim())
    throw new Error("Exactly 200 distinct authorized fictional sessions are required.");
  for (const field of ["answerId", "respondentId", "sessionId"]) {
    if (new Set(rows.map((row) => row[field].toLowerCase())).size !== 200)
      throw new Error("IT-3.5 fixture contains a reused identity.");
  }
  return rows;
});
const audio = open("../../packages/testing/fixtures/audio/01-delivery.webm", "b");

export const options = {
  scenarios: { fictional_uploads: { executor: "per-vu-iterations", vus: 200,
    iterations: 1, maxDuration: "5m", gracefulStop: "0s" } },
  noConnectionReuse: false,
};

function post(path, cookie, body) {
  return http.post(`${origin}${path}`, JSON.stringify(body), {
    headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    redirects: 0, timeout: "30s", tags: { name: path },
  });
}

export default function () {
  const slot = __VU;
  const row = respondents[slot - 1];
  let reservationStatus = 0; let putStatus = 0; let confirmStatus = 0;
  let putDurationMs = null; let outcome = "reserve_failed";
  try {
    const reserved = post("/api/respondent/answers/upload", row.cookie, {
      sessionId: row.sessionId, guideQuestionId: row.guideQuestionId,
      bytes: audio.byteLength, mime: "audio/webm",
    });
    reservationStatus = reserved.status;
    if (reserved.status !== 200) return;
    const lease = reserved.json();
    const uploadUrl = lease?.uploadUrl;
    if (!uuid.test(lease?.audioObjectId ?? "") || typeof uploadUrl !== "string"
      || !uploadUrl.startsWith(`${storageOrigin}/`)) {
      outcome = "invalid_reservation";
      return;
    }
    outcome = "put_failed";
    const uploaded = http.put(uploadUrl, audio, { redirects: 0, timeout: "30s",
      headers: { "Content-Type": "audio/webm" }, tags: { name: "signed_audio_put" } });
    putStatus = uploaded.status;
    putDurationMs = uploaded.timings.duration;
    if (uploaded.status !== 200) return;
    outcome = "confirm_failed";
    const confirmed = post("/api/respondent/answers/record", row.cookie, {
      sessionId: row.sessionId, guideQuestionId: row.guideQuestionId,
      answerId: row.answerId, audioObjectId: lease.audioObjectId,
      durationMs: 1000, kind: "voice",
    });
    confirmStatus = confirmed.status;
    if (confirmed.status === 200 && confirmed.json()?.answer?.id === row.answerId)
      outcome = "confirmed";
  } catch { outcome = "transport_error"; }
  finally {
    // No cookie, URL, answer text, respondent identity, or provider payload in logs.
    console.log("ENVOI_IT35 " + JSON.stringify({ slot, sourceSha, buildId,
      reservationStatus, putStatus, confirmStatus, putDurationMs,
      finishedEpochMs: Date.now(), outcome }));
  }
}
