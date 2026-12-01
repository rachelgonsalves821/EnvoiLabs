import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { requestMountedReportExport, StudyReportPanel, type ReportPanelController } from "../../app/(researcher)/app/studies/[studyId]/study-report-panel";

type PanelState = ReturnType<ReportPanelController["getState"]>;

function render(state: PanelState) {
  const controller: ReportPanelController = {
    getState: () => state,
    subscribe: () => () => {},
    refresh: async () => state,
    revalidate: async () => state,
    requestExport: async () => null,
  };
  return renderToStaticMarkup(<StudyReportPanel controller={controller} />);
}

it("keeps one focusable action during a report authorization check", () => {
  const html = render({ kind: "loading", canExport: false });
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('aria-disabled="true"');
  expect(html).toContain("Checking report…");
  expect(html.match(/<button /g)).toHaveLength(1);
  expect(html).not.toContain("<blockquote>");
  expect(html).not.toContain(" disabled=");
});

it("offers a retry without displaying stale report evidence when withheld", () => {
  const html = render({ kind: "withheld", canExport: false });
  expect(html).toContain("The report is currently unavailable.");
  expect(html).toContain("Check again");
  expect(html.match(/<button /g)).toHaveLength(1);
  expect(html).not.toContain("<blockquote>");
  expect(html).not.toContain("Download themes and quotes CSV");
});

it("renders only the current report evidence with an export action", () => {
  const html = render({ kind: "ready", canExport: true, report: {
    reportId: "fictional-report", summary: {
      executiveAnswer: "The fictional respondents preferred a clear receipt.",
      themes: [{ claim: "Receipts improve clarity", count: 2, total: 3,
        confidence: "medium", supportingQuotes: [{ exactText: "A receipt helps.",
          transcriptId: "fictional-transcript" }], contradictingQuotes: [] }],
      hypotheses: [],
    },
  } });
  expect(html).toContain("A receipt helps.");
  expect(html).toContain("Download themes and quotes CSV");
  expect(html.match(/<button /g)).toHaveLength(1);
  expect(html).not.toContain('aria-disabled="true"');
});

it("makes a passively changed report reviewable before CSV is enabled", () => {
  const html = render({ kind: "ready", canExport: false, report: {
    reportId: "fictional-newer-report", summary: {
      executiveAnswer: "A newer fictional answer",
      themes: [{ claim: "The updated evidence", count: 1, total: 10,
        confidence: "low", supportingQuotes: [{ exactText: "A current quote.",
          transcriptId: "fictional-transcript" }], contradictingQuotes: [] }],
      hypotheses: [],
    },
  } });
  expect(html).toContain("Review updated report");
  expect(html).toContain("The report changed. Review the current version before downloading.");
  expect(html).not.toContain("Download themes and quotes CSV");
  expect(html).not.toContain('aria-disabled="true"');
});

it("discards a pending CSV when its panel unmounts before the authorized read settles", async () => {
  let complete!: (csv: string) => void;
  const pending = new Promise<string>((resolve) => { complete = resolve; });
  const controller = { requestExport: vi.fn(() => pending) } as unknown as ReportPanelController;
  const save = vi.fn();
  let mounted = true;
  const result = requestMountedReportExport(controller, () => mounted, save);
  mounted = false;
  complete("fictional,current,quote");
  expect(await result).toBe("stale");
  expect(save).not.toHaveBeenCalled();
});

it("does not start a report read for a stale panel and saves only a current result", async () => {
  const controller = { requestExport: vi.fn(async () => "fictional,current,quote") } as unknown as ReportPanelController;
  const save = vi.fn();
  expect(await requestMountedReportExport(controller, () => false, save)).toBe("stale");
  expect(controller.requestExport).not.toHaveBeenCalled();
  expect(await requestMountedReportExport(controller, () => true, save)).toBe("saved");
  expect(save).toHaveBeenCalledExactlyOnceWith("fictional,current,quote");
});
