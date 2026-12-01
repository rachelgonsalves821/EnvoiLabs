import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { deliveredEmail, localService, loopbackOrigin, totp } from "./support/disposable-auth";

const transitionDir = process.env.ENVOI_GATE5_MONEY_STATE_DIR;
const transitionPhase = process.env.ENVOI_GATE5_MONEY_PHASE;
const firstStudy = "a9870000-0000-4000-8000-000000000001";
const unverifiedStudy = "a9870000-0000-4000-8000-000000000005";

function requireTransitionDir() {
  if (!transitionDir || !transitionDir.endsWith(".gate5-auth"))
    throw new Error("Money transition requires the disposable Auth directory");
  return transitionDir;
}

function expectPrivate(response: { headers(): Record<string, string> }) {
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["content-type"]).toContain("application/json");
}

function directResearcherReceipt(container: string, subject: string,
  studyId: string, aal: "aal1" | "aal2") {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!uuid.test(subject) || !uuid.test(studyId))
    throw new Error("Direct receipt requires disposable UUID identities");
  const claims = JSON.stringify({ sub: subject, role: "authenticated", aal });
  const sql = `begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '${subject}', true);
select set_config('request.jwt.claims', '${claims}', true);
select 'RECEIPT:' || coalesce(
  public.read_gate2_current_researcher_receipt('${studyId}'::uuid)::text, 'null');
rollback;`;
  const output = execFileSync("docker", ["exec", "-i", container,
    "psql", "-U", "postgres", "-d", "postgres", "-At", "-q",
    "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8" });
  const line = output.split(/\r?\n/).find((value) => value.startsWith("RECEIPT:"));
  if (!line) throw new Error("Direct authenticated receipt RPC returned no snapshot");
  return JSON.parse(line.slice("RECEIPT:".length)) as Record<string, unknown> | null;
}

