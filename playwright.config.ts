/**
 * End-to-end tests (e2e/*.spec.ts): each spec drives the real editor against its own fresh
 * design server. Build first (`npm run build`); `npm run test:e2e` runs them in Chromium,
 * `npm run test:e2e:browsers` runs the cross-browser ones (tagged @browsers) in Firefox and WebKit too.
 */
import { defineConfig, devices } from "@playwright/test";

const ci = !!process.env.CI;

export default defineConfig({
  testDir: "e2e",
  // Scenario suites: one long test per file.
  timeout: 10 * 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // Each test runs a server with its own headless Chromium (renders, reviews) beside the test's browser: half the cores.
  workers: ci ? 2 : "50%",
  retries: ci ? 1 : 0,
  forbidOnly: ci,
  reporter: ci ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  outputDir: "test-results",
  use: {
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 } } },
    { name: "firefox", grep: /@browsers/, use: { ...devices["Desktop Firefox"], viewport: { width: 1600, height: 1000 } } },
    { name: "webkit", grep: /@browsers/, use: { ...devices["Desktop Safari"], viewport: { width: 1600, height: 1000 } } },
  ],
});
