import { defineConfig, devices } from "@playwright/test";

// The scope runner owns and records the app process. Playwright must never
// launch or reuse a web server whose PID the recovery marker cannot verify.
export default defineConfig({
  testDir: "../../apps/web/e2e",
  forbidOnly: true,
  retries: 0,
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure" },
  projects: [{ name: "desktop-chromium", use: devices["Desktop Chrome"] }],
});
