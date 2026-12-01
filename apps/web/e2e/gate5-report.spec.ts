import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { text } from "node:stream/consumers";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { deliveredEmail, localService, loopbackOrigin, totp } from "./support/disposable-auth";

const studyId = "90600000-0000-4000-8000-000000000001";
const organizationId = "90100000-0000-4000-8000-000000000001";
const reportId = "a9700000-0000-4000-8000-000000000006";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scenarios = ["withdrawal", "reredaction", "deletion", "newest-withheld",
  "reviewer-membership"] as const;

function mutateDisposableReport(sql: string) {
  const container = process.env.ENVOI_GATE5_MOUNTED_DB_CONTAINER;
  const endpoint = loopbackOrigin(process.env.SUPABASE_URL);
  if (!/^supabase_db_gate5-auth-[0-9a-f]{8}$/.test(container ?? "") ||
    !/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(endpoint))
    throw new Error("Refusing report mutation outside the disposable loopback stack");
  return execFileSync("docker", ["exec", container!, "psql", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-c", sql],
  { encoding: "utf8", stdio: "pipe" }).trim();
}

function assertDirectReportDenied(role: "anon" | "authenticated",
  userId?: string, aal: "aal1" | "aal2" = "aal1") {
  if (userId && !uuid.test(userId)) throw new Error("Invalid fictional auth subject");
  const claims = role === "anon" ? "{}" : JSON.stringify({
    sub: userId, role: "authenticated", aal,
  });
  const receipt = mutateDisposableReport(`begin;
    set local role ${role};
    set local request.jwt.claims = '${claims}';
    do $$ declare payload jsonb; matches bigint; begin
      begin
        select public.read_gate3_current_qualified_report('${studyId}'::uuid)
          into payload;
        if payload is not null then raise exception 'direct RPC exposed report'; end if;
      exception when insufficient_privilege then null; end;
      begin
        select count(*) into matches from research.reports
          where id = '${reportId}'::uuid;
        if matches <> 0 then raise exception 'qualified view exposed report'; end if;
      exception when insufficient_privilege then null; end;
      begin
        select count(*) into matches from public.reports
          where id = '${reportId}'::uuid;
        if matches <> 0 then raise exception 'report table exposed row'; end if;
      exception when insufficient_privilege then null; end;
    end $$;
    rollback;
    select 'denied';`);
  expect(receipt).toContain("denied");
}

async function signInResearcher(browser: Browser, origin: string, orgId: string) {
  const db = localService();
  const email = `gate5-report-${randomUUID()}@example.test`;
  const user = await db.auth.admin.createUser({ email, email_confirm: true });
  if (user.error || !user.data.user) throw new Error("Fictional researcher setup failed");
  const researcher = await db.from("researchers").insert({
    auth_user_id: user.data.user.id, organization_id: orgId,
    terms_version: "fictional-report-test", terms_accepted_at: new Date().toISOString(),
  });
  if (researcher.error) throw new Error("Fictional researcher membership failed");
  const context = await browser.newContext({ baseURL: origin, acceptDownloads: true });
  const page = await context.newPage();
  await page.goto("/app/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send sign-in link" }).click();
  const link = await deliveredEmail(page, email, origin, "/api/researcher/auth/callback");
  await page.goto(link.href);
  await expect(page).toHaveURL(/\/app\/mfa$/);
  return { page, context, userId: user.data.user.id };
}

async function completeMfa(page: Page) {
  await page.getByRole("button", { name: "Show setup key" }).click();
  const secret = (await page.locator("main code").textContent())?.trim();
  if (!secret) throw new Error("Fictional MFA setup key missing");
  await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "New study" })).toBeVisible();
}

