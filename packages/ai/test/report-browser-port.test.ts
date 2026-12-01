import { expect, it, vi } from "vitest";
import { reportBrowserPort } from "../src/report-browser-port.js";
import { ReportUiController } from "../src/report-ui.js";
import { currentQualifiedReportPort } from "../src/current-report-port.js";

const studyId = "a9700000-0000-4000-8000-000000000001";
const report = { reportId: "a9700000-0000-4000-8000-000000000002", studyId,
  summary: { version: 2, executiveAnswer: "A fictional answer", themes: [], hypotheses: [] } };

it("uses a fresh same-origin report request for display and export", async () => {
  const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify(report),
    { status: 200, headers: { "cache-control": "private, no-store" } }));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect((await controller.refresh()).kind).toBe("ready");
  expect(await controller.requestExport()).toContain('"report_label"');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith(`/api/researcher/studies/${studyId}/report`,
    expect.objectContaining({ cache: "no-store", credentials: "same-origin",
      redirect: "error",
      signal: expect.any(AbortSignal) }));
});

it("withholds a followed redirect even if it returns report-shaped JSON", async () => {
  const response = new Response(JSON.stringify(report), { status: 200,
    headers: { "cache-control": "private, no-store" } });
  Object.defineProperty(response, "redirected", { value: true });
  const fetcher = vi.fn().mockResolvedValue(response);
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
  expect(await controller.requestExport()).toBeNull();
});

it("withholds a previously visible report when a fresh request returns 404 or fails", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(report),
    { status: 200, headers: { "cache-control": "private, no-store" } }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  await controller.refresh();
  expect(await controller.requestExport()).toBeNull();
  expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  fetcher.mockRejectedValue(new Error("network"));
  expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
});

it("drops mounted evidence and fresh CSV after a human item drop is withheld by the current reader",
  async () => {
    const visible = { ...report, summary: { ...report.summary,
      themes: [{ claim: "A fictional reviewed claim", count: 1, total: 10,
        confidence: "low", supportingQuotes: [{ studyId,
          transcriptId: "a9700000-0000-4000-8000-000000000003",
          sourceVersion: "a9700000-0000-4000-8000-000000000004",
          startChar: 0, endChar: 7, exactText: "ordered", confidence: 0.9 }],
        contradictingQuotes: [] }] } };
    let current = true;
    const responses: Response[] = [];
    const fetcher = vi.fn(async () => {
      const response = current
        ? new Response(JSON.stringify(visible), { status: 200,
          headers: { "cache-control": "private, no-store" } })
        : new Response(null, { status: 404,
          headers: { "cache-control": "private, no-store" } });
      responses.push(response);
      return response;
    });
    const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
    expect((await controller.refresh()).kind).toBe("ready");
    current = false; // Gate 2's locked reader must make this change a 404.
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
    expect(await controller.requestExport()).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(responses.map((response) => [response.status,
      response.headers.get("cache-control")])).toEqual([
      [200, "private, no-store"], [404, "private, no-store"]]);
  });

it("clears a visible report before foreign-study PII or a private media field can reach CSV", async () => {
  const sentinel = "Ada Example ada@example.test +1 555 010 0100 12 Example St Acme Example Corp";
  const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200,
    headers: { "cache-control": "private, no-store" } });
  for (const poisoned of [
    { ...report, studyId: "a9700000-0000-4000-8000-000000000099",
      summary: { ...report.summary, executiveAnswer: sentinel } },
    { ...report, privateAudioUrl: `https://private.example.test/${sentinel}` },
  ]) {
    const fetcher = vi.fn().mockResolvedValueOnce(response(report))
      .mockResolvedValueOnce(response(poisoned));
    const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
    expect((await controller.refresh()).kind).toBe("ready");
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain(sentinel);
    expect(fetcher).toHaveBeenCalledTimes(2);
  }
});

