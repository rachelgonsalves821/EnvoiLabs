import { describe, expect, it, vi } from "vitest";
import { exportCurrentReport, readReportDisplay } from "../src/report-reader.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const quote = { studyId, transcriptId: id(3), sourceVersion: id(4), startChar: 0,
  endChar: 7, exactText: "ordered", confidence: 0.9 };
const current = { reportId: id(2), studyId, summary: { version: 2, executiveAnswer: "One order",
  themes: [{ claim: "A diner ordered soup", count: 1, total: 1, confidence: "medium",
    supportingQuotes: [quote], contradictingQuotes: [] }],
  hypotheses: [] } };

describe("qualified report view and export boundary", () => {
  it("shows a current public report and re-reads on export", async () => {
    const port = { readCurrent: vi.fn().mockResolvedValue(current) };
    expect(await readReportDisplay(port, studyId)).toEqual({ kind: "ready", report: current,
      exportAvailable: true });
    expect(JSON.parse((await exportCurrentReport(port, studyId))!)).toEqual(current);
    expect(port.readCurrent).toHaveBeenCalledTimes(2);
  });

  it("clears stale content after withdrawal, deletion, re-redaction or access loss", async () => {
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(null) };
    expect((await readReportDisplay(port, studyId)).kind).toBe("ready");
    expect(await exportCurrentReport(port, studyId)).toBeNull();
    expect(await readReportDisplay(port, studyId)).toEqual({ kind: "withheld",
      exportAvailable: false });
    port.readCurrent.mockRejectedValue(new Error("access revoked"));
    expect(await readReportDisplay(port, studyId)).toMatchObject({ kind: "withheld" });
    expect(await exportCurrentReport(port, studyId)).toBeNull();
  });

  it("does not let a mutable port change previously validated claims or evidence", async () => {
    const mutable = structuredClone(current);
    const port = { readCurrent: vi.fn().mockResolvedValue(mutable) };
    const display = await readReportDisplay(port, studyId);
    expect(display.kind).toBe("ready");
    if (display.kind !== "ready") return;
    mutable.summary.executiveAnswer = "Unqualified replacement";
    mutable.summary.themes[0]!.supportingQuotes[0]!.exactText = "Unqualified quote";
    Object.assign(mutable.summary, { privateRationale: "private reviewer note" });
    expect(display.report.summary.executiveAnswer).toBe("One order");
    expect(display.report.summary.themes[0]!.supportingQuotes[0]!.exactText).toBe("ordered");
    expect(JSON.stringify(display.report)).not.toContain("private reviewer note");
    expect(await exportCurrentReport(port, studyId)).toBeNull();
  });

  it("rejects cross-study, unversioned or private researcher output", async () => {
    const bad = [
      { ...current, studyId: id(999) },
      { ...current, summary: { ...current.summary, version: 1 } },
      { ...current, summary: { ...current.summary, followUpBrief: { raw: "private" } } },
      { ...current, summary: { ...current.summary,
        hypotheses: [{ hypothesis: "Fees matter", result: "supported" }] } },
      { ...current, summary: { ...current.summary, themes: [{ ...current.summary.themes[0],
        supportingQuotes: [{ ...quote, rationale: "private" }] }] } },
      { ...current, summary: { ...current.summary, themes: [{ ...current.summary.themes[0],
        supportingQuotes: [{ ...quote, studyId: id(999) }] }] } },
    ];
    for (const value of bad) {
      const port = { readCurrent: vi.fn().mockResolvedValue(value) };
      expect(await readReportDisplay(port, studyId)).toMatchObject({ kind: "withheld" });
      expect(await exportCurrentReport(port, studyId)).toBeNull();
    }
  });

  it("withholds a public quote whose Unicode span length does not match its exact text", async () => {
    const bad = { ...current, summary: { ...current.summary,
      themes: [{ ...current.summary.themes[0]!, supportingQuotes: [
        { ...quote, exactText: "ordered 🍲" },
      ] }] } };
    expect(await readReportDisplay({ readCurrent: async () => bad }, studyId))
      .toEqual({ kind: "withheld", exportAvailable: false });
    const unicode = { ...bad, summary: { ...bad.summary, themes: [
      { ...bad.summary.themes[0]!, supportingQuotes: [
        { ...quote, endChar: 9, exactText: "ordered 🍲" },
      ] },
    ] } };
    expect((await readReportDisplay({ readCurrent: async () => unicode }, studyId)).kind)
      .toBe("ready");
  });

  it("withholds a public confidence label below the declared respondent-share floor", async () => {
    for (const [count, total, confidence, accepted] of [
      [5, 10, "high", false], [6, 10, "high", true],
      [2, 10, "medium", false], [3, 10, "medium", true],
      [1, 10, "low", true],
    ] as const) {
      const candidate = { ...current, summary: { ...current.summary, themes: [
        { ...current.summary.themes[0]!, count, total, confidence },
      ] } };
      expect((await readReportDisplay({ readCurrent: async () => candidate }, studyId)).kind)
        .toBe(accepted ? "ready" : "withheld");
    }
  });

  it("withholds conflicting theme denominators before panel or export", async () => {
    const conflicting = { ...current, summary: { ...current.summary, themes: [
      { ...current.summary.themes[0]!, total: 10, confidence: "low" },
      { ...current.summary.themes[0]!, claim: "Another fictional finding",
        total: 11, confidence: "low" },
    ] } };
    expect((await readReportDisplay({ readCurrent: async () => conflicting }, studyId)).kind)
      .toBe("withheld");
    expect(await exportCurrentReport({ readCurrent: async () => conflicting }, studyId))
      .toBeNull();
    const consistent = { ...conflicting, summary: { ...conflicting.summary, themes: [
      conflicting.summary.themes[0]!, { ...conflicting.summary.themes[1]!, total: 10 },
    ] } };
    expect((await readReportDisplay({ readCurrent: async () => consistent }, studyId)).kind)
      .toBe("ready");
  });

  it("withholds a universal claim backed by seven of ten or contradicted evidence", async () => {
    const seven = { ...current, summary: { ...current.summary, themes: [{
      ...current.summary.themes[0]!, claim: "Every respondent ordered soup",
      count: 7, total: 10, confidence: "high",
    }] } };
    expect((await readReportDisplay({ readCurrent: async () => seven }, studyId)).kind)
      .toBe("withheld");
    expect(await exportCurrentReport({ readCurrent: async () => seven }, studyId))
      .toBeNull();
    const contradicted = { ...seven, summary: { ...seven.summary, themes: [{
      ...seven.summary.themes[0]!, count: 10, contradictingQuotes: [
        { ...quote, transcriptId: id(5) },
      ],
    }] } };
    expect((await readReportDisplay({ readCurrent: async () => contradicted }, studyId)).kind)
      .toBe("withheld");
    const supported = { ...seven, summary: { ...seven.summary, themes: [{
      ...seven.summary.themes[0]!, count: 10,
    }] } };
    expect((await readReportDisplay({ readCurrent: async () => supported }, studyId)).kind)
      .toBe("ready");
    const limited = { ...seven, summary: { ...seven.summary, themes: [{
      ...seven.summary.themes[0]!, claim: "Some respondents ordered soup",
    }] } };
    expect((await readReportDisplay({ readCurrent: async () => limited }, studyId)).kind)
      .toBe("ready");
  });

  it("withholds numeric percentages in public findings below thirty completes", async () => {
    for (const changed of [
      { executiveAnswer: "70% preferred soup", claim: "A diner ordered soup" },
      { executiveAnswer: "One order", claim: "70 percent preferred soup" },
      { executiveAnswer: "One order", claim: "70 per cent preferred soup" },
      { executiveAnswer: "One order", claim: "70 pct. preferred soup" },
      { executiveAnswer: "70pct preferred soup", claim: "A diner ordered soup" },
    ]) {
      const candidate = { ...current, summary: { ...current.summary,
        executiveAnswer: changed.executiveAnswer, themes: [
          { ...current.summary.themes[0]!, claim: changed.claim, total: 10,
            confidence: "low" },
        ] } };
      const port = { readCurrent: vi.fn().mockResolvedValue(candidate) };
      expect(await readReportDisplay(port, studyId)).toMatchObject({ kind: "withheld" });
      expect(await exportCurrentReport(port, studyId)).toBeNull();
    }
    const unknownPopulation = { ...current, summary: { ...current.summary,
      executiveAnswer: "70% preferred soup", themes: [] } };
    expect((await readReportDisplay({ readCurrent: async () => unknownPopulation }, studyId)).kind)
      .toBe("withheld");
    const mixedPopulation = { ...current, summary: { ...current.summary,
      executiveAnswer: "70% preferred soup", themes: [
        { ...current.summary.themes[0]!, count: 18, total: 30, confidence: "high" },
        { ...current.summary.themes[0]!, count: 1, total: 10, confidence: "low" },
      ] } };
    expect((await readReportDisplay({ readCurrent: async () => mixedPopulation }, studyId)).kind)
      .toBe("withheld");
    const quoted = { ...current, summary: { ...current.summary,
      executiveAnswer: "A $2 fee was discussed by 1 of 10 respondents",
      themes: [{ ...current.summary.themes[0]!, claim: "1 of 10 mentioned the $2 fee",
        total: 10, confidence: "low", supportingQuotes: [
          { ...quote, endChar: 12, exactText: "I said 70% 🍲" },
        ] }] } };
    expect((await readReportDisplay({ readCurrent: async () => quoted }, studyId)).kind)
      .toBe("ready");
    expect(await exportCurrentReport({ readCurrent: async () => quoted }, studyId))
      .toContain("I said 70% 🍲");
    const larger = { ...current, summary: { ...current.summary,
      executiveAnswer: "70% preferred soup", themes: [
        { ...current.summary.themes[0]!, claim: "70 percent preferred soup",
          count: 18, total: 30, confidence: "high" },
      ] } };
    expect((await readReportDisplay({ readCurrent: async () => larger }, studyId)).kind)
      .toBe("ready");
  });

  it("withholds a quote repeated or assigned to both evidence sides", async () => {
    for (const changed of [
      { supportingQuotes: [quote, quote], contradictingQuotes: [] },
      { supportingQuotes: [quote], contradictingQuotes: [quote] },
    ]) {
      const malformed = { ...current, summary: { ...current.summary,
        themes: [{ ...current.summary.themes[0]!, ...changed }] } };
      const port = { readCurrent: vi.fn().mockResolvedValue(malformed) };
      expect(await readReportDisplay(port, studyId)).toEqual({ kind: "withheld",
        exportAvailable: false });
      expect(await exportCurrentReport(port, studyId)).toBeNull();
    }
  });
});
