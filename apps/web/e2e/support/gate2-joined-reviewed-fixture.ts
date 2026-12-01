import { randomUUID } from "node:crypto";
import { expect, type Browser } from "@playwright/test";
import { deliveredEmail, localService, loopbackOrigin } from "./disposable-auth";

type Service = ReturnType<typeof localService>;
type Offer = { id: string; respondent_id: string };

export type JoinedReviewedInput = {
  browser: Browser;
  origin: string;
  service: Service;
  studyId: string;
  quoteId: string;
  researcherAuthId: string;
  offers: Offer[];
  respondentIds: string[];
  respondentEmails: string[];
};

const firstAnswer = "Synthetic 😀 answer 1 about a meal decision. " +
  "Avery Fictional, avery.fictional@example.test, 555-010-0842, " +
  "42 Fictional Lane, Imaginary Works Inc.";
const profile = [
  ["age_range", "25-34"], ["gender", "undisclosed"],
  ["student_year", "not_student"], ["lives_on_campus", false],
  ["online_shopping_frequency", "weekly"], ["region_zip", "02139"],
  ["food_orders_per_week", 2], ["interests", ["Food and drink"]],
] as const;

function requireFictionalProject(origin: string) {
  if (process.env.ENVOI_GATE5_JOINED_REPORT_FIXTURE !== "1" ||
      process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
      process.env.VERCEL_ENV || process.env.OPENAI_API_KEY ||
      process.env.GROQ_API_KEY || process.env.STRIPE_SECRET_KEY ||
      process.env.TREMENDOUS_API_KEY ||
      loopbackOrigin(origin) !== origin ||
      loopbackOrigin(process.env.SUPABASE_URL) !==
        "http://127.0.0.1:54321") {
    throw new Error("The joined reviewed fixture requires its disposable local project.");
  }
}

