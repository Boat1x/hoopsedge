import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.ts",
  snapshotPathTemplate: "{testDir}/{testFilePath}-snapshots/{testName}/{arg}-{platform}{ext}",
  fullyParallel: true,
  // The Windows visual shards each run a native-zoom browser. Avoid competing
  // renderer processes on the small hosted machines; shards provide parallelism.
  workers: process.env.CI ? 1 : 3,
  timeout: process.env.CI ? 120_000 : 60_000,
  maxFailures: process.env.CI ? 1 : 0,
  expect: { timeout: 8_000, toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: .002 } },
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: {
    command: "node tests/browser/server.mjs",
    url: "http://127.0.0.1:3100/game/401909910?d=2026-11-02",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
