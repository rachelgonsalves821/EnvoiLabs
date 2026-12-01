import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";
import { expect, test, type Browser, type Page, type Response } from "@playwright/test";
import { deliveredEmail, localService, loopbackOrigin, totp, useDefaultTemplate } from
  "./support/disposable-auth";

const studyId = "90600000-0000-4000-8000-000000000001";
const organizationId = "90100000-0000-4000-8000-000000000001";
const reportRespondentId = "90500000-0000-4000-8000-000000000001";
const sessionId = "a97a0000-0000-4000-8000-000000000001";
const inviteId = "a97a0000-0000-4000-8000-000000000002";
const questionId = "a97a0000-0000-4000-8000-000000000003";
const turnId = "a97a0000-0000-4000-8000-000000000004";
const probeId = "a97a0000-0000-4000-8000-000000000005";
const nextQuestion = { id: questionId, text: "What would you change next time?" };
const probe = { turnId, probeId, text: "What made the wait matter?" };

function session(probePending: boolean, currentProbe: typeof probe | null) {
  return { sessionId, progress: { sessionId, currentQuestion: 2,
    coreQuestionCount: 4, rewardCents: 400 }, nextQuestion, probePending,
  currentProbe, expiresAt: new Date(Date.now() + 60_000).toISOString() };
}

async function respondentPage(browser: Browser, origin: string,
  email = `gate3-full-respondent-${randomUUID()}@example.test`) {
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.goto("/r/signup");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("checkbox", { name: /18 or older/ }).check();
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  const link = await deliveredEmail(page, email, origin, "/api/respondent/auth/callback");
  await page.goto(link.href);
  await expect(page).toHaveURL(origin + "/r/status");
  return { context, page };
}

async function researcherPage(browser: Browser, origin: string) {
  const service = localService();
  const email = `gate3-full-researcher-${randomUUID()}@example.test`;
  const created = await service.auth.admin.createUser({ email,
    email_confirm: !useDefaultTemplate });
  if (created.error || !created.data.user) throw new Error("Fictional researcher creation failed.");
  const membership = await service.from("researchers").insert({
    auth_user_id: created.data.user.id, organization_id: organizationId,
    terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
  });
  expect(membership.error).toBeNull();
  const context = await browser.newContext({ baseURL: origin, acceptDownloads: true });
  const page = await context.newPage();
  await page.goto("/app/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send sign-in link" }).click();
  const link = await deliveredEmail(page, email, origin, "/api/researcher/auth/callback");
  await page.goto(link.href);
  await expect(page).toHaveURL(/\/app\/mfa$/);
  return { context, page, service };
}

