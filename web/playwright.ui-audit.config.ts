import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser', testMatch: ['advisor.spec.ts', 'ui-audit.spec.ts'],
  timeout: 90_000, expect: { timeout: 15_000 }, workers: 1, retries: 0,
  reporter: [['list']], outputDir: 'test-results/ui-audit',
  use: { baseURL: 'http://127.0.0.1:3059', headless: true, timezoneId: 'America/New_York', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: {
    command: 'node tests/fixtures/comparison.mjs --write && node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3059',
    url: 'http://127.0.0.1:3059', reuseExistingServer: !process.env.CI, timeout: 120_000,
    env: { HOOPSEDGE_DEMO: '1', HOOPSEDGE_UI_FIXTURE: '1', ANTHROPIC_API_KEY: '' },
  },
});
