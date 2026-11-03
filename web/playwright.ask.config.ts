import { defineConfig } from "@playwright/test";
import analysis from "./playwright.analysis.config";
export default defineConfig({
  ...analysis,
  testMatch: "ask.spec.ts",
  use: { ...analysis.use, baseURL: "http://127.0.0.1:3042" },
  webServer: {
    ...(analysis.webServer as object),
    command:
      "node --require ./tests/browser/fixed-clock.cjs ./node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3042",
    url: "http://127.0.0.1:3042",
    reuseExistingServer: false,
    env: {
      HOOPSEDGE_DEMO: "1",
      HOOPSEDGE_ANALYSIS_FIXTURE: "1",
      NODE_OPTIONS: "--require ./tests/browser/fixed-clock.cjs",
    },
  },
});
