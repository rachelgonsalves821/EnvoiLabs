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
    let currentStatus: "checkout_created" | "paid" | "withheld" = "checkout_created";
    let receiptReads = 0;
    let checkoutPosts = 0;
    await page.route(`**/api/researcher/studies/${studyId}/receipt`, async (route) => {
      receiptReads++;
      if (currentStatus === "withheld") {
        await route.fulfill({ status: 404, contentType: "application/json",
          headers: { "cache-control": "private, no-store" }, body: '{"ok":false}' });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json",
        headers: { "cache-control": "private, no-store" },
        body: JSON.stringify({ studyId, quoteId, totalCents: 8000,
          currency: "usd", paymentStatus: currentStatus,
          simulationProvenance: "fictional" }) });
    });
    await page.route(`**/api/researcher/studies/${studyId}/checkout`, async (route) => {
      checkoutPosts++;
      await route.abort();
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

      await page.goto(`/app/studies/${studyId}/checkout-return?checkout=returned`);
      await expect(page.getByRole("heading", { name: "TEST checkout status" })).toBeVisible();
      await expect(page.getByText("The return link does not confirm payment.",
        { exact: false })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "checkout created" })).toBeVisible();
      await expect(page.getByText("Fictional product test. No card was charged.")).toBeVisible();
      expect(checkoutPosts).toBe(0);

      currentStatus = "paid";
      await page.reload();
      await expect(page.getByRole("status").filter({ hasText: "Recorded payment status: paid." })).toBeVisible();
      expect(receiptReads).toBeGreaterThanOrEqual(2);
      expect(checkoutPosts).toBe(0);

      await page.goto(`/app/studies/${studyId}/checkout-return?checkout=cancelled`);
      await expect(page.getByText("You left TEST checkout.", { exact: false })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Recorded payment status: paid." })).toBeVisible();
      currentStatus = "withheld";
      await page.getByRole("button", { name: "Refresh current receipt" }).click();
      await expect(page.getByRole("status").filter({ hasText: "current receipt is unavailable" })).toBeVisible();
      await expect(page.getByText("Recorded payment status: paid.")).toHaveCount(0);
    } finally {
      await service.from("researchers").delete().eq("auth_user_id", account.data.user.id);
      await service.from("organizations").delete().eq("id", organization.data.id);
      await service.auth.admin.deleteUser(account.data.user.id);
    }
  });
});