/** Local-only browser and restricted-RPC fixture; never writes quality rows directly. */
export async function runGate2JoinedReviewedFixture(input: JoinedReviewedInput) {
  requireFictionalProject(input.origin);
  const { service, studyId, quoteId, researcherAuthId, offers,
    respondentIds, respondentEmails } = input;
  if (offers.length !== 10 || respondentIds.length !== 10 ||
      respondentEmails.length !== 10 ||
      new Set(offers.map(({ id }) => id)).size !== 10 ||
      new Set(offers.map(({ respondent_id }) => respondent_id)).size !== 10 ||
      new Set(respondentIds).size !== 10 ||
      offers.some(({ respondent_id }) => !respondentIds.includes(respondent_id))) {
    throw new Error("The joined fixture needs ten distinct purchased offers.");
  }
  const guide = await service.from("guide_questions")
    .select("position,text").eq("study_id", studyId).order("position");
  if (guide.error || !guide.data || guide.data.length !== 5 ||
      guide.data.some(({ position }, index) => position !== index + 1)) {
    throw new Error("The UI-authored five-question guide is missing.");
  }
  const questions = guide.data;
  const quote = await service.from("gate2_quote_snapshots")
    .select("id,study_id,total_cents").eq("id", quoteId).single();
  if (quote.error || quote.data?.study_id !== studyId ||
      quote.data.total_cents !== 10_000) {
    throw new Error("The UI-authored frozen quote is missing.");
  }

  // A verified standby profile exists before the reviewed removal, allowing
  // the normal replacement allocator to fill exactly the purchased slot.
  const standbyEmail = `gate2-joined-standby-${randomUUID()}@example.test`;
  const standbyUser = await service.auth.admin.createUser({
    email: standbyEmail, email_confirm: true,
  });
  if (standbyUser.error || !standbyUser.data.user)
    throw new Error("The fictional standby identity is unavailable.");
  const standby = await service.rpc("provision_email_respondent", {
    supplied_user_id: standbyUser.data.user.id,
  });
  if (standby.error || !standby.data)
    throw new Error("The fictional standby profile is unavailable.");
  const facts = await service.from("profile_attributes").insert(profile.map(
    ([key, value_json]) => ({ respondent_id: standby.data, key, value_json,
      source: "signup" })));
  if (facts.error) throw new Error("The fictional standby facts were rejected.");
  const grants = await service.from("consents").insert(
    ["retention", "researcher_access"].map((purpose) => ({
      respondent_id: standby.data, purpose, granted: true,
      text_version: "synthetic-joined-review-fixture",
    })));
  if (grants.error) throw new Error("The fictional standby grants were rejected.");

  async function submit(offerId: string, email: string, first: boolean) {
    const context = await input.browser.newContext({ baseURL: input.origin });
    try {
      const page = await context.newPage();
      await page.goto("/r/signup");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("checkbox", { name: /18 or older/ }).check();
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      await expect.poll(async () => (await context.cookies(input.origin +
        "/api/respondent/auth/callback"))
        .some(({ name }) => name === "envoi-respondent-age")).toBe(true);
      const link = await deliveredEmail(page, email, input.origin,
        "/api/respondent/auth/callback");
      await page.goto(link.href);
      await expect(page).toHaveURL(input.origin + "/r/status");
      await page.goto("/r");
      await page.getByRole("button", { name: "Start answering" }).click();
      await expect(page).toHaveURL(input.origin + `/r/interviews/${offerId}`);
      for (const [index, question] of questions.entries()) {
        await expect(page.getByRole("heading", { name: question.text })).toBeVisible();
        await page.getByRole("textbox", { name: "Type your answer" })
          .fill(first && index === 0 ? firstAnswer :
            `Synthetic joined study answer ${index + 1}`);
        await page.getByRole("button", { name: "Save answer" }).click();
      }
      await page.getByRole("button", { name: "Submit interview" }).click();
      await expect(page.getByText("Pending quality check")).toBeVisible();
      const session = await service.from("sessions").select("id,state")
        .eq("invite_id", offerId).single();
      if (session.error || session.data?.state !== "quality_hold")
        throw new Error("The fictional interview did not reach quality hold.");
      return session.data.id;
    } finally { await context.close(); }
  }

  const approvedSessionIds: string[] = [];
  let removedSessionId = "";
  for (const [index, offer] of offers.entries()) {
    const email = respondentEmails[respondentIds.indexOf(offer.respondent_id)];
    if (!email) throw new Error("A purchased respondent identity is missing.");
    const sessionId = await submit(offer.id, email, index === 0);
    const remove = index === 9;
    const decision = await service.rpc("decide_gate2_marketplace_quality", {
      supplied_study_id: studyId, supplied_quote_id: quoteId,
      supplied_session_id: sessionId, supplied_actor_auth_id: researcherAuthId,
      supplied_decision: remove ? "remove" : "approve",
      supplied_score: remove ? 0 : 100,
      supplied_components: { synthetic: true },
      supplied_reason: remove ? "Synthetic reviewed removal" : null,
    });
    if (decision.error || decision.data?.decision !==
        (remove ? "remove" : "approve")) {
      throw new Error("The restricted fictional quality decision failed.");
    }
    if (remove) {
      if (decision.data.replacement?.created !== 1)
        throw new Error("The reviewed removal did not create one replacement.");
      removedSessionId = sessionId;
    } else approvedSessionIds.push(sessionId);
  }
  const replacement = await service.from("invites").select("id,state,reward_cents")
    .eq("study_id", studyId).eq("respondent_id", standby.data).single();
  if (replacement.error || replacement.data?.state !== "invited" ||
      replacement.data.reward_cents !== 500) {
    throw new Error("The purchased replacement offer is missing.");
  }
  const replacementSession = await submit(replacement.data.id, standbyEmail, false);
  const approved = await service.rpc("decide_gate2_marketplace_quality", {
    supplied_study_id: studyId, supplied_quote_id: quoteId,
    supplied_session_id: replacementSession,
    supplied_actor_auth_id: researcherAuthId, supplied_decision: "approve",
    supplied_score: 100, supplied_components: { synthetic: true },
    supplied_reason: null,
  });
  if (approved.error || approved.data?.decision !== "approve")
    throw new Error("The fictional replacement was not approved.");
  approvedSessionIds.push(replacementSession);
  const states = await service.from("sessions").select("id,state,invite_id")
    .eq("study_id", studyId).in("state", ["approved", "removed"]);
  if (states.error || states.data?.filter(({ state }) => state === "approved").length !== 10 ||
      states.data.filter(({ state }) => state === "removed").length !== 1 ||
      new Set(approvedSessionIds).size !== 10 ||
      !states.data.some(({ id, state }) => id === removedSessionId && state === "removed")) {
    throw new Error("The fictional reviewed cohort is not ten distinct completes.");
  }
  const firstSavedAnswer = await service.from("answers").select("id")
    .eq("session_id", approvedSessionIds[0] ?? "").eq("sequence", 1).single();
  if (firstSavedAnswer.error || !firstSavedAnswer.data)
    throw new Error("The first approved source answer is missing.");
  return { studyId, quoteId, approvedSessionIds, removedSessionId,
    firstOfferId: offers[0]!.id,
    firstRespondentId: offers[0]!.respondent_id,
    firstAnswerId: firstSavedAnswer.data.id };
}
