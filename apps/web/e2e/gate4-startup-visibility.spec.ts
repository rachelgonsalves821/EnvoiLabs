import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { expect, test } from "@playwright/test";
import { loopbackOrigin } from "./support/disposable-auth";

test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
  process.env.ENVOI_GATE4_STARTUP_VISIBILITY !== "1",
"Requires an explicitly enabled fictional loopback interview.");
test.skip(({ browserName }) => browserName !== "chromium", "Use isolated local Chromium.");

test("initially hidden interview starts on visibility and ignores a held stale reply", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const origin = loopbackOrigin(baseURL);
  const fixture = JSON.parse(process.env.ENVOI_GATE4_STARTUP_CASE ?? "null") as {
    inviteId?: string; question?: string; statePath?: string;
  } | null;
  if (!fixture || !fixture.inviteId || !/^[0-9a-f-]{36}$/i.test(fixture.inviteId) ||
    !fixture.question || !fixture.statePath || !isAbsolute(fixture.statePath) ||
    !existsSync(fixture.statePath)) throw new Error("Supply a signed-in fictional typed interview case.");
  const state = JSON.parse(readFileSync(fixture.statePath, "utf8")) as {
    cookies?: { domain: string }[]; origins?: { origin: string }[];
  };
  if (!state.cookies?.length || !state.cookies.every(({ domain }) => domain === "127.0.0.1") ||
    !state.origins?.every(({ origin: saved }) => saved === origin)) {
    throw new Error("Signed-in state must contain only the local loopback origin.");
  }

  const context = await browser.newContext({ baseURL: origin, storageState: fixture.statePath,
    viewport: { width: 360, height: 700 }, isMobile: true, hasTouch: true });
  try {
    await context.addInitScript(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    });
    const page = await context.newPage();
    let starts = 0;
    let firstStatus = 0;
    let signalFirst: () => void = () => {};
    const first = new Promise<void>((resolve) => { signalFirst = resolve; });
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let signalReleased: () => void = () => {};
    const released = new Promise<void>((resolve) => { signalReleased = resolve; });
    await page.route("**/api/respondent/sessions/start", async (route) => {
      starts += 1;
      const response = await route.fetch();
      if (starts === 1) {
        firstStatus = response.status();
        signalFirst();
        await firstGate;
        // The page may abort the held fetch when hidden; the stale reply must stay inert either way.
        await route.fulfill({ response }).catch(() => {});
        signalReleased();
      } else {
        await route.fulfill({ response });
      }
    });
    await page.goto(`/r/interviews/${fixture.inviteId}`);
    // Wait for React to hydrate the opening card while visibility is still hidden.
    await page.waitForFunction(() => {
      const card = document.querySelector(".respondent-welcome");
      return card && Object.keys(card).some((key) => key.startsWith("__reactFiber$") ||
        key.startsWith("__reactProps$"));
    });
    await page.waitForTimeout(100);
    expect(starts).toBe(0);
    await expect(page.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);

    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await first;
    expect(firstStatus).toBe(200);
    expect(starts).toBe(1);
    await expect(page.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);

    await page.evaluate(() => {
      const tracked = window as Window & { __gate4StaleControls?: number; __gate4Observer?: MutationObserver };
      tracked.__gate4StaleControls = 0;
      tracked.__gate4Observer = new MutationObserver((changes) => {
        for (const change of changes) for (const node of change.addedNodes) {
          if (node instanceof Element && (node.matches("textarea, [role='textbox']") ||
            node.querySelector("textarea, [role='textbox']"))) {
            tracked.__gate4StaleControls = (tracked.__gate4StaleControls ?? 0) + 1;
          }
        }
      });
      tracked.__gate4Observer.observe(document.body, { childList: true, subtree: true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    releaseFirst();
    await released;
    await expect(page.getByRole("textbox", { name: "Type your answer" })).toHaveCount(0);
    expect(starts).toBe(1);
    expect(await page.evaluate(() => {
      const tracked = window as Window & { __gate4StaleControls?: number; __gate4Observer?: MutationObserver };
      tracked.__gate4Observer?.disconnect();
      return tracked.__gate4StaleControls ?? 0;
    })).toBe(0);

    await page.evaluate(() => {
      Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => starts).toBe(2);
    await expect(page.getByRole("heading", { name: fixture.question })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Type your answer" })).toBeVisible();
  } finally { await context.close(); }
});
