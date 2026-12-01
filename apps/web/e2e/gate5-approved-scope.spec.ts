import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { prepareStudyCheckout, type CheckoutSession } from "@envoi-labs/services/checkout";
import { reconcilePaidStudyLaunch } from "@envoi-labs/services/paid-study";
import type { Database } from "../../../packages/db/src/database.generated";
import { createGate2CheckoutDatabase } from "../server/platform/gate2-checkout-db";
import { createGate2PaidStudyDatabase } from "../server/platform/gate2-paid-study-db";
import { deliveredEmail, localService, loopbackOrigin, totp, useDefaultTemplate } from
  "./support/disposable-auth";
import { assertJoinedReviewedReport, type JoinedReviewedReceipt } from
  "./support/gate5-joined-report-assertions";
import { assertJoinedReferralVesting } from "./support/gate5-joined-referral";

const questions = [
  "What prompted your last food order?",
  "Which options did you compare?",
  "What helped you decide?",
  "What would you change next time?",
  "What would make ordering easier?",
];
const decisionQuestion = "How do meal ordering options affect confidence?";
const hypothesis = "A clear meal choice reduces hesitation.";

test.describe("provisional signed-in marketplace scope approval", () => {
  test.skip(process.env.ENVOI_GATE5_SCOPE_APPROVAL_FIXTURE !== "1"
    || process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1",
  "Requires a fresh disposable Gate 2 scope-approval source and local Auth stack.");
  test.skip(({ browserName }) => browserName !== "chromium",
    "The guarded first slice uses signed-in desktop Chromium.");

  test("AAL2 current draft approval, feasibility and fictional Checkout display", async ({ page, baseURL, browser }) => {
    test.setTimeout(process.env.ENVOI_GATE5_JOINED_REPORT_FIXTURE === "1"
      ? 1_200_000 : 300_000);
    const origin = loopbackOrigin(baseURL);
    const alternate = process.env.ENVOI_GATE5_ALT_SCOPE === "1";
    if ((alternate && (process.env.SUPABASE_URL !== "http://127.0.0.1:55721" ||
        origin !== "http://127.0.0.1:55700" ||
        process.env.ENVOI_GATE5_JOINED_SCOPE_FIXTURE)) ||
      (!alternate && process.env.SUPABASE_URL !== "http://127.0.0.1:54321") ||
      (process.env.ENVOI_GATE5_ALT_SCOPE && !alternate)
      || process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true"
      || process.env.STRIPE_SECRET_KEY || process.env.TREMENDOUS_TEST_API_KEY
      || process.env.VERCEL_ENV) {
      throw new Error("The provisional scope fixture requires only local Auth and no payment provider.");
    }

    const service = localService();
    const email = `gate5-scope-${randomUUID()}@example.test`;
    const account = await service.auth.admin.createUser({ email,
      email_confirm: !useDefaultTemplate });
    if (account.error || !account.data.user) throw new Error("Fictional researcher Auth setup failed.");
    const organization = await service.from("organizations").insert({
      name: "Fictional approved scope fixture",
    }).select("id").single();
    if (organization.error || !organization.data) throw new Error("Fictional organization setup failed.");
    const membership = await service.from("researchers").insert({
      auth_user_id: account.data.user.id, organization_id: organization.data.id,
      terms_version: "fictional-scope-test", terms_accepted_at: new Date().toISOString(),
    }).select("id").single();
    expect(membership.error).toBeNull();
    if (!membership.data) throw new Error("Fictional researcher membership missing.");

    const fictionalProfiles = Array.from({ length: 10 }, (_, index) =>
      `gate5-scope-profile-${index}-${randomUUID()}@example.test`);
    const respondentIdsFromProfiles: string[] = [];
    for (const profileEmail of fictionalProfiles) {
      const user = await service.auth.admin.createUser({ email: profileEmail,
        email_confirm: true });
      if (user.error || !user.data.user) throw new Error("Fictional profile Auth setup failed.");
      const profile = await service.rpc("provision_email_respondent", {
        supplied_user_id: user.data.user.id,
      });
      if (profile.error || !profile.data) throw new Error("Fictional profile setup failed.");
      const respondent_id = profile.data as string;
      respondentIdsFromProfiles.push(respondent_id);
      const attributes = await service.from("profile_attributes").insert([
        ["age_range", "25-34"], ["gender", "undisclosed"],
        ["student_year", "not_student"], ["lives_on_campus", false],
        ["online_shopping_frequency", "weekly"], ["region_zip", "02139"],
        ["food_orders_per_week", 2], ["interests", ["Food and drink"]],
      ].map(([key, value_json]) => ({ respondent_id, key, value_json,
        source: "signup" })));
      expect(attributes.error).toBeNull();
      const consent = await service.from("consents").insert([
        "retention", "researcher_access",
      ].map((purpose) => ({ respondent_id, purpose, granted: true,
        text_version: "fictional-scope-test" })));
      expect(consent.error).toBeNull();
    }

    await page.goto("/app/sign-in");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send sign-in link" }).click();
    const link = await deliveredEmail(page, email, origin, "/api/researcher/auth/callback");
    await page.goto(link.href);
    await expect(page).toHaveURL(/\/app\/mfa$/);
    await page.getByRole("button", { name: "Show setup key" }).click();
    const secret = (await page.locator("main code").textContent())?.trim();
    if (!secret) throw new Error("Fictional MFA key missing.");
    await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
    await page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(page.getByRole("heading", { name: "New study" })).toBeVisible();

    await page.getByLabel("Study title").fill("Fictional meal choices");
    await page.getByLabel("Target completes").fill("10");
    await page.getByLabel("Criterion 1", { exact: true })
      .selectOption("Orders food at least once a week");
    await page.getByLabel("Criterion 2", { exact: true })
      .selectOption("Prefers ordering food in an app");
    for (const [index, question] of questions.entries()) {
      await page.getByLabel(`Question ${index + 1}`, { exact: true }).fill(question);
    }
    const decisionControl = page.getByLabel("Research decision question");
    const hasReviewedBriefControls = await decisionControl.count() === 1;
    if (hasReviewedBriefControls) {
      await decisionControl.fill(decisionQuestion);
      await page.getByLabel("Hypothesis 1", { exact: true }).fill(hypothesis);
    } else if (process.env.ENVOI_GATE5_JOINED_SCOPE_FIXTURE === "1") {
      throw new Error("UI-authored joined study requires preapproval brief controls.");
    }
    const [created] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/researcher/studies")
        && response.request().method() === "POST"),
      page.getByRole("button", { name: "Create draft" }).click(),
    ]);
    expect(created.status()).toBe(201);
    const createdBody: { studyId: string; state: string } = await created.json();
    expect(createdBody.state).toBe("draft");
    await expect(page.getByRole("heading", { name: "Study draft created" })).toBeVisible();
    await expect(page.getByText("TEST checkout preview. No study starts until payment is confirmed."))
      .toBeVisible();
    const studyId = createdBody.studyId;
    const scopePath = `/api/researcher/studies/${studyId}/scope`;
    const brief = await service.from("brief_versions").select("version,brief_json")
      .eq("study_id", studyId).order("version", { ascending: false }).limit(1).single();
    expect(brief.error).toBeNull();
    expect(brief.data?.brief_json).toMatchObject({ targetCompletes: 10,
      coreQuestions: questions });
    if (hasReviewedBriefControls) {
      expect(brief.data?.brief_json).toMatchObject({
        decision: decisionQuestion, hypotheses: [hypothesis],
      });
    }

    const [current] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(scopePath)
        && response.request().method() === "GET"),
      page.getByRole("button", { name: "Review study scope" }).click(),
    ]);
    expect(current.status()).toBe(200);
    expect(current.headers()["cache-control"]).toBe("private, no-store");
    const reviewed: { studyId: string; state: string; briefVersion: number;
      guideDigest: string; criteriaDigest: string; targetCompletes: number;
      lengthMinutes: number; coreQuestions: string[]; criteria: unknown[] } = await current.json();
    // Gate 1 creates a 15-minute draft; explicit marketplace approval freezes 10.
    expect(reviewed).toMatchObject({ studyId, state: "draft", targetCompletes: 10,
      lengthMinutes: 15, coreQuestions: questions });
    if (hasReviewedBriefControls) {
      expect(reviewed).toMatchObject({
        decision: decisionQuestion, hypotheses: [hypothesis],
      });
      await expect(page.getByText(decisionQuestion)).toBeVisible();
      await expect(page.getByText(hypothesis)).toBeVisible();
    }
    expect(reviewed.criteria).toHaveLength(2);
    expect(reviewed.briefVersion).toBeGreaterThan(0);
    expect(reviewed.briefVersion).toBe(brief.data?.version);
    expect(reviewed.guideDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(reviewed.criteriaDigest).toMatch(/^[a-f0-9]{64}$/);
    await expect(page.getByText("10-minute interview")).toBeVisible();
    for (const question of questions) await expect(page.getByText(question)).toBeVisible();

    const deadline = new Date(Date.now() + 48 * 3_600_000);
    const localInput = new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000)
      .toISOString().slice(0, 16);
    const deadlineControl = page.getByLabel("Fieldwork deadline");
    await deadlineControl.fill(localInput);
    await expect(deadlineControl).toBeFocused();
    const [approved] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(scopePath)
        && response.request().method() === "POST"),
      page.getByRole("button", { name: "Approve this scope" }).click(),
    ]);
    expect(approved.status()).toBe(200);
    expect(approved.headers()["cache-control"]).toBe("private, no-store");
    expect(await approved.json()).toEqual({ studyId, state: "brief_ready" });
    const approvalBody = approved.request().postDataJSON() as Record<string, unknown>;
    expect(approvalBody).toMatchObject({ briefVersion: reviewed.briefVersion,
      guideDigest: reviewed.guideDigest, criteriaDigest: reviewed.criteriaDigest });
    expect(new Date(String(approvalBody.deadlineAt)).getTime()).toBeGreaterThan(Date.now());
    const storedStudy = await service.from("studies")
      .select("state,target_completes,length_minutes,deadline_at")
      .eq("id", studyId).single();
    expect(storedStudy.error).toBeNull();
    expect(storedStudy.data).toMatchObject({ state: "brief_ready",
      target_completes: 10, length_minutes: 10 });
    expect(new Date(storedStudy.data!.deadline_at!).getTime())
      .toBe(new Date(String(approvalBody.deadlineAt)).getTime());
    if (hasReviewedBriefControls) {
      const frozenBrief = await service.from("brief_versions")
        .select("version,brief_json").eq("study_id", studyId)
        .order("version", { ascending: false }).limit(1).single();
      expect(frozenBrief.error).toBeNull();
      expect(frozenBrief.data?.version).toBe(brief.data?.version);
      expect(frozenBrief.data?.brief_json).toMatchObject({
        decision: decisionQuestion, hypotheses: [hypothesis],
        coreQuestions: questions,
      });
    }
    const currentScope = await page.request.get(scopePath);
    expect(currentScope.status()).toBe(200);
    expect(currentScope.headers()["cache-control"]).toBe("private, no-store");
    const currentScopeBody: { deadlineAt: string } = await currentScope.json();
    expect(currentScopeBody).toMatchObject({ studyId, state: "brief_ready",
      briefVersion: reviewed.briefVersion, guideDigest: reviewed.guideDigest,
      criteriaDigest: reviewed.criteriaDigest,
      targetCompletes: 10, lengthMinutes: 10 });
    if (hasReviewedBriefControls) {
      expect(currentScopeBody).toMatchObject({
        decision: decisionQuestion, hypotheses: [hypothesis],
      });
    }
    expect(new Date(currentScopeBody.deadlineAt).getTime())
      .toBe(new Date(String(approvalBody.deadlineAt)).getTime());

    const feasibilityPath = `/api/researcher/studies/${studyId}/feasibility`;
    const [availability] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(feasibilityPath)
        && response.request().method() === "GET"),
      page.getByRole("button", { name: "Check available profiles" }).click(),
    ]);
    expect(availability.status()).toBe(200);
    expect(availability.headers()["cache-control"]).toBe("private, no-store");
    const feasibility: { studyId: string; eligibleProfileCount: number } =
      await availability.json();
    expect(feasibility.studyId).toBe(studyId);
    expect(feasibility.eligibleProfileCount).toBeGreaterThanOrEqual(10);
    await expect(page.getByRole("button", { name: "Check available profiles" }))
      .toBeFocused();

    // The optional bridge carries the UI-authored ID into a real frozen quote,
    // while all money observations stay inside the disposable fictional client.
    const joined = process.env.ENVOI_GATE5_JOINED_SCOPE_FIXTURE === "1";
    let joinedQuoteId: string | null = null;
    let finishJoined: (() => Promise<void>) | undefined;
    if (joined) {
      if (process.env.ENVOI_GATE5_FICTIONAL_WALKTHROUGH !== "true") {
        throw new Error("Joined study requires the isolated fictional display flag.");
      }
      const typedService = service as unknown as SupabaseClient<Database>;
      const quoteDb = createGate2CheckoutDatabase(typedService, {
        id: membership.data.id, organizationId: organization.data.id,
        authUserId: account.data.user.id,
      });
      const approvedScope = await quoteDb.readApprovedScope(studyId);
      expect(approvedScope).toMatchObject({ studyId,
        coreQuestionCount: 5, targetRespondents: 10 });
      let providerSession: CheckoutSession | null = null;
      let createdSessions = 0;
      const provider = {
        simulationProvenance: "fictional" as const,
        async create(key: string, quote: { id: string; studyId: string;
          pricingConfigVersion: number; totalCents: number }) {
          expect(key).toBe(`gate2-checkout:${quote.id}`);
          expect(quote.studyId).toBe(studyId);
          createdSessions++;
          providerSession = { id: `cs_test_fixture_${quote.id.replaceAll("-", "")}`,
            studyId, quoteId: quote.id, pricingConfigVersion: quote.pricingConfigVersion,
            amountCents: quote.totalCents, currency: "usd" as const,
            status: "open" as const,
            url: "https://checkout.stripe.com/c/pay/fictional-ui-only",
            simulationProvenance: "fictional" } as CheckoutSession;
          return providerSession as CheckoutSession;
        },
        async get(id: string) {
          if (!providerSession || id !== providerSession.id) {
            throw new Error("Unknown fictional Checkout session.");
          }
          return providerSession;
        },
      };
      const prepared = await prepareStudyCheckout(quoteDb, provider, studyId);
      expect(prepared.status).toBe("ready");
      if (prepared.status !== "ready") throw new Error("UI-authored quote was unavailable.");
      expect(prepared.quote).toMatchObject({ studyId, pricingConfigVersion: 101,
        totalCents: 10_000, incentiveCentsPerComplete: 500 });
      const repeated = await prepareStudyCheckout(quoteDb, provider, studyId);
      expect(repeated.status).toBe("ready");
      if (repeated.status === "ready") expect(repeated.quote.id).toBe(prepared.quote.id);
      expect(createdSessions).toBe(1);
      joinedQuoteId = prepared.quote.id;

      finishJoined = async () => {
      const awaiting = await service.from("studies").update({ state: "awaiting_payment" })
        .eq("id", studyId);
      expect(awaiting.error).toBeNull();
      const launched = await reconcilePaidStudyLaunch(
        createGate2PaidStudyDatabase(typedService), {
          async getCheckout(id) {
            expect(id).toBe(prepared.checkout.id);
            return { id, eventId: `fictional-paid:${id}`, studyId,
              quoteId: prepared.quote.id, pricingConfigVersion: 101,
              amountCents: 10_000, currency: "usd", status: "paid" as const,
              refundedCents: 0, observedAt: new Date().toISOString(),
              simulationProvenance: "fictional" as const };
          },
        }, studyId, prepared.quote.id);
      expect(launched).toBe("launched");
      const matched = await service.rpc("create_gate2_marketplace_offers", {
        supplied_study_id: studyId, supplied_quote_id: prepared.quote.id,
        supplied_auth_user_id: account.data.user.id, requested_count: 10,
      });
      expect(matched.error).toBeNull();
      expect(matched.data).toMatchObject({ created: 10, remaining: 0 });
      const offers = await service.from("invites").select("id,respondent_id")
        .eq("study_id", studyId);
      expect(offers.error).toBeNull();
      expect(offers.data).toHaveLength(10);
      expect(new Set(offers.data?.map(({ respondent_id }) => respondent_id)).size).toBe(10);
      await page.goto(`/app/studies/${studyId}`);
      await expect(page.getByRole("region", { name: "Study tracking" })
        .getByTestId("gate5-simulated-payment-inline"))
        .toContainText("No card charged");
      const withheld = await page.request.get(`/api/researcher/studies/${studyId}/report`);
      expect(withheld.status()).toBe(404);
      expect(withheld.headers()["cache-control"]).toBe("private, no-store");
      if (process.env.ENVOI_GATE5_JOINED_REPORT_FIXTURE === "1") {
        const modulePath = "./support/gate2-joined-reviewed-fixture";
        const ownerModule = await import(modulePath) as {
          runGate2JoinedReviewedFixture?: (input: {
            browser: typeof browser; origin: string; service: typeof service;
            studyId: string; quoteId: string; researcherAuthId: string;
            offers: NonNullable<typeof offers.data>; respondentIds: string[];
            respondentEmails: string[];
          }) => Promise<JoinedReviewedReceipt>;
        };
        if (typeof ownerModule.runGate2JoinedReviewedFixture !== "function") {
          throw new Error("Reviewed Gate 2 joined quality helper is unavailable.");
        }
        const receipt = await ownerModule.runGate2JoinedReviewedFixture({
          browser, origin, service, studyId, quoteId: prepared.quote.id,
          researcherAuthId: account.data.user.id, offers: offers.data!,
          respondentIds: respondentIdsFromProfiles, respondentEmails: fictionalProfiles,
        });
        await page.goto(`/app/studies/${studyId}`);
        const reviewedTracking = page.getByRole("region", { name: "Study tracking" });
        await expect(reviewedTracking.getByText("10 of 10 completed interviews"))
          .toBeVisible();
        await expect(reviewedTracking.getByText("Removed", { exact: true })
          .locator("..")).toContainText("1");
        await expect(reviewedTracking.getByTestId("gate5-simulated-payment-inline"))
          .toContainText("No card charged");
        const firstEmail = fictionalProfiles[
          respondentIdsFromProfiles.indexOf(receipt.firstRespondentId)];
        if (!firstEmail) throw new Error("Reviewed respondent has no fictional sign-in identity.");
        const earningsContext = await browser.newContext({ baseURL: origin });
        try {
          const earningsPage = await earningsContext.newPage();
          await earningsPage.goto("/r/signup");
          await earningsPage.getByLabel("Email address").fill(firstEmail);
          await earningsPage.getByRole("checkbox", { name: /18 or older/ }).check();
          await earningsPage.getByRole("button", { name: "Email me a sign-in link" }).click();
          await expect.poll(async () => (await earningsContext.cookies(origin +
            "/api/respondent/auth/callback"))
            .some(({ name }) => name === "envoi-respondent-age")).toBe(true);
          const earningsLink = await deliveredEmail(earningsPage, firstEmail, origin,
            "/api/respondent/auth/callback");
          await earningsPage.goto(earningsLink.href);
          await expect(earningsPage).toHaveURL(origin + "/r/status");
          const currentEarnings = await earningsPage.request.get("/api/respondent/earnings");
          expect(currentEarnings.status()).toBe(200);
          expect(currentEarnings.headers()["cache-control"]).toBe("private, no-store");
          const earnings = await currentEarnings.json() as {
            containsFictionalMoney: boolean; earnedCents: number;
            deliveredCents: number; sessions: { sessionId: string;
              studyId: string; earnedCents: number;
              simulationProvenance: string }[] };
          expect(earnings).toMatchObject({ containsFictionalMoney: true,
            earnedCents: 500, deliveredCents: 0 });
          expect(earnings.sessions).toEqual([expect.objectContaining({
            sessionId: receipt.approvedSessionIds[0], studyId,
            earnedCents: 500, simulationProvenance: "fictional",
          })]);
          await earningsPage.goto("/r/earnings");
          await expect(earningsPage.getByRole("heading", { name: "Earned" })
            .locator("..")).toContainText("$5.00");
          await expect(earningsPage.getByText(
            "Fictional product test reward. No real payment made.")).toBeVisible();
          await expect(earningsPage.getByRole("heading", { name: "Delivered" })
            .locator("..")).toContainText("$0.00");
          await expect(earningsPage.locator(".respondent-earnings-list li"))
            .not.toContainText("Receipt");
          if (process.env.ENVOI_GATE5_JOINED_REFERRAL_FIXTURE === "1") {
            await assertJoinedReferralVesting({ browser, page: earningsPage,
              origin, service, referrerId: receipt.firstRespondentId });
          }
        } finally { await earningsContext.close(); }
        const mountedDb = process.env.ENVOI_GATE5_MOUNTED_DB_CONTAINER;
        if (!mountedDb ||
            !/^supabase_db_gate5-scope-[a-f0-9]{8}$/u.test(mountedDb)) {
          throw new Error("UI-authored report requires the scope runner's exact local DB.");
        }
        execFileSync("docker", ["exec", mountedDb, "psql", "-U", "postgres",
          "-d", "postgres", "-v", "ON_ERROR_STOP=1",
          "-v", `study_id=${studyId}`, "-v", `quote_id=${prepared.quote.id}`,
          "-v", `offer_id=${receipt.firstOfferId}`,
          "-v", `researcher_auth_id=${account.data.user.id}`,
          "-f", "/tmp/gate5-ui-authored-report.sql"], { stdio: "pipe" });
        await assertJoinedReviewedReport({ page, db: service, studyId,
          quoteId: prepared.quote.id, receipt });
      }
      };
    }

    // This UI Checkout request is intercepted. It never reaches Stripe.
    const quoteId = joinedQuoteId ?? randomUUID();
    let intercepted = 0;
    await page.route(`**${scopePath.replace(/\/scope$/, "/checkout")}`, async (route) => {
      if (route.request().method() !== "POST") return route.abort();
      intercepted++;
      await route.fulfill({ status: 200, contentType: "application/json",
        headers: { "cache-control": "private, no-store" },
        body: JSON.stringify({ quoteId, totalCents: 10_000, currency: "usd",
          checkoutUrl: "https://checkout.stripe.com/c/pay/fictional-ui-only", feasibility }),
      });
    });
    await page.getByRole("button", { name: "Prepare TEST checkout" }).click();
    await expect(page.getByText("Frozen study quote: $100.00 USD. No card has been charged."))
      .toBeVisible();
    await expect(page.getByRole("link", { name: "Continue to Stripe TEST checkout" }))
      .toHaveAttribute("href", "https://checkout.stripe.com/c/pay/fictional-ui-only");
    expect(intercepted).toBe(1);
    if (finishJoined) await finishJoined();
  });
});
