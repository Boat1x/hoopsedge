import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const shots = process.env.HOOPSEDGE_SCREENSHOTS || 'test-results/analysis-screenshots';
mkdirSync(shots, { recursive: true });

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  const dialog = page.getByRole('dialog');
  if (await dialog.count()) expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
}

for (const width of [1440, 390]) {
  test(`${width}px NHL demo board, native matchup modal and sport navigation`, async ({ page }) => {
    page.setDefaultTimeout(12_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height: 1000 });
    // The existing harness enables visibly labeled synthetic demo data locally.
    // No browser request may reach an NHL feed, sportsbook or other external host.
    await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto('/nhl');
    await expect(page.getByRole('heading', { level: 1, name: 'NHL analysis' })).toBeVisible();
    await expect(page.getByText('Demo data', { exact: true })).toBeVisible();
    await expect(page.locator('.gslip')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Sport' }).getByRole('link', { name: 'NHL Hockey' })).toHaveAttribute('aria-current', 'page');
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-board-${width}.png`), animations: 'disabled' });

    const open = page.getByRole('button', { name: 'Open NJD at NYR matchup' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'NJD at NYR', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'After 60 minutes' })).toBeVisible();
    await dialog.getByLabel('Total goals threshold', { exact: true }).fill('6');
    await expect(dialog.getByLabel('Threshold probabilities')).toContainText('Push');
    await expect(dialog.getByLabel('Threshold probabilities')).toContainText('Over 6');
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-matchup-${width}.png`), animations: 'disabled' });

    await dialog.getByRole('tab', { name: 'Players', exact: true }).click();
    await dialog.getByLabel('Search NHL players').fill('Sample');
    await dialog.getByLabel('Team', { exact: true }).selectOption('demo-nyr');
    await expect(dialog.getByRole('article', { name: /NYR Sample.*projection/ })).toHaveCount(4);
    await expect(dialog.getByRole('article', { name: /NJD Sample.*projection/ })).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-players-${width}.png`), animations: 'disabled' });

    await dialog.getByRole('tab', { name: 'Goalies', exact: true }).click();
    await expect(dialog.getByText(/assumed 60-minute workload/)).toBeVisible();
    await expect(dialog.getByText(/Extra overtime workload is not modeled/)).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-goalies-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();

    await page.getByRole('navigation', { name: 'Sport' }).getByRole('link', { name: 'NBA Basketball' }).click();
    await expect(page.getByRole('heading', { level: 1, name: "Today's analysis" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
