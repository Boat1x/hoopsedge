import { fileURLToPath } from "node:url";
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', testMatch: 'date.spec.ts', timeout: 60000, workers: 1, retries: 0,
  expect: { timeout: 12000 }, reporter: [['list'], ['html', { outputFolder: 'date-report', open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:3039', headless: true, timezoneId: 'America/New_York', trace: 'retain-on-failure' },
  webServer: { command: 'node --require ./tests/browser/fixed-clock.cjs ./node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3039',
    url: 'http://127.0.0.1:3039', timeout: 120000,
    env: { HOOPSEDGE_DEMO: '1', HOOPSEDGE_ANALYSIS_FIXTURE: '1', HOOPSEDGE_DATE_FIXTURE: '1', HOOPSEDGE_TEST_CLOCK_FILE: fileURLToPath(new URL('./tests/browser/date-clock.txt', import.meta.url)), NODE_OPTIONS: '--require ./tests/browser/fixed-clock.cjs' } },
});
