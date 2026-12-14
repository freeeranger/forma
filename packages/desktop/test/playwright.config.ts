/**
 * The desktop app, end to end: Playwright starts Electron (the built app in dist/, or a packaged one
 * with DESIGN_DESKTOP_EXE) and drives its windows. Build first: npm run build -w @design/desktop.
 */
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 5 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  outputDir: "../test-results",
  use: { trace: "retain-on-failure", screenshot: "only-on-failure", actionTimeout: 15_000 },
});