test.describe("Gate 5 fictional Earnings isolation", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1",
    "Requires the disposable local Auth and database stack.");
  test.skip(({ browserName }) => browserName !== "chromium",
    "The focused fictional Auth fixture uses Chromium.");

  test("shows earned, reserved, ordered and delivered mock states only to the owner",
    async ({ browser, baseURL }) => {
      test.skip(transitionPhase === "off", "The persisted-data phase runs after the app flag changes.");
      test.setTimeout(120_000);
      const origin = loopbackOrigin(baseURL);
      const db = localService();
      const container = process.env.ENVOI_GATE5_MOUNTED_DB_CONTAINER;
      if (!container?.startsWith("supabase_db_gate5-auth-"))
        throw new Error("Expected the named disposable database container");

      async function signedInRespondent() {
        const email = `gate5-earnings-${randomUUID()}@example.test`;
        const context = await browser.newContext({ baseURL: origin });
        const page = await context.newPage();
        await page.goto("/r/signup");
        await page.getByLabel("Email address").fill(email);
        await page.getByRole("checkbox", { name: /18 or older/ }).check();
        await page.getByRole("button", { name: "Email me a sign-in link" }).click();
        const link = await deliveredEmail(page, email, origin,
          "/api/respondent/auth/callback");
        await page.goto(link.href);
        await expect(page.getByRole("heading", { name: "You’re signed in" }))
          .toBeVisible();
        const users = await db.auth.admin.listUsers({ page: 1, perPage: 200 });
        const user = users.data?.users.find((item) => item.email === email);
        if (!user) throw new Error("Fictional Auth account missing");
        const profile = await db.from("respondents").select("id")
          .eq("auth_user_id", user.id).single();
        if (!profile.data) throw new Error("Fictional respondent missing");
        return { context, page, id: profile.data.id, authUserId: user.id };
      }

      const owner = await signedInRespondent();
      const other = await signedInRespondent();
      try {
        if (!/^[0-9a-f-]{36}$/.test(owner.id) || !/^[0-9a-f-]{36}$/.test(other.id))
          throw new Error("Unexpected fictional respondent identifier");
        // This SQL runs only inside the named, fresh disposable database. Its
        // provider observation is invented; no issuer, Checkout or recipient is called.
        const fixture = String.raw`
do $fixture$
declare n integer; current_study uuid;
begin
  for n in 1..5 loop
    current_study := format('a9870000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid;
    insert into public.studies (id, organization_id, title, state,
      target_completes, length_minutes, deadline_at)
    values (current_study, '90100000-0000-4000-8000-000000000001',
      'Fictional Earnings state ' || n, 'awaiting_payment', 10, 10,
      clock_timestamp() + interval '3 days');
    insert into public.brief_versions (study_id, version, brief_json, created_by)
    values (current_study, 1, '{}'::jsonb, '90400000-0000-4000-8000-000000000001');
    insert into public.guide_questions (study_id, position, text)
    select current_study, position, 'Fictional Earnings question ' || position
    from generate_series(1, 5) as position;
  end loop;
end;
$fixture$;
set role service_role;
do $fixture$
declare n integer; current_study uuid;
begin
  for n in 1..5 loop
    current_study := format('a9870000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid;
    perform public.freeze_gate2_marketplace_quote(current_study, 1,
      (select id from public.pricing_configs where version = 101), 101,
      '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
      10000, 500, '90200000-0000-4000-8000-000000000001');
    if n < 5 and not public.mark_gate2_fictional_quote((select id
      from public.gate2_quote_snapshots where study_id = current_study)) then
        raise exception 'Fictional quote marker refused';
    end if;
  end loop;
end;
$fixture$;
reset role;
do $fixture$
#variable_conflict use_variable
declare n integer; current_study uuid; invite_id uuid; session_id uuid;
  answer_id uuid; payout_id uuid;
begin
  for n in 1..5 loop
    current_study := format('a9870000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid;
    invite_id := format('a9870000-0000-4000-8000-%s', lpad((n + 10)::text, 12, '0'))::uuid;
    session_id := format('a9870000-0000-4000-8000-%s', lpad((n + 20)::text, 12, '0'))::uuid;
    answer_id := format('a9870000-0000-4000-8000-%s', lpad((n + 40)::text, 12, '0'))::uuid;
    payout_id := format('a9870000-0000-4000-8000-%s', lpad((n + 50)::text, 12, '0'))::uuid;
    insert into public.gate2_payment_events (quote_id, study_id,
      provider_checkout_id, provider_event_id, event_kind, amount_cents,
      currency, provider_observed_at, observation_origin)
    select id, current_study, 'cs_test_gate5_earnings_' || n,
      'fictional:paid:gate5-earnings:' || n, 'paid', total_cents,
      'usd', clock_timestamp(), case when n < 5 then 'fictional' else 'provider' end
      from public.gate2_quote_snapshots
    where gate2_quote_snapshots.study_id = current_study;
    insert into public.invites (id, study_id, respondent_id, state,
      reward_cents, expires_at)
    values (invite_id, current_study, '${owner.id}', 'accepted', 500,
      clock_timestamp() + interval '1 day');
    insert into public.sessions (id, invite_id, study_id, state,
      started_at, submitted_at)
    values (session_id, invite_id, current_study, 'quality_hold',
      now() - interval '2 days 1 hour', now() - interval '2 days');
    insert into public.quality_scores (session_id, score, components_json,
      decision, decided_by) values (session_id, 100, '{}'::jsonb,
      'approve', '90400000-0000-4000-8000-000000000001');
    update public.sessions set state = 'approved' where id = session_id;
    insert into public.answers (id, session_id, study_id,
      guide_question_id, kind, sequence)
    values (answer_id, session_id, current_study,
      (select id from public.guide_questions where guide_questions.study_id = current_study
        and position = 1), 'text', 1);
    insert into public.transcripts (answer_id, study_id, provider, model,
      latency_ms, cost_micros)
    values (answer_id, current_study, 'respondent', 'typed', 0, 0);
    insert into pii.transcript_raw (transcript_id, raw_text)
    select id, 'Invented answer for Earnings state ' || n
    from public.transcripts where transcripts.answer_id = answer_id;
    if n > 1 then
      insert into public.payouts (id, session_id, respondent_id,
        amount_cents, state, idempotency_key)
      values (payout_id, session_id, '${owner.id}', 100,
        case n when 2 then 'pending' when 3 then 'ordered' when 4 then 'pending'
          else 'pending' end,
        'fictional:gate5-earnings:' || n);
      if n = 4 then
        insert into internal.gate2_sandbox_visa_intents (payout_id, session_id,
          respondent_id, amount_cents, recipient_name, recipient_email,
          country, product_id, verification_receipt, catalog_receipt)
        values (payout_id, session_id, '${owner.id}', 100,
          'Invented Earnings Recipient', 'invented@example.test', 'US',
          'sandbox_visa', 'synthetic:gate5earningsverified',
          'synthetic:gate5earningscatalog');
      end if;
    end if;
  end loop;
end;
$fixture$;
set role gate2_fictional_issuer;
do $issuer$
declare payout_id uuid := 'a9870000-0000-4000-8000-000000000054';
begin
  if not public.claim_gate2_payout_issuer(payout_id, 'fictional') then
    raise exception 'Distinct fictional issuer claim refused';
  end if;
  if not public.record_gate2_fictional_sandbox_visa_observation(
    payout_id, payout_id, 'sandbox_visa',
    'fictional:delivered:gate5-earnings', 'fictional:no-provider-order',
    'delivered', 100, clock_timestamp()) then
    raise exception 'Distinct fictional payout observation refused';
  end if;
end;
$issuer$;
reset role;
do $receipt$
begin
  if not exists (select 1 from internal.gate2_payout_issuer_claims as claim
    where claim.payout_id = 'a9870000-0000-4000-8000-000000000054' and
      claim.origin = 'fictional') or
    not exists (select 1 from public.gate2_payout_events
      where payout_id = 'a9870000-0000-4000-8000-000000000054' and
        observation_origin = 'fictional') then
    raise exception 'Distinct fictional issuer receipt missing';
  end if;
end;
$receipt$;`;
        execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres",
          "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: fixture });

        const payouts = await db.from("payouts")
          .select("state,tremendous_order_id").eq("respondent_id", owner.id);
        expect(payouts.error).toBeNull();
        expect(payouts.data?.map(({ state }) => state).sort())
          .toEqual(["delivered", "ordered", "pending", "pending"]);
        expect(payouts.data?.map(({ tremendous_order_id }) =>
          tremendous_order_id).filter(Boolean)).toEqual(["fictional:no-provider-order"]);

        await owner.page.setViewportSize({ width: 320, height: 740 });
        await owner.page.goto("/r/earnings");
        await owner.page.reload();
        const rows = owner.page.locator(".respondent-earnings-list li");
        await expect(rows).toHaveCount(5);
        await expect(rows.nth(0)).toContainText("Reward approved · payout not scheduled");
        await expect(rows.nth(1)).toContainText("Payout pending");
        await expect(rows.nth(1).getByTestId("gate5-mocked-payout-inline"))
          .toContainText("Pending payout simulated. No Visa order placed.");
        await expect(rows.nth(2)).toContainText("Payout ordered");
        await expect(rows.nth(2).getByTestId("gate5-mocked-payout-inline"))
          .toContainText("Payout order mocked. No Visa order placed.");
        await expect(rows.nth(3)).toContainText("Delivered");
        await expect(rows.nth(3).getByTestId("gate5-mocked-payout-inline"))
          .toContainText("Payout mocked. No Visa sent. This receipt is synthetic.");
        await expect(rows.nth(3)).toContainText("Receipt a9870000-0000-4000-8000-000000000054");
        await expect(rows.nth(4)).toContainText("Payment source unverified");
        await expect(rows.nth(4)).not.toContainText("Fictional product test");
        await expect(owner.page.getByRole("heading", { name: "Earned" })
          .locator("..")).toContainText("$5.00");
        await expect(owner.page.getByRole("heading", { name: "Delivered" })
          .locator("..")).toContainText("$1.00");
        expect(await owner.page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(320);

        const own = await owner.page.request.get("/api/respondent/earnings");
        expect(own.status()).toBe(200);
        const ownBody = await own.json() as { earnedCents: number; deliveredCents: number;
          containsFictionalMoney: boolean;
          sessions: { sessionId: string; payoutStatus: string;
            simulationProvenance: string }[] };
        expect(ownBody.earnedCents).toBe(500);
        expect(ownBody.deliveredCents).toBe(100);
        expect(ownBody.sessions.map(({ payoutStatus }) => payoutStatus))
          .toEqual(["awaiting_reservation", "pending", "ordered", "delivered", "pending"]);
        expect(ownBody.sessions.map(({ simulationProvenance }) => simulationProvenance))
          .toEqual(["fictional", "fictional", "fictional", "fictional", "unverified"]);
        expect(ownBody.containsFictionalMoney).toBe(true);
        expectPrivate(own);
        if (transitionPhase === "on") {
          const email = `gate5-money-researcher-${randomUUID()}@example.test`;
          const account = await db.auth.admin.createUser({ email, email_confirm: true });
          if (account.error || !account.data.user) throw new Error("Fictional researcher Auth failed");
          const membership = await db.from("researchers").insert({
            auth_user_id: account.data.user.id,
            organization_id: "90100000-0000-4000-8000-000000000001",
            terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
          });
          expect(membership.error).toBeNull();
          const otherOrganization = await db.from("organizations")
            .insert({ name: "Other fictional receipt tenant" }).select("id").single();
          if (otherOrganization.error || !otherOrganization.data)
            throw new Error("Other fictional tenant setup failed");
          const otherEmail = `gate5-money-other-tenant-${randomUUID()}@example.test`;
          const otherAccount = await db.auth.admin.createUser({
            email: otherEmail, email_confirm: true,
          });
          if (otherAccount.error || !otherAccount.data.user)
            throw new Error("Other fictional researcher Auth failed");
          const otherMembership = await db.from("researchers").insert({
            auth_user_id: otherAccount.data.user.id,
            organization_id: otherOrganization.data.id,
            terms_version: "synthetic-test", terms_accepted_at: new Date().toISOString(),
          });
          expect(otherMembership.error).toBeNull();
          const researcher = await browser.newContext({ baseURL: origin });
          try {
            const page = await researcher.newPage();
            await page.goto("/app/sign-in");
            await page.getByLabel("Email address").fill(email);
            await page.getByRole("button", { name: "Send sign-in link" }).click();
            const link = await deliveredEmail(page, email, origin,
              "/api/researcher/auth/callback");
            await page.goto(link.href);
            await expect(page).toHaveURL(/\/app\/mfa$/);
            const preMfa = await page.request.get(
              `/api/researcher/studies/${firstStudy}/receipt`);
            expect(preMfa.status()).toBe(403);
            expectPrivate(preMfa);
            expect(await preMfa.json()).toEqual({ ok: false });
            await page.getByRole("button", { name: "Show setup key" }).click();
            const secret = (await page.locator("main code").textContent())?.trim();
            if (!secret) throw new Error("Disposable MFA setup key missing");
            await page.getByLabel("Authenticator code").fill(totp(secret, Date.now()));
            await page.getByRole("button", { name: "Verify and continue" }).click();
            await expect(page.getByRole("heading", { name: "New study" })).toBeVisible();
            for (const path of ["tracking", "receipt"] as const) {
              const response = await page.request.get(
                `/api/researcher/studies/${firstStudy}/${path}`);
              expect(response.status(), path).toBe(200);
              expectPrivate(response);
              const body = await response.json();
              expect(JSON.stringify(body)).toContain(firstStudy);
              if (path === "receipt")
                expect(body.simulationProvenance).toBe("fictional");
            }
            const unverifiedReceipt = await page.request.get(
              `/api/researcher/studies/${unverifiedStudy}/receipt`);
            expect(unverifiedReceipt.status()).toBe(200);
            expectPrivate(unverifiedReceipt);
            expect((await unverifiedReceipt.json()).simulationProvenance)
              .toBe("unverified");
            const directFictional = directResearcherReceipt(container,
              account.data.user.id, firstStudy, "aal2");
            const directUnverified = directResearcherReceipt(container,
              account.data.user.id, unverifiedStudy, "aal2");
            expect(directFictional).toMatchObject({ studyId: firstStudy,
              totalCents: 10000, simulationProvenance: "fictional" });
            expect(directUnverified).toMatchObject({ studyId: unverifiedStudy,
              totalCents: 10000, simulationProvenance: "unverified" });
            expect(directResearcherReceipt(container, account.data.user.id,
              firstStudy, "aal1")).toBeNull();
            expect(directResearcherReceipt(container, otherAccount.data.user.id,
              firstStudy, "aal2")).toBeNull();
            const otherResearcher = await browser.newContext({ baseURL: origin });
            try {
              const otherPage = await otherResearcher.newPage();
              await otherPage.goto("/app/sign-in");
              await otherPage.getByLabel("Email address").fill(otherEmail);
              await otherPage.getByRole("button", { name: "Send sign-in link" }).click();
              const otherLink = await deliveredEmail(otherPage, otherEmail, origin,
                "/api/researcher/auth/callback");
              await otherPage.goto(otherLink.href);
              await expect(otherPage).toHaveURL(/\/app\/mfa$/);
              await otherPage.getByRole("button", { name: "Show setup key" }).click();
              const otherSecret = (await otherPage.locator("main code").textContent())?.trim();
              if (!otherSecret) throw new Error("Other fictional MFA setup key missing");
              await otherPage.getByLabel("Authenticator code")
                .fill(totp(otherSecret, Date.now()));
              await otherPage.getByRole("button", { name: "Verify and continue" }).click();
              await expect(otherPage.getByRole("heading", { name: "New study" })).toBeVisible();
              const crossTenant = await otherPage.request.get(
                `/api/researcher/studies/${firstStudy}/receipt`);
              expect(crossTenant.status()).toBe(404);
              expectPrivate(crossTenant);
              expect(await crossTenant.json()).toEqual({ ok: false });
            } finally {
              await otherResearcher.close();
            }
            await researcher.storageState({
              path: join(requireTransitionDir(), "money-researcher-state.json"),
            });
            await owner.context.storageState({
              path: join(requireTransitionDir(), "money-respondent-state.json"),
            });
          } finally {
            await researcher.close();
          }
        }
        const directSql = `begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '${owner.authUserId}', true);
select set_config('request.jwt.claims',
  '{"sub":"${owner.authUserId}","role":"authenticated"}', true);
select 'EARNINGS:' || public.read_gate2_current_respondent_earnings()::text;
rollback;`;
        const directOutput = execFileSync("docker", ["exec", "-i", container,
          "psql", "-U", "postgres", "-d", "postgres", "-At", "-q",
          "-v", "ON_ERROR_STOP=1"], { input: directSql, encoding: "utf8" });
        const directLine = directOutput.split(/\r?\n/).find((line) =>
          line.startsWith("EARNINGS:"));
        if (!directLine) throw new Error("Authenticated direct Earnings RPC returned no snapshot");
        const direct = JSON.parse(directLine.slice("EARNINGS:".length)) as {
          containsFictionalMoney: boolean;
          sessions: { simulationProvenance: string }[];
          referral: { simulationProvenance: string } };
        expect(direct.containsFictionalMoney).toBe(true);
        expect(direct.sessions.map(({ simulationProvenance }) => simulationProvenance))
          .toEqual(["fictional", "fictional", "fictional", "fictional", "unverified"]);
        expect(direct.referral.simulationProvenance).toBe("unverified");

        await other.page.goto(`/r/earnings?respondentId=${owner.id}`);
        await expect(other.page.getByText("No approved study rewards yet.")).toBeVisible();
        await expect(other.page.getByRole("heading", { name: "Earned" })
          .locator("..")).toContainText("$0.00");
        await expect(other.page.locator("body"))
          .not.toContainText("a9870000-0000-4000-8000-000000000054");
        const otherRead = await other.page.request.get(
          `/api/respondent/earnings?respondentId=${owner.id}`);
        expect(otherRead.status()).toBe(200);
        const otherBody = await otherRead.json() as { earnedCents: number;
          deliveredCents: number; sessions: unknown[] };
        expect(otherBody).toMatchObject({ earnedCents: 0, deliveredCents: 0,
          sessions: [] });
        expect(JSON.stringify(otherBody)).not.toContain("a9870000-0000-4000-8000-000000000024");
      } finally {
        await owner.context.close();
        await other.context.close();
      }
    });

  test("withholds persisted fictional money on all three signed-in routes after flag-off",
    async ({ browser, baseURL }) => {
      test.skip(transitionPhase !== "off", "Requires the second app phase.");
      const origin = loopbackOrigin(baseURL);
      const directory = requireTransitionDir();
      const respondent = await browser.newContext({ baseURL: origin,
        storageState: join(directory, "money-respondent-state.json") });
      const researcher = await browser.newContext({ baseURL: origin,
        storageState: join(directory, "money-researcher-state.json") });
      try {
        const requests = [
          { context: respondent, path: "/api/respondent/earnings" },
          { context: researcher, path: `/api/researcher/studies/${firstStudy}/tracking` },
          { context: researcher, path: `/api/researcher/studies/${firstStudy}/receipt` },
          { context: researcher, path: `/api/researcher/studies/${unverifiedStudy}/receipt` },
        ];
        for (const { context, path } of requests) {
          const page = await context.newPage();
          const response = await page.request.get(path);
          expect(response.status(), path).toBe(404);
          expectPrivate(response);
          const body = await response.text();
          expect(JSON.parse(body)).toEqual({ ok: false });
          expect(body).not.toMatch(/a9870000|fictional|10000|receipt/i);
        }
        const db = localService();
        const persisted = await db.from("gate2_quote_snapshots")
          .select("id").eq("study_id", firstStudy).single();
        expect(persisted.error).toBeNull();
        expect(persisted.data?.id).toBeTruthy();
      } finally {
        await respondent.close();
        await researcher.close();
      }
    });
});