async function completeMfa(page: Page) {
  await page.getByRole("button", { name: "Show setup key" }).click();
  const secret = (await page.locator("main code").textContent())?.trim();
  if (!secret) throw new Error("Fictional authenticator key missing.");
  await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test.describe("Gate 3 fictional signed-in journey", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
    || process.env.ENVOI_GATE3_FULL_FIXTURE !== "1"
    || process.env.ENVOI_GATE5_REPORT_FIXTURE !== "1",
  "Requires a fresh disposable Auth/database and qualified fictional report seed.");
  test.skip(({ browserName }) => browserName !== "chromium",
    "The disposable signed-in fixture currently runs in Chromium.");
  test.describe.configure({ retries: 0 });

  test("probe shown, no-probe next, AAL2 report and revoked fresh CSV",
    async ({ browser, baseURL }) => {
      test.setTimeout(180_000);
      const origin = loopbackOrigin(baseURL);
      const respondent = await respondentPage(browser, origin);
      try {
        let reads = 0;
        let answers = 0;
        let releaseProbeRead: () => void = () => {};
        const probeReadGate = new Promise<void>((resolve) => {
          releaseProbeRead = resolve;
        });
        const shown: Array<Record<string, unknown>> = [];
        await respondent.page.route("**/api/respondent/sessions/start", async (route) => {
          reads++;
          if (reads === 2) await probeReadGate;
          const state = answers === 0
            ? session(reads === 1, reads === 1 ? null : probe)
            : session(reads === 3, null);
          await route.fulfill({ status: 200, json: state });
        });
        await respondent.page.route("**/api/respondent/probes/shown", async (route) => {
          const posted = route.request().postDataJSON() as Record<string, unknown>;
          shown.push(posted);
          await route.fulfill({ status: 200, json: { status: "recorded" } });
        });
        await respondent.page.route("**/api/respondent/probes/answer", async (route) => {
          const posted = route.request().postDataJSON() as { answerId: string };
          answers++;
          const now = new Date().toISOString();
          await route.fulfill({ status: 200, json: { answer: {
            id: posted.answerId, sessionId, guideQuestionId: questionId,
            kind: "text", probeId, durationMs: null, sequence: 2,
            createdAt: now, updatedAt: now,
          } } });
        });
        await respondent.page.goto(`/r/interviews/${inviteId}`);
        await expect(respondent.page.getByRole("heading", {
          name: "Preparing this follow-up…" })).toBeVisible();
        releaseProbeRead();
        const probeHeading = respondent.page.getByRole("heading", { name: probe.text });
        await expect(probeHeading).toBeVisible();
        await expect(probeHeading).toBeFocused();
        await expect.poll(() => shown.length).toBe(1);
        expect(shown[0]).toMatchObject({ sessionId, turnId, probeId });
        expect(shown[0]?.browserClockOriginId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        expect(shown[0]?.browserRenderedAtMs).toEqual(expect.any(Number));
        await expect(respondent.page.getByRole("button", { name: "Save answer" }))
          .toBeEnabled();
        await respondent.page.getByLabel("Type your answer").fill("A shorter wait mattered.");
        await respondent.page.getByRole("button", { name: "Save answer" }).click();
        await expect(respondent.page.getByRole("heading", {
          name: nextQuestion.text })).toBeVisible();
        await expect(probeHeading).toHaveCount(0);
        expect(answers).toBe(1);
        expect(reads).toBeGreaterThanOrEqual(4);
        expect(shown).toHaveLength(1);
      } finally { await respondent.context.close(); }

      const researcher = await researcherPage(browser, origin);
      try {
        const reportPath = `/api/researcher/studies/${studyId}/report`;
        const preMfa = await researcher.page.request.get(reportPath);
        expect(preMfa.status()).toBe(403);
        expect(preMfa.headers()["cache-control"]).toBe("private, no-store");
        await completeMfa(researcher.page);
        const current = await researcher.page.request.get(reportPath);
        expect(current.status()).toBe(200);
        expect(current.headers()["cache-control"]).toBe("private, no-store");
        const report = await current.json();
        expect(report.studyId).toBe(studyId);
        expect(report.summary.version).toBe(2);
        const quote = report.summary.themes[0].supportingQuotes[0];
        expect(report.summary.themes[0]).toMatchObject({ count: 1, total: 10,
          confidence: "low" });
        expect(quote).toMatchObject({ studyId, exactText: "ordered soup",
          startChar: 4, endChar: 16 });
        expect(quote.sourceVersion).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        await researcher.page.goto(`/app/studies/${studyId}`);
        const panel = researcher.page.getByRole("region", { name: "Research report" });
        await expect(panel.locator("blockquote").filter({ hasText: "ordered soup" }))
          .toBeVisible();
        const action = panel.getByRole("button", {
          name: "Download themes and quotes CSV" });
        const download = researcher.page.waitForEvent("download");
        await action.click();
        const stream = await (await download).createReadStream();
        expect(stream).not.toBeNull();
        const csv = await text(stream!);
        expect(csv).toContain("ordered soup");
        expect(csv).toContain('"1","10","low","supporting","ordered soup"');
        expect(csv).toContain(quote.transcriptId);
        expect(csv).toContain(quote.sourceVersion);
        expect(csv).not.toMatch(/private model|private fictional reason|raw audio/i);
        const withdrawal = await researcher.service.from("consents").insert({
          respondent_id: reportRespondentId, study_id: studyId,
          purpose: "researcher_access", granted: false,
          text_version: "fictional-gate3-full-withdrawal-v1",
          created_at: new Date(Date.now() + 2000).toISOString(),
        });
        expect(withdrawal.error).toBeNull();
        const denied = await researcher.page.request.get(reportPath);
        expect(denied.status()).toBe(404);
        expect(denied.headers()["cache-control"]).toBe("private, no-store");
        expect(await denied.text()).not.toContain("ordered soup");
        const staleDownload = researcher.page.waitForEvent("download", { timeout: 1500 })
          .then(() => true, () => false);
        await action.click();
        await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
        expect(await staleDownload).toBe(false);
      } finally { await researcher.context.close(); }
    });

  test("an aborted old-turn read cannot show or acknowledge a stale probe",
    async ({ browser, baseURL }) => {
      test.setTimeout(90_000);
      const respondent = await respondentPage(browser, loopbackOrigin(baseURL));
      try {
        let reads = 0;
        let releaseOld: () => void = () => {};
        let oldReadStarted: () => void = () => {};
        let oldReadFinished: () => void = () => {};
        const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
        const oldStarted = new Promise<void>((resolve) => { oldReadStarted = resolve; });
        const oldFinished = new Promise<void>((resolve) => { oldReadFinished = resolve; });
        let shownCalls = 0;
        await respondent.page.route("**/api/respondent/sessions/start", async (route) => {
          reads++;
          if (reads === 2) {
            oldReadStarted();
            await oldGate;
            try { await route.fulfill({ status: 200, json: session(false, probe) }); }
            catch { /* The browser has aborted this obsolete read. */ }
            oldReadFinished();
            return;
          }
          await route.fulfill({ status: 200, json: session(reads === 1, null) });
        });
        await respondent.page.route("**/api/respondent/probes/shown", async (route) => {
          shownCalls++;
          await route.fulfill({ status: 409, json: { ok: false } });
        });
        await respondent.page.goto(`/r/interviews/${inviteId}`);
        await expect(respondent.page.getByRole("heading", {
          name: "Preparing this follow-up…" })).toBeVisible();
        await oldStarted;
        await respondent.page.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange")));
        await expect(respondent.page.getByRole("heading", {
          name: nextQuestion.text })).toBeVisible();
        releaseOld();
        await oldFinished;
        await expect(respondent.page.getByRole("heading", { name: probe.text }))
          .toHaveCount(0);
        expect(shownCalls).toBe(0);
        expect(reads).toBeGreaterThanOrEqual(3);
      } finally { await respondent.context.close(); }
    });
});

