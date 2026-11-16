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

test.beforeEach(async ({ page }) => {
  // Personal selections use a conservative device/server clock. Keep the browser
  // on the labeled synthetic NHL snapshot instead of today's real device date.
  await page.clock.install({ time: new Date('2026-11-02T14:00:00Z') });
});

for (const width of [1440, 1024, 768, 390, 320]) {
  test(`${width}px NHL demo board, native matchup modal and sport navigation`, async ({ page }) => {
    page.setDefaultTimeout(12_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height: 1000 });
    // The existing harness enables visibly labeled synthetic demo data locally.
    // No browser request may reach an NHL feed, sportsbook or other external host.
    await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto('/nhl');
    await expect(page.getByRole('heading', { level: 1, name: 'NHL' })).toBeVisible();
    await expect(page.getByText('Demo data', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Slide Picks home' })).toBeVisible();
    await expect(page.locator('.gslip')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Sport' }).getByRole('link', { name: /^NHL(?: Hockey)?$/ })).toHaveAttribute('aria-current', 'page');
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
    await dialog.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    await dialog.getByLabel('NYR starting goalie').selectOption('demo-nyr-g1');
    await expect(dialog.getByRole('heading', { name: 'Experimental scenario versus baseline' })).toBeVisible();
    await dialog.getByLabel('Skater ice-time scenario').selectOption('demo-nyr-p0');
    await dialog.getByLabel('Expected ice time (minutes)').fill('0');
    await expect(dialog.getByRole('heading', { name: /NYR Sample center · 0.0 minutes/ })).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-scenarios-${width}.png`), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Reset scenario' }).click();
    await expect(dialog.getByRole('heading', { name: 'Baseline comparison' })).toBeVisible();
    await dialog.getByRole('tab', { name: 'Model insights', exact: true }).click();
    await dialog.locator('summary').filter({ hasText: 'Historical validation results' }).click();
    await expect(dialog.getByRole('region', { name: 'Historical validation results' })).toBeVisible();
    await expect(dialog.getByText(/Player variability was fitted through/)).toBeVisible();
    await dialog.getByLabel('NHL question', { exact: true }).fill('Project NYR Sample center');
    await dialog.getByRole('button', { name: 'Ask NHL', exact: true }).click();
    await expect(dialog.getByText(/expected ice time .* prior appearances/)).toBeVisible();
    await dialog.getByLabel('NHL question', { exact: true }).fill('What about over 2.5 shots?');
    await dialog.getByRole('button', { name: 'Ask NHL', exact: true }).click();
    await expect(dialog.getByText(/shots on goal: .*push/)).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-demo-insights-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();

    await page.getByRole('navigation', { name: 'NHL sections' }).getByRole('button', { name: 'My picks', exact: true }).click();
    await page.getByRole('button', { name: 'Pick New York Rangers to win' }).click();
    await page.getByRole('button', { name: 'Pick Boston Bruins to win' }).click();
    await page.getByRole('button', { name: 'Create parlays', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Your parlay combinations' })).toContainText('New York Rangers');
    await expect(page.getByRole('region', { name: 'Your parlay combinations' })).toContainText('Boston Bruins');
    await page.getByRole('button', { name: 'Save parlay', exact: true }).click();
    await expect(page.getByText('Parlay saved on this device.', { exact: true })).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: resolve(shots, `nhl-personal-picks-${width}.png`), animations: 'disabled' });
    await page.reload();
    await expect(page.getByRole('region', { name: 'NHL personal picks' })).toBeVisible();
    await page.locator('#saved-parlays summary').click();
    await expect(page.locator('#saved-parlays')).toContainText('2-leg NHL parlay');
    await expect(page.getByRole('button', { name: 'Pick New York Rangers to win' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('navigation', { name: 'Sport' }).getByRole('link', { name: /^NBA(?: Basketball)?$/ }).click();
    await expect(page).toHaveURL(/\/nba\?view=picks$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your picks. Your parlays.' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
