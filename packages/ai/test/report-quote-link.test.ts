import { expect, it, vi } from "vitest";
import { resolveCurrentReportQuote } from "../src/report-quote-link.js";

const id = (n: number) => `bb470000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const reportId = id(2);
const transcriptId = id(3);
const sourceVersion = id(4);

function fixture(kind: "typed" | "voice") {
  const redactedText = kind === "typed"
    ? "🍲 ordered soup was useful." : "Voice 🥣 delivery was slow.";
  const exactText = kind === "typed" ? "ordered soup" : "delivery was slow";
  const startChar = Array.from(redactedText.slice(0,
    redactedText.indexOf(exactText))).length;
  const quote = { studyId, transcriptId, sourceVersion, startChar,
    endChar: startChar + Array.from(exactText).length, exactText, confidence: 0.8 };
  const report = { reportId, studyId, summary: { version: 2,
    executiveAnswer: "A directional fictional answer.",
    themes: [{ claim: "A reviewed fictional theme", count: 1, total: 10,
      confidence: "low", supportingQuotes: [quote], contradictingQuotes: [] }],
    hypotheses: [] } };
  const source = { reportId, studyId, transcriptId, sourceVersion,
    redactedText, kind, currentQualified: true, researcherAccess: true };
  const request = { reportId, studyId, quote };
  const readCurrentQuote = vi.fn(async (): Promise<unknown | null> =>
    ({ report, source }));
  return { report, source, request, readCurrentQuote };
}

it.each(["typed", "voice"] as const)(
  "resolves a current %s quote by Unicode codepoint span without returning text",
  async (kind) => {
    const current = fixture(kind);
    const target = await resolveCurrentReportQuote(current, current.request);
    expect(target).toEqual({ reportId, studyId, transcriptId, sourceVersion,
      startChar: current.request.quote.startChar,
      endChar: current.request.quote.endChar, kind });
    expect(JSON.stringify(target)).not.toContain(current.source.redactedText);
    expect(current.readCurrentQuote).toHaveBeenCalledWith(current.request);
  });

it.each(["typed", "voice"] as const)(
  "withholds %s links after source rotation, withdrawal, lost qualification or report change",
  async (kind) => {
    const current = fixture(kind);
    for (const stale of [
      { report: current.report, source: { ...current.source, sourceVersion: id(5) } },
      { report: current.report, source: { ...current.source, researcherAccess: false } },
      { report: current.report, source: { ...current.source, currentQualified: false } },
      { report: current.report, source: { ...current.source,
        redactedText: "A newly redacted fictional source." } },
      { report: { ...current.report, reportId: id(6) }, source: current.source },
      { report: { ...current.report, summary: { ...current.report.summary,
        themes: [] } }, source: current.source },
      { report: current.report, source: { ...current.source,
        privateRationale: "Invented private marker" } },
      null,
    ]) {
      current.readCurrentQuote.mockResolvedValueOnce(stale);
      expect(await resolveCurrentReportQuote(current, current.request)).toBeNull();
    }
    expect(current.readCurrentQuote).toHaveBeenCalledTimes(8);
  });

it("rejects a malformed or unlisted quote before exposing a target", async () => {
  const current = fixture("typed");
  expect(await resolveCurrentReportQuote(current,
    { ...current.request, quote: { ...current.request.quote,
      endChar: current.request.quote.endChar + 1 } })).toBeNull();
  expect(await resolveCurrentReportQuote(current,
    { ...current.request, quote: { ...current.request.quote,
      sourceVersion: id(9) } })).toBeNull();
  expect(await resolveCurrentReportQuote(current,
    { ...current.request, reportId: "not-a-uuid" })).toBeNull();
  expect(await resolveCurrentReportQuote(current,
    { ...current.request, quote: { ...current.request.quote,
      privateRationale: "Invented private marker" } })).toBeNull();
  expect(current.readCurrentQuote).toHaveBeenCalledTimes(1);
});