test("a saved core answer advances after a disabled probe clock response",
  async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium" || process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
      || process.env.ENVOI_GATE3_MIXED_CLOCK_FIXTURE !== "1",
    "Requires disposable Auth and a pinned clock-enabled fictional browser build.");
    test.setTimeout(45_000);
    const respondent = await respondentPage(browser, loopbackOrigin(baseURL));
    try {
      const following = { id: "a97a0000-0000-4000-8000-000000000006",
        text: "What else did you consider?" };
      let reads = 0;
      let savedAnswerId = "";
      await respondent.page.route("**/api/respondent/sessions/start", async (route) => {
        reads++;
        const current = session(false, null);
        await route.fulfill({ status: 200, json: reads === 1 ? current : {
          ...current, nextQuestion: following,
          progress: { ...current.progress, currentQuestion: 3 },
        } });
      });
      await respondent.page.route("**/api/respondent/answers/record", async (route) => {
        const input = route.request().postDataJSON() as { answerId: string };
        savedAnswerId = input.answerId;
        const now = new Date().toISOString();
        await route.fulfill({ status: 200, json: { answer: {
          id: input.answerId, sessionId, guideQuestionId: questionId,
          kind: "text", probeId: null, durationMs: null, sequence: 2,
          createdAt: now, updatedAt: now,
        } } });
      });
      let clockCalls = 0;
      await respondent.page.route("**/api/respondent/probes/upload-clock", async (route) => {
        clockCalls++;
        await route.fulfill({ status: 404, json: { ok: false } });
      });
      await respondent.page.goto(`/r/interviews/${inviteId}`);
      await expect(respondent.page.getByRole("heading", { name: nextQuestion.text })).toBeVisible();
      await respondent.page.getByLabel("Type your answer").fill("A fictional saved answer.");
      const recorded = respondent.page.waitForResponse((response) =>
        response.url().endsWith("/api/respondent/answers/record"));
      const clock = respondent.page.waitForResponse((response) =>
        response.url().endsWith("/api/respondent/probes/upload-clock"));
      const selected = respondent.page.waitForResponse((response) =>
        response.url().endsWith("/api/respondent/sessions/start") && reads > 1);
      await respondent.page.getByRole("button", { name: "Save answer" }).click();
      const saved = await recorded;
      expect(saved.status()).toBe(200);
      expect((await saved.json()).answer).toMatchObject({ id: savedAnswerId,
        sessionId, guideQuestionId: questionId, probeId: null });
      expect((await clock).status()).toBe(404);
      const next = await selected;
      expect(next.status()).toBe(200);
      expect(await next.json()).toMatchObject({ nextQuestion: following,
        currentProbe: null, probePending: false });
      await expect(respondent.page.getByRole("heading", { name: following.text })).toBeVisible();
      expect(savedAnswerId).toMatch(/^[0-9a-f-]{36}$/i);
      expect(clockCalls).toBe(1);
      expect(reads).toBeGreaterThanOrEqual(2);
    } finally { await respondent.context.close(); }
  });

