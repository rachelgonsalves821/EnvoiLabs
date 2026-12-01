import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import { deliveredEmail, type localService } from "./disposable-auth";
import { markLocalFictionalReferral } from "./local-fictional-issuer";

/** Opt-in five-profile referral evidence for the UI-authored fictional study. */
export async function assertJoinedReferralVesting(input: {
  browser: Browser; page: Page; origin: string;
  service: ReturnType<typeof localService>; referrerId: string;
}) {
  if (process.env.ENVOI_GATE5_JOINED_REFERRAL_FIXTURE !== "1" ||
      process.env.ENVOI_GATE5_JOINED_REPORT_FIXTURE !== "1" ||
      process.env.ENVOI_GATE5_DISTINCT_ISSUER !== "1" ||
      process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
      process.env.SUPABASE_URL !== "http://127.0.0.1:54321" ||
      process.env.STRIPE_SECRET_KEY || process.env.TREMENDOUS_TEST_API_KEY ||
      process.env.VERCEL_ENV) {
    throw new Error("Joined referral requires a pinned disposable fictional project");
  }
  const own = await input.page.request.get("/api/respondent/referral");
  expect(own.status()).toBe(200);
  expect(own.headers()["cache-control"]).toContain("no-store");
  const { code } = await own.json() as { code: string };
  expect(code).toMatch(/^[A-Za-z0-9_-]+$/u);
  const verified = new Set<string>();
  for (let index = 0; index < 5; index++) {
    const email = `gate5-joined-referee-${index}-${randomUUID()}@example.test`;
    const created = await input.service.auth.admin.createUser({
      email, email_confirm: true,
    });
    if (created.error || !created.data.user)
      throw new Error("Fictional referee Auth setup failed");
    const person = await input.service.rpc("provision_email_respondent", {
      supplied_user_id: created.data.user.id,
    });
    if (person.error || !person.data || verified.has(person.data))
      throw new Error("Five distinct fictional profiles are required");
    verified.add(person.data);
    const facts = await input.service.from("profile_attributes").insert([
      ["age_range", "25-34"], ["gender", "undisclosed"],
      ["student_year", "not_student"], ["lives_on_campus", false],
      ["online_shopping_frequency", "weekly"], ["region_zip", "02139"],
      ["food_orders_per_week", 2], ["interests", ["Food and drink"]],
    ].map(([key, value_json]) => ({ respondent_id: person.data,
      key, value_json, source: "signup" })));
    expect(facts.error).toBeNull();
    const context = await input.browser.newContext({ baseURL: input.origin });
    try {
      const page = await context.newPage();
      await page.goto("/r/signup");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("checkbox", { name: /18 or older/ }).check();
      const started = page.waitForResponse((response) =>
        response.url().endsWith("/api/respondent/auth/start") &&
        response.request().method() === "POST");
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      expect((await started).status()).toBe(200);
      await expect.poll(async () => (await context.cookies(input.origin +
        "/api/respondent/auth/callback"))
        .some(({ name }) => name === "envoi-respondent-age")).toBe(true);
      const link = await deliveredEmail(page, email, input.origin,
        "/api/respondent/auth/callback");
      await page.goto(link.href);
      await expect(page).toHaveURL(input.origin + "/r/status");
      const attributed = await page.request.post("/api/respondent/referral", {
        headers: { origin: input.origin }, data: { code },
      });
      expect(attributed.status()).toBe(200);
      expect(await attributed.json()).toMatchObject({
        attributed: true, profileVerified: true,
      });
    } finally { await context.close(); }
  }
  expect(verified.size).toBe(5);
  const vesting = await input.service.from("gate2_referral_vestings")
    .select("id,bonus_cents,verified_profile_count")
    .eq("referrer_id", input.referrerId).single();
  expect(vesting.error).toBeNull();
  expect(vesting.data).toMatchObject({
    bonus_cents: 500, verified_profile_count: 5,
  });
  if (!vesting.data) throw new Error("Fictional referral vesting missing");
  const ordinaryMark = await input.service.rpc("mark_gate2_fictional_referral" as never,
    { supplied_vesting_id: vesting.data.id } as never);
  expect(ordinaryMark.data).not.toBe(true);
  const marked = await markLocalFictionalReferral(vesting.data.id);
  expect(marked).toMatchObject({ data: true, error: null });
  await input.page.goto("/r/earnings");
  const referral = input.page.locator(".respondent-earnings-referral");
  await expect(referral).toContainText("5 verified profiles");
  await expect(referral).toContainText("$5.00 referral bonus vested");
  await expect(referral.getByTestId("gate5-mocked-referral-inline"))
    .toContainText("Fictional product test bonus. No real payment made.");
  await expect(referral).not.toContainText(/Delivered|Receipt|Visa sent/u);
}
