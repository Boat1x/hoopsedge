import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', testMatch: ['analysis.spec.ts', 'nhl.spec.ts', 'home.spec.ts'], timeout: 90000,
  expect: { timeout: 12000 }, workers: 1, retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:3037', headless: true, colorScheme: 'light', timezoneId: 'America/New_York', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: { command: 'node --require ./tests/browser/fixed-clock.cjs ./node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3037',
    url: 'http://127.0.0.1:3037', reuseExistingServer: !process.env.CI, timeout: 120000,
    env: { HOOPSEDGE_DEMO: '1', HOOPSEDGE_ANALYSIS_FIXTURE: '1', NODE_OPTIONS: '--require ./tests/browser/fixed-clock.cjs' } },
});
