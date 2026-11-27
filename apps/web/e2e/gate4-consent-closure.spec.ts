import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { expect, test } from "@playwright/test";
import { loopbackOrigin } from "./support/disposable-auth";

test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
  process.env.ENVOI_GATE4_CONSENT_CLOSURE !== "1",
"Requires an explicitly enabled fictional loopback stack.");
test.skip(({ browserName }) => browserName !== "chromium", "Use isolated local Chromium.");

test("hidden reply cannot reopen a withdrawn interview at narrow widths", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const origin = loopbackOrigin(baseURL);
  const cases = JSON.parse(process.env.ENVOI_GATE4_CONSENT_CASES ?? "null") as
    { width: number; respondentId: string; inviteId: string; question: string; statePath: string }[] | null;
  if (!Array.isArray(cases) || cases.length !== 2 ||
    cases[0]?.width !== 320 || cases[1]?.width !== 360 ||
    new Set(cases.map(({ respondentId }) => respondentId)).size !== 2 ||
    new Set(cases.map(({ inviteId }) => inviteId)).size !== 2 ||
    new Set(cases.map(({ statePath }) => statePath)).size !== 2) {
    throw new Error("Supply separate fictional respondent/invite cases for 320 and 360 pixels.");
  }

  for (const { respondentId, inviteId, question, statePath } of cases) {
    if (!/^[0-9a-f-]{36}$/i.test(respondentId) ||
      !/^[0-9a-f-]{36}$/i.test(inviteId) || !question || !isAbsolute(statePath) ||
      !existsSync(statePath)) throw new Error("A fictional consent case is incomplete.");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as {
      cookies?: { domain: string }[]; origins?: { origin: string }[];
    };
    if (!state.cookies?.length || !state.cookies.every(({ domain }) => domain === "127.0.0.1") ||
      !state.origins?.every(({ origin: saved }) => saved === origin)) {
      throw new Error("Signed-in state must contain only the local loopback origin.");
    }
  }

  for (const { width, inviteId, question, statePath } of cases) {
    const context = await browser.newContext({ baseURL: origin, storageState: statePath,
      viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
    try {
      const interview = await context.newPage();
      let holdNext = false;
      let afterWithdrawal = false;
      let heldStatus = 0;
      const fresh: { status: number; body: unknown }[] = [];
      let signalHeld: () => void = () => {};
      const held = new Promise<void>((resolve) => { signalHeld = resolve; });
      let releaseHeld: () => void = () => {};
      const heldGate = new Promise<void>((resolve) => { releaseHeld = resolve; });
      let signalReleased: () => void = () => {};
      const released = new Promise<void>((resolve) => { signalReleased = resolve; });
      await interview.route("**/api/respondent/sessions/start", async (route) => {
        const response = await route.fetch();
        if (holdNext) {
          holdNext = false;
          heldStatus = response.status();
          signalHeld();
          await heldGate;
          await route.fulfill({ response });
          signalReleased();
          return;
        }
        if (afterWithdrawal) {
          fresh.push({ status: response.status(), body: await response.json().catch(() => null) });
        }
        await route.fulfill({ response });
      });
      await interview.goto(`/r/interviews/${inviteId}`);
      await expect(interview.getByRole("heading", { name: question })).toBeVisible();
      await expect(interview.getByRole("textbox", { name: "Type your answer" })).toBeVisible();

      holdNext = true;
      await interview.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await held;
      expect(heldStatus).toBe(200);
      await interview.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(interview.getByRole("heading", { name: question })).toHaveCount(0);
      await interview.evaluate(() => {
        const tracked = window as Window & {
          __gate4StaleTextboxes?: number; __gate4StaleObserver?: MutationObserver;
        };
        tracked.__gate4StaleTextboxes = 0;
        tracked.__gate4StaleObserver = new MutationObserver((changes) => {
          for (const change of changes) for (const added of change.addedNodes) {
            if (added instanceof Element && (added.matches("textarea, [role='textbox']") ||
              added.querySelector("textarea, [role='textbox']"))) {
              tracked.__gate4StaleTextboxes = (tracked.__gate4StaleTextboxes ?? 0) + 1;
            }
          }
        });
        tracked.__gate4StaleObserver.observe(document.body, { childList: true, subtree: true });
      });

      const privacy = await context.newPage();
      await privacy.goto("/r/onboarding");
      await privacy.getByRole("button", { name: "Review privacy choices" }).click();
      await privacy.getByRole("checkbox", { name: /Keep my study answers/ }).uncheck();
      await privacy.getByRole("button", { name: "Save privacy choices" }).click();
      await expect(privacy.getByRole("heading", { name: "Your account is ready" })).toBeVisible();
      await privacy.close();

      releaseHeld();
      await released;
      await expect(interview.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);
      afterWithdrawal = true;
      await interview.evaluate(() => {
        Reflect.deleteProperty(document, "visibilityState");
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect.poll(() => fresh.length).toBeGreaterThan(0);
      expect(fresh[0]).toEqual({ status: 409, body: { ok: false } });
      const closed = interview.getByRole("alert").filter({ hasText: "This interview isn’t available anymore." });
      await expect(closed).toBeVisible();
      await expect(closed).toHaveText("This interview isn’t available anymore.");
      await expect(closed).toBeFocused();
      await expect(interview.getByRole("heading", { name: question })).toHaveCount(0);
      await expect(interview.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);
      await expect(interview.getByRole("button", { name: /Start recording|Stop recording|Type instead/ }))
        .toHaveCount(0);
      expect(await interview.evaluate(() => {
        const tracked = window as Window & {
          __gate4StaleTextboxes?: number; __gate4StaleObserver?: MutationObserver;
        };
        tracked.__gate4StaleObserver?.disconnect();
        return tracked.__gate4StaleTextboxes ?? 0;
      })).toBe(0);
      const readsBeforeReload = fresh.length;
      await interview.reload();
      await expect.poll(() => fresh.length).toBeGreaterThan(readsBeforeReload);
      expect(fresh.at(-1)).toEqual({ status: 409, body: { ok: false } });
      await expect(closed).toBeVisible();
      await expect(closed).toBeFocused();
      await expect(interview.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);
      await expect(interview.getByRole("button", { name: /Start recording|Stop recording|Type instead/ }))
        .toHaveCount(0);
    } finally { await context.close(); }
  }
});
