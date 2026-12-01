import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import type { localService } from "./disposable-auth";
import { containsJoinedReportPrivateSentinel } from "./gate5-private-sentinels";


// Gate 2 owns the fictional respondent/quality helper that will produce this
// receipt. Gate 5 consumes it only after all rows belong to the UI-created ID.
export type JoinedReviewedReceipt = {
  studyId: string;
  quoteId: string;
  approvedSessionIds: string[];
  removedSessionId: string;
  firstOfferId: string;
  firstRespondentId: string;
  firstAnswerId: string;
};

export async function assertJoinedReviewedReport({ page, db, studyId, quoteId, receipt }:
  { page: Page; db: ReturnType<typeof localService>; studyId: string;
    quoteId: string; receipt: JoinedReviewedReceipt }) {
  expect(receipt.studyId).toBe(studyId);
  expect(receipt.quoteId).toBe(quoteId);
  expect(receipt.approvedSessionIds).toHaveLength(10);
  expect(new Set(receipt.approvedSessionIds).size).toBe(10);
  const sessions = await db.from("sessions").select("id,invite_id,state")
    .eq("study_id", studyId).in("state", ["approved", "removed"]);
  expect(sessions.error).toBeNull();
  const approved = sessions.data?.filter(({ state }) => state === "approved") ?? [];
  const removed = sessions.data?.filter(({ state }) => state === "removed") ?? [];
  expect(approved).toHaveLength(10);
  expect(removed.map(({ id }) => id)).toEqual([receipt.removedSessionId]);
  expect(new Set(approved.map(({ id }) => id)))
    .toEqual(new Set(receipt.approvedSessionIds));
  const invites = await db.from("invites").select("id,respondent_id")
    .in("id", approved.map(({ invite_id }) => invite_id));
  expect(invites.error).toBeNull();
  expect(invites.data).toHaveLength(10);
  expect(new Set(invites.data?.map(({ respondent_id }) => respondent_id)).size).toBe(10);
  expect(invites.data?.some(({ id, respondent_id }) =>
    id === receipt.firstOfferId && respondent_id === receipt.firstRespondentId)).toBe(true);
  const decisions = await db.from("quality_scores").select("session_id,decision")
    .in("session_id", receipt.approvedSessionIds);
  expect(decisions.error).toBeNull();
  expect(decisions.data).toHaveLength(10);
  expect(new Set(decisions.data?.map(({ session_id }) => session_id)).size).toBe(10);
  expect(decisions.data?.every(({ decision }) => decision === "approve")).toBe(true);
  const firstAnswer = await db.from("answers").select("session_id")
    .eq("id", receipt.firstAnswerId).single();
  expect(firstAnswer.error).toBeNull();
  expect(receipt.approvedSessionIds).toContain(firstAnswer.data?.session_id);
  expect(approved.some(({ id, invite_id }) =>
    id === firstAnswer.data?.session_id && invite_id === receipt.firstOfferId)).toBe(true);
  const quote = await db.from("gate2_quote_snapshots").select("id,total_cents")
    .eq("study_id", studyId);
  expect(quote.error).toBeNull();
  expect(quote.data).toEqual([{ id: quoteId, total_cents: 10_000 }]);

  const path = `/api/researcher/studies/${studyId}/report`;
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  const report = await response.json() as { studyId: string; summary: {
    hypotheses: unknown[]; themes: { count: number; total: number;
      confidence: string; supportingQuotes: { studyId: string;
        transcriptId: string; sourceVersion: string; exactText: string;
        startChar: number; endChar: number }[] }[] } };
  expect(report.studyId).toBe(studyId);
  expect(report.summary.hypotheses).toEqual([]);
  expect(report.summary.themes).toHaveLength(1);
  expect(report.summary.themes[0]).toMatchObject({ count: 1, total: 10,
    confidence: "low" });
  const reportQuote = report.summary.themes[0]?.supportingQuotes[0];
  expect(containsJoinedReportPrivateSentinel(JSON.stringify(report))).toBe(false);
  const transcript = await db.from("transcripts")
    .select("id,redacted_text,redacted_source_version")
    .eq("answer_id", receipt.firstAnswerId).single();
  expect(transcript.error).toBeNull();
  expect(reportQuote).toMatchObject({ studyId,
    transcriptId: transcript.data?.id,
    sourceVersion: transcript.data?.redacted_source_version,
    exactText: "meal decision", startChar: 29, endChar: 42 });
  expect(Array.from(transcript.data?.redacted_text ?? "")
    .slice(29, 42).join(""))
    .toBe("meal decision");
  expect(containsJoinedReportPrivateSentinel(transcript.data?.redacted_text ?? ""))
    .toBe(false);
  await page.goto(`/app/studies/${studyId}`);
  await expect(page.getByRole("heading", { name: "Research report" })).toBeVisible();
  await expect(page.getByText("1 of 10 respondents · low confidence")).toBeVisible();
  await expect(page.getByText("meal decision", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download themes and quotes CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("meal decision");
  expect(csv).toContain('"1","10","low"');
  expect(csv).toContain(transcript.data?.id ?? "missing transcript");
  expect(csv).toContain(transcript.data?.redacted_source_version ?? "missing version");
  expect(containsJoinedReportPrivateSentinel(csv)).toBe(false);

  const revoked = await db.from("consents").insert({
    respondent_id: receipt.firstRespondentId, purpose: "researcher_access",
    granted: false, text_version: "fictional-ui-authored-report-revocation",
  });
  expect(revoked.error).toBeNull();
  const denied = await page.request.get(path);
  expect(denied.status()).toBe(404);
  expect(denied.headers()["cache-control"]).toBe("private, no-store");
  let staleDownload = false;
  page.once("download", () => { staleDownload = true; });
  const staleRead = page.waitForResponse((response) =>
    response.url().endsWith(path) && response.request().method() === "GET");
  await page.getByRole("button", { name: "Download themes and quotes CSV" }).click();
  expect((await staleRead).status()).toBe(404);
  await expect(page.getByText("The report is currently unavailable.")).toBeVisible();
  expect(staleDownload).toBe(false);
  await page.reload();
  await expect(page.getByText("meal decision", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download themes and quotes CSV" }))
    .toHaveCount(0);
}
