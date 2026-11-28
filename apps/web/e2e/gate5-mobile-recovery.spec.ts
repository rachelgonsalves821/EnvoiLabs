import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { devices, expect, test } from "@playwright/test";
import { loopbackOrigin } from "./support/disposable-auth";

test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
  process.env.ENVOI_GATE5_MOBILE_RECOVERY !== "1",
"Requires the opt-in fictional loopback recovery stack.");

test("mobile emulation shows privacy choices, recording and typed fallback", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const origin = loopbackOrigin(baseURL);
  const researcher = JSON.parse(readFileSync(resolve(process.cwd(), ".gate5-auth",
    "gate5-mobile.json"), "utf8")) as { studyId: string; researcherStatePath: string;
      mobileCases: { width: number; inviteId: string; question: string; statePath: string }[] };
  expect(researcher.mobileCases).toHaveLength(2);
  const selected = testInfo.project.name === "mobile-webkit"
    ? researcher.mobileCases[0] : researcher.mobileCases[1];
  if (!selected) throw new Error("Fictional mobile respondent is missing.");
  const device = testInfo.project.name === "mobile-webkit"
    ? devices["iPhone 13"] : devices["Pixel 7"];
  const context = await browser.newContext({ ...device, baseURL: origin,
    storageState: selected.statePath, viewport: { width: selected.width, height: 700 },
    reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      const observed = window as typeof window & { __gate5WebglAttempts?: number };
      observed.__gate5WebglAttempts = 0;
      if (navigator.mediaDevices) {
        Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
          configurable: true,
          value: async () => { throw new DOMException("Fictional microphone denial", "NotAllowedError"); },
        });
      }
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement,
        ...args: Parameters<typeof original>) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(String(args[0]))) {
          observed.__gate5WebglAttempts = (observed.__gate5WebglAttempts ?? 0) + 1;
          return null;
        }
        return original.apply(this, args);
      } as typeof original;
    });
    await page.goto("/r/onboarding");
    await page.getByRole("button", { name: "Review privacy choices" }).click();
    await expect(page.getByRole("checkbox", { name: /Keep my study answers/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /Record my voice answers/ })).toBeChecked();
    await page.goto(`/r/interviews/${selected.inviteId}`);
    await expect(page.getByRole("heading", { name: selected.question })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start recording" })).toBeVisible();
    const fallback = page.locator(".ev-echo");
    await expect(fallback).toBeVisible();
    await expect(fallback.locator("canvas.ev-echo-canvas")).toHaveCount(1);
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { __gate5WebglAttempts?: number }).__gate5WebglAttempts ?? 0))
      .toBeGreaterThan(0);
    const visibleFallback = await fallback.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, width: element.getBoundingClientRect().width,
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
    });
    expect(visibleFallback.reduced).toBe(true);
    expect(visibleFallback.width).toBeGreaterThan(0);
    expect(visibleFallback.background).not.toBe("rgba(0, 0, 0, 0)");
    await page.getByRole("button", { name: "Start recording" }).click();
    await expect(page.getByRole("alert")
      .filter({ hasText: /Microphone access is blocked|Voice recording is unavailable/ }))
      .toBeVisible();
    const typedFallback = page.getByRole("button", { name: "Type instead" });
    await typedFallback.focus();
    await expect(typedFallback).toBeFocused();
    await page.keyboard.press("Enter");
    const answer = page.getByRole("textbox", { name: "Type your answer" });
    await expect(answer).toBeVisible();
    await answer.fill("Fictional typed fallback answer.");
    await page.getByRole("button", { name: "Save answer" }).click();
    await expect(page.getByRole("heading", { name: "What did you compare?" }))
      .toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(selected.width);
    const researchContext = await browser.newContext({ ...device, baseURL: origin,
      storageState: researcher.researcherStatePath,
      viewport: { width: selected.width, height: 700 } });
    try {
      const tracking = await researchContext.newPage();
      await tracking.goto(`/app/studies/${researcher.studyId}`);
      await tracking.reload();
      await expect(tracking.getByRole("region", { name: "Study tracking" })
        .getByTestId("gate5-simulated-payment-inline"))
        .toContainText("Payment simulated. No card charged.");
    } finally { await researchContext.close(); }
  } finally { await context.close(); }
});