test("a fictional probe committed after five seconds is still shown by pending polling",
  async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium" || process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
      || process.env.ENVOI_GATE3_LATE_PROBE_FIXTURE !== "1",
    "Requires disposable Auth; session reads and probe decision are intercepted.");
    test.setTimeout(30_000);
    const respondent = await respondentPage(browser, loopbackOrigin(baseURL));
    try {
      let committed = false;
      let reads = 0;
      let shown = 0;
      await respondent.page.route("**/api/respondent/sessions/start", async (route) => {
        reads++;
        await route.fulfill({ status: 200,
          json: session(!committed, committed ? probe : null) });
      });
      await respondent.page.route("**/api/respondent/probes/shown", async (route) => {
        shown++;
        await route.fulfill({ status: 200, json: { status: "recorded" } });
      });
      await respondent.page.goto(`/r/interviews/${inviteId}`);
      await expect(respondent.page.getByRole("heading", {
        name: "Preparing this follow-up…" })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await expect(respondent.page.getByRole("heading", {
        name: "Preparing this follow-up…" })).toBeVisible();
      expect(reads).toBeGreaterThan(2);
      expect(shown).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 500));
      committed = true; // Fictional decision near the six-second window.
      const heading = respondent.page.getByRole("heading", { name: probe.text });
      await expect(heading).toBeVisible({ timeout: 2_000 });
      await expect(heading).toBeFocused();
      await expect.poll(() => shown).toBe(1);
      expect(reads).toBeGreaterThan(3);
    } finally { await respondent.context.close(); }
  });

