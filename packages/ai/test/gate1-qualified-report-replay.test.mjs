import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalGate1Redactor } from "../../../apps/web/server/respondent/gate1-local-redactor.mjs";
import { prepareFindings } from "../src/report-evidence.js";
import { ReportUiController } from "../src/report-ui.js";

const studyId = "a9700000-0000-4000-8000-000000000001";
const reportId = "a9700000-0000-4000-8000-000000000002";
const transcriptId = "a9700000-0000-4000-8000-000000000003";
const sourceVersion = "a9700000-0000-4000-8000-000000000004";
const policyDigest = "a".repeat(64);
const qualificationDigest = "b".repeat(64);
const privateText = "Ada Example at ada@example.test, +1 555 010 0100, 12 Example St, " +
  "Acme Example Corp said: 😀 ordered soup, but delivery was slow.";
const planted = ["Ada Example", "ada@example.test", "+1 555 010 0100",
  "12 Example St", "Acme Example Corp"];
const expected = "[PERSON] at [EMAIL], [PHONE], [ADDRESS], [EMPLOYER] said: 😀 ordered soup, but delivery was slow.";
const childSource = `
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const planted = ${JSON.stringify(planted)};
if (Object.keys(input).join() !== "text" ||
    !planted.every((part) => input.text.includes(part))) process.exit(2);
let output = input.text;
for (const [index, token] of planted.entries()) {
  output = output.replace(token, ["[PERSON]", "[EMAIL]", "[PHONE]", "[ADDRESS]", "[EMPLOYER]"][index]);
}
process.stdout.write(JSON.stringify({ protocol: "gate1-redaction-v1",
  policyDigest: "${policyDigest}", qualificationDigest: "${qualificationDigest}",
  redactedText: output }));
`;

let directory;
let redactor;
let config;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "gate3-qualified-replay-"));
  const script = join(directory, "fictional-redactor.mjs");
  await writeFile(script, childSource, "utf8");
  config = { executable: process.execPath, script,
    manifest: join(directory, "fictional-manifest.json"), manifestSha256: "c".repeat(64),
    report: join(directory, "fictional-report.json"), reportSha256: qualificationDigest,
    policyDigest, contextModel: join(directory, "fictional-context"),
    casingModel: join(directory, "fictional-casing") };
  redactor = createLocalGate1Redactor(config);
});
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

describe("fictional planted PII through the Gate 1 interface and Gate 3 report gate", () => {
  it("withholds before researcher read when the Gate 1 qualification receipt differs", async () => {
    const unqualified = createLocalGate1Redactor({ ...config, reportSha256: "d".repeat(64) });
    let reads = 0;
    const controller = new ReportUiController({ async readCurrent() {
      reads++;
      try { await unqualified.redact(privateText); } catch { return null; }
      throw new Error("Unqualified source reached researcher read");
    } }, studyId);
    expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    expect(await controller.requestExport()).toBeNull();
    expect(reads).toBe(1);
  });

  it("uses only the returned redacted Unicode source for verified evidence and fresh view/export", async () => {
    const redactedText = await redactor.redact(privateText);
    expect(redactedText).toBe(expected);
    for (const token of planted) expect(redactedText).not.toContain(token);
    const exactText = "ordered soup";
    const startChar = Array.from(redactedText.slice(0, redactedText.indexOf(exactText))).length;
    const endChar = startChar + Array.from(exactText).length;
    const evidence = { studyId, transcriptId, sourceVersion, startChar, endChar,
      exactText, rationale: "Private fictional review note", confidence: 0.9 };
    const contraryText = "delivery was slow";
    const contraryStart = Array.from(redactedText.slice(0,
      redactedText.indexOf(contraryText))).length;
    const contraryEnd = contraryStart + Array.from(contraryText).length;
    const contrary = { ...evidence, startChar: contraryStart, endChar: contraryEnd,
      exactText: contraryText };
    const finding = { claim: "One respondent considered another soup order",
      supporting: [evidence], contradicting: [contrary] };
    const state = { sourceVersion, withdrawn: false, redactionPassed: true };
    const current = () => {
      const source = { studyId, transcriptId, sourceVersion: state.sourceVersion,
        redactedText, published: state.redactionPassed, withdrawn: state.withdrawn };
      const screened = prepareFindings(studyId, [finding], [source], () => finding.claim);
      if (!state.redactionPassed || state.withdrawn || screened.findings.length !== 1) return null;
      return { reportId, studyId, summary: { version: 2,
        executiveAnswer: "One fictional respondent discussed a meal",
        themes: [{ claim: screened.findings[0].claim, count: 1, total: 10,
          confidence: "low", supportingQuotes: screened.findings[0].supporting,
          contradictingQuotes: screened.findings[0].contradicting }], hypotheses: [] } };
    };
    const controller = new ReportUiController({ async readCurrent() { return current(); } }, studyId);
    const ready = await controller.refresh();
    expect(ready.kind).toBe("ready");
    expect(ready.report.summary.themes[0].supportingQuotes[0])
      .toMatchObject({ transcriptId, sourceVersion, startChar, endChar, exactText });
    expect(ready.report.summary.themes[0].contradictingQuotes[0])
      .toMatchObject({ transcriptId, sourceVersion, startChar: contraryStart,
        endChar: contraryEnd, exactText: contraryText });
    expect(Array.from(redactedText).slice(startChar, endChar).join("")).toBe(exactText);
    expect(Array.from(redactedText).slice(contraryStart, contraryEnd).join(""))
      .toBe(contraryText);
    const csv = await controller.requestExport();
    expect(csv).toContain(`"${transcriptId}","${sourceVersion}","${startChar}","${endChar}"`);
    expect(csv).toContain(`"contradicting","${contraryText}"`);
    expect(csv).toContain(`"${transcriptId}","${sourceVersion}","${contraryStart}","${contraryEnd}"`);
    for (const token of [...planted, "Private fictional review note"]) {
      expect(JSON.stringify(ready)).not.toContain(token);
      expect(csv).not.toContain(token);
    }
    for (const change of [
      { sourceVersion: "a9700000-0000-4000-8000-000000000005" },
      { withdrawn: true }, { redactionPassed: false },
    ]) {
      Object.assign(state, { sourceVersion, withdrawn: false, redactionPassed: true });
      expect((await controller.refresh()).kind).toBe("ready");
      Object.assign(state, change);
      expect(await controller.requestExport()).toBeNull();
      expect(controller.getState()).toEqual({ kind: "withheld", canExport: false });
      expect(await controller.refresh()).toEqual({ kind: "withheld", canExport: false });
    }
  });
});
