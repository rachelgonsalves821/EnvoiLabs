import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { text } from "node:stream/consumers";
import { expect, test } from "@playwright/test";
import axe from "axe-core";
import { resolveCurrentReportQuote } from "../../../../packages/ai/src/report-quote-link";
import type { PublicReportQuote } from "../../../../packages/ai/src/report-reader";
import { deliveredCallback, localService, loopbackOrigin, totp, useDefaultTemplate } from
  "../support/disposable-auth";

const studyId = "90600000-0000-4000-8000-000000000001";
const respondentId = "90500000-0000-4000-8000-000000000001";
const organizationId = "90100000-0000-4000-8000-000000000001";
const scenarios = ["withdrawal", "passive-withdrawal", "reredaction", "deletion", "newest-withheld",
  "source-unqualified"] as const;
const privateSentinels = ["Ada Example", "ada@example.test", "+1 555 010 0100",
  "12 Example St", "Acme Example Corp"] as const;
const dualQuote = process.env.ENVOI_GATE3_DUAL_QUOTE_FIXTURE === "1";

function runDisposableSql(sql: string): string {
  const container = process.env.ENVOI_GATE3_MOUNTED_DB_CONTAINER;
  if (process.env.SUPABASE_URL !== "http://127.0.0.1:54321"
    || process.env.ENVOI_GATE3_MOUNTED_ORIGIN !== "http://127.0.0.1:3100"
    || !/^supabase_db_gate5-auth-[0-9a-f]{8}$/.test(container ?? "")) {
    throw new Error("Refusing a report mutation outside the isolated Gate 5 loopback fixture.");
  }
  return execFileSync("docker", ["exec", container!, "psql", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
  { encoding: "utf8" }).trim();
}

function mutateDisposableReport(sql: string) {
  runDisposableSql(sql);
}

function assertPrivateSentinels() {
  const checks = privateSentinels.map((value) =>
    `strpos(raw_text, '${value.replaceAll("'", "''")}') > 0`).join(" and ");
  const present = runDisposableSql(`select (${checks}) from pii.transcript_raw ` +
    "where transcript_id = 'a9700000-0000-4000-8000-000000000005'");
  expect(present).toBe("t");
}

function assertNoPrivateSentinels(value: string) {
  for (const sentinel of privateSentinels) expect(value).not.toContain(sentinel);
}

test.describe("mounted qualified report on disposable fictional Auth", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
    || process.env.ENVOI_GATE3_MOUNTED_REPORT_FIXTURE !== "1",
  "Requires the isolated loopback Auth stack and Gate 5 qualified report fixture.");
  test.describe.configure({ retries: 0 });

  for (const scenario of scenarios) test(`${scenario} withholds mounted evidence and fresh CSV`,
    async ({ page, baseURL }) => {
      test.skip(process.env.ENVOI_GATE3_MOUNTED_SCENARIO !== scenario,
        "Reseed the disposable report fixture and choose one scenario per run.");
      test.skip(scenario === "source-unqualified" && !dualQuote
        && process.env.ENVOI_GATE3_MOUNTED_PRIVATE_SENTINELS !== "1",
      "Seed the separate Gate 3 fictional private-sentinels fixture for this case.");
      test.setTimeout(120_000);
      if (scenario === "source-unqualified" && !dualQuote) assertPrivateSentinels();
      const downloads: string[] = [];
      page.on("download", (item) => downloads.push(item.suggestedFilename()));
      const origin = loopbackOrigin(baseURL);
      const service = localService();
      const reportPath = `/api/researcher/studies/${studyId}/report`;
      const email = `researcher-report-${randomUUID()}@example.test`;
      const created = await service.auth.admin.createUser({ email,
        email_confirm: !useDefaultTemplate });
      if (created.error || !created.data.user) throw new Error("Fictional researcher creation failed.");
      const membership = await service.from("researchers").insert({
        auth_user_id: created.data.user.id, organization_id: organizationId,
        terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
      });
      expect(membership.error).toBeNull();

      await page.goto("/app/sign-in");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Send sign-in link" }).click();
      await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
      await page.goto(await deliveredCallback(page, email, origin, "/api/researcher/auth/callback"));
      await expect(page).toHaveURL(/\/app\/mfa$/);
      const preMfa = await page.request.get(reportPath);
      expect(preMfa.status()).toBe(403);
      expect(preMfa.headers()["cache-control"]).toBe("private, no-store");
      await page.getByRole("button", { name: "Show setup key" }).click();
      const secret = (await page.locator("main code").textContent())?.trim();
      if (!secret) throw new Error("Fictional authenticator key missing.");
      await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
      await page.getByRole("button", { name: "Verify and continue" }).click();
      await expect(page).toHaveURL(/\/app$/);

      const otherOrganization = await service.from("organizations")
        .insert({ name: `Fictional other tenant ${randomUUID()}` }).select("id").single();
      if (otherOrganization.error || !otherOrganization.data)
        throw new Error("Fictional other tenant creation failed.");
      const otherStudy = await service.from("studies").insert({
        organization_id: otherOrganization.data.id, title: "Other tenant fixture",
        state: "draft", target_completes: 3, length_minutes: 8,
      }).select("id").single();
      if (otherStudy.error || !otherStudy.data) throw new Error("Other tenant study creation failed.");
      const crossTenant = await page.request.get(
        `/api/researcher/studies/${otherStudy.data.id}/report`);
      expect(crossTenant.status()).toBe(403);
      expect(crossTenant.headers()["cache-control"]).toBe("private, no-store");

      const initialRead = page.waitForResponse((response) => response.url().endsWith(reportPath));
      await page.goto(`/app/studies/${studyId}`);
      const response = await initialRead;
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe("private, no-store");
      const publicReport = await response.json();
      expect(Object.keys(publicReport).sort()).toEqual(["reportId", "studyId", "summary"]);
      expect(publicReport.studyId).toBe(studyId);
      expect(publicReport.summary.version).toBe(2);
      expect(publicReport.summary.themes).toHaveLength(1);
      expect(publicReport.summary.hypotheses).toEqual([]);
      const quote = publicReport.summary.themes[0].supportingQuotes[0];
      expect(quote).toMatchObject({ studyId, startChar: 4, endChar: 16,
        exactText: "ordered soup" });
      expect(Array.from(quote.exactText)).toHaveLength(quote.endChar - quote.startChar);
      const contrary = dualQuote ? publicReport.summary.themes[0].contradictingQuotes[0] : null;
      if (dualQuote) expect(contrary).toMatchObject({ studyId,
        transcriptId: quote.transcriptId, sourceVersion: quote.sourceVersion,
        startChar: 18, endChar: 35, exactText: "delivery was slow" });
      expect(quote.sourceVersion).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      const linkRequest = { reportId: publicReport.reportId, studyId,
        quote: quote as PublicReportQuote };
      // Mock the future restricted one-read port. The page must still withhold
      // a link until Gate 2 and Gate 5 provide a real atomic click resolver.
      const mockSource = { reportId: publicReport.reportId, studyId,
        transcriptId: quote.transcriptId, sourceVersion: quote.sourceVersion,
        redactedText: "A 😀 ordered soup.", kind: "typed",
        currentQualified: true, researcherAccess: true };
      const mockCurrent = { report: publicReport, source: mockSource };
      expect(await resolveCurrentReportQuote({ readCurrentQuote: async () => mockCurrent },
        linkRequest)).toMatchObject({ reportId: publicReport.reportId, studyId,
        transcriptId: quote.transcriptId, sourceVersion: quote.sourceVersion,
        startChar: 4, endChar: 16, kind: "typed" });
      for (const stale of [
        { report: publicReport, source: { ...mockSource, sourceVersion: randomUUID() } },
        { report: publicReport, source: { ...mockSource, researcherAccess: false } },
        { report: { ...publicReport, reportId: randomUUID() }, source: mockSource },
      ]) {
        expect(await resolveCurrentReportQuote({ readCurrentQuote: async () => stale },
          linkRequest)).toBeNull();
        await expect(page.getByRole("link", { name: "View source transcript" }))
          .toHaveCount(0);
      }
      // Read only the persisted source UUID, offsets and a boolean span check.
      // Never return private raw text to the test process or shared logs.
      const storedSpan = runDisposableSql("select quote.source_version::text || '|' || " +
        "quote.start_char::text || '|' || quote.end_char::text || '|' || " +
        "(substr(source.redacted_text, quote.start_char + 1, " +
        "quote.end_char - quote.start_char) = quote.text)::text " +
        "from public.evidence_quotes as quote " +
        "join public.transcripts as source on source.id = quote.transcript_id " +
        "where quote.id = 'a9700000-0000-4000-8000-000000000008'");
      expect(storedSpan).toBe(`${quote.sourceVersion}|4|16|true`);
      if (dualQuote) {
        const storedContrary = runDisposableSql("select quote.source_version::text || '|' || " +
          "quote.start_char::text || '|' || quote.end_char::text || '|' || " +
          "(substr(source.redacted_text, quote.start_char + 1, " +
          "quote.end_char - quote.start_char) = quote.text)::text " +
          "from public.evidence_quotes as quote " +
          "join public.transcripts as source on source.id = quote.transcript_id " +
          "where quote.id = 'a9700000-0000-4000-8000-000000000009'");
        expect(storedContrary).toBe(`${quote.sourceVersion}|18|35|true`);
      }
      expect(JSON.stringify(publicReport)).not.toMatch(/private model|private fictional reason|raw audio/i);
      if (scenario === "source-unqualified" && !dualQuote)
        assertNoPrivateSentinels(JSON.stringify(publicReport));

      const panel = page.getByRole("region", { name: "Research report" });
      const visibleQuote = panel.locator("blockquote").filter({ hasText: "ordered soup" });
      await expect(visibleQuote).toBeVisible();
      // The transcript reader has no immutable source version or Unicode span.
      await expect(panel.getByRole("link", { name: "View source transcript" }))
        .toHaveCount(0);
      const visibleContrary = panel.locator("blockquote").filter({ hasText: "delivery was slow" });
      if (dualQuote) await expect(visibleContrary).toBeVisible();
      await expect(panel.getByText("1 of 10 respondents · low confidence")).toBeVisible();
      if (scenario === "source-unqualified" && !dualQuote)
        assertNoPrivateSentinels(await panel.textContent() ?? "");
      await page.addScriptTag({ content: axe.source });
      expect(await seriousAxeViolations(page)).toEqual([]);
      const action = panel.getByRole("button", { name: "Download themes and quotes CSV" });
      await page.setViewportSize({ width: 360, height: 640 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(360);
      await page.evaluate(() => { document.body.style.zoom = "2"; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(360);
      await page.evaluate(() => { document.body.style.zoom = "1"; });
      await action.focus();
      await expect(action).toBeFocused();
      if (scenario === "withdrawal") {
        // One-shot browser failure after a fresh qualified export read. Keep the
        // installed route/fixture and restore the browser API before normal CSV.
        await page.evaluate(() => {
          const original = URL.createObjectURL;
          URL.createObjectURL = () => {
            URL.createObjectURL = original;
            throw new Error("Fictional local download failure");
          };
        });
        const failedRead = page.waitForResponse((item) => item.url().endsWith(reportPath));
        await page.keyboard.press("Enter");
        expect((await failedRead).status()).toBe(200);
        const error = panel.getByText("The download failed. Try again.");
        await expect(error).toBeVisible();
        await expect(error).toHaveAttribute("role", "status");
        await expect(action).toBeFocused();
        expect(downloads).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(360);
        expect(await seriousAxeViolations(page)).toEqual([]);
      }
      const firstRead = page.waitForResponse((item) => item.url().endsWith(reportPath));
      const firstDownload = page.waitForEvent("download");
      await action.click();
      expect((await firstRead).status()).toBe(200);
      const stream = await (await firstDownload).createReadStream();
      expect(stream).not.toBeNull();
      const csv = await text(stream!);
      expect(csv).toContain("ordered soup");
      expect(csv).toContain('"1","10","low","supporting","ordered soup"');
      expect(csv).toContain(`"${quote.transcriptId}","${quote.sourceVersion}","4","16"`);
      if (dualQuote) {
        expect(csv).toContain('"contradicting","delivery was slow"');
        expect(csv).toContain(`"${quote.transcriptId}","${quote.sourceVersion}","18","35"`);
      }
      expect(csv).not.toMatch(/private model|private fictional reason|raw audio/i);
      if (scenario === "source-unqualified" && !dualQuote) assertNoPrivateSentinels(csv);
      expect(downloads).toHaveLength(1);

      const passiveDeniedRead = scenario === "passive-withdrawal"
        ? page.waitForResponse((item) => item.url().endsWith(reportPath)
          && item.status() === 404, { timeout: 10_000 }) : null;
      if (scenario === "withdrawal" || scenario === "passive-withdrawal") {
        const withdrawal = await service.from("consents").insert({
          respondent_id: respondentId, study_id: studyId, purpose: "researcher_access",
          granted: false, text_version: "fictional-withdrawal-v1",
          created_at: new Date(Date.now() + 2000).toISOString(),
        });
        expect(withdrawal.error).toBeNull();
      } else if (scenario === "reredaction") {
        mutateDisposableReport("update public.transcripts set redacted_text = " +
          "'A current redacted answer.' where id = 'a9700000-0000-4000-8000-000000000005'");
        const replacementVersion = runDisposableSql("select redacted_source_version::text " +
          "from public.transcripts where id = 'a9700000-0000-4000-8000-000000000005'");
        expect(replacementVersion).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        expect(replacementVersion).not.toBe(quote.sourceVersion);
      } else if (scenario === "deletion") {
        mutateDisposableReport("update public.respondents set status = 'deleted' " +
          "where id = '90500000-0000-4000-8000-000000000001'");
      } else if (scenario === "newest-withheld") {
        mutateDisposableReport("insert into public.reports " +
          "(id, study_id, version, state, summary_json) values " +
          "('a9700000-0000-4000-8000-000000000099', " +
          "'90600000-0000-4000-8000-000000000001', 2, 'ready', " +
          "'{\"raw\":\"newer withheld fictional report\"}'::jsonb)");
      } else {
        // Synthetic status invalidation, not a redaction pipeline/media purge test.
        mutateDisposableReport("update internal.gate1_answer_jobs set result_status = " +
          "'private' where answer_id = 'a9700000-0000-4000-8000-000000000004'");
      }
      const freshGet = await page.request.get(reportPath);
      expect(freshGet.status()).toBe(404);
      expect(freshGet.headers()["cache-control"]).toBe("private, no-store");
      expect(await resolveCurrentReportQuote({ readCurrentQuote: async () => {
        const current = await page.request.get(reportPath);
        return current.status() === 200 ? { report: await current.json(),
          source: mockSource } : null;
      } }, linkRequest)).toBeNull();
      await expect(panel.getByRole("link", { name: "View source transcript" }))
        .toHaveCount(0);
      const deniedBody = await freshGet.text();
      expect(deniedBody).not.toContain("ordered soup");
      if (dualQuote) expect(deniedBody).not.toContain("delivery was slow");
      if (scenario === "passive-withdrawal") {
        expect((await passiveDeniedRead)?.headers()["cache-control"]).toBe("private, no-store");
        await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
        await expect(visibleQuote).toHaveCount(0);
        if (dualQuote) await expect(visibleContrary).toHaveCount(0);
        await expect(action).toHaveCount(0);
        const checkAgain = panel.getByRole("button", { name: "Check again" });
        await expect(checkAgain).toBeVisible();
        const recheck = page.waitForResponse((item) => item.url().endsWith(reportPath)
          && item.status() === 404);
        const staleDownload = page.waitForEvent("download", { timeout: 1500 })
          .then(() => true, () => false);
        await checkAgain.click();
        expect((await recheck).headers()["cache-control"]).toBe("private, no-store");
        expect(await staleDownload).toBe(false);
        await expect(visibleQuote).toHaveCount(0);
        expect(downloads).toHaveLength(1);
        expect(await seriousAxeViolations(page)).toEqual([]);
        await page.reload();
        await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
        return;
      }
      const deniedRead = page.waitForResponse((item) => item.url().endsWith(reportPath));
      const staleDownload = page.waitForEvent("download", { timeout: 1500 })
        .then(() => true, () => false);
      await action.click();
      const denied = await deniedRead;
      expect(denied.status()).toBe(404);
      expect(denied.headers()["cache-control"]).toBe("private, no-store");
      await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
      await expect(visibleQuote).toHaveCount(0);
      if (dualQuote) await expect(visibleContrary).toHaveCount(0);
      await expect(panel.getByRole("link", { name: "View source transcript" }))
        .toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Check again" })).toBeVisible();
      expect(await staleDownload).toBe(false);
      expect(downloads).toHaveLength(1);
      expect(await seriousAxeViolations(page)).toEqual([]);
      await page.reload();
      await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
      await expect(visibleQuote).toHaveCount(0);
      if (dualQuote) await expect(visibleContrary).toHaveCount(0);
    });

  for (const terminalChange of ["withdrawal", "manifest-reredaction"] as const)
  test(`retired voice manifest supporter withholds after ${terminalChange}`,
    async ({ page, baseURL }) => {
      test.skip(process.env.ENVOI_GATE3_RETIRED_SUPPORTER_FIXTURE !== "1",
        "Requires Gate 2's committed two-source fictional report fixture on a fresh stack.");
      test.skip(terminalChange === "manifest-reredaction"
        ? process.env.ENVOI_GATE3_RETIRED_SUPPORTER_MUTATION !== terminalChange
        : process.env.ENVOI_GATE3_RETIRED_SUPPORTER_MUTATION === "manifest-reredaction",
      "Select one retired-supporter mutation per freshly seeded stack.");
      test.setTimeout(120_000);
      const service = localService();
      const origin = loopbackOrigin(baseURL);
      const reportPath = `/api/researcher/studies/${studyId}/report`;
      const email = `researcher-retired-${randomUUID()}@example.test`;
      const created = await service.auth.admin.createUser({ email,
        email_confirm: !useDefaultTemplate });
      if (created.error || !created.data.user)
        throw new Error("Fictional researcher creation failed.");
      const membership = await service.from("researchers").insert({
        auth_user_id: created.data.user.id, organization_id: organizationId,
        terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
      });
      expect(membership.error).toBeNull();

      await page.goto("/app/sign-in");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Send sign-in link" }).click();
      await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
      await page.goto(await deliveredCallback(page, email, origin,
        "/api/researcher/auth/callback"));
      await expect(page).toHaveURL(/\/app\/mfa$/);
      const preMfa = await page.request.get(reportPath);
      expect(preMfa.status()).toBe(403);
      await page.getByRole("button", { name: "Show setup key" }).click();
      const secret = (await page.locator("main code").textContent())?.trim();
      if (!secret) throw new Error("Fictional authenticator key missing.");
      await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
      await page.getByRole("button", { name: "Verify and continue" }).click();
      await expect(page).toHaveURL(/\/app$/);

      const voiceAnswerId = "a9b50000-0000-4000-8000-000000000001";
      const typedQuoteId = "a9b80000-0000-4000-8000-000000000002";
      const typedReceipt = runDisposableSql("select quote.transcript_id::text || '|' || " +
        "quote.source_version::text || '|' || quote.start_char::text || '|' || " +
        "quote.end_char::text || '|' || " +
        "(substr(source.redacted_text, quote.start_char + 1, " +
        "quote.end_char - quote.start_char) = quote.text)::text " +
        "from public.evidence_quotes as quote join public.transcripts as source " +
        `on source.id = quote.transcript_id where quote.id = '${typedQuoteId}'`);
      const [typedTranscriptId, typedVersion, start, end, exact] = typedReceipt.split("|");
      expect(exact).toBe("true");
      expect(Number(end) - Number(start)).toBe(
        Array.from("Fictional displayed typed answer").length);
      expect(runDisposableSql("select count(*) from pii.transcript_raw as raw " +
        "join public.transcripts as source on source.id = raw.transcript_id " +
        `where source.answer_id = '${voiceAnswerId}'`)).toBe("1");
      expect(runDisposableSql("select count(*) = 1 from pii.audio_objects as audio " +
        "join public.answers as answer on answer.audio_object_id = audio.id " +
        `where answer.id = '${voiceAnswerId}' and audio.delete_after <= now()`)).toBe("t");
      expect(runDisposableSql("select count(*) from " +
        `internal.gate1_published_source_receipt('${voiceAnswerId}')`)).toBe("1");

      const publicBodies: string[] = [];
      const panel = page.getByRole("region", { name: "Research report" });
      const readCurrent = async () => {
        const response = await page.request.get(reportPath);
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toBe("private, no-store");
        const body = await response.text();
        publicBodies.push(body);
        const report = JSON.parse(body);
        expect(report.summary.version).toBe(2);
        expect(report.summary.themes).toHaveLength(1);
        const theme = report.summary.themes[0];
        expect(theme).toMatchObject({ count: 2, total: 10, confidence: "low" });
        expect(theme.supportingQuotes).toHaveLength(1);
        expect(theme.supportingQuotes[0]).toMatchObject({
          transcriptId: typedTranscriptId, sourceVersion: typedVersion,
          startChar: Number(start), endChar: Number(end),
          exactText: "Fictional displayed typed answer",
        });
        expect(body).not.toMatch(/Fictional redacted voice answer|Fictional private voice answer/);
      };
      const downloadCurrent = async () => {
        const action = panel.getByRole("button", {
          name: "Download themes and quotes CSV" });
        const download = page.waitForEvent("download");
        await action.click();
        const stream = await (await download).createReadStream();
        expect(stream).not.toBeNull();
        const csv = await text(stream!);
        expect(csv).toContain('"2","10","low","supporting","Fictional displayed typed answer"');
        expect(csv).toContain(`"${typedTranscriptId}","${typedVersion}","${start}","${end}"`);
        expect(csv).not.toMatch(/Fictional redacted voice answer|Fictional private voice answer/);
      };

      await page.goto(`/app/studies/${studyId}`);
      await readCurrent();
      await expect(panel.locator("blockquote").filter({
        hasText: "Fictional displayed typed answer" })).toBeVisible();
      await expect(panel.getByText("2 of 10 respondents · low confidence")).toBeVisible();
      await downloadCurrent();

      // Fictional raw retirement preserves the immutable qualified redacted receipt.
      mutateDisposableReport("delete from pii.transcript_raw where transcript_id = " +
        `(select id from public.transcripts where answer_id = '${voiceAnswerId}')`);
      expect(runDisposableSql("select count(*) from pii.transcript_raw as raw " +
        "join public.transcripts as source on source.id = raw.transcript_id " +
        `where source.answer_id = '${voiceAnswerId}'`)).toBe("0");
      expect(runDisposableSql("select count(*) from " +
        `internal.gate1_published_source_receipt('${voiceAnswerId}')`)).toBe("1");
      await readCurrent();
      await downloadCurrent();
      expect(publicBodies).toHaveLength(2);

      if (terminalChange === "withdrawal") {
        const withdrawal = await service.from("consents").insert({
          respondent_id: "90500000-0000-4000-8000-000000000003",
          study_id: studyId, purpose: "researcher_access", granted: false,
          text_version: "fictional-retired-withdrawal-v1",
          created_at: new Date(Date.now() + 2000).toISOString(),
        });
        expect(withdrawal.error).toBeNull();
      } else {
        // Only the unshown voice supporter changes; the displayed typed quote stays valid.
        mutateDisposableReport("update public.transcripts set redacted_text = " +
          "'Fictional revised voice answer' " +
          `where answer_id = '${voiceAnswerId}'`);
        expect(runDisposableSql("select count(*) from " +
          `internal.gate1_published_source_receipt('${voiceAnswerId}')`)).toBe("0");
        expect(runDisposableSql("select count(*) from " +
          `internal.gate1_published_source_receipt('a9700000-0000-4000-8000-000000000004')`))
          .toBe("1");
      }
      const denied = await page.request.get(reportPath);
      expect(denied.status()).toBe(404);
      expect(denied.headers()["cache-control"]).toBe("private, no-store");
      expect(await denied.text()).not.toContain("Fictional displayed typed answer");
      const staleDownload = page.waitForEvent("download", { timeout: 1500 })
        .then(() => true, () => false);
      await panel.getByRole("button", {
        name: "Download themes and quotes CSV" }).click();
      await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
      expect(await staleDownload).toBe(false);
    });
});

async function seriousAxeViolations(page: import("@playwright/test").Page) {
  return page.locator("html").evaluate(async (root) => {
    const browserAxe = (window as unknown as { axe: typeof axe }).axe;
    const results = await browserAxe.run(root, { runOnly: { type: "tag",
      values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return results.violations.filter((item) => item.impact === "serious"
      || item.impact === "critical").map((item) => ({ id: item.id,
      targets: item.nodes.map((node) => node.target) }));
  });
}
