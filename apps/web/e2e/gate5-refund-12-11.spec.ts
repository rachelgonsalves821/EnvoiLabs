import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { reserveUnfilledSlotRefund } from "@envoi-labs/services/refunds";
import { settleReservedRefund } from "@envoi-labs/services/refund-settlement";
import type { Database } from "../../../packages/db/src/database.generated";
import { createGate2RefundDatabase } from "../server/platform/gate2-refund-db";
import { deliveredEmail, localService, loopbackOrigin, totp, useDefaultTemplate } from
  "./support/disposable-auth";

test.describe("fictional one-unfilled-of-twelve refund", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
    process.env.ENVOI_GATE5_REFUND_REHEARSAL !== "1",
  "Requires the explicit disposable fictional refund selector.");

  test("freezes $120, reviews eleven, and records one mock $10 refund", async ({ browser, baseURL }) => {
    test.setTimeout(360_000);
    const origin = loopbackOrigin(baseURL);
    const db = localService();
    const typedDb = db as unknown as SupabaseClient<Database>;
    const email = `gate5-refund-${randomUUID()}@example.test`;
    const account = await db.auth.admin.createUser({
      email, email_confirm: !useDefaultTemplate,
    });
    if (account.error || !account.data.user) throw new Error(`Researcher: ${account.error?.message}`);
    const authUserId = account.data.user.id;
    const membership = await db.from("researchers").insert({
      auth_user_id: authUserId,
      organization_id: "90100000-0000-4000-8000-000000000001",
      terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
    }).select("id").single();
    if (membership.error || !membership.data)
      throw new Error(`Researcher membership: ${membership.error?.message}`);
    const uiAuthored = process.env.ENVOI_GATE5_REFUND_UI_AUTHORED === "1";
    let uiContext: BrowserContext | undefined;
    let uiPage: Page | undefined;
    let uiStudyId: string | undefined;
    let uiBriefVersion: number | undefined;
    if (uiAuthored) {
      if (process.env.ENVOI_GATE5_JOINED_REFUND_FIXTURE !== "1" ||
          process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true" ||
          process.env.STRIPE_SECRET_KEY || process.env.TREMENDOUS_TEST_API_KEY ||
          process.env.VERCEL_ENV) {
        throw new Error("UI-authored refund requires the isolated fictional selector");
      }
      uiContext = await browser.newContext({ baseURL: origin });
      uiPage = await uiContext.newPage();
      await uiPage.goto("/app/sign-in");
      await uiPage.getByLabel("Email address").fill(email);
      await uiPage.getByRole("button", { name: "Send sign-in link" }).click();
      const link = await deliveredEmail(uiPage, email, origin,
        "/api/researcher/auth/callback");
      await uiPage.goto(link.href);
      await expect(uiPage).toHaveURL(/\/app\/mfa$/u);
      await uiPage.getByRole("button", { name: "Show setup key" }).click();
      const secret = (await uiPage.locator("main code").textContent())?.trim();
      if (!secret) throw new Error("Fictional MFA key unavailable");
      await uiPage.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
      await uiPage.getByRole("button", { name: "Verify and continue" }).click();
      await expect(uiPage.getByRole("heading", { name: "New study" })).toBeVisible();
      await uiPage.getByLabel("Study title").fill("Fictional twelve-slot proportional refund");
      await uiPage.getByLabel("Target completes").fill("12");
      await uiPage.getByLabel("Criterion 1", { exact: true })
        .selectOption("Orders food at least once a week");
      await uiPage.getByLabel("Criterion 2", { exact: true })
        .selectOption("Prefers ordering food in an app");
      for (let index = 0; index < 5; index++) {
        await uiPage.getByLabel(`Question ${index + 1}`, { exact: true })
          .fill(`Fictional refund question ${index + 1}`);
      }
      await uiPage.getByLabel("Research decision question")
        .fill("What makes a meal choice easier?");
      await uiPage.getByLabel("Hypothesis 1", { exact: true })
        .fill("Clear choices reduce hesitation.");
      const [created] = await Promise.all([
        uiPage.waitForResponse((response) =>
          response.url().endsWith("/api/researcher/studies") &&
          response.request().method() === "POST"),
        uiPage.getByRole("button", { name: "Create draft" }).click(),
      ]);
      expect(created.status()).toBe(201);
      uiStudyId = (await created.json() as { studyId: string }).studyId;
      const scopePath = `/api/researcher/studies/${uiStudyId}/scope`;
      const [current] = await Promise.all([
        uiPage.waitForResponse((response) => response.url().endsWith(scopePath) &&
          response.request().method() === "GET"),
        uiPage.getByRole("button", { name: "Review study scope" }).click(),
      ]);
      expect(current.status()).toBe(200);
      const reviewed = await current.json() as { briefVersion: number;
        guideDigest: string; criteriaDigest: string; targetCompletes: number;
        decision: string; hypotheses: string[]; lengthMinutes: number };
      expect(reviewed).toMatchObject({ targetCompletes: 12, lengthMinutes: 15,
        decision: "What makes a meal choice easier?",
        hypotheses: ["Clear choices reduce hesitation."] });
      uiBriefVersion = reviewed.briefVersion;
      const deadline = new Date(Date.now() + 48 * 3_600_000);
      await uiPage.getByLabel("Fieldwork deadline")
        .fill(new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000)
          .toISOString().slice(0, 16));
      const [approved] = await Promise.all([
        uiPage.waitForResponse((response) => response.url().endsWith(scopePath) &&
          response.request().method() === "POST"),
        uiPage.getByRole("button", { name: "Approve this scope" }).click(),
      ]);
      expect(approved.status()).toBe(200);
      expect(approved.request().postDataJSON()).toMatchObject({
        briefVersion: reviewed.briefVersion, guideDigest: reviewed.guideDigest,
        criteriaDigest: reviewed.criteriaDigest,
      });
      const frozenRead = await uiPage.request.get(scopePath);
      expect(frozenRead.status()).toBe(200);
      expect(frozenRead.headers()["cache-control"]).toBe("private, no-store");
      expect(await frozenRead.json()).toMatchObject({ studyId: uiStudyId,
        state: "brief_ready", targetCompletes: 12, lengthMinutes: 10,
        decision: "What makes a meal choice easier?",
        hypotheses: ["Clear choices reduce hesitation."] });
      const feasibilityPath = `/api/researcher/studies/${uiStudyId}/feasibility`;
      const [availability] = await Promise.all([
        uiPage.waitForResponse((response) =>
          response.url().endsWith(feasibilityPath) &&
          response.request().method() === "GET"),
        uiPage.getByRole("button", { name: "Check available profiles" }).click(),
      ]);
      expect(availability.status()).toBe(200);
      expect(availability.headers()["cache-control"]).toBe("private, no-store");
      expect(await availability.json()).toMatchObject({ studyId: uiStudyId });
    }
    const study = uiAuthored ? await db.from("studies")
      .select("id").eq("id", uiStudyId!).single() : await db.from("studies").insert({
      organization_id: "90100000-0000-4000-8000-000000000001",
      title: "Fictional twelve-slot proportional refund", state: "awaiting_payment",
      target_completes: 12, length_minutes: 10,
      deadline_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    }).select("id").single();
    if (study.error || !study.data) throw new Error(`Study: ${study.error?.message}`);
    const studyId = study.data.id;
    if (uiAuthored) expect(studyId).toBe(uiStudyId);
    if (!uiAuthored) expect((await db.from("brief_versions").insert({ study_id: studyId,
      version: 1, brief_json: {}, created_by: membership.data.id })).error).toBeNull();
    if (!uiAuthored) expect((await db.from("guide_questions").insert(Array.from({ length: 5 }, (_, index) => ({
      study_id: studyId, position: index + 1,
      text: `Fictional refund question ${index + 1}`,
    })))).error).toBeNull();
    const config = await db.from("pricing_configs").select("id")
      .eq("version", 101).single();
    if (config.error || !config.data) throw new Error(`Pricing: ${config.error?.message}`);
    const frozen = await db.rpc("freeze_gate2_marketplace_quote", {
      supplied_study_id: studyId, supplied_brief_version: uiBriefVersion ?? 1,
      supplied_config_id: config.data.id, supplied_config_version: 101,
      supplied_line_items: [{ label: "Core questions", coreQuestionCount: 5,
        respondentCount: 12, unitPriceCents: 200, amountCents: 12_000 }],
      supplied_total_cents: 12_000, supplied_incentive_cents: 500,
      supplied_auth_user_id: authUserId,
    });
    expect(frozen.error).toBeNull();
    const quoteId = frozen.data as string;
    expect(quoteId).toMatch(/^[a-f0-9-]{36}$/i);
    const quote = await db.from("gate2_quote_snapshots")
      .select("id,study_id,total_cents,line_items_json")
      .eq("id", quoteId).single();
    expect(quote.error).toBeNull();
    expect(quote.data).toMatchObject({ id: quoteId, study_id: studyId,
      total_cents: 12_000,
      line_items_json: [expect.objectContaining({ respondentCount: 12,
        amountCents: 12_000 })] });
    if (uiAuthored) {
      const moved = await db.from("studies").update({ state: "awaiting_payment" })
        .eq("id", studyId).select("id,state").single();
      expect(moved.error).toBeNull();
      expect(moved.data).toMatchObject({ id: uiStudyId,
        state: "awaiting_payment" });
    }
    expect((await db.rpc("mark_gate2_fictional_quote", {
      supplied_quote_id: quoteId })).data).toBe(true);
    const checkoutId = `cs_test_gate5_${quoteId.replaceAll("-", "")}`;
    const events = await db.from("gate2_payment_events").insert([
      { quote_id: quoteId, study_id: studyId, provider_checkout_id: checkoutId,
        provider_event_id: `checkout-created:${quoteId}`, event_kind: "checkout_created",
        amount_cents: 12_000, currency: "usd", observation_origin: "fictional",
        provider_observed_at: new Date().toISOString() },
      { quote_id: quoteId, study_id: studyId, provider_checkout_id: checkoutId,
        provider_event_id: `paid:${quoteId}`, event_kind: "paid",
        amount_cents: 12_000, currency: "usd", observation_origin: "fictional",
        provider_observed_at: new Date().toISOString() },
    ]);
    expect(events.error).toBeNull();
    expect((await db.from("studies").update({ state: "fielding" })
      .eq("id", studyId)).error).toBeNull();
    const invites = await db.from("invites").insert(Array.from({ length: 12 }, (_, index) => ({
      study_id: studyId,
      respondent_id: `90500000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      state: "accepted", reward_cents: 500,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    }))).select("id,respondent_id");
    expect(invites.error).toBeNull();
    expect(invites.data).toHaveLength(12);
    const sessions = await db.from("sessions").insert((invites.data ?? []).map((invite) => ({
      invite_id: invite.id, study_id: studyId, state: "quality_hold",
      started_at: new Date(Date.now() - 120_000).toISOString(),
      submitted_at: new Date().toISOString(),
    }))).select("id,invite_id");
    expect(sessions.error).toBeNull();
    expect(sessions.data).toHaveLength(12);
    const approved = sessions.data!.slice(0, 11).map(({ id }) => id);
    const removedSession = sessions.data![11];
    if (!removedSession) throw new Error("The twelfth fictional session is missing.");
    const removed = removedSession.id;
    for (const sessionId of approved) {
      const result = await db.rpc("decide_gate2_marketplace_quality", {
        supplied_study_id: studyId, supplied_quote_id: quoteId,
        supplied_session_id: sessionId, supplied_actor_auth_id: authUserId,
        supplied_decision: "approve", supplied_score: 80,
        supplied_components: { synthetic: true }, supplied_reason: null,
      });
      expect(result.error).toBeNull();
      expect(result.data).toMatchObject({ decision: "approve", sessionId });
    }
    // Fielding has ended, so the reviewed removal cannot open a replacement wave.
    expect((await db.from("studies").update({
      deadline_at: new Date(Date.now() - 1_000).toISOString(),
    }).eq("id", studyId)).error).toBeNull();
    const removal = await db.rpc("decide_gate2_marketplace_quality", {
      supplied_study_id: studyId, supplied_quote_id: quoteId,
      supplied_session_id: removed, supplied_actor_auth_id: authUserId,
      supplied_decision: "remove", supplied_score: 20,
      supplied_components: { synthetic: true },
      supplied_reason: "Invented reviewed removal for unfilled-slot rehearsal",
    });
    expect(removal.error).toBeNull();
    expect(removal.data).toMatchObject({ decision: "remove", sessionId: removed });
    expect((await db.from("studies").update({ state: "closed" })
      .eq("id", studyId)).error).toBeNull();

    const reserve = () => reserveUnfilledSlotRefund(
      (name, args) => db.rpc(name, args), studyId, quoteId, authUserId);
    const first = await reserve();
    expect(first).toMatchObject({ status: "reserved", amountCents: 1_000,
      unfilledSlots: 1 });
    if (first.status !== "reserved") throw new Error("Fictional $10 reservation was unavailable.");
    expect(await reserve()).toEqual(first);
    const rows = await db.from("gate2_refund_reservations")
      .select("id,quote_id,purchased_slots,fulfilled_slots,unfilled_slots,slot_price_cents,amount_cents")
      .eq("study_id", studyId);
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([{ id: first.reservationId, quote_id: quoteId,
      purchased_slots: 12, fulfilled_slots: 11, unfilled_slots: 1,
      slot_price_cents: 1_000, amount_cents: 1_000 }]);
    let created = 0;
    let retrieved = 0;
    const provider = {
      async create(intent: { amountCents: number; key: string }) {
        created += 1;
        expect(intent).toMatchObject({ amountCents: 1_000,
          key: `gate2-unfilled-refund:${quoteId}` });
        return { refundId: "re_gate5_fictional", kind: "pending" as const,
          amountCents: 1_000, observedAt: new Date().toISOString() };
      },
      async get(refundId: string) {
        retrieved += 1;
        expect(refundId).toBe("re_gate5_fictional");
        return { refundId, kind: "succeeded" as const,
          amountCents: 1_000, observedAt: new Date().toISOString() };
      },
    };
    const settlement = { reservationId: first.reservationId, authUserId,
      database: createGate2RefundDatabase(typedDb), provider };
    expect(await settleReservedRefund(settlement)).toMatchObject({
      status: "pending", amountCents: 1_000 });
    expect(await settleReservedRefund(settlement)).toMatchObject({
      status: "succeeded", amountCents: 1_000 });
    expect({ created, retrieved }).toEqual({ created: 1, retrieved: 1 });

    const context = uiContext ?? await browser.newContext({ baseURL: origin });
    try {
      const page = uiPage ?? await context.newPage();
      if (!uiAuthored) {
        await page.goto("/app/sign-in");
        await page.getByLabel("Email address").fill(email);
        await page.getByRole("button", { name: "Send sign-in link" }).click();
        const link = await deliveredEmail(page, email, origin, "/api/researcher/auth/callback");
        await page.goto(link.href);
        await expect(page).toHaveURL(/\/app\/mfa$/);
        await page.getByRole("button", { name: "Show setup key" }).click();
        const secret = (await page.locator("main code").textContent())?.trim();
        if (!secret) throw new Error("Disposable MFA setup key is missing.");
        await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
        await page.getByRole("button", { name: "Verify and continue" }).click();
        await expect(page.getByRole("heading", { name: "New study" })).toBeVisible();
      }
      await page.goto(`/app/studies/${studyId}`);
      const tracking = page.getByRole("region", { name: "Study tracking" });
      await expect(tracking)
        .toContainText("11 of 12 completed interviews");
      await expect(tracking.getByTestId("gate5-simulated-payment-inline"))
        .toContainText("No card charged");
      const refundLabel = tracking.getByTestId("gate3-fictional-refund-inline");
      await expect(refundLabel).toHaveText(
        "Fictional refund recorded: $10.00 for 1 unfilled respondent slot.");
      await expect(refundLabel).not.toContainText(/Stripe|TEST refund|card refunded/i);
      const response = await page.request.get(`/api/researcher/studies/${studyId}/receipt`);
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      expect(await response.json()).toMatchObject({
        quoteId, totalCents: 12_000, simulationProvenance: "fictional",
        refund: { status: "succeeded", purchasedSlots: 12, fulfilledSlots: 11,
          unfilledSlots: 1, slotPriceCents: 1_000, amountCents: 1_000,
          simulationProvenance: "fictional" },
      });
    } finally {
      await context.close();
    }
  });
});