test.describe("Gate 5 mounted current-qualified report", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
    process.env.ENVOI_GATE5_REPORT_FIXTURE !== "1",
  "Requires isolated local Auth and the fictional nonempty report SQL fixture.");
  test.skip(({ browserName }) => browserName !== "chromium", "Disposable Chromium Auth run.");

  for (const scenario of scenarios) test(`${scenario === "deletion" ?
    "respondent-status suppression" : scenario} withholds current report and fresh CSV`,
    async ({ browser, baseURL }) => {
    test.skip(process.env.ENVOI_GATE5_REPORT_SCENARIO !== scenario,
      "Choose one fresh disposable report mutation per run.");
    test.setTimeout(180_000);
    const origin = loopbackOrigin(baseURL);
    const db = localService();
    const owner = await signInResearcher(browser, origin, organizationId);
    try {
      const route = `/api/researcher/studies/${studyId}/report`;
      assertDirectReportDenied("anon");
      const anonymous = await browser.newContext({ baseURL: origin });
      try {
        const guest = await anonymous.newPage();
        const guestRead = await guest.request.get(route);
        expect(guestRead.status()).toBe(403);
        expect(guestRead.headers()["cache-control"]).toBe("private, no-store");
        expect(await guestRead.text()).not.toContain("ordered soup");
        await guest.goto(`/app/studies/${studyId}`);
        await expect(guest).toHaveURL(/\/app\/sign-in/);
        await expect(guest.getByText("ordered soup", { exact: true })).toHaveCount(0);
        await expect(guest.getByRole("button", { name: "Download themes and quotes CSV" }))
          .toHaveCount(0);
      } finally { await anonymous.close(); }
      assertDirectReportDenied("authenticated", owner.userId);
      const preMfa = await owner.page.request.get(route);
      expect(preMfa.status()).toBe(403);
      expect(preMfa.headers()["cache-control"]).toBe("private, no-store");
      await owner.page.goto(`/app/studies/${studyId}`);
      await expect(owner.page).toHaveURL(/\/app\/mfa$/);
      await expect(owner.page.getByText("ordered soup", { exact: true })).toHaveCount(0);
      await expect(owner.page.getByRole("button", { name: "Download themes and quotes CSV" }))
        .toHaveCount(0);
      await completeMfa(owner.page);
      const ready = await owner.page.request.get(route);
      expect(ready.status()).toBe(200);
      expect(ready.headers()["cache-control"]).toBe("private, no-store");
      const payload = await ready.json();
      expect(payload.summary.themes).toHaveLength(1);
      expect(payload.summary.themes[0]).toMatchObject({ count: 1, total: 10,
        confidence: "low" });
      expect(payload.summary.themes[0].supportingQuotes[0].exactText).toBe("ordered soup");
      expect(payload.summary.hypotheses).toEqual([]);
      expect(JSON.stringify(payload)).not.toContain("Private fictional reason");

      const otherOrg = await db.from("organizations").insert({
        name: "Other fictional report organization",
      }).select("id").single();
      if (otherOrg.error || !otherOrg.data) throw new Error("Other organization setup failed");
      const other = await signInResearcher(browser, origin, otherOrg.data.id);
      try {
        await completeMfa(other.page);
        assertDirectReportDenied("authenticated", other.userId, "aal2");
        const denied = await other.page.request.get(route);
        expect(denied.status()).toBe(403);
        expect(denied.headers()["cache-control"]).toBe("private, no-store");
        await other.page.goto(`/app/studies/${studyId}`);
        await expect(other.page.getByText("ordered soup", { exact: true })).toHaveCount(0);
        await expect(other.page.getByRole("button", { name: "Download themes and quotes CSV" }))
          .toHaveCount(0);
      } finally { await other.context.close(); }

      await owner.page.goto(`/app/studies/${studyId}`);
      await expect(owner.page.getByRole("heading", { name: "Research report" })).toBeVisible();
      await expect(owner.page.getByText("One fictional soup order")).toBeVisible();
      await expect(owner.page.getByText("1 of 10 respondents · low confidence"))
        .toBeVisible();
      await expect(owner.page.getByText("ordered soup", { exact: true })).toBeVisible();
      const downloadPromise = owner.page.waitForEvent("download");
      await owner.page.getByRole("button", { name: "Download themes and quotes CSV" }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe("envoi-labs-themes-and-quotes.csv");
      const stream = await download.createReadStream();
      expect(stream).not.toBeNull();
      const csv = await text(stream!);
      expect(csv).toContain('"1","10","low","supporting","ordered soup"');
      expect(csv).not.toContain("Private fictional reason");

      if (scenario === "withdrawal") {
        const revoked = await db.from("consents").insert({
          respondent_id: "90500000-0000-4000-8000-000000000001",
          purpose: "researcher_access", granted: false,
          text_version: "fictional-withdrawal",
          created_at: new Date(Date.now() + 2000).toISOString(),
        }).select("id");
        if (revoked.error) throw new Error("Fictional consent withdrawal failed");
        expect(revoked.data).toHaveLength(1);
      } else if (scenario === "reredaction") {
        expect(mutateDisposableReport("with changed as (update public.transcripts " +
          "set redacted_text = 'A current fictional answer.' " +
          "where id = 'a9700000-0000-4000-8000-000000000005' returning id) " +
          "select count(*) from changed")).toBe("1");
      } else if (scenario === "deletion") {
        // Status suppression is a current-read check, not physical erasure.
        expect(mutateDisposableReport("with changed as (update public.respondents " +
          "set status = 'deleted' where id = " +
          "'90500000-0000-4000-8000-000000000001' returning id) " +
          "select count(*) from changed")).toBe("1");
      } else if (scenario === "newest-withheld") {
        expect(mutateDisposableReport("with changed as (insert into public.reports " +
          "(id, study_id, version, state, summary_json) values " +
          "('a9700000-0000-4000-8000-000000000099', " +
          "'90600000-0000-4000-8000-000000000001', 2, 'ready', " +
          "'{\"raw\":\"newer withheld fictional report\"}'::jsonb) returning id) " +
          "select count(*) from changed")).toBe("1");
      } else {
        expect(mutateDisposableReport("with changed as (delete from public.researchers " +
          "where auth_user_id = '" + owner.userId + "'::uuid returning id) " +
          "select count(*) from changed")).toBe("1");
      }
      const denied = await owner.page.request.get(route);
      if (scenario === "withdrawal" || scenario === "reviewer-membership")
        assertDirectReportDenied("authenticated", owner.userId, "aal2");
      expect(denied.status()).toBe(scenario === "reviewer-membership" ? 403 : 404);
      expect(denied.headers()["cache-control"]).toBe("private, no-store");
      expect(await denied.text()).not.toContain("ordered soup");
      const unexpectedDownload = owner.page.waitForEvent("download", { timeout: 2000 })
        .then(() => true, () => false);
      const deniedExport = owner.page.waitForResponse((response) =>
        response.url().endsWith(route));
      await owner.page.getByRole("button", { name: "Download themes and quotes CSV" }).click();
      const exportResponse = await deniedExport;
      expect(exportResponse.status()).toBe(scenario === "reviewer-membership" ? 403 : 404);
      expect(exportResponse.headers()["cache-control"]).toBe("private, no-store");
      expect(await unexpectedDownload).toBe(false);
      await expect(owner.page.getByText("The report is currently unavailable.")).toBeVisible();
      await expect(owner.page.getByText("ordered soup", { exact: true })).toHaveCount(0);
      await owner.page.reload();
      await expect(owner.page.getByText("ordered soup", { exact: true })).toHaveCount(0);
      await expect(owner.page.getByRole("button", { name: "Download themes and quotes CSV" }))
        .toHaveCount(0);
    } finally { await owner.context.close(); }
  });
});
