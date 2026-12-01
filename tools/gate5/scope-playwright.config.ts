import { defineConfig, devices } from "@playwright/test";

// The scope runner owns and records the app process. Playwright must never
// launch or reuse a web server whose PID the recovery marker cannot verify.
if (process.env.ENVOI_GATE5_ALT_SCOPE &&
    process.env.ENVOI_GATE5_ALT_SCOPE !== "1") {
  throw new Error("Unexpected alternate-scope selector");
}
const origin = process.env.ENVOI_GATE5_ALT_SCOPE === "1"
  ? "http://127.0.0.1:55700" : "http://127.0.0.1:3100";
export default defineConfig({
  testDir: "../../apps/web/e2e",
  forbidOnly: true,
  retries: 0,
  use: { baseURL: origin, trace: "retain-on-failure" },
  projects: [{ name: "desktop-chromium", use: devices["Desktop Chrome"] }],
});