test("saved qualified answer reaches registered fixture worker and browser shown receipt",
  async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium",
      "The disposable causal fixture currently runs in Chromium.");
    test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
      || process.env.ENVOI_GATE3_CAUSAL_FIXTURE !== "1"
      || !process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL
      || !process.env.ENVOI_GATE3_CAUSAL_INVITE_ID,
    "Requires a fresh fictional current-question seed and the registered local fixture worker.");
    test.skip(process.env.ENVOI_GATE3_CAUSAL_EXPECTED_PROBE !== "What stood out most?",
      "The current local fixture provider must produce the pinned probe text.");
    test.skip(process.env.ENVOI_GATE3_CAUSAL_OUTCOME !== "probe"
      || process.env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME !== "probe",
    "The browser selector and local fixture provider must both select probe.");
    test.setTimeout(120_000);
    const origin = loopbackOrigin(baseURL);
    const respondent = await respondentPage(browser, origin,
      process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL!);
    try {
      const sessionReads: Array<Promise<{ status: number; probe: boolean;
        pending: boolean }>> = [];
      respondent.page.on("response", (response) => {
        if (response.request().method() !== "POST"
          || !response.url().endsWith("/api/respondent/sessions/start")) return;
        sessionReads.push(response.json().then((body: unknown) => {
          const value = body && typeof body === "object"
            ? body as Record<string, unknown> : {};
          return { status: response.status(), probe: value.currentProbe != null,
            pending: value.probePending === true };
        }).catch(() => ({ status: response.status(), probe: false, pending: false })));
      });
      await respondent.page.goto(`/r/interviews/${process.env.ENVOI_GATE3_CAUSAL_INVITE_ID}`);
      await expect(respondent.page.getByLabel("Type your answer")).toBeVisible();
      const saved = respondent.page.waitForRequest((request) =>
        request.method() === "POST" && request.url().endsWith("/api/respondent/answers/record"));
      const clockRequest = respondent.page.waitForRequest((request) =>
        request.method() === "POST"
        && request.url().endsWith("/api/respondent/probes/upload-clock"));
      const clock = respondent.page.waitForResponse((response) =>
        response.request().method() === "POST"
        && response.url().endsWith("/api/respondent/probes/upload-clock"));
      const shownResponses: Response[] = [];
      respondent.page.on("response", (response) => {
        if (response.request().method() === "POST"
          && response.url().endsWith("/api/respondent/probes/shown"))
          shownResponses.push(response);
      });
      await respondent.page.getByLabel("Type your answer")
        .fill("Fictional qualified answer about a slow queue.");
      await respondent.page.getByRole("button", { name: "Save answer" }).click();
      const answerId = (await saved).postDataJSON().answerId as string;
      expect(answerId).toMatch(/^[0-9a-f-]{36}$/i);
      const receipt = (await clockRequest).postDataJSON() as Record<string, unknown>;
      expect(receipt).toMatchObject({ answerId,
        browserUploadKind: "text_save_response" });
      expect(receipt.browserClockOriginId).toEqual(expect.any(String));
      expect(receipt.browserUploadConfirmedAtMs).toEqual(expect.any(Number));
      expect((await clock).status()).toBe(200);
      // A same-answer, same-page retry must retain one opportunity and decision.
      const duplicate = await respondent.page.request.post(
        "/api/respondent/probes/upload-clock", {
          data: receipt, headers: { Origin: origin },
        });
      expect([200, 503]).toContain(duplicate.status());
      expect(duplicate.headers()["cache-control"]).toBe("private, no-store");
      const probeHeading = respondent.page.getByRole("heading", {
        name: "What stood out most?" });
      try {
        await expect(probeHeading).toBeVisible();
      } catch (cause) {
        const reads = await Promise.all(sessionReads);
        const { data, error } = await localService().rpc(
          "read_gate3_probe_opportunity_snapshot", { supplied_study_id: studyId });
        const snapshot = data && typeof data === "object" && !Array.isArray(data)
          ? data as { recordedCount?: number; items?: Array<Record<string, unknown>> }
          : null;
        const matches = snapshot?.items?.filter((item) => item.answerId === answerId) ?? [];
        const item = matches[0];
        const outcomes = new Set(["no_probe", "error", "timeout"]);
        const deadline = item?.decisionDeadlineAt;
        const deadlineExpired = typeof deadline === "string"
          && Date.parse(deadline) <= Date.now();
        const category = error ? "snapshot_unavailable"
          : matches.length !== 1 ? "opportunity_missing_or_duplicate"
          : outcomes.has(String(item?.outcome)) ? "committed_next"
          : item?.outcome === "invalidated" || item?.outcome === "withheld"
            ? "stale_or_unqualified"
          : item?.outcome === "pending" && reads.some((read) => read.pending)
            ? "undecided_while_browser_polling"
          : item?.outcome === "pending_render" && reads.some((read) => read.probe)
            ? "browser_read_probe_but_did_not_render"
          : item?.outcome === "pending_render" ? "committed_probe_unreadable_or_not_polled"
          : "undecided_or_other";
        throw new Error(`Fictional probe not shown: ${JSON.stringify({ category,
          recordedCount: snapshot?.recordedCount, matchingCount: matches.length,
          outcome: item?.outcome, currentQualified: item?.currentQualified,
          currentTurn: item?.currentTurn, hasProbeId: typeof item?.probeId === "string",
          decidedAt: item?.decidedAt, renderOutcome: item?.renderOutcome,
          deadlineExpired, sessionReads: reads, pageVisible: await respondent.page.evaluate(
            () => document.visibilityState === "visible") })}`, { cause });
      }
      await expect(probeHeading).toBeFocused();
      await expect.poll(() => shownResponses.length).toBe(1);
      const shown = shownResponses[0]!;
      expect(shown.status()).toBe(200);
      expect(await shown.json()).toMatchObject({ status: "recorded" });
      const shownReceipt = shown.request().postDataJSON() as Record<string, unknown>;
      expect(shownReceipt.browserClockOriginId).toBe(receipt.browserClockOriginId);
      expect(shownReceipt.browserRenderedAtMs).toEqual(expect.any(Number));

      const service = localService();
      try { await expect.poll(async () => {
        const { data, error } = await service.rpc("read_gate3_probe_opportunity_snapshot", {
          supplied_study_id: studyId });
        if (error || !data || typeof data !== "object" || Array.isArray(data))
          return null;
        const snapshot = data as { recordedCount?: number;
          items?: Array<Record<string, unknown>> };
        const items = snapshot.items;
        const matching = items?.filter((item) => item.answerId === answerId);
        if (snapshot.recordedCount !== 1 || matching?.length !== 1) return null;
        const item = matching[0];
        return item?.outcome === "rendered" && item.currentTurn === true
          && item.browserMeasurementComparable === true
          && item.sessionId === shownReceipt.sessionId
          && item.turnId === shownReceipt.turnId
          && item.probeId === shownReceipt.probeId
          && item.browserClockOriginId === receipt.browserClockOriginId
          && item.browserUploadReceiptMs === receipt.browserUploadConfirmedAtMs
          && item.browserRenderedMs === shownReceipt.browserRenderedAtMs
          && typeof item.browserUploadReceiptMs === "number"
          && typeof item.browserRenderedMs === "number"
          && item.browserRenderedMs >= item.browserUploadReceiptMs
          && typeof item.probeId === "string";
      }, { timeout: 15_000 }).toBe(true); }
      catch (cause) {
        const { data, error } = await service.rpc("read_gate3_probe_opportunity_snapshot", {
          supplied_study_id: studyId });
        const snapshot = !error && data && typeof data === "object" && !Array.isArray(data)
          ? data as { recordedCount?: number; items?: Array<Record<string, unknown>> }
          : null;
        const matching = snapshot?.items?.filter((item) => item.answerId === answerId) ?? [];
        const item = matching[0];
        const uploadMs = item?.browserUploadReceiptMs;
        const renderMs = item?.browserRenderedMs;
        throw new Error(`Fictional shown snapshot mismatch: ${JSON.stringify({
          rpcErrorCode: error && typeof error === "object" && "code" in error
            && typeof error.code === "string" ? error.code : null,
          responseKind: data === null ? "null" : Array.isArray(data) ? "array"
            : typeof data,
          snapshotReadable: snapshot !== null, itemCount: snapshot?.items?.length ?? null,
          recordedCountOne: snapshot?.recordedCount === 1,
          exactAnswerOnce: matching.length === 1, outcomeRendered: item?.outcome === "rendered",
          currentQualified: item?.currentQualified === true,
          currentTurn: item?.currentTurn === true,
          comparable: item?.browserMeasurementComparable === true,
          sessionMatch: item?.sessionId === shownReceipt.sessionId,
          turnMatch: item?.turnId === shownReceipt.turnId,
          probeMatch: item?.probeId === shownReceipt.probeId,
          originMatch: item?.browserClockOriginId === receipt.browserClockOriginId,
          uploadMsMatch: uploadMs === receipt.browserUploadConfirmedAtMs,
          renderMsMatch: renderMs === shownReceipt.browserRenderedAtMs,
          validTimeOrder: typeof uploadMs === "number" && typeof renderMs === "number"
            && renderMs >= uploadMs,
        })}`, { cause });
      }
    } finally { await respondent.context.close(); }
  });

