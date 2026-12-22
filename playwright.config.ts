import { defineConfig, devices } from "@playwright/test";

/**
 * Cross-role end-to-end tests: customer, vendor, rider, manager, admin.
 *
 * Needs a server started WITHOUT the outgoing-message keys, so the OTP code
 * comes back on screen (the existing dev-only path in /api/auth/otp/request) and
 * no push or SMS reaches a real person:
 *
 *   RENFLAIR_API_KEY= ONESIGNAL_REST_API_KEY= ORDER_SMS_URL= npm run dev
 *
 * Writes to whatever database .env.local points at. See e2e/README.md.
 */
export default defineConfig({
  testDir: "./e2e/tests",
  globalSetup: "./e2e/open-shop.ts",
  globalTeardown: "./e2e/close-shop.ts",
  // Files run side by side. lifecycle.spec.ts and fixes.spec.ts write orders, on the test shop only.
  workers: 4,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3005",
    // Watch it: E2E_SLOWMO=600 npx playwright test --headed --workers=1
    launchOptions: { slowMo: Number(process.env.E2E_SLOWMO ?? 0) },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "web",
      testMatch: /.*\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
