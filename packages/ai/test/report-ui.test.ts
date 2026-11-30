import { describe, expect, it, vi } from "vitest";
import { ReportUiController } from "../src/report-ui.js";

const id = (n: number) => `a9700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const studyId = id(1);
const quote = { studyId, transcriptId: id(3), sourceVersion: id(4), startChar: 0,
  endChar: 7, exactText: "ordered", confidence: 0.9 };
const current = { reportId: id(2), studyId, summary: { version: 2, executiveAnswer: "One order",
  themes: [{ claim: "A diner ordered soup", count: 1, total: 1, confidence: "medium",
    supportingQuotes: [quote], contradictingQuotes: [] }], hypotheses: [] } };

describe("researcher report display and export flow", () => {
  it("shows a current fictional report and exports only after a second qualified read", async () => {
    const port = { readCurrent: vi.fn().mockResolvedValue(current) };
    const controller = new ReportUiController(port, studyId);
    const states: string[] = [];
    const unsubscribe = controller.subscribe((state) => states.push(state.kind));
    expect(await controller.refresh()).toMatchObject({ kind: "ready", canExport: true,
      report: current });
    expect(await controller.requestExport()).toContain('"A diner ordered soup"');
    expect(port.readCurrent).toHaveBeenCalledTimes(2);
    expect(states).toEqual(["loading", "loading", "ready", "loading", "ready"]);
    unsubscribe();
  });

  it("withholds a visible report after a passive consent recheck without exporting old quotes", async () => {
    let resolveRead: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; })) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    const pending = controller.revalidate();
    expect(controller.getState()).toMatchObject({ kind: "ready", report: current });
    resolveRead(null); // Fictional researcher-access withdrawal on the fresh read.
    expect(await pending).toEqual({ kind: "withheld", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
    expect(await controller.requestExport()).toBeNull();
    expect(port.readCurrent).toHaveBeenCalledTimes(2);
  });

  it("requires explicit review when passive revalidation finds a newer report", async () => {
    const newer = { ...current, reportId: id(7), summary: { ...current.summary,
      executiveAnswer: "A newer fictional answer", themes: [
        { ...current.summary.themes[0]!, claim: "The newer report explains soup" }] } };
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockResolvedValue(newer) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    expect(await controller.revalidate()).toMatchObject({ kind: "ready",
      canExport: false, report: newer });
    expect(await controller.requestExport()).toBeNull();
    expect(port.readCurrent).toHaveBeenCalledTimes(2);
    await controller.refresh(); // Explicit review action from the mounted panel.
    expect(await controller.requestExport()).toContain("The newer report explains soup");
  });

  it("does not restore a withdrawn report from a late passive read after export denial", async () => {
    let resolveOld: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(null) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    const old = controller.revalidate();
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
    resolveOld(current);
    await old;
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  });

  it("lets an export-time withdrawal denial defeat a later-started stale visibility read", async () => {
    let resolveExport: (value: unknown) => void = () => undefined;
    let resolveVisibility: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveExport = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveVisibility = resolve; })) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    const exportPending = controller.requestExport();
    const visibilityPending = controller.refresh();
    resolveExport(null); // Withdrawn source reaches export first.
    expect(await exportPending).toBeNull();
    resolveVisibility(current); // Older positive source snapshot arrives later.
    expect(await visibilityPending).toEqual({ kind: "withheld", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
    expect(await controller.requestExport()).toBeNull();
  });

  it("keeps the directional label, counts, price and Unicode quote in a safe small-study CSV", async () => {
    const safe = { ...current, summary: { ...current.summary,
      executiveAnswer: "A $2 fee was discussed by 1 of 10 respondents",
      themes: [{ ...current.summary.themes[0]!, claim: "1 of 10 mentioned the $2 fee",
        total: 10, confidence: "low", supportingQuotes: [
          { ...quote, endChar: 12, exactText: "I said 70% 🍲" },
        ] }] } };
    const controller = new ReportUiController({ readCurrent: async () => safe }, studyId);
    expect((await controller.refresh()).kind).toBe("ready");
    const csv = await controller.requestExport();
    expect(csv).toContain('"Directional qualitative"');
    expect(csv).toContain('"1","10","low","supporting","I said 70% 🍲"');
    expect(csv).toContain('"1 of 10 mentioned the $2 fee"');
  });

  it("does not render or export an unreviewed percentage claim for ten respondents", async () => {
    const unsafe = { ...current, summary: { ...current.summary,
      themes: [{ ...current.summary.themes[0]!, claim: "70% liked the fee",
        total: 10, confidence: "low" }] } };
    const controller = new ReportUiController({ readCurrent: async () => unsafe }, studyId);
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    expect(await controller.requestExport()).toBeNull();
  });

  it("hands a renderer only the freshly rechecked, reviewed report", async () => {
    const changed = { ...current, summary: { ...current.summary,
      themes: [{ ...current.summary.themes[0]!, supportingQuotes: [
        { ...quote, sourceVersion: id(6), exactText: "revised" },
      ] }] } };
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockResolvedValueOnce(changed).mockResolvedValue(changed) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    expect(await controller.requestReviewedSnapshot()).toBeNull();
    expect(controller.getState()).toMatchObject({ kind: "ready", report: changed });
    const reviewed = await controller.requestReviewedSnapshot();
    expect(reviewed).toMatchObject({ reportId: current.reportId,
      summary: { themes: [{ supportingQuotes: [{ exactText: "revised" }] }] } });
    expect(reviewed?.summary.themes[0]?.supportingQuotes[0]?.exactText).not.toBe("ordered");
    expect(port.readCurrent).toHaveBeenCalledTimes(3);
  });

  it("withholds a renderer snapshot when a newer refresh revokes the report", async () => {
    let resolveExport: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveExport = resolve; }))
      .mockResolvedValueOnce(null) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    const pending = controller.requestReviewedSnapshot();
    expect(controller.getState()).toEqual({ kind: "loading", canExport: false });
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    resolveExport(current);
    expect(await pending).toBeNull();
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
  });

  it("clears a previously visible report when the current predicate withholds it", async () => {
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(null) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
    expect(await controller.requestExport()).toBeNull();
    expect(port.readCurrent).toHaveBeenCalledTimes(2);
  });

  it.each(["researcher access withdrawal", "retention withdrawal", "account deletion",
    "redacted source rotation", "policy revocation"])(
    "keeps qualified redacted evidence after raw-audio expiry, then withholds on %s",
    async (invalidatedBy) => {
      const voiceReport = { ...current, summary: { ...current.summary,
        themes: [{ ...current.summary.themes[0]!, total: 10,
          confidence: "low", supportingQuotes: [quote] }] } };
      const authority = { rawAudioPresent: true, researcherAccess: true,
        retentionGrant: true,
        accountActive: true, sourceVersion: quote.sourceVersion,
        policyActive: true };
      const port = { readCurrent: vi.fn(async () =>
        authority.researcherAccess && authority.retentionGrant && authority.accountActive
          && authority.sourceVersion === quote.sourceVersion && authority.policyActive
          ? voiceReport : null) };
      const controller = new ReportUiController(port, studyId);
      expect((await controller.refresh()).kind).toBe("ready");
      authority.rawAudioPresent = false; // Routine 60-day media cleanup only.
      expect((await controller.refresh()).kind).toBe("ready");
      const afterExpiry = await controller.requestExport();
      expect(afterExpiry).toContain(`"${quote.sourceVersion}"`);
      expect(afterExpiry).toContain('"1","10","low","supporting","ordered"');
      if (invalidatedBy === "researcher access withdrawal")
        authority.researcherAccess = false;
      if (invalidatedBy === "retention withdrawal") authority.retentionGrant = false;
      if (invalidatedBy === "account deletion") authority.accountActive = false;
      if (invalidatedBy === "redacted source rotation") authority.sourceVersion = id(9);
      if (invalidatedBy === "policy revocation") authority.policyActive = false;
      expect(await controller.requestExport()).toBeNull();
      expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
      expect(JSON.stringify(controller.getState())).not.toContain("ordered");
      expect(port.readCurrent).toHaveBeenCalledTimes(4);
    });

  it("removes old claims while a delayed export authorization read is pending", async () => {
    let resolveExport: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn()
      .mockResolvedValueOnce(current)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveExport = resolve; })) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    const pending = controller.requestExport();
    expect(controller.getState()).toEqual({ kind: "loading", canExport: false });
    expect(JSON.stringify(controller.getState())).not.toContain("ordered");
    resolveExport(null);
    expect(await pending).toBeNull();
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  });

  it("ignores an old ready response after a newer withheld refresh", async () => {
    let resolveOld: (value: unknown) => void = () => undefined;
    const port = { readCurrent: vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(null) };
    const controller = new ReportUiController(port, studyId);
    const old = controller.refresh();
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    resolveOld(current);
    await old;
    expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
  });

  it("requires review before exporting a newly published version", async () => {
    const next = { ...current, reportId: id(5), summary: { ...current.summary,
      executiveAnswer: "A newer qualified answer" } };
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(next) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toMatchObject({ kind: "ready", report: next });
    expect(await controller.requestExport()).toContain('"A diner ordered soup"');
  });

  it("requires review if a quote changes under the same report ID", async () => {
    const changed = { ...current, summary: { ...current.summary,
      themes: [{ ...current.summary.themes[0]!, supportingQuotes: [
        { ...quote, sourceVersion: id(6), exactText: "revised" },
      ] }] } };
    const port = { readCurrent: vi.fn().mockResolvedValueOnce(current)
      .mockResolvedValueOnce(changed).mockResolvedValue(changed) };
    const controller = new ReportUiController(port, studyId);
    await controller.refresh();
    expect(await controller.requestExport()).toBeNull();
    expect(controller.getState()).toMatchObject({ kind: "ready", report: changed });
    expect(await controller.requestExport()).toContain('"revised"');
  });

  it("never offers export for malformed or failed current reads", async () => {
    const port = { readCurrent: vi.fn().mockResolvedValue({ ...current, privateRationale: "secret" }) };
    const controller = new ReportUiController(port, studyId);
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    expect(await controller.requestExport()).toBeNull();
    port.readCurrent.mockRejectedValue(new Error("access revoked"));
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
  });
});