for (const terminalOutcome of ["no_probe", "error", "timeout"] as const)
test(`registered fixture ${terminalOutcome} advances without a shown probe`,
  async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium",
      "The disposable causal fixture currently runs in Chromium.");
    test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
      || process.env.ENVOI_GATE3_CAUSAL_FIXTURE !== "1"
      || process.env.ENVOI_GATE3_CAUSAL_OUTCOME !== terminalOutcome
      || process.env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME !== terminalOutcome
      || !process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL
      || !process.env.ENVOI_GATE3_CAUSAL_INVITE_ID
      || !process.env.ENVOI_GATE3_CAUSAL_NEXT_QUESTION,
    "Requires one fresh current-question seed and the selected local terminal fixture mode.");
    test.setTimeout(120_000);
    const respondent = await respondentPage(browser, loopbackOrigin(baseURL),
      process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL!);
    try {
      let shownRequests = 0;
      respondent.page.on("request", (request) => {
        if (request.method() === "POST"
          && request.url().endsWith("/api/respondent/probes/shown")) shownRequests++;
      });
      await respondent.page.goto(`/r/interviews/${process.env.ENVOI_GATE3_CAUSAL_INVITE_ID}`);
      await expect(respondent.page.getByLabel("Type your answer")).toBeVisible();
      const saved = respondent.page.waitForRequest((request) =>
        request.method() === "POST" && request.url().endsWith("/api/respondent/answers/record"));
      const clock = respondent.page.waitForResponse((response) =>
        response.request().method() === "POST"
        && response.url().endsWith("/api/respondent/probes/upload-clock"));
      await respondent.page.getByLabel("Type your answer")
        .fill("Fictional qualified answer for a terminal probe decision.");
      await respondent.page.getByRole("button", { name: "Save answer" }).click();
      const answerId = (await saved).postDataJSON().answerId as string;
      expect((await clock).status()).toBe(200);
      await expect(respondent.page.getByRole("heading", {
        name: process.env.ENVOI_GATE3_CAUSAL_NEXT_QUESTION! })).toBeVisible();
      expect(shownRequests).toBe(0);
      const service = localService();
      await expect.poll(async () => {
        const { data, error } = await service.rpc("read_gate3_probe_opportunity_snapshot", {
          supplied_study_id: studyId });
        if (error || !data || typeof data !== "object" || Array.isArray(data)) return false;
        const snapshot = data as { recordedCount?: number;
          items?: Array<Record<string, unknown>> };
        const matching = snapshot.items?.filter((item) => item.answerId === answerId);
        return snapshot.recordedCount === 1 && matching?.length === 1
          && matching[0]?.outcome === terminalOutcome
          && matching[0]?.renderOutcome === null
          && matching[0]?.browserMeasurementComparable === false;
      }, { timeout: 15_000 }).toBe(true);
      expect(shownRequests).toBe(0);
    } finally { await respondent.context.close(); }
  });