it("withholds a 200 report without a private no-store response policy", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(report),
    { status: 200, headers: { "cache-control": "no-store" } }))
    .mockResolvedValueOnce(new Response(JSON.stringify(report),
      { status: 200, headers: { "cache-control": "private, no-store" } }))
    .mockResolvedValueOnce(new Response(JSON.stringify(report), { status: 200 }));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
  expect((await controller.refresh()).kind).toBe("ready");
  expect(await controller.requestExport()).toBeNull();
  expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("withholds a cache-safe 200 model hypothesis verdict and denies CSV", async () => {
  const unreviewed = { ...report, summary: { ...report.summary,
    hypotheses: [{ hypothesis: "Fictional fee", result: "supported" }] } };
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(unreviewed),
    { status: 200, headers: { "cache-control": "private, no-store" } }));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
  expect(await controller.requestExport()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("withholds a cache-safe small-study percentage response before panel or CSV", async () => {
  const unsafe = { ...report, summary: { ...report.summary,
    executiveAnswer: "70% preferred the fee", themes: [{ claim: "A $2 fee was discussed",
      count: 1, total: 10, confidence: "low", supportingQuotes: [{ studyId,
        transcriptId: "a9700000-0000-4000-8000-000000000003",
        sourceVersion: "a9700000-0000-4000-8000-000000000004",
        startChar: 0, endChar: 12, exactText: "I said 70% 🍲",
        confidence: 0.9 }], contradictingQuotes: [] }] } };
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(unsafe),
    { status: 200, headers: { "cache-control": "private, no-store" } }));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
  expect(await controller.requestExport()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const safe = { ...unsafe, summary: { ...unsafe.summary,
    executiveAnswer: "A $2 fee was discussed by 1 of 10 respondents" } };
  fetcher.mockImplementation(async () => new Response(JSON.stringify(safe), { status: 200,
    headers: { "cache-control": "private, no-store" } }));
  expect((await controller.refresh()).kind).toBe("ready");
  const csv = await controller.requestExport();
  expect(csv).toContain('"Directional qualitative"');
  expect(csv).toContain('"I said 70% 🍲"');
});

it("denies export when the synthetic qualified endpoint withholds the newest report", async () => {
  const db = { requester: "fictional-researcher" };
  const loader = vi.fn().mockResolvedValueOnce(report).mockResolvedValueOnce(null);
  const endpoint = vi.fn(async (url: string, options?: RequestInit) => {
    expect(url).toBe(`/api/researcher/studies/${studyId}/report`);
    expect(options).toMatchObject({ cache: "no-store", credentials: "same-origin" });
    const current = await currentQualifiedReportPort(db, loader).readCurrent(studyId);
    return current
      ? new Response(JSON.stringify(current), { status: 200,
        headers: { "cache-control": "private, no-store", "content-type": "application/json" } })
      : new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  });
  const controller = new ReportUiController(reportBrowserPort(endpoint as typeof fetch), studyId);
  expect((await controller.refresh()).kind).toBe("ready");
  expect(await controller.requestExport()).toBeNull();
  expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  expect(loader).toHaveBeenNthCalledWith(1, db, studyId);
  expect(loader).toHaveBeenNthCalledWith(2, db, studyId);
  expect(endpoint).toHaveBeenCalledTimes(2);
});

it("withholds a caller field that disguises one quote on opposing evidence sides", async () => {
  const quote = { studyId,
    transcriptId: "a9700000-0000-4000-8000-000000000003",
    sourceVersion: "a9700000-0000-4000-8000-000000000004",
    startChar: 0, endChar: 7, exactText: "ordered", confidence: 0.9 };
  const current = { ...report, summary: { ...report.summary,
    themes: [{ claim: "One fictional order", count: 1, total: 10,
      confidence: "low", supportingQuotes: [quote], contradictingQuotes: [] }] } };
  const disguised = { ...current, summary: { ...current.summary,
    themes: [{ ...current.summary.themes[0]!, contradictingQuotes: [
      { ...quote, extraDirectCallerField: "invented private note" }] }] } };
  const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200,
    headers: { "cache-control": "private, no-store" } });
  const fetcher = vi.fn().mockResolvedValueOnce(response(current))
    .mockResolvedValue(response(disguised));
  const controller = new ReportUiController(reportBrowserPort(fetcher), studyId);
  expect((await controller.refresh()).kind).toBe("ready");
  expect(await controller.requestExport()).toBeNull();
  expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  expect(JSON.stringify(controller.getState())).not.toContain("invented private note");
  expect(await controller.requestExport()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
