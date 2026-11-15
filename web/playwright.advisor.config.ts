import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser', testMatch: 'advisor.spec.ts', timeout: 90000,
  expect: { timeout: 12000 }, workers: 1, retries: 0, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3059', headless: true, timezoneId: 'America/New_York', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: { command: 'node ./node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3059',
    url: 'http://127.0.0.1:3059', reuseExistingServer: false, timeout: 120000,
    env: { HOOPSEDGE_DEMO: '1', HOOPSEDGE_UI_FIXTURE: '1', ANTHROPIC_API_KEY: '' } },
});
