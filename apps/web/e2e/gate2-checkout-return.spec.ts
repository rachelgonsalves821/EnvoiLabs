import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { deliveredCallback, localService, loopbackOrigin, totp, useDefaultTemplate
} from "./support/disposable-auth";

const enabled = process.env.ENVOI_TEST_LOCAL_SUPABASE === "1"
  && process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED === "true";

test.describe("signed-in TEST Checkout return", () => {
  test.skip(!enabled, "Requires the disposable Auth stack and default-off TEST checkout flag.");
  test.skip(({ browserName }) => browserName !== "chromium", "Uses local Chromium Auth.");

  test("rereads the current private receipt after return and reload without calling Stripe", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const origin = loopbackOrigin(baseURL);
    const service = localService();
    const email = `checkout-return-${randomUUID()}@example.test`;
    const account = await service.auth.admin.createUser({ email,
      email_confirm: !useDefaultTemplate });
    if (account.error || !account.data.user) throw new Error("Could not create fictional researcher.");
    const organization = await service.from("organizations")
      .insert({ name: "Disposable checkout return" }).select("id").single();
    if (organization.error || !organization.data) throw new Error("Could not create fictional organization.");
    const membership = await service.from("researchers").insert({
      auth_user_id: account.data.user.id, organization_id: organization.data.id,
      terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
    });
    if (membership.error) throw new Error("Could not create fictional researcher membership.");

    const studyId = randomUUID();
    const quoteId = randomUUID();
    const decision = "Would a clear meal choice help this fictional purchase?";
    const hypothesis = "A clear meal choice reduces hesitation.";
    let currentStatus: "checkout_created" | "paid" | "withheld" = "checkout_created";
    let receiptReads = 0;
    let checkoutPosts = 0;
    let holdNextPaid = false;
    let releaseHeldPaid: (() => void) | undefined;
    await page.route(`**/api/researcher/studies/${studyId}/receipt`, async (route) => {
      receiptReads++;
      if (holdNextPaid) {
        holdNextPaid = false;
        await new Promise<void>((resolve) => { releaseHeldPaid = resolve; });
        await route.fulfill({ status: 200, contentType: "application/json",
          headers: { "cache-control": "private, no-store" },
          body: JSON.stringify({ studyId, quoteId, totalCents: 10000,
            currency: "usd", paymentStatus: "paid",
            simulationProvenance: "fictional" }) });
        return;
      }
      if (currentStatus === "withheld") {
        await route.fulfill({ status: 404, contentType: "application/json",
          headers: { "cache-control": "private, no-store" }, body: '{"ok":false}' });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json",
        headers: { "cache-control": "private, no-store" },
        body: JSON.stringify({ studyId, quoteId, totalCents: 10000,
          currency: "usd", paymentStatus: currentStatus,
          simulationProvenance: "fictional" }) });
    });
    const feasibility = { studyId, eligibleProfileCount: 10,
      history: { offered: 0, accepted: 0, completed: 0 },
      projectedCompletes: null, fillHours: null, basis: "insufficient_history",
      asOf: new Date().toISOString() };
    const checkoutUrl = "https://checkout.stripe.com/c/pay/synthetic-fictional-browser";
    await page.route("**/api/researcher/studies", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({ status: 201, contentType: "application/json",
        body: JSON.stringify({ studyId, state: "draft" }) });
    });
    await page.route(`**/api/researcher/studies/${studyId}/scope`, async (route) => {
      const body = route.request().method() === "GET"
        ? { studyId, state: "draft", briefVersion: 1,
          guideDigest: "a".repeat(64), criteriaDigest: "b".repeat(64),
          targetCompletes: 10, coreQuestionCount: 5,
          coreQuestions: ["First?", "Second?", "Third?", "Fourth?", "Fifth?"],
          decision, hypotheses: [hypothesis],
          criteria: [{ kind: "must", text: "Currently a student",
            attributeKey: "student", operator: "eq", value: true }],
          lengthMinutes: 15, deadlineAt: null }
        : { studyId, state: "brief_ready" };
      await route.fulfill({ status: 200, contentType: "application/json",
        body: JSON.stringify(body) });
    });
    await page.route(`**/api/researcher/studies/${studyId}/feasibility`, async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json",
        body: JSON.stringify(feasibility) });
    });
    await page.route(`**/api/researcher/studies/${studyId}/checkout`, async (route) => {
      checkoutPosts++;
      await route.fulfill({ status: 200, contentType: "application/json",
        body: JSON.stringify({ quoteId, totalCents: 10000, currency: "usd",
          feasibility, checkoutUrl }) });
    });
    await page.route("https://checkout.stripe.com/**", async (route) => {
      await route.fulfill({ status: 302, headers: {
        location: `${origin}/app/studies/${studyId}/checkout-return?checkout=returned&quoteId=${quoteId}`,
      }, body: "" });
    });

    try {
      await page.goto("/app/sign-in");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Send sign-in link" }).click();
      await page.goto(await deliveredCallback(page, email, origin, "/api/researcher/auth/callback"));
      await expect(page).toHaveURL(/\/app\/mfa$/);
      await page.getByRole("button", { name: "Show setup key" }).click();
      const secret = (await page.locator("main code").textContent())?.trim();
      if (!secret) throw new Error("Disposable MFA setup key is missing.");
      await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
      await page.getByRole("button", { name: "Verify and continue" }).click();
      await expect(page).toHaveURL(/\/app$/);

      await page.getByLabel("Study title").fill("Fictional Checkout review");
      await page.getByLabel("Target completes").fill("10");
      await page.getByLabel("Criterion 1", { exact: true })
        .selectOption("Ordered food after 10 pm in the last 30 days");
      await page.getByLabel("Criterion 2", { exact: true })
        .selectOption("Prefers ordering food in an app");
      await page.getByRole("button", { name: "Add question" }).click();
      await expect(page.getByLabel("Question 6", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Remove last question" }).click();
      await expect(page.getByLabel("Question 6", { exact: true })).toHaveCount(0);
      for (let index = 1; index <= 5; index++)
        await page.getByLabel(`Question ${index}`, { exact: true }).fill(`Question ${index}?`);
      await page.getByLabel("Research decision question").fill(decision);
      await page.getByLabel("Hypothesis 1", { exact: true }).fill(hypothesis);
      await page.getByRole("button", { name: "Create draft" }).click();
      await expect(page.getByRole("heading", { name: "Study draft created" })).toBeVisible();
      await page.getByRole("button", { name: "Review study scope" }).click();
      await expect(page.getByText("Confirm the current study scope")).toBeVisible();
      await expect(page.getByText(`Decision question: ${decision}`)).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: hypothesis })).toBeVisible();
      await page.getByLabel("Fieldwork deadline")
        .fill(new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 16));
      await page.getByRole("button", { name: "Approve this scope" }).click();
      await expect(page.getByText("Scope approved.", { exact: false })).toBeVisible();
      await page.getByRole("button", { name: "Check available profiles" }).click();
      await expect(page.getByText("Eligible verified profiles: 10.", { exact: false })).toBeVisible();
      await page.getByRole("button", { name: "Prepare TEST checkout" }).click();
      await expect(page.getByText("Frozen study quote: $100.00 USD.", { exact: false })).toBeVisible();
      await page.getByRole("link", { name: "Continue to Stripe TEST checkout" }).click();
      await expect(page).toHaveURL(`/app/studies/${studyId}/checkout-return?checkout=returned&quoteId=${quoteId}`);
      await expect(page.getByRole("heading", { name: "TEST checkout status" })).toBeVisible();
      await expect(page.getByText("The return link does not confirm payment.",
        { exact: false })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "checkout created" })).toBeVisible();
      await expect(page.getByText("Fictional product test. No card was charged.")).toBeVisible();
      expect(checkoutPosts).toBe(1);

      currentStatus = "paid";
      await page.reload();
      await expect(page.getByRole("status").filter({ hasText: "Recorded payment status: paid." })).toBeVisible();
      expect(receiptReads).toBeGreaterThanOrEqual(2);
      expect(checkoutPosts).toBe(1);

      await page.goto(`/app/studies/${studyId}/checkout-return?checkout=cancelled&quoteId=${quoteId}`);
      await expect(page.getByText("You left TEST checkout.", { exact: false })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Recorded payment status: paid." })).toBeVisible();
      currentStatus = "withheld";
      await page.getByRole("button", { name: "Refresh current receipt" }).click();
      await expect(page.getByRole("status").filter({ hasText: "current receipt is unavailable" })).toBeVisible();
      await expect(page.getByText("Recorded payment status: paid.")).toHaveCount(0);

      // A successful response started first must not undo a later access denial.
      holdNextPaid = true;
      await page.getByRole("button", { name: "Refresh current receipt" }).click();
      await expect.poll(() => releaseHeldPaid !== undefined).toBe(true);
      await page.getByRole("button", { name: "Refresh current receipt" }).click();
      await expect(page.getByRole("status").filter({ hasText: "current receipt is unavailable" })).toBeVisible();
      const lateSuccess = page.waitForResponse((response) => response.url().endsWith(
        `/api/researcher/studies/${studyId}/receipt`) && response.status() === 200);
      releaseHeldPaid?.();
      await lateSuccess;
      await page.waitForTimeout(100);
      await expect(page.getByText("Recorded payment status: paid.")).toHaveCount(0);
    } finally {
      await service.from("researchers").delete().eq("auth_user_id", account.data.user.id);
      await service.from("organizations").delete().eq("id", organization.data.id);
      await service.auth.admin.deleteUser(account.data.user.id);
    }
  });
});