test("the saved qualified answer becomes this study’s current report evidence",
  async ({ browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium",
      "The disposable same-source fixture currently runs in Chromium.");
    test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1"
      || process.env.ENVOI_GATE3_CAUSAL_FIXTURE !== "1"
      || process.env.ENVOI_GATE3_SAME_SOURCE_REPORT_FIXTURE !== "1"
      || process.env.ENVOI_GATE3_CAUSAL_OUTCOME !== "no_probe"
      || process.env.ENVOI_GATE3_PROBE_FIXTURE_OUTCOME !== "no_probe"
      || !process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL
      || !process.env.ENVOI_GATE3_CAUSAL_INVITE_ID,
    "Requires the separate, guarded ten-complete publisher fixture on a fresh local stack.");
    test.setTimeout(180_000);
    const origin = loopbackOrigin(baseURL);
    const respondent = await respondentPage(browser, origin,
      process.env.ENVOI_GATE3_CAUSAL_RESPONDENT_EMAIL!);
    let answerId: string;
    try {
      await respondent.page.goto(`/r/interviews/${process.env.ENVOI_GATE3_CAUSAL_INVITE_ID}`);
      await expect(respondent.page.getByLabel("Type your answer")).toBeVisible();
      const saved = respondent.page.waitForRequest((request) =>
        request.method() === "POST" && request.url().endsWith("/api/respondent/answers/record"));
      const clock = respondent.page.waitForResponse((response) =>
        response.request().method() === "POST"
        && response.url().endsWith("/api/respondent/probes/upload-clock"));
      await respondent.page.getByLabel("Type your answer")
        .fill("Fictional source answer about a slow queue.");
      await respondent.page.getByRole("button", { name: "Save answer" }).click();
      answerId = (await saved).postDataJSON().answerId as string;
      expect((await clock).status()).toBe(200);
      await expect(respondent.page.getByRole("heading", {
        name: "What did you compare?" })).toBeVisible();
    } finally { await respondent.context.close(); }

    const service = localService();
    await expect.poll(async () => {
      const { data, error } = await service.from("transcripts")
        .select("redacted_text,redacted_source_version").eq("answer_id", answerId).maybeSingle();
      return !error && typeof data?.redacted_text === "string"
        && typeof data?.redacted_source_version === "string";
    }, { timeout: 30_000 }).toBe(true);
    // This RPC exists only in Gate 2's future disposable seed; it must run the
    // independent reviewer receipts and locked publisher for this exact answer.
    const { data: rawBound, error: publicationError } = await service.rpc(
      "fixture_publish_gate3_current_answer_report", { supplied_answer_id: answerId });
    expect(publicationError).toBeNull();
    expect(rawBound).toEqual(expect.objectContaining({ answerId, studyId }));
    const bound = rawBound as { reportId: string; answerId: string; studyId: string;
      respondentId: string; transcriptId: string; sourceVersion: string;
      startChar: number; endChar: number; exactText: string };
    const { data: source, error: sourceError } = await service.from("transcripts")
      .select("redacted_text,redacted_source_version")
      .eq("id", bound.transcriptId).maybeSingle();
    expect(sourceError).toBeNull();
    expect(source?.redacted_source_version).toBe(bound.sourceVersion);
    expect(Array.from(source?.redacted_text ?? "")
      .slice(bound.startChar, bound.endChar).join("")).toBe(bound.exactText);

    const researcher = await researcherPage(browser, origin);
    try {
      const reportPath = `/api/researcher/studies/${studyId}/report`;
      expect((await researcher.page.request.get(reportPath)).status()).toBe(403);
      await completeMfa(researcher.page);
      const current = await researcher.page.request.get(reportPath);
      expect(current.status()).toBe(200);
      expect(current.headers()["cache-control"]).toBe("private, no-store");
      const report = await current.json();
      expect(report).toMatchObject({ reportId: bound.reportId, studyId });
      const theme = report.summary.themes[0];
      expect(theme).toMatchObject({ count: 1, total: 10, confidence: "low" });
      expect(theme.supportingQuotes).toContainEqual(expect.objectContaining({
        studyId, transcriptId: bound.transcriptId, sourceVersion: bound.sourceVersion,
        startChar: bound.startChar, endChar: bound.endChar, exactText: bound.exactText,
      }));
      await researcher.page.goto(`/app/studies/${studyId}`);
      const panel = researcher.page.getByRole("region", { name: "Research report" });
      await expect(panel.locator("blockquote").filter({ hasText: bound.exactText }))
        .toBeVisible();
      const action = panel.getByRole("button", { name: "Download themes and quotes CSV" });
      const download = researcher.page.waitForEvent("download");
      await action.click();
      const stream = await (await download).createReadStream();
      expect(stream).not.toBeNull();
      const csv = await text(stream!);
      expect(csv).toContain(`"${bound.transcriptId}","${bound.sourceVersion}",` +
        `"${bound.startChar}","${bound.endChar}"`);
      expect(csv).toContain(bound.exactText);

      const withdrawal = await researcher.service.from("consents").insert({
        respondent_id: bound.respondentId, study_id: studyId,
        purpose: "researcher_access", granted: false,
        text_version: "fictional-same-source-withdrawal-v1",
        created_at: new Date(Date.now() + 2000).toISOString(),
      });
      expect(withdrawal.error).toBeNull();
      const denied = await researcher.page.request.get(reportPath);
      expect(denied.status()).toBe(404);
      expect(denied.headers()["cache-control"]).toBe("private, no-store");
      expect(await denied.text()).not.toContain(bound.exactText);
      const staleDownload = researcher.page.waitForEvent("download", { timeout: 1500 })
        .then(() => true, () => false);
      await action.click();
      await expect(panel.getByText("The report is currently unavailable.")).toBeVisible();
      expect(await staleDownload).toBe(false);
    } finally { await researcher.context.close(); }
  });
